// The fold of the area's train events (decision 0011): which trains it knows, and how far each may
// go. Pure, as the rest of the fold is (decision 0009).
import type { TrainId } from '../field/index.js';
import type { Route, RouteId, SignalId, Step } from '../layout/index.js';
import type { AreaState, Authority, TrainAuthority, TrainEvent } from './protocol.js';

/** What the train fold needs of the area's model. */
export interface TrainFoldModel {
  readonly routes: ReadonlyMap<RouteId, Route>;
  /** Each of the area's signals, with the step right behind it, facing it: its berth. */
  readonly berths: ReadonlyMap<SignalId, Step>;
}

/** Folds one train event into the state. */
export function onTrainEvent(
  model: TrainFoldModel,
  state: AreaState,
  event: TrainEvent,
): AreaState {
  switch (event.type) {
    case 'trainRegistered':
      return registered(model, state, event.train, event.berth);
    case 'trainAccepted':
      // Accepted once: a train the area already knows keeps the authority it has.
      return state.trains[event.train] === undefined
        ? registered(model, state, event.train, event.at)
        : state;
    case 'authorityGranted':
      return granted(model, state, event);
    case 'authorityShortened':
      return shortened(model, state, event);
    case 'shorteningRefused':
      return refused(state, event);
    case 'authorityAcknowledged': {
      const train = state.trains[event.train];
      if (train?.version !== event.version) return state;
      return withTrain(state, event.train, { ...train, replaced: null });
    }
    case 'trainStopped':
      // A record of why the releases that follow it were due. They change the state.
      return state;
    case 'trainLeft':
      return withoutTrain(state, event.train);
    case 'authorityLapsed':
      return state.trains[event.train]?.version === event.version
        ? withoutTrain(state, event.train)
        : state;
  }
}

type Event<T extends TrainEvent['type']> = Extract<TrainEvent, { type: T }>;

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
  return withTrain({ ...state, authorityVersion: version }, train, {
    version,
    routes: [],
    steps: [berth],
    end: { signal },
    replaced: null,
  });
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
  });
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
  });
}

/**
 * Trims every authority through a route that has released a section: the section and everything
 * before it, which the train has passed.
 */
export function trimPassed(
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
    return at === -1 ? a : { ...a, steps: a.steps.slice(at + 1) };
  };
  let trains = state.trains;
  for (const [id, train] of Object.entries(state.trains)) {
    const trimmed = trim(train);
    const replaced = train.replaced === null ? null : trim(train.replaced);
    if (trimmed !== train || replaced !== train.replaced) {
      trains = { ...trains, [id]: { ...trimmed, replaced } };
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

const withoutTrain = (state: AreaState, id: string): AreaState => ({
  ...state,
  trains: Object.fromEntries(Object.entries(state.trains).filter(([t]) => t !== id)),
});
