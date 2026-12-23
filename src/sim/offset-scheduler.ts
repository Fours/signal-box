// A clock some way ahead of another, or behind it. Every process reads its own clock, and Signal Box
// compares readings of one with readings of another (decision 0003), so a run in one process that
// means to stand for several gives its members clocks apart (milestone 7, T2).
import type { Scheduler } from '@kylewillett/troupe';

/**
 * `base`, with its clock `offsetMs` ahead, or behind if that's negative. It runs at the same rate,
 * and its tasks and timers run when `base`'s do.
 * @throws RangeError unless `offsetMs` is a whole number of ms.
 */
export function offsetScheduler(base: Scheduler, offsetMs: number): Scheduler {
  if (!Number.isSafeInteger(offsetMs)) {
    throw new RangeError(`offsetMs must be a whole number of ms, got ${String(offsetMs)}`);
  }
  return {
    now: () => base.now() + offsetMs,
    runSoon: (task) => {
      base.runSoon(task);
    },
    setTimer: (task, delayMs) => base.setTimer(task, delayMs),
  };
}
