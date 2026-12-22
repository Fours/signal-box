// npm run hunt (milestone 4, T5): the railway's scenario on a range of seeds, split across worker
// processes, against dist/ (it builds first). Troupe's `npm run rehearse`, for the railway. It
// prints a line per thousand seeds and a summary, then each failing seed, shrunk, with the line
// that replays it.
//
//   npm run hunt -- --seeds 1..1000                 every core but one, the all mix, contract mode
//   npm run hunt -- --seeds 1..100 --mix railway --mode chaos --determinism-every 10
//   npm run hunt -- --replay '<line>'
//   npm run hunt -- --replay '<line>' --record docs/decisions/data/0021-runs-<date>/<name>.json
//   npm run hunt -- --planted no-conflict-check --mix railway --seeds 1..1000
//   npm run hunt -- --seeds 114,122,300..310 --memory 6 --json r1.json
//
// Options:
//   --seeds a..b             the seeds, both included (default 1..1000), or seeds and ranges by
//                            commas, such as 1..100,250
//   --workers n              worker processes (default the number of cores less one, as many as
//                            fit in --memory)
//   --memory <GB>            what the workers may take together (default half the machine's
//                            memory). Each takes its --worker-heap and 256 MB besides, and the hunt
//                            refuses more workers than fit
//   --worker-heap <MB>       each worker's heap, V8's --max-old-space-size (default 768). A worker
//                            that runs out stops the hunt, naming the seed it was running
//   --mode contract|chaos    the network's mode (default contract)
//   --mix <mix>              the fault mix: all, nodes, network, railway, heavy or lies (default
//                            all)
//   --railway <layout>       the railway: network, on its rush (the default), or little-railway,
//                            whose trains lap (milestone 6, T8), and every line says so
//   --timings site|tight     the railway's timings (default the site's): tight ones have a
//                            shorter authority and a slower field (T8), and every line says so
//   --ignore a,b             invariants whose violations are counted but don't fail a seed
//   --known <file>           a summary an earlier hunt wrote with --json: a seed fails only on an
//                            invariant it doesn't already record that seed failing
//   --determinism-every n    runs every nth seed twice and checks the histories are identical
//   --max-shrink-runs n      the most runs shrinking one failure may take (default 500; 0 prints
//                            each seed's own line, unshrunk)
//   --max-shrinks n          the most failing seeds to shrink, lowest first (default all)
//   --json <file>            also writes the summary there, as JSON, with every failing seed,
//                            what each violation is about, and what its run marked expected
//   --replay <line>          runs one line, in this process, and says whether it reproduced. A
//                            line found with a planted bug or on tight timings, as its version
//                            says, runs with them
//   --record <file>          with --replay, writes the run there for the site to play: its history
//                            trimmed, with samples, and its line (T7). <file> is <name>.json, and
//                            its folder's index.json lists every run recorded there
//   --planted <bug>          plants a bug (T6) and hunts for it: the first seed that breaks an
//                            invariant that catches it, and passes that invariant without it, is
//                            shrunk for that invariant alone, and its line run without the bug.
//                            Every seed whose run with the bug marks a violation expected runs
//                            without it too, as does the shrunk line, and a mark the bug added is
//                            excused: a limit too wide (milestone 5, T7, the narrowness check)
//
// It exits 1 if a seed fails, a seed's two runs differ, a replay doesn't reproduce, or a planted
// bug isn't found or is excused, and 2 for options it can't run with. Each line names the commit it was printed on, as the scenario's
// version (Troupe's 0055), so a line replayed on other code says so.
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { availableParallelism, totalmem } from 'node:os';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  rehearse,
  replay,
  type History,
  type Run,
  type Scenario,
} from '@kylewillett/troupe/rehearsal';
import { loadLayout, loadTimetable, type TimetablePlan } from 'signal-box';
import {
  addTallies,
  expectedReasons,
  isPlantedBug,
  lieTally,
  LIMITS_ON_THE_AREA,
  noticeMsOf,
  PLANTED_BUGS,
  plantedOf,
  plantedRow,
  railwayInvariants,
  railwayNamed,
  railwayScenario,
  RUN_MS,
  timingsOf,
  type LieTally,
  type PlantedBug,
  type RailwayViolation,
} from 'signal-box/rehearsal';
import { recordedEntry, recordRun, type RecordedEntry } from 'signal-box/replay';
import {
  failingOf,
  firstOfEach,
  foundOf,
  HUNT_RAILWAYS,
  HuntUsageError,
  isHuntRailway,
  knownFrom,
  parseHunt,
  limitReplayed,
  scenarioOfLine,
  seedCount,
  takeSeeds,
  WORKER_OVERHEAD_MB,
  excusedBy,
  type FailingSeed,
  type Found,
  type HuntMix,
  type HuntMode,
  type HuntRailway,
  type HuntTimings,
  type HuntSettings,
  type Limit,
  type SeedCursor,
  type SeedRange,
} from './hunt-args.ts';

