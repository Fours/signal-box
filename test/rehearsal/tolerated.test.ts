// Milestone 4, T6, and milestone 5, T7: the planted bugs the hunt didn't find, each shown harmless
// by a run made by hand to give it its best chance, with every safety invariant checked, and from
// milestone 5 `liesNoticed`. That the bug fires is shown on its own, in the folder it's planted in.
import { describe, expect, it } from 'vitest';
import {
  lieInvariants,
  plantRecords,
  railwayScenario,
  safetyInvariants,
} from '../../src/rehearsal/index.js';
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

  it('resets-without-agreement: counters reset over trains leave every section occupied by its track circuit', async () => {
    // Every counted section's counter disturbed in turn, for 40 s each, through the rush, so a
    // reset falls due with a train on the section, which the bug doesn't wait out. The track
    // circuit beside it still reads the train, so the section reads occupied, and once the train
    // counts out past zero the counter is disturbed again. Only a track circuit lying at once
    // could hide it: resetOverTrain, two failures (decision 0022).
    const counted = layout.sections.filter((s) => s.axleCounter === true).map((s) => s.id);
    const plan = [0, 1, 2].flatMap((round) =>
      counted.map((section, i) => ({
        at: 30_000 + (round * counted.length + i) * 15_000,
        world: 'axleCounterDisturbed',
        ms: 40_000,
        data: { section },
      })),
    );
    const s = railwayScenario({
      layout,
      timetable: rush,
      invariants: [
        ...safetyInvariants(layout, { planted: 'resets-without-agreement' }),
        ...lieInvariants(layout, { planted: 'resets-without-agreement' }),
      ],
      mix: 'heavy',
      planted: 'resets-without-agreement',
    });
    const run = await s.run({ seed: 1, plan, untilMs: 30_000 + plan.length * 15_000 + 60_000 });
    expect(run.violations).toEqual([]);
    // The bug had its chance: counters reset with a train on their section.
    const on = new Map<string, boolean>();
    let over = 0;
    for (const r of plantRecords(run.history)) {
      if (r.type === 'occupancy') on.set(r.section, r.occupied);
      if (r.type === 'axleCount' && r.cause === 'reset' && on.get(r.section) === true) over++;
    }
    expect(over).toBeGreaterThan(0);
  }, 240_000);
});
