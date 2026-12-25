// Movement authority (decision 0011): registering trains, extending their authority through the
// routes the area clears, shortening it when a route is cancelled, and what a train's authority
// holds back from release. Every function here is pure, like the fold (decision 0009). Time is the
// actor's: it says which trains' authority is still live on its clock, and the functions take
// that as a set.
import type {
  AuthorityEnd,
  RadioDownlink,
  RadioUplink,
  TrainHead,
  TrainId,
} from '../field/index.js';
import type { AreaId, Route, RouteId, SectionId, SignalId } from '../layout/index.js';
import {
  occupancy,
  overlapHeld,
  reads,
  routeIsClear,
  sectionsHeld,
  setRoutes,
  settingKey,
  type AreaModel,
} from './fold.js';
import type {
  AreaState,
  Authority,
  InterlockingEvent,
  RouteLock,
  RouteSetting,
  TrainAuthority,
} from './protocol.js';
import { detection } from './correspondence.js';
import { passedEvents, releasesOf } from './release.js';

/** The authorities a train may be running on: the current one, and any a shortening replaced. */
const held = (train: TrainAuthority): Authority[] =>
  train.replaced === null ? [train] : [train, train.replaced];

/**
 * The route settings a live authority may still reach into: every route of each live train's
 * current authority, and of the one a shortening replaced until the train acknowledges it. A route
 * the train has left behind is released by sectional release, and stops counting then.
 */
export function reached(state: AreaState, live: ReadonlySet<TrainId>): Set<string> {
  const keys = new Set<string>();
  for (const [id, train] of Object.entries(state.trains)) {
    if (!live.has(id)) continue;
    for (const authority of held(train)) {
      for (const r of authority.routes) keys.add(settingKey(r.route, r.setting));
    }
  }
  return keys;
}

/** Where an authority over a route ends: its exit signal, the boundary, or the end of the track. */
export function endOf(model: AreaModel, route: Route): AuthorityEnd {
  if (route.exit === null) return { joint: route.end };
  const next = model.boundary.get(route.id);
  return next === undefined ? { signal: route.exit } : { boundary: route.exit, next };
}

/** The signal an authority ends at, if it ends at one: its own or a boundary's. */
export function endSignal(end: AuthorityEnd): SignalId | null {
  if ('signal' in end) return end.signal;
  if ('boundary' in end) return end.boundary;
  return null;
}

/**
 * The signals that more than one train's current authority ends at. Always empty: a route clears
 * once per setting, and a berth registers one train. Tests check it after every event.
 */
export function sharedEnds(state: AreaState): SignalId[] {
  const seen = new Set<SignalId>();
  const shared = new Set<SignalId>();
  for (const train of Object.values(state.trains)) {
    const signal = endSignal(train.end);
    if (signal === null) continue;
    if (seen.has(signal)) shared.add(signal);
    seen.add(signal);
  }
  return [...shared].sort();
}

/** Whether a cleared route may be granted to a train now: its signal shows proceed. */
const grantable = (model: AreaModel, state: AreaState, route: Route, lock: RouteLock) =>
  lock.phase === 'cleared' &&
  routeIsClear(state, route, model.planted) &&
  overlapHeld(model, state, route.id, lock.setting);

/**
 * The extensions due: each train whose authority ends at a signal from which a route has cleared,
 * and that no authority holds yet, has it extended to the route's end, and on through any route
 * from there that has cleared too. In id order of train.
 */
export function grantEvents(model: AreaModel, state: AreaState): InterlockingEvent[] {
  const events: InterlockingEvent[] = [];
  let now = state;
  for (const [id, train] of sortedTrains(state)) {
    // A train under an emergency stop stands until it's lifted (decision 0025).
    if (train.emergency !== undefined) continue;
    const granted = grantedKeys(now);
    const routes: RouteSetting[] = [];
    let end = train.end;
    for (let next = nextGrant(model, now, end, granted); next !== null;) {
      const [route, lock] = next;
      routes.push({ route: route.id, setting: lock.setting });
      granted.add(settingKey(route.id, lock.setting));
      end = endOf(model, route);
      next = nextGrant(model, now, end, granted);
    }
    if (routes.length === 0) continue;
    const event: InterlockingEvent = {
      type: 'authorityGranted',
      train: id,
      version: now.authorityVersion + 1,
      routes,
      end,
    };
    events.push(event);
    now = model.onEvent(now, event);
  }
  return events;
}

