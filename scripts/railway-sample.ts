// The pure parts of scripts/mutate-railway.ts (milestone 7, T7; decision 0034): which broken rules
// are drawn, how each is broken, and what its runs came to.
import { textAt } from './mutate.ts';

interface Position {
  readonly line: number;
  readonly column: number;
}

/** One way to break a rule: the code at a place in a file, and what goes there instead. */
export interface Mutant {
  /** Its file, from the repo's root. */
  readonly file: string;
  readonly mutator: string;
  readonly start: Position;
  readonly end: Position;
  readonly original: string;
  readonly replacement: string;
}

/** What the draw needs of Stryker's JSON report. */
export interface StrykerReport {
  readonly files: Readonly<
    Record<
      string,
      {
        readonly source: string;
        readonly mutants: readonly {
          readonly status: string;
          readonly mutatorName: string;
          readonly replacement?: string;
          readonly location: { readonly start: Position; readonly end: Position };
        }[];
      }
    >
  >;
}

const before = (a: Position, b: Position): number => a.line - b.line || a.column - b.column;

/**
 * The mutants a draw is from, in file and place order: those that compile and that a unit test
 * noticed. One no unit test notices is the `rules` target's business.
 */
export function noticed(report: StrykerReport): Mutant[] {
  return Object.entries(report.files)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([file, { source, mutants }]) =>
      mutants
        .filter((m) => m.status === 'Killed' || m.status === 'Timeout')
        .map((m) => ({
          file,
          mutator: m.mutatorName,
          start: m.location.start,
          end: m.location.end,
          original: textAt(source, m.location.start, m.location.end),
          replacement: m.replacement ?? '',
        }))
        .sort(
          (a, b) =>
            before(a.start, b.start) ||
            before(a.end, b.end) ||
            (a.replacement < b.replacement ? -1 : 1),
        ),
    );
}

/**
 * `count` shared over files by their size, whole, by largest remainder, and never more than a file
 * has. What a small file can't take goes to the others.
 */
export function shares(
  count: number,
  files: readonly { readonly file: string; readonly size: number; readonly has: number }[],
): Map<string, number> {
  const given = new Map(files.map((f) => [f.file, 0]));
  let left = Math.min(
    count,
    files.reduce((n, f) => n + f.has, 0),
  );
  while (left > 0) {
    const open = files.filter((f) => (given.get(f.file) ?? 0) < f.has);
    const size = open.reduce((n, f) => n + f.size, 0);
    const wants = open.map((f) => ({ f, want: (left * f.size) / size }));
    for (const { f, want } of wants) {
      const take = Math.min(Math.floor(want), f.has - (given.get(f.file) ?? 0));
      given.set(f.file, (given.get(f.file) ?? 0) + take);
      left -= take;
    }
    const byRemainder = [...wants].sort((a, b) => (b.want % 1) - (a.want % 1));
    for (const { f } of byRemainder) {
      if (left === 0) break;
      if ((given.get(f.file) ?? 0) >= f.has) continue;
      given.set(f.file, (given.get(f.file) ?? 0) + 1);
      left -= 1;
    }
  }
  return given;
}

