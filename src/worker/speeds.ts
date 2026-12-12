// How fast the live run moves the railway, and the limits on pacing it (decision 0016).

/**
 * The speeds the page offers, as multiples of real time: paused, ¼×, 1×, 4×, 16×, and a top speed
 * set from the fastest the worker keeps up with on network-hour in Chromium. T1 measured 600× to
 * 825× on an Apple M5 Pro, and 256× leaves room for a slower machine, a busier timetable and
 * Backstage beside it (decision 0016).
 */
export const SPEEDS: readonly number[] = [0, 0.25, 1, 4, 16, 256];

/** The speed a run starts at unless told otherwise: an hour's timetable in 15 minutes. */
export const DEFAULT_SPEED = 4;

/**
 * The fastest speed the worker accepts: far above the page's top speed and what the worker can
 * keep up with, so `npm run measure:rate` finds the worker's limit, not this one. The view says
 * the rate the run achieved.
 */
export const MAX_SPEED = 10_000;

/** The most real time one pace counts, in ms, so a backgrounded tab doesn't fast-forward. */
export const MAX_GAP_MS = 250;

/** The timetable's time 0 as a time of day, in ms after midnight: 07:00. */
export const DAY_STARTS_AT = 7 * 60 * 60 * 1_000;

/**
 * Why a speed can't be used, or undefined if it can: a finite number from 0, which pauses, to
 * `MAX_SPEED`.
 */
export function speedProblem(speed: unknown): string | undefined {
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0 || speed > MAX_SPEED) {
    return `A speed is a number from 0 to ${String(MAX_SPEED)}, got ${String(speed)}`;
  }
  return undefined;
}
