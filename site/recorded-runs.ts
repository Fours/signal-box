// The recorded runs the site plays (milestone 4, T7): every run listed in the newest
// docs/decisions/data/0021-runs-<date>/index.json, and from milestone 5's T9 in each of
// `RUN_FOLDERS` too, served at runs/<name>.json, with one list of them all at runs/index.json. The build fails if one listed is missing or isn't a recorded run, so the site
// never offers a run it can't play. The check is the shape the worker's `recordedRunOf` checks,
// written again here, since the build's config can't reach src/ (eslint/fences.js);
// test/worker/recorded.test.ts checks each run deeply.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** The folder of the newest recorded runs under `data`, or null for none. */
export function runsFolder(data: string): string | null {
  const folders = readdirSync(data)
    .filter((name) => /^0021-runs-\d{4}-\d{2}-\d{2}$/.test(name))
    .sort();
  const newest = folders.at(-1);
  return newest === undefined ? null : join(data, newest);
}

/**
 * The folders of recorded runs since milestone 5, under the data folder, in the order the site lists
 * them: the baseline's lies before the fix (0022), the same lines after it, the limits, the planted
 * bugs, and the bugs the hunt found (0026), then milestone 7's, on Little Railway and in the last round.
 */
export const RUN_FOLDERS = [
  '0022-baseline/runs',
  '0026-after',
  '0026-limits',
  '0022-planted',
  '0026-runs',
  '0026-little-railway',
  '0026-last-round-runs',
] as const;

/**
 * Every run the site serves: the newest of milestone 4's folders and each of `RUN_FOLDERS`, checked,
 * with one list of them all.
 * @throws Error for a folder that's missing, a run that's malformed, or a name served twice.
 */
export function allRuns(data: string): { index: string; runs: Map<string, string> } {
  const newest = runsFolder(data);
  if (newest === null) throw new Error(`No recorded runs in ${data}`);
  const folders = [newest, ...RUN_FOLDERS.map((f) => join(data, f))];
  const listed: unknown[] = [];
  const runs = new Map<string, string>();
  for (const folder of folders) {
    if (!existsSync(folder)) throw new Error(`The recorded runs in ${folder} are missing`);
    const checked = checkedRuns(folder);
    listed.push(...(JSON.parse(checked.index) as unknown[]));
    for (const [name, text] of checked.runs) {
      if (runs.has(name)) throw new Error(`Two recorded runs are named ${name}`);
      runs.set(name, text);
    }
  }
  return { index: `${JSON.stringify(listed, null, 2)}\n`, runs };
}

/** Why the text of `name`'s file isn't a recorded run, or undefined if it is. */
export function runProblem(name: string, text: string): string | undefined {
  let run: unknown;
  try {
    run = JSON.parse(text);
  } catch {
    return `${name}.json isn't JSON`;
  }
  if (typeof run !== 'object' || run === null) return `${name}.json isn't an object`;
  const r = run as Record<string, unknown>;
  if (r.format !== 1) return `${name}.json is format ${String(r.format)}, not 1`;
  if (r.name !== name) return `${name}.json is named ${String(r.name)}`;
  if (typeof r.line !== 'string' || r.line === '') return `${name}.json has no line`;
  if (!Array.isArray(r.history)) return `${name}.json has no history`;
  const history = r.history as readonly { kind?: unknown; name?: unknown }[];
  if (history[0]?.kind !== 'run') return `${name}.json's history doesn't start with its run`;
  if (history.at(-1)?.kind !== 'journal')
    return `${name}.json's history doesn't end with its journal`;
  if (!history.some((e) => e.kind === 'worldNote' && e.name === 'sample')) {
    return `${name}.json's history has no samples`;
  }
  return undefined;
}

/**
 * The runs in `folder`, checked: its list, and each run's file by name.
 * @throws Error for a list that isn't one, or a run listed that's missing or malformed.
 */
export function checkedRuns(folder: string): { index: string; runs: Map<string, string> } {
  const indexFile = join(folder, 'index.json');
  if (!existsSync(indexFile)) throw new Error(`${folder} has no index.json`);
  const index = readFileSync(indexFile, 'utf8');
  const listed = JSON.parse(index) as unknown;
  if (!Array.isArray(listed) || listed.length === 0) {
    throw new Error(`${indexFile} lists no recorded runs`);
  }
  const runs = new Map<string, string>();
  for (const entry of listed as { name?: unknown }[]) {
    const name = entry.name;
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name)) {
      throw new Error(`${indexFile} lists a run with no name it can be served under`);
    }
    const file = join(folder, `${name}.json`);
    if (!existsSync(file)) throw new Error(`The recorded run ${name} is listed but missing`);
    const text = readFileSync(file, 'utf8');
    const problem = runProblem(name, text);
    if (problem !== undefined) throw new Error(`A recorded run is malformed: ${problem}`);
    runs.set(name, text);
  }
  return { index, runs };
}

/** Serves every recorded run at runs/, checked, in the build and the dev server. */
export function recordedRuns(data: string): Plugin {
  const load = () => allRuns(data);
  return {
    name: 'signal-box:recorded-runs',
    generateBundle() {
      const { index, runs } = load();
      this.emitFile({ type: 'asset', fileName: 'runs/index.json', source: index });
      for (const [name, text] of runs) {
        this.emitFile({ type: 'asset', fileName: `runs/${name}.json`, source: text });
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = /^\/runs\/([a-z0-9-]+)\.json$/.exec(req.url ?? '');
        if (match === null) {
          next();
          return;
        }
        const { index, runs } = load();
        const name = match[1] ?? '';
        const text = name === 'index' ? index : runs.get(name);
        if (text === undefined) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(text);
      });
    },
  };
}