/** Every route setting any authority holds, current or replaced. */
const grantedKeys = (state: AreaState): Set<string> =>
  new Set(
    Object.values(state.trains).flatMap((t) =>
      held(t).flatMap((a) => a.routes.map((r) => settingKey(r.route, r.setting))),
    ),
  );

/** The area's trains in id order. */
const sortedTrains = (state: AreaState): [TrainId, TrainAuthority][] =>
  Object.entries(state.trains).sort(([a], [b]) => (a < b ? -1 : 1));

/** A route from the signal an authority ends at that has cleared, and that no authority holds. */
function nextGrant(
  model: AreaModel,
  state: AreaState,
  end: AuthorityEnd,
  granted: ReadonlySet<string>,
): [Route, RouteLock] | null {
  if (!('signal' in end)) return null;
  return (
    setRoutes(model, state).find(
      ([route, lock]) =>
        route.entrance === end.signal &&
        !granted.has(settingKey(route.id, lock.setting)) &&
        grantable(model, state, route, lock),
    ) ?? null
  );
}

/**
 * Whether a section is known occupied by more than a train's own word: its detectors read it
 * occupied, or the area suspects it for some reason other than that train's report. A train the
 * area doesn't know makes the sections its fresh report puts it on suspect (T8's hunt), and that
 * suspicion is no proof it's there to register.
 */
function occupiedBesides(state: AreaState, section: SectionId, train: TrainId): boolean {
  if (occupancy(state, section) !== true) return false;
  const suspicion = state.suspect[section];
  return !(
    suspicion?.why === 'report' &&
    suspicion.train === train &&
    reads(state, section) !== true
  );
}

/**
 * The signal whose berth a report is from, if the area may register the train there: its head in
 * the section right behind the signal, facing it, the section known occupied, and no other train
 * holding authority over it, by more than its own report.
 */
export function berthOf(model: AreaModel, state: AreaState, report: RadioUplink): SignalId | null {
  const { head } = report;
  if (!occupiedBesides(state, head.section, report.train)) return null;
  const taken = Object.entries(state.trains).some(
    ([id, t]) =>
      id !== report.train && held(t).some((a) => a.steps.some((s) => s.section === head.section)),
  );
  if (taken) return null;
  for (const [signal, berth] of model.berths) {
    if (berth.section === head.section && berth.direction === head.direction) return signal;
  }
  return null;
}

/**
 * Where a train the area doesn't know may register on a signal's approach, behind its berth: the
 * signal, and the sections from its head's to the berth. Its head is on the approach, facing the
 * signal, and (decision 0011):
 *
 * 1. its head's section is known occupied, by more than its own report, and no other train's
 *    authority covers it, as at a berth;
 * 2. every section between its head's and the signal is known clear;
 * 3. none of those sections is locked, except by a route the train is already in: one whose steps
 *    hold its head's section the way it faces, so its entrance is behind it, and through which no
 *    train holds authority. Nor does any other train's authority cover them;
 * 4. every set of points ahead of it, from the toe section on, is detected lying the way the
 *    approach runs through them. Its lock on those sections then keeps any route from moving them.
 *
 * Null if it may not. A train at the berth itself registers there, by `berthOf`.
 */
export function approachOf(
  model: AreaModel,
  state: AreaState,
  report: Pick<RadioUplink, 'train' | 'head'>,
): { readonly berth: SignalId; readonly sections: readonly SectionId[] } | null {
  const { head } = report;
  if (!occupiedBesides(state, head.section, report.train)) return null;
  // The toe of a set of points is on one approach for each leg, so a train there may register on
  // whichever the points lie for: one approach failing its checks is no reason to refuse the next.
  for (const [signal, { steps, points }] of model.approaches) {
    const at = steps.findIndex((s) => s.section === head.section && s.direction === head.direction);
    if (at === -1 || at === steps.length - 1) continue;
    const sections = steps.slice(at).map((s) => s.section);
    const ahead = sections.slice(1);
    if (!ahead.every((s) => occupancy(state, s) === false)) continue;
    const misplaced = Object.entries(points).some(
      ([id, position]) =>
        sections.includes(model.points.get(id)?.toe ?? '') && detection(state, id) !== position,
    );
    if (misplaced) continue;
    const taken = Object.entries(state.trains).some(
      ([id, t]) =>
        id !== report.train &&
        held(t).some((a) => a.steps.some((s) => sections.includes(s.section))),
    );
    if (taken || sections.some((s) => lockedAgainst(model, state, s, head))) continue;
    return { berth: signal, sections };
  }
  return null;
}