const read = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));
/** The timetable each railway is hunted on. */
const TIMETABLES: Readonly<Record<HuntRailway, string>> = {
  network: 'network-rush',
  'little-railway': 'little-railway',
};
const timetableOf = (railway: HuntRailway): TimetablePlan =>
  loadTimetable(
    read(`../timetables/${TIMETABLES[railway]}.json`),
    loadLayout(read(`../layouts/${railway}.json`)),
  );

/** The commit under test, so a line names the code that printed it. */
function commit(): string | undefined {
  try {
    const hash = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      encoding: 'utf8',
    }).trim();
    return dirty === '' ? hash : `${hash}+changes`;
  } catch {
    return undefined;
  }
}

/** What else a hunt's scenario may run with: a planted bug, samples, and its timings. */
interface ScenarioExtras {
  readonly planted?: PlantedBug | undefined;
  readonly samples?: boolean;
  readonly timings?: HuntTimings;
}

function scenarioOf(
  timetable: TimetablePlan,
  mode: HuntMode,
  mix: HuntMix | undefined,
  version: string | undefined,
  { planted, samples = false, timings = 'site' }: ScenarioExtras = {},
) {
  return railwayScenario({
    layout: timetable.layout,
    timetable,
    mode,
    ...(samples ? { samples } : {}),
    ...(mix === undefined ? {} : { mix }),
    ...(version === undefined ? {} : { version }),
    ...(planted === undefined ? {} : { planted }),
    ...(timings === 'site' ? {} : { timings }),
  });
}

/** How many seeds the summary names for each reason a violation was expected. */
const EXPECTED_SEEDS = 10;

/** Every invariant's name, and `stall`, for shrinking a planted bug's run for one alone. */
const INVARIANT_NAMES = [...railwayInvariants(timetableOf('network')).map((i) => i.name), 'stall'];

/** The bug `--planted` names. @throws HuntUsageError for one there isn't. */
function plantedBug(name: string | undefined): PlantedBug | undefined {
  if (name === undefined) return undefined;
  if (!isPlantedBug(name)) {
    throw new HuntUsageError(`--planted must be one of ${PLANTED_BUGS.join(', ')}, got ${name}`);
  }
  return name;
}

/** A history's digest, entry by entry, since a whole one can pass V8's longest string. */
function digest(history: History): string {
  const hash = createHash('sha256');
  for (const entry of history) hash.update(JSON.stringify(entry)).update('\n');
  return hash.digest('hex');
}

/** One seed's run, as a worker reports it. */
interface SeedRun {
  readonly seed: number;
  readonly faults: number;
  readonly violations: readonly Found[];
  /** How many violations were expected: a stated limit, not a bug. */
  readonly expected: number;
  /** With violations: every one its run marked expected, for the summary's failing seeds. */
  readonly limits?: readonly Limit[];
  /** Its own replay line, unshrunk. */
  readonly line: string | undefined;
  readonly deterministic?: boolean;
  readonly runs: number;
  /**
   * With a bug planted: the invariants that catch it that this run broke and the same seed's run
   * without it didn't, gravest first.
   */
  readonly counted?: readonly string[];
  /** With a bug planted: the marks of `expected` its run made that the run without it didn't. */
  readonly excused?: readonly Limit[];
  /** Its lies, counted by kind (T8). */
  readonly lies: LieTally;
  /** Each reason its run gave for a violation it expected, as `invariant: reason`, once each. */
  readonly reasons: readonly string[];
}

/** A failing seed, shrunk. */
interface Shrunk {
  readonly seed: number;
  readonly invariant: string;
  readonly message: string;
  readonly faults: number;
  readonly shrunkTo: number;
  readonly untilMs: number;
  readonly runs: number;
  readonly line: string;
  /** With a bug planted: what the shrunk line's run found without it. */
  readonly without?: readonly Found[];
  /** With a bug planted: the marks of `expected` the shrunk line's run made that without it didn't. */
  readonly excused?: readonly Limit[];
}

/** A seed, or a shrunk line, whose run with the bug planted marked what it didn't without. */
interface ExcusedSeed {
  readonly seed: number;
  /** Whether it was the shrunk line's run, not the seed's own. */
  readonly shrunk: boolean;
  readonly marks: readonly Limit[];
}

type ToWorker =
  | { readonly t: 'batch'; readonly from: number; readonly count: number }
  | { readonly t: 'shrink'; readonly seed: number; readonly ignore: readonly string[] }
  | { readonly t: 'exit' };

type FromWorker =
  | { readonly t: 'seed'; readonly run: SeedRun }
  | { readonly t: 'batched' }
  | { readonly t: 'shrunk'; readonly shrunk: Shrunk | undefined };

// Signal Box's invariants say what each violation is about, beside what Troupe's carry.
const found = (run: Run): Found[] => run.violations.map((v) => foundOf(v as Found));
const limitsOf = (run: Run): Limit[] =>
  run.expected.map((v) => {
    const { limit } = v as { limit?: string };
    return {
      ...foundOf(v),
      why: v.expected ?? '',
      ...(limit === undefined ? {} : { limit }),
    };
  });

