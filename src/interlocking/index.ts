// The interlocking: one persistent actor per area (decisions 0002 and 0009).
export {
  areaModel,
  changedIndications,
  outputsOf,
  pointsNeeded,
  refusalToSet,
  routeIsClear,
  statusOf,
  type AreaModel,
  type Outputs,
} from './fold.js';
export {
  areaStreamId,
  DEFAULT_AREA_CYCLE_MS,
  interlocking,
  type InterlockingOptions,
} from './interlocking.js';
export type * from './protocol.js';
