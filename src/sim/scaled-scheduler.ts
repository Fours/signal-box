// A scheduler that runs time faster than the one it wraps, for the dev view and the demo
// (decision 0003). It reads time only from the scheduler it's handed.
import type { Scheduler } from '@kylewillett/troupe';

/** A scheduler whose time runs `speed` times as fast as its base's, with a speed that can change. */
export interface ScaledScheduler extends Scheduler {
  /** How many ms of this scheduler's time pass for each ms of its base's. */
  readonly speed: number;
  /**
   * Changes the speed from now on. Timers already set keep their due times in this scheduler's
   * time, and fall due sooner or later in the base's.
   * @throws RangeError unless `speed` is a positive finite number.
   */
  setSpeed(speed: number): void;
}

interface Pending {
  readonly task: () => void;
  readonly due: number;
  cancelBase: () => void;
}

/**
 * Wraps `base` so time runs `speed` times as fast, or slower for a speed below 1, as a clock that
 * drifts. Its time starts at the base's time, never goes back, and is never earlier than a timer's
 * due time while that timer runs. It sets the base's timers in whole ms.
 * @throws RangeError unless `speed` is a positive finite number.
 */
export function scaledScheduler(base: Scheduler, speed: number): ScaledScheduler {
  checkSpeed(speed);
  let rate = speed;
  // Time is `anchor` plus the base's time since `baseAnchor`, scaled.
  let baseAnchor = base.now();
  let anchor = baseAnchor;
  // The latest time handed out, so time never goes back.
  let floor = anchor;
  const pending = new Set<Pending>();

  const now = (): number => {
    floor = Math.max(floor, anchor + (base.now() - baseAnchor) * rate);
    return floor;
  };

  const arm = (timer: Pending): void => {
    timer.cancelBase = base.setTimer(
      () => {
        pending.delete(timer);
        floor = Math.max(floor, timer.due);
        timer.task();
      },
      // In whole ms of the base, rounded up, so a base on virtual time stays on whole ms, as an
      // in-memory journal's clock must. The timer runs at or just after its due time.
      Math.max(0, Math.ceil((timer.due - now()) / rate)),
    );
  };

  return {
    get speed() {
      return rate;
    },
    now,
    runSoon: (task) => {
      base.runSoon(task);
    },
    setTimer(task, delayMs) {
      const timer: Pending = { task, due: now() + Math.max(0, delayMs), cancelBase: () => {} };
      pending.add(timer);
      arm(timer);
      return () => {
        if (pending.delete(timer)) timer.cancelBase();
      };
    },
    setSpeed(next) {
      checkSpeed(next);
      anchor = now();
      baseAnchor = base.now();
      rate = next;
      for (const timer of pending) {
        timer.cancelBase();
        arm(timer);
      }
    },
  };
}

function checkSpeed(speed: number): void {
  if (!Number.isFinite(speed) || speed <= 0) {
    throw new RangeError(`speed must be a positive finite number, got ${String(speed)}`);
  }
}
