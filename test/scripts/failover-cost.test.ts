// What a kill cost, worked out from hand-written records (milestone 7, T6): each number in decision
// 0033 comes from here. scripts/cluster-numbers.ts kills real nodes.
import { describe, expect, it } from 'vitest';
import type { InterlockingEvent, PlantRecord } from '../../src/index.js';
import { readRailway } from '../../cluster/railway.ts';
import {
  brokenBy,
  costOf,
  spread,
  standsAt,
  summaryOf,
  type Kill,
  type KillCost,
  type Motion,
  type Recorded,
} from '../../scripts/failover-cost.ts';

const { layout } = readRailway('network-hour');
const KILLED = 100_000;
const kill = (held: string[], more: Partial<Kill> = {}): Kill => ({
  node: 'node-2',
  at: KILLED,
  until: KILLED + 60_000,
  held,
  startedAt: new Map(),
  ...more,
});
const run = (more: Partial<Recorded> = {}): Recorded => ({
  layout,
  record: [],
  events: new Map(),
  motions: [],
  timetabled: new Set(),
  ...more,
});
const lamp = (after: number, signal: string, shows: 'danger' | 'proceed'): PlantRecord => ({
  at: KILLED + after,
  type: 'lamp',
  signal,
  lamp: shows,
  cause: 'commanded',
});
const cab = (after: number, train: string, held: boolean): PlantRecord => ({
  at: KILLED + after,
  type: 'cabHeld',
  train,
  held,
});
const motion = (after: number, train: string, section: string, moving: boolean): Motion => ({
  at: KILLED + after,
  train,
  section,
  moving,
});
const event = (after: number, e: InterlockingEvent) => ({ at: KILLED + after, event: e });
/** The first section past a signal. */
const past = (signal: string): string =>
  layout.routeTable.find((r) => r.entrance === signal)?.steps[0]?.section ?? '';

describe('what a kill cost', () => {
  it('times each area from the kill to the first start it journals after it', () => {
    const events = new Map([
      [
        'single',
        [
          event(-5_000, { type: 'started' }),
          event(9_000, { type: 'started' }),
          event(30_000, { type: 'started' }),
        ],
      ],
      ['terminus', [event(-5_000, { type: 'started' }), event(61_000, { type: 'started' })]],
      ['junction', [event(2_000, { type: 'started' })]],
    ]);
    // The junction was on another node, and the terminus came back only after the next kill.
    const cost = costOf(run({ events }), kill(['area/single', 'area/terminus']));
    expect(cost.areas).toEqual({ single: 9_000, terminus: null });
  });

  it('times the dispatcher and each computer to its start on another node', () => {
    const startedAt = new Map([
      ['dispatcher/main', KILLED + 8_000],
      ['train/u1', KILLED + 8_500],
    ]);
    const cost = costOf(run(), kill(['dispatcher/main', 'train/u1', 'train/u2'], { startedAt }));
    expect(cost.dispatcherMs).toBe(8_000);
    // u2 left the railway before its computer was needed again.
    expect(cost.trains).toEqual({ u1: 8_500 });
    expect(costOf(run(), kill([]))).not.toHaveProperty('dispatcherMs');
  });

  it("follows each signal the node's areas held at proceed", () => {
    const record: PlantRecord[] = [
      ...['L_S1', 'L_S7', 'L_S3', 'L_S2'].map((s) => lamp(-9_000, s, 'proceed')),
      lamp(-9_000, 'T_S4', 'proceed'),
      lamp(-8_000, 'L_S5', 'proceed'),
      lamp(-7_000, 'L_S5', 'danger'),
      lamp(2_000, 'L_S1', 'danger'),
      lamp(2_100, 'L_S7', 'danger'),
      lamp(2_200, 'L_S3', 'danger'),
      {
        at: KILLED + 4_000,
        type: 'trainEntered',
        train: 'u1',
        section: past('L_S7'),
        direction: 'up',
      },
      lamp(10_000, 'L_S1', 'proceed'),
      // For the next train, long after.
      lamp(40_000, 'L_S7', 'proceed'),
    ];
    const cost = costOf(run({ record }), kill(['area/single']));
    // T_S4 is the terminus's, and L_S5 was at danger already.
    expect(new Map(cost.signals.map((s) => [s.signal, s]))).toEqual(
      new Map([
        ['L_S1', { signal: 'L_S1', how: 'cleared', clearedMs: 10_000, dangerMs: 8_000 }],
        ['L_S7', { signal: 'L_S7', how: 'passed' }],
        ['L_S3', { signal: 'L_S3', how: 'danger' }],
        ['L_S2', { signal: 'L_S2', how: 'kept' }],
      ]),
    );
  });

  it('counts a cab that braked on its own, and for how long', () => {
    const record = [
      cab(-50_000, 'u3', true),
      cab(-40_000, 'u3', false),
      cab(2_000, 'u1', true),
      cab(2_100, 'u2', true),
      cab(9_000, 'u1', false),
    ];
    expect(costOf(run({ record }), kill([])).cabs).toEqual([
      { train: 'u1', ms: 7_000 },
      { train: 'u2', ms: null },
    ]);
  });

  it('puts a stand down to the kill only where the timetable never has the train stand', () => {
    const motions = [
      motion(-20_000, 'u4', 'L_T4', false),
      motion(5_000, 'u1_2', 'L_T5', false),
      motion(6_000, 'u2', 'T_T15', false),
      motion(7_000, 'u4', 'L_T4', false),
      motion(12_000, 'u4', 'L_T4', true),
      motion(70_000, 'u5', 'L_T4', false),
    ];
    const timetabled = new Set([standsAt('u1', 'L_T5'), standsAt('u2', 'T_T15')]);
    const record = [cab(2_000, 'u2', true), cab(8_000, 'u2', false)];
    const cost = costOf(run({ motions, timetabled, record }), kill([]));
    expect(cost.stands).toEqual([{ train: 'u4', section: 'L_T4', afterMs: 7_000, ms: 5_000 }]);
    // Where it stands anyway, but on its brakes rather than its computer.
    expect(cost.early).toEqual([{ train: 'u2', section: 'T_T15', afterMs: 6_000, ms: null }]);
  });

  it('counts what must never happen, in any area, until the next kill', () => {
    const lapse: InterlockingEvent = { type: 'authorityLapsed', train: 'u1', version: 3 };
    const events = new Map([
      ['junction', [event(-1, lapse), event(20_000, lapse), event(60_000, lapse)]],
    ]);
    const incident: PlantRecord = {
      at: KILLED + 30_000,
      type: 'incident',
      kind: 'collision',
      trains: ['u1', 'u2'],
      sections: ['L_T5', 'L_T5'],
    };
    const cost = costOf(run({ events, record: [incident] }), kill([]));
    expect(cost.lapsed).toEqual(['u1']);
    expect(cost.incidents).toBe(1);
  });
});

