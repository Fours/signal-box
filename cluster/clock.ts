// The clock every process of the real cluster reads, and the check that it's right (milestone 7, T2).
//
// Troupe's own real scheduler reads `performance.now()`, which counts from when the process started,
// so two processes' readings have nothing to do with each other. Signal Box compares them: an area
// works out how old a train's report is from when the train's computer, or the plant, says it was
// read (decisions 0003 and 0025). So every process reads the time since one epoch, the Unix one.
import { realScheduler, type Scheduler } from '@kylewillett/troupe';

/**
 * How far a process's clock may be from the database's, in ms. Two processes this far out, each its
 * own way, are 500 ms apart. An area whose clock is ahead of a train's can take an obstruction for
 * the train itself, the further ahead the more, by 20 mm a ms at 20 m/s. Up to 500 ms, that's no
 * further than the 3 s of running a limit already allows for, and past it, it's a train let run into
 * something it should have been stopped for (decision 0025, as `npm run measure:clocks` found).
 */
export const CLOCK_APART_MS = 250;
/** How often a process compares its clock with the database's, in ms. */
export const CLOCK_CHECK_MS = 60_000;

/** A reading this sure is as good as a check needs, so it takes no more. */
const SURE_MS = 25;
/** The most readings one check takes, to find one whose round trip was short. */
const READINGS = 5;

/**
 * The real scheduler on the shared epoch: the wall clock as the process started, and monotonic from
 * then on, as Troupe needs, in whole ms. It doesn't follow the wall clock if that's stepped later,
 * which is one reason each process checks it.
 */
export function clusterScheduler(): Scheduler {
  const base = realScheduler();
  return { ...base, now: () => Math.floor(performance.timeOrigin + performance.now()) };
}

/** How a clock compares with the database's. */
export interface ClockReading {
  /** How far the clock is ahead of the database's, in ms: negative if it's behind. */
  readonly aheadMs: number;
  /** How far out that may be, in ms: half the round trip, since the reading was taken within it. */
  readonly withinMs: number;
}

/** Reads the database's clock, in ms since the Unix epoch. */
export type ReadDatabaseClock = () => Promise<number>;

/** Compares a clock with the database's: the surest of a few readings. */
export async function readClock(
  now: () => number,
  readDatabase: ReadDatabaseClock,
): Promise<ClockReading> {
  let best: ClockReading = { aheadMs: 0, withinMs: Number.POSITIVE_INFINITY };
  for (let i = 0; i < READINGS && best.withinMs > SURE_MS; i += 1) {
    const asked = now();
    const theirs = await readDatabase();
    const answered = now();
    if (!Number.isFinite(theirs)) {
      throw new TypeError(`The database's clock read ${String(theirs)}, not a time in ms`);
    }
    const withinMs = (answered - asked) / 2;
    if (withinMs < best.withinMs) best = { aheadMs: asked + withinMs - theirs, withinMs };
  }
  return best;
}

/**
 * What's wrong with a clock, or null if nothing's shown to be: it's only wrong if it's further out
 * than `CLOCK_APART_MS` by more than the reading may be out by.
 */
export function clockProblem({ aheadMs, withinMs }: ClockReading): string | null {
  if (Math.abs(aheadMs) - withinMs <= CLOCK_APART_MS) return null;
  const way = aheadMs > 0 ? 'ahead of' : 'behind';
  return (
    `This process's clock is ${String(Math.round(Math.abs(aheadMs)))} ms ${way} the database's, ` +
    `and may be no more than ${String(CLOCK_APART_MS)} ms from it: past that, an area can take ` +
    `an obstruction ahead of a train for the train itself (decision 0025)`
  );
}

export interface KeepClockOptions {
  /** The scheduler the process runs on, whose clock is checked. */
  readonly scheduler: Scheduler;
  readonly readDatabase: ReadDatabaseClock;
  /** Where a check that couldn't be made is reported. */
  readonly warn: (message: string) => void;
  /** Ends the process, saying why. Default: writes it to stderr and exits 1. */
  readonly exit?: (why: string) => void;
}

/** Says why on stderr, and exits 1, so Compose starts the process again, on a fresh clock. */
function exitSaying(why: string): void {
  console.error(why);
  process.exit(1);
}

/**
 * Checks the process's clock against the database's now, and every `CLOCK_CHECK_MS` after, and ends
 * the process if they're too far apart. Await it before the process joins the cluster. A later check
 * that can't reach the database only warns, since that says nothing about the clock.
 * @returns A function that stops the checks.
 * @throws whatever `readDatabase` rejects with on the first check.
 */
export async function keepClock(options: KeepClockOptions): Promise<() => void> {
  const { scheduler, readDatabase, warn, exit = exitSaying } = options;
  let stopped = false;
  let cancel = (): void => undefined;
  const check = async (): Promise<void> => {
    const problem = clockProblem(await readClock(() => scheduler.now(), readDatabase));
    if (stopped) return;
    if (problem !== null) {
      stopped = true;
      exit(problem);
      return;
    }
    again();
  };
  const again = (): void => {
    cancel = scheduler.setTimer(() => {
      check().catch((error: unknown) => {
        if (stopped) return;
        warn(`Couldn't check this process's clock against the database's: ${String(error)}`);
        again();
      });
    }, CLOCK_CHECK_MS);
  };
  await check();
  return () => {
    stopped = true;
    cancel();
  };
}
