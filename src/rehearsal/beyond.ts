// What Signal Box doesn't defend against (milestone 5, "The principle: any one lie, and what's
// beyond"; decision 0022): the one place a safety violation, or a lie unnoticed, is marked
// `expected`. Each limit is a function of its own, named for it, and marks a violation only when
// the history shows the limit's conditions at the moment the violation is about: the lie, where it
// was, which detectors the section has, whether the area heard the train, and when it last
// restarted or lost its indications. Never because a lie was merely under way. A planted bug that
// switches off a cross-check must still be found as a violation (T7).
import type { History } from '@kylewillett/troupe/rehearsal';
import {
  DEFAULT_FASTEST_ACCELERATION,
  DEFAULT_SLOWEST_BRAKING,
  DEFAULT_STALE_AFTER_MS,
  emergencyReach,
  type Entry,
} from '../interlocking/index.js';
import {
  shortestOverlap,
  type Direction,
  type Layout,
  type PointsId,
  type PointsPosition,
  type SectionId,
} from '../layout/index.js';
import {
  DEFAULT_CAB_HOLD_MS,
  trackOf,
  type Approaching,
  type PlantRecord,
  type TrainHead,
  type TrainId,
} from '../plant/index.js';
import type { PlantedBug } from '../sim/planted.js';
import { DEFAULT_RENEW_MS } from '../train/index.js';
import { anyIn, areaBeliefs, firstIn, valueAt, type AreaBeliefs, type Timeline } from './areas.js';
import { liesOf, type LieOnRecord, type Stretch } from './lies.js';
import { plantRecords, spansOf, type OnSection } from './notes.js';
import type { RailwayInvariant, RailwayViolation } from './violations.js';

/** The limits, in the order they're asked. */
export const LIMITS = [
  'unseenUnheard',
  'bothDetectors',
  'resetOverTrain',
  'bypassedAndStuck',
  'stuckMidThrow',
  'insideBraking',
  'stopUnheard',
  'areaAway',
  'alreadyOccupied',
  'onMovingPoints',
  'lateBraking',
] as const;
export type Limit = (typeof LIMITS)[number];

/**
 * The limits whose conditions include what an area believed or did: `unseenUnheard`, that it never
 * believed the section occupied and held no authority for the train, and `resetOverTrain`, a reset
 * it asked for. A bug in the control system can bring these about, so they're the ones that could
 * excuse it, and the narrowness check (T7) counts only them. Every other limit is judged on the
 * plant's record alone, the faults and where trains were, whatever the area did.
 */
export const LIMITS_ON_THE_AREA: readonly Limit[] = ['unseenUnheard', 'resetOverTrain', 'areaAway'];

/** A limit a violation hit, and why, in words. */
export interface Beyond {
  readonly limit: Limit;
  readonly why: string;
}

/** What the limits need to know of the railway: how long a lie's consequences may take to land. */
export interface BeyondOptions {
  /**
   * How long an area takes to notice what it has evidence of, in ms: a field cycle, a radio round
   * trip and a train passing a joint (`NOTICE_MS`).
   */
  readonly noticeMs: number;
  /** The bug the run planted, so each area's journal is folded with the rules it kept. */
  readonly planted?: PlantedBug;
}

/**
 * An `obstruction` on the record, with the trains heading for it as it appeared, and the trains
 * placed on the railway into its section while it lay there.
 */
interface ObstructionOnRecord {
  readonly id: number;
  readonly section: SectionId;
  /** How far into its section it lay, from the section's first end. */
  readonly offset: number;
  readonly began: number;
  readonly ended: number | null;
  readonly approaching: readonly Approaching[];
  readonly placed: readonly TrainId[];
}

/** The facts the limits judge on, from the plant's record and the areas' journals. */
interface Facts {
  readonly layout: Layout;
  readonly partner: ReadonlyMap<SectionId, SectionId>;
  readonly counted: ReadonlySet<SectionId>;
  readonly areaOf: ReadonlyMap<SectionId, string>;
  readonly lies: readonly LieOnRecord[];
  readonly on: readonly OnSection[];
  readonly obstructions: readonly ObstructionOnRecord[];
  /**
   * Each train's radio cut, by hand or by a fault, or its cab held, its computer silent, or, since T8's last round, its computer not yet started
   * since the train was placed.
   */
  readonly unheard: (train: TrainId) => Timeline<boolean>;
  /** Whether a report from a train reached an area's actor from `from` to `to` (T8). */
  readonly reportReached: (area: string, train: TrainId, from: number, to: number) => boolean;
  /**
   * Whether a report from a train, sent from `from` on, reached an area's actor by `to`. One sent
   * before can't show where the train is since: a radio delay can bring it in late (T8's last
   * round: seed 2498 of `heavy`, u4's report from T_T2 reaching the terminus after u4 ran onto
   * T_T1 under a lie).
   */
  readonly reportSentReached: (area: string, train: TrainId, from: number, to: number) => boolean;
  /** Every report from a train to reach an area's actor, in the order they came (T8). */
  readonly reportsTo: (area: string, train: TrainId) => readonly HeardReport[];
  /**
   * The last report from a train to reach an area's actor at or before `at`, since the actor last
   * started: when its cab read it, or the computer sent it if that was later, and its speed (T8).
   */
  readonly lastReport: (area: string, train: TrainId, at: number) => HeardReport | undefined;
  /** How far a train ran from `from` to `to`, by its cab's odometry (T8). */
  readonly ran: (train: TrainId, from: number, to: number) => number;
  /** A train's speed at `at`, by its cab's last reading then, 0 with none (T8). */
  readonly speedAt: (train: TrainId, at: number) => number;
  /** When an emergency stop first reached a train's computer from `from` to `to`, if one did. */
  readonly stopReached: (train: TrainId, from: number, to: number) => number | undefined;
  /** The way a train first ran into a section at or after `at`, as the plant recorded it (T8). */
  readonly enteredBy: (train: TrainId, section: SectionId, at: number) => Direction | undefined;
  /**
   * When an area's actor last started, at or before `at`: its run takes in what reaches it from
   * then, the journal's `started` coming after its replay (T8).
   */
  readonly spawnedBy: (area: string, at: number) => number | undefined;
  /**
   * When a section's track circuit had failed to occupied, a right-side fault, and the sections
   * next to it across its joints (T8).
   */
  readonly failed: (section: SectionId) => readonly Stretch[];
  readonly beside: (section: SectionId) => readonly SectionId[];
  /**
   * Whether a radio cut, loss or delay fault was on a train at any time from `from` to `to`, or,
   * since T8's last round, its computer or radio hadn't started since it was placed, or the
   * cluster was losing frames or partitioned, which can lose its
   * report on the way to the area as surely (seed 3591 of chaos `heavy`: the plant's node losing
   * 40% of its frames as u2 ran onto T_T4 under a lie, its report as it came in lost).
   */
  readonly radioFaulted: (train: TrainId, from: number, to: number) => boolean;
  /** Whether a train's span on a section began as it was placed on the railway there. */
  readonly placed: (o: OnSection) => boolean;
  /** When each section's axle counter was reset. */
  readonly resets: ReadonlyMap<SectionId, readonly number[]>;
  /** When each set of points began each throw, from `pointsMoving`. */
  readonly throws: ReadonlyMap<PointsId, readonly number[]>;
  /**
   * Each set of points' moves, in order: each throw begun, where to, and when they came to lie
   * there, from `pointsMoving` and `pointsDetected`.
   */
  readonly moves: ReadonlyMap<PointsId, readonly Move[]>;
  /** When each set of points was stuck. */
  readonly stuck: ReadonlyMap<PointsId, readonly Stretch[]>;
  /** Each train's late braking, from the plant's `fault` notes. */
  readonly late: ReadonlyMap<TrainId, readonly LateBraking[]>;
  /** When each train ran past the end of its authority, as the plant recorded it (T8). */
  readonly overruns: (train: TrainId) => readonly number[];
  readonly areas: () => ReadonlyMap<string, AreaBeliefs>;
  /** How long after a lie stops hiding it may still be the cause: a train stopping from line speed. */
  readonly lookbackMs: number;
  readonly options: BeyondOptions;
}

/** A throw of a set of points under way: where to, when it began, and when they came to lie. */
interface Move {
  readonly to: PointsPosition;
  readonly began: number;
  /** When they came to lie where they were thrown, or null if they never did. */
  readonly lay: number | null;
}

/** A train's late braking, as the plant noted it: its extra distance, rate, and when it ended. */
interface LateBraking {
  readonly extraM: number;
  readonly rate: number;
  /** When it began, and ended, or null while it lasts. */
  readonly began: number;
  readonly endedAt: number | null;
}

/** Whether a stretch covers `time`, or ended no more than `lookbackMs` before it. */
const reaches = (s: Stretch, time: number, lookbackMs: number): boolean =>
  s.from <= time && (s.to === null || time - s.to <= lookbackMs);

/** Whether two stretches share a moment. */
const overlap = (a: Stretch, b: Stretch): boolean =>
  (a.to === null || b.from <= a.to) && (b.to === null || a.from <= b.to);

