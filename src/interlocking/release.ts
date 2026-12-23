// Release: what an area decides to let go of, and when. Every function here is pure, like the fold
// (decision 0009). The actor persists what they return, beside the indication that caused it, and
// starts the timers they say should be running.
import type { TrainHead, TrainId } from '../field/index.js';
import type { Route, RouteId, SectionId } from '../layout/index.js';
import { occupancy, reads, sectionsHeld, setRoutes, settingKey, type AreaModel } from './fold.js';
import type { AreaState, InterlockingEvent, InterlockingMsg, RouteLock } from './protocol.js';

/** A timer the state says should be running, keyed by route. */
export type ReleaseTimer =
  | { readonly key: string; readonly msg: Extract<InterlockingMsg, { type: 'approachTimedOut' }> }
  | { readonly key: string; readonly msg: Extract<InterlockingMsg, { type: 'overlapTimedOut' }> };

/** Whether a train may be on its way into a route: its signal has cleared for this setting. */
const mayBeInUse = (lock: RouteLock) => lock.phase !== 'set' && lock.phase !== 'cleared';

/**
 * The releases a change of indications brings about: the events to persist after it, in order.
 * `before` is the state before the indications, `after` the state with them folded in.
 *
 * - **Sectional release.** In a route a train may be in, the front section it still locks is
 *   released when it goes from occupied to clear while the section ahead is occupied: the next
 *   one it locks, or past the last, the first of its overlap. Once a section has released behind
 *   a train, the front also releases when it comes known clear from unknown with the section
 *   ahead occupied, as after a restart or lost indications, when the area never saw it occupied.
 *   A section that goes clear with nothing ahead occupied, like a flicker, isn't released. The
 *   last section of a route with no overlap, which runs to the end of the track, has nothing
 *   ahead, and releases when it goes clear, which it can only do once every section before it
 *   has released behind the train. No section releases while a train holding authority through
 *   the route still has a step behind it that isn't known clear (open question 9, and T8's
 *   hunt). In a route a train has entered, the front also releases when it and every section up
 *   to an occupied one further on read known clear. A train's own report releases too: see
 *   `passedEvents`.
 * - **Overlap release.** A route's overlap is released once the train has entered the next route:
 *   one from this route's exit signal whose signal has cleared, and whose first section is now
 *   occupied. A train that overruns the exit signal at danger leaves it locked, as it should.
 * - **Route release.** A route that holds nothing more is released.
 *
 * One change may release several sections in turn, so this runs until nothing more releases.
 * `heads` is where each train last reported its head, as far as this run of the area has heard.
 */
export function releasesOf(
  model: AreaModel,
  before: AreaState,
  after: AreaState,
  heads: ReadonlyMap<TrainId, TrainHead> = new Map(),
): InterlockingEvent[] {
  const events: InterlockingEvent[] = [];
  let state = after;
  for (let next = nextRelease(model, before, state, heads); next !== null;) {
    events.push(next);
    state = model.onEvent(state, next);
    next = nextRelease(model, before, state, heads);
  }
  return events;
}

function nextRelease(
  model: AreaModel,
  before: AreaState,
  state: AreaState,
  heads: ReadonlyMap<TrainId, TrainHead>,
): InterlockingEvent | null {
  for (const [route, lock] of setRoutes(model, state)) {
    if (!mayBeInUse(lock)) continue;
    const { setting } = lock;
    const at = { route: route.id, setting };
    if (lock.locked.length === 0 && !lock.overlapLocked) return { type: 'routeReleased', ...at };

    const front = lock.locked[0];
    if (
      front !== undefined &&
      (trainLeft(model, before, state, route, lock, heads) || trainFurtherOn(state, route, lock))
    ) {
      return { type: 'sectionReleased', ...at, section: front };
    }
    if (lock.overlapLocked && nextRouteEntered(model, state, route)) {
      return { type: 'overlapReleased', ...at };
    }
  }
  return nextTrainLockRelease(before, state);
}

