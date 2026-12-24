// Milestone 7, T7: what `npm run mutate` makes of Stryker's results, and what `npm run
// mutate:railway` draws, breaks and makes of its runs (decision 0034).
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  belowFloor,
  score,
  scoreFiles,
  survivors,
  table,
  TARGETS,
  textAt,
  total,
  type MutantOutcome,
} from '../../scripts/mutate.ts';
import {
  broken,
  draw,
  noticed,
  outcomeOf,
  RUNS,
  shares,
  summary,
  type Mutant,
  type RunResult,
  type StrykerReport,
} from '../../scripts/railway-sample.ts';

const ROOT = '/repo';

function result(file: string, status: string, line = 1, replacement = 'false'): MutantOutcome {
  return {
    fileName: `${ROOT}/${file}`,
    status,
    mutatorName: 'BooleanLiteral',
    replacement,
    location: { start: { line, column: 5 }, end: { line, column: 11 } },
  };
}

const ZERO = {
  killed: 0,
  timeout: 0,
  survived: 0,
  noCoverage: 0,
  compileError: 0,
  runtimeError: 0,
  ignored: 0,
};

describe('npm run mutate', () => {
  it('scores what was detected over what could have been, as Stryker does', () => {
    expect(score({ ...ZERO, killed: 6, timeout: 1, survived: 2, noCoverage: 1 })).toBe(70);
    // Mutants that never ran a test move no score.
    expect(score({ ...ZERO, killed: 3, compileError: 5, runtimeError: 2, ignored: 4 })).toBe(100);
    expect(score({ ...ZERO, killed: 2, survived: 1 })).toBe(66.66);
    expect(score(ZERO)).toBe(100);
  });

  it('scores each file and the target, and lists what survived in order, with its code', () => {
    const results = [
      result('src/b.ts', 'Killed'),
      result('src/a.ts', 'Survived', 2, 'a <=\n   b'),
      result('src/a.ts', 'Killed'),
      result('src/a.ts', 'NoCoverage'),
      result('src/a.ts', 'CompileError'),
      result('src/b.ts', 'Timeout'),
    ];
    const files = scoreFiles(results, ROOT);
    expect(files.map((f) => [f.file, f.score])).toEqual([
      ['src/a.ts', 33.33],
      ['src/b.ts', 100],
    ]);
    expect(files[0]).toMatchObject({ killed: 1, survived: 1, noCoverage: 1, compileError: 1 });
    expect(total(files)).toBe(60);
    const source = (file: string) => (file === 'src/a.ts' ? 'if (first) x;\nif (second) y;' : '');
    expect(
      survivors(results, ROOT, source).map((s) => [s.line, s.original, s.replacement]),
    ).toEqual([
      [1, 'first)', 'false'],
      [2, 'second', 'a <= b'],
    ]);
  });

  it('prints a row per file and the total', () => {
    const files = scoreFiles([result('src/a.ts', 'Killed'), result('src/a.ts', 'Survived')], ROOT);
    const lines = table('rules', files).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^src\/a\.ts\s+1\s+0\s+1\s+0\s+0\s+50\.00$/);
    expect(lines[2]).toMatch(/^rules, all files\s+50\.00$/);
  });

  it('fails a target below its floor, by name, and passes one at it', () => {
    const files = scoreFiles([result('src/a.ts', 'Killed'), result('src/a.ts', 'Survived')], ROOT);
    const target = { name: 'rules', mutate: [], tests: [] };
    expect(belowFloor({ ...target, floor: 50 }, files)).toBeUndefined();
    expect(belowFloor({ ...target, floor: 51 }, files)).toBe(
      'rules scored 50.00, below its floor of 51.',
    );
  });

  it("fails on a status it doesn't know, rather than miscount it", () => {
    expect(() => scoreFiles([result('src/a.ts', 'Pending')], ROOT)).toThrow(/Pending/);
  });

  it('mutates every pure rule and every invariant, each with a floor', () => {
    const [rules, invariants] = TARGETS;
    const files = (dir: string) =>
      readdirSync(new URL(`../../${dir}`, import.meta.url)).map((f) => `${dir}/${f}`);
    // Not a rule: the entry, the message types, the planted bugs' names, and the actor.
    const not = ['index', 'protocol', 'planted', 'interlocking'];
    expect(rules?.mutate).toEqual(
      files('src/interlocking').filter((f) => !not.some((n) => f.endsWith(`/${n}.ts`))),
    );
    expect(invariants?.mutate.every((f) => files('src/rehearsal').includes(f))).toBe(true);
    expect(invariants?.tests.every((f) => files('test/rehearsal').includes(f))).toBe(true);
    expect(TARGETS.every((t) => t.floor > 0)).toBe(true);
  });
});

const SOURCE = 'const a = 1;\nif (a > 1 &&\n  b) go();\n';
const mutant = (over: Partial<Mutant> = {}): Mutant => ({
  file: 'src/interlocking/release.ts',
  mutator: 'EqualityOperator',
  start: { line: 2, column: 5 },
  end: { line: 2, column: 10 },
  original: 'a > 1',
  replacement: 'a >= 1',
  ...over,
});
/** `n` mutants of a file, one a line. */
const pool = (file: string, n: number): Mutant[] =>
  Array.from({ length: n }, (_, i) =>
    mutant({ file, start: { line: i + 1, column: 1 }, end: { line: i + 1, column: 2 } }),
  );

