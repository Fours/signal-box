// The dispatcher: runs a timetable by setting routes ahead of each train, holding a train whose
// route conflicts with another's, and claiming single-line stretches (decision 0014).
export {
  currentWorking,
  decide,
  headIndex,
  placeBeyond,
  reachOf,
  viewOf,
  type AuthorityEnd as DispatcherAuthorityEnd,
  type Decision,
  type RouteAsk,
  type View,
} from './decide.js';
export {
  DEFAULT_POLL_MS,
  DEFAULT_ROUTE_TIMEOUT_MS,
  DISPATCHER_LOG,
  dispatcher,
  dispatcherStreamId,
  type DispatcherOptions,
} from './dispatcher.js';
export { INITIAL_DISPATCHER_STATE, onDispatcherEvent } from './fold.js';
export type * from './protocol.js';
