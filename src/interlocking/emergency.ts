// The emergency stop (milestone 5, T6; decision 0025): an occupation the area didn't expect inside
// a train's authority, ahead of it, stops the train, and the stop can't be refused. Each rule is a
// function of its own, named for what it checks, so milestone 7's mutation testing can break one
// at a time. All of it is pure, like the fold (decision 0009): the actor hands it the trains' last
// reports, which it keeps per run, and persists what it returns.
import type { RadioUplink, TrainHead, TrainId } from '../field/index.js';
import type { Route, SectionId, Step } from '../layout/index.js';
import { detection, outOfCorrespondence } from './correspondence.js';
import { occupancy, reads, type AreaModel } from './fold.js';
import type { AreaState, EmergencyCause, InterlockingEvent, TrainAuthority } from './protocol.js';

/** A step of a train's authority ahead of its head, and how far beyond the head it begins. */
interface Ahead {
  readonly step: Step;
  /** How far the head is from where the step begins, in metres: 0 for the head's own. */
  readonly from: number;
  /** Whether it's the head's own section. */
  readonly own: boolean;
}

/** What the area knows of where a train is: its last report's head, and how far it may be past. */
export interface Whereabouts {
  readonly head: TrainHead;
  /**
   * How far past its reported head the train may have run by now, in metres: since the report
   * came, and as long again as a report may take to come, by `emergencyReach`.
   */
  readonly reach: number;
  /**
   * How far past its reported head it may have run by a moment on the area's clock, by
   * `emergencyReach` from the report's sending, with `staleAfterMs` for the clocks (T8).
   */
  readonly reachBy?: (at: number) => number;
}

/**
 * How far a train may have run in `ms` from a report at `speed`, in metres: accelerating at
 * `acceleration` all the while, but never faster than `lineSpeed`, and 10 m more, as a report's
 * margin is (decision 0023). The train itself may be anywhere in it, so nothing there is a cause.
 */
export function emergencyReach(
  speed: number,
  ms: number,
  acceleration: number,
  lineSpeed: number,
): number {
  const t = ms / 1_000;
  const accelerating = speed * t + (acceleration * t * t) / 2;
  return 10 + Math.min(accelerating, Math.max(speed, lineSpeed) * t);
}

/**
 * Whether a section's axle counter reads it clear: no train's axles have come into it, so what
 * occupies it, however close ahead of a train, isn't the train (T8's hunt: an obstruction 14 m
 * ahead of a train's report, inside its reach, its track circuit occupied and its counter clear).
 */
function uncounted(model: AreaModel, state: AreaState, section: SectionId): boolean {
  return model.counted.has(section) && state.sections[section]?.readings?.axleCounter === false;
}

/** How far a train may have run by when a section was first seen occupied, or by now. */
function reachTo(where: Whereabouts, occupiedAt: number | undefined): number {
  if (occupiedAt === undefined || where.reachBy === undefined) return where.reach;
  return Math.min(where.reach, where.reachBy(occupiedAt));
}

/**
 * The steps of a train's current authority from its head's on, facing the way it runs. For a train
 * coming in from a neighbour, its head beyond this area and its authority beginning on a fringe
 * section, every step: the fringe section as its own, since the head may be in it by now, and the
 * rest from that section's length on, the nearest they can be (T8's hunt: a train accepted over a
 * section gone occupied ran into it, as the area couldn't stop it till its head came in). None if
 * the head is elsewhere off it, as for one that has run on past the boundary its authority ends at.
 * A head behind its steps, in a section of a route the area has released as the train left it,
 * is an old report's: the train has moved on into the first step, which is its own, and every
 * step is counted from there (T8's last round: seed 2432 of chaos `heavy`, b2's last report 14 s
 * old under a radio loss, from J_T8, released since, and an obstruction falling on J_T15 ahead).
 */
