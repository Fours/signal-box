// The bugs a rehearsal may plant in the dispatcher (milestone 4, T6). Only the scenario's
// `planted` option reaches them, through the definition's internals: the app's entry exports none
// of this, and the site never plants one.

/** The dispatcher's planted bugs, in the spec's order. */
export const DISPATCHER_BUGS = ['no-single-line-claim', 'keeps-leftover-routes'] as const;

export type DispatcherBug = (typeof DISPATCHER_BUGS)[number];

/** What a rehearsal sets on the dispatcher that the app can't. */
export interface DispatcherInternals {
  /** A bug to plant in what it decides. Default none. */
  readonly planted?: DispatcherBug;
}
