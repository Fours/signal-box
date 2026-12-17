// `npm run measure:lies`: what a run of the `lies` mix costs, and how often each lie lands on
// something it can hide, for the milestone 5 spec's T2, which sets the lies' weights and the hunt's
// size from it. It runs the rush on the scenario, one run at a time on one core, with every
// invariant, seeds of `lies` in each mode and, for a baseline on the same machine, seeds of `all`
// in contract mode. For each lie it counts how many were drawn and how many hid something, from
// the plant's `hiding` entries; for each obstruction, how many a train ran onto the section of
// and how many it struck; for each lost count, how many a train entered the section of before it
// was reset; and how often `detectionBypassed` met `pointsStuck` on the same points. It writes
// every run and the summary to docs/decisions/data/0026-t2/. Builds first.
//
//   npm run measure:lies -- [seeds of lies a mode, default 100] [seeds of all, default 25]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadLayout, loadTimetable } from 'signal-box';
import {
  LIE_KINDS,
  LIE_WEIGHTS,
  liesOf,
  plantRecords,
  railwayScenario,
  RUN_MS,
  type Mix,
} from 'signal-box/rehearsal';
import type { NetworkMode } from '@kylewillett/troupe/rehearsal';

const LIES = Number(process.argv[2] ?? 100);
const BASELINE = Number(process.argv[3] ?? 25);
/** The size of a round, as the spec has it: seeds a mix and mode, and the mixes and modes. */
const ROUND_SEEDS = 10_000;
/** The workers the hunt runs, within its memory budget (milestone 4's T8). */
const WORKERS = 17;

const read = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));
const layout = loadLayout(read('../layouts/network.json'));
const rush = loadTimetable(read('../timetables/network-rush.json'), layout);

/** For each kind: how many were drawn, and how many hid something or landed where it could. */
type Counts = Record<string, { drawn: number; hid: number; struck?: number }>;

interface Measured {
  readonly mix: Mix;
  readonly mode: NetworkMode;
  readonly seed: number;
  readonly ms: number;
  readonly faults: number;
  readonly entries: number;
  readonly counts: Counts;
  /** How many `detectionBypassed` were under way on points while a `pointsStuck` was. */
  readonly bypassedMetStuck: number;
  /** The invariants that found a violation, expected or not, with how many. */
  readonly violations: Record<string, number>;
}

type FaultEntry = Extract<ReturnType<typeof plantRecords>[number], { type: 'fault' }>;

function countsOf(records: ReturnType<typeof plantRecords>) {
  const counts: Counts = {};
  const add = (kind: string, hid: boolean, struck?: boolean) => {
    const c = (counts[kind] ??= { drawn: 0, hid: 0 });
    c.drawn += 1;
    if (hid) c.hid += 1;
    if (struck !== undefined) c.struck = (c.struck ?? 0) + (struck ? 1 : 0);
  };
  for (const lie of liesOf(records)) add(lie.fault.kind, lie.hid.length > 0);

  const faults = records.filter((r): r is FaultEntry => r.type === 'fault');
  const span = (id: number) => {
    const begin = faults.find((f) => f.id === id && f.phase === 'begin')?.at ?? 0;
    const end = faults.find((f) => f.id === id && f.phase === 'end')?.at ?? Infinity;
    return [begin, end] as const;
  };
  const entered = (section: string, from: number, to: number) =>
    records.some(
      (r) => r.type === 'trainEntered' && r.section === section && r.at >= from && r.at <= to,
    );
  for (const f of faults.filter((x) => x.phase === 'begin')) {
    if (f.fault.kind === 'obstruction') {
      const [from, to] = span(f.id);
      const struck = records.some(
        (r) => r.type === 'incident' && r.kind === 'obstructionStruck' && r.fault === f.id,
      );
      add('obstruction', entered(f.fault.section, from, to) || struck, struck);
    }
    if (f.fault.kind === 'axleCounterDisturbed') {
      const { section } = f.fault;
      const [from] = span(f.id);
      const reset = records.find(
        (r) =>
          r.type === 'axleCount' &&
          r.section === section &&
          r.cause === 'reset' &&
          !r.disturbed &&
          r.at > from,
      );
      add('axleCounterDisturbed', entered(section, from, reset?.at ?? Infinity));
    }
  }
  let bypassedMetStuck = 0;
  for (const f of faults.filter(
    (x) => x.phase === 'begin' && x.fault.kind === 'detectionBypassed',
  )) {
    const [from, to] = span(f.id);
    const points = 'points' in f.fault ? f.fault.points : '';
    const met = faults.some((s) => {
      if (s.phase !== 'begin' || s.fault.kind !== 'pointsStuck' || s.fault.points !== points) {
        return false;
      }
      const [sFrom, sTo] = span(s.id);
      return sFrom <= to && from <= sTo;
    });
    if (met) bypassedMetStuck += 1;
  }
  return { counts, bypassedMetStuck };
}