export function stepsAhead(model: AreaModel, train: TrainAuthority, head: TrainHead): Ahead[] {
  const length = (s: SectionId) => model.lengths.get(s) ?? 0;
  const first = train.steps[0];
  const coming =
    first !== undefined &&
    model.fringe.includes(first.section) &&
    head.section !== first.section &&
    !model.sections.includes(head.section);
  if (coming || (first !== undefined && behindItsSteps(model, train, head))) {
    let from = 0;
    return train.steps.map((step, i) => {
      const ahead = { step, from, own: i === 0 };
      from += length(step.section);
      return ahead;
    });
  }
  const at = train.steps.findIndex(
    (s) => s.section === head.section && s.direction === head.direction,
  );
  if (at === -1) return [];
  let from = length(head.section) - head.offset;
  return train.steps.slice(at).map((step, i) => {
    if (i === 0) return { step, from: 0, own: true };
    const ahead = { step, from, own: false };
    from += length(step.section);
    return ahead;
  });
}

/**
 * Whether a head is off a train's steps, in a section of the routes of its authority, or of those
 * it has left behind, which its authority no longer names (milestone 6, T8).
 */
function behindItsSteps(model: AreaModel, train: TrainAuthority, head: TrainHead): boolean {
  if (train.steps.some((s) => s.section === head.section)) return false;
  return [...train.routes.map((r) => r.route), ...(train.behind ?? [])].some((r) =>
    model.routes.get(r)?.steps.some((s) => s.section === head.section),
  );
}

/**
 * Whether a step's points are ahead of a head in it: on its own section, only those at the joint
 * it runs toward. A train's own section's points behind it may be under it.
 */
function pointsAhead(model: AreaModel, ahead: Ahead): string[] {
  const { section, direction } = ahead.step;
  const ends = model.layout.sections.find((s) => s.id === section)?.ends ?? [];
  const front = direction === 'up' ? ends[1] : ends[0];
  return [...model.points.values()]
    .filter((p) => p.section === section && (!ahead.own || p.joint === front))
    .map((p) => p.id);
}

/**
 * Occupied ahead: a section of the authority beyond the head's that reads occupied or unknown, or
 * that the area suspects of anything but this train, which isn't a cause: a suspicion about the
 * train itself is about where it may be (decision 0023). Unknown counts only once the area has had
 * its field's first full report since it started: before that, every section is unknown, and a
 * restart would stop every train for a field cycle.
 */
export function occupiedAhead(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  section: SectionId,
  reported: boolean,
): EmergencyCause | null {
  if (!model.sections.includes(section)) return null;
  const suspicion = state.suspect[section];
  if (suspicion !== undefined && suspicion.train !== train) return { section, why: 'suspect' };
  const read = reads(state, section);
  if (read === true) return { section, why: 'occupied' };
  if (read === 'unknown' && reported) return { section, why: 'unknown' };
  return null;
}

/**
 * Points ahead not where the route needs them: a set of points the authority's route runs over,
 * on a step ahead of the head, that the area believes undetected there, or holds out of
 * correspondence (decision 0010). Unknown counts as occupancy does, once the area has had a full
 * report.
 */
export function misplacedAhead(
  model: AreaModel,
  state: AreaState,
  routes: readonly Route[],
  ahead: Ahead,
  reported: boolean,
): EmergencyCause | null {
  const ids = new Set(pointsAhead(model, ahead));
  for (const route of routes) {
    if (!route.steps.some((s) => s.section === ahead.step.section)) continue;
    for (const [points, position] of Object.entries(route.points)) {
      if (!ids.has(points)) continue;
      const detected = detection(state, points);
      if (detected === position || (detected === 'unknown' && !reported)) continue;
      return {
        points,
        why: outOfCorrespondence(state, points) ? 'outOfCorrespondence' : 'undetected',
      };
    }
  }
  return null;
}

/** The first cause ahead of a train's head on its authority, and where its head was. */
export interface CauseAhead {
  readonly at: Step;
  readonly cause: EmergencyCause;
}

/**
 * What would stop a train now: the first section of its current authority ahead of where it may
 * be by now that reads occupied or unknown or is suspect, or the first set of points on its way
 * that isn't where its route needs it, by `occupiedAhead` and `misplacedAhead`. A section beginning
 * within the train's reach of its reported head may be the train itself, its head come into it,
 * so it's no cause: once it's beyond the reach, the train's own report would have said so. Its
 * reach, that is, by when the area first saw the section occupied, `occupiedAt`, if it knows: a
 * train that couldn't have got there by then isn't what occupies it, however near it is now (T8's
 * hunt: an obstruction 20 m into a stale report's 23 m reach, which the next report put the train
 * 13 m short of, was taken for the train until it ran onto it). Nor is a section whose axle
 * counter reads clear, `uncounted`: the train's axles would have been counted in. Points are never
 * the train. Null for a train under a stop already, one the area doesn't know, or one whose head
 * isn't on its authority.
 */