/**
 * Each reason a run gave for a violation it expected, as `invariant: reason`, once each. One with
 * no reason of its own is an overlap Troupe set apart, since the run's clocks went past the
 * lease's margin and the journal held (its 0059): `pastTheMargin`.
 */
const reasonsOf = (run: Run): string[] => [
  ...new Set(
    run.expected.flatMap((v) =>
      v.expected === undefined
        ? [`${v.invariant}: pastTheMargin`]
        : expectedReasons(v as RailwayViolation).map((r) => `${v.invariant}: ${r}`),
    ),
  ),
];

/**
 * One seed's run, and if `twice`, its second. Its marks of `expected` are kept with violations,
 * or with `marks` always, for the narrowness check.
 */
async function runSeed(
  s: Scenario,
  seed: number,
  twice: boolean,
  count: (history: History) => LieTally,
  marks = false,
): Promise<SeedRun> {
  const attempt = async (): Promise<{ run: Run | undefined; violations: Found[] }> => {
    try {
      const run = await s.run({ seed });
      return { run, violations: found(run) };
    } catch (error) {
      if (error instanceof Error && error.name === 'StallError') {
        return {
          run: undefined,
          violations: [{ invariant: 'stall', message: error.message, time: 0 }],
        };
      }
      throw error;
    }
  };
  const first = await attempt();
  const violations = firstOfEach(first.violations);
  const result = {
    seed,
    faults: first.run?.plan.length ?? s.plan(seed).length,
    violations,
    expected: first.run?.expected.length ?? 0,
    ...((violations.length > 0 || marks) && first.run !== undefined
      ? { limits: limitsOf(first.run) }
      : {}),
    line: first.run?.replay,
    lies: first.run === undefined ? {} : count(first.run.history),
    reasons: first.run === undefined ? [] : reasonsOf(first.run),
  };
  if (!twice) return { ...result, runs: 1 };
  // Hashed as it goes, so the first history is gone before the second is made.
  const was =
    first.run === undefined ? JSON.stringify(first.violations) : digest(first.run.history);
  first.run = undefined;
  const second = await attempt();
  const now =
    second.run === undefined ? JSON.stringify(second.violations) : digest(second.run.history);
  return { ...result, deterministic: was === now, runs: 2 };
}

/** What a run found and marked expected, or the stall it ended in. */
async function outcomeOf(
  s: Scenario,
  opts: Parameters<Scenario['run']>[0],
): Promise<{ violations: Found[]; limits: Limit[] }> {
  try {
    const run = await s.run(opts);
    return { violations: found(run), limits: limitsOf(run) };
  } catch (error) {
    if (error instanceof Error && error.name === 'StallError') {
      return { violations: [{ invariant: 'stall', message: error.message, time: 0 }], limits: [] };
    }
    throw error;
  }
}

/**
 * The invariants that catch a planted bug that a seed's run broke and its run without the bug
 * didn't, on the same plan, gravest first; and the marks of `expected` the bug's run made that the
 * run without it didn't (the narrowness check). Only run without the bug where the bug's run broke
 * one, or marked one.
 */
async function countedOf(bug: PlantedBug, run: SeedRun, baseline: Scenario): Promise<SeedRun> {
  const broke = plantedRow(bug).caughtBy.filter((name) =>
    run.violations.some((v) => v.invariant === name),
  );
  const marked = run.limits ?? [];
  if (broke.length === 0 && marked.length === 0) return { ...run, counted: [], excused: [] };
  const without = await outcomeOf(baseline, { seed: run.seed });
  const counted = broke.filter((name) => !without.violations.some((v) => v.invariant === name));
  const excused = excusedBy(marked, without.limits, plantedRow(bug).caughtBy, LIMITS_ON_THE_AREA);
  return { ...run, counted, excused, runs: run.runs + 1 };
}

async function shrinkSeed(
  s: Scenario,
  seed: number,
  ignore: readonly string[],
  maxShrinkRuns: number,
  baseline: Scenario | undefined,
  caughtBy: readonly string[] = [],
): Promise<Shrunk | undefined> {
  const report = await rehearse(s, { seeds: { from: seed, count: 1 }, ignore, maxShrinkRuns });
  const failure = report.failures[0];
  if (failure === undefined) return undefined;
  const without =
    baseline === undefined ? undefined : await outcomeOf(baseline, { replay: failure.replay });
  // The shrunk line's own marks, with the bug, for the narrowness check.
  const withBug =
    baseline === undefined ? undefined : await outcomeOf(s, { replay: failure.replay });
  return {
    seed,
    invariant: failure.invariant,
    message: failure.shrunk.violation.message,
    faults: failure.plan.length,
    shrunkTo: failure.shrunk.plan.length,
    untilMs: failure.shrunk.untilMs,
    runs: report.runs + (without === undefined ? 0 : 2),
    line: failure.replay,
    ...(without === undefined || withBug === undefined
      ? {}
      : {
          without: firstOfEach(without.violations),
          excused: excusedBy(withBug.limits, without.limits, caughtBy, LIMITS_ON_THE_AREA),
        }),
  };
}