/**
 * The route a train the area doesn't know may take up again, standing still inside it: a route it
 * has entered, `releasing`, that still holds the section the train's head is in, occupied, facing
 * the way the route runs, with every section of the route ahead of the head still held and known
 * clear, and no train the area knows holding the route or any of those sections. Only the train
 * that entered the route can be standing there: its authority lapsed as it ran, under a long
 * radio cut, and the computer stopped it. With nothing to take it up, it stood for good, holding
 * the route (T8's hunt). A train in the route's last section, at an exit signal, registers at that
 * signal's berth instead, here or in the next area; one at the end of the track doesn't.
 *
 * A route `approachLocked` is taken up the same way: its authority lapsed with the train still on
 * the approach, and the train, braking late, ran on into it on the authority its cab still showed,
 * over sections the approach locking kept locked (T8's hunt).
 */
export function resumeOf(
  model: AreaModel,
  state: AreaState,
  report: Pick<RadioUplink, 'head' | 'speed'>,
): { route: RouteId; setting: number; section: SectionId; end: AuthorityEnd } | null {
  const { head } = report;
  if (report.speed !== 0 || occupancy(state, head.section) !== true) return null;
  for (const [route, lock] of setRoutes(model, state)) {
    const entered = lock.phase === 'releasing' || lock.phase === 'approachLocked';
    if (!entered || !lock.locked.includes(head.section)) continue;
    const at = route.steps.findIndex(
      (s) => s.section === head.section && s.direction === head.direction,
    );
    if (at === -1) continue;
    const end = endOf(model, route);
    const ahead = route.steps.slice(at + 1).map((s) => s.section);
    if (ahead.length === 0 && !('joint' in end)) continue;
    if (!ahead.every((s) => lock.locked.includes(s) && occupancy(state, s) === false)) continue;
    const mine = new Set([head.section, ...ahead]);
    const taken = Object.values(state.trains).some((t) =>
      held(t).some(
        (a) =>
          a.routes.some((r) => r.route === route.id) || a.steps.some((s) => mine.has(s.section)),
      ),
    );
    if (!taken) return { route: route.id, setting: lock.setting, section: head.section, end };
  }
  return null;
}

/**
 * Whether a section is locked other than by a route a train with this head is already in: by
 * another route, set or holding its overlap, by a lock this area holds for a neighbour, or by a
 * train's lock.
 */
function lockedAgainst(
  model: AreaModel,
  state: AreaState,
  section: SectionId,
  head: TrainHead,
): boolean {
  const granted = grantedKeys(state);
  const inIt = (route: Route, lock: RouteLock) =>
    route.steps.some((s) => s.section === head.section && s.direction === head.direction) &&
    !granted.has(settingKey(route.id, lock.setting));
  const byRoute = setRoutes(model, state).some(
    ([route, lock]) => sectionsHeld(route, lock).includes(section) && !inIt(route, lock),
  );
  const forNeighbour = Object.keys(state.fringeLocks).some((id) =>
    model.layout.routeTable
      .find((r) => r.id === id)
      ?.overlap?.steps.some((s) => s.section === section),
  );
  const byTrain = Object.values(state.trainLocks).some((l) => l.includes(section));
  return byRoute || forNeighbour || byTrain;
}

/**
 * What the area persists on a report: a registration, with any extension it brings, for a train
 * it doesn't know at a berth or on an approach; and for one it knows, the answer to a pending
 * shortening, then the releases a train standing still allows. `live` is the trains whose
 * authority is live on the area's clock, the reporting train among them, and `overdue` the routes
 * whose approach locking ran out while an authority held them.
 */