/**
 * A train's lock releases as a route's sections do: its front section, when it goes from occupied
 * to clear while the section ahead is occupied, the next one it locks, or past the berth, the next
 * step of the train's authority, into the route it has been given from the signal. And any section
 * of it that reads known clear, once the train's authority has been trimmed past it: the train has
 * passed it, whatever the section ahead read as it went. A lie there keeps the front from
 * releasing, and nothing would try it again, so the train, come round to it, would be refused its
 * next route by its own lock (milestone 7, T1: seed 1 of `lies` on Little Railway, a1 on its lock
 * of AT5 and AT6 as AT6 lay clear under it).
 */
function nextTrainLockRelease(before: AreaState, state: AreaState): InterlockingEvent | null {
  for (const [train, lock] of Object.entries(state.trainLocks)) {
    const authority = state.trains[train];
    const steps = authority?.steps ?? [];
    if (authority !== undefined) {
      const ahead = [...steps, ...(authority.replaced?.steps ?? [])];
      const passed = lock.find(
        (section) =>
          occupancy(state, section) === false && !ahead.some((s) => s.section === section),
      );
      if (passed !== undefined) return { type: 'trainLockReleased', train, section: passed };
    }
    const front = lock[0];
    if (front === undefined || !wentClear(before, state, front)) continue;
    const ahead =
      lock[1] ?? steps[steps.findIndex((s) => s.section === front) + 1]?.section ?? undefined;
    if (ahead !== undefined && reads(state, ahead) === true) {
      return { type: 'trainLockReleased', train, section: front };
    }
  }
  return null;
}

const wentClear = (before: AreaState, after: AreaState, section: SectionId) =>
  occupancy(before, section) === true && occupancy(after, section) === false;

/**
 * Whether the train has left the route's front section, into the next it locks or past it, and no
 * train holding authority through the route still has a step behind it that isn't known clear. Two
 * failed track circuits, the one ahead still failed and the front repaired, look just like a train
 * leaving the front, with the train still to come (T8's hunt).
 */
function trainLeft(
  model: AreaModel,
  before: AreaState,
  state: AreaState,
  route: Route,
  lock: RouteLock,
  heads: ReadonlyMap<TrainId, TrainHead>,
): boolean {
  const [front = ''] = lock.locked;
  if (!frontLeft(model, before, state, route, lock)) return false;
  const ahead = lock.locked[1] ?? route.overlap?.steps[0]?.section;
  if (stillToCome(state, route, lock.setting, front)) return false;
  if (stillInNeighbour(model, state, route, lock.setting, heads)) return false;
  // The section ahead must really read occupied: a train the area only suspects there is no
  // proof it moved on (decision 0023).
  return ahead === undefined || reads(state, ahead) === true;
}

/**
 * Whether, in a route a train has entered, the front section and every one after it up to one
 * that's occupied read known clear: the train is in that one, or further on. Failed track
 * circuits can hold a route's front while the train runs on, and repaired, the front reads clear
 * with the next section clear too, as a flicker does (milestone 4, T8).
 */
function trainFurtherOn(state: AreaState, route: Route, lock: RouteLock): boolean {
  if (lock.locked.length >= route.steps.length) return false;
  for (const [i, section] of lock.locked.entries()) {
    const occupied = occupancy(state, section);
    if (occupied !== false) return i > 0 && reads(state, section) === true;
  }
  return false;
}

/**
 * Whether a train holding authority through the route still has a step behind the section that
 * isn't known clear: it hasn't passed into the section yet, so the section reading clear isn't the
 * train leaving it. A track circuit that failed to occupied ahead of a train, and was repaired,
 * reads clear just the same (milestone 4's open question 9).
 */
function stillToCome(state: AreaState, route: Route, setting: number, section: SectionId) {
  return Object.values(state.trains).some((train) =>
    [train, ...(train.replaced === null ? [] : [train.replaced])].some((a) => {
      if (!a.routes.some((r) => r.route === route.id && r.setting === setting)) return false;
      const at = a.steps.findIndex((s) => s.section === section);
      return a.steps.slice(0, Math.max(at, 0)).some((s) => occupancy(state, s.section) !== false);
    }),
  );
}

/**
 * Whether a train holding authority through the route, ending in this area, last reported its head
 * in a neighbour's track, off its authority's steps: handed on, it hasn't reached them yet. Its
 * steps start at the fringe section behind the boundary signal, which reads clear while the train
 * is further back (T8's hunt).
 */
