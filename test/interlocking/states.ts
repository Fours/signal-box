// An area's states built by hand, for the near misses of its rules (milestone 7, T7): what it sees,
// what it has locked, and what each train holds, without a sim to bring them about.
import {
  areaModel,
  type AreaModel,
  type AreaState,
  type Authority,
  type InterlockingEvent,
  type RouteLock,
  type TrainAuthority,
} from '../../src/interlocking/index.js';
import type { AuthorityEnd, Indication, RadioUplink, TrainHead } from '../../src/field/index.js';
import type { Step } from '../../src/layout/index.js';
import { builtIn } from '../plant/helpers.js';
import { twoAreas } from './helpers.js';

export const dj = areaModel(builtIn('double-junction'), 'dj');
export const loops = areaModel(builtIn('little-railway'), 'loops');
export const junction = areaModel(builtIn('network'), 'junction');
export const single = areaModel(builtIn('network'), 'single');
export const terminus = areaModel(builtIn('network'), 'terminus');
export const west = areaModel(twoAreas(), 'west');
export const east = areaModel(twoAreas(), 'east');

export const fold = (
  m: AreaModel,
  state: AreaState,
  ...events: readonly InterlockingEvent[]
): AreaState => events.reduce(m.onEvent, state);

/** Every indication of an area: the sections given occupied, the rest clear, its points normal. */
export function indications(m: AreaModel, occupied: readonly string[] = []): Indication[] {
  const ids = [...m.sections, ...m.fringe];
  return [
    ...ids.map((id): Indication => ({ kind: 'section', id, occupied: occupied.includes(id) })),
    ...ids
      .filter((id) => m.counted.has(id))
      .map((id): Indication => {
        return { kind: 'axleCounter', id, occupied: occupied.includes(id), disturbed: false };
      }),
    ...[...m.points.keys()].map((id): Indication => ({ kind: 'points', id, detected: 'normal' })),
  ];
}

/** An area that has seen all of its track, first clear, then with these sections occupied. */
export const sees = (m: AreaModel, ...occupied: readonly string[]): AreaState =>
  fold(
    m,
    m.initial,
    { type: 'indicated', values: indications(m) },
    { type: 'indicated', values: indications(m, occupied) },
  );

export const section = (id: string, occupied: boolean): Indication => ({
  kind: 'section',
  id,
  occupied,
});

export const indicated = (...values: Indication[]): InterlockingEvent => ({
  type: 'indicated',
  values,
});

/** Steps written `T1+ T2-`: up and down. */
export const steps = (written: string): Step[] =>
  written
    .split(' ')
    .filter((s) => s !== '')
    .map((s) => ({ section: s.slice(0, -1), direction: s.endsWith('+') ? 'up' : 'down' }));

/** Route settings written `S1-S2#1 S2-J6#1`. */
export const settings = (written: string): { route: string; setting: number }[] =>
  written
    .split(' ')
    .filter((s) => s !== '')
    .map((s) => {
      const [route = '', setting = ''] = s.split('#');
      return { route, setting: Number(setting) };
    });

/** What a train holds: its steps, to a signal, or another end, through the routes given. */
export function holds(
  over: string,
  end: string | AuthorityEnd,
  routes = '',
  more: Partial<TrainAuthority> = {},
): TrainAuthority {
  return {
    version: 1,
    routes: settings(routes),
    steps: steps(over),
    end: typeof end === 'string' ? { signal: end } : end,
    replaced: null,
    ...more,
  };
}

/** An authority a shortening replaced. */
export const replaced = (
  over: string,
  end: string | AuthorityEnd,
  routes = '',
): { replaced: Authority } => {
  const { version, routes: through, steps: along, end: to } = holds(over, end, routes);
  return { replaced: { version, routes: through, steps: along, end: to } };
};

/** A route's lock: by default its whole track and its overlap, with a train in it. */
export function lock(m: AreaModel, route: string, more: Partial<RouteLock> = {}): RouteLock {
  const found = m.routes.get(route);
  if (found === undefined) throw new Error(`No route ${route}`);
  return {
    setting: 1,
    phase: 'releasing',
    locked: found.steps.map((s) => s.section),
    overlapLocked: found.overlap !== null,
    ...more,
  };
}

/** A state with these parts of it changed. */
export const having = (state: AreaState, more: Partial<AreaState>): AreaState => ({
  ...state,
  ...more,
});

/** A head written `T1+`, so far into its section. */
export function head(at: string, offset = 50): TrainHead {
  const [step] = steps(at);
  if (step === undefined) throw new Error('No head');
  return { ...step, offset };
}

/** A train's report, standing still by default, and holding no authority. */
export const report = (
  train: string,
  at: TrainHead,
  more: Partial<RadioUplink> = {},
): RadioUplink => ({
  type: 'report',
  train,
  seq: 1,
  sentAt: 0,
  head: at,
  length: 100,
  speed: 0,
  holds: 0,
  // Nothing here answers it.
  replyTo: null as never,
  ...more,
});

/** A state with a set of points detected so, or not known. */
export const points = (
  m: AreaModel,
  state: AreaState,
  id: string,
  detected: 'normal' | 'reverse' | 'none' | 'unknown',
): AreaState =>
  fold(
    m,
    state,
    detected === 'unknown'
      ? { type: 'indicationsLost', ids: [id] }
      : { type: 'indicated', values: [{ kind: 'points', id, detected }] },
  );