/** Reads the facts out of a history. */
function factsOf(layout: Layout, history: History, options: BeyondOptions): Facts {
  const records = plantRecords(history);
  const lossy = lossyStretches(history);
  const track = trackOf(layout);
  const obstructions = new Map<
    number,
    { -readonly [K in keyof ObstructionOnRecord]: ObstructionOnRecord[K] }
  >();
  const unheard = new Map<
    TrainId,
    { initial: boolean; changes: { time: number; value: boolean }[] }
  >();
  // Why each train is unheard now: its radio cut by hand, its cut faults, its cab held, or its
  // computer not yet started since it was placed. A cab holds once its computer has sent it
  // nothing for `cabHoldMs`, so the computer was silent from that long before: a hold is marked
  // from then. Marked in time order once all are known.
  const causes = new Map<TrainId, Set<string>>();
  const marks: { train: TrainId; cause: string; on: boolean; at: number }[] = [];
  const mark = (train: TrainId, cause: string, on: boolean, at: number): void => {
    marks.push({ train, cause, on, at });
  };
  const apply = (train: TrainId, cause: string, on_: boolean, at: number): void => {
    const set = causes.get(train) ?? new Set<string>();
    if (on_) set.add(cause);
    else set.delete(cause);
    causes.set(train, set);
    const t = unheard.get(train) ?? { initial: false, changes: [] };
    unheard.set(train, t);
    const now = set.size > 0;
    if ((t.changes.at(-1)?.value ?? t.initial) !== now) t.changes.push({ time: at, value: now });
  };
  const resets = new Map<SectionId, number[]>();
  const stuck = new Map<PointsId, Stretch[]>();
  const stuckOpen = new Map<number, { points: PointsId; from: number }>();
  const throws = new Map<PointsId, number[]>();
  const moves = new Map<PointsId, Move[]>();
  const late = new Map<TrainId, LateBraking[]>();
  const lateOpen = new Map<number, { train: TrainId; index: number }>();
  const placements = new Set<string>();
  const placed: { train: TrainId; at: number }[] = [];
  const radioFaults = new Map<TrainId, { id: number; from: number; to: number | null }[]>();
  const failures = new Map<SectionId, { id: number; from: number; to: number | null }[]>();
  const overruns = new Map<TrainId, number[]>();
  const entries = new Map<string, { at: number; direction: Direction }[]>();
  for (const r of records) record(r);
  const { reached, reports, spawned, odometry } = actorEvents(history);
  // A train placed on the railway with no computer running is silent until one starts, and so is
  // one with no radio: a shard may be on a node still rejoining (T8's last round: seed 2090 of
  // `lies`, b1 placed 6.4 s before its computer; seed 1658 of `heavy`, b2's radio 3 s after).
  // Each usually starts a moment before the train is placed. A history that records no spawn of
  // a kind, as a hand-written one may, has them running.
  const computers = actorsOf(history, 'train');
  const stopsReached = stopsReachedOf(history);
  const radios = actorsOf(history, 'radio');
  // Until a report actually reaches an area, as under a radio fault: the first one may wait on
  // the radio's start.
  const unstarted = new Map<TrainId, { from: number; to: number | null }[]>();
  for (const { train, at } of placed) {
    const starts = [computers, radios].map((m) =>
      m.size === 0 ? at : startedBy(m.get(train) ?? [], at),
    );
    if (starts.every((t) => t === at)) continue;
    mark(train, 'unstarted', true, at);
    const known = starts.filter((t) => t !== undefined);
    const to = known.length === starts.length ? Math.max(...known) : null;
    if (to !== null) mark(train, 'unstarted', false, to);
    add(unstarted, train, { from: at, to });
  }
  marks.sort((a, b) => a.at - b.at);
  for (const m of marks) apply(m.train, m.cause, m.on, m.at);
  for (const { points, from } of stuckOpen.values()) {
    stuck.set(points, [...(stuck.get(points) ?? []), { from, to: null }]);
  }
  return {
    layout,
    partner: track.partner,
    counted: new Set(layout.sections.filter((s) => s.axleCounter === true).map((s) => s.id)),
    areaOf: new Map(layout.sections.map((s) => [s.id, s.area])),
    lies: liesOf(records),
    on: spansOf(records),
    obstructions: [...obstructions.values()],
    unheard: (train) => unheard.get(train) ?? { initial: false, changes: [] },
    overruns: (train) => overruns.get(train) ?? [],
    failed: (section) => (failures.get(section) ?? []).map((f) => ({ from: f.from, to: f.to })),
    beside: (section) => {
      const ends = layout.sections.find((s) => s.id === section)?.ends ?? [];
      const all = ends.flatMap((joint) => track.sectionsAt.get(joint) ?? []);
      return [...new Set(all)].filter((s) => s !== section);
    },
    radioFaulted: (train, from, to) =>
      [...(radioFaults.get(train) ?? []), ...(unstarted.get(train) ?? [])].some(
        (f) => f.from <= to && (f.to === null || f.to >= from),
      ) || lossy.some((f) => f.from <= to && f.to >= from),
    reportReached: (area, train, from, to) =>
      (reached.get(`${area}|${train}`) ?? []).some((t) => t >= from && t <= to),
    reportSentReached: (area, train, from, to) =>
      (reports.get(`${area}|${train}`) ?? []).some(
        (r) => r.sentAt >= from && r.time >= from && r.time <= to,
      ),
    reportsTo: (area, train) => reports.get(`${area}|${train}`) ?? [],
    lastReport: (area, train, at) => {
      const since = (spawned.get(area) ?? []).findLast((t) => t <= at) ?? 0;
      return (reports.get(`${area}|${train}`) ?? []).findLast(
        (r) => r.time >= since && r.time <= at,
      );
    },
    ran: (train, from, to) => ranBy(odometry.get(train) ?? [], from, to),
    speedAt: (train, at) => (odometry.get(train) ?? []).findLast((r) => r.at <= at)?.speed ?? 0,
    stopReached: (train, from, to) =>
      (stopsReached.get(train) ?? []).find((t) => t >= from && t <= to),
    enteredBy: (train, section, at) =>
      (entries.get(`${train}|${section}`) ?? []).find((e) => e.at >= at)?.direction,
    spawnedBy: (area, at) => (spawned.get(area) ?? []).findLast((t) => t <= at),
    placed: (o) => placements.has(`${o.train}|${o.section}|${String(o.from)}`),
    resets,
    throws,
    moves,
    stuck,
    late,
    areas: memo(() => areaBeliefs(layout, history, options.planted)),
    lookbackMs: (layout.lineSpeed / DEFAULT_SLOWEST_BRAKING) * 1_000,
    options,
  };

  function record(r: PlantRecord): void {
    if (r.type === 'trainEntered') {
      const key = `${r.train}|${r.section}`;
      entries.set(key, [...(entries.get(key) ?? []), { at: r.at, direction: r.direction }]);
    }
    switch (r.type) {
      case 'radioCut':
        mark(r.train, 'byHand', r.cut, r.at);
        return;
      case 'cabHeld':
        mark(r.train, 'held', r.held, r.held ? Math.max(0, r.at - DEFAULT_CAB_HOLD_MS) : r.at);
        return;
      case 'pointsMoving':
        throws.set(r.points, [...(throws.get(r.points) ?? []), r.at]);
        moves.set(r.points, [...(moves.get(r.points) ?? []), { to: r.to, began: r.at, lay: null }]);
        return;
      case 'pointsDetected':
        pointsLay(r);
        return;
      case 'trainPlaced':
        placedOnto(r.train, r.sections);
        for (const section of r.sections) placements.add(`${r.train}|${section}|${String(r.at)}`);
        placed.push({ train: r.train, at: r.at });
        return;
      case 'fault':
        fault(r);
        return;
      default:
        counted(r);
    }
  }

  /** A reset of an axle counter, or a train's overrun of its authority. */
  function counted(r: PlantRecord): void {
    if (r.type === 'axleCount' && r.cause === 'reset') {
      resets.set(r.section, [...(resets.get(r.section) ?? []), r.at]);
    }
    if (r.type === 'incident' && r.kind === 'authorityOverrun') {
      overruns.set(r.train, [...(overruns.get(r.train) ?? []), r.at]);
    }
  }

  function fault(r: Extract<PlantRecord, { type: 'fault' }>): void {
    const { fault: f } = r;
    if (f.kind === 'radioCut' && r.train !== undefined)
      mark(r.train, `fault${String(r.id)}`, r.phase === 'begin', r.at);
    const radio = f.kind === 'radioCut' || f.kind === 'radioLoss' || f.kind === 'radioDelay';
    if (radio && r.train !== undefined) span(radioFaults, r.train, r);
    if (f.kind === 'trackCircuitFailed') span(failures, f.section, r);
    if (f.kind === 'obstruction') obstruction(r, f.section, f.offset);
    if (f.kind === 'pointsStuck') pointsStuck(r, f.points);
    if (f.kind === 'lateBraking') lateBrakingFault(r, f.extraM);
  }

  /** A fault's stretch on what it's about, a train or a section, begun or ended. */
  function span(
    spans: Map<string, { id: number; from: number; to: number | null }[]>,
    key: string,
    r: Extract<PlantRecord, { type: 'fault' }>,
  ): void {
    const list = spans.get(key) ?? [];
    spans.set(key, list);
    if (r.phase === 'begin') list.push({ id: r.id, from: r.at, to: null });
    else for (const f of list) if (f.id === r.id && f.to === null) f.to = r.at;
  }

  /** The points came to lie: the end of the move under way, if they lie where it went. */
  function pointsLay(r: Extract<PlantRecord, { type: 'pointsDetected' }>): void {
    const list = moves.get(r.points) ?? [];
    const last = list.at(-1);
    if (last !== undefined && last.lay === null && last.to === r.position) {
      list[list.length - 1] = { ...last, lay: r.at };
    }
  }

  /** A train placed on the railway into the section of an obstruction lying there. */
  function placedOnto(train: TrainId, sections: readonly SectionId[]): void {
    for (const o of obstructions.values()) {
      if (o.ended === null && sections.includes(o.section)) o.placed = [...o.placed, train];
    }
  }

  function obstruction(
    r: Extract<PlantRecord, { type: 'fault' }>,
    section: SectionId,
    offset: number,
  ): void {
    if (r.phase === 'begin') {
      const approaching = r.approaching ?? [];
      obstructions.set(r.id, {
        id: r.id,
        section,
        offset,
        began: r.at,
        ended: null,
        approaching,
        placed: [],
      });
      return;
    }
    const o = obstructions.get(r.id);
    if (o !== undefined) o.ended = r.at;
  }

  function pointsStuck(r: Extract<PlantRecord, { type: 'fault' }>, points: PointsId): void {
    if (r.phase === 'begin') {
      stuckOpen.set(r.id, { points, from: r.at });
      return;
    }
    const s = stuckOpen.get(r.id);
    if (s === undefined) return;
    stuck.set(s.points, [...(stuck.get(s.points) ?? []), { from: s.from, to: r.at }]);
    stuckOpen.delete(r.id);
  }

  function lateBrakingFault(r: Extract<PlantRecord, { type: 'fault' }>, extraM: number): void {
    if (r.train === undefined) return;
    const list = late.get(r.train) ?? [];
    late.set(r.train, list);
    if (r.phase === 'begin') {
      if (r.rate === undefined) return;
      lateOpen.set(r.id, { train: r.train, index: list.length });
      list.push({ extraM, rate: r.rate, began: r.at, endedAt: null });
      return;
    }
    const o = lateOpen.get(r.id);
    const begun = o === undefined ? undefined : late.get(o.train)?.[o.index];
    if (o === undefined || begun === undefined) return;
    (late.get(o.train) as LateBraking[])[o.index] = { ...begun, endedAt: r.at };
  }
}

/** A value worked out once, the first time it's asked for. */
function memo<T>(make: () => T): () => T {
  let value: { v: T } | undefined;
  return () => (value ??= { v: make() }).v;
}

/** The sections a lie on a section reads clear: its own, and its crossing's for a track circuit. */
function lieSections(facts: Facts, lie: LieOnRecord): SectionId[] {
  if (!('section' in lie.fault)) return [];
  const { section } = lie.fault;
  const partner = facts.partner.get(section);
  return lie.fault.kind === 'trackCircuitClear' && partner !== undefined
    ? [section, partner]
    : [section];
}

/**
 * The lies a violation is about: on a section or points it names, hiding at its moment or no
 * longer before it than a train takes to stop from line speed, each with the stretch that reaches
 * it.
 */
