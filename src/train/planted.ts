// The bugs a rehearsal may plant in a train's computer (milestone 4, T6, and milestone 5, T7). Only the scenario's
// `planted` option reaches it, through the definition's internals: the app's entry exports none of
// this, and the site never plants one.

/** The train's computer's planted bugs. */
export const TRAIN_BUGS = ['deadline-from-answer', 'emergency-refusable'] as const;

export type TrainBug = (typeof TRAIN_BUGS)[number];

/** What a rehearsal sets on a train's computer that the app can't. */
export interface TrainComputerInternals {
  /** A bug to plant in the computer. Default none. */
  readonly planted?: TrainBug;
}
