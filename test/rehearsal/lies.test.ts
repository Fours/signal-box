// Milestone 5, T2: the lies on the plant's record, each with the stretches it hid something, read
// back from the plant's `fault` and `hiding` entries. T3: `liesNoticed`, which judges each stretch
// against what the lie's area believed. T4: what it suspected, too.
import { describe, expect, it } from 'vitest';
import type { Indication } from '../../src/field/index.js';
import { areaStreamId } from '../../src/interlocking/index.js';
import type { PlantRecord, RailwayFault } from '../../src/plant/index.js';
import {
  isLie,
  LIE_FAULT_KINDS,
  LIE_KINDS,
  liesNoticed,
  liesOf,
  noticeMsOf,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { setup, train } from '../plant/helpers.js';
import { history, placed, type Append } from './histories.js';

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
  const up = indicated(500, { kind: 'section', id: 'J_T2', occupied: false });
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
    const restarted: Append = { time: 4_000, stream: junction, events: [{ type: 'started' }] };
    expect(check(lie(6_500), [up, restarted])).toEqual([]);
    expect(check(lie(7_500), [up, restarted]).map((v) => v.time)).toEqual([7_000]);
  });

  it("judges a lie begun before its area's first start from that start (T5)", () => {
    // The hunt's seeds 14 and 59 of lies: the lie began before the area had ever run.
    const first: Append = { time: 4_000, stream: junction, events: [{ type: 'started' }] };
    expect(check(lie(6_500), [first, { ...up, time: 4_100 }])).toEqual([]);
    expect(check(lie(7_500), [first, { ...up, time: 4_100 }]).map((v) => v.time)).toEqual([7_000]);
    // Started before the lie, it's judged from the lie, as ever.
    const before: Append = { ...first, time: 400 };
    expect(check(lie(), [before, up]).map((v) => v.time)).toEqual([5_000]);
  });

  it('judges points detected where they do not lie, noticed once they read undetected', () => {
    const stuck: PlantRecord[] = [
      begin(1_000, 1, { kind: 'detectionStuck', points: 'J_P1', position: 'normal' }),
      hiding(2_000, 1),
      hiding(10_000, 1, false),
    ];
    const none = indicated(3_000, { kind: 'points', id: 'J_P1', detected: 'none' });
    expect(check(stuck, [up, none])).toEqual([]);
    expect(check(stuck, [up])).toEqual([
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
});