function liesAbout(
  facts: Facts,
  v: RailwayViolation,
): { readonly lie: LieOnRecord; readonly stretch: Stretch }[] {
  const sections = new Set(v.about.sections ?? []);
  const points = new Set(v.about.points ?? []);
  return facts.lies.flatMap((lie) => {
    const on =
      'points' in lie.fault
        ? points.has(lie.fault.points)
        : lieSections(facts, lie).some((s) => sections.has(s));
    if (!on) return [];
    const stretch = [...lie.hid].reverse().find((s) => reaches(s, v.time, facts.lookbackMs));
    return stretch === undefined ? [] : [{ lie, stretch }];
  });
}

/**
 * `unseenUnheard` for a track circuit lying over an obstruction: for a violation naming no train,
 * when the lie hid only the obstruction as it went unnoticed; and for a train that ran onto the
 * section while the lie hid the obstruction, and struck it. The area believed the section clear,
 * and the train's own report puts it only where it is. Not for an obstruction the area believed
 * occupied before the lie began: its going clear with nothing to explain it is the evidence the
 * area suspects it on (T8's hunt: the planted `no-sequence-check`, seed 137 of `lies`). Unless it
 * did, of the one train that could have been there, and that train's report cleared it.
 */
function overObstruction(
  facts: Facts,
  v: RailwayViolation,
  lie: LieOnRecord,
  stretch: Stretch,
  trainsThere: boolean,
): Beyond | undefined {
  const sections = lieSections(facts, lie);
  const hidden = facts.obstructions.find(
    (o) => sections.includes(o.section) && overlap(stretch, { from: o.began, to: o.ended }),
  );
  if (hidden === undefined) return undefined;
  const over = whyUntold(facts, hidden, lie, v);
  if (over === undefined) return undefined;
  if ((v.about.trains ?? []).length === 0 && (!trainsThere || v.invariant === 'liesNoticed')) {
    return { limit: 'unseenUnheard', why: over };
  }
  const struck = struckUnderTheLie(facts, v, hidden, stretch);
  return struck === undefined
    ? undefined
    : { limit: 'unseenUnheard', why: `${over}, and ${struck} ran onto it under the lie` };
}

/**
 * `unseenUnheard` for a train that struck an obstruction once the lie over it had ended, having run
 * onto its section under the lie, or within `noticeMs` of its end, before the area could know, or of
 * the area's being back, if it was away as the lie ended. The section then first read occupied with the train in it, so by the train itself, as in
 * `alreadyOccupied`, and nothing showed what else was there. Only where the area couldn't tell the
 * lie from the obstruction going, didn't believe the section occupied up to the lie's end or the
 * train's coming, whichever was first, and didn't suspect it as the train ran on (milestone 7, T8:
 * seed 444 of chaos `heavy` on Little Railway, a lie over an obstruction on AT5 ending 0.7 s before
 * a1 ran onto it, with the area's node cut off).
 */
function struckOnceShown(facts: Facts, v: RailwayViolation): Beyond | undefined {
  const hit = struck(v);
  if (hit === undefined) return undefined;
  const { train, section } = hit;
  const area = facts.areas().get(facts.areaOf.get(section) ?? '');
  const on = facts.on.findLast(
    (s) => s.train === train && s.section === section && s.from <= v.time,
  );
  if (area === undefined || on === undefined || (on.to !== null && on.to < v.time)) {
    return undefined;
  }
  if (valueAt(area.suspect.get(section) ?? NEVER, on.from)) return undefined;
  const lies = facts.lies.filter(
    (l) => l.fault.kind === 'trackCircuitClear' && lieSections(facts, l).includes(section),
  );
  for (const lie of lies) {
    const ended = lie.hid
      .flatMap((h) => (h.to === null || h.to > v.time ? [] : [{ from: h.from, to: h.to }]))
      .find((h) => h.from <= on.from && shownTooLate(facts, area, on, h.to));
    if (ended === undefined) continue;
    const hidden = facts.obstructions.find(
      (o) =>
        o.section === section && o.began <= ended.to && (o.ended === null || o.ended >= v.time),
    );
    const over = hidden === undefined ? undefined : whyUntold(facts, hidden, lie, v);
    if (over === undefined) continue;
    const when =
      on.from <= ended.to
        ? 'under the lie'
        : `${((on.from - ended.to) / 1_000).toFixed(1)} s after the lie ended, before the area could know`;
    return {
      limit: 'unseenUnheard',
      why: `${over}, and ${train} ran onto it ${when}, so once the lie had ended it read occupied by ${train} itself`,
    };
  }
  return undefined;
}

/**
 * Whether a lie's end showed what it hid too late for the area to know before a train ran onto the
 * section: the train came by `noticeMs` after it, or after the area's being back, if it was away
 * then, and the area hadn't believed the section occupied before either.
 */
function shownTooLate(facts: Facts, area: AreaBeliefs, on: OnSection, ended: number): boolean {
  const away = area.away.find((a) => a.from <= ended && (a.to === null || a.to > ended));
  const shown = away === undefined ? ended : (away.to ?? Infinity);
  if (on.from - shown > facts.options.noticeMs) return false;
  const occupied = area.occupied.get(on.section);
  return occupied === undefined || valueAt(occupied, Math.min(on.from, ended) - 1) !== true;
}

/**
 * What a lie over an obstruction hid, and why the area couldn't tell the lie from the obstruction
 * going, or undefined if it could: it had seen the obstruction come, and nothing explained it away.
 */
function whyUntold(
  facts: Facts,
  hidden: ObstructionOnRecord,
  lie: LieOnRecord,
  v: RailwayViolation,
): string | undefined {
  const nothing = takenForNothing(facts, hidden, lie);
  const seen = !nothing && seenBeforeTheLie(facts, hidden, lie);
  const away = seen ? explainedAway(facts, hidden, lie, v) : undefined;
  return seen && away === undefined ? undefined : overText(hidden.section, nothing, away);
}

/** What a lie over an obstruction hid, and why the area couldn't tell. */
function overText(section: SectionId, nothing: boolean, away: string | undefined): string {
  const read = `${section}'s track circuit read clear over an obstruction`;
  if (away !== undefined) {
    return `${read} the area had seen come, but ${away}, which left what a failed track circuit repaired leaves`;
  }
  return nothing
    ? `${read} the area took for nothing come in, as a failed track circuit, which no train reports and no axle counter counts`
    : `${read}, which no train reports and no axle counter counts`;
}

/**
 * Whether the area, as a lie began over an obstruction, would take the section's going clear for
 * nothing having come in: its clearing explains itself, as a failed track circuit's does, and the
 * area can't tell the lie from the obstruction going (decision 0023; T8's hunt).
 */
function takenForNothing(facts: Facts, o: ObstructionOnRecord, lie: LieOnRecord): boolean {
  const nothing = facts
    .areas()
    .get(facts.areaOf.get(o.section) ?? '')
    ?.nothing.get(o.section);
  return nothing !== undefined && valueAt(nothing, lie.began);
}

/** Whether the area believed an obstruction's section occupied from its beginning to a lie's. */
function seenBeforeTheLie(facts: Facts, o: ObstructionOnRecord, lie: LieOnRecord): boolean {
  if (o.began >= lie.began) return false;
  const occupied = facts
    .areas()
    .get(facts.areaOf.get(o.section) ?? '')
    ?.occupied.get(o.section);
  return occupied !== undefined && anyIn(occupied, o.began, lie.began, (b) => b === true);
}

/**
 * Why the area rightly held no train to be on an obstruction's section as a lie began over it, if
 * it did, though it had seen the section go occupied (milestone 7, T1). With no train there, by the
 * plant's record, what's left is a section that reads occupied with nothing in it the area could
 * name, and clears: a failed track circuit repaired, as `takenForNothing` has it where no train
 * was near. Holding it suspect of nobody would stand every train at each one until a signaller
 * looked. Only by evidence in the area's own journal, or a report the record shows reached it:
 *
 * - **A train came in and moved on,** leaving an obstruction that fell under it or behind it: seen
 *   to, by the sequence, and gone by the record (seeds 230, 596 and 911 of chaos `heavy` on Little
 *   Railway, 655 of `heavy`).
 * - **The train that could have come in was past it,** by its report, sent since the obstruction
 *   came (seed 684 of chaos `heavy`, b1 stood in BT1 with BT6 behind it).
 * - **The area suspected the section of it, and its report cleared it:** no train had been there
 *   since the obstruction came, so the report was right (seed 18 of `heavy`, a tree on BT6 ahead of
 *   b1, and seed 947 of chaos `heavy`).
 */
function explainedAway(
  facts: Facts,
  o: ObstructionOnRecord,
  lie: LieOnRecord,
  v: RailwayViolation,
): string | undefined {
  const area = facts.areas().get(facts.areaOf.get(o.section) ?? '');
  const asItBegan = { from: lie.began, to: lie.began };
  if (area === undefined) return undefined;
  if (trainsDuring(facts, lieSections(facts, lie), asItBegan).length > 0) return undefined;
  const entry = valueAt(area.cameIn.get(o.section) ?? NOTHING_CAME, lie.began);
  const last = facts.on.findLast((s) => s.section === o.section && s.from < lie.began);
  if (entry?.movedOn === true && last !== undefined) {
    return `it had seen ${entry.train ?? last.train} move on from it`;
  }
  const suspect = area.suspect.get(o.section) ?? NEVER;
  if (anyIn(suspect, lie.began, lie.began + facts.options.noticeMs, (s) => s)) {
    return clearedByReport(facts, area, o, lie, v)
      ? 'the train it suspected there reported itself elsewhere'
      : undefined;
  }
  return pastItSince(facts, area, o, entry?.train ?? undefined, last, lie);
}

/**
 * That the train the area had come into an obstruction's section had reported itself past it, since
 * the obstruction came and it left, by the time a lie began over the obstruction, if it had.
 */
function pastItSince(
  facts: Facts,
  area: AreaBeliefs,
  o: ObstructionOnRecord,
  train: TrainId | undefined,
  last: OnSection | undefined,
  lie: LieOnRecord,
): string | undefined {
  if (train === undefined || last?.train !== train || last.to === null) return undefined;
  return facts.reportSentReached(area.area, train, Math.max(o.began, last.to), lie.began)
    ? `${train} had reported itself past it since`
    : undefined;
}

/**
 * Whether a report cleared the area's suspicion of an obstruction's section under a lie, with no
 * train there since the obstruction came, and the area held it clear from then until the
 * violation, or a train ran onto it.
 */
