// Little Railway, rehearsed (milestone 6, T8): its scenario names it in its version, its two trains
// lap with no faults and pass every invariant, and `timetableRecovers` judges them lap by lap, each
// on its own, since neither ever leaves the railway.
import type { Run } from '@kylewillett/troupe/rehearsal';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  areaBeliefs,
  codeOf,
  LONGEST_STILL_MS,
  longestStill,
  plantedOf,
  progressPoints,
  railwayNamed,
  railwayScenario,
  railwayVersion,
  readLine,
  RECOVERY_MS,
  timetableRecovers,
  timingsOf,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { builtIn } from '../plant/helpers.js';
import { entered, history, occupancy, placed } from './histories.js';

const layout = builtIn('little-railway');
const plan = timetable('little-railway', layout);
const rush = timetable('network-rush');

describe('the railway in a version', () => {
  it('is named unless it’s the network', () => {
    expect(railwayVersion('abc1234', 'network')).toBe('abc1234');
    expect(railwayVersion(undefined, 'network')).toBeUndefined();
    expect(railwayVersion('abc1234', 'little-railway')).toBe('abc1234+railway=little-railway');
    expect(railwayVersion(undefined, 'little-railway')).toBe('+railway=little-railway');
  });

  it('reads back, beside everything else a version names', () => {
    const { version } = railwayScenario({
      layout,
      timetable: plan,
      version: 'abc1234+changes',
      timings: 'tight',
      planted: 'points-unlocked',
    });
    expect(version).toBe(
      'abc1234+changes+railway=little-railway+timings=tight+planted=points-unlocked',
    );
    expect(railwayNamed(version)).toBe('little-railway');
    expect(timingsOf(version)).toBe('tight');
    expect(plantedOf(version)).toBe('points-unlocked');
    expect(codeOf(version)).toBe('abc1234');
    const network = railwayScenario({ layout: rush.layout, timetable: rush, version: 'abc1234' });
    expect(network.version).toBe('abc1234');
    expect(railwayNamed(network.version)).toBe('network');
    expect(railwayNamed(undefined)).toBe('network');
  });
});

describe('a rehearsed Little Railway with no faults', () => {
  let run: Run;
  beforeAll(async () => {
    run = await railwayScenario({ layout, timetable: plan, version: 'abc1234' }).run({ seed: 1 });
  }, 120_000);

  it('passes every invariant, and never stands still for as long as the rush does', () => {
    expect(run.violations).toEqual([]);
    expect(run.expected).toEqual([]);
    expect(longestStill(plan, run.history)).toBeGreaterThan(0);
    expect(longestStill(plan, run.history)).toBeLessThan(LONGEST_STILL_MS);
  });

  it('prints a line that says which railway it was on', () => {
    expect(railwayNamed(readLine(run.replay).scenarioVersion)).toBe('little-railway');
  });
});

describe('a route a failed track circuit leaves locked behind a train that laps', () => {
  it('is let go before the train comes round to it again', async () => {
    // Seed 3 of the first hunt on Little Railway, shrunk: the diamond's track circuit failed as b1
    // left it, so S3-S4 never released behind it. The area kept every route b1 had ever run
    // through in its authority, so nothing counted S3-S4 as left behind, and both trains stood at
    // the diamond's signals for good.
    const run = await railwayScenario({ layout, timetable: plan, mix: 'railway' }).run({
      seed: 3,
      plan: [
        { at: 417_951, kill: 'node-3', restartAfterMs: 1 },
        { at: 551_900, world: 'trackCircuitFailed', ms: 59_599, data: { section: 'BT2' } },
      ],
      untilMs: 1_032_000,
    });
    expect(run.violations).toEqual([]);
  }, 120_000);
});

describe('a train stopped short of an obstruction in its own section', () => {
  it('stands under its stop still, once its authority has lapsed and it is registered again', async () => {
    // Milestone 7's T1: b1 heard its stop and braked into BT4, short of the obstruction. Its radio
    // was cut until its authority lapsed. Registered again at S4, it was sent on, and struck it.
    const run = await railwayScenario({ layout, timetable: plan, mix: 'heavy' }).run({
      seed: 1,
      plan: [
        { at: 54_000, world: 'obstruction', ms: 200_000, data: { section: 'BT4', offset: 66 } },
        { at: 69_000, world: 'radioCut', ms: 75_000, data: { train: 1 } },
      ],
      untilMs: 240_000,
    });
    expect(run.violations).toEqual([]);
    expect(run.expected).toEqual([]);
    // The judge counts it under its stop from then on, through the lapse (seed 791 of heavy).
    const stops = areaBeliefs(layout, run.history).get('loops')?.stops.get('b1');
    expect(stops?.changes.map((c) => c.value)).toEqual(['BT4']);
  }, 120_000);
});

describe('timetableRecovers on trains that lap', () => {
  const recovers = timetableRecovers(layout, plan);
  const LAP = 120_000;
  /** Each lap from the first, with a train's head onto its lap's last section. */
  const laps = (train: string, section: string, from: number, to: number) => {
    const out = [];
    for (let at = from; at <= to; at += LAP) out.push(entered(at, train, section, 'up'));
    return out;
  };
  const start = [placed(1_000, 'a1', ['AT3'], 'up'), placed(1_000, 'b1', ['BT6'], 'up')];
  const END = 1_200_000;
  const until = occupancy(END, 'AT1', false);
  const check = (records: Parameters<typeof history>[0]['records'] = []) =>
    recovers.check(history({ records: [...start, ...records, until].sort((x, y) => x.at - y.at) }));

  it("counts a lap's calls and its end, once where it calls at its end, then starts again", () => {
    expect(progressPoints(plan).get('a1')).toEqual([
      {
        headcode: '1A01',
        signal: 'S2',
        step: { section: 'AT3', direction: 'up' },
        leaves: false,
        laps: true,
      },
    ]);
    expect(progressPoints(plan).get('b1')).toEqual([
      {
        headcode: '2B01',
        signal: null,
        step: { section: 'BT6', direction: 'up' },
        leaves: false,
        laps: true,
      },
    ]);
  });

  it('passes two trains that go on lapping', () => {
    expect(check([...laps('a1', 'AT3', LAP, END), ...laps('b1', 'BT6', LAP, END)])).toEqual([]);
  });

  it('finds one that never comes round again, though the other does', () => {
    // As it was before the dispatcher gave trains turns: b1 took the diamond on every lap.
    const found = check(laps('b1', 'BT6', LAP, END));
    expect(found).toEqual([
      {
        invariant: 'timetableRecovers',
        message: `a1 reached no call and came round no lap from 1.0 s to ${((1_000 + RECOVERY_MS) / 1000).toFixed(1)} s, ${(RECOVERY_MS / 1000).toFixed(1)} s after it last did, while the railway moved`,
        time: 1_000 + RECOVERY_MS,
        about: { trains: ['a1'], sections: ['AT3', 'BT6'] },
      },
    ]);
  });

  it('finds the railway standing still, once, when neither does', () => {
    const found = check();
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toMatch(/^The railway stood still/);
    expect(found[0]?.about.trains).toEqual(['a1', 'b1']);
  });
});
