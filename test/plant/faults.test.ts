// Milestone 4, T4: the railway's own faults, carried out by the plant. Each, begun by hand, does
// what the spec's table says while it lasts and stops when it ends, with its beginning and end in
// the record, on the tick after it's asked for, as every plant input is. One on a train, with no
// train on the railway, or ending after its train has gone, does nothing, and says so.
//
// The double junction's up main runs T1 (400 m), S1, T2, T3, P1, T4, S2, T5 (400 m) to the edge
// of the layout at J6. Its line speed is 20 m/s.
import { describe, expect, it } from 'vitest';
import type { PlantRecord, RailwayFault } from '../../src/plant/index.js';
import { setup, train } from './helpers.js';

const faultRecords = (record: readonly PlantRecord[]) =>
  record.filter((r): r is Extract<PlantRecord, { type: 'fault' }> => r.type === 'fault');

/** A train standing on T1, its head 100 m along it, facing up toward S1. */
const onT1 = (id = 'A') => train(id, { section: 'T1', offset: 100, direction: 'up' });

describe('a railway fault', () => {
  it('begins and ends on the tick after it is asked for, each in the record', () => {
    const t = setup();
    t.to(1_000);
    const id = t.plant.beginFault({ kind: 'trackCircuitFailed', section: 'T7' });
    t.to(1_100);
    expect(t.plant.snapshot().faults).toEqual([
      { id, fault: { kind: 'trackCircuitFailed', section: 'T7' } },
    ]);
    t.plant.endFault(id);
    t.to(1_200);
    expect(t.plant.snapshot().faults).toEqual([]);
    expect(faultRecords(t.plant.record)).toEqual([
      {
        at: 1_100,
        type: 'fault',
        id,
        phase: 'begin',
        fault: { kind: 'trackCircuitFailed', section: 'T7' },
      },
      {
        at: 1_200,
        type: 'fault',
        id,
        phase: 'end',
        fault: { kind: 'trackCircuitFailed', section: 'T7' },
      },
    ]);
  });

  it('gives each fault an id of its own, so two at once end apart', () => {
    const t = setup();
    const a = t.plant.beginFault({ kind: 'pointsUndetected', points: 'P2' });
    const b = t.plant.beginFault({ kind: 'pointsUndetected', points: 'P2' });
    expect(a).not.toBe(b);
    t.to(100);
    t.plant.endFault(a);
    t.to(200);
    expect(t.detected('P2')).toBe('none');
    t.plant.endFault(b);
    t.to(300);
    expect(t.detected('P2')).toBe('normal');
  });

  it('refuses a fault the plant cannot carry out, at once', () => {
    const t = setup();
    const bad: unknown[] = [
      { kind: 'flood', section: 'T1' },
      { kind: 'radioCut' },
      { kind: 'radioCut', train: -1 },
      { kind: 'radioCut', train: 1.5 },
      { kind: 'radioLoss', train: 0, loss: 0 },
      { kind: 'radioLoss', train: 0, loss: 1.5 },
      { kind: 'radioDelay', train: 0, maxMs: 0 },
      { kind: 'radioDelay', train: 0, maxMs: 2.5 },
      { kind: 'lateBraking', train: 0, extraM: -1 },
      { kind: 'lateBraking', train: 0, extraM: Number.NaN },
      { kind: 'pointsStuck', points: 'P9' },
      { kind: 'pointsUndetected', points: 7 },
      { kind: 'trackCircuitFailed', section: 'T99' },
    ];
    for (const fault of bad) {
      expect(() => t.plant.beginFault(fault as RailwayFault), JSON.stringify(fault)).toThrow(
        RangeError,
      );
    }
    expect(() => {
      t.plant.endFault(1);
    }).toThrow(RangeError);
    const id = t.plant.beginFault({ kind: 'radioCut', train: 0 });
    t.plant.endFault(id);
    expect(() => {
      t.plant.endFault(id);
    }).toThrow(RangeError);
  });
});

