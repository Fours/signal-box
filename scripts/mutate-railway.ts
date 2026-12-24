// npm run mutate:railway (milestone 7, T7; decision 0034): would the hunt have noticed a broken
// rule, with no unit test to tell it? It draws mutants from those `npm run mutate -- --target rules`
// killed, breaks the interlocking with one at a time, and rehearses the whole railway on seeds the
// unbroken code passes, asking only the invariants. Each mutant stops at its first violation.
//
//   npm run mutate:railway                       300 mutants, on as many workers as fit
//   npm run mutate:railway -- --count 20         fewer, to time it
//   npm run mutate:railway -- --from <file>      a recorded draw again, whatever Stryker says now
//   npm run mutate:railway -- --again 12,57      some of the draw again, by number
//   npm run mutate:railway -- --record first     also write the outcomes to docs/decisions/data/
//   Options: --seed <n>, the draw's (default 1). --memory <GB> and --workers <n>, as the hunt's.
//
// Each mutant gets a build of its own, a copy of dist/ with one file broken, and a process of its
// own, so one that hangs or runs out of memory costs only itself. The broken code judges its own
// run, as it would if the bug were real, since the invariants fold the journals with the rules. The
// unbroken invariants then judge the same history, to show a mutant that blinded its judge.
import { fork } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import type { Run } from '@kylewillett/troupe/rehearsal';
import { DEFAULT_WORKER_HEAP_MB, parseHunt } from './hunt-args.ts';
import { today } from './mutate.ts';
import {
  broken,
  draw,
  noticed,
  outcomeOf,
  RUNS,
  summary,
  type Mutant,
  type Outcome,
  type RunResult,
  type RunSpec,
  type StrykerReport,
} from './railway-sample.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT = join(ROOT, 'mutation/railway');
/** The longest one run may take. The unbroken code's take about 3 s with every worker busy. */
const RUN_TIMEOUT_MS = 90_000;

const readJson = (path: string): unknown => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));

type FromWorker =
  { readonly t: 'run'; readonly result: RunResult } | { readonly t: 'threw'; readonly why: string };

// ---- a worker ----

/** A digest of some JSON values, one by one. */
function digest(values: Iterable<unknown>): string {
  const hash = createHash('sha256');
  for (const value of values) hash.update(JSON.stringify(value)).update('\n');
  return hash.digest('hex').slice(0, 16);
}

/** Rehearses the build in `dir` on every run in turn, until one breaks an invariant. */
async function worker(dir: string): Promise<void> {
  const entry = (at: string, file: string): string => pathToFileURL(join(at, 'dist', file)).href;
  type Rehearsal = typeof import('signal-box/rehearsal');
  const app = (await import(entry(dir, 'index.js'))) as typeof import('signal-box');
  const mutant = (await import(entry(dir, 'rehearsal/index.js'))) as Rehearsal;
  const sound = (await import(entry(ROOT, 'rehearsal/index.js'))) as Rehearsal;
  const timetable = app.loadTimetable(
    readJson('timetables/network-rush.json'),
    app.loadLayout(readJson('layouts/network.json')),
  );
  const judges = sound.railwayInvariants(timetable);

  const judged = (run: Run): RunResult => {
    const expected: Record<string, number> = {};
    for (const v of run.expected) {
      const mark = `${v.invariant}: ${(v as { limit?: string }).limit ?? 'its own'}`;
      expected[mark] = (expected[mark] ?? 0) + 1;
    }
    const first = run.violations[0];
    const journal = run.history.findLast((e) => e.kind === 'journal');
    return {
      broke: [...new Set(run.violations.map((v) => v.invariant))],
      ...(first === undefined ? {} : { message: first.message }),
      soundBroke:
        first === undefined
          ? judges
              .filter((j) => j.check(run.history).some((v) => v.expected === undefined))
              .map((j) => j.name)
          : [],
      expected,
      journal: digest(journal?.events ?? []),
      plant: digest(run.history.filter((e) => e.kind === 'worldNote')),
    };
  };
  const send = (msg: FromWorker): Promise<void> =>
    new Promise((sent) =>
      process.send?.(msg, () => {
        sent();
      }),
    );

  for (const { mix, mode, seed } of RUNS) {
    try {
      const s = mutant.railwayScenario({ layout: timetable.layout, timetable, mix, mode });
      const result = judged(await s.run({ seed }));
      await send({ t: 'run', result });
      if (result.broke.length > 0) break;
    } catch (error) {
      await send({ t: 'threw', why: error instanceof Error ? error.message : String(error) });
      break;
    }
  }
  process.disconnect?.();
}

// ---- the main process ----

/** dist/ again in `dir`, with one of its files broken if a mutant is given. */
function build(dir: string, mutant?: Mutant): void {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(join(ROOT, 'dist'), join(dir, 'dist'), { recursive: true });
  cpSync(join(ROOT, 'package.json'), join(dir, 'package.json'));
  if (mutant === undefined) return;
  const { outputText } = ts.transpileModule(
    broken(readFileSync(join(ROOT, mutant.file), 'utf8'), mutant),
    { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } },
  );
  const file = relative('src', mutant.file).replace(/\.ts$/, '.js');
  writeFileSync(join(dir, 'dist', file), outputText);
}

