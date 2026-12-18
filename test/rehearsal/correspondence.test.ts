// Cross-checks on points on the whole railway (milestone 5, T5; decision 0010). Two faults on one
// set of points, on plans made by hand: a stuck motor with detection stuck where the points were
// sent is caught, and with detection bypassed is the `bypassedAndStuck` limit (decision 0022). And
// points that work as they should clear their routes as fast as before T5.
import { readFileSync } from 'node:fs';
import type { FaultPlan } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import {
  areaStreamId,
  DEFAULT_AREA_CYCLE_MS,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import { railwayScenario, streamEvents, type RailwayViolation } from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { madeSoFar, unsafeOnPurpose } from '../setup/every-plant.js';

const rush = timetable('network-rush');
const scenario = railwayScenario({ layout: rush.layout, timetable: rush, mix: 'lies' });

/**
 * L_P3's motor sticks, and then its detection lies, just before seed 1 of the rush throws it
 * reverse at 10.1 s for u1's route on the single line.
 */
const onLP3 = (lie: FaultPlan[number]): FaultPlan => [
  { at: 9_000, world: 'pointsStuck', ms: 60_000, data: { points: 'L_P3' } },
  lie,
];

describe('two faults on one set of points', () => {
  it('a stuck motor with detection stuck where the points were sent is caught', async () => {
    const run = await scenario.run({
      seed: 1,
      plan: onLP3({
        at: 9_500,
        world: 'detectionStuck',
        ms: 60_000,
        data: { points: 'L_P3', position: 'reverse' },
      }),
    });
    expect(run.violations).toEqual([]);
    const expected = run.expected as RailwayViolation[];
    // No safety invariant, nor liesNoticed, had anything to mark.
    expect(expected.map((v) => v.invariant)).toEqual(['timetableRecovers']);
    // The railway stood still once the faults ended, L_P3 still out of correspondence: no route
    // has thrown it normal since, which only a signaller swinging it could prove.
    expect(expected[0]?.expected).toContain(
      'points L_P3 (since 9.5 s) were still out of correspondence from before the faults ended',
    );
  }, 120_000);

  it('a stuck motor with detection bypassed is marked bypassedAndStuck', async () => {
    const run = await scenario.run({
      seed: 1,
      plan: onLP3({ at: 9_500, world: 'detectionBypassed', ms: 60_000, data: { points: 'L_P3' } }),
    });
    for (const plant of madeSoFar().plants) {
      unsafeOnPurpose(plant, 'bypassedAndStuck is beyond the interlocking, and marked expected');
    }
    expect(run.violations).toEqual([]);
    const marked = (run.expected as RailwayViolation[]).filter(
      (v) => v.limit === 'bypassedAndStuck',
    );
    expect(marked.map((v) => v.message)).toContain(
      "Train u1's cab shows authority to signal L_S1 across points L_P3, which lie against it",
    );
    for (const v of run.expected as RailwayViolation[]) {
      expect(v.limit ?? v.expected, v.message).toBeTruthy();
    }
  }, 120_000);
});

describe('points that work as they should', () => {
  it('clear their routes as fast as before T5, give or take a field cycle', async () => {
    // Each route's time from setting to clearing on seed 1 of the rush with no faults, measured
    // at 5893662, before the cross-checks on points.
    const before = JSON.parse(
      readFileSync(new URL('../interlocking/data/clearing-5893662.json', import.meta.url), 'utf8'),
    ) as Record<string, number>;
    const run = await scenario.run({ seed: 1, plan: [] });
    const now: Record<string, number> = {};
    for (const { id: area } of rush.layout.areas) {
      const set = new Map<string, number>();
      const stream = areaStreamId(rush.layout, area);
      for (const { time, event } of streamEvents<InterlockingEvent>(run.history, stream)) {
        const key = 'route' in event ? `${event.route}#${String(event.setting)}` : '';
        if (event.type === 'routeSet') set.set(key, time);
        if (event.type === 'signalCleared') now[`${area}:${key}`] = time - (set.get(key) ?? time);
      }
    }
    expect(Object.keys(now).sort()).toEqual(Object.keys(before).sort());
    for (const [key, ms] of Object.entries(before)) {
      expect(Math.abs((now[key] ?? Infinity) - ms), key).toBeLessThanOrEqual(DEFAULT_AREA_CYCLE_MS);
    }
  }, 120_000);
});
