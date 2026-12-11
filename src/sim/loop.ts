// The loop that drives several systems on one manual scheduler, as Troupe's `ManualScheduler`
// TSDoc gives it: run what's ready, let real promises settle in between, and move virtual time
// from one due timer to the next. The tests, the example and milestone 3's worker drive a cluster
// in one process with it.
import type { Scheduler } from '@kylewillett/troupe';

/** A scheduler on virtual time that runs only when told to, as Troupe's `ManualScheduler`. */
export interface SteppedScheduler extends Scheduler {
  /** Runs queued tasks and due timers without moving time, and says how many ran. */
  runReady(): number;
  /** Moves time forward to `time`, running everything due on the way. */
  advanceTo(time: number): void;
  /** The due time of the earliest timer left, or undefined if there's none. */
  nextTimerAt(): number | undefined;
}

export interface LoopOptions {
  /**
   * Waits one real turn of the event loop, so promises between steps, such as a journal's append,
   * settle: `() => new Promise((resolve) => setImmediate(resolve))` in Node. Handed in, since
   * `src/` names no timers of its own (decision 0003).
   */
  readonly turn: () => Promise<void>;
  /** How many turns in a row must find nothing to run before the loop counts as drained. Default 3. */
  readonly quietTurns?: number;
}

export interface UntilOptions {
  /** How far virtual time moves between checks, in ms. Default 100. */
  readonly stepMs?: number;
  /** How far virtual time may move before giving up, in ms. Default 600,000. */
  readonly maxMs?: number;
}

/** Drives every system on one stepped scheduler. */
export interface Loop {
  /** Runs what's ready until `quietTurns` turns in a row find nothing more to run. */
  drain(): Promise<void>;
  /** Moves virtual time on by `ms`, running each timer at its due time. */
  advance(ms: number): Promise<void>;
  /** Moves virtual time on to `time`, or nowhere if it's already past it. */
  advanceTo(time: number): Promise<void>;
  /**
   * Advances until `promise` settles, and returns what it settled with.
   * @throws Error once virtual time has moved `maxMs` with the promise still pending.
   */
  until<T>(promise: Promise<T>, options?: UntilOptions): Promise<T>;
  /**
   * Advances until `check` holds.
   * @throws Error once virtual time has moved `maxMs` with `check` still false.
   */
  untilTrue(check: () => boolean | Promise<boolean>, options?: UntilOptions): Promise<void>;
}

const DEFAULT_QUIET_TURNS = 3;
const DEFAULT_STEP_MS = 100;
const DEFAULT_MAX_MS = 600_000;

/**
 * A loop over `scheduler`. Two calls can overlap, such as a test's and one inside a helper that
 * waits, so each step goes no earlier than now.
 * @throws TypeError if `turn` isn't a function.
 * @throws RangeError if `quietTurns` isn't a positive whole number.
 */
export function manualLoop(scheduler: SteppedScheduler, options: LoopOptions): Loop {
  const { turn } = options;
  if (typeof turn !== 'function') throw new TypeError('turn must be a function');
  const quietTurns = options.quietTurns ?? DEFAULT_QUIET_TURNS;
  if (!Number.isSafeInteger(quietTurns) || quietTurns <= 0) {
    throw new RangeError(`quietTurns must be a positive whole number, got ${String(quietTurns)}`);
  }

  const drain = async (): Promise<void> => {
    for (let quiet = 0; quiet < quietTurns;) {
      quiet = scheduler.runReady() === 0 ? quiet + 1 : 0;
      await turn();
    }
  };

  const advanceTo = async (target: number): Promise<void> => {
    await drain();
    for (let next = scheduler.nextTimerAt(); next !== undefined && next <= target;) {
      scheduler.advanceTo(Math.max(next, scheduler.now()));
      await drain();
      next = scheduler.nextTimerAt();
    }
    scheduler.advanceTo(Math.max(target, scheduler.now()));
    await drain();
  };

  const steps = async (
    done: () => boolean | Promise<boolean>,
    what: string,
    { stepMs = DEFAULT_STEP_MS, maxMs = DEFAULT_MAX_MS }: UntilOptions,
  ): Promise<void> => {
    for (let waited = 0; !(await done()); waited += stepMs) {
      if (waited >= maxMs) throw new Error(`${what} after ${String(maxMs)} ms`);
      await advanceTo(scheduler.now() + stepMs);
    }
  };

  return {
    drain,
    advance: (ms) => advanceTo(scheduler.now() + ms),
    advanceTo,
    async until(promise, untilOptions = {}) {
      let settled = false;
      const done = (): void => {
        settled = true;
      };
      promise.then(done, done);
      await drain();
      await steps(() => settled, 'Still waiting', untilOptions);
      return promise;
    },
    untilTrue: (check, untilOptions = {}) => steps(check, 'Still not true', untilOptions),
  };
}
