// `npm run measure:run`: what one rehearsed run of the railway costs, for the milestone 4 spec's
// T2, which sets the run's length and the hunt's size from it. It runs the rush on the scenario,
// one run at a time on one core, with no faults and then with Rehearsal's own faults (nodes,
// clocks, network and disks: the `all` mix less the railway's own, which T4 adds), and writes each
// run's wall time, history size and entries by kind to docs/decisions/data/. Builds first.
//
//   npm run measure:run -- [faulted seeds, default 50] [seeds with no faults, default 5]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadLayout, loadTimetable } from 'signal-box';
import { railwayScenario, RUN_MS } from 'signal-box/rehearsal';

const FAULTED = Number(process.argv[2] ?? 50);
const QUIET = Number(process.argv[3] ?? 5);
/** The hunt's size and machine, as the spec gives them. */
const SEEDS = 1_000_000;
const WORKERS = 17;

const read = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));
const layout = loadLayout(read('../layouts/network.json'));
const rush = loadTimetable(read('../timetables/network-rush.json'), layout);

interface Measured {
  readonly seed: number;
  readonly ms: number;
  readonly faults: number;
  readonly entries: number;
  /** The history as JSON, in bytes, summed entry by entry, since a whole one can pass V8's limit. */
  readonly bytes: number;
  /** Message events, which Rehearsal keeps for every message an entity gets. */
  readonly delivered: number;
  readonly incidents: number;
}

async function measure(faulted: boolean, from: number, count: number): Promise<Measured[]> {
  const scenario = railwayScenario({
    layout,
    timetable: rush,
    ...(faulted ? { faults: { nodes: true, clocks: true, network: true, disks: true } } : {}),
  });
  const out: Measured[] = [];
  for (let seed = from; seed < from + count; seed += 1) {
    const started = performance.now();
    const run = await scenario.run({ seed });
    const ms = Math.round(performance.now() - started);
    let bytes = 2;
    let delivered = 0;
    let incidents = 0;
    for (const e of run.history) {
      bytes += JSON.stringify(e).length + 1;
      if (e.kind === 'event' && e.event.type === 'delivered') delivered += 1;
      if (e.kind === 'worldNote' && (e.data as { type?: string }).type === 'incident') {
        incidents += 1;
      }
    }
    const measured = {
      seed,
      ms,
      faults: run.plan.length,
      entries: run.history.length,
      bytes,
      delivered,
      incidents,
    };
    out.push(measured);
    console.log(faulted ? 'faulted' : 'quiet', JSON.stringify(measured));
  }
  return out;
}

const sorted = (values: readonly number[]) => [...values].sort((a, b) => a - b);
const at = (values: readonly number[], q: number) =>
  sorted(values)[Math.min(values.length - 1, Math.floor(q * values.length))] ?? 0;
const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;

function summary(runs: readonly Measured[]) {
  const ms = runs.map((r) => r.ms);
  const bytes = runs.map((r) => r.bytes);
  return {
    runs: runs.length,
    ms: { median: at(ms, 0.5), mean: Math.round(mean(ms)), p90: at(ms, 0.9), max: at(ms, 1) },
    bytes: { median: at(bytes, 0.5), mean: Math.round(mean(bytes)), max: at(bytes, 1) },
    deliveredShare: Number(
      (mean(runs.map((r) => r.delivered)) / mean(runs.map((r) => r.entries))).toFixed(4),
    ),
    withIncidents: runs.filter((r) => r.incidents > 0).length,
    /** A million seeds on 17 workers at the mean, in hours. */
    millionHours: Number(((mean(ms) * SEEDS) / WORKERS / 3_600_000).toFixed(1)),
  };
}

const quiet = await measure(false, 1, QUIET);
const faulted = await measure(true, 1, FAULTED);
const date = new Date().toISOString().slice(0, 10);
const file = fileURLToPath(
  new URL(`../docs/decisions/data/0018-run-cost-${date}.json`, import.meta.url),
);
const result = {
  date,
  runMs: RUN_MS,
  timetable: rush.timetable.id,
  node: process.version,
  quiet: { summary: summary(quiet), runs: quiet },
  faulted: { summary: summary(faulted), runs: faulted },
};
writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
console.log(
  JSON.stringify({ quiet: result.quiet.summary, faulted: result.faulted.summary }, null, 2),
);
console.log(`Wrote ${file}`);
