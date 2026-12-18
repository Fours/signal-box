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
  type AreaState,
  type DetectorReadings,
  type InterlockingEvent,
  type Occupancy,
} from '../interlocking/index.js';
import type { AreaId, Layout, PointsId, SectionId } from '../layout/index.js';
import type { TrainId } from '../plant/index.js';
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
  /** When it journaled `indicationsLost`, for each object it lost. */
  readonly lost: ReadonlyMap<string, readonly number[]>;
  /** What it believed of each of its sections and fringe sections. */
  readonly occupied: ReadonlyMap<SectionId, Timeline<Occupancy>>;
  /** What each detector of a section with an axle counter last read. */
  readonly readings: ReadonlyMap<SectionId, Timeline<DetectorReadings | undefined>>;
  /** Whether it suspected each of its sections (milestone 5, T4; decision 0023). */
  readonly suspect: ReadonlyMap<SectionId, Timeline<boolean>>;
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
 * Each area's beliefs over the run, folded from its journal in the history with its own rules,
 * the bug a run planted in them included.
 */
/** The section a train's emergency stop is for, if it's held under one for a section gone occupied. */
function stoppedFor(state: AreaState, train: TrainId): SectionId | null {
  const cause = state.trains[train]?.emergency?.cause;
  return cause !== undefined && 'section' in cause && cause.why === 'occupied'
    ? cause.section
    : null;
}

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
    type Mutable<T> = { initial: T; changes: { time: number; value: T }[] };
    const occupied = new Map<SectionId, Mutable<Occupancy>>();
    const readings = new Map<SectionId, Mutable<DetectorReadings | undefined>>();
    const suspect = new Map<SectionId, Mutable<boolean>>();
    for (const [id, belief] of Object.entries(state.sections)) {
      occupied.set(id, { initial: belief.occupied, changes: [] });
      readings.set(id, { initial: belief.readings, changes: [] });
      if (model.sections.includes(id)) suspect.set(id, { initial: false, changes: [] });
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
    const record = (state: AreaState, time: number): void => {
      for (const [id, belief] of Object.entries(state.sections)) {
        const o = occupied.get(id);
        if (o !== undefined) push(o, time, belief.occupied);
        const r = readings.get(id);
        if (r !== undefined) push(r, time, belief.readings, sameReadings);
        const d = suspect.get(id);
        if (d !== undefined) push(d, time, id in state.suspect);
      }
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
      for (const train of Object.keys(state.trains)) {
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
      state = model.onEvent(state, event);
      record(state, time);
    }
    const never: Timeline<boolean> = { initial: false, changes: [] };
    beliefs.set(area, {
      area,
      ran: events.length > 0,
      started,
      lost,
      occupied,
      readings,
      suspect,
      detected,
      lostPoints,
      stops,
      knew: (train) => known.get(train) ?? never,
    });
  }
  return beliefs;
}
