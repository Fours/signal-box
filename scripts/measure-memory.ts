// `npm run measure:memory`: the worker's memory over six hours of railway time (the milestone 3
// spec's open question 5). It runs the live run headless, as the worker does, on network-hour
// repeating, at the default speed, paced from a fake real clock, and each hour of railway time
// reports the heap after a full collection, the plant's record, each journal's events, the live
// run's log, and what the timeline's history keeps: samples, checkpoints and placings. The run is the same however real time is cut (T1), so the clock moves in 250 ms
// gaps, a second of railway time a pace, and six hours take a few minutes, not an hour and a half.
// Builds first, and needs `--expose-gc`, which the npm script passes.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  areaStreamId,
  createLiveRun,
  DEFAULT_SPEED,
  dispatcherStreamId,
  loadLayout,
  loadTimetable,
  type FromWorker,
} from 'signal-box';

const HOURS = Number(process.argv[2] ?? 6);
const HOUR_MS = 3_600_000;
const GAP_MS = 250;

const gc = (globalThis as { gc?: () => void }).gc;
if (gc === undefined)
  throw new Error('Run with node --expose-gc, as `npm run measure:memory` does');
const read = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));

const layout = loadLayout(read('../layouts/network.json'));
const plan = loadTimetable(read('../timetables/network-hour.json'), layout);
let real = 0;
let logged = 0;
const run = createLiveRun({
  plan,
  post: (message: FromWorker) => {
    if (message.type === 'log') logged += message.entries.length;
  },
  now: () => real,
  turn: () => new Promise((resolve) => setImmediate(resolve)),
});
run.start({ seed: 1, speed: DEFAULT_SPEED });
const current = () => {
  const c = run.current();
  if (c === null) throw new Error('The run failed');
  return c;
};

const mb = (bytes: number) => (bytes / 2 ** 20).toFixed(1);
const streams = [...layout.areas.map((a) => areaStreamId(layout, a.id)), dispatcherStreamId(plan)];
gc();
const baseline = process.memoryUsage().heapUsed;
console.log(`network-hour, repeating, at ${String(DEFAULT_SPEED)}×, for ${String(HOURS)} hours`);
console.log(`heap at the start: ${mb(baseline)} MB`);
console.log('hour  heap MB  record  journals (areas…, dispatcher)  log  trains  history');
const started = performance.now();
for (let hour = 1; hour <= HOURS; hour += 1) {
  const startsAt = () => current().network.timetableStartsAt();
  while (
    (startsAt() === null ? 0 : current().scheduler.now() - (startsAt() ?? 0)) <
    hour * HOUR_MS
  ) {
    real += GAP_MS;
    await run.pace();
  }
  gc();
  const { network, persistence } = current();
  const journals = await Promise.all(
    streams.map(async (s) => (await persistence.journal.read(s, 1, 1e9)).length),
  );
  const trains = Object.keys(network.plant.snapshot().trains).length;
  const kept = current().history?.size();
  console.log(
    [
      String(hour).padStart(4),
      mb(process.memoryUsage().heapUsed).padStart(8),
      String(network.plant.record.length).padStart(7),
      `  ${journals.join(', ')}`.padEnd(30),
      String(logged).padStart(4),
      String(trains).padStart(7),
      kept === undefined
        ? '  none'
        : `  ${String(kept.samples)} samples, ${String(kept.checkpoints)} checkpoints, ${String(kept.placings)} placings`,
    ].join(' '),
  );
}
console.log(`${((performance.now() - started) / 1000).toFixed(0)} s of real time`);
// The cluster runs on the run's own loop, which nothing paces now, so leave it there.
process.exit(0);
