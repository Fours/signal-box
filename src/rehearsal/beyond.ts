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
  type TrainId,
} from '../plant/index.js';
import type { PlantedBug } from '../sim/planted.js';
import { DEFAULT_RENEW_MS } from '../train/index.js';
import { anyIn, areaBeliefs, valueAt, type AreaBeliefs, type Timeline } from './areas.js';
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
  /** Each train's radio cut, by hand or by a fault, or its cab held, its computer silent. */
  readonly unheard: (train: TrainId) => Timeline<boolean>;
  /** Whether a report from a train reached an area's actor from `from` to `to` (T8). */
  readonly reportReached: (area: string, train: TrainId, from: number, to: number) => boolean;
  /**
   * The last report from a train to reach an area's actor at or before `at`, since the actor last
   * started: when its cab read it, or the computer sent it if that was later, and its speed (T8).
   */
  readonly lastReport: (area: string, train: TrainId, at: number) => HeardReport | undefined;
  /** How far a train ran from `from` to `to`, by its cab's odometry (T8). */
  readonly ran: (train: TrainId, from: number, to: number) => number;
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
  /** Whether a radio cut, loss or delay fault was on a train at any time from `from` to `to`. */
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
  const track = trackOf(layout);
  const obstructions = new Map<
    number,
    { -readonly [K in keyof ObstructionOnRecord]: ObstructionOnRecord[K] }
  >();
  const unheard = new Map<
    TrainId,
    { initial: boolean; changes: { time: number; value: boolean }[] }
  >();
  // Why each train is unheard now: its radio cut by hand, its cut faults, its cab held. A cab
  // holds once its computer has sent it nothing for `cabHoldMs`, so the computer was silent from
  // that long before: a hold is marked from then. Marked in time order once all are known.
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
  const radioFaults = new Map<TrainId, { id: number; from: number; to: number | null }[]>();
  const failures = new Map<SectionId, { id: number; from: number; to: number | null }[]>();
  const overruns = new Map<TrainId, number[]>();
  const entries = new Map<string, { at: number; direction: Direction }[]>();
  for (const r of records) record(r);
  const { reached, reports, spawned, odometry } = actorEvents(history);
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
      (radioFaults.get(train) ?? []).some((f) => f.from <= to && (f.to === null || f.to >= from)),
    reportReached: (area, train, from, to) =>
      (reached.get(`${area}|${train}`) ?? []).some((t) => t >= from && t <= to),
    lastReport: (area, train, at) => {
      const since = (spawned.get(area) ?? []).findLast((t) => t <= at) ?? 0;
      return (reports.get(`${area}|${train}`) ?? []).findLast(
        (r) => r.time >= since && r.time <= at,
      );
    },
    ran: (train, from, to) => ranBy(odometry.get(train) ?? [], from, to),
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
 * area suspects it on (T8's hunt: the planted `no-sequence-check`, seed 137 of `lies`).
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
  const nothing = takenForNothing(facts, hidden, lie);
  if (!nothing && seenBeforeTheLie(facts, hidden, lie)) return undefined;
  const over = nothing
    ? `${hidden.section}'s track circuit read clear over an obstruction the area took for nothing come in, as a failed track circuit, which no train reports and no axle counter counts`
    : `${hidden.section}'s track circuit read clear over an obstruction, which no train reports and no axle counter counts`;
  if ((v.about.trains ?? []).length === 0 && (!trainsThere || v.invariant === 'liesNoticed')) {
    return { limit: 'unseenUnheard', why: over };
  }
  const struck = struckUnderTheLie(facts, v, hidden, stretch);
  return struck === undefined
    ? undefined
    : { limit: 'unseenUnheard', why: `${over}, and ${struck} ran onto it under the lie` };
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
 * the section while the lie hid the obstruction, and struck it then (T8).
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
      const unseen =
        how === 'away'
          ? `area ${area.area} was away as it arrived`
          : how === 'fooled'
            ? `a track circuit next to it had failed to occupied, so area ${area.area} took it as having moved on`
            : `it came in under the lie, with nothing going clear behind it for area ${area.area} to see`;
      return {
        limit: 'unseenUnheard',
        why: `${o.section}'s track circuit read clear under ${o.train}, which has no axle counter; ${unseen}, and couldn't hear it`,
      };
    }
  }
  return undefined;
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
): 'away' | 'under' | 'fooled' | undefined {
  const occupied = area.occupied.get(o.section);
  if (occupied === undefined) return undefined;
  const upTo = Math.min(v.time, o.to ?? v.time);
  const suspected = (from: number) =>
    anyIn(area.suspect.get(o.section) ?? NEVER, from, upTo, (b) => b);
  if (fooledBySequence(facts, o, stretch, v)) {
    const known = suspected(stretch.from) || heardIn(facts, area, o, stretch.from, v);
    return known ? undefined : 'fooled';
  }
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
 * How an area that didn't see a train come, away or with it coming under the lie, couldn't hear
 * it either, or undefined if it could. An area away as the train came, holding authority for it,
 * was hearing it lately, unless it started since, as `unplacedSinceStart` says. One that saw it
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
  if (away && anyIn(area.knew(o.train), from, v.time, (k) => k)) return undefined;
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
function reportIn(
  message: unknown,
): { train: TrainId; sentAt: number | undefined; speed: number | undefined } | undefined {
  const m = message as
    { type?: unknown; train?: unknown; sentAt?: unknown; speed?: unknown } | undefined;
  if (m?.type !== 'report' || typeof m.train !== 'string') return undefined;
  return {
    train: m.train,
    sentAt: typeof m.sentAt === 'number' ? m.sentAt : undefined,
    speed: typeof m.speed === 'number' ? m.speed : undefined,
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
    if (!path.startsWith('/system/sharding/area/')) continue;
    const area = path.slice(path.lastIndexOf('/') + 1);
    if (type === 'spawned') add(spawned, area, entry.time);
    const report = type === 'delivered' ? reportIn(message) : undefined;
    if (report === undefined) continue;
    const key = `${area}|${report.train}`;
    add(reached, key, entry.time);
    if (report.sentAt !== undefined && report.speed !== undefined) {
      const sentAt = Math.min(entry.time, report.sentAt);
      add(reports, key, { time: entry.time, sentAt, speed: report.speed });
    }
  }
  for (const readings of odometry.values()) readings.sort((a, b) => a.at - b.at);
  return { reached, reports, spawned, odometry };
}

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
  return facts.reportReached(area.area, o.train, from, v.time);
}

