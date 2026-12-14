// Milestone 4's Rehearsal: the railway as a scenario, its world, and each member's setup in a run.
// Reached as `signal-box/rehearsal`, so the site's page and the main entry carry none of it.
export {
  CLUSTER_NAME,
  QUIET_MS,
  RUN_MS,
  railwayScenario,
  railwayScenarioOptions,
  type RailwayScenarioOptions,
} from './scenario.js';
export { RAILWAY_FAULT_KINDS, railwayFaultOf, railwayFaults, shortestOverlap } from './faults.js';
export { railwayInvariants, safetyInvariants } from './invariants.js';
export {
  NO_CONFLICTING_ROUTES,
  noConflictingRoutes,
  streamEvents,
  type TimedEvent,
} from './journal.js';
export {
  plantRecords,
  railwayOf,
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
export { PLANT_NOTE, railwayWorld, type RailwayWorld, type RailwayWorldOptions } from './world.js';
