// Milestone 5, T9: the site serves every folder of recorded runs, milestone 4's newest and each of
// milestone 5's, as one list. A folder missing, or a name served twice, fails the build, so the
// site never offers a run it can't play, nor plays the wrong one under a name.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RUN_FOLDERS, allRuns } from '../../site/recorded-runs.js';

/** A recorded run's file, as small as `runProblem` passes. */
const runFile = (name: string) =>
  JSON.stringify({
    format: 1,
    name,
    line: 'eyJzZWVkIjoxfQ',
    history: [{ kind: 'run' }, { kind: 'worldNote', name: 'sample' }, { kind: 'journal' }],
  });

let data = '';

/** Writes a folder of runs named `names` at `folder` under the data folder. */
function folder(path: string, names: readonly string[]): void {
  const at = join(data, path);
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, 'index.json'), JSON.stringify(names.map((name) => ({ name }))));
  for (const name of names) writeFileSync(join(at, `${name}.json`), runFile(name));
}

/** Every folder the site serves, each with one run named after it. */
function everyFolder(): void {
  data = mkdtempSync(join(tmpdir(), 'recorded-runs-'));
  folder('0021-runs-2026-12-01', ['old']);
  folder('0021-runs-2026-12-15', ['newest']);
  for (const path of RUN_FOLDERS) folder(path, [path.replace(/\W+/g, '-')]);
}

afterEach(() => {
  rmSync(data, { recursive: true, force: true });
});

describe('allRuns', () => {
  it("serves milestone 4's newest folder and each of milestone 5's, as one list in order", () => {
    everyFolder();
    const { index, runs } = allRuns(data);
    const names = ['newest', ...RUN_FOLDERS.map((p) => p.replace(/\W+/g, '-'))];
    expect((JSON.parse(index) as { name: string }[]).map((e) => e.name)).toEqual(names);
    expect([...runs.keys()]).toEqual(names);
    expect(runs.get('newest')).toBe(runFile('newest'));
  });

  it('throws for a folder missing', () => {
    everyFolder();
    rmSync(join(data, '0026-limits'), { recursive: true });
    expect(() => allRuns(data)).toThrow(/0026-limits are missing/);
  });

  it('throws for a name served twice', () => {
    everyFolder();
    folder('0026-after', ['newest']);
    expect(() => allRuns(data)).toThrow('Two recorded runs are named newest');
  });

  it("throws for no milestone 4's folder", () => {
    everyFolder();
    rmSync(join(data, '0021-runs-2026-12-01'), { recursive: true });
    rmSync(join(data, '0021-runs-2026-12-15'), { recursive: true });
    expect(() => allRuns(data)).toThrow(/No recorded runs in/);
  });
});