describe('a fault on a train', () => {
  it('lands on a train on the railway by its number, in id order, modulo how many there are', () => {
    const t = setup();
    t.plant.placeTrain(onT1('B'));
    t.plant.placeTrain(train('A', { section: 'T13', offset: 100, direction: 'up' }));
    t.to(100);
    t.plant.beginFault({ kind: 'radioCut', train: 0 });
    t.plant.beginFault({ kind: 'radioCut', train: 3 });
    t.to(200);
    expect(faultRecords(t.plant.record).map((r) => r.train)).toEqual(['A', 'B']);
  });

  it('does nothing before any train is on the railway, and says so as it begins and ends', () => {
    const t = setup();
    const id = t.plant.beginFault({ kind: 'radioCut', train: 0 });
    t.to(100);
    expect(t.plant.snapshot().faults).toEqual([]);
    t.plant.placeTrain(onT1());
    t.to(200);
    expect(t.plant.radio.isCut('A')).toBe(false);
    t.plant.endFault(id);
    t.to(300);
    expect(faultRecords(t.plant.record)).toEqual([
      {
        at: 100,
        type: 'fault',
        id,
        phase: 'begin',
        fault: { kind: 'radioCut', train: 0 },
        ignored: 'noTrain',
      },
      {
        at: 300,
        type: 'fault',
        id,
        phase: 'end',
        fault: { kind: 'radioCut', train: 0 },
        ignored: 'noTrain',
      },
    ]);
  });

  it('does nothing once its train has left the railway, and says so as it ends', () => {
    const t = setup();
    // On T5, the last section before the edge of the layout: the lineside driver runs off it.
    t.plant.placeTrain(train('A', { section: 'T5', offset: 300, direction: 'up' }));
    t.to(100);
    const id = t.plant.beginFault({ kind: 'lateBraking', train: 0, extraM: 50 });
    t.to(60_000);
    expect(t.entries('trainGone')).toHaveLength(1);
    t.plant.endFault(id);
    t.to(60_100);
    expect(faultRecords(t.plant.record).at(-1)).toMatchObject({
      at: 60_100,
      phase: 'end',
      train: 'A',
      ignored: 'trainGone',
    });
    expect(t.plant.snapshot().faults).toEqual([]);
  });
});

describe('radioCut', () => {
  it("drops everything on the train's radio while it lasts", () => {
    const t = setup();
    t.plant.placeTrain(onT1());
    t.to(100);
    const id = t.plant.beginFault({ kind: 'radioCut', train: 0 });
    t.to(200);
    expect(t.plant.radio.isCut('A')).toBe(true);
    expect(t.plant.radio.carry('A')).toBeNull();
    t.plant.endFault(id);
    t.to(300);
    expect(t.plant.radio.isCut('A')).toBe(false);
    expect(t.plant.radio.carry('A')).toBe(0);
  });

  it('leaves a cut by hand in place when it ends', () => {
    const t = setup();
    t.plant.placeTrain(onT1());
    t.to(100);
    t.plant.cutRadio('A', true);
    const id = t.plant.beginFault({ kind: 'radioCut', train: 0 });
    t.to(200);
    t.plant.endFault(id);
    t.to(300);
    expect(t.plant.radio.isCut('A')).toBe(true);
  });
});

describe('radioLoss', () => {
  it('drops each message with its probability while it lasts, and none after', () => {
    const t = setup();
    t.plant.placeTrain(onT1());
    t.plant.placeTrain(train('B', { section: 'T13', offset: 100, direction: 'up' }));
    t.to(100);
    const id = t.plant.beginFault({ kind: 'radioLoss', train: 0, loss: 0.3 });
    t.to(200);
    const carried = Array.from({ length: 1_000 }, () => t.plant.radio.carry('A'));
    const lost = carried.filter((c) => c === null).length;
    expect(lost).toBeGreaterThan(240);
    expect(lost).toBeLessThan(360);
    // Only on its own train.
    expect(Array.from({ length: 100 }, () => t.plant.radio.carry('B'))).not.toContain(null);
    t.plant.endFault(id);
    t.to(300);
    expect(Array.from({ length: 100 }, () => t.plant.radio.carry('A'))).not.toContain(null);
  });

  it('drops every message at a loss of 1', () => {
    const t = setup();
    t.plant.placeTrain(onT1());
    t.to(100);
    t.plant.beginFault({ kind: 'radioLoss', train: 0, loss: 1 });
    t.to(200);
    expect(new Set(Array.from({ length: 100 }, () => t.plant.radio.carry('A')))).toEqual(
      new Set([null]),
    );
  });
});

describe('radioDelay', () => {
  it('adds a delay to each message, drawn up to its maximum, while it lasts, and none after', () => {
    const t = setup();
    t.plant.placeTrain(onT1());
    t.to(100);
    const id = t.plant.beginFault({ kind: 'radioDelay', train: 0, maxMs: 2_000 });
    t.to(200);
    const delays = Array.from({ length: 500 }, () => t.plant.radio.carry('A') as number);
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...delays)).toBeLessThanOrEqual(2_000);
    expect(Math.max(...delays)).toBeGreaterThan(1_800);
    expect(delays.every(Number.isInteger)).toBe(true);
    t.plant.endFault(id);
    t.to(300);
    expect(t.plant.radio.carry('A')).toBe(0);
  });

  it('draws from the fault stream it is given, never the points', () => {
    const draws: number[] = [];
    const t = setup({
      faultRandom: () => {
        draws.push(0.5);
        return 0.5;
      },
    });
    t.plant.placeTrain(onT1());
    t.to(100);
    expect(t.plant.radio.carry('A')).toBe(0);
    expect(draws).toEqual([]);
    t.plant.beginFault({ kind: 'radioDelay', train: 0, maxMs: 1_000 });
    t.to(200);
    expect(t.plant.radio.carry('A')).toBe(500);
    expect(draws).toHaveLength(1);
  });
});

