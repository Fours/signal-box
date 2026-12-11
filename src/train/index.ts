// The on-board computer, one per train, part of the control system (decisions 0001 and 0012).
export {
  DEFAULT_MARGIN_MS,
  DEFAULT_RENEW_MS,
  DEFAULT_TRAIN_CYCLE_MS,
  DEFAULT_TRAIN_HOLD_MS,
  trainComputer,
  trainTimings,
  type TrainComputerOptions,
  type TrainComputerState,
  type TrainMsg,
  type TrainStatus,
  type TrainTimings,
} from './computer.js';
export {
  berthStep,
  displayOf,
  roomOf,
  runOf,
  speedForRoom,
  speedForTime,
  stoppingDistance,
  targetSpeed,
  trackModel,
  type Curve,
  type Held,
  type Run,
  type TrackModel,
} from './curve.js';