/** Runs one build to its end, in a process of its own. */
function rehearsed(dir: string): Promise<{ runs: RunResult[]; stopped?: string }> {
  return new Promise((resolve) => {
    const runs: RunResult[] = [];
    let stopped: string | undefined;
    const child = fork(fileURLToPath(import.meta.url), ['--worker', dir], {
      execArgv: [`--max-old-space-size=${String(DEFAULT_WORKER_HEAP_MB)}`],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    const late = (): NodeJS.Timeout =>
      setTimeout(() => {
        stopped ??= `A run hadn't ended after ${String(RUN_TIMEOUT_MS / 1000)} s`;
        child.kill('SIGKILL');
      }, RUN_TIMEOUT_MS);
    let timer = late();
    child.on('message', (msg: FromWorker) => {
      clearTimeout(timer);
      timer = late();
      if (msg.t === 'run') runs.push(msg.result);
      else stopped ??= msg.why;
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      if (code !== 0) stopped ??= `Its process ended with ${signal ?? `code ${String(code)}`}`;
      resolve({ runs, ...(stopped === undefined ? {} : { stopped }) });
    });
  });
}

const specOf = ({ mix, mode, seed }: RunSpec): string => `${mix} ${mode} ${String(seed)}`;

interface Judged extends Mutant {
  /** Its place in the draw, from 1. */
  readonly n: number;
  readonly outcome: Outcome;
}

/** The mutants to try, with the seed they were drawn from and how many there were to draw from. */
interface Draw {
  readonly seed: number;
  readonly pool: number;
  readonly drawn: readonly Mutant[];
}

/** A draw from what the `rules` target last found its tests notice. */
function fresh(count: number, seed: number): Draw {
  const report = readJson('mutation/rules/mutation.json') as StrykerReport;
  const pool = noticed(report);
  const size = (file: string): number => report.files[file]?.source.split('\n').length ?? 0;
  return { seed, pool: pool.length, drawn: draw(pool, count, seed, size) };
}

/** A draw already recorded, its outcomes left behind. `broken` refuses one the code has outgrown. */
function recorded(file: string): Draw {
  const { seed, pool, mutants } = readJson(file) as {
    readonly seed: number;
    readonly pool: number;
    readonly mutants: readonly Judged[];
  };
  const drawn = mutants.map(({ file, mutator, start, end, original, replacement }) => ({
    file,
    mutator,
    start,
    end,
    original,
    replacement,
  }));
  return { seed, pool, drawn };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      count: { type: 'string', default: '300' },
      seed: { type: 'string', default: '1' },
      from: { type: 'string' },
      again: { type: 'string' },
      record: { type: 'string' },
      memory: { type: 'string' },
      workers: { type: 'string' },
    },
  });
  const started = performance.now();
  // The hunt's own sums, so this keeps its memory budget and refuses more workers than fit.
  const { workers } = parseHunt(
    [
      ...(values.memory === undefined ? [] : ['--memory', values.memory]),
      ...(values.workers === undefined ? [] : ['--workers', values.workers]),
    ],
    { cores: availableParallelism(), memoryMb: Math.floor(totalmem() / 1024 / 1024) },
  );
  const { seed, pool, drawn } =
    values.from === undefined
      ? fresh(Number(values.count), Number(values.seed))
      : recorded(values.from);
  const again = values.again?.split(',').map(Number);
  const queue = drawn
    .map((mutant, i) => ({ n: i + 1, mutant }))
    .filter(({ n }) => again?.includes(n) ?? true);

  // The unbroken code first: a seed it fails, or a run that isn't repeatable, would judge nothing.
  const plain = join(OUT, 'build/0');
  build(plain);
  const unbroken = await rehearsed(plain);
  if (
    unbroken.stopped !== undefined ||
    unbroken.runs.length < RUNS.length ||
    unbroken.runs.at(-1)?.broke.length !== 0
  ) {
    const last = RUNS[Math.max(0, unbroken.runs.length - 1)];
    throw new Error(
      `The unbroken code fails ${last === undefined ? 'a run' : specOf(last)}: ${unbroken.stopped ?? unbroken.runs.at(-1)?.message ?? ''}`,
    );
  }
  console.log(
    `${String(queue.length)} of ${String(pool)} mutants, on ${String(workers)} workers. The unbroken code passes all ${String(RUNS.length)} runs.`,
  );

  const done: Judged[] = [];
  const next = async (): Promise<void> => {
    for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
      const { n, mutant } = job;
      const dir = join(OUT, 'build', String(n));
      build(dir, mutant);
      const { runs, stopped } = await rehearsed(dir);
      rmSync(dir, { recursive: true, force: true });
      const outcome = outcomeOf(runs, unbroken.runs, stopped);
      done.push({ n, ...mutant, outcome });
      const place = `${mutant.file}:${String(mutant.start.line)}`;
      console.log(
        `${String(n).padStart(3)}  ${outcome.outcome.padEnd(7)}  ${String(outcome.runs).padStart(2)}  ${place}  ${outcome.by ?? outcome.why ?? ''}`,
      );
    }
  };
  await Promise.all(Array.from({ length: workers }, next));
  rmSync(join(OUT, 'build'), { recursive: true, force: true });

  done.sort((a, b) => a.n - b.n);
  const seconds = Math.round((performance.now() - started) / 1000);
  console.log(`\n${summary(done.map((d) => d.outcome))}\n(${String(seconds)} s)`);
  const result = {
    seed,
    pool,
    runs: RUNS.map(specOf),
    seconds,
    mutants: done,
  };
  const text = `${JSON.stringify(result, null, 2)}\n`;
  writeFileSync(join(OUT, again === undefined ? 'railway.json' : 'again.json'), text);
  if (values.record !== undefined) {
    const name = `0034-railway-${values.record}-${today()}.json`;
    const file = join(ROOT, 'docs/decisions/data', name);
    writeFileSync(file, text);
    console.log(`Recorded ${relative(ROOT, file)}`);
  }
}

const flag = process.argv.indexOf('--worker');
if (flag !== -1) await worker(process.argv[flag + 1] ?? '');
else await main();
