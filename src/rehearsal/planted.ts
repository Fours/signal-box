// The planted bugs (milestone 4, T6, and milestone 5, T7): each a one-line change to a rule the
// control system keeps, planted only through the scenario's `planted` option, and the invariants
// expected to catch it. Milestone 5's switch off a cross-check each, and none of what their hunts
// find may be marked `expected` (decision 0022): a limit that excuses one is too wide.
// An invariant that never fails proves nothing, so each is shown to catch what it's there for, as
// Troupe's 0040 does: the hunt finds each bug from random seeds, by an invariant on its row, on a
// run that passes that invariant without it.
import type { PlantedBug } from '../sim/planted.js';
import { NO_CONFLICTING_ROUTES } from './journal.js';
import { LIES_NOTICED } from './lies.js';
import { NO_ROUTES_LEFT_LOCKED, TIMETABLE_RECOVERS } from './liveness.js';
import {
  NO_COLLISION,
  NO_POINTS_UNDER_TRAIN,
  NO_RUN_THROUGH,
  NO_UNSAFE_AUTHORITY,
} from './safety.js';

/** One planted bug: what it does, and the invariants expected to catch it. */
export interface PlantedRow {
  readonly name: PlantedBug;
  /** Where it's planted: the interlocking, the train's computer or the dispatcher. */
  readonly in: 'interlocking' | 'train' | 'dispatcher';
  readonly does: string;
  /** The invariants that should catch it, the gravest first. */
  readonly caughtBy: readonly string[];
}

/** Every planted bug, in the spec's order. */
export const PLANTED: readonly PlantedRow[] = [
  {
    name: 'no-conflict-check',
    in: 'interlocking',
    does: 'The interlocking sets a route without checking for conflicts',
    caughtBy: [NO_CONFLICTING_ROUTES, NO_COLLISION],
  },
  {
    name: 'points-unlocked',
    in: 'interlocking',
    does: 'Points move whatever route holds their section, or train stands on it',
    caughtBy: [NO_POINTS_UNDER_TRAIN, NO_RUN_THROUGH],
  },
  {
    name: 'clears-on-occupied',
    in: 'interlocking',
    does: 'A signal clears with a section of its route occupied',
    caughtBy: [NO_UNSAFE_AUTHORITY, NO_COLLISION],
  },
  {
    name: 'releases-at-head',
    in: 'interlocking',
    does: "A section is released when the train's head leaves it, not its tail",
    caughtBy: [NO_COLLISION, NO_UNSAFE_AUTHORITY],
  },
  {
    name: 'trusts-old-occupancy',
    in: 'interlocking',
    does: "A restarted area takes its journal's last occupancy as known, not unknown",
    caughtBy: [NO_COLLISION, NO_UNSAFE_AUTHORITY],
  },
  {
    name: 'no-sequence-check',
    in: 'interlocking',
    does: 'A section going clear is believed, explained or not',
    caughtBy: [LIES_NOTICED, NO_COLLISION],
  },
  {
    name: 'ignores-reports',
    in: 'interlocking',
    does: "A train's report never makes a section suspect",
    caughtBy: [LIES_NOTICED, NO_UNSAFE_AUTHORITY],
  },
  {
    name: 'trusts-either-detector',
    in: 'interlocking',
    does: 'On a section with an axle counter, either detector reading clear is enough',
    caughtBy: [LIES_NOTICED, NO_COLLISION],
  },
  {
    name: 'resets-without-agreement',
    in: 'interlocking',
    does: 'A disturbed axle counter is reset whatever the track circuit reads',
    caughtBy: [NO_COLLISION, NO_UNSAFE_AUTHORITY],
  },
  {
    name: 'forgets-suspicion',
    in: 'interlocking',
    does: 'A restarted area forgets what it suspected, as it forgets indications',
    caughtBy: [LIES_NOTICED, NO_COLLISION],
  },
  {
    name: 'no-correspondence',
    in: 'interlocking',
    does: 'Points detected anywhere count as detected there',
    caughtBy: [NO_RUN_THROUGH, LIES_NOTICED],
  },
  {
    name: 'clears-before-detection',
    in: 'interlocking',
    does: "A signal clears before its points are detected in the route's position",
    caughtBy: [NO_POINTS_UNDER_TRAIN, NO_RUN_THROUGH, NO_UNSAFE_AUTHORITY],
  },
  {
    name: 'deadline-from-answer',
    in: 'train',
    does: 'The train measures its deadline from the answer, not its report',
    caughtBy: [NO_UNSAFE_AUTHORITY, NO_COLLISION],
  },
  {
    name: 'emergency-refusable',
    in: 'train',
    does: "A train refuses an emergency stop it can't stop short of, as it refuses a shortening",
    caughtBy: [NO_COLLISION],
  },
  {
    name: 'no-single-line-claim',
    in: 'dispatcher',
    does: 'The dispatcher sets routes onto the single line without claiming it',
    caughtBy: [TIMETABLE_RECOVERS],
  },
  {
    name: 'keeps-leftover-routes',
    in: 'dispatcher',
    does: 'The dispatcher never cancels a route left set by a train run through while its area was down',
    caughtBy: [NO_ROUTES_LEFT_LOCKED],
  },
];

/**
 * The row of the planted bug called `name`.
 * @throws RangeError for a name no bug has.
 */
export function plantedRow(name: string): PlantedRow {
  const row = PLANTED.find((r) => r.name === name);
  if (row === undefined) throw new RangeError(`No planted bug is called ${name}`);
  return row;
}