function clearedByReport(
  facts: Facts,
  area: AreaBeliefs,
  o: ObstructionOnRecord,
  lie: LieOnRecord,
  v: RailwayViolation,
): boolean {
  const sections = lieSections(facts, lie);
  if (trainsDuring(facts, sections, { from: o.began, to: lie.began }).length > 0) return false;
  const cleared = (area.clearedByReport.get(o.section) ?? []).find((t) => t >= lie.began);
  const onto = facts.on.find((s) => s.section === o.section && s.from >= lie.began);
  const until = Math.min(v.time, onto?.from ?? v.time);
  if (cleared === undefined || cleared > until) return false;
  return !anyIn(area.suspect.get(o.section) ?? NEVER, cleared, until, (s) => s);
}

/**
 * The train a `noCollision` names striking an obstruction, if it ran onto the obstruction's section
 * after the lie had begun to hide it, and struck it while it still did (T8's hunt).
 */
function struckUnderTheLie(
  facts: Facts,
  v: RailwayViolation,
  o: ObstructionOnRecord,
  stretch: Stretch,
): TrainId | undefined {
  if (v.invariant !== 'noCollision') return undefined;
  const trains = v.about.trains ?? [];
  const sections = v.about.sections ?? [];
  if (trains.length !== 1 || sections.length !== 1 || sections[0] !== o.section) return undefined;
  const [train] = trains as [TrainId];
  if (stretch.to !== null && v.time > stretch.to) return undefined;
  const entered = facts.on.find(
    (s) =>
      s.train === train &&
      s.section === o.section &&
      s.from <= v.time &&
      (s.to === null || s.to >= v.time),
  );
  return entered !== undefined && entered.from >= stretch.from ? train : undefined;
}

/** The trains on any of the sections during a stretch, each with its span there. */
function trainsDuring(facts: Facts, sections: readonly SectionId[], s: Stretch): OnSection[] {
  return facts.on.filter((o) => sections.includes(o.section) && overlap(s, o));
}

/**
 * `unseenUnheard`: a track circuit lies under a train, on a section with no axle counter, and the
 * area can't hear the train and never saw it arrive. From the train's head entering the section to
 * the violation, the area never believed it occupied, nor suspected it; and it started or lost the
 * section's indications in that time, or the train came in under the lie, already lying as it
 * came: placed on the railway there, or entered from a section its tail still stood in, so no
 * section went clear behind it (T8). And from the lie hiding the train, or its entering, whichever
 * is later, the train's radio was cut or its cab held, its computer silent: from `cabHoldMs` before
 * the hold, since the cab holds once it has heard nothing for that long; or a radio loss or delay
 * under way on it lost or delayed past the violation every report it sent (T8). And for an area
 * away as it came, the area held no authority for it.
 * Also a track circuit lying over an obstruction, on any section: nothing on it reports, and an
 * axle counter doesn't count one. For a `liesNoticed` naming no train, and for a train that ran onto
 * the section while the lie hid the obstruction, and struck it then (T8). Once the lie had ended,
 * `struckOnceShown` judges it.
 */
function unseenUnheard(facts: Facts, v: RailwayViolation): Beyond | undefined {
  const named = new Set(v.about.trains ?? []);
  for (const { lie, stretch } of liesAbout(facts, v)) {
    if (lie.fault.kind !== 'trackCircuitClear') continue;
    const sections = lieSections(facts, lie);
    const trains = trainsDuring(facts, sections, stretch);
    // An axle counter counts no obstruction, so this holds on a counted section too (T8's hunt).
    const obstructed = overObstruction(facts, v, lie, stretch, trains.length > 0);
    if (obstructed !== undefined) return obstructed;
    if (sections.some((s) => facts.counted.has(s))) continue;
    const area = facts.areas().get(facts.areaOf.get(lie.fault.section) ?? '');
    if (area === undefined) continue;
    for (const o of trains) {
      if (named.size > 0 && !named.has(o.train)) continue;
      const how = unseenAndUnheard(facts, area, o, lie, stretch, v);
      if (how === undefined) continue;
      return {
        limit: 'unseenUnheard',
        why: `${o.section}'s track circuit read clear under ${o.train}, which has no axle counter; ${unseenText(how, area.area)}, and couldn't hear it`,
      };
    }
  }
  return undefined;
}

/** What an area took a train a lie hid for, or why it saw nothing. */
function unseenText(how: How, area: string): string {
  switch (how) {
    case 'away':
      return `area ${area} was away as it arrived`;
    case 'fooled':
      return `a track circuit next to it read occupied with no train come in, so area ${area} took it as having moved on`;
    case 'leaving':
      return `it had moved on into the next section, so area ${area} took the lie for its tail leaving`;
    case 'past':
      return `it had run past the end of its authority, so area ${area} took the section for one nothing came into`;
    case 'under':
      return `it came in under the lie, with nothing going clear behind it for area ${area} to see`;
  }
}

/** How an area never saw a train on a section, or took what it saw for something else. */
type How = 'away' | 'under' | 'fooled' | 'leaving' | 'past';

/**
 * What an area that saw a train's section occupied took it for, so that the lie's clearing of it
 * explained itself, and whether it heard otherwise: a train moving on, or nothing come in.
 */
function takenFor(
  facts: Facts,
  area: AreaBeliefs,
  o: OnSection,
  stretch: Stretch,
  v: RailwayViolation,
): { readonly how: How; readonly heard: boolean } | undefined {
  if (fooledBySequence(facts, o, stretch, v)) {
    return { how: 'fooled', heard: heardIn(facts, area, o, stretch.from, v) };
  }
  if (movedOnFrom(facts, o, stretch)) {
    return { how: 'leaving', heard: tailHeard(facts, area, o, stretch, v) };
  }
  return overranUnheard(facts, area, o, stretch, v) ? { how: 'past', heard: false } : undefined;
}

/**
 * How the area never saw a train arrive on a section, and couldn't hear it, as `unseenUnheard`
 * says: `away` as it came, or the train came `under` the lie. Undefined if it could see or hear it.
 */
function unseenAndUnheard(
  facts: Facts,
  area: AreaBeliefs,
  o: OnSection,
  lie: LieOnRecord,
  stretch: Stretch,
  v: RailwayViolation,
): How | undefined {
  const occupied = area.occupied.get(o.section);
  if (occupied === undefined) return undefined;
  const upTo = Math.min(v.time, o.to ?? v.time);
  const suspected = (from: number) =>
    anyIn(area.suspect.get(o.section) ?? NEVER, from, upTo, (b) => b);
  // From once the area has the lie's reading: a suspicion from before it that the lie's clearing
  // ended is no evidence against the lie (milestone 7, T1: seed 774 of `heavy` on Little Railway,
  // BT2 suspect as b1 ran on to it, and believed as b1 was seen to move on).
  const underLie = stretch.from + LAST_MOMENT_MS;
  const taken = takenFor(facts, area, o, stretch, v);
  if (taken !== undefined) return taken.heard || suspected(underLie) ? undefined : taken.how;
  if (anyIn(occupied, o.from, upTo, (b) => b === true)) return undefined;
  // An area that suspected the section had evidence against the lie (T4).
  if (suspected(o.from)) return undefined;
  const away = [...area.started, ...(area.lost.get(o.section) ?? [])].some(
    (t) => t >= o.from && t <= v.time,
  );
  if (!away && !cameUnderTheLie(facts, o, lie, v)) return undefined;
  return unheardSince(facts, area, o, Math.max(o.from, stretch.from), v, away);
}

/**
 * Whether a train ran past the end of its authority into a section before the lie, and the area
 * couldn't hear it: a train can't be further than its authority lets it (decision 0011), so the
 * area held that nothing had come in, as with a failed track circuit, and only the train's report
 * says otherwise (milestone 7, T1: seeds 830 of chaos `heavy` and 930 of `heavy` on Little
 * Railway, a1 past its signal and unheard).
 */
function overranUnheard(
  facts: Facts,
  area: AreaBeliefs,
  o: OnSection,
  stretch: Stretch,
  v: RailwayViolation,
): boolean {
  return (
    o.from < stretch.from &&
    valueAt(area.nothing.get(o.section) ?? NEVER, stretch.from) &&
    !heardIn(facts, area, o, o.from, v)
  );
}

/**
 * How an area that didn't see a train come, away or with it coming under the lie, couldn't hear
 * it either, or undefined if it could: an area away as the train came, holding authority for it,
 * was hearing it lately unless its radio was cut or its cab held, or it started since, as
 * `unplacedSinceStart` says. One that saw it
 * come under the lie may hold authority over the section, which bounds where the train may be but
 * doesn't show it there: only the train's report would, and the record says whether it could be
 * heard.
 */
function unheardSince(
  facts: Facts,
  area: AreaBeliefs,
  o: OnSection,
  from: number,
  v: RailwayViolation,
  away: boolean,
): 'away' | 'under' | undefined {
  if (unplacedSinceStart(facts, area, o, v)) return 'away';
  // An area that knew the train was hearing it lately, unless its radio was cut or its cab held:
  // so it's whether it was heard (T8's last round: seed 2777 of chaos `heavy`, the terminus
  // started knowing u2, whose radio had been cut 12 s).
  if (heardIn(facts, area, o, from, v)) return undefined;
  return away ? 'away' : 'under';
}

/** A train's report as it reached an area's actor. */
interface HeardReport {
  /** When it reached the actor. */
  readonly time: number;
  /** When the cab read the head it gives, or the computer sent it, if that was earlier. */
  readonly sentAt: number;
  readonly speed: number;
  /** The train's head as it says, and its length, if it says so. */
  readonly head: TrainHead | undefined;
  readonly length: number | undefined;
}

/** A cab's reading of its train's speed, as its computer got it. */
interface Reading {
  readonly at: number;
  readonly speed: number;
}

/** How far a train ran from `from` to `to`, each reading's speed held until the next. */
function ranBy(readings: readonly Reading[], from: number, to: number): number {
  let metres = 0;
  for (const [i, r] of readings.entries()) {
    const next = readings[i + 1]?.at ?? to;
    const a = Math.max(r.at, from);
    const b = Math.min(next, to);
    if (b > a) metres += (r.speed * (b - a)) / 1_000;
  }
  return metres;
}

/** Appends to a map's list. */
function add<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}

/** A cab's reading in a delivery to a train's computer, if it is one. */
function readingIn(path: string, message: unknown): (Reading & { train: TrainId }) | undefined {
  if (!path.startsWith('/system/sharding/train/')) return undefined;
  const m = message as { type?: unknown; train?: unknown; at?: unknown; speed?: unknown };
  return m.type === 'odometry' &&
    typeof m.train === 'string' &&
    typeof m.at === 'number' &&
    typeof m.speed === 'number'
    ? { train: m.train, at: m.at, speed: m.speed }
    : undefined;
}

