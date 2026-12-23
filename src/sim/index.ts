// The simulation: the plant and the control system wired onto one scheduler, on one system or as
// a cluster in one process, from the world and each member's setup.
export { placeTimetabledTrains, startingTrain } from './entering.js';
export {
  checkTrainParts,
  type AreaSimOptions,
  type DispatcherSimOptions,
  type TrainPartsOptions,
  type TrainSimOptions,
} from './options.js';
export { incarnationView, type IncarnationView } from './incarnation.js';
export { offsetScheduler } from './offset-scheduler.js';
export { scaledScheduler, type ScaledScheduler } from './scaled-scheduler.js';
export { createSim, type Sim, type SimOptions, type StartTrainOptions } from './sim.js';
export {
  manualLoop,
  type Loop,
  type LoopOptions,
  type SteppedScheduler,
  type UntilOptions,
} from './loop.js';
export { createWorld, type World, type WorldOptions } from './world.js';
export {
  CONTROL_TYPES,
  DEFAULT_WAKE_MS,
  DISPATCHER_ID,
  NETWORK_SHARD_COUNT,
  nodeSetup,
  PLANT_MEMBER,
  PLANT_TYPES,
  plantMemberSetup,
  type ControlTypes,
  type MemberTypes,
  type NodeSetup,
  type PlantMember,
  type PlantMemberSetup,
  type PlantTypes,
  type RailwayConfig,
} from './members.js';
export {
  createNetwork,
  DEFAULT_NODES,
  type ClusterTimings,
  type Network,
  type NetworkNode,
  type NetworkOptions,
} from './network.js';
