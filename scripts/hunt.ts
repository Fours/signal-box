// npm run hunt (milestone 4, T5): the railway's scenario on a range of seeds, split across worker
// processes, against dist/ (it builds first). Troupe's `npm run rehearse`, for the railway. It
// prints a line per thousand seeds and a summary, then each failing seed, shrunk, with the line
// that replays it.
//
//   npm run hunt -- --seeds 1..1000                 every core but one, the all mix, contract mode
//   npm run hunt -- --seeds 1..100 --mix railway --mode chaos --determinism-every 10
//   npm run hunt -- --replay '<line>'
//
// Options:
//   --seeds a..b             the seeds, both included (default 1..1000)
//   --workers n              worker processes (default the number of cores less one)
//   --mode contract|chaos    the network's mode (default contract)
//   --mix <mix>              the fault mix: all, nodes, network, railway or heavy (default all)
//   --ignore a,b             invariants whose violations are counted but don't fail a seed
//   --known <file>           a summary an earlier hunt wrote with --json: a seed fails only on an
//                            invariant it doesn't already record that seed failing
//   --determinism-every n    runs every nth seed twice and checks the histories are identical
//   --max-shrink-runs n      the most runs shrinking one failure may take (default 500; 0 prints
//                            each seed's own line, unshrunk)
//   --max-shrinks n          the most failing seeds to shrink, lowest first (default all)
//   --json <file>            also writes the summary there, as JSON, with every failing seed
//   --replay <line>          runs one line, in this process, and says whether it reproduced
//
// It exits 1 if a seed fails, a seed's two runs differ, or a replay doesn't reproduce, and 2 for
// options it can't run with. Each line names the commit it was printed on, as the scenario's
// version (Troupe's 0055), so a line replayed on other code says so.
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  rehearse,
  replay,
  type History,
  type Run,
  type Scenario,
} from '@kylewillett/troupe/rehearsal';
import { loadLayout, loadTimetable } from 'signal-box';
import { railwayScenario, RUN_MS } from 'signal-box/rehearsal';
import {
  failingOf,
  firstOfEach,
  HuntUsageError,
  knownFrom,
  modeOfLine,
  parseHunt,
  type FailingSeed,
  type Found,
  type HuntMix,
  type HuntMode,
  type HuntSettings,
} from './hunt-args.ts';

const read = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));
const layout = loadLayout(read('../layouts/network.json'));
const rush = loadTimetable(read('../timetables/network-rush.json'), layout);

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

function scenarioOf(mode: HuntMode, mix: HuntMix | undefined, version: string | undefined) {
  return railwayScenario({
    layout,
    timetable: rush,
    mode,
    ...(mix === undefined ? {} : { mix }),
    ...(version === undefined ? {} : { version }),
  });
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
  /** Its own replay line, unshrunk. */
  readonly line: string | undefined;
  readonly deterministic?: boolean;
  readonly runs: number;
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
}

type ToWorker =
  | { readonly t: 'batch'; readonly from: number; readonly count: number }
  | { readonly t: 'shrink'; readonly seed: number; readonly ignore: readonly string[] }
  | { readonly t: 'exit' };

type FromWorker =
  | { readonly t: 'seed'; readonly run: SeedRun }
  | { readonly t: 'batched' }
  | { readonly t: 'shrunk'; readonly shrunk: Shrunk | undefined };

const found = (run: Run): Found[] =>
  run.violations.map(({ invariant, message, time }) => ({ invariant, message, time }));

