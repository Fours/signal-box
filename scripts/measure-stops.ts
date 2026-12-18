// `npm run measure:stops`: what the emergency stop costs the rush with milestone 4's faults, for the
// milestone 5 spec's T6 (decision 0025, open question 4). It runs the rush on the scenario, one run
// at a time on one core, on seeds of a mix in contract mode, milestone 4's `all` by default, and
// counts each area's emergency stops by cause, how each ended (lifted, lapsed, or neither by the
// run's end), and how long each lasted, with the run's longest standstill against
// `LONGEST_STILL_MS`, and the violations marked expected, by limit or decision. It writes every
// run and the summary to docs/decisions/data/0026-t6/. Builds first.
//
//   npm run measure:stops -- [seeds, default 100] [mix, default all]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { areaStreamId, loadLayout, loadTimetable, type InterlockingEvent } from 'signal-box';
import {
  LONGEST_STILL_MS,
  longestStill,
  railwayScenario,
  RECOVERY_MS,
  streamEvents,
  isMix,
  MIXES,
} from 'signal-box/rehearsal';

const SEEDS = Number(process.argv[2] ?? 100);
const MIX = process.argv[3] ?? 'all';
if (!isMix(MIX)) throw new RangeError(`No mix ${MIX}: one of ${MIXES.join(', ')}`);

const read = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));
const layout = loadLayout(read('../layouts/network.json'));
const rush = loadTimetable(read('../timetables/network-rush.json'), layout);
const scenario = railwayScenario({ layout, timetable: rush, mix: MIX });

interface Stop {
  readonly area: string;
  readonly train: string;
  readonly why: string;
  readonly at: number;
  readonly ended: 'lifted' | 'lapsed' | 'left' | 'never';
  /** How long it lasted, to the run's end if it never ended. */
  readonly ms: number;
}

interface Measured {
  readonly seed: number;
  readonly stops: readonly Stop[];
  readonly longestStillMs: number;
  readonly violations: readonly string[];
  /** Each violation marked expected: its invariant, and the limit or decision it was marked by. */
  readonly expected: readonly string[];
}

/** What marked a violation expected: its limit, or the decision a liveness mark cites. */
const markOf = (v: { invariant: string; expected?: string; limit?: string }): string =>
  `${v.invariant}: ${v.limit ?? /\(decision (\d+)\)$/.exec(v.expected ?? '')?.[1] ?? 'other'}`;

function stopsOf(history: Parameters<typeof streamEvents>[0], end: number): Stop[] {
  const stops: Stop[] = [];
  for (const area of layout.areas) {
    const events = streamEvents<InterlockingEvent>(history, areaStreamId(layout, area.id));
    const open = new Map<string, { why: string; at: number; version: number }>();
    const close = (train: string, ended: Stop['ended'], at: number) => {
      const stop = open.get(train);
      if (stop === undefined) return;
      open.delete(train);
      stops.push({ area: area.id, train, why: stop.why, at: stop.at, ended, ms: at - stop.at });
    };
    for (const { time, event } of events) {
      if (event.type === 'emergencyStopped') {
        const { cause } = event;
        const why = 'section' in cause ? `section ${cause.why}` : `points ${cause.why}`;
        open.set(event.train, { why, at: time, version: event.version });
      } else if (event.type === 'emergencyLifted') {
        close(event.train, 'lifted', time);
      } else if (event.type === 'authorityLapsed') {
        if (open.get(event.train)?.version === event.version) close(event.train, 'lapsed', time);
      } else if (event.type === 'trainLeft') {
        close(event.train, 'left', time);
      }
    }
    for (const train of [...open.keys()]) close(train, 'never', end);
  }
  return stops;
}

const runs: Measured[] = [];
const started = performance.now();
for (let seed = 1; seed <= SEEDS; seed += 1) {
  const run = await scenario.run({ seed });
  const end = run.history.at(-1)?.time ?? 0;
  runs.push({
    seed,
    stops: stopsOf(run.history, end),
    longestStillMs: longestStill(rush, run.history),
    violations: run.violations.map((v) => `${v.invariant}: ${v.message}`),
    expected: run.expected.map((v) => markOf(v as Parameters<typeof markOf>[0])),
  });
  if (seed % 10 === 0)
    console.log(`${String(seed)} seeds, ${((performance.now() - started) / 1_000).toFixed(0)} s`);
}

const all = runs.flatMap((r) => r.stops);
const count = (key: (s: Stop) => string) => {
  const out: Record<string, number> = {};
  for (const s of all) out[key(s)] = (out[key(s)] ?? 0) + 1;
  return out;
};
const sorted = all.map((s) => s.ms).sort((a, b) => a - b);
const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
const stills = runs.map((r) => r.longestStillMs).sort((a, b) => a - b);
const summary = {
  command: `npm run measure:stops -- ${String(SEEDS)} ${MIX}`,
  node: process.version,
  mix: MIX,
  mode: 'contract',
  seeds: SEEDS,
  seedsWithStops: runs.filter((r) => r.stops.length > 0).length,
  stops: all.length,
  byCause: count((s) => s.why),
  byEnd: count((s) => s.ended),
  stopMs: { median: at(0.5), p90: at(0.9), max: at(1) },
  longestStillMs: { median: stills[Math.floor(stills.length / 2)] ?? 0, max: stills.at(-1) ?? 0 },
  longestStillFaultFreeMs: LONGEST_STILL_MS,
  recoveryMs: RECOVERY_MS,
  seedsFailing: runs.filter((r) => r.violations.length > 0).map((r) => r.seed),
  seedsWithExpected: runs.filter((r) => r.expected.length > 0).length,
  expected: (() => {
    const out: Record<string, number> = {};
    for (const e of runs.flatMap((r) => r.expected)) out[e] = (out[e] ?? 0) + 1;
    return out;
  })(),
};
const out = fileURLToPath(new URL('../docs/decisions/data/0026-t6/', import.meta.url));
mkdirSync(out, { recursive: true });
writeFileSync(`${out}stops-runs.json`, `${JSON.stringify(runs, null, 2)}\n`);
writeFileSync(`${out}stops.json`, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
