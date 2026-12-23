// The fold of the area's train events (decision 0011): which trains it knows, and how far each may
// go. Pure, as the rest of the fold is (decision 0009).
import type { TrainId } from '../field/index.js';
import type { Route, RouteId, SectionId, SignalId, Step } from '../layout/index.js';
import type {
  AreaState,
  Authority,
  EmergencyStop,
  RouteSetting,
  TrainAuthority,
  TrainEvent,
} from './protocol.js';

/** What the train fold needs of the area's model. */
export interface TrainFoldModel {
  readonly routes: ReadonlyMap<RouteId, Route>;
  /** Each of the area's signals, with the step right behind it, facing it: its berth. */
  readonly berths: ReadonlyMap<SignalId, Step>;
  /** Each of the area's signals, with its approach's steps, ending with its berth. */
  readonly approaches: ReadonlyMap<SignalId, { readonly steps: readonly Step[] }>;
}

/** Folds one train event into the state. */
export function onTrainEvent(
  model: TrainFoldModel,
  state: AreaState,
  event: TrainEvent,
): AreaState {
  switch (event.type) {
    case 'trainRegistered':
      return event.sections === undefined
        ? registered(model, state, event.train, event.berth)
        : onApproach(model, state, event.train, event.berth, event.sections);
    case 'trainResumed':
      return resumed(model, state, event);
    case 'trainLockReleased':
      return lockReleased(state, event.train, event.section);
    case 'trainAccepted':
      return accepted(model, state, event);
    case 'authorityGranted':
      return granted(model, state, event);
    case 'authorityShortened':
      return shortened(model, state, event);
    case 'shorteningRefused':
      return refused(state, event);
    case 'authorityAcknowledged':
      return acknowledged(state, event);
    case 'emergencyStopped':
    case 'emergencyLifted':
      return emergency(state, event);
    case 'trainStopped':
      // A record of why the releases that follow it were due. They change the state.
      return state;
    case 'trainLeft':
      return withoutTrain(state, event.train);
    case 'authorityLapsed':
      return lapsed(state, event);
  }
}

type Event<T extends TrainEvent['type']> = Extract<TrainEvent, { type: T }>;

/** Accepted once: a train the area already knows keeps the authority it has. */
function accepted(model: TrainFoldModel, state: AreaState, event: Event<'trainAccepted'>) {
  return state.trains[event.train] === undefined
    ? registered(model, state, event.train, event.at)
    : state;
}

/**
 * A train registered at a berth, or accepted there from a neighbour: authority to that signal,
 * over the berth alone.
 */
function registered(
  model: TrainFoldModel,
  state: AreaState,
  train: TrainId,
  signal: SignalId,
): AreaState {
  const berth = model.berths.get(signal);
  if (berth === undefined) return state;
  const version = state.authorityVersion + 1;
  return takenUp({ ...state, authorityVersion: version }, train, {
    version,
    routes: [],
    steps: [berth],
    end: { signal },
    replaced: null,
  });
}

/**
 * A train registered on a signal's approach: authority to the signal over the approach from its
 * head's section, and those sections locked for it.
 */
function onApproach(
  model: TrainFoldModel,
  state: AreaState,
  train: TrainId,
  signal: SignalId,
  sections: readonly SectionId[],
): AreaState {
  const steps = (model.approaches.get(signal)?.steps ?? []).filter((s) =>
    sections.includes(s.section),
  );
  if (steps.length === 0) return state;
  const version = state.authorityVersion + 1;
  const registeredHere = takenUp({ ...state, authorityVersion: version }, train, {
    version,
    routes: [],
    steps,
    end: { signal },
    replaced: null,
  });
  return {
    ...registeredHere,
    trainLocks: { ...state.trainLocks, [train]: steps.map((s) => s.section) },
  };
}

/**
 * A train taken up again inside a route: authority over the route from its head's section on, to
 * the route's end. Once only: a train the area knows keeps the authority it has. A route approach
 * locked behind it has the train in it, so it releases behind it from now on, as one entered on a
 * clear signal does (T8's hunt).
 */
function resumed(model: TrainFoldModel, state: AreaState, event: Event<'trainResumed'>): AreaState {
  const steps = model.routes.get(event.route)?.steps ?? [];
  const at = steps.findIndex((s) => s.section === event.section);
  // A train the area knows keeps what it has, unless that's no route at all: due at a signal it
  // has passed (T8's hunt).
  const known = state.trains[event.train];
  const holds =
    known !== undefined && [known, known.replaced].some((a) => (a?.routes.length ?? 0) > 0);
  if (at === -1 || holds) return state;
  const version = state.authorityVersion + 1;
  const lock = state.routes[event.route];
  const routes =
    lock?.setting === event.setting && lock.phase === 'approachLocked'
      ? { ...state.routes, [event.route]: { ...lock, phase: 'releasing' as const } }
      : state.routes;
  return takenUp({ ...state, routes, authorityVersion: version }, event.train, {
    version,
    routes: [{ route: event.route, setting: event.setting }],
    steps: steps.slice(at),
    end: event.end,
    replaced: null,
  });
}

