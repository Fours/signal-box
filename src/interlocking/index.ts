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
  DEFAULT_APPROACH_RELEASE_MS,
  DEFAULT_AREA_CYCLE_MS,
  DEFAULT_OVERLAP_RELEASE_MS,
  interlocking,
  type InterlockingOptions,
} from './interlocking.js';
export type * from './protocol.js';
export {
  cancelEvents,
  overlapsWaiting,
  releasesOf,
  timersOf,
  type ReleaseTimer,
} from './release.js';