/**
 * Whether the sequence was fooled, by two faults at once: a train stood on the section from before
 * the lie began to the violation, and a track circuit next to it failed to occupied after the train
 * came and before the lie, still failed as it began. To the area that's the train moving on into
 * the next section, so the lie reading the section clear is its tail leaving, and only the train's
 * report could show it still there (T8's hunt, chaos `heavy` seed 569).
 */
function fooledBySequence(
  facts: Facts,
  o: OnSection,
  stretch: Stretch,
  v: RailwayViolation,
): boolean {
  if (o.from >= stretch.from || (o.to !== null && o.to < v.time)) return false;
  return facts
    .beside(o.section)
    .some((n) =>
      facts
        .failed(n)
        .some(
          (f) =>
            f.from > o.from && f.from <= stretch.from && (f.to === null || f.to >= stretch.from),
        ),
    );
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
 * where working points would be while the points lay elsewhere. Also detection stuck on those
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
    if (!(facts.stuck.get(points) ?? []).some((s) => overlap(s, stretch))) continue;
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
    if (!o.approaching.some((x) => x.train === train)) continue;
    if (anyIn(facts.unheard(train), o.began, v.time, (u) => !u)) continue;
    return {
      limit: 'stopUnheard',
      why: `the obstruction on ${o.section} appeared ahead of ${train}, which couldn't hear the area from then until it struck it`,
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
function areaAway(facts: Facts, v: RailwayViolation): Beyond | undefined {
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
  const [train] = v.about.trains ?? [];
  if (train === undefined) return undefined;
  if (v.invariant === 'noOverrun') return brakingLate(facts, train, v.time, '');
  if (v.invariant !== 'noCollision') return undefined;
  // An obstruction already lying in the section the train overran into, struck there (T8's hunt):
  // the train ran into it on its own fault, and was in it, reading it occupied itself, from then on.
  const [section] = v.about.sections ?? [];
  if (section === undefined) return undefined;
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
    return undefined;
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
