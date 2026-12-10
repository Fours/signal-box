// The plant: the railway itself, apart from the control system (decision 0001).
export {
  DEFAULT_CYCLE_MS,
  fieldActor,
  type FieldActorOptions,
  type FieldActorState,
} from './field-actor.js';
export {
  createPlant,
  DEFAULT_HOLD_MS,
  DEFAULT_THROW_MS,
  DEFAULT_TICK_MS,
  type PlantOptions,
} from './plant.js';
export { SIGHTING_DISTANCE, STAND_OFF } from './trains.js';
export type * from './types.js';