export function reportEvents(
  model: AreaModel,
  state: AreaState,
  report: RadioUplink,
  live: ReadonlySet<TrainId>,
  overdue: ReadonlySet<string>,
): InterlockingEvent[] {
  // The reporting train is being renewed, so its authority is live, even one it registers now.
  const alive = new Set([...live, report.train]);
  const events: InterlockingEvent[] = [];
  let now = state;
  const apply = (more: readonly InterlockingEvent[]) => {
    for (const event of more) {
      events.push(event);
      now = model.onEvent(now, event);
    }
  };
  const train = state.trains[report.train];
  if (train !== undefined && ranOnPast(model, state, train, report)) {
    return [{ type: 'trainLeft', train: report.train }];
  }
  const turned = train === undefined ? null : turnedAt(model, state, train, report);
  const again = train === undefined ? null : resumedPast(model, state, train, report);
  if (train === undefined) {
    const taken = takenUp(model, state, report);
    // A train the area doesn't know may still stand at the end of a boundary route.
    if (taken === null) return report.speed === 0 ? stoppedEvents(model, state, report, alive) : [];
    apply([taken, ...grantEvents(model, model.onEvent(now, taken))]);
  } else if (turned !== null) {
    apply([{ type: 'trainRegistered', train: report.train, berth: turned }]);
    apply(grantEvents(model, now));
  } else if (again !== null) {
    apply([again]);
    apply(grantEvents(model, now));
  } else if (train.replaced !== null && report.holds === train.version) {
    apply([{ type: 'authorityAcknowledged', train: report.train, version: train.version }]);
    apply(freedEvents(model, now, train.replaced, report, alive, overdue));
  } else if (train.replaced !== null && report.refused === train.version) {
    apply([{ type: 'shorteningRefused', train: report.train, version: train.version }]);
  }
  apply(passedEvents(model, now, report.train, report.head));
  apply(overdueEvents(model, now, alive, overdue));
  if (report.speed === 0) apply(stoppedEvents(model, now, report, alive));
  return events;
}

/**
 * The event that takes up a train the area doesn't know, if one does: registering it at a berth
 * or on an approach, or taking it up again inside a route it stopped in.
 */
function takenUp(
  model: AreaModel,
  state: AreaState,
  report: RadioUplink,
): InterlockingEvent | null {
  const berth = berthOf(model, state, report);
  if (berth !== null) return { type: 'trainRegistered', train: report.train, berth };
  const approach = approachOf(model, state, report);
  if (approach !== null) return { type: 'trainRegistered', train: report.train, ...approach };
  const resume = resumeOf(model, state, report);
  return resume === null ? null : { type: 'trainResumed', train: report.train, ...resume };
}

/**
 * A train the area knows only as due at a signal, holding no route, that stands inside a route it
 * has entered, taken up again there by `resumeOf`; or that stands still at the berth of another of
 * the area's signals, registered there. Its authority lapsed there under a long radio cut, and the
 * area behind, still holding its tail, asked this one to expect it at the signal it had passed
 * (T8's hunt). Any route it has entered, not only one from that signal: it may have run on through
 * more than one before it stopped, and only the train that entered a route can stand in it (T8's
 * last round: seed 2336 of chaos `heavy`, u1 due at L_S7 for good while it stood in L_S1-L_S3). So
 * may a train handed on that holds routes, given it once it was due, while it stood at such a berth
 * off every step of its authority.
 */
function resumedPast(
  model: AreaModel,
  state: AreaState,
  train: TrainAuthority,
  report: RadioUplink,
): InterlockingEvent | null {
  const signal = endSignal(train.end);
  if (signal === null) return null;
  const routed = held(train).some((a) => a.routes.length > 0);
  if (routed && !handedOnBehind(model, train, report)) return null;
  const others = Object.fromEntries(
    Object.entries(state.trains).filter(([t]) => t !== report.train),
  );
  const without = { ...state, trains: others };
  const resume = routed ? null : resumeOf(model, without, report);
  if (resume !== null) return { type: 'trainResumed', train: report.train, ...resume };
  const berth = report.speed === 0 ? berthOf(model, without, report) : null;
  return berth === null || berth === signal
    ? null
    : { type: 'trainRegistered', train: report.train, berth };
}

/**
 * Whether a train is still due from a neighbour, every authority it holds starting in the
 * neighbour's track, while it reports its head in this area's track off every step of them: not
 * where the neighbour said it would come from, so its authority is behind it (T8's hunt).
 */
function handedOnBehind(model: AreaModel, train: TrainAuthority, report: RadioUplink): boolean {
  const own = new Set(model.sections);
  const { section } = report.head;
  return (
    own.has(section) &&
    held(train).every((a) => {
      const first = a.steps[0];
      return (
        first !== undefined &&
        !own.has(first.section) &&
        !a.steps.some((s) => s.section === section)
      );
    })
  );
}

/**
 * The berth a train the area knows has turned round to stand at, if it may register there again:
 * standing still at a berth whose signal its authority doesn't already end at, with no authority,
 * current or replaced, beyond the section it stands in. So it can't still be running on any.
 */
