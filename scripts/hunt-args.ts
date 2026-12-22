// The pure parts of `npm run hunt` (scripts/hunt.ts), kept apart so the tests can reach them
// without a build: its options, the seeds it hands out, the network mode a replay line was recorded
// in, the failures a summary already knows, and what counts as a seed failing.

/** The mixes, as `src/rehearsal/mixes.ts` names them: repeated here so this file needs no build. */
export const HUNT_MIXES = ['all', 'nodes', 'network', 'railway', 'heavy', 'lies'] as const;
export type HuntMix = (typeof HUNT_MIXES)[number];
export type HuntMode = 'contract' | 'chaos';
/** The timings, as `src/rehearsal/timings.ts` names them: repeated here so this file needs no build. */
export const HUNT_TIMINGS = ['site', 'tight'] as const;
export type HuntTimings = (typeof HUNT_TIMINGS)[number];

/** The railways the hunt runs, by layout: each with the timetable `scripts/hunt.ts` gives it. */
export const HUNT_RAILWAYS = ['network', 'little-railway'] as const;
export type HuntRailway = (typeof HUNT_RAILWAYS)[number];

export const isHuntRailway = (name: string): name is HuntRailway =>
  (HUNT_RAILWAYS as readonly string[]).includes(name);

/** Seeds `from` to `to`, both included. */
export interface SeedRange {
  readonly from: number;
  readonly to: number;
}

/** The machine the hunt runs on: its cores, and its memory in MB. */
export interface HuntMachine {
  readonly cores: number;
  readonly memoryMb: number;
}

/**
 * The heap each worker is given, in MB, by default. A run on the fixed code peaks at about 330 MB,
 * and a worker shrinking a seed held at about 690 MB with its heap capped at 640 MB (T8). Without a
 * cap V8 collects lazily, and the same worker grew to 1.4 GB.
 */
export const DEFAULT_WORKER_HEAP_MB = 768;

/** What a worker takes past its heap, in MB: Node itself, its code, and buffers off the heap. */
export const WORKER_OVERHEAD_MB = 256;

export interface HuntSettings {
  /** The seeds to run, in order, none twice: ranges that neither overlap nor touch. */
  readonly seeds: readonly SeedRange[];
  readonly workers: number;
  /** What every worker together may take, in MB. Default half the machine's memory. */
  readonly memoryMb: number;
  /** Each worker's heap, in MB: V8's `--max-old-space-size`. */
  readonly workerHeapMb: number;
  readonly mode: HuntMode;
  readonly mix: HuntMix;
  /** The timings the railway runs on: the site's, or tight ones (T8). */
  readonly timings: HuntTimings;
  /** The railway it runs (milestone 6, T8). A replay runs on its line's, whatever this says. */
  readonly railway: HuntRailway;
  readonly ignore: readonly string[];
  readonly determinismEvery: number;
  readonly maxShrinkRuns: number;
  /** The most failures to shrink, first seeds first. Default every one. */
  readonly maxShrinks: number;
  readonly json: string | undefined;
  readonly known: string | undefined;
  readonly replay: string | undefined;
  /**
   * Where to write the replay's run, recorded for the site to play (T7), with `--replay`. Its
   * folder's `index.json` lists every run recorded there.
   */
  readonly record: string | undefined;
  /**
   * A bug to plant (T6), by name: the hunt stops at the first seed that breaks an invariant that
   * catches it and passes that invariant without it, and shrinks it.
   */
  readonly planted: string | undefined;
  /** Whether this process is one of the main process's workers. */
  readonly worker: boolean;
}

/** An option the hunt can't run with: the message to print, and exit 2. */
export class HuntUsageError extends Error {
  override readonly name = 'HuntUsageError';
}

const FLAGS = new Set([
  '--seeds',
  '--workers',
  '--memory',
  '--worker-heap',
  '--mode',
  '--mix',
  '--timings',
  '--railway',
  '--ignore',
  '--determinism-every',
  '--max-shrink-runs',
  '--max-shrinks',
  '--json',
  '--known',
  '--replay',
  '--record',
  '--planted',
]);

/**
 * Seeds as `--seeds` gives them: `a..b`, a seed, or several of those by commas, such as
 * `1..100,250,300..310`. Sorted, with overlaps and neighbours joined.
 * @throws HuntUsageError for anything else, or a range that runs downwards.
 */
