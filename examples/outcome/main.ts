// `npm run example`: milestone 1's outcome on the double junction, narrated. Add
// `-- --restart-at 40s` to restart the area mid-run. Exits 1 if the run went wrong.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseDuration } from '../duration.ts';
import { runOutcome } from './outcome.ts';

const USAGE = 'Usage: npm run example [-- --restart-at <time>], with a time such as 40s or 1500ms';

let restartAtMs: number | undefined;
try {
  const { values } = parseArgs({ options: { 'restart-at': { type: 'string' } } });
  const restartAt = values['restart-at'];
  if (restartAt !== undefined) restartAtMs = parseDuration(restartAt);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(USAGE);
  process.exit(2);
}

const layoutJson: unknown = JSON.parse(
  readFileSync(new URL('../../layouts/double-junction.json', import.meta.url), 'utf8'),
);
const result = await runOutcome({
  layoutJson,
  ...(restartAtMs === undefined ? {} : { restartAtMs }),
  log: (line) => {
    console.log(line);
  },
});

const problems = [
  ...result.incidents.map((i) => `incident: ${JSON.stringify(i)}`),
  ...(result.trainGone ? [] : ['the train never left the layout']),
  ...(result.routes.join() === 'S3-S6' ? [] : [`routes set at the end: ${result.routes.join()}`]),
  ...(restartAtMs !== undefined && result.restarts === 0 ? ['the area never restarted'] : []),
];
console.log('');
if (problems.length > 0) {
  for (const problem of problems) console.error(`FAILED: ${problem}`);
  process.exit(1);
}
console.log(
  `No incidents. S3-S6 is set${result.restarts > 0 ? `, after ${String(result.restarts)} restart` : ''}.`,
);
