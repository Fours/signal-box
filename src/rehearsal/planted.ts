// The planted bugs (milestone 4, T6): each a one-line change to a rule the control system keeps,
// planted only through the scenario's `planted` option, and the invariants expected to catch it.
// An invariant that never fails proves nothing, so each is shown to catch what it's there for, as
// Troupe's 0040 does: the hunt finds each bug from random seeds, by an invariant on its row, on a
// run that passes that invariant without it.
import type { PlantedBug } from '../sim/planted.js';
import { NO_CONFLICTING_ROUTES } from './journal.js';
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
    name: 'deadline-from-answer',
    in: 'train',
    does: 'The train measures its deadline from the answer, not its report',
    caughtBy: [NO_UNSAFE_AUTHORITY, NO_COLLISION],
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