export function causeAhead(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  where: Whereabouts,
  reported: boolean,
  occupiedAt: ReadonlyMap<SectionId, number> = new Map(),
): CauseAhead | null {
  const { head } = where;
  const authority = state.trains[train];
  if (authority?.emergency !== undefined || authority === undefined) return null;
  const routes = authority.routes
    .map((r) => model.routes.get(r.route))
    .filter((r): r is Route => r !== undefined);
  const at: Step = { section: head.section, direction: head.direction };
  for (const ahead of stepsAhead(model, authority, head)) {
    const misplaced = misplacedAhead(model, state, routes, ahead, reported);
    if (misplaced !== null) return { at, cause: misplaced };
    const { section } = ahead.step;
    if (ahead.own) continue;
    if (
      ahead.from <= reachTo(where, occupiedAt.get(section)) &&
      !uncounted(model, state, section)
    ) {
      continue;
    }
    const occupied = occupiedAhead(model, state, train, ahead.step.section, reported);
    if (occupied !== null) return { at, cause: occupied };
  }
  return null;
}

/**
 * What would stop a train the area has heard nothing from since it started, so it may be anywhere
 * on its authority: only what can't be the train. A section of the authority occupied or suspect
 * whose axle counter reads it clear, `uncounted`, and points on its way not where its route needs
 * them. Its head is taken to be at the authority's first step (T8's last round: seed 2962 of
 * `heavy`, an obstruction falling on L_T7 as the single restarted, 75 m ahead of u2, which the
 * single couldn't stop until u2 reported, its head in L_T7 by then, its own section).
 */
export function causeAheadUnheard(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  reported: boolean,
): CauseAhead | null {
  const authority = state.trains[train];
  const first = authority?.steps[0];
  if (authority?.emergency !== undefined || authority === undefined || first === undefined) {
    return null;
  }
  const routes = authority.routes
    .map((r) => model.routes.get(r.route))
    .filter((r): r is Route => r !== undefined);
  for (const step of authority.steps) {
    const ahead = { step, from: 0, own: false };
    const misplaced = misplacedAhead(model, state, routes, ahead, reported);
    if (misplaced !== null) return { at: first, cause: misplaced };
    if (!uncounted(model, state, step.section)) continue;
    const occupied = occupiedAhead(model, state, train, step.section, reported);
    if (occupied !== null) return { at: first, cause: occupied };
  }
  return null;
}

/**
 * The emergency stops due: each train the area knows, in id order, with a cause ahead of where it
 * may be by its last report, or, heard nothing from since the area started, a cause that can't be
 * the train, by `causeAheadUnheard`. Each under a new version.
 */
export function emergencyEvents(
  model: AreaModel,
  state: AreaState,
  whereabouts: ReadonlyMap<TrainId, Whereabouts>,
  reported: boolean,
  occupiedAt: ReadonlyMap<SectionId, number> = new Map(),
): InterlockingEvent[] {
  const events: InterlockingEvent[] = [];
  let version = state.authorityVersion;
  for (const train of Object.keys(state.trains).sort()) {
    const where = whereabouts.get(train);
    const found =
      where === undefined
        ? causeAheadUnheard(model, state, train, reported)
        : causeAhead(model, state, train, where, reported, occupiedAt);
    if (found === null) continue;
    version += 1;
    events.push({ type: 'emergencyStopped', train, version, at: found.at, cause: found.cause });
  }
  return events;
}

/**
 * Whether a report shows a train standing under the emergency stop it holds: still, holding the
 * stop's version, which the area hasn't lifted. Its computer moves it no further until the area
 * gives it a new authority, so nothing ahead of its head is where it may have run to since.
 */
export function standingUnderStop(
  state: AreaState,
  report: Pick<RadioUplink, 'train' | 'speed' | 'holds'>,
): boolean {
  const train = state.trains[report.train];
  return train?.emergency !== undefined && report.speed === 0 && report.holds === train.version;
}

