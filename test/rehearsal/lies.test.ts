// Milestone 5, T2: the lies on the plant's record, each with the stretches it hid something, read
// back from the plant's `fault` and `hiding` entries. T3: `liesNoticed`, which judges each stretch
// against what the lie's area believed. T4: what it suspected, too. T8: not while its area was away.
import type { HistoryEntry } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import type { Indication } from '../../src/field/index.js';
import { areaStreamId } from '../../src/interlocking/index.js';
import type { PlantRecord, RailwayFault } from '../../src/plant/index.js';
import {
  areaBeliefs,
  isLie,
  LIE_FAULT_KINDS,
  LIE_KINDS,
  liesJudged,
  liesNoticed,
  liesOf,
  noticeMsOf,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { setup, train } from '../plant/helpers.js';
import { history, left, placed, withEntries, type Append } from './histories.js';

describe('liesOf', () => {
  it('lists the lies, and no other fault, in the order they began', () => {
    expect(LIE_FAULT_KINDS).toEqual(expect.arrayContaining([...LIE_KINDS]));
    expect(isLie({ kind: 'trackCircuitFailed', section: 'T1' })).toBe(false);
    expect(isLie({ kind: 'obstruction', section: 'T1', offset: 1 })).toBe(false);
    expect(isLie({ kind: 'axleCounterDisturbed', section: 'T1' })).toBe(false);
    const t = setup();
    t.plant.beginFault({ kind: 'trackCircuitFailed', section: 'T7' });
    const a = t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T1' });
    const b = t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'normal' });
    t.to(500);
    t.plant.endFault(a);
    t.to(1_000);
    expect(liesOf(t.plant.record)).toEqual([
      {
        id: a,
        fault: { kind: 'trackCircuitClear', section: 'T1' },
        began: 100,
        ended: 600,
        hid: [],
      },
      {
        id: b,
        fault: { kind: 'detectionStuck', points: 'P1', position: 'normal' },
        began: 100,
        ended: null,
        hid: [],
      },
    ]);
  });

  it('gives each stretch a lie hid something, open at the end of the record if it still did', () => {
    const t = setup();
    const id = t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T1' });
    const stuck = t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'reverse' });
    t.to(1_000);
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    t.to(2_000);
    t.plant.endFault(id);
    t.to(3_000);
    const [clear, detection] = liesOf(t.plant.record);
    expect(clear).toMatchObject({ id, ended: 2_100, hid: [{ from: 1_100, to: 2_100 }] });
    expect(detection).toMatchObject({ id: stuck, ended: null, hid: [{ from: 100, to: null }] });
  });

  it('skips hiding entries for faults it never saw begin', () => {
    const records: PlantRecord[] = [{ at: 1, type: 'hiding', fault: 9, hiding: true }];
    expect(liesOf(records)).toEqual([]);
  });
});

