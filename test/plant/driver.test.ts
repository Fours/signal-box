// The lineside driver: line speed, reading signals from 400 m, stopping 20 m short of one at
// danger, and setting off when it clears. On the double junction, S1 stands at the end of T1, 400 m
// from J1, and S2 at the end of T4, 900 m from J1.
import { describe, expect, it } from 'vitest';
import { SIGHTING_DISTANCE, STAND_OFF } from '../../src/plant/index.js';
import { setup, train } from './helpers.js';

describe('the lineside driver', () => {
  it('reads signals from 400 m and stops 20 m short of one at danger', () => {
    expect([SIGHTING_DISTANCE, STAND_OFF]).toEqual([400, 20]);
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    t.to(60_000);
    const { offset, speed, steps } = t.train('A');
    expect(steps.map((s) => s.section)).toEqual(['T1']);
    expect(speed).toBe(0);
    expect(400 - offset).toBeGreaterThanOrEqual(STAND_OFF - 1);
    expect(400 - offset).toBeLessThanOrEqual(STAND_OFF + 1);
    expect(t.lamp('S1')).toBe('danger');
    expect(t.incidents()).toEqual([]);
  });

  it('sets off when the signal clears', () => {
    const t = setup({ signals: { holdMs: 1e9 } });
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    t.to(60_000);
    expect(t.train('A').speed).toBe(0);
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    t.to(60_200);
    expect(t.train('A').speed).toBeGreaterThan(0);
    t.to(90_000);
    expect(t.entries('trainEntered').map((e) => e.section)).toEqual(['T2', 'T3', 'T4']);
    expect(t.incidents()).toEqual([]);
  });

  it('drives at the lower of line speed and the train’s maximum while nothing is in sight', () => {
    const t = setup({ signals: { holdMs: 1e9 } });
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    t.plant.placeTrain(
      train('A', { section: 'T1', offset: 50, direction: 'up' }, { maxSpeed: 12, speed: 12 }),
    );
    t.to(20_000);
    expect(t.train('A').speed).toBe(12);
  });

  it('starts braking for a signal at danger only once it’s in sight, so a train that brakes too gently runs past', () => {
    // S1 is at proceed and S2 at danger. At 0.4 m/s², stopping from 20 m/s takes 500 m, more
    // than the driver can see.
    const t = setup({ signals: { holdMs: 1e9 } });
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    t.plant.placeTrain(
      train('A', { section: 'T1', offset: 50, direction: 'up' }, { speed: 20, braking: 0.4 }),
    );
    const toS2 = (): number => {
      const { steps, offset } = t.train('A');
      const start = { T1: 0, T2: 400, T3: 500, T4: 600 }[steps.at(-1)?.section ?? 'T1'] ?? 0;
      return 900 - start - offset;
    };
    t.to(100);
    let ms = 200;
    let before = Infinity;
    for (; t.train('A').speed === 20; ms += 100) {
      before = toS2();
      t.to(ms);
    }
    // Braking began on the first tick that started with S2 in sight: 2 m earlier, it wasn't.
    expect(before).toBeLessThanOrEqual(SIGHTING_DISTANCE);
    expect(before + 2).toBeGreaterThan(SIGHTING_DISTANCE);
    t.to(ms + 60_000);
    expect(t.incidents()).toContainEqual(
      expect.objectContaining({ kind: 'spad', train: 'A', signal: 'S2' }),
    );
  });

  it('takes a train back from a test’s hand', () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    t.plant.driveByHand('A', 0);
    t.to(10_000);
    expect(t.train('A')).toMatchObject({ offset: 100, speed: 0 });
    t.plant.driveByHand('A', null);
    t.to(60_000);
    expect(Math.abs(400 - t.train('A').offset - STAND_OFF)).toBeLessThanOrEqual(1);
    expect(t.incidents()).toEqual([]);
  });
});
