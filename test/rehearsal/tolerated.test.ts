// Milestone 4, T6: the planted bugs the hunt didn't find, each shown harmless by a run made by hand
// to give it its best chance, with every safety invariant checked. That the bug fires is shown on
// its own, in the folder it's planted in.
import { describe, expect, it } from 'vitest';
import { railwayScenario, safetyInvariants } from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');
const { layout } = rush;

describe('a planted bug the hunt tolerates', () => {
  it('deadline-from-answer: radio delays of 10 s on every train break no safety invariant', async () => {
    // Each answer late by up to 10 s, so each lease the train measures from it outlives the
    // area's by as much, past the margin. The area still holds the track locked for the train,
    // by its route and by occupancy, so no other train is given it (as drift.test.ts shows).
    const s = railwayScenario({
      layout,
      timetable: rush,
      invariants: safetyInvariants(layout),
      mix: 'railway',
      planted: 'deadline-from-answer',
    });
    const plan = Array.from({ length: 8 }, (_, train) => ({
      at: 10_000 + train * 30_000,
      world: 'radioDelay',
      ms: 120_000,
      data: { train, maxMs: 10_000 },
    }));
    const run = await s.run({ seed: 1, plan, untilMs: 420_000 });
    expect(run.violations).toEqual([]);
  }, 120_000);
});