function stillInNeighbour(
  model: AreaModel,
  state: AreaState,
  route: Route,
  setting: number,
  heads: ReadonlyMap<TrainId, TrainHead>,
): boolean {
  const own = new Set(model.sections);
  return Object.entries(state.trains).some(([train, authority]) => {
    const head = heads.get(train);
    if (head === undefined || own.has(head.section)) return false;
    return [authority, ...(authority.replaced === null ? [] : [authority.replaced])].some(
      (a) =>
        !('boundary' in a.end) &&
        a.routes.some((r) => r.route === route.id && r.setting === setting) &&
        !a.steps.some((s) => s.section === head.section),
    );
  });
}

/**
 * What a train's report releases behind it (milestone 4, T8): in each route of its authority, the
 * sections from the front that come before its head in its authority's steps and are known clear,
 * while its head's section reads occupied, then each route that holds nothing more. It releases
 * what sectional release would have, had the area seen the train go by: an area that restarted on
 * the tick a train's tail left a route's first section, before any of the route had released, sees
 * that section only come known clear from unknown, which isn't proof by itself.
 */
export function passedEvents(
  model: AreaModel,
  state: AreaState,
  train: TrainId,
  head: TrainHead,
): InterlockingEvent[] {
  const authority = state.trains[train];
  if (authority === undefined || occupancy(state, head.section) !== true) return [];
  const at = authority.steps.findIndex(
    (s) => s.section === head.section && s.direction === head.direction,
  );
  const behind = new Set(authority.steps.slice(0, Math.max(at, 0)).map((s) => s.section));
  const events: InterlockingEvent[] = [];
  let now = state;
  for (const { route, setting } of authority.routes) {
    for (let lock = now.routes[route]; ; lock = now.routes[route]) {
      const front = lock?.setting === setting ? lock.locked[0] : undefined;
      if (front === undefined || !behind.has(front) || occupancy(now, front) !== false) break;
      const event: InterlockingEvent = { type: 'sectionReleased', route, setting, section: front };
      events.push(event);
      now = model.onEvent(now, event);
    }
  }
  return events.length === 0 ? [] : [...events, ...releasesOf(model, now, now)];
}

/**
 * Whether the train has left a route's front section: it went from occupied to clear. Or, in a
 * route that has already released a section behind a train, so one has been in it, it came known
 * clear from unknown: an area that restarted or lost its indications while the train left it never
 * saw it occupied (T8's hunt). Before any section has released there's no proof of a train, and a
 * section ahead that reads occupied could be a failed track circuit.
 */
function frontLeft(
  model: AreaModel,
  before: AreaState,
  after: AreaState,
  route: Route,
  lock: RouteLock,
) {
  const [front = '', next] = lock.locked;
  if (wentClear(before, after, front)) return true;
  const entered = lock.locked.length < route.steps.length;
  if (entered && occupancy(before, front) === 'unknown' && occupancy(after, front) === false) {
    return true;
  }
  // Planted: releases-at-head lets a section go once the train's head is past it.
  return model.planted === 'releases-at-head' && headLeft(before, after, front, next);
}

/** Planted (releases-at-head): the section ahead has just been entered, from an occupied one. */
const headLeft = (
  before: AreaState,
  after: AreaState,
  section: SectionId,
  ahead: SectionId | undefined,
) =>
  ahead !== undefined &&
  occupancy(after, section) === true &&
  occupancy(before, ahead) === false &&
  occupancy(after, ahead) === true;

/** Whether a train has entered a route from this route's exit signal, under its proceed. */
function nextRouteEntered(model: AreaModel, state: AreaState, route: Route): boolean {
  return setRoutes(model, state).some(
    ([next, lock]) =>
      next.entrance === route.exit &&
      mayBeInUse(lock) &&
      reads(state, next.steps[0]?.section ?? '') === true,
  );
}

/**
 * What cancelling a route that's set persists. A route whose signal never cleared is released at
 * once. One whose signal shows proceed is released at once only if its approach and every section
 * it still holds are known to be clear: then no train can have seen its signal and still be on
 * its way. Otherwise it's approach locked, and released by its timer, or behind the train if
 * that's sooner. A route that's `releasing` is always approach locked: a train may have entered
 * it, and if its sections are clear now without the area having seen them release, as after a
 * train ran through while the area was down, releasing them at once would be a guess.
 * A route a live authority may reach into (decision 0011) is always approach locked too: the train
 * may be on its way whatever the track circuits say, and only it can say it has stopped short.
 * Cancelling a route that's approach locked already persists nothing.
 */
