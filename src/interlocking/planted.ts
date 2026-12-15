// The bugs a rehearsal may plant in an area, each a one-line change to a rule the interlocking keeps
// (milestone 4, T6). Only the scenario's `planted` option reaches them, through the definition's
// internals: the app's entry exports none of this, and the site never plants one.

/** The interlocking's planted bugs, in the spec's order. */
export const INTERLOCKING_BUGS = [
  'no-conflict-check',
  'points-unlocked',
  'clears-on-occupied',
  'releases-at-head',
  'trusts-old-occupancy',
] as const;

export type InterlockingBug = (typeof INTERLOCKING_BUGS)[number];

/** What a rehearsal sets on an area that the app can't. */
export interface InterlockingInternals {
  /** A bug to plant in the area's rules. Default none. */
  readonly planted?: InterlockingBug;
}
