// npm run mutate (milestone 7, T7; decision 0034): Stryker, with its Vitest runner, on the
// interlocking's rules and on the invariants every hunt is judged by. Each target runs only the
// tests that check it. Set up as Troupe's 0047 has it, and like it not run on every push: the
// Mutation workflow runs it on demand. scripts/mutate-railway.ts asks the other question, whether
// the hunt would have noticed a broken rule.
//
//   npm run mutate                              both targets
//   npm run mutate -- --target rules            one of them: rules or invariants
//   npm run mutate -- --target rules --only src/interlocking/release.ts:40-120
//                                               part of one, to work on it; no floor is held
//   npm run mutate -- --incremental             retest only what changed since the last such run.
//                                               It keeps an old verdict on code that runs as a
//                                               module loads, so no score is recorded from one
//   npm run mutate -- --record first            also write the scores to docs/decisions/data/
//
// Reports go to mutation/ (ignored): an HTML and a JSON report per target.
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

/** One thing mutation testing covers: the files it mutates, and the tests that must notice. */
export interface Target {
  readonly name: string;
  readonly mutate: readonly string[];
  /** Test files, or globs of them. */
  readonly tests: readonly string[];
  /** The lowest score the target may have: its recorded score, rounded down (0034). */
  readonly floor: number;
}

const interlocking = (file: string): string => `src/interlocking/${file}.ts`;
const rehearsal = (file: string): string => `src/rehearsal/${file}.ts`;

/** The targets, in the order `npm run mutate` runs them. */
export const TARGETS: readonly Target[] = [
  {
    name: 'rules',
    // The pure rules. interlocking.ts, the actor that decides when they run, isn't one (the spec's
    // open question 5).
    mutate: [
      'authority',
      'correspondence',
      'emergency',
      'fold',
      'fringe',
      'release',
      'suspicion',
      'trains',
    ].map(interlocking),
    tests: ['test/interlocking/*.test.ts'],
    floor: 95,
  },
  {
    name: 'invariants',
    mutate: ['areas', 'beyond', 'causes', 'journal', 'lies', 'liveness', 'notes', 'safety'].map(
      rehearsal,
    ),
    // The tests that work on histories built by hand. The rest of test/rehearsal/ rehearses whole
    // runs, at seconds each.
    tests: [
      'areas',
      'beyond',
      'beyond-misses',
      'causes',
      'journal',
      'lies',
      'liveness',
      'liveness-misses',
      'notes',
      'safety',
      'tally',
    ].map((file) => `test/rehearsal/${file}.test.ts`),
    floor: 88,
  },
];

interface Position {
  readonly line: number;
  readonly column: number;
}

/** What scoring needs from one of Stryker's mutant results. */
export interface MutantOutcome {
  readonly fileName: string;
  readonly status: string;
  readonly mutatorName: string;
  readonly replacement?: string | undefined;
  readonly location: { readonly start: Position; readonly end: Position };
}

/** One file's counts and score. */
export interface FileScore {
  readonly file: string;
  readonly killed: number;
  readonly timeout: number;
  readonly survived: number;
  readonly noCoverage: number;
  /** Mutants that didn't compile, which the TypeScript checker caught before any test ran. */
  readonly compileError: number;
  readonly runtimeError: number;
  readonly ignored: number;
  /** Detected over valid, as Stryker counts it, in percent to two places. */
  readonly score: number;
}

/** A mutant no test noticed. */
export interface Survivor {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly mutator: string;
  readonly original: string;
  readonly replacement: string;
}

const COUNTED = {
  Killed: 'killed',
  Timeout: 'timeout',
  Survived: 'survived',
  NoCoverage: 'noCoverage',
  CompileError: 'compileError',
  RuntimeError: 'runtimeError',
  Ignored: 'ignored',
} as const satisfies Record<string, keyof Omit<FileScore, 'file' | 'score'>>;

type Counts = Record<(typeof COUNTED)[keyof typeof COUNTED], number>;

const none = (): Counts => ({
  killed: 0,
  timeout: 0,
  survived: 0,
  noCoverage: 0,
  compileError: 0,
  runtimeError: 0,
  ignored: 0,
});

