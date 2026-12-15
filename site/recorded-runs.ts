// The recorded runs the site plays (milestone 4, T7): every run listed in the newest
// docs/decisions/data/0021-runs-<date>/index.json, served at runs/<name>.json, with the list at
// runs/index.json. The build fails if one listed is missing or isn't a recorded run, so the site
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

/** Serves the newest recorded runs at runs/, checked, in the build and the dev server. */
export function recordedRuns(data: string): Plugin {
  const load = () => {
    const folder = runsFolder(data);
    if (folder === null) throw new Error(`No recorded runs in ${data}`);
    return checkedRuns(folder);
  };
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
