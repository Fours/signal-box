// The fold of the dispatcher's journal: pure, so recovery replays it to the same state.
import type { DispatcherEvent, DispatcherState, WorkingProgress } from './protocol.js';

export const INITIAL_DISPATCHER_STATE: DispatcherState = {
  workings: {},
  stretches: {},
  places: {},
};

const without = <V>(record: Readonly<Record<string, V>>, key: string): Record<string, V> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

const NOT_STARTED: WorkingProgress = { phase: 'started', calls: {} };

/** Applies one event. Pure. */
export function onDispatcherEvent(state: DispatcherState, event: DispatcherEvent): DispatcherState {
  switch (event.type) {
    case 'workingStarted':
      return { ...state, workings: { ...state.workings, [event.working]: NOT_STARTED } };
    case 'called':
    case 'departed': {
      const progress = state.workings[event.working] ?? NOT_STARTED;
      const at = event.type === 'called' ? event.at : (progress.calls[event.signal]?.at ?? 0);
      const calls = {
        ...progress.calls,
        [event.signal]: { at, departed: event.type === 'departed' },
      };
      return { ...state, workings: { ...state.workings, [event.working]: { ...progress, calls } } };
    }
    case 'workingEnded': {
      const progress = state.workings[event.working] ?? NOT_STARTED;
      return {
        ...state,
        workings: { ...state.workings, [event.working]: { ...progress, phase: 'ended' } },
      };
    }
    case 'claimed': {
      const claim = { train: event.train, working: event.working };
      return {
        ...state,
        stretches:
          event.stretch === null ? state.stretches : { ...state.stretches, [event.stretch]: claim },
        places: { ...state.places, [event.place]: claim },
      };
    }
    case 'stretchReleased':
      return { ...state, stretches: without(state.stretches, event.stretch) };
    case 'placeReleased':
      return { ...state, places: without(state.places, event.place) };
  }
}