/**
 * Stryker's score: mutants detected, killed or timed out, over the mutants that could have been,
 * which leaves out those that didn't compile, errored or were ignored. A file with no valid
 * mutants scores 100.
 */
export function score(counts: Counts): number {
  const detected = counts.killed + counts.timeout;
  const valid = detected + counts.survived + counts.noCoverage;
  return valid === 0 ? 100 : Math.floor((detected / valid) * 10_000) / 100;
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Each file's score, sorted by file, with paths relative to `root`. */
export function scoreFiles(results: readonly MutantOutcome[], root: string): FileScore[] {
  const byFile = new Map<string, Counts>();
  for (const result of results) {
    const file = relative(root, result.fileName);
    const key = COUNTED[result.status as keyof typeof COUNTED] as keyof Counts | undefined;
    if (key === undefined) throw new Error(`Unknown mutant status: ${result.status}`);
    const counts = byFile.get(file) ?? none();
    counts[key] += 1;
    byFile.set(file, counts);
  }
  return [...byFile]
    .sort(([a], [b]) => byName(a, b))
    .map(([file, counts]) => ({ file, ...counts, score: score(counts) }));
}

/** The text of `source` from `start` to `end`, whose lines and columns count from 1. */
export function textAt(source: string, start: Position, end: Position): string {
  const lines = source.split('\n').slice(start.line - 1, end.line);
  const last = lines.length - 1;
  return lines
    .map((line, i) =>
      line.slice(i === 0 ? start.column - 1 : 0, i === last ? end.column - 1 : undefined),
    )
    .join('\n');
}

const short = (text: string): string => text.replace(/\s+/g, ' ').slice(0, 160);

/**
 * The mutants that survived or had no test reach them, in file and position order, each with the
 * code it replaced as `sourceOf` gives the file.
 */
export function survivors(
  results: readonly MutantOutcome[],
  root: string,
  sourceOf: (file: string) => string,
): Survivor[] {
  return results
    .filter((result) => result.status === 'Survived' || result.status === 'NoCoverage')
    .map((result) => {
      const file = relative(root, result.fileName);
      const { start, end } = result.location;
      return {
        file,
        line: start.line,
        column: start.column,
        mutator: result.mutatorName,
        original: short(textAt(sourceOf(file), start, end)),
        replacement: short(result.replacement ?? ''),
      };
    })
    .sort((a, b) => byName(a.file, b.file) || a.line - b.line || a.column - b.column);
}

/** The whole target's score, from its files' counts. */
export function total(files: readonly FileScore[]): number {
  const sum = none();
  for (const file of files) for (const key of Object.values(COUNTED)) sum[key] += file[key];
  return score(sum);
}

/** The table `npm run mutate` prints: a row per file, and the target's total. */
export function table(target: string, files: readonly FileScore[]): string {
  const header = ['file', 'killed', 'timeout', 'survived', 'no cov', 'compile', 'score'];
  const rows = files.map((file) => [
    file.file,
    String(file.killed),
    String(file.timeout),
    String(file.survived),
    String(file.noCoverage),
    String(file.compileError),
    file.score.toFixed(2),
  ]);
  rows.push([`${target}, all files`, '', '', '', '', '', total(files).toFixed(2)]);
  const widths = header.map((_, i) =>
    Math.max(...[header, ...rows].map((row) => row[i]?.length ?? 0)),
  );
  const line = (row: readonly string[]): string =>
    row
      .map((cell, i) => (i === 0 ? cell.padEnd(widths[i] ?? 0) : cell.padStart(widths[i] ?? 0)))
      .join('  ');
  return [line(header), ...rows.map(line)].join('\n');
}

/** What a target below its floor is told, or undefined for one at it or above. */
export function belowFloor(target: Target, files: readonly FileScore[]): string | undefined {
  const scored = total(files);
  if (scored >= target.floor) return undefined;
  return `${target.name} scored ${scored.toFixed(2)}, below its floor of ${String(target.floor)}.`;
}

/** Today's date here, as the decision records are dated. */
export function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
}

interface TargetRun {
  readonly target: Target;
  readonly files: FileScore[];
  readonly survivors: Survivor[];
  readonly seconds: number;
}