describe('pointsStuck', () => {
  it('leaves the points where they lie, detected there, when thrown, until it ends', () => {
    const t = setup();
    const id = t.plant.beginFault({ kind: 'pointsStuck', points: 'P1' });
    t.to(100);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(10_000);
    expect(t.detected('P1')).toBe('normal');
    expect(t.plant.snapshot().points['P1']).toEqual({ lying: 'normal', motor: null });
    expect(t.entries('pointsMoving')).toEqual([]);
    t.plant.endFault(id);
    t.to(10_100);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(20_000);
    expect(t.detected('P1')).toBe('reverse');
  });

  it('lets a run already under way finish', () => {
    const t = setup();
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(100);
    t.plant.beginFault({ kind: 'pointsStuck', points: 'P1' });
    t.to(10_000);
    expect(t.detected('P1')).toBe('reverse');
  });
});

describe('pointsUndetected', () => {
  it('reports the points detected in neither position, wherever they lie, until it ends', () => {
    const t = setup();
    const id = t.plant.beginFault({ kind: 'pointsUndetected', points: 'P2' });
    t.to(100);
    expect(t.detected('P2')).toBe('none');
    // The truth isn't touched.
    expect(t.plant.snapshot().points['P2']).toEqual({ lying: 'normal', motor: null });
    t.plant.endFault(id);
    t.to(200);
    expect(t.detected('P2')).toBe('normal');
  });
});

describe('trackCircuitFailed', () => {
  it('reports the section occupied, with nothing on it, until it ends', () => {
    const t = setup();
    const id = t.plant.beginFault({ kind: 'trackCircuitFailed', section: 'T7' });
    t.to(100);
    expect(t.occupied('T7')).toBe(true);
    expect(t.plant.snapshot().sections['T7']?.occupied).toBe(false);
    t.plant.endFault(id);
    t.to(200);
    expect(t.occupied('T7')).toBe(false);
  });

  it('leaves a failure by hand in place when it ends', () => {
    const t = setup();
    t.plant.failTrackCircuit('T7', true);
    const id = t.plant.beginFault({ kind: 'trackCircuitFailed', section: 'T7' });
    t.to(100);
    t.plant.endFault(id);
    t.to(200);
    expect(t.occupied('T7')).toBe(true);
  });
});

describe('lateBraking', () => {
  /**
   * A train held at 20 m/s by hand on T1, braked to a stand at `brakeAt`: how far its head goes
   * from the tick the brake takes effect. `fault` begins at 100 and ends at `endAt`, if given.
   */
  function stoppingDistance(fault: RailwayFault | null, brakeAt = 100, endAt?: number) {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 50, direction: 'up' }, { speed: 20 }));
    t.plant.driveByHand('A', 20);
    t.to(100);
    const id = fault === null ? null : t.plant.beginFault(fault);
    if (endAt !== undefined && id !== null) {
      t.to(endAt);
      t.plant.endFault(id);
    }
    t.to(brakeAt);
    t.plant.driveByHand('A', 0);
    t.to(brakeAt + 100);
    const from = t.train('A').offset;
    t.to(60_000);
    return { t, distance: t.train('A').offset - from };
  }

  it('brakes at a lower rate, needing the extra distance it says from line speed', () => {
    // A test train brakes at 1 m/s²: 200 m from 20 m/s.
    expect(stoppingDistance(null).distance).toBeCloseTo(200, 0);
    const { t, distance } = stoppingDistance({ kind: 'lateBraking', train: 0, extraM: 100 });
    expect(distance).toBeCloseTo(300, 0);
    expect(distance).toBeLessThanOrEqual(300);
    const [begin] = faultRecords(t.plant.record);
    expect(begin).toMatchObject({ phase: 'begin', train: 'A', rate: 0.667 });
    // Its odometry still gives its usual rate: only the brakes know.
    expect(t.train('A').braking).toBe(1);
  });

  it('brakes at the usual rate again once it ends', () => {
    const fault: RailwayFault = { kind: 'lateBraking', train: 0, extraM: 100 };
    expect(stoppingDistance(fault, 300, 200).distance).toBeCloseTo(200, 0);
  });

  it('brakes at the lowest rate of two at once', () => {
    const t = setup();
    t.plant.placeTrain(onT1());
    t.to(100);
    t.plant.beginFault({ kind: 'lateBraking', train: 0, extraM: 100 });
    t.plant.beginFault({ kind: 'lateBraking', train: 0, extraM: 300 });
    t.to(200);
    expect(faultRecords(t.plant.record).map((r) => r.rate)).toEqual([0.667, 0.4]);
  });
});
