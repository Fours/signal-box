// The interlocking: one persistent actor per area (decisions 0002 and 0009).
export {
  areaModel,
  changedIndications,
  outputsOf,
  overlapHeld,
  pointsNeeded,
  refusalToSet,
  routeIsClear,
  staleObjects,
  statusOf,
  type AreaModel,
  type Outputs,
} from './fold.js';
export {
  AREA_SNAPSHOT_VERSION,
  areaStreamId,
  DEFAULT_APPROACH_RELEASE_MS,
  DEFAULT_AREA_CYCLE_MS,
  DEFAULT_FRINGE_TIMEOUT_MS,
  DEFAULT_OVERLAP_RELEASE_MS,
  DEFAULT_SNAPSHOT_EVERY,
  DEFAULT_STALE_AFTER_MS,
  interlocking,
  type InterlockingOptions,
} from './interlocking.js';
export {
  answerEvents,
  answerWanted,
  fringeWanted,
  type FringeAnswer,
  type FringeRefusal,
} from './fringe.js';
export type * from './protocol.js';
export {
  cancelEvents,
  overlapsWaiting,
  releasesOf,
  timersOf,
  type ReleaseTimer,
} from './release.js';
