// Points motors: drawn throw times, detection, reversal mid-throw, and commands that change
// nothing.
import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

/** The first tick at or after `ms`, on the default 100 ms tick. */
const tickAfter = (ms: number) => Math.ceil(ms / 100) * 100;

describe('points', () => {
  it('start lying normal, detected', () => {
    const t = setup();
    for (const id of ['P1', 'P2', 'P3', 'P4']) expect(t.detected(id)).toBe('normal');
  });

  it('take a throw time drawn from throwMs, are detected in neither position while moving, and in the new one after', () => {
    const t = setup();
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    expect(t.detected('P1')).toBe('normal'); // nothing changes until the next tick
    t.to(100);
    expect(t.detected('P1')).toBe('none');
    const [moving] = t.entries('pointsMoving');
    expect(moving).toMatchObject({ at: 100, points: 'P1', to: 'reverse' });
    const throwMs = moving?.throwMs ?? 0;
    expect(throwMs).toBeGreaterThanOrEqual(3_000);
    expect(throwMs).toBeLessThanOrEqual(5_000);

    const detectedAt = 100 + tickAfter(throwMs);
    t.to(detectedAt - 100);
    expect(t.detected('P1')).toBe('none');
    t.to(detectedAt);
    expect(t.detected('P1')).toBe('reverse');
    expect(t.entries('pointsDetected')).toEqual([
      { at: detectedAt, type: 'pointsDetected', points: 'P1', position: 'reverse' },
    ]);
  });

  it('draw every throw time within throwMs', () => {
    const times = [];
    for (let seed = 1; seed <= 50; seed++) {
      const t = setup({ seed, points: { throwMs: [1_000, 2_000] } });
      t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
      t.to(100);
      times.push(t.entries('pointsMoving')[0]?.throwMs ?? 0);
    }
    expect(Math.min(...times)).toBeGreaterThanOrEqual(1_000);
    expect(Math.max(...times)).toBeLessThanOrEqual(2_000);
    expect(new Set(times).size).toBeGreaterThan(10);
    for (const ms of times) expect(Number.isInteger(ms)).toBe(true);
  });

  it('take the same times from the same seed, and different times from another', () => {
    const run = (seed: number) => {
      const t = setup({ seed });
      for (const points of ['P1', 'P2', 'P3', 'P4']) {
        t.plant.field.command({ type: 'throw', points, to: 'reverse' });
      }
      t.to(10_000);
      return t.plant.record;
    };
    expect(run(7)).toEqual(run(7));
    expect(run(7)).not.toEqual(run(8));
  });

  it('reverse mid-throw from where the motor is, taking as long to go back as it has run', () => {
    const t = setup({ points: { throwMs: [4_000, 4_000] } });
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(1_300); // the motor started at 100, so it has run 1.2 s
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'normal' });
    t.to(1_400); // applied here, 1.3 s into the run
    expect(t.entries('pointsMoving').at(-1)).toEqual({
      at: 1_400,
      type: 'pointsMoving',
      points: 'P1',
      to: 'normal',
      throwMs: 1_300,
    });
    t.to(2_600);
    expect(t.detected('P1')).toBe('none');
    t.to(2_700);
    expect(t.detected('P1')).toBe('normal');
    expect(t.entries('pointsDetected')).toEqual([
      { at: 2_700, type: 'pointsDetected', points: 'P1', position: 'normal' },
    ]);
  });

  it('do nothing on a command to the position they lie in, or are already moving to', () => {
    const t = setup({ points: { throwMs: [3_000, 3_000] } });
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'normal' });
    t.to(100);
    expect(t.plant.record).toEqual([]);
    expect(t.detected('P1')).toBe('normal');

    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(1_000);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(3_200); // applied at 200, so detected 3 s later
    expect(t.plant.record.map((r) => [r.at, r.type])).toEqual([
      [200, 'pointsMoving'],
      [3_200, 'pointsDetected'],
    ]);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(5_000);
    expect(t.plant.record).toHaveLength(2);
  });

  it('stay where they lie when reversed before the motor has run', () => {
    const t = setup();
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'normal' });
    t.to(100);
    expect(t.detected('P1')).toBe('normal');
    expect(t.plant.record.map((r) => r.type)).toEqual(['pointsMoving', 'pointsDetected']);
    t.to(10_000);
    expect(t.plant.record).toHaveLength(2);
  });
});
