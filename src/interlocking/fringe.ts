// Fringe locks: how areas lock each other's overlaps by consent, stated every cycle (decision
// 0013). Every function here is pure, like the fold (decision 0009). The actor persists what they
// return and sends what they say to send.
import type { AreaId, RouteId } from '../layout/index.js';
import type { AreaModel } from './fold.js';
import type { AreaState, InterlockingEvent, RouteSetting } from './protocol.js';

/** A lock a neighbour refused, and the route it conflicts with. */
export type FringeRefusal = RouteSetting & { readonly with: RouteId };

/**
 * What this area wants each neighbour to lock: every boundary route that's set and still has its
 * overlap locked, in route id order. Every neighbour an overlap of this area's runs into has an
 * entry, empty when it wants nothing, so the neighbour learns to release what it holds.
 */
export function fringeWanted(model: AreaModel, state: AreaState): Map<AreaId, RouteSetting[]> {
  const wanted = new Map<AreaId, RouteSetting[]>();
  for (const into of model.boundary.values()) wanted.set(into, []);
  for (const [route, into] of model.boundary) {
    const lock = state.routes[route];
    if (lock?.overlapLocked === true) wanted.get(into)?.push({ route, setting: lock.setting });
  }
  return wanted;
}

/** Whether two `fringeWanted` results ask for the same. */
export function sameWanted(
  a: ReadonlyMap<AreaId, readonly RouteSetting[]>,
  b: ReadonlyMap<AreaId, readonly RouteSetting[]>,
): boolean {
  const key = (m: ReadonlyMap<AreaId, readonly RouteSetting[]>) =>
    JSON.stringify([...m].map(([area, rs]) => [area, rs.map((r) => [r.route, r.setting])]));
  return key(a) === key(b);
}

/** What an area decides on a neighbour's `fringeWanted`, and how it answers. */
export interface FringeAnswer {
  /** To persist, before the answer is sent: releases first, then new locks. */
  readonly events: InterlockingEvent[];
  /** Every lock held for the neighbour once the events are folded in, in route id order. */
  readonly locked: RouteSetting[];
  readonly refused: FringeRefusal[];
  /** Routes listed that aren't the neighbour's boundary routes into this area. */
  readonly ignored: RouteId[];
}

/**
 * What an area does with a neighbour's `fringeWanted`. It releases each lock held for that
 * neighbour that isn't listed, for the setting it holds. It locks each listed one it doesn't hold
 * if no route it has set conflicts with it, and no lock it holds for any neighbour, by the
 * layout's conflict table, and refuses the rest. A refusal persists nothing.
 */
export function answerWanted(
  model: AreaModel,
  state: AreaState,
  from: AreaId,
  routes: readonly RouteSetting[],
): FringeAnswer {
  const ignored = routes.filter((r) => model.incoming.get(r.route) !== from).map((r) => r.route);
  const listed = routes.filter((r) => model.incoming.get(r.route) === from);
  const events: InterlockingEvent[] = [];
  let now = state;
  const apply = (event: InterlockingEvent) => {
    events.push(event);
    now = model.onEvent(now, event);
  };

  for (const [route, lock] of Object.entries(state.fringeLocks)) {
    if (lock.by !== from) continue;
    if (!listed.some((r) => r.route === route && r.setting === lock.setting)) {
      apply({ type: 'fringeReleased', route, setting: lock.setting, by: from });
    }
  }
  const refused: FringeRefusal[] = [];
  for (const { route, setting } of listed) {
    if (now.fringeLocks[route]?.setting === setting) continue;
    const conflicting = (model.layout.conflicts[route] ?? []).find(
      (r) => now.routes[r] !== undefined || now.fringeLocks[r] !== undefined,
    );
    if (conflicting === undefined) apply({ type: 'fringeLocked', route, setting, by: from });
    else refused.push({ route, setting, with: conflicting });
  }
  const locked = Object.entries(now.fringeLocks)
    .filter(([, lock]) => lock.by === from)
    .map(([route, lock]) => ({ route, setting: lock.setting }))
    .sort((a, b) => (a.route < b.route ? -1 : 1));
  return { events, locked, refused, ignored };
}

/**
 * What an area persists on a neighbour's answer. Each refusal of a boundary route still set for
 * that setting is journaled, and a route whose signal never cleared is released with it. A route
 * whose signal has cleared keeps its locks, since a train may be on its way, and only stops
 * counting its overlap as held. Then, if what the neighbour holds differs from what the area
 * believed, `fringeHeld`. Answers about settings that are over are ignored.
 */
export function answerEvents(
  model: AreaModel,
  state: AreaState,
  from: AreaId,
  locked: readonly RouteSetting[],
  refused: readonly FringeRefusal[],
): InterlockingEvent[] {
  const current = (r: RouteSetting) =>
    model.boundary.get(r.route) === from && state.routes[r.route]?.setting === r.setting;
  const events: InterlockingEvent[] = [];
  let now = state;
  const apply = (event: InterlockingEvent) => {
    events.push(event);
    now = model.onEvent(now, event);
  };
  for (const refusal of refused.filter(current)) {
    const { route, setting } = refusal;
    if (locked.some((r) => r.route === route && r.setting === setting)) continue;
    apply({ type: 'fringeRefused', route, setting, with: refusal.with });
    if (now.routes[route]?.phase === 'set') apply({ type: 'routeReleased', route, setting });
  }
  const held = locked
    .filter((r) => current(r) && now.routes[r.route] !== undefined)
    .map(({ route, setting }) => ({ route, setting }));
  const believed = Object.entries(now.fringeHeld)
    .filter(([route]) => model.boundary.get(route) === from)
    .map(([route, setting]) => ({ route, setting }));
  const key = (rs: readonly RouteSetting[]) =>
    JSON.stringify(rs.map((r) => `${r.route}#${String(r.setting)}`).sort());
  if (key(held) !== key(believed)) apply({ type: 'fringeHeld', by: from, routes: held });
  return events;
}
