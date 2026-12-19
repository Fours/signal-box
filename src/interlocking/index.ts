// The interlocking: one persistent actor per area (decisions 0002 and 0009).
export {
  acceptEvents,
  approachOf,
  authorityDownlink,
  berthOf,
  downlinkOf,
  endOf,
  endSignal,
  expectedTrains,
  grantEvents,
  lapseEvents,
  leftEvents,
  onlyThisTrain,
  reached,
  reportEvents,
  resumeOf,
  sharedEnds,
  shortenEvents,
  type Expected,
} from './authority.js';
export { detection, inCorrespondence, outOfCorrespondence } from './correspondence.js';
export { takenForNothing } from './suspicion.js';
export {
  causeAhead,
  causeUnderTrain,
  clearAhead,
  emergencyEvents,
  liftEvents,
  emergencyReach,
  standingUnderStop,
  type CauseAhead,
  type Whereabouts,
} from './emergency.js';
export {
  areaModel,
  believed,
  changedIndications,
  outputsOf,
  overlapHeld,
  pointsNeeded,
  refusalToSet,
  routeIsClear,
  settingKey,
  staleObjects,
  statusOf,
  throwsOf,
  type AreaModel,
  type Outputs,
} from './fold.js';
export {
  AREA_SNAPSHOT_VERSION,
  areaStreamId,
  DEFAULT_APPROACH_RELEASE_MS,
  DEFAULT_AREA_CYCLE_MS,
  DEFAULT_FASTEST_ACCELERATION,
  DEFAULT_FRINGE_TIMEOUT_MS,
  DEFAULT_OVERLAP_RELEASE_MS,
  DEFAULT_SLOWEST_BRAKING,
  DEFAULT_SNAPSHOT_EVERY,
  DEFAULT_STALE_AFTER_MS,
  DEFAULT_TTL_MS,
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
export { onTrainEvent, type TrainFoldModel } from './trains.js';
