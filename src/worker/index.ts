// The live run for the demo site's worker: pacing, commands, the script, the protocol and the view
// (milestone 3), and the history the timeline draws from. Nothing else in src/ imports it.
export {
  createLiveRun,
  DEFAULT_BUDGET_MS,
  FRESH_AFTER_MS,
  freshSeed,
  LAST_NODE,
  streamSeed,
  type CurrentRun,
  type LiveRun,
  type LiveRunOptions,
  type StartOptions,
} from './live-run.js';
export type * from './protocol.js';
export {
  DAY_STARTS_AT,
  DEFAULT_SPEED,
  MAX_GAP_MS,
  MAX_SPEED,
  SPEEDS,
  speedProblem,
} from './speeds.js';
export {
  CHECKPOINT_MS,
  createHistory,
  HISTORY_MS,
  SAMPLE_MS,
  type History,
  type HistoryOptions,
  type PastContext,
} from './history.js';
export { closeUpOf } from './close-up.js';
export { faultTarget, railwayFaultOf } from './faults.js';
export { areaLine, recordLine } from './lines.js';
export {
  createWatchedRun,
  type WatchedNode,
  type WatchedRun,
  type WatchedRunOptions,
} from './watched-run.js';
export { ROUTE_ASK_MS } from './works.js';
export {
  initialDiscrete,
  isShown,
  plantPicture,
  recordReader,
  replayPlant,
  trainsPicture,
  type Folded,
  type Folds,
  type CounterPicture,
  type FaultPicture,
  type PlantDiscrete,
  type ShownFault,
  type ShownFaultKind,
  type PlantPicture,
  type TrainPicture,
  type AreaRecord,
  type Holders,
  type RecordParts,
  type RecordReader,
  type RecordReaderOptions,
} from './record.js';
export { buildView, type ViewContext } from './view.js';
export {
  backstageBridge,
  type BackstageBridge,
  type BackstageBridgeOptions,
  type Inspectable,
} from './backstage.js';