export function parseSeeds(text: string): SeedRange[] {
  const ranges = text.split(',').map((part): SeedRange => {
    const match = /^(\d+)(?:\.\.(\d+))?$/.exec(part);
    if (match === null) {
      throw new HuntUsageError(`--seeds must be a..b, a seed, or several by commas, got ${text}`);
    }
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (to < from) throw new HuntUsageError(`--seeds must run upwards, got ${part}`);
    return { from, to };
  });
  ranges.sort((a, b) => a.from - b.from);
  const joined: SeedRange[] = [];
  for (const r of ranges) {
    const last = joined.at(-1);
    if (last !== undefined && r.from <= last.to + 1) {
      joined[joined.length - 1] = { from: last.from, to: Math.max(last.to, r.to) };
    } else {
      joined.push(r);
    }
  }
  return joined;
}

/** How many seeds the ranges hold. */
export const seedCount = (seeds: readonly SeedRange[]): number =>
  seeds.reduce((n, r) => n + r.to - r.from + 1, 0);

/** Where the hunt has got to in its seeds: a range, and the next seed in it. */
export interface SeedCursor {
  readonly range: number;
  readonly next: number;
}

/**
 * The next batch of at most `max` seeds, all in one range, and where the hunt has got to after it,
 * or undefined once every seed has been handed out.
 */
export function takeSeeds(
  seeds: readonly SeedRange[],
  cursor: SeedCursor,
  max: number,
): { readonly from: number; readonly count: number; readonly cursor: SeedCursor } | undefined {
  let { range, next } = cursor;
  let r = seeds[range];
  while (r !== undefined && next > r.to) {
    range++;
    r = seeds[range];
    if (r !== undefined) next = r.from;
  }
  if (r === undefined) return undefined;
  const count = Math.min(max, r.to - next + 1);
  return { from: next, count, cursor: { range, next: next + count } };
}

/**
 * The hunt's settings from its command line, on `machine`. The workers default to every core but
 * one, as many as fit in `--memory` at `--worker-heap` each, and at least one.
 * @throws HuntUsageError for an option it doesn't know, a value it can't use, or workers that
 * don't fit in `--memory`.
 */