// ---- a worker ----

async function worker(settings: HuntSettings, version: string | undefined): Promise<void> {
  const bug = plantedBug(settings.planted);
  const { timings } = settings;
  const timetable = timetableOf(settings.railway);
  const s = scenarioOf(timetable, settings.mode, settings.mix, version, { planted: bug, timings });
  const count = lieTally(timetable.layout, {
    noticeMs: noticeMsOf(timings),
    ...(bug === undefined ? {} : { planted: bug }),
  });
  // The same scenario with no bug planted, whose runs a planted bug's must differ from.
  const baseline =
    bug === undefined
      ? undefined
      : scenarioOf(timetable, settings.mode, settings.mix, version, { timings });
  const send = (msg: FromWorker): void => {
    process.send?.(msg);
  };
  // A worker whose main process has gone would wait for ever, holding its memory.
  process.on('disconnect', () => process.exit(0));
  const queue: ToWorker[] = [];
  let wake: (() => void) | undefined;
  process.on('message', (msg: ToWorker) => {
    queue.push(msg);
    wake?.();
  });
  for (;;) {
    const msg = queue.shift();
    if (msg === undefined) {
      await new Promise<void>((done) => (wake = done));
      wake = undefined;
      continue;
    }
    if (msg.t === 'exit') process.exit(0);
    if (msg.t === 'batch') {
      for (let seed = msg.from; seed < msg.from + msg.count; seed++) {
        const twice = settings.determinismEvery > 0 && seed % settings.determinismEvery === 0;
        const run = await runSeed(s, seed, twice, count, bug !== undefined);
        send({
          t: 'seed',
          run:
            bug === undefined || baseline === undefined ? run : await countedOf(bug, run, baseline),
        });
      }
      send({ t: 'batched' });
    } else {
      send({
        t: 'shrunk',
        shrunk: await shrinkSeed(
          s,
          msg.seed,
          msg.ignore,
          settings.maxShrinkRuns,
          baseline,
          bug === undefined ? [] : plantedRow(bug).caughtBy,
        ),
      });
    }
  }
}

// ---- the main process ----

const thousands = (n: number): string => Math.round(n).toLocaleString('en-US');
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

interface Summary {
  readonly version: string | undefined;
  readonly mode: HuntMode;
  readonly mix: HuntMix;
  /** The railway, when it isn't the network. */
  readonly railway?: HuntRailway;
  /** The timings, when they aren't the site's. */
  readonly timings?: HuntTimings;
  /** The seeds run: one range, or several. */
  readonly seeds: SeedRange | readonly SeedRange[];
  readonly ran: number;
  readonly runs: number;
  readonly ms: number;
  readonly workers: number;
  /** Each worker's heap, in MB. */
  readonly workerHeapMb: number;
  readonly node: string;
  readonly faults: number;
  /** How many seeds each invariant found a violation in, ignored and known ones included. */
  readonly violated: Record<string, number>;
  /** How many seeds failed: violations neither ignored nor known. */
  readonly failed: number;
  readonly expected: number;
  readonly checkedTwice: number;
  /** Seeds with a violation expected for each reason, as `invariant: reason` (T8). */
  readonly expectedBy: Record<string, number>;
  /**
   * The first seeds, lowest first, with a violation expected for each reason, at most
   * `EXPECTED_SEEDS` of them: where to find a run that hit a limit, to record it (T9).
   */
  readonly expectedSeeds: Record<string, number[]>;
  /** Every seed's lies, counted by kind (T8). */
  readonly lies: LieTally;
  /** Seeds with a lie that hid something while a node fault was under way (open question 8). */
  readonly liesUnderNodeFaults: number;
  readonly nondeterministic: number[];
  readonly shrunk: Shrunk[];
  /** Every seed with a violation, ignored and known ones included: the first of each invariant. */
  readonly failingSeeds: FailingSeed[];
  /**
   * With a bug planted: the bug, and the lowest seed found, shrunk, whose line doesn't break its
   * invariant without the bug, or null if none was; and every seed, or shrunk line, whose run with
   * the bug marked `expected` what it didn't without (the narrowness check).
   */
  readonly planted?: {
    readonly bug: PlantedBug;
    readonly found: Shrunk | null;
    readonly excused: readonly ExcusedSeed[];
  };
}

/** A shrunk planted bug's run that still breaks its invariant without the bug proves nothing. */
const foundWithout = (s: Shrunk): boolean =>
  s.without !== undefined && !s.without.some((v) => v.invariant === s.invariant);

