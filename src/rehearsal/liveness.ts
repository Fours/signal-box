// The liveness invariants (milestone 4, "Liveness invariants"): the railway must get moving again
// once the faults end, with nothing left for a signaller to tidy up. `timetableRecovers` judges on
// the plant's notes and the timetable, as the safety invariants do (decision 0019);
// `noRoutesLeftLocked` reads the journals, since what's left locked is what the control system
// decided.
import type { History } from '@kylewillett/troupe/rehearsal';
import {
  dispatcherStreamId,
  INITIAL_DISPATCHER_STATE,
  onDispatcherEvent,
  type DispatcherEvent,
  type DispatcherState,
} from '../dispatcher/index.js';
import {
  areaModel,
  areaStreamId,
  DEFAULT_APPROACH_RELEASE_MS,
  DEFAULT_AREA_CYCLE_MS,
  DEFAULT_TTL_MS,
  type AreaState,
  type InterlockingEvent,
} from '../interlocking/index.js';
import type { Direction, Layout, SectionId, SignalId, Step } from '../layout/index.js';
import type { PlantRecord, TrainId } from '../plant/index.js';
import {
  signalBerth,
  type Headcode,
  type TimetablePlan,
  type WorkingPlan,
} from '../timetable/index.js';
import type { PlantedBug } from '../sim/planted.js';
import {
  areaBeliefs,
  plantedAreaModel,
  valueAt,
  type AreaBeliefs,
  type Timeline,
} from './areas.js';
import { causesOf, type Causes } from './causes.js';
import { streamEvents } from './journal.js';
import { plantRecords, railwayOf } from './notes.js';
import { sorted, type RailwayInvariant, type RailwayViolation } from './violations.js';

export const TIMETABLE_RECOVERS = 'timetableRecovers';
export const NO_ROUTES_LEFT_LOCKED = 'noRoutesLeftLocked';

/**
 * The longest the railway stands still on the rush with no faults, in ms: no train reaching a
 * call, entering or leaving the railway, while trains are on it or due. Measured by
 * `test/rehearsal/liveness.test.ts` (225 s on seeds 1 to 4), which fails if a fault-free run stands
 * still for longer.
 */
export const LONGEST_STILL_MS = 230_000;
/** Troupe's default cluster lease, which bounds an area's or a computer's failover. */
const FAILOVER_MS = 10_000;

/**
 * How long the railway may stand still once the faults end: the longest it does with no faults,
 * plus the most recovery costs: a failover, an authority's lease running out, and a route's
 * approach locking timing out (milestone 4, "Liveness invariants").
 */
export const RECOVERY_MS =
  LONGEST_STILL_MS + FAILOVER_MS + DEFAULT_TTL_MS + DEFAULT_APPROACH_RELEASE_MS;

/** A place on a train's way it must get to: a call's berth, or the end of its last working. */
export interface ProgressPoint {
  readonly headcode: Headcode;
  /** The signal it calls at, or null for the end of its last working. */
  readonly signal: SignalId | null;
  /** The step its head enters, or faces once it changes ends: the berth, or its path's last. */
  readonly step: Step;
  /** For the end: whether the train runs off the edge of the layout there. */
  readonly leaves: boolean;
  /** For the last of a train that laps: the first comes after it again, the next time round. */
  readonly laps?: true;
}

/**
 * Each train's progress points, in order: its chain's calls, then where its last working ends. For
 * one that laps they're a lap's, over and over: its calls, and the end of the lap unless it calls
 * there.
 */
export function progressPoints(plan: TimetablePlan): Map<TrainId, ProgressPoint[]> {
  const out = new Map<TrainId, ProgressPoint[]>();
  const buffers = new Set(plan.layout.joints.filter((j) => j.buffers === true).map((j) => j.id));
  for (const [train, chain] of plan.chains) {
    const points: ProgressPoint[] = [];
    const workings = chain
      .map((h) => plan.workings.get(h))
      .filter((w): w is WorkingPlan => w !== undefined);
    for (const working of workings) {
      for (const { signal } of working.working.calls) {
        const step = signalBerth(plan.layout, signal);
        if (step !== undefined) {
          points.push({ headcode: working.headcode, signal, step, leaves: false });
        }
      }
    }
    const last = workings.at(-1);
    const step = last?.path.at(-1);
    const calledAt = points.some(
      (p) => step !== undefined && reaches(p, step.section, step.direction),
    );
    if (last !== undefined && step !== undefined && !(last.laps && calledAt)) {
      points.push({
        headcode: last.headcode,
        signal: null,
        step,
        leaves: !last.laps && !buffers.has(last.end),
      });
    }
    const end = points.at(-1);
    if (last?.laps === true && end !== undefined) points.splice(-1, 1, { ...end, laps: true });
    out.set(train, points);
  }
  return out;
}

