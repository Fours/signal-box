// Workings that lap (milestone 6, T8): Little Railway's two trains run round their own loops for
// six hours of railway time, one calling at the station on every lap, and meet at the diamond,
// with no incident in the plant's record. A dispatcher restarted mid-lap takes up where it was.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  INITIAL_DISPATCHER_STATE,
  onDispatcherEvent,
  type DispatcherEvent,
} from '../../src/dispatcher/index.js';
import { plants } from '../interlocking/helpers.js';
import type { AreaStatus } from '../../src/interlocking/index.js';
import { decide, viewOf } from '../../src/dispatcher/decide.js';
import { builtIn } from '../plant/helpers.js';
import { dispatchSetup, timetable, watchPlant } from './helpers.js';

let kit: TestKit;

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
  plants.length = 0;
});

afterEach(async () => {
  expect(kit.logs.filter((l) => l.level === 'error')).toEqual([]);
  for (const plant of plants) {
    expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
  }
  await kit.shutdown();
});

const HOUR = 3_600_000;
const layout = builtIn('little-railway');
const plan = timetable('little-railway', layout);

/** The railway running, with every time each train's head came onto each section. */
function setup() {
  const t = dispatchSetup(kit, plan);
  const watch = watchPlant(plan, t.plant);
  const entered: { train: string; section: string; at: number }[] = [];
  const last = new Map<string, string>();
  t.plant.field.onTick((at) => {
    for (const train of Object.values(t.plant.snapshot().trains)) {
      const section = train.steps.at(-1)?.section ?? '';
      if (last.get(train.id) !== section) entered.push({ train: train.id, section, at });
      last.set(train.id, section);
    }
  });
  const times = (train: string, section: string) =>
    entered.filter((e) => e.train === train && e.section === section).map((e) => e.at);
  return { ...t, watch, times };
}

describe('workings that lap', () => {
  it('run round for six hours, calling at the station every lap, with no incident', async () => {
    const t = setup();
    await t.to(6 * HOUR);
    t.watch.done();

    // Each lap is well under five minutes, so six hours is more than 72 of them, with none missed.
    for (const [train, section] of [
      ['a1', 'AT4'],
      ['b1', 'BT5'],
    ] as const) {
      const laps = t.times(train, section);
      expect(laps.length, train).toBeGreaterThan(72);
      const gaps = laps.slice(1).map((at, i) => at - (laps[i] ?? 0));
      expect(Math.max(...gaps), train).toBeLessThan(5 * 60_000);
    }

    // Between one time out of the station and the next, a1 stood at it for its dwell.
    const out = t.times('a1', 'AT4');
    const calls = t.watch.stands.filter(
      (s) => s.train === 'a1' && s.section === 'AT3' && s.to - s.from >= 29_900,
    );
    for (const [i, at] of out.entries()) {
      const before = out[i - 1] ?? 0;
      expect(
        calls.filter((c) => c.from >= before && c.to <= at),
        `lap ${String(i)}`,
      ).toHaveLength(1);
    }

    // They take turns at the diamond: neither crosses it more than twice between the other's.
    const crossed = [
      ...t.times('a1', 'AT2').map((at) => ({ at, train: 'a1' })),
      ...t.times('b1', 'BT2').map((at) => ({ at, train: 'b1' })),
    ].sort((x, y) => x.at - y.at);
    const inARow = crossed.filter(
      ({ train }, i) => train === crossed[i - 1]?.train && train === crossed[i - 2]?.train,
    );
    expect(inARow).toEqual([]);
    // Someone has stood at its signal before the diamond while the other crossed.
    const waits = t.watch.stands.filter((s) => s.section === 'AT6' || s.section === 'BT6');
    expect(waits.length).toBeGreaterThan(20);

    // Neither working ever ends, and the dispatcher's state stays as small as it began.
    const journal = await t.journal();
    expect(journal.filter((e) => e.type === 'leaving' || e.type === 'workingEnded')).toEqual([]);
    expect(journal.filter((e) => e.type === 'claimed')).toEqual([]);
    expect(Object.keys((await t.status()).workings).sort()).toEqual(['1A01', '2B01']);
  }, 180_000);

  it('are taken up mid-lap by a dispatcher that restarted, with no call missed or made twice', async () => {
    const t = setup();
    for (const minute of [7, 13, 19, 26]) {
      await t.to(minute * 60_000);
      t.sim.restartDispatcher();
    }
    await t.to(HOUR);
    const journal = await t.journal();
    const of = (type: DispatcherEvent['type']) => journal.filter((e) => e.type === type).length;
    const out = t.times('a1', 'AT4').length;
    expect(out).toBeGreaterThan(10);
    expect(of('departed')).toBe(out);
    expect(Math.abs(of('called') - out)).toBeLessThanOrEqual(1);
  }, 120_000);

  it('renew only the calls a train has left', () => {
    const events: DispatcherEvent[] = [
      { type: 'workingStarted', working: '1A01' },
      { type: 'called', working: '1A01', signal: 'S1', at: 0 },
      { type: 'departed', working: '1A01', signal: 'S1' },
      { type: 'called', working: '1A01', signal: 'S2', at: 5 },
      { type: 'callsRenewed', working: '1A01' },
      { type: 'callsRenewed', working: '1A01' },
    ];
    const state = events.reduce(onDispatcherEvent, INITIAL_DISPATCHER_STATE);
    expect(Object.keys(state.workings['1A01']?.calls ?? {})).toEqual(['S2']);
  });
});

describe('a turn at the diamond', () => {
  const [a, b] = ['S1-S2', 'S3-S4'];
  const status = {
    area: 'loops',
    sections: {},
    routes: { [a]: { phase: 'unset' }, [b]: { phase: 'unset' } },
    trains: {
      a1: { end: { signal: 'S1' }, routes: [], replaced: null },
      b1: { end: { signal: 'S3' }, routes: [], replaced: null },
    },
    reports: {},
  } as unknown as AreaStatus;
  const started = (['1A01', '2B01'] as const).reduce(
    (state, working) => onDispatcherEvent(state, { type: 'workingStarted', working }),
    INITIAL_DISPATCHER_STATE,
  );
  const asks = (waiting: string[]) =>
    decide(plan, started, viewOf(plan, [status]), HOUR, new Set(), null, waiting).asks.map(
      (x) => x.route,
    );

  it('goes to whichever train was refused first', () => {
    expect(asks([])).toEqual([b, a]);
    expect(asks([a])).toEqual([a]);
    expect(asks([b])).toEqual([b]);
    expect(asks([a, b])).toEqual([a]);
    expect(asks([b, a])).toEqual([b]);
  });

  it('is given up for no route that conflicts with none waiting', () => {
    expect(asks(['S2-S1', 'S4-S3'])).toEqual([b, a]);
  });
});
