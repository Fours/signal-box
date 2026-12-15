// Milestone 4, T4: each of the railway's own faults fails to the safe side on its own. On the rush
// timetable, with only that kind drawn, at ten times the rate it's drawn at beside every other
// kind, no safety invariant fails. An overrun by a train braking late within the shortest overlap
// is expected, not a failure: it's the train's own fault, which no interlocking prevents.
//
// Its rate: Rehearsal draws about 6 faults a minute by default, picked evenly among its kinds,
// 15 in contract mode with spare nodes left out, and the railway's 7. So each of the railway's is
// drawn about 6 / 22 a minute, and ten times that is 60 / 22.
//
// One seed breaks an invariant, and is pinned here as found, so it stays seen and this fails once
// it's fixed: the milestone's open question 9 tells it, and T8 records its run before the fix.
import type { Run } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import {
  RAILWAY_FAULT_KINDS,
  railwayFaults,
  railwayScenario,
  safetyInvariants,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');
const { layout } = rush;
const own = railwayFaults(layout);
const TEN_TIMES_ITS_RATE = 60 / 22;
const SEEDS = [1, 2];

/**
 * What the hunt is to fix, by kind and seed. Open question 9 was pinned here, as `noOverrun` at
 * 655.6 s on seed 1 of `trackCircuitFailed`: a track circuit failed to occupied on J_T16, the only
 * section of route J_S8-J_J7 to the edge of the layout, after the route was set for u2. Repaired,
 * it read clear, the junction took that for the train leaving, released the route ahead of u2 at
 * 20 m/s, and took its authority away, and u2's computer blanked its cab. T8 fixed both: the cab
 * brakes under the display it shows (`blank-cab`), and the route holds its last section until u2
 * has passed into it (`repaired-track-circuit`).
 */
const FOUND: Partial<Record<string, Record<number, readonly string[]>>> = {};

/** What a run broke, in short, for a readable failure. */
const broke = (run: Run) =>
  run.violations.map((v) => `${v.invariant} at ${String(v.time)}: ${v.message}`);

describe.each(RAILWAY_FAULT_KINDS)('%s, drawn alone at ten times its rate', (kind) => {
  const s = railwayScenario({
    layout,
    timetable: rush,
    faults: { own: { [kind]: own[kind] ?? {} }, perMinute: TEN_TIMES_ITS_RATE },
    invariants: safetyInvariants(layout),
  });

  it.each(SEEDS)(
    'breaks no safety invariant but what is found, seed %i',
    async (seed) => {
      const run = await s.run({ seed });
      // Ten times its rate is a dozen or more of it a run, where beside the rest it's two or so.
      expect(run.plan.length).toBeGreaterThanOrEqual(12);
      expect(broke(run)).toEqual(FOUND[kind]?.[seed] ?? []);
    },
    60_000,
  );
});