async function measure(mix: Mix, mode: NetworkMode, count: number): Promise<Measured[]> {
  const scenario = railwayScenario({ layout, timetable: rush, mix, mode });
  const out: Measured[] = [];
  for (let seed = 1; seed <= count; seed += 1) {
    const started = performance.now();
    const run = await scenario.run({ seed });
    const ms = Math.round(performance.now() - started);
    const records = plantRecords(run.history);
    const violations: Record<string, number> = {};
    for (const v of [...run.violations, ...run.expected]) {
      violations[v.invariant] = (violations[v.invariant] ?? 0) + 1;
    }
    const measured: Measured = {
      mix,
      mode,
      seed,
      ms,
      faults: run.plan.length,
      entries: run.history.length,
      ...countsOf(records),
      violations,
    };
    out.push(measured);
    console.log(JSON.stringify({ mix, mode, seed, ms, faults: measured.faults }));
  }
  return out;
}

const mean = (values: readonly number[]) =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;

function summary(runs: readonly Measured[]) {
  const kinds = [...LIE_KINDS, 'axleCounterDisturbed', 'obstruction'];
  const per10k = (n: number) => Math.round((n / runs.length) * ROUND_SEEDS);
  const byKind = Object.fromEntries(
    kinds.map((kind) => {
      const drawn = runs.reduce((n, r) => n + (r.counts[kind]?.drawn ?? 0), 0);
      const hid = runs.reduce((n, r) => n + (r.counts[kind]?.hid ?? 0), 0);
      const struck = runs.reduce((n, r) => n + (r.counts[kind]?.struck ?? 0), 0);
      return [
        kind,
        {
          weight: LIE_WEIGHTS[kind] ?? 1,
          drawn,
          hid,
          ...(kind === 'obstruction' ? { struck } : {}),
          hidPer10kSeeds: per10k(hid),
        },
      ];
    }),
  );
  const violations: Record<string, number> = {};
  for (const r of runs) {
    for (const [name, n] of Object.entries(r.violations)) {
      violations[name] = (violations[name] ?? 0) + (n > 0 ? 1 : 0);
    }
  }
  return {
    runs: runs.length,
    msMean: Math.round(mean(runs.map((r) => r.ms))),
    faultsMean: Number(mean(runs.map((r) => r.faults)).toFixed(1)),
    byKind,
    bypassedMetStuck: runs.reduce((n, r) => n + r.bypassedMetStuck, 0),
    bypassedMetStuckPer10kSeeds: per10k(runs.reduce((n, r) => n + r.bypassedMetStuck, 0)),
    seedsWithViolation: violations,
  };
}

const lies = [
  ...(await measure('lies', 'contract', LIES)),
  ...(await measure('lies', 'chaos', LIES)),
];
const baseline = await measure('all', 'contract', BASELINE);
const liesMs = mean(lies.map((r) => r.ms));
const baselineMs = mean(baseline.map((r) => r.ms));
const date = new Date().toISOString().slice(0, 10);
const folder = fileURLToPath(new URL('../docs/decisions/data/0026-t2/', import.meta.url));
mkdirSync(folder, { recursive: true });
const result = {
  date,
  runMs: RUN_MS,
  timetable: rush.timetable.id,
  node: process.version,
  lies: {
    contract: summary(lies.filter((r) => r.mode === 'contract')),
    chaos: summary(lies.filter((r) => r.mode === 'chaos')),
    both: summary(lies),
  },
  all: summary(baseline),
  /** A run of lies against one of all, on this machine, one at a time. */
  costRatio: Number((liesMs / baselineMs).toFixed(2)),
  /**
   * A round of 10,000 seeds of every mix in both modes on 17 workers, in hours: the five of
   * milestone 4 at all's mean, and lies at its own.
   */
  roundHours: Number(
    (((10 * baselineMs + 2 * liesMs) * ROUND_SEEDS) / WORKERS / 3_600_000).toFixed(1),
  ),
  runs: [...lies, ...baseline],
};
const file = `${folder}measure-lies-${date}.json`;
writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      lies: result.lies.both,
      all: result.all,
      costRatio: result.costRatio,
      roundHours: result.roundHours,
    },
    null,
    2,
  ),
);
console.log(`Wrote ${file}`);