/** A train's report in a delivery to an area's actor, if it is one. */
function reportIn(message: unknown):
  | (Pick<HeardReport, 'head' | 'length'> & {
      train: TrainId;
      sentAt: number | undefined;
      speed: number | undefined;
    })
  | undefined {
  const m = message as Partial<Record<string, unknown>> | undefined;
  if (m?.type !== 'report' || typeof m.train !== 'string') return undefined;
  return {
    train: m.train,
    sentAt: typeof m.sentAt === 'number' ? m.sentAt : undefined,
    speed: typeof m.speed === 'number' ? m.speed : undefined,
    head: m.head as TrainHead | undefined,
    length: typeof m.length === 'number' ? m.length : undefined,
  };
}

/**
 * When each report reached each area's actor, by area and train, with what it said of its age and
 * speed; when each actor started; and each train's cab readings, in order.
 */
function actorEvents(history: History): {
  reached: Map<string, number[]>;
  reports: Map<string, HeardReport[]>;
  spawned: Map<string, number[]>;
  odometry: Map<TrainId, Reading[]>;
} {
  const reached = new Map<string, number[]>();
  const reports = new Map<string, HeardReport[]>();
  const spawned = new Map<string, number[]>();
  const odometry = new Map<TrainId, Reading[]>();
  const seen = new Set<string>();
  for (const entry of history) {
    if (entry.kind !== 'event') continue;
    const { type } = entry.event;
    const { path, message } = entry.event as { path?: unknown; message?: unknown };
    if (typeof path !== 'string') continue;
    const reading = type === 'delivered' ? readingIn(path, message) : undefined;
    // The same reading can reach a computer twice, across a failover.
    if (reading !== undefined && !seen.has(`${reading.train}|${String(reading.at)}`)) {
      seen.add(`${reading.train}|${String(reading.at)}`);
      add(odometry, reading.train, { at: reading.at, speed: reading.speed });
    }
    if (type === 'spawned' && path.startsWith('/system/sharding/area/')) {
      add(spawned, path.slice(path.lastIndexOf('/') + 1), entry.time);
    }
    if (!path.startsWith('/system/sharding/area/')) continue;
    const area = path.slice(path.lastIndexOf('/') + 1);
    const report = type === 'delivered' ? reportIn(message) : undefined;
    if (report === undefined) continue;
    const key = `${area}|${report.train}`;
    add(reached, key, entry.time);
    if (report.sentAt !== undefined && report.speed !== undefined) {
      const sentAt = Math.min(entry.time, report.sentAt);
      const { speed, head, length } = report;
      add(reports, key, { time: entry.time, sentAt, speed, head, length });
    }
  }
  for (const readings of odometry.values()) readings.sort((a, b) => a.at - b.at);
  return { reached, reports, spawned, odometry };
}

/** When each emergency stop reached each train's computer, by train, in order. */
function stopsReachedOf(history: History): Map<TrainId, number[]> {
  const reached = new Map<TrainId, number[]>();
  for (const entry of history) {
    if (entry.kind !== 'event' || entry.event.type !== 'delivered') continue;
    const { path, message } = entry.event as { path?: unknown; message?: unknown };
    if (typeof path !== 'string' || !path.startsWith('/system/sharding/train/')) continue;
    if ((message as { type?: unknown } | undefined)?.type !== 'emergencyStop') continue;
    add(reached, path.slice(path.lastIndexOf('/') + 1), entry.time);
  }
  return reached;
}

/**
 * When a train's actor was running from `at`: `at` itself if one was running then, or when the next
 * started, or undefined if none did.
 */
function startedBy(
  instances: readonly { from: number; to: number | null }[],
  at: number,
): number | undefined {
  if (instances.some((i) => i.from <= at && (i.to === null || i.to > at))) return at;
  return instances.find((i) => i.from >= at)?.from;
}

/**
 * Each train's actor of a kind, its computer (`train`) or its radio, as it ran, by train: from each
 * spawn until it stopped or failed, or its node stopped, or for good.
 */
function actorsOf(
  history: History,
  kind: 'train' | 'radio',
): Map<TrainId, { from: number; to: number | null; node: string }[]> {
  const computers = new Map<TrainId, { from: number; to: number | null; node: string }[]>();
  for (const entry of history) {
    if (entry.kind === 'stop') {
      for (const list of computers.values()) endOn(list, entry.node, entry.time);
      continue;
    }
    if (entry.kind !== 'event') continue;
    const { type, path } = entry.event as { type: string; path?: unknown };
    if (typeof path !== 'string' || !path.startsWith(`/system/sharding/${kind}/`)) continue;
    if (path.split('/').length !== 6) continue;
    const train = path.slice(path.lastIndexOf('/') + 1);
    const list = computers.get(train);
    if (type === 'spawned') {
      computers.set(train, [...(list ?? []), { from: entry.time, to: null, node: entry.node }]);
    }
    if (list !== undefined && (type === 'stopped' || type === 'failed')) {
      endOn(list, entry.node, entry.time);
    }
  }
  return computers;
}

/** Ends every instance still running on `node` at `time`. */
function endOn(list: { to: number | null; node: string }[], node: string, time: number): void {
  for (const i of list) if (i.to === null && i.node === node) i.to = time;
}

/** When the cluster was losing frames or partitioned, from the faults that began. */
function lossyStretches(history: History): { from: number; to: number }[] {
  const stretches: { from: number; to: number }[] = [];
  for (const entry of history) {
    if (entry.kind !== 'fault' || entry.phase !== 'begin') continue;
    const f = entry.fault as { lose?: unknown; partition?: unknown; ms?: unknown };
    if ((f.lose === undefined && f.partition === undefined) || typeof f.ms !== 'number') continue;
    stretches.push({ from: entry.time, to: entry.time + f.ms });
  }
  return stretches;
}

/** How long an area may take to journal what a report tells it: a tick of the plant. */
const LAST_MOMENT_MS = 100;

/** The timeline of a section nothing came into. */
const NOTHING_CAME: Timeline<Entry | undefined> = { initial: undefined, changes: [] };

/** A timeline never true. */
const NEVER: Timeline<boolean> = { initial: false, changes: [] };

/**
 * Whether an area started since the train came, within a report's interval of the violation, and no
 * report from the train has reached it since: a restarted area knows where its trains are only from
 * their next reports, which come `DEFAULT_RENEW_MS` apart (T8's hunt). Since its actor started,
 * that is, not its journal's `started`, which follows the replay: a report that came as it
 * replayed reached it (seed 517 of `lies`, the area dropping one).
 */
function unplacedSinceStart(
  facts: Facts,
  area: AreaBeliefs,
  o: OnSection,
  v: RailwayViolation,
): boolean {
  const start = area.started.filter((t) => t >= o.from && t <= v.time).at(-1);
  if (start === undefined || v.time - start > DEFAULT_RENEW_MS) return false;
  const from = facts.spawnedBy(area.area, start) ?? start;
  return !facts.reportReached(area.area, o.train, from, v.time);
}

/**
 * Whether the area could have heard a train from `from` to the violation: its radio working and its
 * cab not held at some time then; and under a radio fault, only if a report actually reached the
 * area in that time, as one lost, delayed, or not yet sent once the radio came back didn't (T8).
 * One that reached it as the time ran out, and that it did suspect the section on once its append
 * was written, reached it too late for it to have noticed sooner (milestone 7, T1: seed 582 of
 * `lies` on Little Railway, b1's report 3.0 s on, the one before it lost).
 */
function heardIn(
  facts: Facts,
  area: AreaBeliefs,
  o: OnSection,
  from: number,
  v: RailwayViolation,
): boolean {
  if (!anyIn(facts.unheard(o.train), from, v.time, (u) => !u)) return false;
  if (!facts.radioFaulted(o.train, from, v.time)) return true;
  const suspect = area.suspect.get(o.section) ?? NEVER;
  const acted =
    !valueAt(suspect, v.time) && anyIn(suspect, v.time, v.time + LAST_MOMENT_MS, (s) => s);
  const by = acted ? v.time - LAST_MOMENT_MS : v.time;
  return facts.reportSentReached(area.area, o.train, from, by);
}

/**
 * Whether the sequence was fooled, by two faults at once: a train stood on the section from before
 * the lie began to the violation, and a track circuit next to it came to read occupied after the
 * train came and before the lie, and still did as it began, failed or with an obstruction on it.
 * To the area that's the train moving on into the next section, so the lie reading the section
 * clear is its tail leaving, and only the train's report could show it still there (T8's hunt,
 * chaos `heavy` seed 569). A crossing's track circuit is both halves', so what's on one reads on
 * the other (milestone 7, T8: seed 725 of chaos `lies` on Little Railway, b1 standing short of the
 * diamond, an obstruction on its other half, and the area started again with b1's radio cut).
 */
function fooledBySequence(
  facts: Facts,
  o: OnSection,
  stretch: Stretch,
  v: RailwayViolation,
): boolean {
  if (o.from >= stretch.from || (o.to !== null && o.to < v.time)) return false;
  const next = new Set(facts.beside(o.section).flatMap((n) => [n, facts.partner.get(n) ?? n]));
  return [
    ...[...next].flatMap((n) => facts.failed(n)),
    ...facts.obstructions
      .filter((x) => next.has(x.section))
      .map((x) => ({ from: x.began, to: x.ended })),
  ].some(
    (f) => f.from > o.from && f.from <= stretch.from && (f.to === null || f.to >= stretch.from),
  );
}

/**
 * Whether a train had moved on from a section as the lie began: its head gone on into a section
 * next to it, its tail still on the section. To the area the lie reading the section clear is the
 * tail leaving, and only the train's report could show it still there (T8's last round: seed 3165
 * of `lies`, u1's tail 30 m from leaving L_T5).
 */
function movedOnFrom(facts: Facts, o: OnSection, stretch: Stretch): boolean {
  if (o.from >= stretch.from || (o.to !== null && o.to <= stretch.from)) return false;
  const beside = new Set(facts.beside(o.section));
  return facts.on.some(
    (n) =>
      n.train === o.train &&
      beside.has(n.section) &&
      n.from > o.from &&
      n.from <= stretch.from &&
      (n.to === null || n.to > stretch.from),
  );
}

/**
 * Whether a report from a train moving on reached the area in time to show its tail still on the
 * section: fresh, sent less than the area's `DEFAULT_STALE_AFTER_MS` before it was heard or the
 * lie began, whichever is later, as the area counts a report stale at that age, and reaching it by
 * the violation; and putting its tail over the section by more than its margin, 10 m and as far as
 * it runs at its speed in that time, by how far the plant ran it from then until its tail left. A
 * report the radio delayed past, or lost, or one sent with the tail inside its margin can't (T8's
 * last round: seed 1225 of `heavy`, u2's tail 19.5 m on T_T6 at 8.6 m/s; seed 3165 of `lies`, u1's
 * report delayed 6.5 s). The plant records a tail as left at the end of the tick it left in, so
 * how far it ran is up to a tick's running too long, and a margin beaten by no more isn't beaten
 * (milestone 7, T1: seed 257 of `heavy` on Little Railway, 26.0 m to a margin of 25.9 m).
 *
 * Nor can one the area heard before it started again and first had the lie's reading, since what
 * it has heard goes with it (seed 328 of chaos `heavy`, the area started 3 s into the lie). A tail
 * that never left the section, its train standing, is over it by what the report itself says, and
 * inside its margin shows only by a report from either side of the reading, from the same place,
 * which the area takes for a train standing between them (seed 952 of chaos `heavy`, b1 stood with 9 m of its tail on BT5, heard
 * once since the area started).
 */