/**
 * Clear ahead: every section of the train's authority beyond its head's known clear and not
 * suspect, every set of points on its way detected where its route needs them, and every route of
 * it over a section beyond the head's still locked for the setting it was granted over. A route the
 * train has run through has released behind it, and so has the route a train stands at the end of
 * (`trainStopped`). As a train standing under its stop reports exactly where it is, nothing ahead of
 * its own section is taken for the train. A train whose head stands past the boundary its
 * authority ends at, in the next area's own track, has nothing of this area ahead of it, so it's
 * clear: it stopped across the boundary, and the next area's authority takes it on from there
 * (T8's last round: seed 3182 of `network`, u4 stopped with its head on L_T9 and its tail on
 * T_T15, held by the terminus for good). A head anywhere else off its steps isn't.
 */
export function clearAhead(
  model: AreaModel,
  state: AreaState,
  train: TrainAuthority,
  head: TrainHead,
): boolean {
  const ahead = stepsAhead(model, train, head);
  if (ahead.length === 0) return pastItsBoundary(model, train, head);
  const beyond = new Set(ahead.filter((a) => !a.own).map((a) => a.step.section));
  const over = (r: { readonly route: string }, sections: ReadonlySet<SectionId>): boolean =>
    model.routes.get(r.route)?.steps.some((s) => sections.has(s.section)) ?? false;
  const isLocked = (r: { readonly route: string; readonly setting: number }): boolean =>
    state.routes[r.route]?.setting === r.setting;
  if (!train.routes.filter((r) => over(r, beyond)).every(isLocked)) return false;
  // The points on the way are judged against the routes still locked over any step ahead.
  const all = new Set(ahead.map((a) => a.step.section));
  const routes = train.routes
    .filter((r) => over(r, all) && isLocked(r))
    .flatMap((r) => model.routes.get(r.route) ?? []);
  return ahead.every(
    (a) =>
      misplacedAhead(model, state, routes, a, true) === null &&
      (a.own ||
        !model.sections.includes(a.step.section) ||
        occupancy(state, a.step.section) === false),
  );
}

/** Whether a train's head is in the own track of the area its authority's boundary leads to. */
function pastItsBoundary(model: AreaModel, train: TrainAuthority, head: TrainHead): boolean {
  const { end } = train;
  if (!('boundary' in end)) return false;
  return model.layout.sections.find((s) => s.id === head.section)?.area === end.next;
}

/**
 * Whether a stop's cause in the section the train's head stands in is still there, as far as the
 * area can tell. A section that went occupied reads occupied for as long as the train is there,
 * whatever else is, so it's never seen to go. One that was unknown or suspect has gone once the
 * area knows it again and suspects nothing of it but the train. A cause ahead is judged by
 * `clearAhead`, and one the train has run through while braking is behind it.
 */
export function causeUnderTrain(state: AreaState, train: TrainId, head: TrainHead): boolean {
  const cause = state.trains[train]?.emergency?.cause;
  if (cause === undefined || !('section' in cause) || cause.section !== head.section) return false;
  if (cause.why === 'occupied') return true;
  const suspicion = state.suspect[cause.section];
  return (
    reads(state, cause.section) === 'unknown' ||
    (suspicion !== undefined && suspicion.train !== train)
  );
}

/**
 * The lift a train's report brings about: a train standing under its stop, with its cause gone
 * and its authority clear ahead of it again, has it back, under a new version (decision 0025). A
 * section that went occupied ahead of it, and that it braked into, is never seen to go, so that
 * stop is never lifted. Nor is one while the section its head stands in is suspect of anything but
 * the train: whatever it is may lie ahead of the head, and a stop for one cause doesn't show the
 * next (T8's last round: seed 2156 of chaos `heavy`, u2 stopped for L_P1 undetected, braking into
 * L_T2 with an obstruction 82 m in, suspect `detectors`, and lifted there).
 */
export function liftEvents(
  model: AreaModel,
  state: AreaState,
  report: Pick<RadioUplink, 'train' | 'speed' | 'holds' | 'head'>,
): InterlockingEvent[] {
  const train = state.trains[report.train];
  if (train?.emergency === undefined || !standingUnderStop(state, report)) return [];
  if (causeUnderTrain(state, report.train, report.head)) return [];
  const own = state.suspect[report.head.section];
  if (own !== undefined && own.train !== report.train) return [];
  if (!clearAhead(model, state, train, report.head)) return [];
  return [{ type: 'emergencyLifted', train: report.train, version: state.authorityVersion + 1 }];
}
