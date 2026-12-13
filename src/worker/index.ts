// The live run for the demo site's worker: pacing, commands, the script, the protocol and the view
// (milestone 3). Nothing else in src/ imports it.
export {
  createLiveRun,
  DEFAULT_BUDGET_MS,
  LAST_NODE,
  ROUTE_ASK_MS,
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
  recordReader,
  type AreaRecord,
  type Holders,
  type RecordParts,
  type RecordReader,
  type RecordReaderOptions,
} from './record.js';
export { buildView, type ViewContext } from './view.js';