function turnedAt(
  model: AreaModel,
  state: AreaState,
  train: TrainAuthority,
  report: RadioUplink,
): SignalId | null {
  if (report.speed !== 0) return null;
  const berth = berthOf(model, state, report);
  if (berth === null || endSignal(train.end) === berth) return null;
  const { section } = report.head;
  return held(train).every((a) => a.steps.every((s) => s.section === section)) ? berth : null;
}

/**
 * The routes an acknowledged shortening frees: approach locked, reached by no live authority any
 * more, and either overdue, or with only this train in their approach, short of the signal, and
 * nothing in the sections they hold.
 */
function freedEvents(
  model: AreaModel,
  state: AreaState,
  replaced: Authority,
  report: RadioUplink,
  live: ReadonlySet<TrainId>,
  overdue: ReadonlySet<string>,
): InterlockingEvent[] {
  const still = reached(state, live);
  return replaced.routes.flatMap(({ route, setting }): InterlockingEvent[] => {
    const lock = state.routes[route];
    const key = settingKey(route, setting);
    if (lock?.setting !== setting || lock.phase !== 'approachLocked' || still.has(key)) return [];
    const r = model.routes.get(route);
    const free =
      overdue.has(key) || (r !== undefined && onlyThisTrain(model, state, r, lock, report));
    return free ? [{ type: 'routeReleased', route, setting }] : [];
  });
}

/**
 * Whether the only thing in a route's approach and the sections it holds is the reporting train,
 * whose head is in the approach, short of the signal: every occupied approach section lies within
 * its length behind its head, and every section the route holds is known clear.
 */
export function onlyThisTrain(
  model: AreaModel,
  state: AreaState,
  route: Route,
  lock: RouteLock,
  report: Pick<RadioUplink, 'head' | 'length'>,
): boolean {
  const covered = coveredApproach(model, route, report.head, report.length);
  if (covered === null) return false;
  const approachClear = route.approach.every(
    (s) => covered.has(s) || occupancy(state, s) === false,
  );
  return approachClear && sectionsHeld(route, lock).every((s) => occupancy(state, s) === false);
}

/** The approach sections a train with its head in the approach covers, or null if it isn't. */
function coveredApproach(
  model: AreaModel,
  route: Route,
  head: TrainHead,
  length: number,
): Set<SectionId> | null {
  const at = route.approach.indexOf(head.section);
  if (at === -1) return null;
  const covered = new Set<SectionId>();
  let left = length;
  for (const section of route.approach.slice(at)) {
    covered.add(section);
    left -= section === head.section ? head.offset : (model.lengths.get(section) ?? Infinity);
    if (left <= 0) break;
  }
  return covered;
}

/**
 * What a train reported standing still releases at once: the overlap of a route of its authority
 * whose last section it stands in, occupied, facing the way the route runs; a route of its
 * authority, or one ending at the signal its authority ends at, that holds only that last section
 * and sections before it that read clear, its overlap gone, such as into a platform at buffers or a loop where trains cross; and an
 * approach-locked route no live authority reaches, with only this train in its approach
 * (`trainStopped`, then the releases). A train the area doesn't know lets a boundary route go the
 * same way: one whose authority lapsed as it stood at the exit, and that registered again in the
 * next area, reports here only as a train in the area's track (T8's hunt). So does a route to
 * buffers, to any train standing in its last section, as one turned round there and
 * registered again, facing out, holds none of it (T8's hunt). A route would otherwise
 * hold its last section until the train left it, and a route the other way that conflicts with it,
 * the route out of a platform, or the other train's route at a loop, could never be set. The
 * section stays occupied, so no route into it can clear.
 */
function stoppedEvents(
  model: AreaModel,
  state: AreaState,
  report: RadioUplink,
  live: ReadonlySet<TrainId>,
): InterlockingEvent[] {
  const train = state.trains[report.train];
  const mine = new Set(train?.routes.map((r) => settingKey(r.route, r.setting)));
  const still = reached(state, live);
  for (const [route, lock] of setRoutes(model, state)) {
    const at = { train: report.train, route: route.id, setting: lock.setting };
    const key = settingKey(route.id, lock.setting);
    const atExit =
      route.exit === null ||
      (train === undefined ? model.boundary.has(route.id) : atExitOf(train, route));
    const standing = mine.has(key)
      ? standingIn(model, state, route, lock, report)
      : atExit && standingIn(model, state, route, lock, report) === 'route'
        ? 'route'
        : null;
    if (standing === 'overlap') {
      const stopped: InterlockingEvent[] = [
        { type: 'trainStopped', ...at },
        { type: 'overlapReleased', route: route.id, setting: lock.setting },
      ];
      const after = stopped.reduce(model.onEvent, state);
      return [...stopped, ...releasesOf(model, after, after)];
    }
    const alone =
      train !== undefined &&
      lock.phase === 'approachLocked' &&
      !still.has(key) &&
      onlyThisTrain(model, state, route, lock, report);
    if (standing === 'route' || alone) {
      return [
        { type: 'trainStopped', ...at },
        { type: 'routeReleased', route: route.id, setting: lock.setting },
      ];
    }
  }
  return [];
}

