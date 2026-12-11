// The simulation: the plant and the control system wired onto one scheduler, on one system or as
// a cluster in one process.
export { placeTimetabledTrains, startingTrain } from './entering.js';
export {
  checkTrainParts,
  type AreaSimOptions,
  type DispatcherSimOptions,
  type TrainPartsOptions,
  type TrainSimOptions,
} from './options.js';
export { scaledScheduler, type ScaledScheduler } from './scaled-scheduler.js';
export { createSim, type Sim, type SimOptions, type StartTrainOptions } from './sim.js';
export {
  manualLoop,
  type Loop,
  type LoopOptions,
  type SteppedScheduler,
  type UntilOptions,
} from './loop.js';
export {
  createNetwork,
  DEFAULT_NODES,
  DEFAULT_WAKE_MS,
  DISPATCHER_ID,
  NETWORK_SHARD_COUNT,
  PLANT_MEMBER,
  type ClusterTimings,
  type Network,
  type NetworkNode,
  type NetworkOptions,
} from './network.js';
