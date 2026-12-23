// What each area believed, and when, read back from its journal (milestone 5, T3): its events
// folded with its own `onEvent`, as `noConflictingRoutes` folds them (decision 0019), kept as
// timelines of the few things `liesNoticed` and `beyond.ts` ask about. Not what was true: that is
// the plant's record. This is what the area knew, to judge whether it noticed a lie, and whether
// it could have.
import type { History } from '@kylewillett/troupe/rehearsal';
import type { Detection } from '../field/index.js';
import {
  areaModel,
  areaStreamId,
  detection,
  outOfCorrespondence,
  takenForNothing,
  type AreaState,
  type DetectorReadings,
  type Entry,
  type InterlockingEvent,
  type Occupancy,
} from '../interlocking/index.js';
import type { AreaId, Layout, PointsId, SectionId } from '../layout/index.js';
import type { TrainId } from '../plant/index.js';
import { PLANT_MEMBER } from '../sim/members.js';
import { internalsOf, type PlantedBug } from '../sim/planted.js';
import { streamEvents } from './journal.js';

/** A value over time: each change, in time order, from `initial` before the first. */
export interface Timeline<T> {
  readonly initial: T;
  readonly changes: readonly { readonly time: number; readonly value: T }[];
}

/** The value a timeline has at `time`, once every change at that time is in. */
export function valueAt<T>(timeline: Timeline<T>, time: number): T {
  let value = timeline.initial;
  for (const change of timeline.changes) {
    if (change.time > time) break;
    value = change.value;
  }
  return value;
}

/** Whether a timeline's value meets `test` at any moment from `from` to `to`, both included. */
export function anyIn<T>(
  timeline: Timeline<T>,
  from: number,
  to: number,
  test: (value: T) => boolean,
): boolean {
  if (test(valueAt(timeline, from))) return true;
  return timeline.changes.some((c) => c.time > from && c.time <= to && test(c.value));
}

/** The first moment from `from` to `to` a timeline's value meets `test`, or undefined. */
export function firstIn<T>(
  timeline: Timeline<T>,
  from: number,
  to: number,
  test: (value: T) => boolean,
): number | undefined {
  if (test(valueAt(timeline, from))) return from;
  return timeline.changes.find((c) => c.time > from && c.time <= to && test(c.value))?.time;
}

/** What an area believed over a run, from its journal. */
export interface AreaBeliefs {
  readonly area: AreaId;
  /** Whether the history holds any of its events: an area with none never ran. */
  readonly ran: boolean;
  /** When it journaled `started`, in order. */
  readonly started: readonly number[];
  /**
   * When it couldn't notice anything, in order: from a kill or exit of the node it ran on, its actor
   * failing or stopping, or an append's reply being lost, until it journaled `started` again, or the
   * end of the history; and through a pause of that node or the plant's, a cut from the database or
   * a disk hung or slow on either, or a partition between the two (T8). Its journal can't show these: an
   * area that can't run or journal journals nothing.
   */
  readonly away: readonly { readonly from: number; readonly to: number | null }[];
  /** When it journaled `indicationsLost`, for each object it lost. */
  readonly lost: ReadonlyMap<string, readonly number[]>;
  /** What it believed of each of its sections and fringe sections. */
  readonly occupied: ReadonlyMap<SectionId, Timeline<Occupancy>>;
  /** What each detector of a section with an axle counter last read. */
  readonly readings: ReadonlyMap<SectionId, Timeline<DetectorReadings | undefined>>;
  /** Whether it suspected each of its sections (milestone 5, T4; decision 0023). */
  readonly suspect: ReadonlyMap<SectionId, Timeline<boolean>>;
  /** What it held had come into each of its sections, while it held anything had (decision 0023). */
  readonly cameIn: ReadonlyMap<SectionId, Timeline<Entry | undefined>>;
  /** When a train's report cleared each section of suspicion, in order (milestone 7, T1). */
  readonly clearedByReport: ReadonlyMap<SectionId, readonly number[]>;
  /**
   * Whether it would take each of its sections going clear for nothing having come in, as a failed
   * track circuit's clearing is (decision 0023; T8's hunt).
   */
  readonly nothing: ReadonlyMap<SectionId, Timeline<boolean>>;
  /**
   * Where it believed each of its points detected: undetected while out of correspondence, or not
   * yet seen to follow a throw (milestone 5, T5).
   */
  readonly detected: ReadonlyMap<PointsId, Timeline<Detection | 'unknown'>>;
  /** Whether it held each of its points out of correspondence, until thrown again. */
  readonly lostPoints: ReadonlyMap<PointsId, Timeline<boolean>>;
  /**
   * The section each train's emergency stop was for, while the area held it under one for a
   * section that went occupied, and null otherwise (milestone 5, T6; decision 0025).
   */
  readonly stops: ReadonlyMap<TrainId, Timeline<SectionId | null>>;
  /** Whether it knew each train: held authority for it, by its journal. */
  knew(train: TrainId): Timeline<boolean>;
}