/** Something that moved the timetable on: a train placed, at a progress point, or gone. */
interface Progressed {
  readonly at: number;
  readonly train: TrainId;
}

/** The railway's progress, as the record tells it. */
interface Progress {
  /** Every time a train moved the timetable on, in order. */
  readonly progressed: readonly Progressed[];
  readonly placedAt: ReadonlyMap<TrainId, number>;
  readonly goneAt: ReadonlyMap<TrainId, number>;
}

const reaches = (point: ProgressPoint | undefined, section: SectionId, direction: Direction) =>
  point !== undefined && point.step.section === section && point.step.direction === direction;

/** The railway's progress through its trains' progress points, from the plant's record. */
function progressOf(
  points: ReadonlyMap<TrainId, readonly ProgressPoint[]>,
  records: readonly PlantRecord[],
): Progress {
  const next = new Map<TrainId, number>();
  const progressed: Progressed[] = [];
  const placedAt = new Map<TrainId, number>();
  const goneAt = new Map<TrainId, number>();
  const at = (train: TrainId, section: SectionId, direction: Direction, time: number): void => {
    const i = next.get(train) ?? 0;
    const point = points.get(train)?.[i];
    if (!reaches(point, section, direction)) return;
    next.set(train, point?.laps === true ? 0 : i + 1);
    progressed.push({ at: time, train });
  };
  for (const record of records) {
    switch (record.type) {
      case 'trainPlaced':
        if (!points.has(record.train)) break;
        placedAt.set(record.train, record.at);
        progressed.push({ at: record.at, train: record.train });
        at(record.train, record.sections.at(-1) as SectionId, record.direction, record.at);
        break;
      case 'trainEntered':
        at(record.train, record.section, record.direction, record.at);
        break;
      case 'endsChanged':
        // A train calling where it turns round faces its call's signal once it has changed ends.
        at(record.train, record.head, record.direction, record.at);
        break;
      case 'trainGone':
        if (!points.has(record.train)) break;
        goneAt.set(record.train, record.at);
        progressed.push({ at: record.at, train: record.train });
        break;
      default:
        break;
    }
  }
  return { progressed, placedAt, goneAt };
}

/** A spell the railway stood still, with trains on it or due. */
interface Still {
  readonly from: number;
  /** When it moved again, or the end of the run. */
  readonly to: number;
}

/**
 * The spells from `from` to `end` in which no train moved the timetable on, while some train was
 * on the railway or due on it, as `remaining` tells. A spell with the railway empty starts once
 * the next train is due, from `dues`.
 */
function stillSpells(
  progress: Progress,
  from: number,
  end: number,
  remaining: (at: number) => readonly TrainId[],
  dues: readonly number[],
): Still[] {
  const spells: Still[] = [];
  let last = from;
  const times = [...new Set(progress.progressed.map((p) => p.at))].filter((t) => t > from);
  for (const time of [...times, end]) {
    if (remaining(last).length === 0) {
      const after = last;
      last = Math.min(time, ...dues.filter((d) => d > after && remaining(d).length > 0));
    }
    if (time > last && remaining(last).length > 0) spells.push({ from: last, to: time });
    last = time;
  }
  return spells;
}

/** When each train is due on the railway, by the timetable's first working in its chain. */
function duesOf(plan: TimetablePlan, startsAt: number): Map<TrainId, number> {
  return new Map(
    [...plan.chains].map(([train, chain]) => [
      train,
      startsAt + (plan.workings.get(chain[0] as Headcode)?.dueMs ?? 0),
    ]),
  );
}

/** The trains on the railway at a time, and those due on it by then but not yet placed. */
function remainingAt(
  plan: TimetablePlan,
  progress: Progress,
  startsAt: number,
): (at: number) => TrainId[] {
  const due = duesOf(plan, startsAt);
  return (at) =>
    [...due]
      .filter(([train, dueAt]) => {
        const placed = progress.placedAt.get(train);
        const gone = progress.goneAt.get(train);
        if (gone !== undefined && gone <= at) return false;
        return placed !== undefined ? placed <= at : dueAt <= at;
      })
      .map(([train]) => train);
}

/** When the timetable started: its first train's placing, since a train standing at a signal is
 * placed on the plant's first tick. Null if no train ever was. */
const startOf = (progress: Progress): number | null =>
  progress.placedAt.size === 0 ? null : Math.min(...progress.placedAt.values());