/** Chance from a seed, the same on every machine: mulberry32. */
export function chance(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** `count` of the pool, none twice, spread over its files by `sizeOf` each, drawn from a seed. */
export function draw(
  pool: readonly Mutant[],
  count: number,
  seed: number,
  sizeOf: (file: string) => number,
): Mutant[] {
  const files = [...new Set(pool.map((m) => m.file))];
  const share = shares(
    count,
    files.map((file) => ({
      file,
      size: sizeOf(file),
      has: pool.filter((m) => m.file === file).length,
    })),
  );
  const next = chance(seed);
  return files.flatMap((file) => {
    const left = pool.filter((m) => m.file === file);
    const drawn = Array.from(
      { length: share.get(file) ?? 0 },
      () => left.splice(Math.floor(next() * left.length), 1)[0] as Mutant,
    );
    return drawn.sort((a, b) => before(a.start, b.start) || before(a.end, b.end));
  });
}

/**
 * `source` with one mutant in it, and nothing else changed.
 * @throws Error if the source isn't what the mutant was made from.
 */
export function broken(source: string, mutant: Mutant): string {
  const { start, end, original, replacement } = mutant;
  if (textAt(source, start, end) !== original) {
    throw new Error(
      `${mutant.file}:${String(start.line)} isn't what the mutant was made from: run npm run mutate -- --target rules again`,
    );
  }
  const lines = source.split('\n');
  const head = [
    ...lines.slice(0, start.line - 1),
    lines[start.line - 1]?.slice(0, start.column - 1),
  ];
  const tail = [lines[end.line - 1]?.slice(end.column - 1), ...lines.slice(end.line)];
  return head.join('\n') + replacement + tail.join('\n');
}

/** A run each mutant is judged on. */
export interface RunSpec {
  readonly mix: 'all' | 'lies';
  readonly mode: 'contract' | 'chaos';
  readonly seed: number;
}

/** The runs, in order: seeds 1 to 5 of each mix in each mode, 20 in all. */
export const RUNS: readonly RunSpec[] = [1, 2, 3, 4, 5].flatMap((seed) =>
  (['all', 'lies'] as const).flatMap((mix) =>
    (['contract', 'chaos'] as const).map((mode) => ({ mix, mode, seed })),
  ),
);

/** What one run came to. */
export interface RunResult {
  /** The invariants it broke, gravest first, each once. */
  readonly broke: readonly string[];
  /** What the first of them said. */
  readonly message?: string;
  /** Those the unbroken code's own invariants find in the same history. */
  readonly soundBroke: readonly string[];
  /** Each `invariant: limit` it marked expected, with how often. */
  readonly expected: Readonly<Record<string, number>>;
  /** A digest of what the areas journaled, and of what the plant did. */
  readonly journal: string;
  readonly plant: string;
}

/** How a mutant ended: its runs, or why they stopped. */
export interface Outcome {
  /**
   * `caught` by an invariant; `stopped`, when the run threw, hung, stalled or ran out of memory, so
   * anyone hunting would see it, but no invariant said so; or `missed`.
   */
  readonly outcome: 'caught' | 'stopped' | 'missed';
  /** The invariant that caught it: the gravest its run broke. */
  readonly by?: string;
  readonly why?: string;
  /** How many runs it took: the last is the one that ended it. */
  readonly runs: number;
  /** Runs whose journals, and whose plant, differ from the unbroken code's. */
  readonly journalsDiffer?: number;
  readonly plantsDiffer?: number;
  /** Invariants only the unbroken judge saw broken: the mutant blinded its own. */
  readonly blinded?: readonly string[];
  /** Marks of `expected` its runs made that the unbroken code's didn't. */
  readonly excused?: Readonly<Record<string, number>>;
}

/** What a mutant's runs came to, beside the unbroken code's on the same seeds. */
export function outcomeOf(
  runs: readonly RunResult[],
  sound: readonly RunResult[],
  stopped?: string,
): Outcome {
  if (stopped !== undefined) return { outcome: 'stopped', why: stopped, runs: runs.length + 1 };
  const last = runs.at(-1);
  const by = last?.broke[0];
  if (by !== undefined) {
    return { outcome: 'caught', by, why: last?.message ?? '', runs: runs.length };
  }
  const excused: Record<string, number> = {};
  for (const [i, run] of runs.entries()) {
    for (const [mark, n] of Object.entries(run.expected)) {
      const more = n - (sound[i]?.expected[mark] ?? 0);
      if (more > 0) excused[mark] = (excused[mark] ?? 0) + more;
    }
  }
  return {
    outcome: 'missed',
    runs: runs.length,
    journalsDiffer: runs.filter((r, i) => r.journal !== sound[i]?.journal).length,
    plantsDiffer: runs.filter((r, i) => r.plant !== sound[i]?.plant).length,
    blinded: [...new Set(runs.flatMap((r) => r.soundBroke))],
    excused,
  };
}

/** The table the script prints: how the mutants ended, and which invariant caught how many. */
export function summary(outcomes: readonly Outcome[]): string {
  const count = (test: (o: Outcome) => boolean): number => outcomes.filter(test).length;
  const by = new Map<string, number>();
  for (const o of outcomes) if (o.by !== undefined) by.set(o.by, (by.get(o.by) ?? 0) + 1);
  return [
    `caught   ${String(count((o) => o.outcome === 'caught'))} of ${String(outcomes.length)}`,
    ...[...by]
      .sort(([, a], [, b]) => b - a)
      .map(([name, n]) => `  ${name.padEnd(24)} ${String(n)}`),
    `stopped  ${String(count((o) => o.outcome === 'stopped'))}`,
    `missed   ${String(count((o) => o.outcome === 'missed'))}`,
    `  the same journals       ${String(count((o) => o.journalsDiffer === 0))}`,
    `  its own judge blinded   ${String(count((o) => (o.blinded?.length ?? 0) > 0))}`,
  ].join('\n');
}