/** Records `value` at `time` if it differs from the timeline's last. */
function push<T>(
  timeline: { initial: T; changes: { time: number; value: T }[] },
  time: number,
  value: T,
  same: (a: T, b: T) => boolean = (a, b) => a === b,
): void {
  const last = timeline.changes.at(-1)?.value ?? timeline.initial;
  if (!same(last, value)) timeline.changes.push({ time, value });
}

const sameReadings = (a: DetectorReadings | undefined, b: DetectorReadings | undefined): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.trackCircuit === b.trackCircuit &&
    a.axleCounter === b.axleCounter &&
    a.disturbed === b.disturbed);

/**
 * An area's model with the bug a run planted in its rules, if any: a journal is folded with the
 * rules the area kept, so what the rehearsal reads back is what the area believed (milestone 5,
 * T7). A bug planted elsewhere leaves the area's rules as they are.
 */
export function plantedAreaModel(
  layout: Layout,
  area: AreaId,
  planted: PlantedBug | undefined,
): ReturnType<typeof areaModel> {
  return areaModel(layout, area, internalsOf(planted).area.planted ?? null);
}

/**
 * The section a train's emergency stop is for, if it's held under one for a section gone occupied:
 * its own, or, its authority lapsed, the one kept for when it's taken up again (milestone 7, T1:
 * seed 791 of `heavy` on Little Railway, b1's lapsed 3 s before the faults ended and taken up 3 s
 * after, under it throughout).
 */
function stoppedFor(state: AreaState, train: TrainId): SectionId | null {
  const cause = (state.trains[train]?.emergency ?? state.lapsedStops[train])?.cause;
  return cause !== undefined && 'section' in cause && cause.why === 'occupied'
    ? cause.section
    : null;
}

/**
 * Each area's beliefs over the run, folded from its journal in the history with its own rules,
 * the bug a run planted in them included.
 */