async function main(settings: HuntSettings, version: string | undefined): Promise<number> {
  const bug = plantedBug(settings.planted);
  const known =
    settings.known === undefined
      ? new Map<number, Set<string>>()
      : knownFrom(JSON.parse(readFileSync(settings.known, 'utf8')));
  const total = seedCount(settings.seeds);
  const started = performance.now();
  // A planted bug's hunt stops at the first seed that finds it, so it hands out one at a time.
  const batch =
    bug === undefined ? Math.max(1, Math.min(20, Math.ceil(total / settings.workers / 4))) : 1;
  let cursor: SeedCursor = { range: 0, next: settings.seeds[0]?.from ?? 0 };
  let ran = 0;
  let runs = 0;
  let faults = 0;
  let expected = 0;
  let checkedTwice = 0;
  const expectedBy: Record<string, number> = {};
  const expectedSeeds: Record<string, number[]> = {};
  let lies: LieTally = {};
  let liesUnderNodeFaults = 0;
  const violated: Record<string, number> = {};
  const nondeterministic: number[] = [];
  const failingSeeds: FailingSeed[] = [];
  /** Seeds that fail, with what's ignored or known for each, for shrinking. */
  const failed = new Map<number, Found[]>();
  /** With a bug planted: the invariant each failing seed is shrunk for, the gravest it counted. */
  const shrinkFor = new Map<number, string>();
  /** With a bug planted: each seed whose run marked `expected` what the run without it didn't. */
  const excused: ExcusedSeed[] = [];
  let printed = 0;

  const children: ChildProcess[] = [];
  const idle: ChildProcess[] = [];
  let busy = 0;
  let finish: (() => void) | undefined;
  /** What each worker is running, so one that dies can be named by its seed. */
  const running = new Map<ChildProcess, { next: number; shrinking: boolean }>();
  /** Seeds shrunk already, in an earlier round. */
  const shrunkSeeds = new Set<number>();
  /** With a bug planted, a round ends at a failing seed, until one is found that holds up. */
  const unshrunk = () => [...failed.keys()].filter((seed) => !shrunkSeeds.has(seed));
  const handOut = (child: ChildProcess): void => {
    const taken =
      bug !== undefined && unshrunk().length > 0
        ? undefined
        : takeSeeds(settings.seeds, cursor, batch);
    if (taken === undefined) {
      running.delete(child);
      idle.push(child);
      if (busy === 0) finish?.();
      return;
    }
    child.send({ t: 'batch', from: taken.from, count: taken.count } satisfies ToWorker);
    running.set(child, { next: taken.from, shrinking: false });
    cursor = taken.cursor;
    busy++;
  };
  const shrinkers = new Map<ChildProcess, (shrunk: Shrunk | undefined) => void>();
  const onMessage = (child: ChildProcess, msg: FromWorker): void => {
    if (msg.t === 'batched') {
      busy--;
      handOut(child);
      return;
    }
    if (msg.t === 'shrunk') {
      shrinkers.get(child)?.(msg.shrunk);
      return;
    }
    const { run } = msg;
    running.set(child, { next: run.seed + 1, shrinking: false });
    ran++;
    runs += run.runs;
    faults += run.faults;
    if (run.expected > 0) expected++;
    for (const r of run.reasons) {
      expectedBy[r] = (expectedBy[r] ?? 0) + 1;
      (expectedSeeds[r] ??= []).push(run.seed);
    }
    lies = addTallies(lies, run.lies);
    if (Object.values(run.lies).some((n) => n.underNodeFault > 0)) liesUnderNodeFaults++;
    if (run.deterministic !== undefined) checkedTwice++;
    if (run.deterministic === false) nondeterministic.push(run.seed);
    for (const v of run.violations) violated[v.invariant] = (violated[v.invariant] ?? 0) + 1;
    if (run.violations.length > 0) {
      failingSeeds.push({
        seed: run.seed,
        violations: run.violations,
        ...(run.limits === undefined || run.limits.length === 0 ? {} : { expected: run.limits }),
      });
    }
    if (run.excused !== undefined && run.excused.length > 0) {
      excused.push({ seed: run.seed, shrunk: false, marks: run.excused });
    }
    const [counted] = run.counted ?? [];
    if (bug !== undefined) {
      if (counted !== undefined) {
        failed.set(
          run.seed,
          run.violations.filter((v) => v.invariant === counted),
        );
        shrinkFor.set(run.seed, counted);
      }
    } else if (failingOf(run.seed, run.violations, settings.ignore, known).length > 0) {
      failed.set(run.seed, [...run.violations]);
    }
    while (Math.floor(ran / 1000) > printed) {
      printed++;
      const elapsed = performance.now() - started;
      console.log(
        `  ${thousands(printed * 1000)} seeds in ${seconds(elapsed)}, ${(runs / (elapsed / 1000)).toFixed(1)} runs/s, ${String(failed.size)} failing`,
      );
    }
  };
  const args = ['--worker', ...process.argv.slice(2)];
  const workers = Math.min(settings.workers, Math.ceil(total / batch));
  const heap = settings.workerHeapMb;
  console.log(
    `${thousands(total)} seeds on ${String(workers)} workers, each with a ${String(heap)} MB heap: at most ${((workers * (heap + WORKER_OVERHEAD_MB)) / 1024).toFixed(1)} GB of ${(settings.memoryMb / 1024).toFixed(1)} GB`,
  );
  let ending = false;
  for (let i = 0; i < workers; i++) {
    const child = fork(import.meta.filename, args, {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      // A cap on each worker's heap, so V8 collects before a hunt takes the machine's memory.
      execArgv: [...process.execArgv, `--max-old-space-size=${String(heap)}`],
    });
    child.on('message', (msg: FromWorker) => {
      onMessage(child, msg);
    });
    child.on('exit', (code, signal) => {
      if (ending || code === 0) return;
      const at = running.get(child);
      const what =
        at === undefined
          ? ''
          : ` ${at.shrinking ? 'shrinking' : 'running'} seed ${String(at.next)}`;
      console.error(
        `hunt: a worker died${what}, ${signal === null ? `with code ${String(code)}` : `on ${signal}`}. V8 aborts a process out of heap: if it says so above, try again with more than --worker-heap ${String(heap)}`,
      );
      for (const other of children) other.kill();
      process.exit(2);
    });
    children.push(child);
  }
  idle.push(...children);
  const shrunk: Shrunk[] = [];
  // In rounds: hand out seeds, then shrink what failed. With a bug planted, a round stops at the
  // first seed that counts, and the hunt goes on from there if its shrunk line breaks the same
  // invariant without the bug too: shrinking can land on a failure the code has anyway, as the
  // lies mix has until T8 fixes them (milestone 5, T7). Without one, there's one round.
  for (;;) {
    await new Promise<void>((done) => {
      finish = done;
      const ready = idle.splice(0);
      for (const child of ready) handOut(child);
      if (busy === 0) done();
    });

    // Shrink the failing seeds, lowest first, across the workers.
    const toShrink =
      settings.maxShrinkRuns === 0
        ? []
        : unshrunk()
            .sort((a, b) => a - b)
            .slice(0, settings.maxShrinks);
    for (const seed of unshrunk()) shrunkSeeds.add(seed);
    await shrinkAll(toShrink);
    const exhausted = takeSeeds(settings.seeds, cursor, 1) === undefined;
    if (bug === undefined || shrunk.some(foundWithout) || exhausted) break;
  }

  async function shrinkAll(toShrink: number[]): Promise<void> {
    await Promise.all(
      children.map(async (child) => {
        for (;;) {
          const seed = toShrink.shift();
          if (seed === undefined) return;
          // Shrunk for its first invariant that's neither ignored nor known for it, or with a bug
          // planted, for the gravest one it counted alone.
          const only = shrinkFor.get(seed);
          const ignore =
            only === undefined
              ? [...settings.ignore, ...(known.get(seed) ?? [])]
              : INVARIANT_NAMES.filter((name) => name !== only);
          const result = await new Promise<Shrunk | undefined>((done) => {
            shrinkers.set(child, done);
            running.set(child, { next: seed, shrinking: true });
            child.send({ t: 'shrink', seed, ignore } satisfies ToWorker);
          });
          if (result === undefined) {
            console.log(
              `✗ seed ${String(seed)} failed once, and not again when shrunk: it isn't deterministic`,
            );
            nondeterministic.push(seed);
          } else {
            runs += result.runs;
            shrunk.push(result);
          }
        }
      }),
    );
  }
  ending = true;
  for (const child of children) child.send({ t: 'exit' } satisfies ToWorker);
  shrunk.sort((a, b) => a.seed - b.seed);
  failingSeeds.sort((a, b) => a.seed - b.seed);
  for (const s of shrunk) {
    if (s.excused !== undefined && s.excused.length > 0) {
      excused.push({ seed: s.seed, shrunk: true, marks: s.excused });
    }
  }
  excused.sort((a, b) => a.seed - b.seed || Number(a.shrunk) - Number(b.shrunk));

  const ms = Math.round(performance.now() - started);
  const summary: Summary = {
    version,
    mode: settings.mode,
    mix: settings.mix,
    ...(settings.railway === 'network' ? {} : { railway: settings.railway }),
    ...(settings.timings === 'site' ? {} : { timings: settings.timings }),
    seeds: settings.seeds.length === 1 ? (settings.seeds[0] as SeedRange) : settings.seeds,
    ran,
    runs,
    ms,
    workers: children.length,
    workerHeapMb: heap,
    node: process.version,
    faults,
    violated,
    failed: failed.size,
    expected,
    checkedTwice,
    expectedBy: Object.fromEntries(
      Object.entries(expectedBy).sort(([a], [b]) => a.localeCompare(b)),
    ),
    expectedSeeds: Object.fromEntries(
      Object.entries(expectedSeeds)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([r, seeds]) => [r, seeds.sort((a, b) => a - b).slice(0, EXPECTED_SEEDS)]),
    ),
    lies,
    liesUnderNodeFaults,
    nondeterministic: [...new Set(nondeterministic)].sort((a, b) => a - b),
    shrunk,
    failingSeeds,
    ...(bug === undefined
      ? {}
      : { planted: { bug, found: shrunk.find(foundWithout) ?? null, excused } }),
  };
  report(summary, settings, failed);
  if (settings.json !== undefined)
    writeFileSync(settings.json, `${JSON.stringify(summary, null, 2)}\n`);
  if (summary.planted !== undefined) {
    return summary.planted.found === null || summary.planted.excused.length > 0 ? 1 : 0;
  }
  return failed.size > 0 || summary.nondeterministic.length > 0 ? 1 : 0;
}