/**
 * A section of a train's lock released behind it: gone from the lock, and from its authority with
 * everything before it, which the train has passed. An empty lock is dropped.
 */
function lockReleased(state: AreaState, train: TrainId, section: SectionId): AreaState {
  const lock = state.trainLocks[train];
  if (lock?.includes(section) !== true) return state;
  const left = lock.filter((s) => s !== section);
  const trainLocks =
    left.length === 0
      ? Object.fromEntries(Object.entries(state.trainLocks).filter(([t]) => t !== train))
      : { ...state.trainLocks, [train]: left };
  const authority = state.trains[train];
  if (authority === undefined) return { ...state, trainLocks };
  const passed = <A extends Authority>(a: A): A => {
    const at = a.steps.findIndex((s) => s.section === section);
    return at === -1 ? a : { ...a, steps: a.steps.slice(at + 1) };
  };
  const replaced = authority.replaced === null ? null : passed(authority.replaced);
  return withTrain({ ...state, trainLocks }, train, { ...passed(authority), replaced });
}

/** An authority extended over more routes, to a new end. */
function granted(
  model: TrainFoldModel,
  state: AreaState,
  event: Event<'authorityGranted'>,
): AreaState {
  const train = state.trains[event.train];
  if (train === undefined) return state;
  const steps = event.routes.flatMap((r) => model.routes.get(r.route)?.steps ?? []);
  return withTrain(versioned(state, event.version), event.train, {
    ...train,
    version: event.version,
    routes: [...train.routes, ...event.routes],
    steps: [...train.steps, ...steps],
    end: event.end,
  });
}

/**
 * An authority cut back to a signal: the routes from it on, and their track, are dropped. What it
 * was is kept until the train answers. A second shortening before the first is answered keeps the
 * longest the train may hold.
 */
function shortened(
  model: TrainFoldModel,
  state: AreaState,
  event: Event<'authorityShortened'>,
): AreaState {
  const train = state.trains[event.train];
  const signal = 'signal' in event.end ? event.end.signal : null;
  const cut = train?.routes.findIndex((r) => model.routes.get(r.route)?.entrance === signal) ?? -1;
  if (train === undefined || cut === -1) return state;
  const first = model.routes.get(train.routes[cut]?.route ?? '')?.steps[0]?.section;
  const at = train.steps.findIndex((s) => s.section === first);
  return withTrain(versioned(state, event.version), event.train, {
    version: event.version,
    routes: train.routes.slice(0, cut),
    steps: at === -1 ? [] : train.steps.slice(0, at),
    end: event.end,
    replaced: train.replaced ?? authorityOf(train),
    ...stopOf(train),
    ...behindOf(train),
  });
}

/** The emergency stop a train is under, to keep through a change of its authority. */
const stopOf = (train: TrainAuthority): { emergency?: EmergencyStop } =>
  train.emergency === undefined ? {} : { emergency: train.emergency };

/** The routes a train has left behind, to keep through a change of its authority. */
const behindOf = (train: TrainAuthority): { behind?: readonly RouteId[] } =>
  train.behind === undefined ? {} : { behind: train.behind };

/**
 * An emergency stop: the train is told to stand, under a new version. What it holds is kept, its
 * routes still locked, since it can't be refused and the train may not stop short (decision 0025).
 */
function emergencyStopped(state: AreaState, event: Event<'emergencyStopped'>): AreaState {
  const train = state.trains[event.train];
  if (train === undefined) return state;
  return withTrain(versioned(state, event.version), event.train, {
    ...train,
    version: event.version,
    emergency: { at: event.at, cause: event.cause },
  });
}

/** An emergency stop lifted: the authority the train had is current again, under a new version. */
function emergencyLifted(state: AreaState, event: Event<'emergencyLifted'>): AreaState {
  const train = state.trains[event.train];
  if (train?.emergency === undefined) return state;
  const { routes, steps, end, replaced } = train;
  return withTrain(versioned(state, event.version), event.train, {
    version: event.version,
    routes,
    steps,
    end,
    replaced,
    ...behindOf(train),
  });
}

/** An emergency stop, put in place or lifted. */
function emergency(
  state: AreaState,
  event: Event<'emergencyStopped'> | Event<'emergencyLifted'>,
): AreaState {
  return event.type === 'emergencyStopped'
    ? emergencyStopped(state, event)
    : emergencyLifted(state, event);
}

/**
 * A lapsed authority, if it's still the one the train has: the train is let go. Not its stop for a
 * section that went occupied ahead of it: the train may be standing in that section, short of what
 * is in it, and taken up there again it would be sent on into it (milestone 7, T1: seed 756 of
 * `heavy` on Little Railway, b1 stopped 9 m short of an obstruction in BT4, its radio cut until
 * its authority lapsed, then registered at S4 and given S4-S3).
 */