function tailHeard(
  facts: Facts,
  area: AreaBeliefs,
  o: OnSection,
  stretch: Stretch,
  v: RailwayViolation,
): boolean {
  const occupied = area.occupied.get(o.section);
  const read = occupied && firstIn(occupied, stretch.from, v.time, (b) => b === false);
  const since = read === undefined ? 0 : (facts.spawnedBy(area.area, read) ?? 0);
  const heard = facts
    .reportsTo(area.area, o.train)
    .filter((r) => r.time >= since && r.time <= v.time);
  if (o.to === null && read !== undefined && stoodThrough(facts, area.area, heard, o.from, read)) {
    return true;
  }
  return heard.some((r) => {
    if (r.sentAt + DEFAULT_STALE_AFTER_MS <= Math.max(r.time, stretch.from)) return false;
    const margin = 10 + (r.speed * DEFAULT_STALE_AFTER_MS) / 1_000;
    if (o.to === null) return tailOver(facts, r, o.section) > margin;
    const tick = (r.speed * LAST_MOMENT_MS) / 1_000;
    return facts.ran(o.train, r.sentAt, o.to) > margin + tick;
  });
}

/**
 * Whether the last report heard before a section read clear at `read`, sent since its train came
 * onto it at `from`, and one heard since, in the same run of the area, both put the train
 * standing: it's still where it was as the section read occupied, as the area takes it (`stoodOn`,
 * seed 759 of T8's `heavy`). Reports from before alone don't show it still there: a train may set
 * off after any of them.
 */
function stoodThrough(
  facts: Facts,
  area: string,
  heard: readonly HeardReport[],
  from: number,
  read: number,
): boolean {
  const before = heard.findLast((r) => r.time <= read);
  const after = heard.find((r) => r.time > read);
  return (
    before !== undefined &&
    after !== undefined &&
    before.sentAt >= from &&
    before.speed === 0 &&
    after.speed === 0 &&
    before.head?.section === after.head?.section &&
    before.head?.offset === after.head?.offset &&
    facts.spawnedBy(area, after.time) === facts.spawnedBy(area, read)
  );
}

/**
 * How far a report puts its train's tail over the section behind its head's. As far as can be if
 * its head isn't in a section next to it, or it doesn't say, so that nothing is taken as inside
 * its margin that isn't shown to be.
 */
function tailOver(facts: Facts, r: HeardReport, section: SectionId): number {
  if (r.head === undefined || r.length === undefined) return Number.POSITIVE_INFINITY;
  const { head } = r;
  const own = facts.layout.sections.find((s) => s.id === head.section)?.length;
  if (own === undefined || !facts.beside(section).includes(head.section)) {
    return Number.POSITIVE_INFINITY;
  }
  return r.length - (head.direction === 'up' ? head.offset : own - head.offset);
}

/**
 * Whether a train came onto a section its track circuit already lay clear on, in a way no section
 * going clear behind it could show the area: placed on the railway there, or entered from a
 * section its tail still stood in at the violation, so the sequence had nothing to judge (T8).
 */
function cameUnderTheLie(
  facts: Facts,
  o: OnSection,
  lie: LieOnRecord,
  v: RailwayViolation,
): boolean {
  if (lie.began > o.from) return false;
  if (facts.placed(o)) return true;
  return facts.on.some(
    (b) =>
      b.train === o.train &&
      b.section !== o.section &&
      b.from < o.from &&
      (b.to === null || b.to > v.time),
  );
}

/** `bothDetectors`: a section's track circuit and axle counter lie at once. */
function bothDetectors(facts: Facts, v: RailwayViolation): Beyond | undefined {
  const about = liesAbout(facts, v);
  for (const { lie, stretch } of about) {
    if (lie.fault.kind !== 'trackCircuitClear') continue;
    const { section } = lie.fault;
    const other = about.find(
      (x) =>
        x.lie.fault.kind === 'axleCounterClear' &&
        x.lie.fault.section === section &&
        overlap(x.stretch, stretch),
    );
    if (other === undefined) continue;
    return {
      limit: 'bothDetectors',
      why: `${section}'s track circuit and axle counter both read clear over what was on it: two independent failures at once`,
    };
  }
  return undefined;
}

/**
 * `resetOverTrain`: a section's axle counter was reset while the track circuit beside it lay clear
 * over a train, so the reset's agreement was a lie.
 */
function resetOverTrain(facts: Facts, v: RailwayViolation): Beyond | undefined {
  for (const lie of facts.lies) {
    if (lie.fault.kind !== 'trackCircuitClear') continue;
    const { section } = lie.fault;
    if (!(v.about.sections ?? []).includes(section)) continue;
    for (const at of facts.resets.get(section) ?? []) {
      if (at > v.time) continue;
      const hiding = lie.hid.some((s) => s.from <= at && (s.to === null || at < s.to));
      const train = facts.on.find(
        (o) => o.section === section && o.from <= at && (o.to === null || at < o.to),
      );
      if (!hiding || train === undefined) continue;
      return {
        limit: 'resetOverTrain',
        why: `${section}'s axle counter was reset at ${(at / 1_000).toFixed(1)} s with ${train.train} on it, its track circuit lying clear: two failures at once`,
      };
    }
  }
  return undefined;
}

/**
 * `bypassedAndStuck`: detection bypassed on points whose motor has stuck, the bypass reporting
 * where working points would be while the points lay elsewhere, the motor stuck at any time from the
 * bypass beginning until it stopped hiding. Also detection stuck on those
 * points that took over from the bypass, beginning before it ended: the bypass showed a throw's
 * drop-out, and the stuck detection its arrival, as working points give them. Two lies on one set
 * of points (T8's hunt: seed 807 of `heavy` on tight timings, J_P4 stuck normal as the junction
 * threw it reverse, its bypass ending as its detection stuck reverse, 0.5 s after the drop-out).
 */
function bypassedAndStuck(facts: Facts, v: RailwayViolation): Beyond | undefined {
  for (const { lie, stretch } of liesAbout(facts, v)) {
    if (lie.fault.kind === 'detectionStuck') {
      const handed = handedOver(facts, lie, stretch);
      if (handed !== undefined) return handed;
      continue;
    }
    if (lie.fault.kind !== 'detectionBypassed') continue;
    const { points } = lie.fault;
    // From the bypass beginning: begun on stuck points, it showed the drop-out a throw gives, and
    // what it showed after hid points freed and moving (T8's last round: seed 3273 of chaos
    // `heavy`, L_P1's motor freed 0.3 s before the bypass reported it reverse, mid-throw).
    const from = { from: lie.began, to: stretch.to };
    if (!(facts.stuck.get(points) ?? []).some((s) => overlap(s, from))) continue;
    return {
      limit: 'bypassedAndStuck',
      why: `points ${points}' detection was bypassed while their motor was stuck, so it reported where working points would lie`,
    };
  }
  return undefined;
}

/** `bypassedAndStuck` for detection stuck on stuck points, taking over from a bypass on them. */
function handedOver(facts: Facts, lie: LieOnRecord, stretch: Stretch): Beyond | undefined {
  if (lie.fault.kind !== 'detectionStuck') return undefined;
  const { points, position } = lie.fault;
  const stuck = facts.stuck.get(points) ?? [];
  if (!stuck.some((s) => overlap(s, stretch))) return undefined;
  const bypass = facts.lies.find(
    (b) =>
      b.fault.kind === 'detectionBypassed' &&
      b.fault.points === points &&
      b.began < lie.began &&
      (b.ended === null || lie.began <= b.ended) &&
      stuck.some((s) => overlap(s, { from: b.began, to: b.ended })),
  );
  if (bypass === undefined) return undefined;
  return {
    limit: 'bypassedAndStuck',
    why: `points ${points}' detection was bypassed while their motor was stuck, then stuck ${position} as the bypass ended, so the bypass showed a throw's drop-out and the stuck detection its arrival: two lies at once`,
  };
}

/**
 * `stuckMidThrow`: detection stuck in the position its points were being thrown to, beginning while
 * they moved there, and hiding only until they came to lie there. The area saw the drop-out, then
 * detection in the new position within the motor's time, as working points give it: the detector
 * reports where the points are about to lie, a moment early, and no interlocking can tell
 * (milestone 5, T5: the baseline's seed 260). A lie stuck anywhere else, or begun before the throw,
 * or on points that never got there, isn't this.
 */
function stuckMidThrow(facts: Facts, v: RailwayViolation): Beyond | undefined {
  for (const { lie, stretch } of liesAbout(facts, v)) {
    if (lie.fault.kind !== 'detectionStuck') continue;
    const { points, position } = lie.fault;
    const move = (facts.moves.get(points) ?? []).find(
      (m) =>
        m.to === position &&
        m.began < lie.began &&
        m.lay !== null &&
        lie.began < m.lay &&
        stretch.from >= m.began &&
        stretch.to !== null &&
        stretch.to <= m.lay,
    );
    if (move === undefined) continue;
    return {
      limit: 'stuckMidThrow',
      why: `points ${points}' detection stuck ${position} ${((lie.began - move.began) / 1_000).toFixed(1)} s into their throw there, so it read as working points would, ${(((move.lay ?? 0) - lie.began) / 1_000).toFixed(1)} s early`,
    };
  }
  return undefined;
}

/**
 * `stopUnheard`: an obstruction appeared ahead of a train that couldn't hear the area, its radio
 * cut or its computer silent, from the moment the obstruction appeared until the train struck it.
 * The emergency stop goes by radio, and a train runs on the authority it holds for up to `ttlMs`
 * when it hears nothing (decision 0011), so nothing the area does reaches it (T8's hunt: seed 897
 * of `heavy`, shrunk, u1's radio cut for 60 s and an obstruction 114 m ahead of it at 13 m/s).
 */
function stopUnheard(facts: Facts, v: RailwayViolation): Beyond | undefined {
  if (v.invariant !== 'noCollision') return undefined;
  const trains = v.about.trains ?? [];
  const sections = v.about.sections ?? [];
  if (trains.length !== 1 || sections.length !== 1) return undefined;
  const [train] = trains as [TrainId];
  for (const o of facts.obstructions) {
    if (o.section !== sections[0] || o.began > v.time) continue;
    const unheard = unheardOnceKnown(facts, o, train, v);
    if (unheard !== undefined) return { limit: 'stopUnheard', why: unheard };
    if (!o.approaching.some((x) => x.train === train)) continue;
    if (anyIn(facts.unheard(train), o.began, v.time, (u) => !u)) {
      const late = stopLost(facts, o, train, v);
      if (late !== undefined) return { limit: 'stopUnheard', why: late };
      continue;
    }
    return {
      limit: 'stopUnheard',
      why: `the obstruction on ${o.section} appeared ahead of ${train}, which couldn't hear the area from then until it struck it`,
    };
  }
  return undefined;
}

