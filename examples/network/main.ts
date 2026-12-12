// `npm run example:network`: network-hour on three nodes, narrated. Add
// `-- --kill node-2 --at 20m` to kill a node mid-run. Exits 1 if the run went wrong.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseDuration } from '../duration.ts';
import { runNetwork } from './network.ts';

const USAGE =
  'Usage: npm run example:network [-- --kill <node> --at <time>], with a node such as node-2 and a time such as 20m';

let kill: { node: string; atMs: number } | undefined;
try {
  const { values } = parseArgs({
    options: { kill: { type: 'string' }, at: { type: 'string' } },
  });
  if ((values.kill === undefined) !== (values.at === undefined)) {
    throw new RangeError('--kill and --at go together');
  }
  if (values.kill !== undefined && values.at !== undefined) {
    kill = { node: values.kill, atMs: parseDuration(values.at) };
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(USAGE);
  process.exit(2);
}

const read = (file: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'));

let result: Awaited<ReturnType<typeof runNetwork>>;
try {
  result = await runNetwork({
    layoutJson: read('layouts/network.json'),
    timetableJson: read('timetables/network-hour.json'),
    ...(kill === undefined ? {} : { kill }),
    log: (line) => {
      console.log(line);
    },
  });
} catch (error) {
  console.error('');
  console.error(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(error instanceof RangeError ? 2 : 1);
}

const { killed } = result;
const problems = [
  ...result.incidents.map((i) => `incident: ${JSON.stringify(i)}`),
  ...(result.ended === result.workings
    ? []
    : [`${String(result.workings - result.ended)} workings never ended`]),
  ...(kill !== undefined && killed === null ? [`${kill.node} was never killed`] : []),
  ...(killed === null
    ? []
    : killed.held
        .filter((what) => !(what in killed.cameBack))
        .map((what) => `${what} never came back`)),
];
console.log('');
if (problems.length > 0) {
  for (const problem of problems) console.error(`FAILED: ${problem}`);
  process.exit(1);
}
const { routesSet, handoffs, crossings, turnarounds } = result.counts;
const minutes = (result.endedAt / 60_000).toFixed(1);
console.log(
  `No incidents. All ${String(result.workings)} workings ended by ${minutes} min: ${String(routesSet)} routes set, ${String(handoffs)} handoffs, ${String(crossings)} crossings at the loop, ${String(turnarounds)} trains turned round${killed === null ? '' : `, and ${killed.node} killed at ${(killed.at / 60_000).toFixed(1)} min`}.`,
);