export function areaBeliefs(
  layout: Layout,
  history: History,
  planted?: PlantedBug,
): ReadonlyMap<AreaId, AreaBeliefs> {
  const beliefs = new Map<AreaId, AreaBeliefs>();
  for (const { id: area } of layout.areas) {
    const model = plantedAreaModel(layout, area, planted);
    const events = streamEvents<InterlockingEvent>(history, areaStreamId(layout, area));
    let state = model.initial;
    const started: number[] = [];
    const lost = new Map<string, number[]>();
    const clearedByReport = new Map<SectionId, number[]>();
    type Mutable<T> = { initial: T; changes: { time: number; value: T }[] };
    const occupied = new Map<SectionId, Mutable<Occupancy>>();
    const readings = new Map<SectionId, Mutable<DetectorReadings | undefined>>();
    const suspect = new Map<SectionId, Mutable<boolean>>();
    const nothing = new Map<SectionId, Mutable<boolean>>();
    const cameIn = new Map<SectionId, Mutable<Entry | undefined>>();
    for (const [id, belief] of Object.entries(state.sections)) {
      occupied.set(id, { initial: belief.occupied, changes: [] });
      readings.set(id, { initial: belief.readings, changes: [] });
      if (model.sections.includes(id)) {
        suspect.set(id, { initial: false, changes: [] });
        cameIn.set(id, { initial: undefined, changes: [] });
        nothing.set(id, { initial: takenForNothing(model, state, id), changes: [] });
      }
    }
    const detected = new Map<PointsId, Mutable<Detection | 'unknown'>>(
      Object.keys(state.points).map((id) => [id, { initial: detection(state, id), changes: [] }]),
    );
    const lostPoints = new Map<PointsId, Mutable<boolean>>(
      Object.keys(state.points).map((id) => [
        id,
        { initial: outOfCorrespondence(state, id), changes: [] },
      ]),
    );
    const known = new Map<TrainId, Mutable<boolean>>();
    const stops = new Map<TrainId, Mutable<SectionId | null>>();
    const recordSections = (state: AreaState, time: number): void => {
      for (const [id, belief] of Object.entries(state.sections)) {
        const o = occupied.get(id);
        if (o !== undefined) push(o, time, belief.occupied);
        const r = readings.get(id);
        if (r !== undefined) push(r, time, belief.readings, sameReadings);
        const d = suspect.get(id);
        if (d !== undefined) push(d, time, id in state.suspect);
        const c = cameIn.get(id);
        if (c !== undefined) push(c, time, state.entered[id]);
        const n = nothing.get(id);
        if (n !== undefined) push(n, time, takenForNothing(model, state, id));
      }
    };
    const record = (state: AreaState, time: number): void => {
      recordSections(state, time);
      for (const id of Object.keys(state.points)) {
        const d = detected.get(id);
        if (d !== undefined) push(d, time, detection(state, id));
        const l = lostPoints.get(id);
        if (l !== undefined) push(l, time, outOfCorrespondence(state, id));
      }
      const now = new Set(Object.keys(state.trains));
      for (const train of now) {
        if (!known.has(train)) known.set(train, { initial: false, changes: [] });
      }
      for (const [train, timeline] of known) push(timeline, time, now.has(train));
      for (const train of [...now, ...Object.keys(state.lapsedStops)]) {
        if (stoppedFor(state, train) !== null && !stops.has(train)) {
          stops.set(train, { initial: null, changes: [] });
        }
      }
      for (const [train, timeline] of stops) push(timeline, time, stoppedFor(state, train));
    };
    for (const { time, event } of events) {
      if (event.type === 'started') started.push(time);
      if (event.type === 'indicationsLost') {
        for (const id of event.ids) lost.set(id, [...(lost.get(id) ?? []), time]);
      }
      if (event.type === 'suspicionCleared' && event.why === 'report') {
        const { section } = event;
        clearedByReport.set(section, [...(clearedByReport.get(section) ?? []), time]);
      }
      state = model.onEvent(state, event);
      record(state, time);
    }
    const never: Timeline<boolean> = { initial: false, changes: [] };
    beliefs.set(area, {
      area,
      ran: events.length > 0,
      started,
      away: awayOf(history, area, areaStreamId(layout, area), started),
      lost,
      occupied,
      readings,
      suspect,
      cameIn,
      clearedByReport,
      nothing,
      detected,
      lostPoints,
      stops,
      knew: (train) => known.get(train) ?? never,
    });
  }
  return beliefs;
}

/**
 * When an area couldn't notice anything, from the history: the node it ran on is the one its
 * journal was last appended on, since an area journals `started` wherever it starts. A `stop` of
 * that node, killed or exited, the area's own actor failing or stopping, or the reply to one of its
 * appends being lost, which leaves it waiting until its persistence timeout fails it, takes it away
 * until its next `started`; a fault that cuts it off, for the fault. So does a partition cutting it
 * off from the plant one way only, from it to the plant, that begins while it's away already: the
 * field sends indications to the areas subscribed, and the area's new subscription can't reach it.
 */
function awayOf(
  history: History,
  area: AreaId,
  stream: string,
  started: readonly number[],
): { from: number; to: number | null }[] {
  const prefix = `${stream}@`;
  const away: { from: number; to: number | null }[] = [];
  const untilStarted = (from: number) => ({ from, to: started.find((t) => t > from) ?? null });
  let host: string | undefined;
  const underway: { fault: unknown; until: number }[] = [];
  for (const entry of history) {
    if (actorGone(entry, area, prefix)) away.push(untilStarted(entry.time));
    note(underway, entry);
    if (entry.kind === 'db' && entry.op === 'journal.append') {
      if (entry.target.startsWith(prefix) && entry.applied && entry.node !== host) {
        host = entry.node;
        away.push(...cutAsItCame(underway, entry.time, host));
      }
      continue;
    }
    if (host === undefined) continue;
    if (entry.kind === 'stop' && entry.node === host) {
      away.push(untilStarted(entry.time));
      host = undefined;
      continue;
    }
    if (entry.kind === 'fault' && entry.phase === 'begin') {
      const cut = cutFor(entry.fault, entry.time, host, away);
      if (cut !== undefined) away.push(cut);
    }
  }
  return away.sort((a, b) => a.from - b.from);
}

/** A fault begun, with how long it lasts, kept as under way until it ends. */
function note(underway: { fault: unknown; until: number }[], entry: History[number]): void {
  if (entry.kind !== 'fault' || entry.phase !== 'begin') return;
  const { ms } = entry.fault as { ms?: number };
  if (typeof ms === 'number') underway.push({ fault: entry.fault, until: entry.time + ms });
}