/** How many failing seeds to print a line for, beyond those shrunk. */
const PRINTED_SEEDS = 20;

function report(
  summary: Summary,
  settings: HuntSettings,
  failed: ReadonlyMap<number, Found[]>,
): void {
  console.log('');
  for (const s of summary.shrunk) {
    console.log(`✗ seed ${String(s.seed)}: ${s.invariant}: ${s.message}`);
    console.log(
      `  shrunk from ${String(s.faults)} faults to ${String(s.shrunkTo)} in ${String(s.runs)} runs${s.untilMs < RUN_MS ? `, ending at ${seconds(s.untilMs)}` : ''}`,
    );
    console.log(`  replay: npm run hunt -- --replay '${s.line}'`);
    if (s.without !== undefined) {
      const left = s.without.map((v) => `${v.invariant}: ${v.message}`).join('; ');
      console.log(`  without the bug: ${left === '' ? 'clean' : left}`);
    }
  }
  const unshrunk = [...failed.keys()]
    .sort((a, b) => a - b)
    .filter((seed) => !summary.shrunk.some((s) => s.seed === seed));
  for (const seed of unshrunk.slice(0, PRINTED_SEEDS)) {
    const v = failingOf(seed, failed.get(seed) ?? [], settings.ignore, new Map())[0];
    console.log(
      `✗ seed ${String(seed)}: ${String(v?.invariant)} at ${seconds(v?.time ?? 0)}: ${String(v?.message)}`,
    );
  }
  if (unshrunk.length > PRINTED_SEEDS) {
    console.log(
      `  and ${thousands(unshrunk.length - PRINTED_SEEDS)} more failing seeds${settings.json === undefined ? '' : `, in ${settings.json}`}`,
    );
  }
  if (failed.size > 0) console.log('');
  const counts = Object.entries(summary.violated)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, n]) => `${name} ${String(n)}`)
    .join(', ');
  console.log(
    `${thousands(summary.ran)} seeds in ${summary.mode} mode on the ${summary.mix} mix${summary.railway === undefined ? '' : `, on ${summary.railway}`}${summary.timings === undefined ? '' : `, on ${summary.timings} timings`}: ${thousands(summary.runs)} runs in ${seconds(summary.ms)} on ${String(summary.workers)} workers, Node ${summary.node}${summary.version === undefined ? '' : `, at ${summary.version}`}`,
  );
  console.log(
    `  ${thousands(summary.faults)} faults; seeds with violations: ${counts === '' ? 'none' : counts}`,
  );
  const { planted } = summary;
  if (planted === undefined) {
    console.log(
      `  ${thousands(summary.failed)} seeds failing${settings.known === undefined ? '' : `, beyond what ${settings.known} knows`}`,
    );
  } else if (planted.found === null) {
    console.log(
      `  ✗ ${planted.bug} not found, by ${plantedRow(planted.bug).caughtBy.join(' or ')}`,
    );
  } else {
    console.log(
      `  ✓ ${planted.bug} found at seed ${String(planted.found.seed)} by ${planted.found.invariant}, shrunk to ${String(planted.found.shrunkTo)} faults`,
    );
  }
  if (planted !== undefined) {
    console.log(
      planted.excused.length === 0
        ? `  ✓ nothing the bug broke was marked expected`
        : `  ✗ marked expected with the bug, not without it, in ${String(planted.excused.length)} runs:`,
    );
    for (const e of planted.excused) {
      for (const m of e.marks) {
        console.log(
          `    seed ${String(e.seed)}${e.shrunk ? ', shrunk' : ''}: ${m.invariant}${m.limit === undefined ? '' : ` (${m.limit})`}: ${m.message}`,
        );
      }
    }
  }
  if (settings.ignore.length > 0) console.log(`  ignored: ${settings.ignore.join(', ')}`);
  for (const [kind, n] of Object.entries(summary.lies)) {
    const beyond = Object.entries(n.beyond)
      .map(([limit, k]) => `${limit} ${thousands(k)}`)
      .join(', ');
    console.log(
      `  ${kind}: ${thousands(n.drawn)} drawn, ${thousands(n.hid)} hid something, ${thousands(n.noticed)} noticed, ${beyond === '' ? 'none' : beyond} beyond, ${thousands(n.unnoticed)} unnoticed, ${thousands(n.underNodeFault)} under a node fault`,
    );
  }
  if (Object.keys(summary.lies).length > 0) {
    console.log(
      `  ${thousands(summary.liesUnderNodeFaults)} seeds with a lie hiding something under a node fault`,
    );
  }
  if (summary.expected > 0)
    console.log(
      `  ${thousands(summary.expected)} seeds with violations expected, as stated limits`,
    );
  if (summary.checkedTwice > 0) {
    console.log(
      summary.nondeterministic.length === 0
        ? `  ${thousands(summary.checkedTwice)} seeds run twice, every history identical`
        : `  ✗ seeds that didn't repeat: ${summary.nondeterministic.join(', ')}`,
    );
  }
}

