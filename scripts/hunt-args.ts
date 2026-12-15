// The pure parts of `npm run hunt` (scripts/hunt.ts), kept apart so the tests can reach them
// without a build: its options, the network mode a replay line was recorded in, the failures a
// summary already knows, and what counts as a seed failing.

/** The mixes, as `src/rehearsal/mixes.ts` names them: repeated here so this file needs no build. */
export const HUNT_MIXES = ['all', 'nodes', 'network', 'railway', 'heavy'] as const;
export type HuntMix = (typeof HUNT_MIXES)[number];
export type HuntMode = 'contract' | 'chaos';

export interface HuntSettings {
  readonly from: number;
  readonly to: number;
  readonly workers: number;
  readonly mode: HuntMode;
  readonly mix: HuntMix;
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
  '--mode',
  '--mix',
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
 * The hunt's settings from its command line.
 * @throws HuntUsageError for an option it doesn't know, or a value it can't use.
 */
export function parseHunt(argv: readonly string[], cores: number): HuntSettings {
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
  const seeds = value('--seeds') ?? '1..1000';
  const match = /^(\d+)\.\.(\d+)$/.exec(seeds);
  if (match === null) return fail(`--seeds must be a..b, got ${seeds}`);
  const from = Number(match[1]);
  const to = Number(match[2]);
  if (to < from) fail(`--seeds must run upwards, got ${seeds}`);
  const mode = value('--mode') ?? 'contract';
  if (mode !== 'contract' && mode !== 'chaos')
    fail(`--mode must be contract or chaos, got ${mode}`);
  const mix = value('--mix') ?? 'all';
  if (!(HUNT_MIXES as readonly string[]).includes(mix)) {
    fail(`--mix must be one of ${HUNT_MIXES.join(', ')}, got ${mix}`);
  }
  const ignore = value('--ignore');
  const record = value('--record');
  if (record !== undefined && value('--replay') === undefined) fail('--record needs --replay');
  if (record !== undefined && !/(^|\/)[a-z0-9][a-z0-9-]*\.json$/.test(record)) {
    fail(`--record writes <name>.json, the name in lower case, digits and dashes, got ${record}`);
  }
  return {
    from,
    to,
    workers: int('--workers', Math.max(1, cores - 1), 1),
    mode: mode as HuntMode,
    mix: mix as HuntMix,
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

/** What a replay line says of the scenario that recorded it. */
export interface LineScenario {
  /** The network's mode, which the scenario that replays it must share. */
  readonly mode: HuntMode;
  /** The scenario's version, which names a planted bug as `+planted=<bug>`, if it gave one. */
  readonly scenarioVersion: string | undefined;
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
  const { mode, scenarioVersion } = (decoded ?? {}) as {
    mode?: unknown;
    scenarioVersion?: unknown;
  };
  if (mode !== 'contract' && mode !== 'chaos') {
    throw new HuntUsageError('--replay needs a replay line, and this one names no network mode');
  }
  return {
    mode,
    scenarioVersion: typeof scenarioVersion === 'string' ? scenarioVersion : undefined,
  };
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
}

/** A seed whose run found violations: the first of each invariant, in the order found. */
export interface FailingSeed {
  readonly seed: number;
  readonly violations: readonly Found[];
}

/** The first violation of each invariant, in the order found. */
export function firstOfEach(violations: readonly Found[]): Found[] {
  const seen = new Set<string>();
  return violations
    .filter((v) => !seen.has(v.invariant) && seen.add(v.invariant))
    .map(({ invariant, message, time }) => ({ invariant, message, time }));
}

/**
 * The invariants a summary from an earlier hunt (`--json`) records each seed failing, so a hunt
 * given it as `--known` fails only on what's new. Until T8 fixes them, CI's short hunt knows what
 * the first hunt found.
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