describe('liesNoticed', () => {
  const { layout } = timetable('network-rush');
  const invariant = liesNoticed(layout, { noticeMs: noticeMsOf('site') });
  const junction = areaStreamId(layout, 'junction');
  const begin = (at: number, id: number, fault: RailwayFault): PlantRecord => ({
    at,
    type: 'fault',
    id,
    phase: 'begin',
    fault,
  });
  const hiding = (at: number, fault: number, hides = true): PlantRecord => ({
    at,
    type: 'hiding',
    fault,
    hiding: hides,
  });
  const indicated = (time: number, ...values: Indication[]): Append => ({
    time,
    stream: junction,
    events: [{ type: 'indicated', values }],
  });
  const counter = (time: number, occupied: boolean): Append =>
    indicated(time, { kind: 'axleCounter', id: 'J_T2', occupied, disturbed: false });
  // u1 stands on J_T2, which has an axle counter, and its track circuit lies from 2 s to 20 s.
  const lie = (to = 20_000): PlantRecord[] => [
    placed(1_000, 'u1', ['J_T2'], 'up'),
    begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T2' }),
    hiding(2_000, 1),
    hiding(to, 1, false),
  ];
  // Both its detectors read as the area starts: one left unknown is occupied to the area, and the
  // lie hides nothing from it (T8).
  const up = indicated(
    500,
    { kind: 'section', id: 'J_T2', occupied: false },
    { kind: 'axleCounter', id: 'J_T2', occupied: false, disturbed: false },
  );
  // The area starting at `time`, and its field reporting at once: until it does, the section is
  // unknown to the area, and the clock waits (T8).
  const startedAt = (time: number): Append => ({
    time,
    stream: junction,
    events: [{ type: 'started' }, ...up.events],
  });
  const check = (records: PlantRecord[], appends: Append[]) =>
    invariant.check(history({ records, appends }));

  it('finds a lie its area never noticed, noticeMs after it began to hide', () => {
    expect(check(lie(), [up])).toEqual([
      {
        invariant: 'liesNoticed',
        message:
          "Area junction didn't notice, 3.0 s on, that J_T2's track circuit read clear over u1",
        time: 5_000,
        entity: 'area/junction',
        about: { areas: ['junction'], sections: ['J_T2'], trains: ['u1'] },
      },
    ]);
  });

  it('passes one noticed within noticeMs, by the other detector, and finds one noticed later', () => {
    expect(check(lie(), [up, counter(4_900, true)])).toEqual([]);
    expect(check(lie(), [up, counter(1_500, true)])).toEqual([]);
    expect(check(lie(), [up, counter(5_100, true)]).map((v) => v.time)).toEqual([5_000]);
  });

  it('passes one noticed within noticeMs by the area suspecting the section, and finds one later (T4)', () => {
    const suspect = (time: number): Append => ({
      time,
      stream: junction,
      events: [{ type: 'sectionSuspect', section: 'J_T2', why: 'report', train: 'u1' }],
    });
    expect(check(lie(), [up, suspect(3_000)])).toEqual([]);
    expect(check(lie(), [up, suspect(5_100)]).map((v) => v.time)).toEqual([5_000]);
    // Cleared again before the lie began, it's no evidence against it.
    const cleared: Append = {
      time: 1_500,
      stream: junction,
      events: [{ type: 'suspicionCleared', section: 'J_T2', why: 'report' }],
    };
    expect(check(lie(), [up, suspect(1_200), cleared]).map((v) => v.time)).toEqual([5_000]);
  });

  it('passes an axle counter lying clear, which the track circuit beside it overrules', () => {
    const counterLies: PlantRecord[] = [
      placed(1_000, 'u1', ['J_T2'], 'up'),
      begin(2_000, 1, { kind: 'axleCounterClear', section: 'J_T2' }),
      hiding(2_000, 1),
      hiding(20_000, 1, false),
    ];
    const occupied = indicated(1_100, { kind: 'section', id: 'J_T2', occupied: true });
    expect(check(counterLies, [up, occupied])).toEqual([]);
    expect(check(counterLies, [up]).map((v) => v.message)).toEqual([
      "Area junction didn't notice, 3.0 s on, that J_T2's axle counter read clear over u1",
    ]);
  });

  it('skips a lie that hid nothing, one that stopped hiding in time, and an area that never ran', () => {
    const nothing = [begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T1' })];
    expect(check(nothing, [up])).toEqual([]);
    expect(check(lie(4_000), [up])).toEqual([]);
    expect(check(lie(), [])).toEqual([]);
  });

  it('starts the clock again when the area starts again', () => {
    const restarted = startedAt(4_000);
    expect(check(lie(6_500), [up, restarted])).toEqual([]);
    expect(check(lie(7_500), [up, restarted]).map((v) => v.time)).toEqual([7_000]);
    // Its field not heard again, it can't notice: the section is unknown, which is occupied to it,
    // and the lie hides nothing from it until the field reports (T8's last round: seed 1314 of
    // chaos `heavy`).
    const blind: Append = { time: 4_000, stream: junction, events: [{ type: 'started' }] };
    expect(check(lie(), [up, blind])).toEqual([]);
    expect(check(lie(), [up, blind, { ...up, time: 9_000 }]).map((v) => v.time)).toEqual([12_000]);
  });

  it("judges a lie begun before its area's first start from that start (T5)", () => {
    // The hunt's seeds 14 and 59 of lies: the lie began before the area had ever run.
    const first = startedAt(4_000);
    expect(check(lie(6_500), [first])).toEqual([]);
    expect(check(lie(7_500), [first]).map((v) => v.time)).toEqual([7_000]);
    // Started before the lie, it's judged from the lie, as ever.
    const before: Append = { time: 400, stream: junction, events: [{ type: 'started' }] };
    expect(check(lie(), [before, up]).map((v) => v.time)).toEqual([5_000]);
  });

  it('judges a lie on its own time, whatever the area did before it or after', () => {
    // Away or reading its section occupied, but only after its time was up, and a start before.
    const cut = (time: number, ms: number): HistoryEntry => ({
      kind: 'fault',
      time,
      index: 0,
      phase: 'begin',
      fault: { at: time, pause: 'node-1', ms },
    });
    const times = (to: number, appends: Append[], entries: HistoryEntry[] = []) =>
      invariant
        .check(withEntries(history({ records: lie(to), appends }), entries))
        .map((v) => v.time);
    expect(times(20_000, [startedAt(500)], [cut(8_000, 1_000)])).toEqual([5_000]);
    expect(times(20_000, [startedAt(500), startedAt(1_000)])).toEqual([5_000]);
    // Back from a cut at 4 s and started again at 5 s, it has until 8 s.
    expect(times(20_000, [startedAt(500), startedAt(5_000)], [cut(3_000, 1_000)])).toEqual([8_000]);
    // Its time is up the moment the lie stops hiding, or it starts again: the first still counts.
    expect(times(5_000, [startedAt(500)])).toEqual([5_000]);
    expect(times(20_000, [startedAt(500), startedAt(5_000)])).toEqual([8_000]);
    // Hearing its field for the first time at 4 s, the section was unknown to it until then.
    expect(times(20_000, [{ ...up, time: 4_000 }])).toEqual([7_000]);
    // The section reading occupied for a while on the detector that lies is no time away.
    const reads = (time: number, occupied: boolean) =>
      indicated(time, { kind: 'section', id: 'J_T2', occupied });
    expect(times(20_000, [startedAt(500), reads(3_000, true), reads(3_500, false)])).toEqual([
      5_000,
    ]);
  });

  it('puts what noticed a lie in time order, by the suspicion and the other detector alike', () => {
    const suspect: Append = {
      time: 6_000,
      stream: junction,
      events: [{ type: 'sectionSuspect', section: 'J_T2', why: 'report', train: 'u1' }],
    };
    expect(check(lie(), [up, counter(1_500, true), suspect])).toEqual([]);
  });

  it('counts a lie in an area that never ran as not judged', () => {
    const judged = liesJudged(layout, { noticeMs: noticeMsOf('site') });
    expect(judged(history({ records: lie() })).map((j) => j.judged)).toEqual([false]);
    expect(judged(history({ records: lie(), appends: [up] })).map((j) => j.judged)).toEqual([true]);
  });

  it('judges points detected where they do not lie, noticed once they read undetected', () => {
    const stuck: PlantRecord[] = [
      begin(1_000, 1, { kind: 'detectionStuck', points: 'J_P1', position: 'normal' }),
      hiding(2_000, 1),
      hiding(10_000, 1, false),
    ];
    // Detected where the lie holds it as it begins: unknown would be undetected to the area (T8).
    const normal = indicated(800, { kind: 'points', id: 'J_P1', detected: 'normal' });
    const none = indicated(3_000, { kind: 'points', id: 'J_P1', detected: 'none' });
    expect(check(stuck, [up, normal, none])).toEqual([]);
    expect(check(stuck, [up])).toEqual([]);
    expect(check(stuck, [up, normal])).toEqual([
      expect.objectContaining({
        message:
          "Area junction didn't notice, 3.0 s on, that points J_P1 read detected normal where they didn't lie",
        time: 5_000,
        about: { areas: ['junction'], points: ['J_P1'] },
      }),
    ]);
  });

  it('refuses a noticeMs that is not above 0, at once', () => {
    expect(() => liesNoticed(layout, { noticeMs: 0 })).toThrow(RangeError);
  });

  it('judges a lie on one half of a crossing over a train on the other, which shares its track circuit (T8)', () => {
    // The hunt's seed 29 of heavy: J_T9's track circuit lay clear over b2 on J_T8.
    const crossing: PlantRecord[] = [
      placed(1_000, 'b2', ['J_T8'], 'down'),
      begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T9' }),
      hiding(2_000, 1),
      hiding(20_000, 1, false),
    ];
    const suspect = (section: string): Append => ({
      time: 3_000,
      stream: junction,
      events: [{ type: 'sectionSuspect', section, why: 'report', train: 'b2' }],
    });
    const halves = indicated(
      500,
      { kind: 'section', id: 'J_T8', occupied: false },
      { kind: 'section', id: 'J_T9', occupied: false },
    );
    expect(check(crossing, [halves]).map((v) => v.message)).toEqual([
      "Area junction didn't notice, 3.0 s on, that J_T9's track circuit read clear over b2",
    ]);
    expect(check(crossing, [halves, suspect('J_T9')])).toEqual([]);
  });

  it('names only the trains it hid as its clock began: a train come on since has noticeMs of its own (T8)', () => {
    // The hunt's seed 73 of heavy on tight timings: the lie hid an obstruction on J_T2 from 2 s,
    // and u1 ran onto it 0.5 s before the area's time was up.
    const obstruction = (on: number): PlantRecord[] => [
      begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T2' }),
      hiding(2_000, 1),
      placed(on, 'u1', ['J_T2'], 'up'),
      hiding(20_000, 1, false),
    ];
    expect(check(obstruction(4_500), [up])).toMatchObject([
      {
        message:
          "Area junction didn't notice, 3.0 s on, that J_T2's track circuit read clear over an obstruction",
        time: 5_000,
        about: { areas: ['junction'], sections: ['J_T2'] },
      },
    ]);
    expect(check(obstruction(4_500), [up])[0]?.about.trains).toBeUndefined();
    expect(check(obstruction(2_000), [up])[0]?.about.trains).toEqual(['u1']);
    // One there as the clock began is named though it has left since, even at that moment.
    for (const off of [2_000, 4_000]) {
      const passing = [...obstruction(2_000), left(off, 'u1', 'J_T2')].sort((a, b) => a.at - b.at);
      expect(check(passing, [up])[0]?.about.trains).toEqual(['u1']);
    }
    // Nor one gone from it before its clock began, the area having started since: milestone 7's T1,
    // seed 143 of heavy on Little Railway, b1 gone 14 s and an obstruction left there.
    const gone = [...obstruction(2_000), left(3_000, 'u1', 'J_T2')].sort((a, b) => a.at - b.at);
    expect(check(gone, [up, startedAt(4_000)])).toMatchObject([{ time: 7_000 }]);
    expect(check(gone, [up, startedAt(4_000)])[0]?.about.trains).toBeUndefined();
  });

  describe('while its area is away (T8)', () => {
    // The junction journals on node-1, so that's the node it runs on. Its lie runs from 2 s.
    // Started before the lie: begun before an area's first `started`, a lie is judged from that
    // start, whatever took the area away until then.
    const running = startedAt(500);
    const restarted = startedAt;
    const judge = (records: PlantRecord[], appends: Append[], entries: HistoryEntry[]) =>
      invariant.check(withEntries(history({ records, appends }), entries)).map((v) => v.time);
    const fault = (time: number, f: Record<string, unknown>): HistoryEntry =>
      ({
        kind: 'fault',
        time,
        index: 0,
        phase: 'begin',
        fault: { at: time, ...f },
      }) as HistoryEntry;
    const event = (time: number, type: string): HistoryEntry => ({
      kind: 'event',
      time,
      node: 'node-1',
      inc: 0,
      event: { type, at: time, path: '/system/sharding/area/5/junction' },
    });
    const lost: HistoryEntry = {
      kind: 'db',
      time: 2_500,
      node: 'node-1',
      op: 'journal.append',
      target: `${junction}@1+1`,
      applied: true,
      ok: true,
      reply: 'lost',
    };

    it('starts the clock as the area comes back, from a kill or exit of its node', () => {
      const stop: HistoryEntry = {
        kind: 'stop',
        time: 2_500,
        node: 'node-1',
        inc: 0,
        why: 'killed',
      };
      // Back at 8 s: noticed by 11 s, or not.
      expect(judge(lie(10_500), [running, restarted(8_000)], [stop])).toEqual([]);
      expect(judge(lie(11_500), [running, restarted(8_000)], [stop])).toEqual([11_000]);
      // Another node's stop is nothing to the junction.
      expect(judge(lie(), [running], [{ ...stop, node: 'node-2' }])).toEqual([5_000]);
    });

    it('and from its actor failing, stopping, or waiting on an append whose reply was lost', () => {
      for (const gone of [event(2_500, 'failed'), event(2_500, 'stopped'), lost]) {
        expect(judge(lie(10_500), [running, restarted(8_000)], [gone])).toEqual([]);
        expect(judge(lie(11_500), [running, restarted(8_000)], [gone])).toEqual([11_000]);
      }
      // Another area's actor, or an append to another stream, is nothing to it.
      const single = { ...event(2_500, 'failed') } as HistoryEntry & { event: object };
      const other = {
        ...single,
        event: { ...single.event, path: '/system/sharding/area/9/single' },
      };
      expect(judge(lie(), [running], [other as HistoryEntry])).toEqual([5_000]);
      expect(judge(lie(), [running], [{ ...lost, target: 'area-network-single@1+1' }])).toEqual([
        5_000,
      ]);
    });

    it('and as a fault that cut it off ends: its node or the plant’s paused, cut or its disk hung or slow', () => {
      const cuts = [
        { pause: 'node-1' },
        { cut: 'node-1' },
        { disk: 'hang', node: 'node-1' },
        { disk: 'hang' },
        // Slow, it journals late, and acts on what it learns only once journaled (T8's last
        // round: seed 4499 of heavy, appends taking 0.4 to 2.2 s).
        { disk: 'slow', node: 'node-1', latencyMs: [400, 2_200] },
        { disk: 'slow', latencyMs: [400, 2_200] },
        { pause: 'plant' },
        { cut: 'plant' },
        { disk: 'hang', node: 'plant' },
        { partition: [['plant'], ['node-1', 'node-2']] },
        { partition: [['node-1'], ['plant']] },
        { partition: [['plant'], ['node-1']], oneWay: true },
      ];
      for (const cut of cuts) {
        // Cut off from 1.5 s for 4 s: the clock starts at 5.5 s.
        const from = [fault(1_500, { ...cut, ms: 4_000 })];
        expect(judge(lie(8_000), [running], from)).toEqual([]);
        expect(judge(lie(9_000), [running], from)).toEqual([8_500]);
      }
      // A one-way partition from the area to the plant leaves it hearing the field; another node's
      // faults are nothing to it.
      for (const cut of [
        { partition: [['node-1'], ['plant']], oneWay: true },
        { pause: 'node-2' },
        { disk: 'hang', node: 'node-2' },
        { partition: [['node-2'], ['node-1', 'plant']] },
      ]) {
        expect(judge(lie(), [running], [fault(1_500, { ...cut, ms: 4_000 })])).toEqual([5_000]);
      }
      // Under way as the area started on its node, it cuts it off as surely (T8's last round:
      // seed 4881 of lies, the junction started on node-1 inside a partition from the plant).
      const before = [fault(200, { partition: [['plant'], ['node-1', 'node-2']], ms: 5_300 })];
      expect(judge(lie(8_000), [running], before)).toEqual([]);
      expect(judge(lie(9_000), [running], before)).toEqual([8_500]);
      // Over by then, it's nothing to it.
      expect(judge(lie(), [running], [fault(100, { pause: 'node-1', ms: 300 })])).toEqual([5_000]);
    });

    it('and as a one-way cut from it to the plant ends, if it follows straight on from one away', () => {
      // Chaos lies seed 181: a partition took the junction's subscription to the field, and a one-way
      // cut that followed kept its new one from reaching the plant (T8).
      const both = fault(1_000, { partition: [['plant'], ['node-1']], ms: 2_000 });
      const oneWay = fault(3_000, { partition: [['node-1'], ['plant']], oneWay: true, ms: 3_000 });
      expect(judge(lie(8_500), [running], [both, oneWay])).toEqual([]);
      expect(judge(lie(9_500), [running], [both, oneWay])).toEqual([9_000]);
      // On its own, or after a break, it leaves the area hearing the field.
      const later = {
        ...oneWay,
        time: 3_500,
        fault: { ...(oneWay as { fault: object }).fault, at: 3_500 },
      };
      expect(judge(lie(), [running], [oneWay])).toEqual([5_000]);
      expect(judge(lie(9_500), [running], [both, later as HistoryEntry])).toEqual([6_000]);
    });

    it('and from the last of its times away and blind, whichever kind that was', () => {
      // It loses the section from 2.5 to 2.9 s, then its node is paused from 4 to 5 s: judged from
      // 5 s, though the record of its being away comes before that of what it couldn't see.
      const loses: Append = {
        time: 2_500,
        stream: junction,
        events: [{ type: 'indicationsLost', ids: ['J_T2'] }],
      };
      const appends = [running, loses, { ...up, time: 2_900 }];
      const paused = [fault(4_000, { pause: 'node-1', ms: 1_000 })];
      expect(judge(lie(), appends, paused)).toEqual([8_000]);
      expect(judge(lie(7_500), appends, paused)).toEqual([]);
    });

    it('lists the stretches in its beliefs', () => {
      const h = withEntries(history({ records: lie(), appends: [running, restarted(8_000)] }), [
        fault(1_000, { pause: 'node-1', ms: 500 }),
        { kind: 'stop', time: 2_500, node: 'node-1', inc: 0, why: 'exited' },
      ]);
      expect(areaBeliefs(layout, h).get('junction')?.away).toEqual([
        { from: 1_000, to: 1_500 },
        { from: 2_500, to: 8_000 },
      ]);
      // Gone for good, with no start after.
      const never = withEntries(history({ records: lie(), appends: [running] }), [
        event(2_500, 'failed'),
      ]);
      expect(areaBeliefs(layout, never).get('junction')?.away).toEqual([{ from: 2_500, to: null }]);
      expect(invariant.check(never)).toEqual([]);
    });
  });
});