/** Writes a replay's run where `--record` says, and lists it in its folder's index.json. */
function record(
  file: string,
  line: string,
  version: string | undefined,
  planted: PlantedBug | undefined,
  result: Awaited<ReturnType<typeof replay>>,
  asLimit: { readonly limit: string; readonly why: string } | undefined,
): void {
  if (result.run === undefined)
    throw new HuntUsageError(`The run stalled, so there's nothing to record: ${result.message}`);
  const run = recordRun({
    name: basename(file, '.json'),
    line,
    code: version ?? 'unknown',
    bug: planted ?? null,
    reproduced: result.reproduced || asLimit !== undefined,
    message:
      asLimit === undefined
        ? result.message
        : `reproduced, as the stated limit ${asLimit.limit}: ${asLimit.why}`,
    history: result.run.history,
  });
  writeFileSync(file, `${JSON.stringify(run)}\n`);
  const index = join(dirname(file), 'index.json');
  const listed = existsSync(index)
    ? (JSON.parse(readFileSync(index, 'utf8')) as RecordedEntry[])
    : [];
  const entries = [...listed.filter((e) => e.name !== run.name), recordedEntry(run)].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  writeFileSync(index, `${JSON.stringify(entries, null, 2)}\n`);
  console.log(`recorded ${run.name}: ${String(run.history.length)} entries, to ${file}`);
}

