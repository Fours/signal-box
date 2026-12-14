// Milestone 4, T5: a failing seed of the railway shrinks, and its line replays it. An invariant
// that fails on every run once the first train reaches the loop, whatever the faults, shrinks the
// railway mix's two dozen faults to none, cut off just past the violation, and the line it gives
// reproduces the same violation on the scenario, as `npm run hunt -- --replay` runs it.
import { rehearse, replay, type Invariant } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import { plantRecords, railwayScenario, RUN_MS } from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');

/** Fails when u1 first reaches the passing loop's L_T5, at about 141 s with no faults. */
const reachesTheLoop: Invariant = {
  name: 'reachesTheLoop',
  check(history) {
    const r = plantRecords(history).find(
      (e) => e.type === 'trainEntered' && e.train === 'u1' && e.section === 'L_T5',
    );
    return r === undefined
      ? []
      : [{ invariant: 'reachesTheLoop', message: 'u1 reached the loop', time: r.at }];
  },
};

describe('a failing seed', () => {
  it('shrinks to the fewest faults that still fail it, and its line replays it', async () => {
    const s = railwayScenario({
      layout: rush.layout,
      timetable: rush,
      mix: 'railway',
      invariants: [reachesTheLoop],
      version: 'test',
    });
    const report = await rehearse(s, { seeds: { from: 1, count: 1 }, maxShrinkRuns: 12 });
    const [failure] = report.failures;
    expect(failure?.plan.length).toBeGreaterThan(10);
    expect(failure?.shrunk.plan).toEqual([]);
    expect(failure?.shrunk.untilMs).toBeLessThan(RUN_MS);
    const replayed = await replay(s, failure?.replay ?? '');
    expect(replayed.reproduced).toBe(true);
    expect(replayed.found?.message).toBe('u1 reached the loop');
  }, 120_000);
});
