// The loop that drives systems on one manual scheduler: it runs what's ready, lets real promises
// settle between steps, moves time from one due timer to the next, and gives up when told to.
import { ManualScheduler } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import { manualLoop } from '../../src/sim/index.js';

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('manualLoop', () => {
  it('runs each timer at its due time, and promises between them', async () => {
    const scheduler = new ManualScheduler();
    const loop = manualLoop(scheduler, { turn });
    const ran: [string, number][] = [];
    scheduler.setTimer(() => {
      // A real promise between steps, as a journal's append is.
      void Promise.resolve().then(() => {
        ran.push(['after a promise', scheduler.now()]);
        scheduler.setTimer(() => ran.push(['chained', scheduler.now()]), 50);
      });
    }, 100);
    scheduler.setTimer(() => ran.push(['later', scheduler.now()]), 400);
    await loop.advance(300);
    expect(ran).toEqual([
      ['after a promise', 100],
      ['chained', 150],
    ]);
    expect(scheduler.now()).toBe(300);
    await loop.advanceTo(200); // already past: time never goes back
    expect(scheduler.now()).toBe(300);
    await loop.advanceTo(500);
    expect(ran.at(-1)).toEqual(['later', 400]);
  });

  it('advances until a promise settles, or a check holds, and gives up after maxMs', async () => {
    const scheduler = new ManualScheduler();
    const loop = manualLoop(scheduler, { turn, quietTurns: 1 });
    const due = new Promise<number>((resolve) => {
      scheduler.setTimer(() => {
        resolve(scheduler.now());
      }, 250);
    });
    expect(await loop.until(due)).toBe(250);
    expect(scheduler.now()).toBe(300);
    await loop.untilTrue(() => scheduler.now() >= 1_000, { stepMs: 200 });
    expect(scheduler.now()).toBe(1_100);

    const never = new Promise<void>(() => undefined);
    await expect(loop.until(never, { maxMs: 500 })).rejects.toThrow('Still waiting after 500 ms');
    await expect(loop.untilTrue(() => false, { maxMs: 300 })).rejects.toThrow(
      'Still not true after 300 ms',
    );
    const failing = Promise.reject(new Error('refused'));
    await expect(loop.until(failing)).rejects.toThrow('refused');
  });

  it('throws for options it cannot use', () => {
    const scheduler = new ManualScheduler();
    expect(() =>
      manualLoop(scheduler, { turn: undefined as unknown as () => Promise<void> }),
    ).toThrow(TypeError);
    for (const quietTurns of [0, -1, 1.5]) {
      expect(() => manualLoop(scheduler, { turn, quietTurns })).toThrow(RangeError);
    }
  });
});