describe('every kill together', () => {
  const none: KillCost = costOf(run(), kill([]));

  it('gives the median and the worst', () => {
    expect(spread([])).toBeNull();
    expect(spread([5])).toEqual({ count: 1, median: 5, worst: 5 });
    expect(spread([9, 1, 5])).toEqual({ count: 3, median: 5, worst: 9 });
    expect(spread([10, 2, 4, 8])).toEqual({ count: 4, median: 6, worst: 10 });
  });

  it("takes each kill's first signal to clear, and every signal's time at danger", () => {
    const cleared = (signal: string, clearedMs: number, dangerMs: number) =>
      ({ signal, how: 'cleared', clearedMs, dangerMs }) as const;
    const summary = summaryOf([
      { ...none, signals: [cleared('L_S1', 10_000, 8_000), cleared('L_S7', 11_000, 9_000)] },
      { ...none, signals: [{ signal: 'L_S3', how: 'passed' }] },
    ]);
    expect(summary.firstClearedMs).toEqual({ count: 1, median: 10_000, worst: 10_000 });
    expect(summary.signalDangerMs).toEqual({ count: 2, median: 8_500, worst: 9_000 });
    expect(summary.signals).toEqual({ cleared: 2, passed: 1, kept: 0, danger: 0 });
  });

  it('fails a kill whose area was late or never back, and any lapse or incident', () => {
    expect(brokenBy([none, { ...none, areas: { single: 15_000 } }])).toEqual([]);
    expect(
      brokenBy([
        none,
        { ...none, areas: { single: 15_001, terminus: null }, lapsed: ['u1'], incidents: 2 },
      ]),
    ).toEqual([
      'Kill 2, of node-2: single took 15001 ms to be back',
      'Kill 2, of node-2: terminus never came back',
      "Kill 2, of node-2: u1's authority lapsed",
      'Kill 2, of node-2: 2 incidents',
    ]);
  });
});