/**
 * Whether a train's authority ends at a route's exit signal. A train whose authority lapsed while it
 * stood at the end of a route, and that registered again at the exit signal's berth, no longer holds
 * the route; standing in its last section lets it go all the same.
 */
function atExitOf(train: TrainAuthority, route: Route): boolean {
  return 'signal' in train.end && train.end.signal === route.exit;
}

/**
 * What a train standing with its head in a route lets go: the overlap, if its head is in the
 * route's last section, occupied, facing the way the route runs, and the route has been entered;
 * or the whole route, once it holds no overlap, and of its sections only that one and ones before
 * it that read known clear, with no other train holding authority through it. In a route to
 * buffers, a train may face either way, having turned round there. A route off the edge of the
 * railway is never let go so: a train standing in it has stopped short of running off, under a
 * fault, and taken up again it runs on (T8's hunt). A failed track
 * circuit can hold a route's front section as its train runs through, so that none releases
 * behind it (T8's hunt). Null if neither.
 */
function standingIn(
  model: AreaModel,
  state: AreaState,
  route: Route,
  lock: RouteLock,
  report: Pick<RadioUplink, 'train' | 'head'>,
): 'overlap' | 'route' | null {
  const { head } = report;
  const last = route.steps.at(-1);
  const inLast =
    last?.section === head.section &&
    (last.direction === head.direction || route.exit === null) &&
    occupancy(state, last.section) === true;
  if (!inLast) return null;
  if (lock.overlapLocked && lock.phase !== 'set' && lock.phase !== 'cleared') return 'overlap';
  const behindClear = lock.locked.every((s) => s === head.section || occupancy(state, s) === false);
  const done =
    lock.locked.includes(head.section) && behindClear && !heldByOther(state, lock, route, report);
  return lock.phase === 'releasing' && done && stopsAt(model, route) && !lock.overlapLocked
    ? 'route'
    : null;
}

/** Whether a train other than the reporting one holds authority through a route's setting. */
function heldByOther(
  state: AreaState,
  lock: RouteLock,
  route: Route,
  report: Pick<RadioUplink, 'train'>,
): boolean {
  return Object.entries(state.trains).some(
    ([t, a]) =>
      t !== report.train &&
      held(a).some((h) => h.routes.some((r) => r.route === route.id && r.setting === lock.setting)),
  );
}

/**
 * Whether a train may stop for good at a route's end: at its exit signal, or at buffers, not off
 * the edge of the railway, where it runs on.
 */
const stopsAt = (model: AreaModel, route: Route): boolean =>
  route.exit !== null || model.layout.joints.some((j) => j.id === route.end && j.buffers === true);

/**
 * The trains that have left the area: granted at least one route, every section of every route of
 * their authority released, and every step still in it known clear. A route's overlap needn't have
 * gone too: the train is past its exit signal, and a boundary route's overlap, in the neighbour,
 * waits on its timer (the spec's open question 12). A train that has never been granted a route
 * hasn't moved, so a flicker of its berth's track circuit doesn't make it leave. Nor does one the
 * area suspects a section of. In id order.
 */
export function leftEvents(state: AreaState): InterlockingEvent[] {
  const passed = (r: RouteSetting) => {
    const lock = state.routes[r.route];
    return lock?.setting !== r.setting || lock.locked.length === 0;
  };
  return sortedTrains(state)
    .filter(
      ([id, train]) =>
        train.routes.length > 0 &&
        !suspectedOf(state, id) &&
        held(train).every(
          (a) =>
            a.routes.every(passed) && a.steps.every((s) => occupancy(state, s.section) === false),
        ),
    )
    .map(([train]): InterlockingEvent => ({ type: 'trainLeft', train }));
}