/**
 * `stopUnheard` too, in two more ways (milestone 7, T1), the train's radio cut or its computer
 * silent all through each:
 *
 * - **A lie hid the obstruction until it ended,** and the area never believed the section occupied
 *   until then, so there was nothing to stop the train for. From then until it struck, it couldn't
 *   hear a stop (seeds 709 of chaos `heavy` and 487 of `heavy` on Little Railway).
 * - **The train ran on into the obstruction's section,** from the obstruction's falling ahead of
 *   it, on the authority it held. Once it's in, the section reads occupied by the train itself,
 *   as in `alreadyOccupied`, and nothing shows what else is there (seed 756 of `heavy`, b1 stopped
 *   by its lapsing authority 9 m short, heard again 63 s after the obstruction fell, and sent on).
 */
function unheardOnceKnown(
  facts: Facts,
  o: ObstructionOnRecord,
  train: TrainId,
  v: RailwayViolation,
): string | undefined {
  const silent = (from: number, to: number) => !anyIn(facts.unheard(train), from, to, (u) => !u);
  const on = facts.on.findLast(
    (s) => s.train === train && s.section === o.section && s.from <= v.time,
  );
  if (on === undefined || on.from <= o.began) return undefined;
  const shown = shownByTheLiesEnd(facts, o, on.from);
  if (shown !== undefined && silent(shown, v.time)) {
    return `a lie hid the obstruction on ${o.section} until it ended, and ${train} couldn't hear the area from then until it struck it`;
  }
  return o.approaching.some((x) => x.train === train) && silent(o.began, on.from)
    ? `the obstruction on ${o.section} appeared ahead of ${train}, which couldn't hear the area until it had run into that section, which it then kept occupied itself`
    : undefined;
}

/**
 * When an area first believed an obstruction's section occupied, if a lie hid the obstruction from
 * as it fell until then, before `by`.
 */
function shownByTheLiesEnd(facts: Facts, o: ObstructionOnRecord, by: number): number | undefined {
  const area = facts.areas().get(facts.areaOf.get(o.section) ?? '');
  const occupied = area?.occupied.get(o.section);
  const ended = facts.lies
    .filter((l) => l.fault.kind === 'trackCircuitClear')
    .filter((l) => lieSections(facts, l).includes(o.section))
    .flatMap((l) => l.hid)
    .find((h) => h.from <= o.began + LAST_MOMENT_MS && h.to !== null && h.to <= by)?.to;
  if (occupied === undefined || ended == null) return undefined;
  const known = firstIn(occupied, o.began, by, (b) => b === true);
  return known !== undefined && known >= ended ? known : undefined;
}

/**
 * `stopUnheard` too: the area stopped the train for the obstruction's section within `noticeMs`
 * of its appearing, and under a radio fault on the train, or the cluster losing frames, no stop
 * reached its computer while it could still stop short: none before it struck, or the first once
 * it was nearer the obstruction than its emergency brake stops it in, at its speed then. The stop
 * goes as the answer to a report, and the radio lost them (T8's last round: seed 1162 of `heavy`,
 * u2's stop journaled 6 ms after the obstruction fell on T_T16, and reaching it 22 s later under a
 * 59% radio loss; seed 2432 of chaos `heavy`, b2 under a 74% loss).
 */
function stopLost(
  facts: Facts,
  o: ObstructionOnRecord,
  train: TrainId,
  v: RailwayViolation,
): string | undefined {
  const a = o.approaching.find((x) => x.train === train);
  const area = facts.areas().get(facts.areaOf.get(o.section) ?? '');
  if (a === undefined || area === undefined) return undefined;
  if (!facts.radioFaulted(train, o.began, v.time)) return undefined;
  const stops = area.stops.get(train);
  const deadline = o.began + facts.options.noticeMs;
  if (
    stops === undefined ||
    firstIn(stops, o.began, deadline, (s) => s === o.section) === undefined
  ) {
    return undefined;
  }
  const reached = facts.stopReached(train, o.began, v.time);
  if (reached !== undefined) {
    const left = a.metres - facts.ran(train, o.began, reached);
    const speed = facts.speedAt(train, reached);
    if (left >= (speed * speed) / (2 * (a.emergencyBraking ?? a.braking))) return undefined;
  }
  const when =
    reached === undefined
      ? 'none reached it'
      : `the first reached it at ${(reached / 1_000).toFixed(1)} s, too late`;
  return `area ${area.area} stopped ${train} for the obstruction on ${o.section} in time, but under a radio fault ${when} to stop short of it`;
}

/** `areaAway`: points stuck while their area was away, or an obstruction ahead while it was. */
const areaAway = (facts: Facts, v: RailwayViolation): Beyond | undefined =>
  stuckWhileAway(facts, v) ?? obstructedWhileAway(facts, v);

/**
 * `areaAway` too: points' detection stuck where their area had last thrown them, begun while their
 * motor was stuck short of it and before the area came back, by starting or by hearing of the
 * points again. Coming back, an area trusts points detected where it threw them, since the drop-out
 * it waited for may have come while it was away (decisions 0009 and 0010); present, it would have
 * seen detection arrive with no drop-out, and held them out of correspondence. A lie on stuck
 * points, as `bypassedAndStuck` is, hidden by the area's absence (T8's last round: seed 3019 of
 * `heavy`, J_P2 stuck normal as its detection stuck reverse with the junction's node killed; seed
 * 4134 of chaos `heavy`, L_P1 the same as the single lost its indications).
 */
function stuckWhileAway(facts: Facts, v: RailwayViolation): Beyond | undefined {
  for (const { lie } of liesAbout(facts, v)) {
    if (lie.fault.kind !== 'detectionStuck') continue;
    const { points, position } = lie.fault;
    const at = lie.began;
    const stuck = (facts.stuck.get(points) ?? []).some(
      (s) => s.from <= at && (s.to === null || s.to > at),
    );
    if (!stuck) continue;
    const section = facts.layout.points.find((p) => p.id === points)?.section ?? '';
    const area = facts.areas().get(facts.areaOf.get(section) ?? '');
    if (area === undefined) continue;
    const back = [...area.started, ...(area.lost.get(points) ?? [])].find(
      (t) => t >= at && t <= v.time,
    );
    if (back === undefined) continue;
    return {
      limit: 'areaAway',
      why: `points ${points}' detection stuck ${position} while their motor was stuck, before area ${area.area} came back at ${(back / 1_000).toFixed(1)} s and trusted them detected where it had thrown them`,
    };
  }
  return undefined;
}

/**
 * `areaAway`: an obstruction appeared ahead of a train while the area it lay in was away, its node
 * killed, paused or cut off, or the area waiting on an append whose reply was lost (`away`), and
 * by the time the area was back and could know, `noticeMs` after, the train was inside the
 * distance it needed to stop at its emergency rate, at the speed it was going. An area that can't
 * run can't stop a train, and a train runs on the authority it holds (decision 0011). It counts
 * the area's being away, which a bug could bring about, so it's one of `LIMITS_ON_THE_AREA` (T8's
 * hunt: seed 762 of `heavy`, shrunk, the junction waiting 10 s on a lost reply as an obstruction
 * fell 246 m ahead of u2 at 20 m/s, 19 m further than it needed).
 */
function obstructedWhileAway(facts: Facts, v: RailwayViolation): Beyond | undefined {
  const hit = struck(v);
  const area = facts.areas().get(facts.areaOf.get(hit?.section ?? '') ?? '');
  if (hit === undefined || area === undefined) return undefined;
  const { train } = hit;
  for (const o of facts.obstructions) {
    if (o.section !== hit.section || o.began > v.time) continue;
    const a = o.approaching.find((x) => x.train === train);
    const away = area.away.find((s) => s.from <= o.began && (s.to === null || s.to > o.began));
    if (a === undefined || away === undefined) continue;
    const back = away.to ?? Infinity;
    const knowsS = (back - o.began + facts.options.noticeMs) / 1_000;
    const rate = a.emergencyBraking ?? a.braking;
    const needs = a.speed * knowsS + (a.speed * a.speed) / (2 * rate);
    if (a.metres > needs) continue;
    return {
      limit: 'areaAway',
      why: `the obstruction on ${o.section} appeared ${a.metres.toFixed(0)} m ahead of ${train} at ${a.speed.toFixed(1)} m/s while area ${area.area} was away, ${back === Infinity ? 'for good' : `until ${(back / 1_000).toFixed(1)} s`}, inside what it needed to stop once the area could know`,
    };
  }
  return undefined;
}

/**
 * `insideBraking`: an obstruction appeared inside the distance a train heading for it needed to
 * stop, at its emergency rate (decision 0025), from where it was once the area could first have
 * known, `noticeMs` later, at the speed it was going.
 */
function insideBraking(facts: Facts, v: RailwayViolation): Beyond | undefined {
  if (v.invariant !== 'noCollision') return undefined;
  const trains = v.about.trains ?? [];
  const sections = v.about.sections ?? [];
  if (trains.length !== 1 || sections.length !== 1) return undefined;
  const [train] = trains as [TrainId];
  const noticeS = facts.options.noticeMs / 1_000;
  for (const o of facts.obstructions) {
    if (o.section !== sections[0] || o.began > v.time) continue;
    const a = o.approaching.find((x) => x.train === train);
    if (a === undefined) continue;
    const rate = a.emergencyBraking ?? a.braking;
    const needs = a.speed * noticeS + (a.speed * a.speed) / (2 * rate);
    if (a.metres > needs) continue;
    return {
      limit: 'insideBraking',
      why: `the obstruction on ${o.section} appeared ${a.metres.toFixed(0)} m ahead of ${train} at ${a.speed.toFixed(1)} m/s, inside the ${needs.toFixed(0)} m it needed to stop at its emergency rate once the area could know`,
    };
  }
  return undefined;
}

/**
 * `alreadyOccupied`: an obstruction appeared ahead of a train whose head was already in its
 * section, or that ran into it within `noticeMs`, before the area could know, so the section read
 * occupied by the train itself; or it lay in a section a train was placed into as it entered the
 * railway. No interlocking sees it: the section was occupied already, or the train came from
 * beyond the railway (decision 0025). Also, since T8, a train on the section throughout, from the
 * obstruction appearing to the strike, as one that turns in a platform to run back onto what fell
 * behind it: the section never read anything but occupied by the train. And a train that ran into
 * the section from short of it by no more than the area allows its report to be out by, which the
 * area's reach of any report covers, so it takes the section's going occupied for the train's head
 * (T8's hunt: seed 371 of `heavy`, shrunk, u2 12.2 m short of T_T6 at 2.6 m/s).
 */