async function run(
  target: Target,
  { incremental, only }: { incremental: boolean; only: string | undefined },
): Promise<TargetRun> {
  // Part of a target has a sandbox and reports of its own, so it can run beside the whole.
  const name = only === undefined ? target.name : `${target.name}-only`;
  const reports = join('mutation', name);
  // Read by vitest.mutate.config.ts, in Stryker's sandbox and its worker processes.
  process.env['SIGNAL_BOX_MUTATE_TESTS'] = target.tests.join(',');
  const started = performance.now();
  // Loaded here, so the test of the scoring above doesn't load Stryker.
  const { Stryker } = await import('@stryker-mutator/core');
  const stryker = new Stryker({
    testRunner: 'vitest',
    vitest: { configFile: 'vitest.mutate.config.ts', related: false },
    checkers: ['typescript'],
    tsconfigFile: 'tsconfig.build.json',
    typescriptChecker: { prioritizePerformanceOverAccuracy: true },
    coverageAnalysis: 'perTest',
    // Eight runners fit the hunt's memory budget (milestone 4, "A memory budget").
    concurrency: 8,
    // Three times its tests' own time, not Stryker's 1.5: at 1.5, Troupe's equivalent mutants timed
    // out now and then beside seven other runners, and counted as killed (its 0047).
    timeoutFactor: 3,
    // A mutant in code that runs as a test file loads, such as an area's model built at the top of
    // it, is run with every test again, and switched on before the file is.
    ignoreStatic: false,
    mutate: only === undefined ? [...target.mutate] : only.split(','),
    incremental,
    incrementalFile: join(reports, 'incremental.json'),
    reporters: ['html', 'json'],
    htmlReporter: { fileName: join(reports, 'index.html') },
    jsonReporter: { fileName: join(reports, 'mutation.json') },
    // This script holds the floor, so it can name the target that fell below it.
    thresholds: { high: 90, low: 80, break: null },
    // One sandbox folder per target, so two targets can run at once.
    tempDirName: join('.stryker-tmp', name),
    // The sandbox needs src/ and the tests, not builds, recorded runs or earlier reports.
    ignorePatterns: [
      'dist',
      'coverage',
      'docs',
      'mutation',
      'playwright-report',
      'site/dist',
      'site/cluster/dist',
      'test-results',
    ],
  });
  const results = await stryker.runMutationTest();
  return {
    target,
    files: scoreFiles(results, ROOT),
    survivors: survivors(results, ROOT, (file) => readFileSync(join(ROOT, file), 'utf8')),
    seconds: Math.round((performance.now() - started) / 1000),
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      target: { type: 'string' },
      only: { type: 'string' },
      incremental: { type: 'boolean', default: false },
      record: { type: 'string' },
    },
  });
  const { target: named, only, record } = values;
  const targets = TARGETS.filter((target) => named === undefined || target.name === named);
  if (targets.length === 0) {
    throw new Error(`No target ${String(named)}: ${TARGETS.map((t) => t.name).join(', ')}`);
  }
  if (only !== undefined && (named === undefined || record !== undefined)) {
    throw new Error('--only takes a --target, and is never recorded');
  }
  const runs: TargetRun[] = [];
  for (const target of targets) {
    runs.push(await run(target, { incremental: values.incremental, only }));
  }

  for (const { target, files, survivors: left, seconds } of runs) {
    console.log(`\n${table(target.name, files)}`);
    console.log(`(${String(seconds)} s)`);
    if (only === undefined) continue;
    for (const s of left) {
      console.log(
        `${s.file}:${String(s.line)}:${String(s.column)}  ${s.original}  →  ${s.replacement}`,
      );
    }
  }
  if (record !== undefined) {
    // A file per target, so the two can be recorded side by side.
    for (const { target, files, survivors: left, seconds } of runs) {
      const name = `0034-${target.name}-${record}-${today()}.json`;
      const file = join(ROOT, 'docs/decisions/data', name);
      const recorded = {
        target: target.name,
        score: total(files),
        seconds,
        files,
        survivors: left,
      };
      writeFileSync(file, `${JSON.stringify(recorded, null, 2)}\n`);
      console.log(`Recorded ${relative(ROOT, file)}`);
    }
  }
  if (only !== undefined) return;
  const low = runs.flatMap(({ target, files }) => belowFloor(target, files) ?? []);
  for (const line of low) console.error(line);
  if (low.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