/**
 * Whether a train has run on past the boundary its authority ends at, by its own report and the
 * area's track circuits: granted a route here, its authority ending at a boundary, its head in the
 * next area's own track, and every step of every authority it holds known clear. An area that
 * restarted, or lost its indications, as the train ran through saw its sections come known clear
 * but never occupied, so none released. It would hold the routes, and renew the train's
 * authority from its reports, for good (T8's hunt). Neither the report nor the track circuits
 * alone lets the train go: a flicker, or a report from a train standing at its berth, doesn't.
 *
 * The track it started from, behind its first route, needn't be clear if the whole train fits in
 * the routes between: the next train may have come in behind it, and can't register there while
 * this one holds it, so neither would ever move (milestone 7, T8: seed 630 of `railway`, u1 gone
 * with J_T2's track circuit failed under it, so that nothing released, and b1 come onto J_T1).
 */
function ranOnPast(
  model: AreaModel,
  state: AreaState,
  train: TrainAuthority,
  report: Pick<RadioUplink, 'head' | 'train' | 'length'>,
): boolean {
  const { end } = train;
  if (train.routes.length === 0 || !('boundary' in end)) return false;
  const area = model.layout.sections.find((s) => s.id === report.head.section)?.area;
  const through = (a: Authority) =>
    a.routes.flatMap((r) => model.routes.get(r.route)?.steps.map((s) => s.section) ?? []);
  const routed = new Set(held(train).flatMap(through));
  // Only the authority to the boundary says how far the train has come from its berth.
  const own = new Set(through(train));
  const between = model.layout.sections
    .filter((s) => own.has(s.id))
    .reduce((metres, s) => metres + s.length, 0);
  const behind = (section: SectionId) => !routed.has(section) && report.length <= between;
  return (
    area === end.next &&
    held(train).every((a) =>
      a.steps.every((s) => occupancy(state, s.section) === false || behind(s.section)),
    ) &&
    !suspectedOf(state, report.train)
  );
}

/**
 * Whether the area suspects a section of a train: it isn't let go until its reports clear it,
 * since once gone, nothing it says reaches the area (decision 0023).
 */
const suspectedOf = (state: AreaState, train: TrainId): boolean =>
  Object.values(state.suspect).some((s) => s.train === train);

/** A train whose authority ends at a boundary signal, which the next area should expect. */
export interface Expected {
  readonly train: TrainId;
  readonly at: SignalId;
  readonly next: AreaId;
}

/**
 * The trains the area should hand on: each whose current authority ends at a boundary signal, with
 * the signal and the area beyond it. In id order. Derived from state, so it's asked for again after
 * a restart until answered.
 */
export function expectedTrains(state: AreaState): Expected[] {
  return sortedTrains(state).flatMap(([train, a]): Expected[] =>
    'boundary' in a.end ? [{ train, at: a.end.boundary, next: a.end.next }] : [],
  );
}

/**
 * What the area persists when a neighbour asks it to expect a train at one of its signals:
 * `trainAccepted`, for a train it doesn't know; nothing, for one it knows already there, which is
 * answered as accepted; or null, a refusal, which isn't answered, so the neighbour asks again. A
 * train it knows is there if its authority ends at the signal, or runs on from its berth, as once
 * a route from it has been granted: a neighbour that restarted asks again, and must hear (T8's
 * hunt). It refuses a signal that isn't one of its own with its berth in the neighbour's track,
 * and one another train's authority ends at or covers the berth of.
 */
export function acceptEvents(
  model: AreaModel,
  state: AreaState,
  msg: { readonly train: TrainId; readonly at: SignalId; readonly from: AreaId },
): InterlockingEvent[] | null {
  const known = state.trains[msg.train];
  const berth = model.berths.get(msg.at);
  if (known !== undefined) {
    const fromBerth =
      berth !== undefined &&
      held(known).some(
        (a) => a.steps[0]?.section === berth.section && a.steps[0].direction === berth.direction,
      );
    return endSignal(known.end) === msg.at || fromBerth ? [] : null;
  }
  if (berth === undefined || !model.fringe.includes(berth.section)) return null;
  const taken = Object.values(state.trains).some((t) =>
    held(t).some(
      (a) => endSignal(a.end) === msg.at || a.steps.some((s) => s.section === berth.section),
    ),
  );
  return taken ? null : [{ type: 'trainAccepted', train: msg.train, at: msg.at, from: msg.from }];
}

/**
 * What cancelling a route persists for the trains whose authority runs through it: each is
 * shortened to the route's entrance signal. Persisted with the cancel, after it.
 */