describe('npm run mutate:railway draws its mutants', () => {
  it('from those that compile and that a unit test noticed, in file and place order', () => {
    const at = (status: string, line: number) => ({
      status,
      mutatorName: 'BooleanLiteral',
      replacement: 'x',
      location: { start: { line, column: 1 }, end: { line, column: 3 } },
    });
    const report: StrykerReport = {
      files: {
        'src/b.ts': { source: 'aa\nbb', mutants: [at('Killed', 1)] },
        'src/a.ts': {
          source: 'cc\ndd\nee\nff',
          mutants: [at('Killed', 3), at('Timeout', 1), at('Survived', 2), at('CompileError', 4)],
        },
      },
    };
    expect(noticed(report).map((m) => [m.file, m.original])).toEqual([
      ['src/a.ts', 'cc'],
      ['src/a.ts', 'ee'],
      ['src/b.ts', 'aa'],
    ]);
  });

  it('shared over the files by size, and never more than a file has', () => {
    const files = [
      { file: 'a', size: 600, has: 100 },
      { file: 'b', size: 300, has: 100 },
      { file: 'c', size: 100, has: 100 },
    ];
    expect([...shares(30, files)]).toEqual([
      ['a', 18],
      ['b', 9],
      ['c', 3],
    ]);
    // What a can't take is shared by the others, by their sizes.
    const small = files.map((f) => (f.file === 'a' ? { ...f, has: 2 } : f));
    expect([...shares(30, small)]).toEqual([
      ['a', 2],
      ['b', 21],
      ['c', 7],
    ]);
    expect([...shares(1_000, files).values()]).toEqual([100, 100, 100]);
  });

  it('the same from the same seed, none twice, and others from another', () => {
    const from = [...pool('a', 40), ...pool('b', 20)];
    const size = (file: string) => (file === 'a' ? 400 : 200);
    const first = draw(from, 12, 1, size);
    expect(draw(from, 12, 1, size)).toEqual(first);
    expect(draw(from, 12, 2, size)).not.toEqual(first);
    expect(new Set(first).size).toBe(12);
    expect(first.filter((m) => m.file === 'a')).toHaveLength(8);
  });

  it('and breaks the code at one place, leaving the rest as it was', () => {
    expect(broken(SOURCE, mutant())).toBe('const a = 1;\nif (a >= 1 &&\n  b) go();\n');
    const across = mutant({
      end: { line: 3, column: 4 },
      original: 'a > 1 &&\n  b',
      replacement: 'true',
    });
    expect(broken(SOURCE, across)).toBe('const a = 1;\nif (true) go();\n');
    expect(textAt(SOURCE, across.start, across.end)).toBe(across.original);
  });

  it('refusing a file that has changed since', () => {
    expect(() => broken(SOURCE.replace('a > 1', 'c > 1'), mutant())).toThrow(
      /release\.ts:2 isn't what the mutant was made from/,
    );
  });
});

const ran = (over: Partial<RunResult> = {}): RunResult => ({
  broke: [],
  soundBroke: [],
  expected: {},
  journal: 'j',
  plant: 'p',
  ...over,
});

describe('npm run mutate:railway puts each mutant down as', () => {
  const sound = [ran({ expected: { 'noOverrun: lateBraking': 1 } }), ran(), ran()];

  it('caught, by the gravest invariant its last run broke', () => {
    const last = ran({ broke: ['noCollision', 'noOverrun'], message: 'A met B' });
    expect(outcomeOf([ran(), last], sound)).toEqual({
      outcome: 'caught',
      by: 'noCollision',
      why: 'A met B',
      runs: 2,
    });
  });

  it('stopped, when a run ended with no verdict: no invariant caught it', () => {
    expect(outcomeOf([ran()], sound, 'heap')).toEqual({ outcome: 'stopped', why: 'heap', runs: 2 });
  });

  it('missed, with what differed from the unbroken code', () => {
    const runs = [
      ran({ expected: { 'noOverrun: lateBraking': 3 } }),
      ran({ journal: 'k', soundBroke: ['liesNoticed'] }),
      ran({ journal: 'k', plant: 'q' }),
    ];
    expect(outcomeOf(runs, sound)).toEqual({
      outcome: 'missed',
      runs: 3,
      journalsDiffer: 2,
      plantsDiffer: 1,
      blinded: ['liesNoticed'],
      excused: { 'noOverrun: lateBraking': 2 },
    });
  });

  it('and counts them, by the invariant that caught each', () => {
    const caught = (by: string) => outcomeOf([ran({ broke: [by] })], sound);
    const lines = summary([
      caught('noCollision'),
      caught('liesNoticed'),
      caught('liesNoticed'),
      outcomeOf([], sound, 'hung'),
      outcomeOf([ran(), ran(), ran()], sound),
    ]).split('\n');
    expect(lines.map((l) => l.trim().split(/ {2,}/))).toEqual([
      ['caught', '3 of 5'],
      ['liesNoticed', '2'],
      ['noCollision', '1'],
      ['stopped', '1'],
      ['missed', '1'],
      ['the same journals', '1'],
      ['its own judge blinded', '0'],
    ]);
  });

  it('on seeds 1 to 5 of all and lies, in both modes', () => {
    expect(RUNS).toHaveLength(20);
    expect(new Set(RUNS.map((r) => JSON.stringify(r))).size).toBe(20);
    expect(RUNS.filter((r) => r.mix === 'lies' && r.mode === 'chaos').map((r) => r.seed)).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });
});