/**
 * The longest the railway stood still in a run, in ms, from when its timetable started: what
 * `LONGEST_STILL_MS` is measured from. 0 if it never started.
 */
export function longestStill(plan: TimetablePlan, history: History): number {
  const progress = progressOf(progressPoints(plan), plantRecords(history));
  const startsAt = startOf(progress);
  if (startsAt === null) return 0;
  const end = history.at(-1)?.time ?? 0;
  const dues = [...duesOf(plan, startsAt).values()];
  const spells = stillSpells(progress, startsAt, end, remainingAt(plan, progress, startsAt), dues);
  return Math.max(0, ...spells.map((s) => s.to - s.from));
}

/** When the last fault ended, or 0 with none. */
function healedAt(history: History): number {
  let healed = 0;
  for (const e of history) {
    if (e.kind === 'fault' && e.phase === 'end') healed = Math.max(healed, e.time);
  }
  return healed;
}

/** Every step on a signal's approach, berths included, in any area: where a train may register. */
function approachSteps(layout: Layout): Set<string> {
  const steps = new Set<string>();
  for (const area of layout.areas) {
    for (const { steps: list } of areaModel(layout, area.id).approaches.values()) {
      for (const s of list) steps.add(`${s.section}|${s.direction}`);
    }
  }
  return steps;
}

/**
 * Each train's head, as the record puts it at a time, whether it entered a section since, and
 * whether it overran and is waiting for a signaller.
 */
function headsAt(
  records: readonly PlantRecord[],
  progressed: readonly Progressed[],
  at: number,
  since: number,
): Map<TrainId, { head: Step; moved: boolean; overran: boolean }> {
  const heads = new Map<TrainId, { head: Step; moved: boolean }>();
  for (const r of records) {
    if (r.at > at) break;
    const moved = r.at > since;
    if (r.type === 'trainPlaced') {
      heads.set(r.train, {
        head: { section: r.sections.at(-1) as SectionId, direction: r.direction },
        moved,
      });
    } else if (r.type === 'trainEntered') {
      heads.set(r.train, { head: { section: r.section, direction: r.direction }, moved });
    } else if (r.type === 'endsChanged') {
      const was = heads.get(r.train);
      heads.set(r.train, {
        head: { section: r.head, direction: r.direction },
        moved: was?.moved ?? false,
      });
    } else if (r.type === 'trainGone') {
      heads.delete(r.train);
    }
  }
  const overran = overranBy(records, progressed, at);
  return new Map(
    [...heads].map(([train, { head, moved }]) => [
      train,
      { head, moved, overran: overran.has(train) },
    ]),
  );
}

/**
 * The trains that passed the end of their authority, or a signal at danger, by `at`, and haven't
 * moved the timetable on since: reached a progress point, or been placed again. Rolling on as it
 * brakes, or registered again off its working's path, where the dispatcher has no route for it, a
 * train still waits for a signaller (T8's hunt).
 */
function overranBy(
  records: readonly PlantRecord[],
  progressed: readonly Progressed[],
  at: number,
): Set<TrainId> {
  const overrun = new Map<TrainId, number>();
  for (const r of records) {
    if (r.at > at) break;
    if (r.type === 'incident' && (r.kind === 'authorityOverrun' || r.kind === 'spad')) {
      overrun.set(r.train, r.at);
    }
  }
  for (const p of progressed) {
    if (p.at > at) break;
    if (p.at > (overrun.get(p.train) ?? Infinity)) overrun.delete(p.train);
  }
  return new Set(overrun.keys());
}

