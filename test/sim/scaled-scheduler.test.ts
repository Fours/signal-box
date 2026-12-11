// scaledScheduler: time faster than its base, on a ManualScheduler standing in for the real one.
import { ManualScheduler } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import { scaledScheduler } from '../../src/sim/index.js';

describe('scaledScheduler', () => {
  it('starts at its base time and runs speed times as fast', () => {
    const base = new ManualScheduler({ startTime: 1_000 });
    const scaled = scaledScheduler(base, 10);
    expect(scaled.now()).toBe(1_000);
    base.advanceTo(1_100);
    expect(scaled.now()).toBe(2_000);
    expect(scaled.speed).toBe(10);
  });

  it('fires a timer after its delay in its own time, at its due time', () => {
    const base = new ManualScheduler();
    const scaled = scaledScheduler(base, 4);
    const fired: number[] = [];
    scaled.setTimer(() => fired.push(scaled.now()), 1_000);
    base.advanceTo(249);
    expect(fired).toEqual([]);
    base.advanceTo(250);
    expect(fired).toEqual([1_000]);
  });

  it('never reports a time earlier than a running timer is due', () => {
    // A base whose timers fire a millisecond early, as rounding can make a real clock seem to.
    const base = new ManualScheduler();
    const early = {
      now: () => base.now(),
      runSoon: (task: () => void) => {
        base.runSoon(task);
      },
      setTimer: (task: () => void, delayMs: number) => base.setTimer(task, delayMs - 1),
    };
    const scaled = scaledScheduler(early, 10);
    const seen: number[] = [];
    scaled.setTimer(() => seen.push(scaled.now()), 100);
    base.advanceTo(20);
    expect(seen).toEqual([100]);
    // And time doesn't go back once the timer has run.
    expect(scaled.now()).toBe(200);
  });

  it("sets its base's timers in whole ms, rounded up, for a speed that doesn't divide them", () => {
    const base = new ManualScheduler();
    const scaled = scaledScheduler(base, 0.95);
    const seen: { base: number; scaled: number }[] = [];
    scaled.setTimer(() => seen.push({ base: base.now(), scaled: scaled.now() }), 500);
    // 500 / 0.95 is 526.3…, so the base's timer is due at 527.
    expect(base.nextTimerAt()).toBe(527);
    base.advanceTo(1_000);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.base).toBe(527);
    expect(seen[0]?.scaled).toBeGreaterThanOrEqual(500);
  });

  it('cancels a timer, and cancelling again does nothing', () => {
    const base = new ManualScheduler();
    const scaled = scaledScheduler(base, 2);
    let fired = 0;
    const cancel = scaled.setTimer(() => fired++, 100);
    cancel();
    cancel();
    base.advanceTo(1_000);
    expect(fired).toBe(0);
    expect(base.pendingTimers()).toBe(0);
  });

  it('treats a negative delay as none', () => {
    const base = new ManualScheduler();
    const scaled = scaledScheduler(base, 2);
    let fired = 0;
    scaled.setTimer(() => fired++, -5);
    base.runReady();
    expect(fired).toBe(1);
  });

  it('runs queued work on its base', () => {
    const base = new ManualScheduler();
    const scaled = scaledScheduler(base, 2);
    let ran = false;
    scaled.runSoon(() => (ran = true));
    base.runReady();
    expect(ran).toBe(true);
  });

  it('keeps time continuous across a speed change, and moves waiting timers onto the new speed', () => {
    const base = new ManualScheduler();
    const scaled = scaledScheduler(base, 1);
    const fired: number[] = [];
    scaled.setTimer(() => fired.push(scaled.now()), 1_000);
    base.advanceTo(200);
    expect(scaled.now()).toBe(200);
    scaled.setSpeed(8);
    expect(scaled.now()).toBe(200);
    expect(scaled.speed).toBe(8);
    // 800 ms of its time are left, which at 8x is 100 ms of the base's.
    base.advanceTo(299);
    expect(fired).toEqual([]);
    base.advanceTo(300);
    expect(fired).toEqual([1_000]);
    expect(base.pendingTimers()).toBe(0);
  });

  it('throws at once for a speed that is not a positive finite number', () => {
    const base = new ManualScheduler();
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => scaledScheduler(base, bad)).toThrow(RangeError);
    }
    const scaled = scaledScheduler(base, 1);
    expect(() => {
      scaled.setSpeed(0);
    }).toThrow(/positive finite/);
    expect(scaled.speed).toBe(1);
  });
});