function lapsed(state: AreaState, event: Event<'authorityLapsed'>): AreaState {
  const train = state.trains[event.train];
  if (train?.version !== event.version) return state;
  const left = withoutTrain(state, event.train);
  const stop = train.emergency;
  return stop !== undefined && 'section' in stop.cause && stop.cause.why === 'occupied'
    ? { ...left, lapsedStops: { ...left.lapsedStops, [event.train]: stop } }
    : left;
}

/** A train taken up, with its new authority: under the stop its last one lapsed under, if any. */
function takenUp(state: AreaState, id: TrainId, train: TrainAuthority): AreaState {
  const emergency = state.lapsedStops[id];
  if (emergency === undefined) return withTrain(state, id, train);
  const lapsedStops = Object.fromEntries(
    Object.entries(state.lapsedStops).filter(([t]) => t !== id),
  );
  return withTrain({ ...state, lapsedStops }, id, { ...train, emergency });
}

/** The train holds its shortened authority, so what it replaced is let go. */
function acknowledged(state: AreaState, event: Event<'authorityAcknowledged'>): AreaState {
  const train = state.trains[event.train];
  if (train?.version !== event.version) return state;
  return withTrain(state, event.train, { ...train, replaced: null });
}

/** A shortening the train refused: what it replaced is current again, under a new version. */
function refused(state: AreaState, event: Event<'shorteningRefused'>): AreaState {
  const train = state.trains[event.train];
  if (train?.version !== event.version || train.replaced === null) return state;
  const version = state.authorityVersion + 1;
  return withTrain({ ...state, authorityVersion: version }, event.train, {
    ...train.replaced,
    version,
    replaced: null,
    ...stopOf(train),
    ...behindOf(train),
  });
}

/**
 * The routes of an authority its train isn't wholly past. Its steps are the last of its routes'
 * steps, end to end, so the routes that run through what's left of them are the last ones, back to
 * where they cover it. Always the last at least: a train at the end of its authority still holds it.
 */
function routesLeft(
  model: TrainFoldModel,
  { routes, steps }: Pick<Authority, 'routes' | 'steps'>,
): readonly RouteSetting[] {
  let covered = 0;
  for (let i = routes.length - 1; i > 0; i -= 1) {
    covered += model.routes.get(routes[i]?.route ?? '')?.steps.length ?? 0;
    if (covered >= steps.length) return routes.slice(i);
  }
  return routes;
}

/**
 * Trims every authority through a route that has released a section: the section and everything
 * before it, which the train has passed, and each route that leaves wholly behind the train. A
 * train that laps never leaves its area, so without that its authority would hold every route it
 * had ever run through: one that a failed track circuit kept locked behind it could never be let
 * go, and the train would stand at its signal for good when it came round again (milestone 6, T8).
 * The train's `behind` keeps their names, to know an old report by.
 */
export function trimPassed(
  model: TrainFoldModel,
  state: AreaState,
  route: RouteId,
  setting: number,
  section: string,
): AreaState {
  const through = (a: Authority) =>
    a.routes.some((r) => r.route === route && r.setting === setting);
  const trim = <A extends Authority>(a: A): A => {
    if (!through(a)) return a;
    const at = a.steps.findIndex((s) => s.section === section);
    if (at === -1) return a;
    const steps = a.steps.slice(at + 1);
    return { ...a, steps, routes: routesLeft(model, { routes: a.routes, steps }) };
  };
  let trains = state.trains;
  for (const [id, train] of Object.entries(state.trains)) {
    const trimmed = trim(train);
    const replaced = train.replaced === null ? null : trim(train.replaced);
    if (trimmed !== train || replaced !== train.replaced) {
      const dropped = train.routes.slice(0, train.routes.length - trimmed.routes.length);
      const behind = new Set([...(train.behind ?? []), ...dropped.map((r) => r.route)]);
      trains = {
        ...trains,
        [id]: { ...trimmed, replaced, ...(behind.size === 0 ? {} : { behind: [...behind] }) },
      };
    }
  }
  return trains === state.trains ? state : { ...state, trains };
}

/** An authority on its own, without what it replaced. */
export function authorityOf(train: Authority): Authority {
  return { version: train.version, routes: train.routes, steps: train.steps, end: train.end };
}

const versioned = (state: AreaState, version: number): AreaState =>
  version > state.authorityVersion ? { ...state, authorityVersion: version } : state;

const withTrain = (state: AreaState, id: string, train: TrainAuthority): AreaState => ({
  ...state,
  trains: { ...state.trains, [id]: train },
});

/** The area forgets a train, and any lock it held for it. */
const withoutTrain = (state: AreaState, id: string): AreaState => ({
  ...state,
  trains: Object.fromEntries(Object.entries(state.trains).filter(([t]) => t !== id)),
  trainLocks: Object.fromEntries(Object.entries(state.trainLocks).filter(([t]) => t !== id)),
});
