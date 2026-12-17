// The timings a rehearsed railway runs on (T8). The hunt runs the site's, as createNetwork sets
// them up by default, and one round on tight ones, to look for orderings the defaults hide
// (milestone 4's open question 5): an authority that lasts not much longer than the slowest train
// takes to stop from line speed, and a field that reports three times as seldom, so an area's
// picture of its track is older and a lost report leaves it unknown. A scenario on tight timings
// says so in its version, as `+timings=tight`, so every line it prints replays on them.
import type { AreaSimOptions } from '../sim/options.js';

export const TIMINGS = ['site', 'tight'] as const;
export type Timings = (typeof TIMINGS)[number];

export const isTimings = (name: unknown): name is Timings =>
  typeof name === 'string' && (TIMINGS as readonly string[]).includes(name);

/**
 * What tight timings change: the areas' `ttlMs`, 45 s against the site's 60 s, over the 40 s a
 * train braking at 0.5 m/s² takes to stop from the rush's line speed of 20 m/s; and the field's
 * cycle, which the cabs report on too, 1.5 s against 0.5 s, inside the areas' 2 s `staleAfterMs`.
 */
export const TIGHT_TIMINGS: {
  readonly interlocking: AreaSimOptions;
  readonly field: { readonly cycleMs: number };
} = {
  interlocking: { ttlMs: 45_000 },
  field: { cycleMs: 1_500 },
};

/** What a scenario's version gains on tight timings. */
const TIMINGS_MARK = '+timings=';

/** The version a scenario on `timings` gives Troupe: the code's, then tight timings, if tight. */
export function timingsVersion(version: string | undefined, timings: Timings): string | undefined {
  return timings === 'site' ? version : `${version ?? ''}${TIMINGS_MARK}${timings}`;
}

/**
 * The timings a scenario's version says it ran on, as a replay line's `scenarioVersion` carries
 * it: the site's unless it names others.
 * @throws RangeError for a version that names timings there aren't.
 */
export function timingsOf(version: string | undefined): Timings {
  const at = version?.indexOf(TIMINGS_MARK) ?? -1;
  if (version === undefined || at === -1) return 'site';
  const rest = version.slice(at + TIMINGS_MARK.length);
  const name = rest.split('+')[0];
  if (!isTimings(name)) throw new RangeError(`No timings are called ${String(name)}`);
  return name;
}

/** The field's cycle on each timings: how often the field and the cabs report, in ms. */
const CYCLE_MS: Readonly<Record<Timings, number>> = {
  site: 500,
  tight: TIGHT_TIMINGS.field.cycleMs,
};

/**
 * How long an area has to notice a lie it has evidence against, in ms, for `liesNoticed` and
 * `insideBraking` (milestone 5, T3): six field cycles. Two for a field report to reach the area
 * and be acted on, two for a radio round trip, the cab's report and the answer, and two for a
 * train passing a joint, which a section's two detectors may see a cycle apart. 3 s on the site's
 * timings, as `test/rehearsal/notice.test.ts` measures.
 */
export const noticeMsOf = (timings: Timings): number => 6 * CYCLE_MS[timings];
