// The one safety invariant on the control system's journals (decision 0019): it checks what each
// area decided, which no fault should be able to make wrong. The plant's invariants are the ones
// the claim rests on; this one says where it broke when it does.
import type { History } from '@kylewillett/troupe/rehearsal';
import { areaStreamId, type AreaState, type InterlockingEvent } from '../interlocking/index.js';
import type { AreaId, Layout, Route, RouteId, SectionId } from '../layout/index.js';
import type { PlantedBug } from '../sim/planted.js';
import { plantedAreaModel } from './areas.js';
import { episodes, sorted, type RailwayInvariant } from './violations.js';

export const NO_CONFLICTING_ROUTES = 'noConflictingRoutes';

/** One event of a stream, with when it was stored. */
export interface TimedEvent<E> {
  readonly seq: number;
  /** When the append that stored it reached the data, in ms of simulation time. */
  readonly time: number;
  readonly event: E;
}

/**
 * A stream's events, from the history's last entry, `journal`, each timed by the `db` append that
 * stored it. One no append times, as in a history built by hand, takes the time of the event
 * before it, or 0. Empty if the history has no journal.
 */
export function streamEvents<E>(history: History, stream: string): TimedEvent<E>[] {
  const journal = history.at(-1);
  if (journal?.kind !== 'journal') return [];
  const times = new Map<number, number>();
  const prefix = `${stream}@`;
  for (const entry of history) {
    if (entry.kind !== 'db' || entry.op !== 'journal.append' || !entry.applied) continue;
    if (!entry.target.startsWith(prefix)) continue;
    const [after, count] = entry.target.slice(prefix.length).split('+').map(Number);
    if (after === undefined || count === undefined) continue;
    for (let seq = after + 1; seq <= after + count; seq += 1) times.set(seq, entry.time);
  }
  let time = 0;
  return journal.events
    .filter((e) => e.persistenceId === stream)
    .map((e) => {
      time = times.get(e.seq) ?? time;
      return { seq: e.seq, time, event: e.event as unknown as E };
    });
}

/** The sections a route locks: its own, and its overlap's. */
function sectionsOf(routes: ReadonlyMap<RouteId, Route>, route: RouteId): SectionId[] {
  const r = routes.get(route);
  if (r === undefined) return [];
  return [...r.steps, ...(r.overlap?.steps ?? [])].map((s) => s.section);
}

/** The sections locked for trains registered on an approach, each with its train. */
function trainLocked(state: AreaState): Map<SectionId, string> {
  const locked = new Map<SectionId, string>();
  for (const [train, sections] of Object.entries(state.trainLocks)) {
    for (const section of sections) locked.set(section, train);
  }
  return locked;
}

/**
 * No area holds two routes set at once that conflict by the layout's conflict table, counting the
 * neighbours' routes whose overlaps it holds locked for them (decision 0013). No route is set over
 * a section locked for a train registered on an approach, and no route whose signal shows proceed
 * holds one (decision 0011). Each area's events are folded with its own `onEvent`, a bug the run
 * planted in it included, and judged after every one.
 */
export function noConflictingRoutes(layout: Layout, planted?: PlantedBug): RailwayInvariant {
  const models = new Map(layout.areas.map((a) => [a.id, plantedAreaModel(layout, a.id, planted)]));
  const routes = new Map(layout.routeTable.map((r) => [r.id, r]));
  return {
    name: NO_CONFLICTING_ROUTES,
    check(history) {
      const found = episodes();
      for (const [area, model] of models) {
        let state = model.initial;
        const entity = `area/${area}`;
        const events = streamEvents<InterlockingEvent>(history, areaStreamId(layout, area));
        for (const { time, event } of events) {
          if (event.type === 'routeSet') {
            const locked = trainLocked(state);
            const held = sectionsOf(routes, event.route).find((s) => locked.has(s));
            if (held !== undefined) {
              const train = locked.get(held) as string;
              found.add({
                invariant: NO_CONFLICTING_ROUTES,
                message: `Area ${area} set ${event.route} over ${held}, locked for train ${train}`,
                time,
                entity,
                about: { areas: [area], sections: [held], trains: [train] },
              });
            }
          }
          state = model.onEvent(state, event);
          judge(area, state, time);
          found.end(time);
        }
      }
      return found.found;

      function judge(area: AreaId, state: AreaState, time: number): void {
        const entity = `area/${area}`;
        const held = sorted([...Object.keys(state.routes), ...Object.keys(state.fringeLocks)]);
        for (const [i, a] of held.entries()) {
          const conflicts = layout.conflicts[a] ?? [];
          for (const b of held.slice(i + 1)) {
            if (!conflicts.includes(b)) continue;
            found.see(`${area}|${a}|${b}`, () => ({
              invariant: NO_CONFLICTING_ROUTES,
              message: `Area ${area} holds ${a} and ${b} at once, which conflict`,
              time,
              entity,
              about: { areas: [area], ...signalsOf(routes, [a, b]) },
            }));
          }
        }
        const locked = trainLocked(state);
        for (const [route, lock] of Object.entries(state.routes)) {
          if (lock.phase !== 'cleared') continue;
          const r = routes.get(route);
          const overlap = lock.overlapLocked ? (r?.overlap?.steps ?? []).map((s) => s.section) : [];
          for (const section of [...lock.locked, ...overlap]) {
            const train = locked.get(section);
            if (train === undefined) continue;
            found.see(`${area}|${route}|${section}|${train}`, () => ({
              invariant: NO_CONFLICTING_ROUTES,
              message: `Area ${area} shows proceed for ${route} over ${section}, locked for train ${train}`,
              time,
              entity,
              about: { areas: [area], sections: [section], trains: [train] },
            }));
          }
        }
      }
    },
  };
}

/** The entrance signals of some routes, for a violation's objects. */
function signalsOf(
  routes: ReadonlyMap<RouteId, Route>,
  ids: readonly RouteId[],
): { signals?: string[] } {
  const signals = ids.flatMap((id) => {
    const route = routes.get(id);
    return route === undefined ? [] : [route.entrance];
  });
  return signals.length === 0 ? {} : { signals: sorted(signals) };
}