function alreadyOccupied(facts: Facts, v: RailwayViolation): Beyond | undefined {
  const hit = struck(v);
  if (hit === undefined) return undefined;
  for (const o of facts.obstructions) {
    if (o.section !== hit.section || o.began > v.time) continue;
    if (o.ended !== null && o.ended < v.time) continue;
    const why = readByTrain(facts, o, hit.train, v.time);
    if (why !== undefined) return { limit: 'alreadyOccupied', why };
  }
  return undefined;
}

/** Why an obstruction's section read occupied by the train that struck it at `time`, if it did. */
function readByTrain(
  facts: Facts,
  o: ObstructionOnRecord,
  train: TrainId,
  time: number,
): string | undefined {
  if (o.approaching.some((a) => a.train === train && a.headIn === true)) {
    return `the obstruction on ${o.section} appeared ahead of ${train} in the section its head was already in, which read occupied by ${train} itself`;
  }
  if (o.placed.includes(train)) {
    return `${train} was placed on the railway into ${o.section}, where the obstruction already lay`;
  }
  const on = facts.on.filter((s) => s.train === train && s.section === o.section);
  if (on.some((s) => s.from <= o.began && (s.to === null || s.to >= time))) {
    return `${train} stood or ran on ${o.section} from before the obstruction appeared there to the strike, so the section read occupied by ${train} itself throughout`;
  }
  const entered = on.find(
    (s) =>
      s.from >= o.began &&
      s.from - o.began <= facts.options.noticeMs &&
      s.from <= time &&
      (s.to === null || s.to >= time),
  );
  if (entered !== undefined) {
    return `${train} ran into ${o.section} ${((entered.from - o.began) / 1_000).toFixed(1)} s after the obstruction appeared there, before the area could know, so the section read occupied by ${train} itself`;
  }
  const near = shortOf(facts, o, train);
  if (near !== undefined && on.some((s) => s.from >= o.began && s.from <= time)) {
    return `the obstruction on ${o.section} appeared as ${train} was ${near.short.toFixed(1)} m short of it, inside the ${near.allows.toFixed(1)} m the area allows its report to be out by, so the section read occupied by ${train} itself`;
  }
  return undefined;
}

/** The train and the section a `noCollision` names, if one of each: a train that struck an obstruction. */
function struck(v: RailwayViolation): { train: TrainId; section: SectionId } | undefined {
  if (v.invariant !== 'noCollision') return undefined;
  const trains = v.about.trains ?? [];
  const sections = v.about.sections ?? [];
  const [train] = trains;
  const [section] = sections;
  if (trains.length !== 1 || sections.length !== 1 || train === undefined || section === undefined)
    return undefined;
  return { train, section };
}

/**
 * How far short of an obstruction's section a train heading for it was as it appeared, if no
 * further than what the area allows a report to be out by. That is 10 m, and the train's running in
 * `staleAfterMs` from its speed then, accelerating at the fastest the area allows for, as
 * `emergencyReach` has it (decision 0025; T8: seed 371 of `heavy`, shrunk again, a train 14.96 m
 * short, inside 16.9 m but not the 14.9 m the same without its acceleration): whatever a report's
 * age, the area's reach of it goes at least that far past where the train could be. Or, if more,
 * what the reach of the last report the area heard from the train, by its age then, left ahead of
 * where the train had run to, by its cab's odometry: the radio may have lost the ones since (T8:
 * seed 612 of `heavy` in chaos mode, u2 last heard 4.6 s before, standing 20 m short). From the
 * end of the section the train went on to run in by, or if it never did, the nearer end, which errs
 * to the narrow side. Never on a section with an axle counter, which counts a train's axles in, so
 * the area could tell an obstruction there from the train's head (the emergency stop's `uncounted`).
 */
function shortOf(
  facts: Facts,
  o: ObstructionOnRecord,
  train: TrainId,
): { short: number; allows: number } | undefined {
  const a = o.approaching.find((x) => x.train === train && x.headIn !== true);
  const length = facts.layout.sections.find((s) => s.id === o.section)?.length;
  if (a === undefined || length === undefined || facts.counted.has(o.section)) return undefined;
  // From the end it came in by, if it went on to run into the section, and if not, the nearer.
  const by = facts.enteredBy(train, o.section, o.began);
  const into =
    by === undefined
      ? Math.min(o.offset, length - o.offset)
      : by === 'up'
        ? o.offset
        : length - o.offset;
  const short = a.metres - into;
  const reach = (speed: number, ms: number) =>
    emergencyReach(speed, ms, DEFAULT_FASTEST_ACCELERATION, facts.layout.lineSpeed);
  // What the reach of the last report the area heard from the train left ahead of it, by when the
  // obstruction appeared: a report the radio lost leaves the one before it to go by, older.
  const area = facts.areaOf.get(o.section);
  const last = area === undefined ? undefined : facts.lastReport(area, train, o.began);
  const left =
    last === undefined
      ? 0
      : reach(last.speed, o.began + DEFAULT_STALE_AFTER_MS - last.sentAt) -
        facts.ran(train, last.sentAt, o.began);
  const allows = Math.max(reach(a.speed, DEFAULT_STALE_AFTER_MS), left);
  return short >= 0 && short <= allows ? { short, allows } : undefined;
}

/**
 * `onMovingPoints`: an obstruction appeared on points' section once the points had begun to move,
 * with no train there. The interlocking threw them over clear track, and no interlocking can stop
 * a throw already under way (T3's baseline: seeds 131, 700 and 737 of contract mode).
 */
function onMovingPoints(facts: Facts, v: RailwayViolation): Beyond | undefined {
  if (v.invariant !== 'noPointsUnderTrain' || (v.about.trains ?? []).length > 0) return undefined;
  const [points] = v.about.points ?? [];
  const [section] = v.about.sections ?? [];
  if (points === undefined || section === undefined) return undefined;
  const thrown = (facts.throws.get(points) ?? []).filter((t) => t <= v.time).at(-1);
  if (thrown === undefined) return undefined;
  const o = facts.obstructions.find(
    (x) =>
      x.section === section &&
      x.began >= thrown &&
      x.began <= v.time &&
      (x.ended ?? v.time) >= v.time,
  );
  if (o === undefined) return undefined;
  return {
    limit: 'onMovingPoints',
    why: `the obstruction on ${section} appeared after points ${points} had begun to move: no interlocking stops a throw under way`,
  };
}

/**
 * `lateBraking` (milestone 4, decision 0011): an overrun by a train braking late, by no more than
 * the layout's shortest overlap allows, then or so lately that it can't yet have stopped from line
 * speed since. Braking late is the train's own fault, which no interlocking prevents, and the
 * overlap is there for it.
 */
function lateBraking(facts: Facts, v: RailwayViolation): Beyond | undefined {
  if (v.invariant === 'noOverrun') {
    const [train] = v.about.trains ?? [];
    return train === undefined ? undefined : brakingLate(facts, train, v.time, '');
  }
  // An obstruction already lying in the section the train overran into, struck there (T8's hunt):
  // the train ran into it on its own fault, and was in it, reading it occupied itself, from then on.
  // Never two trains meeting there, whatever else lay there (milestone 7, T7; decision 0034).
  const hit = struck(v);
  if (hit === undefined) return undefined;
  const { train, section } = hit;
  const o = facts.on.find(
    (s) =>
      s.train === train &&
      s.section === section &&
      s.from <= v.time &&
      (s.to === null || s.to >= v.time),
  );
  if (o === undefined) return undefined;
  const overrun = facts.overruns(train).find((at) => Math.abs(at - o.from) <= TICK_MS);
  if (overrun === undefined) return undefined;
  const there = facts.obstructions.some(
    (x) => x.section === section && x.began <= overrun && (x.ended === null || x.ended >= v.time),
  );
  if (!there) return undefined;
  return brakingLate(
    facts,
    train,
    overrun,
    `, and overran into ${section}, where an obstruction lay`,
  );
}

/** The plant's tick: a train's entering a section and its overrun are recorded on the same one. */
const TICK_MS = 100;

/** `lateBraking` for a train's overrun at `at`, if it was braking late inside the overlap then. */
function brakingLate(facts: Facts, train: TrainId, at: number, more: string): Beyond | undefined {
  const bound = Math.floor(shortestOverlap(facts.layout));
  const { lineSpeed } = facts.layout;
  // A fault begun on the overrun's tick was carried out after the trains moved.
  const within = (facts.late.get(train) ?? []).filter(
    (l) =>
      l.began < at &&
      l.extraM <= bound &&
      (l.endedAt === null || l.endedAt > at || at - l.endedAt <= (lineSpeed / l.rate) * 1_000),
  );
  if (within.length === 0) return undefined;
  const worst = Math.max(...within.map((l) => l.extraM));
  return {
    limit: 'lateBraking',
    why: `the train was braking late, needing up to ${String(worst)} m more to stop, inside the shortest overlap of ${String(bound)} m: a fault of the train's own${more}`,
  };
}

const JUDGES: Readonly<Record<Limit, (facts: Facts, v: RailwayViolation) => Beyond | undefined>> = {
  unseenUnheard,
  bothDetectors,
  resetOverTrain,
  bypassedAndStuck,
  stuckMidThrow,
  insideBraking,
  stopUnheard,
  areaAway,
  alreadyOccupied,
  onMovingPoints,
  lateBraking,
};

/** The limits on a layout, to ask of one history's violations. */
export function limitsOf(
  layout: Layout,
  history: History,
  options: BeyondOptions,
): (violation: RailwayViolation) => Beyond | undefined {
  let facts: Facts | undefined;
  return (violation) => {
    facts ??= factsOf(layout, history, options);
    for (const limit of LIMITS) {
      const beyond = JUDGES[limit](facts, violation);
      if (beyond !== undefined) return beyond;
    }
    // Last, so a strike another limit explains keeps that limit's name.
    return struckOnceShown(facts, violation);
  };
}

/** A violation marked with the limit it hit, if it hit one. */
export function marked(violation: RailwayViolation, beyond: Beyond | undefined): RailwayViolation {
  return beyond === undefined
    ? violation
    : { ...violation, expected: beyond.why, limit: beyond.limit };
}

/** An invariant whose violations ask the limits whether they're expected (decision 0022). */
export function withLimits(
  layout: Layout,
  invariant: RailwayInvariant,
  options: BeyondOptions,
): RailwayInvariant {
  return {
    name: invariant.name,
    check(history) {
      const found = invariant.check(history);
      if (found.length === 0) return found;
      const judge = limitsOf(layout, history, options);
      return found.map((v) => (v.expected === undefined ? marked(v, judge(v)) : v));
    },
  };
}