async function runSeed(s: Scenario, seed: number, twice: boolean): Promise<SeedRun> {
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
  const result = {
    seed,
    faults: first.run?.plan.length ?? s.plan(seed).length,
    violations: firstOfEach(first.violations),
    expected: first.run?.expected.length ?? 0,
    line: first.run?.replay,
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

async function shrinkSeed(
  s: Scenario,
  seed: number,
  ignore: readonly string[],
  maxShrinkRuns: number,
): Promise<Shrunk | undefined> {
  const report = await rehearse(s, { seeds: { from: seed, count: 1 }, ignore, maxShrinkRuns });
  const failure = report.failures[0];
  if (failure === undefined) return undefined;
  return {
    seed,
    invariant: failure.invariant,
    message: failure.shrunk.violation.message,
    faults: failure.plan.length,
    shrunkTo: failure.shrunk.plan.length,
    untilMs: failure.shrunk.untilMs,
    runs: report.runs,
    line: failure.replay,
  };
}

// ---- a worker ----

async function worker(settings: HuntSettings, version: string | undefined): Promise<void> {
  const s = scenarioOf(settings.mode, settings.mix, version);
  const send = (msg: FromWorker): void => {
    process.send?.(msg);
  };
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
        send({ t: 'seed', run: await runSeed(s, seed, twice) });
      }
      send({ t: 'batched' });
    } else {
      send({
        t: 'shrunk',
        shrunk: await shrinkSeed(s, msg.seed, msg.ignore, settings.maxShrinkRuns),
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
  readonly seeds: { readonly from: number; readonly to: number };
  readonly ran: number;
  readonly runs: number;
  readonly ms: number;
  readonly workers: number;
  readonly node: string;
  readonly faults: number;
  /** How many seeds each invariant found a violation in, ignored and known ones included. */
  readonly violated: Record<string, number>;
  /** How many seeds failed: violations neither ignored nor known. */
  readonly failed: number;
  readonly expected: number;
  readonly checkedTwice: number;
  readonly nondeterministic: number[];
  readonly shrunk: Shrunk[];
  /** Every seed with a violation, ignored and known ones included: the first of each invariant. */
  readonly failingSeeds: FailingSeed[];
}

async function main(settings: HuntSettings, version: string | undefined): Promise<number> {
  const known =
    settings.known === undefined
      ? new Map<number, Set<string>>()
      : knownFrom(JSON.parse(readFileSync(settings.known, 'utf8')));
  const total = settings.to - settings.from + 1;
  const started = performance.now();
  const batch = Math.max(1, Math.min(20, Math.ceil(total / settings.workers / 4)));
  let next = settings.from;
  let ran = 0;
  let runs = 0;
  let faults = 0;
  let expected = 0;
  let checkedTwice = 0;
  const violated: Record<string, number> = {};
  const nondeterministic: number[] = [];
  const failingSeeds: FailingSeed[] = [];
  /** Seeds that fail, with what's ignored or known for each, for shrinking. */
  const failed = new Map<number, Found[]>();
  let printed = 0;

  const children: ChildProcess[] = [];
  const idle: ChildProcess[] = [];
  let busy = 0;
  let finish: (() => void) | undefined;
  const handOut = (child: ChildProcess): void => {
    if (next > settings.to) {
      idle.push(child);
      if (busy === 0) finish?.();
      return;
    }
    const count = Math.min(batch, settings.to - next + 1);
    child.send({ t: 'batch', from: next, count } satisfies ToWorker);
    next += count;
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
    ran++;
    runs += run.runs;
    faults += run.faults;
    if (run.expected > 0) expected++;
    if (run.deterministic !== undefined) checkedTwice++;
    if (run.deterministic === false) nondeterministic.push(run.seed);
    for (const v of run.violations) violated[v.invariant] = (violated[v.invariant] ?? 0) + 1;
    if (run.violations.length > 0)
      failingSeeds.push({ seed: run.seed, violations: run.violations });
    if (failingOf(run.seed, run.violations, settings.ignore, known).length > 0) {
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
  for (let i = 0; i < Math.min(settings.workers, Math.ceil(total / batch)); i++) {
    const child = fork(import.meta.filename, args, {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    child.on('message', (msg: FromWorker) => {
      onMessage(child, msg);
    });
    child.on('exit', (code) => {
      if (code !== 0 && code !== null) {
        console.error(`hunt: a worker exited with code ${String(code)}`);
        process.exit(2);
      }
    });
    children.push(child);
  }
  await new Promise<void>((done) => {
    finish = done;
    for (const child of children) handOut(child);
  });

  // Shrink the failing seeds, lowest first, across the workers.
  const shrunk: Shrunk[] = [];
  const toShrink =
    settings.maxShrinkRuns === 0
      ? []
      : [...failed.keys()].sort((a, b) => a - b).slice(0, settings.maxShrinks);
  await Promise.all(
    children.map(async (child) => {
      for (;;) {
        const seed = toShrink.shift();
        if (seed === undefined) return;
        // Shrunk for its first invariant that's neither ignored nor known for it.
        const ignore = [...settings.ignore, ...(known.get(seed) ?? [])];
        const result = await new Promise<Shrunk | undefined>((done) => {
          shrinkers.set(child, done);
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
  for (const child of children) child.send({ t: 'exit' } satisfies ToWorker);
  shrunk.sort((a, b) => a.seed - b.seed);
  failingSeeds.sort((a, b) => a.seed - b.seed);

  const ms = Math.round(performance.now() - started);
  const summary: Summary = {
    version,
    mode: settings.mode,
    mix: settings.mix,
    seeds: { from: settings.from, to: settings.to },
    ran,
    runs,
    ms,
    workers: children.length,
    node: process.version,
    faults,
    violated,
    failed: failed.size,
    expected,
    checkedTwice,
    nondeterministic: [...new Set(nondeterministic)].sort((a, b) => a - b),
    shrunk,
    failingSeeds,
  };
  report(summary, settings, failed);
  if (settings.json !== undefined)
    writeFileSync(settings.json, `${JSON.stringify(summary, null, 2)}\n`);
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
    `${thousands(summary.ran)} seeds in ${summary.mode} mode on the ${summary.mix} mix: ${thousands(summary.runs)} runs in ${seconds(summary.ms)} on ${String(summary.workers)} workers, Node ${summary.node}${summary.version === undefined ? '' : `, at ${summary.version}`}`,
  );
  console.log(
    `  ${thousands(summary.faults)} faults; seeds with violations: ${counts === '' ? 'none' : counts}`,
  );
  console.log(
    `  ${thousands(summary.failed)} seeds failing${settings.known === undefined ? '' : `, beyond what ${settings.known} knows`}`,
  );
  if (settings.ignore.length > 0) console.log(`  ignored: ${settings.ignore.join(', ')}`);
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

async function replayLine(line: string, version: string | undefined): Promise<number> {
  const mode = modeOfLine(line);
  const result = await replay(scenarioOf(mode, undefined, version), line);
  const plan = result.run?.plan;
  console.log(
    `seed ${String(result.run?.seed ?? '?')} in ${mode} mode${plan === undefined ? '' : `, ${String(plan.length)} faults: ${JSON.stringify(plan)}`}`,
  );
  console.log(`${result.reproduced ? '✓' : '✗'} ${result.message}`);
  return result.reproduced ? 0 : 1;
}

try {
  const settings = parseHunt(process.argv.slice(2), availableParallelism());
  const version = commit();
  if (settings.worker) await worker(settings, version);
  else if (settings.replay !== undefined)
    process.exitCode = await replayLine(settings.replay, version);
  else process.exitCode = await main(settings, version);
} catch (error) {
  if (!(error instanceof HuntUsageError)) throw error;
  console.error(`hunt: ${error.message}`);
  process.exitCode = 2;
}