export function cancelEvents(
  model: AreaModel,
  state: AreaState,
  id: RouteId,
  reached: ReadonlySet<string> = new Set(),
): InterlockingEvent[] {
  const route = model.routes.get(id);
  const lock = state.routes[id];
  if (route === undefined || lock === undefined || lock.phase === 'approachLocked') return [];
  const at = { route: id, setting: lock.setting };
  const clear = (s: SectionId) => occupancy(state, s) === false;
  const free =
    lock.phase === 'set' ||
    (lock.phase === 'cleared' &&
      !reached.has(settingKey(id, lock.setting)) &&
      route.approach.every(clear) &&
      sectionsHeld(route, lock).every(clear));
  return free
    ? [
        { type: 'routeCancelled', ...at, approachLocked: false },
        { type: 'routeReleased', ...at },
      ]
    : [{ type: 'routeCancelled', ...at, approachLocked: true }];
}

/**
 * What an approach-locking timer that has run out persists: the route's release, if it's due, and
 * no live authority may reach into it (decision 0011). One that's still reached waits for the
 * authority to stop reaching it.
 */
export function approachTimedOutEvents(
  state: AreaState,
  route: RouteId,
  setting: number,
  reached: ReadonlySet<string> = new Set(),
): InterlockingEvent[] {
  const lock = state.routes[route];
  if (lock?.setting !== setting || lock.phase !== 'approachLocked') return [];
  if (reached.has(settingKey(route, setting))) return [];
  return [{ type: 'routeReleased', route, setting }];
}

/**
 * What an overlap timer that has run out persists: the overlap's release, and the route's if
 * that was all it held, if the overlap is still waiting on that setting's timer.
 */
export function overlapTimedOutEvents(
  model: AreaModel,
  state: AreaState,
  route: RouteId,
  setting: number,
): InterlockingEvent[] {
  if (!overlapsWaiting(model, state).some(([r, n]) => r === route && n === setting)) return [];
  const released: InterlockingEvent = { type: 'overlapReleased', route, setting };
  const after = model.onEvent(state, released);
  return [released, ...releasesOf(model, after, after)];
}

/**
 * The overlaps waiting on their timer, in route id order: still locked, in a route a train may be
 * in, whose last section the train has occupied, or has already left behind.
 */
export function overlapsWaiting(model: AreaModel, state: AreaState): [RouteId, number][] {
  return setRoutes(model, state)
    .filter(([route, lock]) => {
      const last = route.steps.at(-1)?.section;
      if (!lock.overlapLocked || !mayBeInUse(lock) || last === undefined) return false;
      return !lock.locked.includes(last) || reads(state, last) === true;
    })
    .map(([route, lock]) => [route.id, lock.setting]);
}

/**
 * The timers the state says should be running: approach locking for each route that's approach
 * locked, and an overlap timer for each overlap waiting on one. The actor starts each when it
 * first appears, and a restart starts them all, in full.
 */
export function timersOf(model: AreaModel, state: AreaState): ReleaseTimer[] {
  const approach = setRoutes(model, state)
    .filter(([, lock]) => lock.phase === 'approachLocked')
    .map(([route, lock]): ReleaseTimer => ({
      key: `approach:${route.id}`,
      msg: { type: 'approachTimedOut', route: route.id, setting: lock.setting },
    }));
  const overlap = overlapsWaiting(model, state).map(([route, setting]): ReleaseTimer => ({
    key: `overlap:${route}`,
    msg: { type: 'overlapTimedOut', route, setting },
  }));
  return [...approach, ...overlap];
}

/** The timers in `after` that aren't in `before`, for the same setting. */
export function newTimers(model: AreaModel, before: AreaState, after: AreaState): ReleaseTimer[] {
  const running = new Set(timersOf(model, before).map((t) => `${t.key}#${String(t.msg.setting)}`));
  return timersOf(model, after).filter((t) => !running.has(`${t.key}#${String(t.msg.setting)}`));
}