export function parseHunt(argv: readonly string[], machine: HuntMachine): HuntSettings {
  const fail = (message: string): never => {
    throw new HuntUsageError(message);
  };
  for (const [i, arg] of argv.entries()) {
    if (!arg.startsWith('--') || arg === '--worker') continue;
    if (!FLAGS.has(arg)) fail(`unknown option ${arg}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) fail(`${arg} needs a value`);
  }
  const value = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i === -1 ? undefined : argv[i + 1];
  };
  const int = (flag: string, fallback: number, min: number): number => {
    const v = value(flag);
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < min)
      fail(`${flag} must be a whole number from ${String(min)}`);
    return n;
  };
  const seeds = parseSeeds(value('--seeds') ?? '1..1000');
  const memory = value('--memory');
  const memoryGb = memory === undefined ? machine.memoryMb / 2 / 1024 : Number(memory);
  if (!Number.isFinite(memoryGb) || memoryGb <= 0) fail('--memory must be a number of GB above 0');
  const memoryMb = Math.floor(memoryGb * 1024);
  const workerHeapMb = int('--worker-heap', DEFAULT_WORKER_HEAP_MB, 128);
  const perWorker = workerHeapMb + WORKER_OVERHEAD_MB;
  const fit = Math.floor(memoryMb / perWorker);
  if (fit < 1) {
    fail(
      `--memory of ${gb(memoryMb)} has no room for one worker, at --worker-heap ${String(workerHeapMb)} MB and ${String(WORKER_OVERHEAD_MB)} MB besides`,
    );
  }
  const workers = int('--workers', Math.max(1, Math.min(machine.cores - 1, fit)), 1);
  if (workers > fit) {
    fail(
      `--workers ${String(workers)} would take ${gb(workers * perWorker)}, past --memory of ${gb(memoryMb)}: at --worker-heap ${String(workerHeapMb)} MB, ${String(fit)} fit`,
    );
  }
  const mode = value('--mode') ?? 'contract';
  if (mode !== 'contract' && mode !== 'chaos')
    fail(`--mode must be contract or chaos, got ${mode}`);
  const mix = value('--mix') ?? 'all';
  if (!(HUNT_MIXES as readonly string[]).includes(mix)) {
    fail(`--mix must be one of ${HUNT_MIXES.join(', ')}, got ${mix}`);
  }
  const timings = value('--timings') ?? 'site';
  if (!(HUNT_TIMINGS as readonly string[]).includes(timings)) {
    fail(`--timings must be ${HUNT_TIMINGS.join(' or ')}, got ${timings}`);
  }
  const railway = value('--railway') ?? 'network';
  if (!isHuntRailway(railway)) {
    return fail(`--railway must be ${HUNT_RAILWAYS.join(' or ')}, got ${railway}`);
  }
  const ignore = value('--ignore');
  const record = value('--record');
  if (record !== undefined && value('--replay') === undefined) fail('--record needs --replay');
  if (record !== undefined && !/(^|\/)[a-z0-9][a-z0-9-]*\.json$/.test(record)) {
    fail(`--record writes <name>.json, the name in lower case, digits and dashes, got ${record}`);
  }
  return {
    seeds,
    workers,
    memoryMb,
    workerHeapMb,
    mode: mode as HuntMode,
    mix: mix as HuntMix,
    timings: timings as HuntTimings,
    railway,
    ignore: ignore === undefined ? [] : ignore.split(',').filter((name) => name !== ''),
    determinismEvery: int('--determinism-every', 0, 0),
    maxShrinkRuns: int('--max-shrink-runs', 500, 0),
    maxShrinks: int('--max-shrinks', Number.MAX_SAFE_INTEGER, 0),
    json: value('--json'),
    known: value('--known'),
    replay: value('--replay'),
    record,
    planted: value('--planted'),
    worker: argv.includes('--worker'),
  };
}

/** MB as GB, to one place. */
const gb = (mb: number): string => `${(mb / 1024).toFixed(1)} GB`;

/** What a replay line says of the scenario that recorded it. */
export interface LineScenario {
  /** The network's mode, which the scenario that replays it must share. */
  readonly mode: HuntMode;
  /** The scenario's version, which names a planted bug as `+planted=<bug>`, if it gave one. */
  readonly scenarioVersion: string | undefined;
  /** The violation the line was recorded for, if it names one. */
  readonly violation: { readonly invariant: string; readonly message: string } | undefined;
}

/**
 * What a replay line says of the scenario that recorded it. A line is base64url JSON (Troupe's
 * 0034).
 * @throws HuntUsageError for anything that isn't a replay line.
 */
export function scenarioOfLine(line: string): LineScenario {
  let decoded: unknown;
  try {
    decoded = JSON.parse(atob(line.replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    throw new HuntUsageError("--replay needs a replay line, as the hunt prints one, in '…'");
  }
  const { mode, scenarioVersion, violation } = (decoded ?? {}) as {
    mode?: unknown;
    scenarioVersion?: unknown;
    violation?: { invariant?: unknown; message?: unknown };
  };
  if (mode !== 'contract' && mode !== 'chaos') {
    throw new HuntUsageError('--replay needs a replay line, and this one names no network mode');
  }
  const { invariant, message } = violation ?? {};
  return {
    mode,
    scenarioVersion: typeof scenarioVersion === 'string' ? scenarioVersion : undefined,
    violation:
      typeof invariant === 'string' && typeof message === 'string'
        ? { invariant, message }
        : undefined,
  };
}

/** A violation a run marked `expected`, as Troupe gives it, with the limit Signal Box names. */
export interface ExpectedViolation {
  readonly invariant: string;
  readonly message: string;
  readonly expected?: string;
  readonly limit?: string;
}

/**
 * The stated limit a replay's line's own violation happened as, if it did. Troupe counts an
 * expected violation as not found, so a line recorded to show a limit replays as not
 * reproduced, though its violation happened, marked as the limit it was found for (milestone 5,
 * T9). Undefined for a line that names no violation, or one that didn't happen as a limit.
 */
export function limitReplayed(
  violation: LineScenario['violation'],
  expected: readonly ExpectedViolation[],
): { readonly limit: string; readonly why: string } | undefined {
  if (violation === undefined) return undefined;
  const own = expected.find(
    (v) =>
      v.invariant === violation.invariant &&
      v.message === violation.message &&
      v.limit !== undefined,
  );
  return own?.limit === undefined ? undefined : { limit: own.limit, why: own.expected ?? '' };
}

/**
 * The network mode a replay line was recorded in.
 * @throws HuntUsageError for anything that isn't a replay line.
 */
export const modeOfLine = (line: string): HuntMode => scenarioOfLine(line).mode;

/** A violation, as the hunt reports and keeps it. */
export interface Found {
  readonly invariant: string;
  readonly message: string;
  readonly time: number;
  /** What it's about, as Signal Box's invariants name it: its trains, sections, signals and so on. */
  readonly about?: Readonly<Record<string, readonly string[]>>;
}

/**
 * A violation an invariant marked expected, and why: a stated limit, not a bug. `limit` names the
 * limit beyond the interlocking it hit, when `beyond.ts` marked it (decision 0022).
 */
export interface Limit extends Found {
  readonly why: string;
  readonly limit?: string;
}

/**
 * A seed whose run found violations: the first of each invariant, in the order found, and every
 * violation its run marked expected.
 */
export interface FailingSeed {
  readonly seed: number;
  readonly violations: readonly Found[];
  readonly expected?: readonly Limit[];
}

/** A violation as the hunt keeps it: what it's about only if it says. */
export function foundOf(v: Found): Found {
  const { invariant, message, time, about } = v;
  return about === undefined ? { invariant, message, time } : { invariant, message, time, about };
}

/** The first violation of each invariant, in the order found. */
export function firstOfEach(violations: readonly Found[]): Found[] {
  const seen = new Set<string>();
  return violations.filter((v) => !seen.has(v.invariant) && seen.add(v.invariant)).map(foundOf);
}

/**
 * The invariants a summary from an earlier hunt (`--json`) records each seed failing, so a hunt
 * given it as `--known` fails only on what's new, as CI's short hunt was until milestone 5's T8.
 * @throws HuntUsageError for a file that isn't a hunt's summary.
 */
export function knownFrom(summary: unknown): Map<number, Set<string>> {
  const seeds = (summary as { failingSeeds?: unknown } | null)?.failingSeeds;
  if (!Array.isArray(seeds))
    throw new HuntUsageError('--known needs a summary the hunt wrote with --json');
  const known = new Map<number, Set<string>>();
  for (const s of seeds as FailingSeed[]) {
    known.set(s.seed, new Set(s.violations.map((v) => v.invariant)));
  }
  return known;
}

/** The violations that make a seed fail: not ignored, and not known for that seed. */
export function failingOf(
  seed: number,
  violations: readonly Found[],
  ignore: readonly string[],
  known: ReadonlyMap<number, ReadonlySet<string>>,
): Found[] {
  const already = known.get(seed);
  return violations.filter(
    (v) => !ignore.includes(v.invariant) && already?.has(v.invariant) !== true,
  );
}

/** The key a mark of `expected` is counted by: its invariant, and the limit it hit. */
const markOf = (l: Limit): string => `${l.invariant}|${l.limit ?? ''}`;

/**
 * The narrowness check (milestone 5, T7): the violations a planted bug's run marked `expected`
 * beyond what the same plan's run without the bug marked, counted by invariant and limit. A limit
 * that marks more with the bug than without it excuses the bug, and is too wide (decision 0022).
 * Counted, not matched by message, since the bug moves what follows it in time.
 *
 * The bug's run and the one without it part ways in time, so only what a bug could bring about
 * counts: a mark on an invariant in `caughtBy`, one the bug is hunted by, either with no limit (a
 * liveness rule's own, as for a dispatcher's bug) or with one of `onTheArea`, the limits that read
 * what an area believed or did. A limit judged on the plant's record alone, such as an obstruction
 * falling inside a train's braking distance, says the same of the world with the bug or without
 * it, wherever the bug put the train. Nor does a train braking late in one run and not the other,
 * or a train the bug had struck standing for good, which liveness marks.
 */
export function excusedBy(
  withBug: readonly Limit[],
  without: readonly Limit[],
  caughtBy: readonly string[],
  onTheArea: readonly string[],
): Limit[] {
  const left = new Map<string, number>();
  for (const l of without) left.set(markOf(l), (left.get(markOf(l)) ?? 0) + 1);
  return withBug.filter((l) => {
    if (!caughtBy.includes(l.invariant)) return false;
    if (l.limit !== undefined && !onTheArea.includes(l.limit)) return false;
    const n = left.get(markOf(l)) ?? 0;
    if (n > 0) left.set(markOf(l), n - 1);
    return n === 0;
  });
}
