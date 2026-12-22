// The fold of the dispatcher's journal: pure, so recovery replays it to the same state.
import { cycleOfKey } from '../timetable/index.js';
import type { DispatcherEvent, DispatcherState, WorkingProgress } from './protocol.js';

export const INITIAL_DISPATCHER_STATE: DispatcherState = {
  workings: {},
  fromCycle: 1,
  stretches: {},
  places: {},
  paused: false,
};

const without = <V>(record: Readonly<Record<string, V>>, key: string): Record<string, V> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

const NOT_STARTED: WorkingProgress = { phase: 'started', calls: {} };

type WorkingEvent = Extract<
  DispatcherEvent,
  {
    type: 'workingStarted' | 'called' | 'departed' | 'callsRenewed' | 'leaving' | 'workingEnded';
  }
>;
type ClaimEvent = Extract<
  DispatcherEvent,
  { type: 'claimed' | 'stretchReleased' | 'placeReleased' }
>;

/** Applies one event. Pure. */
export function onDispatcherEvent(state: DispatcherState, event: DispatcherEvent): DispatcherState {
  switch (event.type) {
    case 'paused':
    case 'resumed':
      return { ...state, paused: event.type === 'paused' };
    case 'cycleEnded':
      return {
        ...state,
        workings: Object.fromEntries(
          Object.entries(state.workings).filter(([key]) => cycleOfKey(key) !== event.cycle),
        ),
        fromCycle: Math.max(state.fromCycle, event.cycle + 1),
      };
    case 'claimed':
    case 'stretchReleased':
    case 'placeReleased':
      return onClaimEvent(state, event);
    default:
      return onWorkingEvent(state, event);
  }
}

/** A working's progress: started, a call seen, left or to be made again, leaving, or ended. */
function onWorkingEvent(state: DispatcherState, event: WorkingEvent): DispatcherState {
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
    case 'callsRenewed': {
      const progress = state.workings[event.working] ?? NOT_STARTED;
      const calls = Object.fromEntries(
        Object.entries(progress.calls).filter(([, call]) => !call.departed),
      );
      return { ...state, workings: { ...state.workings, [event.working]: { ...progress, calls } } };
    }
    case 'leaving':
    case 'workingEnded': {
      const progress = state.workings[event.working] ?? NOT_STARTED;
      const phase = event.type === 'leaving' ? 'leaving' : 'ended';
      return { ...state, workings: { ...state.workings, [event.working]: { ...progress, phase } } };
    }
  }
}

/** A claim on a stretch or a place made, or let go. */
function onClaimEvent(state: DispatcherState, event: ClaimEvent): DispatcherState {
  switch (event.type) {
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