/**
 * The stretches the faults under way as an area came to `host` keep it away: one that cuts it off
 * from the field, begun before it started there, does so as surely as one begun after (T8's last
 * round: seed 4881 of `lies`, the junction started on node-1 inside a partition of the nodes from
 * the plant, and heard the field only once it ended).
 */
function cutAsItCame(
  underway: readonly { fault: unknown; until: number }[],
  time: number,
  host: string,
): { from: number; to: number }[] {
  return underway
    .filter((u) => u.until > time && cutsOff(u.fault, host))
    .map((u) => ({ from: time, to: u.until }));
}

/**
 * The stretch a fault begun at `time` keeps an area on `host` away, if it does. Cut off only from
 * reaching the plant, it's away if it already was as the cut began: its subscription to the field
 * is gone, and its next can't get through (T8's hunt).
 */
function cutFor(
  fault: unknown,
  time: number,
  host: string,
  away: readonly { from: number; to: number | null }[],
): { from: number; to: number } | undefined {
  const { ms } = fault as { ms?: number };
  if (typeof ms !== 'number') return undefined;
  const already = away.some((a) => a.from < time && (a.to === null || a.to >= time));
  if (cutsOff(fault, host) || (already && cutsOffFromPlant(fault, host))) {
    return { from: time, to: time + ms };
  }
  return undefined;
}

/** Whether a fault is a partition stopping the frames from `host` to the plant's node, one way. */
function cutsOffFromPlant(fault: unknown, host: string): boolean {
  const f = fault as { partition?: readonly [readonly string[], readonly string[]] };
  if (f.partition === undefined) return false;
  const [side, other] = f.partition;
  return side.includes(host) && other.includes(PLANT_MEMBER);
}

/** Whether an actor's path is the area's entity: `/system/sharding/area/<shard>/<area>`. */
const isArea = (path: unknown, area: AreaId): boolean =>
  typeof path === 'string' &&
  path.startsWith('/system/sharding/area/') &&
  path.endsWith(`/${area}`);

/**
 * Whether a history entry leaves the area's actor gone until it starts again: the actor failed or
 * was stopped, or the reply to one of its appends was lost, which leaves it waiting on the append,
 * processing nothing, until its persistence timeout fails it.
 */
function actorGone(entry: History[number], area: AreaId, prefix: string): boolean {
  if (entry.kind === 'db') {
    return (
      entry.op === 'journal.append' && entry.target.startsWith(prefix) && entry.reply === 'lost'
    );
  }
  return (
    entry.kind === 'event' &&
    (entry.event.type === 'failed' || entry.event.type === 'stopped') &&
    isArea(entry.event.path, area)
  );
}

/**
 * Whether a fault keeps an area on `host` from noticing anything: the node paused; cut off from
 * the database, or its disk hung, so it can journal nothing, or slow, so it journals late; the plant's node paused, cut off or
 * its disk hung, so the field sends nothing; or a partition stopping the plant's frames reaching
 * it, so it hears nothing of the field or the trains.
 */
function cutsOff(fault: unknown, host: string): boolean {
  const f = fault as {
    pause?: string;
    cut?: string;
    disk?: string;
    node?: string;
    partition?: readonly [readonly string[], readonly string[]];
    oneWay?: boolean;
  };
  // The plant's node too: the field's shards hold their leases through the database, so the field
  // holds its indications while that node is paused, cut off or its disk hangs (T8's hunt).
  const nodes = [host, PLANT_MEMBER];
  if (nodes.some((n) => f.pause === n || f.cut === n)) return true;
  // A slow disk too, since T8's last round: the area journals what it learns before it acts on
  // it, so with each append taking up to seconds it falls behind the field for as long as the
  // fault lasts (seed 4499 of `heavy`, appends taking 0.4 to 2.2 s as u1 ran onto J_T5 under a lie).
  const slowOrHung = f.disk === 'hang' || f.disk === 'slow';
  if (slowOrHung && (f.node === undefined || nodes.includes(f.node))) return true;
  if (f.partition !== undefined) {
    const [side, other] = f.partition;
    const fromPlant = side.includes(PLANT_MEMBER) && other.includes(host);
    const toPlant = side.includes(host) && other.includes(PLANT_MEMBER);
    return fromPlant || (toPlant && f.oneWay !== true);
  }
  return false;
}
