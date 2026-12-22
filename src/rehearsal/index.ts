// Milestone 4's Rehearsal: the railway as a scenario, its world, and each member's setup in a run.
// Reached as `signal-box/rehearsal`, so the site's page and the main entry carry none of it.
export {
  CLUSTER_NAME,
  QUIET_MS,
  RUN_MS,
  railwayScenario,
  plantedOf,
  railwayScenarioOptions,
  type RailwayScenarioOptions,
} from './scenario.js';
export { isPlantedBug, PLANTED_BUGS, type PlantedBug } from '../sim/planted.js';
export { PLANTED, plantedRow, type PlantedRow } from './planted.js';
export { shortestOverlap } from '../layout/index.js';
export {
  LIE_FAULT_KINDS,
  LIE_WEIGHTS,
  lieFaults,
  RAILWAY_FAULT_KINDS,
  railwayFaultOf,
  railwayFaults,
} from './faults.js';
export {
  CLUSTER_RECOVERY_MS,
  lieInvariants,
  livenessInvariants,
  railwayInvariants,
  safetyInvariants,
  type InvariantOptions,
} from './invariants.js';
export {
  LIMITS,
  limitsOf,
  LIMITS_ON_THE_AREA,
  marked,
  withLimits,
  type Beyond,
  type BeyondOptions,
  type Limit,
} from './beyond.js';
export { areaBeliefs, plantedAreaModel, type AreaBeliefs, type Timeline } from './areas.js';
export {
  LONGEST_STILL_MS,
  longestStill,
  NO_ROUTES_LEFT_LOCKED,
  noRoutesLeftLocked,
  progressPoints,
  RECOVERY_MS,
  TIMETABLE_RECOVERS,
  timetableRecovers,
  type ProgressPoint,
  type TimetableRecoversOptions,
} from './liveness.js';
export {
  NO_CONFLICTING_ROUTES,
  noConflictingRoutes,
  streamEvents,
  type TimedEvent,
} from './journal.js';
export {
  plantRecords,
  railwayOf,
  spansOf,
  type OnSection,
  ticksOf,
  type Railway,
  type Tick,
  type TrainOnTrack,
} from './notes.js';
export {
  NO_COLLISION,
  NO_OVERRUN,
  NO_POINTS_UNDER_TRAIN,
  NO_RUN_THROUGH,
  NO_UNSAFE_AUTHORITY,
  noCollision,
  noOverrun,
  noPointsUnderTrain,
  noRunThrough,
  noUnsafeAuthority,
} from './safety.js';
export {
  type RailwayInvariant,
  type RailwayViolation,
  type ViolationObjects,
} from './violations.js';
export { incarnationView, railwaySetup, type IncarnationView } from './setup.js';
export {
  PLANT_NOTE,
  railwayWorld,
  SAMPLE_EVERY_MS,
  SAMPLE_NOTE,
  sampledTrains,
  type RailwayWorld,
  type RailwayWorldOptions,
  type Sample,
  type SampledTrain,
} from './world.js';
export { codeOf, readLine, type LineSummary } from './line.js';
export {
  addTallies,
  expectedReasons,
  lieTally,
  type LieCount,
  type LieTally,
  type OwnReason,
} from './tally.js';
export { trimHistory } from './trim.js';
export { DEFAULT_RAILWAY, railwayNamed, railwayVersion } from './railways.js';
export { faultsOf, isMix, MIXES, type Mix } from './mixes.js';
export {
  isTimings,
  noticeMsOf,
  TIGHT_TIMINGS,
  TIMINGS,
  timingsOf,
  timingsVersion,
  type Timings,
} from './timings.js';
export {
  isLie,
  LIE_KINDS,
  LIES_NOTICED,
  liesJudged,
  liesNoticed,
  liesOf,
  type JudgedLie,
  type LiesNoticedOptions,
  type LieOnRecord,
  type Stretch,
} from './lies.js';
