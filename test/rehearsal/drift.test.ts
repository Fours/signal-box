// Milestone 4, T5 (the spec's open question 8): drift past the authority's margin. Rehearsal's
// drawn drifts reach 2%, inside the margin of about 8% a train's computer keeps on its lease
// (decision 0011), so no drawn run reaches its edge. A hand-made drift of 10%, either way, on each
// node in turn, for five minutes of the rush, puts every clock well past it, and still no safety
// invariant fails: the margin isn't what keeps trains apart. An authority that outlives its lease
// covers only track the area still holds locked for it, by its route and by occupancy, so nothing
// is given to another train until the train has gone. Nothing past the margin need be expected.
import { describe, expect, it } from 'vitest';
import { DEFAULT_TTL_MS } from '../../src/interlocking/index.js';
import { railwayScenario, safetyInvariants } from '../../src/rehearsal/index.js';
import { DEFAULT_NODES } from '../../src/sim/index.js';
import { DEFAULT_MARGIN_MS } from '../../src/train/index.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');
const { layout } = rush;
const PPM = 100_000;
const s = railwayScenario({ layout, timetable: rush, invariants: safetyInvariants(layout) });

describe('a drift past the margin', () => {
  it('is well past what the margin covers', () => {
    expect(PPM / 1_000_000).toBeGreaterThan(DEFAULT_MARGIN_MS / DEFAULT_TTL_MS);
  });

  it.each(DEFAULT_NODES.flatMap((node) => [[node, -PPM] as const, [node, PPM] as const]))(
    'on %s at %i ppm breaks no safety invariant',
    async (node, ppm) => {
      const run = await s.run({
        seed: 1,
        plan: [{ at: 10_000, drift: node, ppm, ms: 300_000 }],
        untilMs: 420_000,
      });
      expect(run.violations).toEqual([]);
    },
    60_000,
  );
});