export function shortenEvents(
  model: AreaModel,
  state: AreaState,
  id: RouteId,
): InterlockingEvent[] {
  const route = model.routes.get(id);
  const lock = state.routes[id];
  if (route === undefined || lock === undefined) return [];
  const events: InterlockingEvent[] = [];
  let version = state.authorityVersion;
  for (const [train, authority] of sortedTrains(state)) {
    if (!authority.routes.some((r) => r.route === id && r.setting === lock.setting)) continue;
    version += 1;
    events.push({ type: 'authorityShortened', train, version, end: { signal: route.entrance } });
  }
  return events;
}

/**
 * What a train's deadline passing persists: `authorityLapsed`, then the release of each overdue
 * route that no live authority reaches any more. Nothing if the train's authority has gone.
 */
export function lapseEvents(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  live: ReadonlySet<TrainId>,
  overdue: ReadonlySet<string>,
): InterlockingEvent[] {
  const authority = state.trains[train];
  if (authority === undefined) return [];
  const lapsed: InterlockingEvent = { type: 'authorityLapsed', train, version: authority.version };
  return [lapsed, ...overdueEvents(model, model.onEvent(state, lapsed), live, overdue)];
}

/**
 * The releases of the overdue routes, whose approach locking ran out while a live authority reached
 * them, that none reaches any more: its authority lapsed, or its train has run on past them.
 */
function overdueEvents(
  model: AreaModel,
  state: AreaState,
  live: ReadonlySet<TrainId>,
  overdue: ReadonlySet<string>,
): InterlockingEvent[] {
  if (overdue.size === 0) return [];
  const still = reached(state, live);
  return setRoutes(model, state)
    .filter(([route, lock]) => {
      const key = settingKey(route.id, lock.setting);
      return lock.phase === 'approachLocked' && overdue.has(key) && !still.has(key);
    })
    .map(([route, lock]): InterlockingEvent => ({
      type: 'routeReleased',
      route: route.id,
      setting: lock.setting,
    }));
}

/**
 * The answer to a train's report: its authority from its head onward, or none, and why. `accepted`
 * says whether the next area has accepted the train at the boundary its authority ends at.
 */
export function downlinkOf(
  model: AreaModel,
  state: AreaState,
  report: RadioUplink,
  ttlMs: number,
  why: 'unregistered' | 'left' | 'lapsed' = 'unregistered',
  accepted = false,
): RadioDownlink {
  const train = state.trains[report.train];
  if (train === undefined) {
    return { type: 'noAuthority', area: model.area, inReplyTo: report.seq, why };
  }
  return authorityDownlink(model, state, train, report.seq, report.head, ttlMs, accepted);
}

/**
 * An authority as the train hears it: the steps from its head's section on, if it's on them, and
 * whether the next area has accepted it, for one that ends at a boundary. A train under an
 * emergency stop hears the stop instead, every time, until it's lifted (decision 0025).
 */
export function authorityDownlink(
  model: AreaModel,
  state: AreaState,
  train: Authority,
  inReplyTo: number,
  head: TrainHead | null,
  ttlMs: number,
  accepted = false,
): RadioDownlink {
  const { emergency } = train as Partial<TrainAuthority>;
  if (emergency !== undefined) {
    return {
      type: 'emergencyStop',
      area: model.area,
      inReplyTo,
      version: train.version,
      at: emergency.at,
    };
  }
  const at = head === null ? -1 : train.steps.findIndex((s) => s.section === head.section);
  return {
    type: 'authority',
    area: model.area,
    inReplyTo,
    version: train.version,
    steps: at === -1 ? train.steps : train.steps.slice(at),
    end: train.end,
    ttlMs,
    ...(accepted && 'boundary' in train.end ? { accepted: true as const } : {}),
    ...(endProtected(model, state, train) ? { overlap: true as const } : {}),
  };
}

/**
 * Whether an overlap is held past the signal an authority ends at: it's the exit of one of the
 * authority's routes, whose overlap is still locked, and held by the neighbour for a boundary
 * route. Never at a berth the train registered at, nor at a joint.
 */
function endProtected(model: AreaModel, state: AreaState, train: Authority): boolean {
  const { end } = train;
  const signal = 'signal' in end ? end.signal : 'boundary' in end ? end.boundary : undefined;
  if (signal === undefined) return false;
  return train.routes.some((r) => {
    const lock = state.routes[r.route];
    return (
      lock?.setting === r.setting &&
      lock.overlapLocked &&
      overlapHeld(model, state, r.route, r.setting) &&
      model.routes.get(r.route)?.exit === signal
    );
  });
}