export interface TimetableRecoversOptions {
  /** How long the railway may stand still once the faults end. Default `RECOVERY_MS`. */
  readonly withinMs?: number;
  /** The bug the run planted, so each area's journal is folded with the rules it kept. */
  readonly planted?: PlantedBug;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/**
 * The sections an area suspected from before `healed`, when the faults ended, until `time`
 * without a break, each as `section (since s)`: a suspicion that outlasted the faults, which only a
 * signaller examining the line could clear (milestone 5's open question 3, decision 0023). Only
 * one a fault could have begun: an area that suspects a section for nothing has a bug (0034).
 */
export function suspicionOutlasting(
  beliefs: ReadonlyMap<string, AreaBeliefs>,
  healed: number,
  time: number,
  causes: Causes,
): string[] {
  return [...beliefs.values()]
    .flatMap((b) =>
      outlastingIn(b.suspect, heardBy(b, healed), time, (s, at) => causes.suspicion(b, s, at)),
    )
    .sort();
}

/**
 * The points an area held out of correspondence from before `healed` until `time` without a break,
 * each as `points (since s)`: points no route has thrown the other way since, which only a
 * signaller swinging them could prove (milestone 5, T5, and decision 0010). Only points a fault
 * was on as they were lost (0034).
 */
export function correspondenceOutlasting(
  beliefs: ReadonlyMap<string, AreaBeliefs>,
  healed: number,
  time: number,
  causes: Causes,
): string[] {
  return [...beliefs.values()]
    .flatMap((b) =>
      outlastingIn(b.lostPoints, heardBy(b, healed), time, (p, at) => causes.points(b, p, at)),
    )
    .sort();
}

/**
 * The trains an area held under an emergency stop for a section from before `healed` until
 * `time` without a break, each with the section: a stop whose cause the train may stand in, which
 * only a signaller examining the line could lift (milestone 5, T6, and decision 0025). Only a stop
 * for a section that something but the train itself could have made read occupied (0034).
 */
export function stopsOutlasting(
  beliefs: ReadonlyMap<string, AreaBeliefs>,
  healed: number,
  time: number,
  causes: Causes,
): Map<TrainId, { readonly section: SectionId; readonly since: number }> {
  const found = new Map<TrainId, { section: SectionId; since: number }>();
  for (const area of beliefs.values()) {
    for (const [train, timeline] of area.stops) {
      const section = valueAt(timeline, healed);
      if (section === null || valueAt(timeline, time) !== section) continue;
      if (timeline.changes.some((c) => c.time > healed && c.time <= time && c.value !== section)) {
        continue;
      }
      const began = timeline.changes.findLast((c) => c.time <= healed && c.value === section);
      const since = began?.time ?? 0;
      if (causes.occupied(area, section, train, since)) found.set(train, { section, since });
    }
  }
  return found;
}

/**
 * When an area could first hear what the faults did, once they ended at `healed`: within its
 * cycle after, since what the field reports of a fault's end is what shows it what the fault did
 * (T8's hunt: points whose detection stuck mid throw read out of correspondence as the lie ended,
 * 6 ms after the faults did). An area away as they ended hears it within a cycle of coming back
 * (T8's last round: seed 2621 of chaos `all`, the terminus back 1 s after a kill ended, and finding
 * a failed track circuit's clearing with nothing to explain it).
 */
function heardBy(beliefs: AreaBeliefs, healed: number): number {
  const away = beliefs.away.find((a) => a.from <= healed && (a.to === null || a.to > healed));
  const back = away === undefined ? healed : (away.to ?? Infinity);
  return back + DEFAULT_AREA_CYCLE_MS;
}

/**
 * The ids true in an area's timelines from `by`, when it could first hear the faults end, as
 * `heardBy` says, until `time` without a break, and that something could have caused as they began.
 */
function outlastingIn(
  timelines: ReadonlyMap<string, Timeline<boolean>>,
  by: number,
  time: number,
  caused: (id: string, at: number) => boolean,
): string[] {
  const found: string[] = [];
  const heard = Math.min(by, time);
  for (const [id, timeline] of timelines) {
    if (!valueAt(timeline, heard) || !valueAt(timeline, time)) continue;
    if (timeline.changes.some((c) => c.time > heard && c.time <= time && !c.value)) continue;
    const since = timeline.changes.findLast((c) => c.time <= heard && c.value)?.time ?? 0;
    if (caused(id, since)) found.push(`${id} (since ${seconds(since)})`);
  }
  return found.sort();
}

/**
 * The violation for a spell the railway stood still, from `from` until `time`, with `trains` on it
 * or due: `expected` if any of them stands where no approach reaches, or if an area still suspects
 * a section, holds points out of correspondence, or holds a train standing in a section under an
 * emergency stop for that section, as it did before the faults ended. Standing means it entered no
 * section for as long as an authority lasts, as a stranded train has.
 */
function standingStill(
  records: readonly PlantRecord[],
  progressed: readonly Progressed[],
  approaches: ReadonlySet<string>,
  trains: readonly TrainId[],
  from: number,
  time: number,
  after: string,
  outlasting: () => Outlasting,
): RailwayViolation {
  const heads = headsAt(records, progressed, time, time - DEFAULT_TTL_MS);
  const on = trains.filter((t) => heads.has(t));
  const due = trains.filter((t) => !heads.has(t));
  const sections = sorted(on.map((t) => (heads.get(t) as { head: Step }).head.section));
  const what = [
    on.length > 0 ? `${on.join(', ')} on it reached no call and didn't leave` : '',
    due.length > 0 ? `${due.join(', ')} due didn't enter` : '',
  ].filter((w) => w !== '');
  const violation: RailwayViolation = {
    invariant: TIMETABLE_RECOVERS,
    message: `The railway stood still from ${seconds(from)} to ${seconds(time)}, ${after}: ${what.join(', and ')}`,
    time,
    about: { trains: [...trains], ...(sections.length > 0 ? { sections } : {}) },
  };
  const standing = on.filter((t) => !(heads.get(t) as { moved: boolean }).moved);
  const doubted = outlasting();
  const stands = whyStanding(records, standing, heads, approaches, doubted.causes, time);
  if (stands !== undefined) return { ...violation, expected: stands };
  // A train standing under a stop for the section its head is in, by the plant's record.
  const under = standing
    .map((t) => {
      const stop = doubted.stops.get(t);
      const head = (heads.get(t) as { head: Step }).head;
      return stop?.section === head.section
        ? `${t} (${stop.section}, since ${seconds(stop.since)})`
        : '';
    })
    .filter((w) => w !== '');
  const doubts = doubtsOutlasting({ ...doubted, under });
  return doubts === undefined ? violation : { ...violation, expected: doubts };
}

/** `they` for several trains, `it` for one, and the verb to match. */
const pronouns = (trains: readonly TrainId[]) =>
  trains.length === 1
    ? { stands: 'stands', it: 'it', them: 'it' }
    : { stands: 'stand', it: 'they', them: 'them' };

/**
 * Why trains standing still are expected to: the plant stopped one for good, one overran its
 * authority, or one stands where no signal's approach reaches, left there by a stop or a lapse that
 * something could have caused (0034). Undefined if none does.
 */
function whyStanding(
  records: readonly PlantRecord[],
  standing: readonly TrainId[],
  heads: ReturnType<typeof headsAt>,
  approaches: ReadonlySet<string>,
  causes: Causes,
  time: number,
): string | undefined {
  const wrecked = standing.filter((t) => stoppedForGood(records, t, time));
  if (wrecked.length > 0) {
    const p = pronouns(wrecked);
    return `${wrecked.join(', ')} ${p.stands} where the plant stopped ${p.them} for good, struck or derailed, which the safety invariants judge`;
  }
  const overran = standing.filter((t) => heads.get(t)?.overran === true);
  const stranded = standing.filter((t) => {
    const h = heads.get(t) as { head: Step; overran: boolean };
    if (h.overran || approaches.has(`${h.head.section}|${h.head.direction}`)) return false;
    return causes.stranded(t, time);
  });
  const o = pronouns(overran);
  const n = pronouns(stranded);
  const why = [
    overran.length > 0
      ? `${overran.join(', ')} ${o.stands} past the end of authority ${o.it} overran, until a signaller sends ${o.them} on`
      : '',
    stranded.length > 0
      ? `${stranded.join(', ')} ${n.stands} where no signal's approach reaches, so ${n.it} can't register again until a signaller moves ${n.them}`
      : '',
  ].filter((w) => w !== '');
  return why.length > 0 ? `${why.join(', and ')} (decision 0011)` : undefined;
}

/**
 * Whether the plant had stopped a train for good by `time`: it struck an obstruction, collided, ran
 * through points or derailed. The plant never moves it again, and the invariants on the incident
 * judge whether it should have happened (milestone 5, T6).
 */
function stoppedForGood(records: readonly PlantRecord[], train: TrainId, time: number): boolean {
  return records.some(
    (r) =>
      r.type === 'incident' &&
      r.at <= time &&
      ('trains' in r ? r.trains.includes(train) : 'train' in r && r.train === train) &&
      (r.kind === 'obstructionStruck' ||
        r.kind === 'collision' ||
        r.kind === 'runThrough' ||
        r.kind === 'derailment'),
  );
}

/** What the areas believed in a run, and what could have caused it. */
interface Known {
  readonly beliefs: ReadonlyMap<string, AreaBeliefs>;
  readonly causes: Causes;
}

function knownOf(layout: Layout, history: History, planted: PlantedBug | undefined): Known {
  const beliefs = areaBeliefs(layout, history, planted);
  return { beliefs, causes: causesOf(layout, history, beliefs) };
}

/** What an area still doubted from before the faults ended, for `doubtsOutlasting`. */
interface Outlasting {
  readonly suspect: readonly string[];
  readonly lost: readonly string[];
  readonly stops: ReadonlyMap<TrainId, { readonly section: SectionId; readonly since: number }>;
  readonly causes: Causes;
}

/**
 * Why a standstill is expected, from what an area still doubted that it doubted before the faults
 * ended: suspect sections, points out of correspondence, and trains standing under an emergency
 * stop for the section they stand in. Undefined if it doubted nothing.
 */
function doubtsOutlasting({
  suspect,
  lost,
  under,
}: {
  readonly suspect: readonly string[];
  readonly lost: readonly string[];
  readonly under: readonly string[];
}): string | undefined {
  const doubts = [
    suspect.length > 0
      ? `${suspect.join(', ')} ${suspect.length === 1 ? 'was' : 'were'} still suspect from before the faults ended, which only a signaller examining the line could clear (decision 0023)`
      : '',
    lost.length > 0
      ? `points ${lost.join(', ')} were still out of correspondence from before the faults ended, which only a signaller swinging them could prove (decision 0010)`
      : '',
    under.length > 0
      ? `${under.join(', ')} stood under an emergency stop from before the faults ended, for the section ${under.length === 1 ? 'it stands' : 'each stands'} in, which only a signaller examining the line could lift (decision 0025)`
      : '',
  ].filter((w) => w !== '');
  return doubts.length === 0 ? undefined : doubts.join(', and ');
}

/**
 * Once the faults end, the railway never stands still for longer than `withinMs` while trains
 * are on it or due: within that time some train reaches its next call, enters the railway, or
 * leaves it, judged on the plant's notes and the timetable. Judged on the railway as a whole, not
 * train by train, since a train may rightly wait as long as a single line is busy: a train that
 * never moves again is found once the trains it might be waiting for have gone. Trains that lap
 * never go, and wait for nothing longer than another crossing in front of them, so each of those is
 * judged on its own too (milestone 6, T8). A spell in which a
 * train stands where no signal's approach reaches, and so can't register again until a signaller
 * moves it (decision 0011), is `expected`, as is one in which an area still suspects a section it
 * suspected before the faults ended (decision 0023), or still holds points out of correspondence
 * that it held so before they ended (decision 0010). Each only if a fault on the record could have
 * begun it, so an area that doubts for nothing is still found (decision 0034). A run cut short before a spell's time is up has
 * nothing to judge for it.
 * @throws RangeError for a `withinMs` that isn't a positive whole number.
 */
export function timetableRecovers(
  layout: Layout,
  plan: TimetablePlan,
  options: TimetableRecoversOptions = {},
): RailwayInvariant {
  const withinMs = options.withinMs ?? RECOVERY_MS;
  if (!Number.isSafeInteger(withinMs) || withinMs <= 0) {
    throw new RangeError(
      `timetableRecovers: withinMs must be a positive whole number, got ${String(withinMs)}`,
    );
  }
  const points = progressPoints(plan);
  const approaches = approachSteps(layout);
  return {
    name: TIMETABLE_RECOVERS,
    check(history) {
      const records = plantRecords(history);
      const end = history.at(-1)?.time ?? 0;
      const healed = healedAt(history);
      const progress = progressOf(points, records);
      const startsAt = startOf(progress);
      if (startsAt === null) {
        if (plan.workings.size === 0 || healed + withinMs > end) return [];
        return [
          {
            invariant: TIMETABLE_RECOVERS,
            message: `No train was on the railway by ${seconds(healed + withinMs)}, ${seconds(withinMs)} after the faults ended: the timetable never started`,
            time: healed + withinMs,
            about: {},
          },
        ];
      }
      const remaining = remainingAt(plan, progress, startsAt);
      const found: RailwayViolation[] = [];
      let known: Known | undefined;
      const outlasting = (time: number) => () => {
        known ??= knownOf(layout, history, options.planted);
        const { beliefs, causes } = known;
        return {
          suspect: suspicionOutlasting(beliefs, healed, time, causes),
          lost: correspondenceOutlasting(beliefs, healed, time, causes),
          stops: stopsOutlasting(beliefs, healed, time, causes),
          causes,
        };
      };
      const dues = [...duesOf(plan, startsAt).values()];
      for (const spell of stillSpells(progress, healed, end, remaining, dues)) {
        const time = spell.from + withinMs;
        if (time >= spell.to) continue;
        const trains = sorted(remaining(time));
        if (trains.length === 0) continue;
        const since =
          spell.from === healed ? 'the faults ended' : 'a train last moved the timetable on';
        found.push(
          standingStill(
            records,
            progress.progressed,
            approaches,
            trains,
            spell.from,
            time,
            `${seconds(withinMs)} after ${since}`,
            outlasting(time),
          ),
        );
      }
      if (found.length > 0) return found;
      // The railway kept moving: did every train that laps?
      return lapsMissed(points, progress, remaining, [healed, end], withinMs, (time, from, after) =>
        standingStill(
          records,
          progress.progressed,
          approaches,
          sorted(remaining(time)),
          from,
          time,
          after,
          outlasting(time),
        ),
      );
    },
  };
}

/**
 * Each train that laps and moved on no way for `withinMs`, while the railway did: reached no call
 * and came round no lap. `standing` says how the railway stood then, and why that was expected, if
 * it was.
 */
function lapsMissed(
  points: ReadonlyMap<TrainId, readonly ProgressPoint[]>,
  progress: Progress,
  remaining: (at: number) => readonly TrainId[],
  [healed, end]: readonly [healed: number, end: number],
  withinMs: number,
  standing: (time: number, from: number, after: string) => RailwayViolation,
): RailwayViolation[] {
  const found: RailwayViolation[] = [];
  for (const [train, lap] of points) {
    if (lap.at(-1)?.laps !== true) continue;
    const own = { ...progress, progressed: progress.progressed.filter((p) => p.train === train) };
    const its = (at: number) => remaining(at).filter((t) => t === train);
    for (const { from, to } of stillSpells(own, healed, end, its, [])) {
      const time = from + withinMs;
      if (time >= to || its(time).length === 0) continue;
      const after = `${seconds(withinMs)} after ${from === healed ? 'the faults ended' : 'it last did'}`;
      const still = standing(time, from, after);
      found.push({
        ...still,
        message: `${train} reached no call and came round no lap from ${seconds(from)} to ${seconds(time)}, ${after}, while the railway moved`,
        about: { ...still.about, trains: [train] },
      });
    }
  }
  return found;
}

/** The workings the dispatcher had started and not ended when the run ended, by its journal. */
function runningAtEnd(plan: TimetablePlan, dispatcher: string, history: History): WorkingPlan[] {
  let working: DispatcherState = INITIAL_DISPATCHER_STATE;
  for (const { event } of streamEvents<DispatcherEvent>(history, dispatcher)) {
    working = onDispatcherEvent(working, event);
  }
  return Object.entries(working.workings)
    .filter(([, w]) => w.phase !== 'ended')
    .map(([headcode]) => plan.workings.get(headcode))
    .filter((w): w is WorkingPlan => w !== undefined);
}

/**
 * Why an overlap an area holds locked for a neighbour's route is expected: as the neighbour's
 * holding that route is, while it does (T8's hunt). Undefined if it isn't.
 */
function overlapHeld(
  states: ReadonlyMap<string, AreaState>,
  state: AreaState,
  route: string,
  whyHeld: (area: string, locked: readonly SectionId[]) => string | undefined,
): string | undefined {
  const by = state.fringeLocks[route]?.by ?? '';
  const owner = states.get(by)?.routes[route];
  return owner === undefined ? undefined : whyHeld(by, owner.locked);
}

/** Each area's state when the run ended, its journal folded with its own `onEvent`. */
function finalStates(
  layout: Layout,
  models: ReadonlyMap<string, ReturnType<typeof plantedAreaModel>>,
  history: History,
): Map<string, AreaState> {
  const states = new Map<string, AreaState>();
  for (const [area, model] of models) {
    let state: AreaState = model.initial;
    for (const { event } of streamEvents<InterlockingEvent>(history, areaStreamId(layout, area))) {
      state = model.onEvent(state, event);
    }
    states.set(area, state);
  }
  return states;
}

/**
 * The trains that, when the run ends, stand past the end of authority they overran, waiting for a
 * signaller, each with the sections under it, by the plant's record.
 */
function overranAtEnd(
  layout: Layout,
  points: ReadonlyMap<TrainId, readonly ProgressPoint[]>,
  history: History,
  end: number,
): Map<TrainId, ReadonlySet<SectionId>> {
  const records = plantRecords(history);
  const overran = overranBy(records, progressOf(points, records).progressed, end);
  const railway = railwayOf(layout);
  for (const r of records) railway.apply(r);
  return new Map(
    [...railway.trains]
      .filter(([train]) => overran.has(train))
      .map(([train, { sections }]) => [train, new Set(sections)]),
  );
}

/**
 * Why a route left locked over `locked` is expected: a train that overran stands in it, until a
 * signaller sends it on. Undefined if none does.
 */
function heldUnder(
  overran: ReadonlyMap<TrainId, ReadonlySet<SectionId>>,
  locked: readonly SectionId[],
): string | undefined {
  const under = sorted(
    [...overran]
      .filter(([, sections]) => locked.some((s) => sections.has(s)))
      .map(([train]) => train),
  );
  if (under.length === 0) return undefined;
  const one = under.length === 1;
  return `${under.join(', ')} ${one ? 'stands' : 'stand'} in it past the end of authority ${one ? 'it' : 'they'} overran, until a signaller sends ${one ? 'it' : 'them'} on (decision 0011)`;
}

/**
 * Why a route an area holds over `locked` waits for a signaller, if it does: an area can't release
 * it over a section it still suspects, and one suspected from before the faults ended until `end`,
 * the suspicion outlasting them, only a signaller examining the line could clear (decision 0023).
 * The areas' beliefs are folded once, on the first call.
 */
function suspectHolding(
  layout: Layout,
  history: History,
  planted: PlantedBug | undefined,
  end: number,
): (area: string, locked: readonly SectionId[]) => string | undefined {
  const healed = healedAt(history);
  let known: Known | undefined;
  return (area, locked) => {
    known ??= knownOf(layout, history, planted);
    const { beliefs, causes } = known;
    const b = beliefs.get(area);
    if (b === undefined) return undefined;
    const suspect = new Map([...b.suspect].filter(([s]) => locked.includes(s)));
    const outlasting = outlastingIn(suspect, heardBy(b, healed), end, (s, at) =>
      causes.suspicion(b, s, at),
    );
    if (outlasting.length === 0) return undefined;
    const one = outlasting.length === 1;
    return `${outlasting.join(', ')} ${one ? 'was' : 'were'} still suspect from before the faults ended, which only a signaller examining the line could clear (decision 0023)`;
  };
}

/**
 * When the run ends, every route an area holds, set or releasing, every overlap it holds for a
 * neighbour's route, and every section it holds locked for a train on an approach, is for a
 * working still running, by the dispatcher's journal: one it has started and not ended. Each
 * area's and the dispatcher's events are folded with their own `onEvent`. A route held under a
 * train that overran, standing in it until a signaller sends it on, is `expected`, as its
 * standstill is (T8's hunt), and so is one over a section its area still suspects from before the
 * faults ended, which only a signaller examining the line could clear (decision 0023), if a fault
 * on the record could have begun the suspicion (decision 0034). An overlap held for a neighbour's
 * route is `expected` as the neighbour's holding that route is.
 */
export function noRoutesLeftLocked(
  layout: Layout,
  plan: TimetablePlan,
  planted?: PlantedBug,
): RailwayInvariant {
  const models = new Map(layout.areas.map((a) => [a.id, plantedAreaModel(layout, a.id, planted)]));
  const dispatcher = dispatcherStreamId(plan);
  const points = progressPoints(plan);
  return {
    name: NO_ROUTES_LEFT_LOCKED,
    check(history) {
      const end = history.at(-1)?.time ?? 0;
      const overran = overranAtEnd(layout, points, history, end);
      const running = runningAtEnd(plan, dispatcher, history);
      const routes = new Set(running.flatMap((w) => w.routes.map((r) => r.id)));
      const trains = new Set(running.map((w) => w.train));
      const found: RailwayViolation[] = [];
      const heldSuspect = suspectHolding(layout, history, planted, end);
      const whyHeld = (area: string, locked: readonly SectionId[]) =>
        heldUnder(overran, locked) ?? heldSuspect(area, locked);
      const states = finalStates(layout, models, history);
      for (const [area, state] of states) {
        const left = (
          message: string,
          about: RailwayViolation['about'],
          expected?: string,
        ): void => {
          found.push({
            invariant: NO_ROUTES_LEFT_LOCKED,
            message: `When the run ended, area ${area} ${message}, for no working still running`,
            time: end,
            entity: `area/${area}`,
            about: { areas: [area], ...about },
            ...(expected === undefined ? {} : { expected }),
          });
        };
        for (const [route, lock] of Object.entries(state.routes)) {
          if (routes.has(route)) continue;
          const signal = layout.routeTable.find((r) => r.id === route)?.entrance;
          left(
            `held ${route} ${lock.phase}`,
            {
              sections: sorted(lock.locked),
              ...(signal === undefined ? {} : { signals: [signal] }),
            },
            whyHeld(area, lock.locked),
          );
        }
        for (const route of sorted(Object.keys(state.fringeLocks))) {
          if (routes.has(route)) continue;
          left(
            `held the overlap of ${route} locked`,
            {},
            overlapHeld(states, state, route, whyHeld),
          );
        }
        for (const [train, sections] of Object.entries(state.trainLocks)) {
          if (trains.has(train) || sections.length === 0) continue;
          left(`held ${sorted(sections).join(', ')} locked for train ${train}`, {
            sections: sorted(sections),
            trains: [train],
          });
        }
      }
      return found;
    },
  };
}