async function replayLine(
  line: string,
  version: string | undefined,
  recordTo: string | undefined,
): Promise<number> {
  const { mode, scenarioVersion, violation } = scenarioOfLine(line);
  // A line found with a planted bug, on tight timings or on another railway replays with them: its
  // version names them.
  let planted: PlantedBug | undefined;
  let timings: HuntTimings;
  try {
    planted = plantedOf(scenarioVersion);
    timings = timingsOf(scenarioVersion);
  } catch (error) {
    throw new HuntUsageError(error instanceof Error ? error.message : String(error));
  }
  const railway = railwayNamed(scenarioVersion);
  if (!isHuntRailway(railway)) {
    throw new HuntUsageError(
      `The line was found on ${railway}, and the hunt runs ${HUNT_RAILWAYS.join(' and ')}`,
    );
  }
  if (railway !== 'network') console.log(`on ${railway}, as the line was found`);
  if (planted !== undefined) console.log(`with ${planted} planted, as the line was found`);
  if (timings !== 'site') console.log(`on ${timings} timings, as the line was found`);
  // With every kind of fault the world has, the lies among them, so any line replays: `heavy`
  // declares them all. A replay runs the line's plan, and draws nothing, so the mix changes
  // nothing else.
  const recording = recordTo !== undefined;
  const result = await replay(
    scenarioOf(timetableOf(railway), mode, 'heavy', version, {
      planted,
      samples: recording,
      timings,
    }),
    line,
  );
  const plan = result.run?.plan;
  console.log(
    `seed ${String(result.run?.seed ?? '?')} in ${mode} mode${plan === undefined ? '' : `, ${String(plan.length)} faults: ${JSON.stringify(plan)}`}`,
  );
  console.log(`${result.reproduced ? '✓' : '✗'} ${result.message}`);
  // A line found to show a limit reproduces when its violation happens, marked as that limit.
  const asLimit = result.reproduced
    ? undefined
    : limitReplayed(violation, result.run?.expected ?? []);
  if (asLimit !== undefined) {
    console.log(
      `✓ but its violation happened, as the stated limit ${asLimit.limit}: ${asLimit.why}`,
    );
  }
  if (recordTo !== undefined) record(recordTo, line, version, planted, result, asLimit);
  return result.reproduced || asLimit !== undefined ? 0 : 1;
}

try {
  const settings = parseHunt(process.argv.slice(2), {
    cores: availableParallelism(),
    memoryMb: Math.floor(totalmem() / 1024 / 1024),
  });
  const version = commit();
  if (settings.worker) await worker(settings, version);
  else if (settings.replay !== undefined)
    process.exitCode = await replayLine(settings.replay, version, settings.record);
  else process.exitCode = await main(settings, version);
} catch (error) {
  if (!(error instanceof HuntUsageError)) throw error;
  console.error(`hunt: ${error.message}`);
  process.exitCode = 2;
}
