// The plant: the railway itself, apart from the control system (decision 0001).
export { cabActor, type CabActorOptions, type CabActorState } from './cab-actor.js';
export {
  DEFAULT_CYCLE_MS,
  fieldActor,
  type FieldActorOptions,
  type FieldActorState,
} from './field-actor.js';
export {
  createPlant,
  DEFAULT_CAB_HOLD_MS,
  DEFAULT_HOLD_MS,
  DEFAULT_THROW_MS,
  DEFAULT_TICK_MS,
  type PlantOptions,
} from './plant.js';
export {
  DEFAULT_RADIO_LATENCY_MS,
  radioActor,
  type RadioActorOptions,
  type RadioActorState,
} from './radio-actor.js';
export { aheadOf, beyond, signalKey, trackOf, type Beyond, type Track } from './track.js';
export { SIGHTING_DISTANCE, STAND_OFF } from './trains.js';
export type * from './types.js';
