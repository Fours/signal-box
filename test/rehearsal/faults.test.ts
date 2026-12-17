// Milestone 4, T4: the railway's own faults in a rehearsed run. Each kind's draw stays in the
// spec's ranges; each, put in a plan by hand, lands on the world and is carried out by the plant,
// with its beginning and end in the plant's notes; and a train braking late overruns its authority
// by no more than the bound, which `noOverrun` marks expected, while one braking worse fails it.
import { scenario, type FaultPlan, type Run, type WorldFault } from '@kylewillett/troupe/rehearsal';
import { seededRandom } from '@kylewillett/troupe/testkit';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Layout } from '../../src/layout/index.js';
import type { PlantRecord } from '../../src/plant/index.js';
import {
  LIE_FAULT_KINDS,
  lieFaults,
  NO_OVERRUN,
  plantRecords,
  RAILWAY_FAULT_KINDS,
  railwayFaultOf,
  railwayFaults,
  railwayScenarioOptions,
  safetyInvariants,
  shortestOverlap,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { builtIn } from '../plant/helpers.js';

const rush = timetable('network-rush');
const { layout } = rush;
const own = railwayFaults(layout);

/** Chance as Rehearsal hands a `draw`, from a seeded stream. */
function chance(seed: number) {
  const next = seededRandom(seed);
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

const faultNotes = (run: Run) =>
  plantRecords(run.history).filter(
    (r): r is Extract<PlantRecord, { type: 'fault' }> => r.type === 'fault',
  );

describe('railwayFaults', () => {
  it('declares every kind on the world, each with its own lengths and weight 1', () => {
    expect(Object.keys(own)).toEqual(RAILWAY_FAULT_KINDS);
    const lengths = Object.fromEntries(Object.entries(own).map(([k, o]) => [k, o.lastingMs]));
    expect(lengths).toEqual({
      radioCut: [5_000, 90_000],
      radioLoss: [10_000, 120_000],
      radioDelay: [10_000, 120_000],
      pointsStuck: [10_000, 120_000],
      pointsUndetected: [10_000, 120_000],
      trackCircuitFailed: [10_000, 120_000],
      lateBraking: [30_000, 120_000],
    });
    for (const options of Object.values(own)) {
      expect(options.world).toBe(true);
      expect(options.weight ?? 1).toBe(1);
    }
  });

  it("draws what each lands on from the layout or by a train's number, and how bad it is, in range", () => {
    const draws = (kind: string) =>
      Array.from({ length: 500 }, (_, i) => own[kind]?.draw?.(chance(i + 1)) as never);
    const values = <K extends string>(kind: string, key: K) =>
      draws(kind).map((d: Record<K, unknown>) => d[key]);
    const span = (xs: readonly unknown[]) => [
      Math.min(...(xs as number[])),
      Math.max(...(xs as number[])),
    ];

    for (const kind of ['radioCut', 'radioLoss', 'radioDelay', 'lateBraking']) {
      expect(span(values(kind, 'train')), kind).toEqual([0, 9]);
    }
    const loss = values('radioLoss', 'loss') as number[];
    expect(span(loss)).toEqual([0.1, 0.9]);
    expect(loss.every((l) => Math.round(l * 100) / 100 === l)).toBe(true);
    const delay = values('radioDelay', 'maxMs') as number[];
    expect(Math.min(...delay)).toBeGreaterThanOrEqual(500);
    expect(Math.max(...delay)).toBeLessThanOrEqual(10_000);
    const points = new Set(layout.points.map((p) => p.id));
    for (const kind of ['pointsStuck', 'pointsUndetected']) {
      expect(new Set(values(kind, 'points')), kind).toEqual(points);
    }
    const sections = layout.sections.map((s) => s.id);
    expect(
      values('trackCircuitFailed', 'section').every((s) => sections.includes(s as string)),
    ).toBe(true);
    // The demo network's shortest overlap, which late braking's extra distance never passes.
    expect(shortestOverlap(layout)).toBe(200);
    expect(span(values('lateBraking', 'extraM'))).toEqual([1, 200]);
  });

  it('leaves out a kind with nothing in the layout to land on', () => {
    const bare = { ...builtIn('double-junction'), points: [], routeTable: [] } as Layout;
    expect(Object.keys(railwayFaults(bare))).toEqual([
      'radioCut',
      'radioLoss',
      'radioDelay',
      'trackCircuitFailed',
    ]);
  });
});

describe('lieFaults (milestone 5, T2)', () => {
  const lies = lieFaults(layout);

  it('declares every lie and obstruction on the world, each with the spec’s lengths and its weight', () => {
    expect(Object.keys(lies)).toEqual(LIE_FAULT_KINDS);
    expect(Object.fromEntries(Object.entries(lies).map(([k, o]) => [k, o.lastingMs]))).toEqual({
      trackCircuitClear: [5_000, 120_000],
      axleCounterClear: [5_000, 120_000],
      axleCounterDisturbed: [10_000, 120_000],
      detectionStuck: [10_000, 120_000],
      detectionBypassed: [10_000, 120_000],
      obstruction: [10_000, 120_000],
    });
    for (const options of Object.values(lies)) {
      expect(options.world).toBe(true);
      expect(options.weight).toBeGreaterThan(0);
    }
  });

  it('draws only what is there: counted sections, points, and offsets on the section', () => {
    const draws = (kind: string) =>
      Array.from({ length: 500 }, (_, i) => lies[kind]?.draw?.(chance(i + 1)) as never);
    const sections = new Set(layout.sections.map((s) => s.id));
    const counted = new Set(layout.sections.filter((s) => s.axleCounter === true).map((s) => s.id));
    const points = new Set(layout.points.map((p) => p.id));
    const lengths = new Map(layout.sections.map((s) => [s.id, s.length]));
    const field = (kind: string, key: string) =>
      new Set(draws(kind).map((d: Record<string, unknown>) => d[key]));
    expect(field('trackCircuitClear', 'section')).toEqual(sections);
    expect(field('axleCounterClear', 'section')).toEqual(counted);
    expect(field('axleCounterDisturbed', 'section')).toEqual(counted);
    expect(field('detectionStuck', 'points')).toEqual(points);
    expect(field('detectionStuck', 'position')).toEqual(new Set(['normal', 'reverse']));
    expect(field('detectionBypassed', 'points')).toEqual(points);
    for (const { section, offset } of draws('obstruction') as {
      section: string;
      offset: number;
    }[]) {
      expect(sections.has(section)).toBe(true);
      expect(Number.isInteger(offset)).toBe(true);
      expect(offset).toBeGreaterThanOrEqual(1);
      expect(offset).toBeLessThanOrEqual((lengths.get(section) ?? 0) - 1);
    }
  });

  it('leaves out the axle counter’s kinds with no counters, and the detection lies with no points', () => {
    const bare = { ...builtIn('double-junction'), points: [], routeTable: [] } as Layout;
    expect(Object.keys(lieFaults(bare))).toEqual(['trackCircuitClear', 'obstruction']);
  });

  it("makes each one the plant's fault", () => {
    expect(
      railwayFaultOf({
        at: 1,
        world: 'obstruction',
        ms: 10_000,
        data: { section: 'SL1_T1', offset: 5 },
      }),
    ).toEqual({ kind: 'obstruction', section: 'SL1_T1', offset: 5 });
  });
});

describe('railwayFaultOf', () => {
  it("makes the plant's fault from Rehearsal's, its kind from the fault's name", () => {
    expect(railwayFaultOf({ at: 1, world: 'radioCut', ms: 5_000, data: { train: 2 } })).toEqual({
      kind: 'radioCut',
      train: 2,
    });
  });

  it('refuses a kind that is not the railway’s, or data that is not an object', () => {
    expect(() => railwayFaultOf({ at: 1, world: 'flood', ms: 1, data: {} })).toThrow(TypeError);
    for (const data of [undefined, null, 3, [1]]) {
      expect(() =>
        railwayFaultOf({
          at: 1,
          world: 'radioCut',
          ms: 1,
          ...(data === undefined ? {} : { data }),
        }),
      ).toThrow(TypeError);
    }
  });
});

describe('a plan of every kind, by hand', () => {
  // Every train is on the railway within the first minute (the spec's "rush").
  const plan: WorldFault[] = [
    { at: 0, world: 'radioCut', ms: 5_000, data: { train: 0 } },
    { at: 60_000, world: 'radioCut', ms: 20_000, data: { train: 1 } },
    { at: 70_000, world: 'radioLoss', ms: 20_000, data: { train: 2, loss: 0.5 } },
    { at: 80_000, world: 'radioDelay', ms: 20_000, data: { train: 3, maxMs: 2_000 } },
    { at: 90_000, world: 'pointsStuck', ms: 20_000, data: { points: 'J_P2' } },
    { at: 100_000, world: 'pointsUndetected', ms: 20_000, data: { points: 'L_P1' } },
    { at: 110_000, world: 'trackCircuitFailed', ms: 20_000, data: { section: 'T_T1' } },
    { at: 120_000, world: 'lateBraking', ms: 30_000, data: { train: 4, extraM: 50 } },
  ];
  let run: Run;
  beforeAll(async () => {
    const s = scenario({
      ...railwayScenarioOptions({ layout, timetable: rush, faults: { own } }),
      invariants: safetyInvariants(layout),
    });
    run = await s.run({ seed: 1, plan, untilMs: 200_000 });
  }, 60_000);

  it("notes each one's beginning and end, on the plant's next tick after each", () => {
    const notes = faultNotes(run);
    // The plant ticks every 100 ms: what arrives at a tick's time is in it or the next.
    const onNextTick = (at: number | undefined, ms: number) =>
      at !== undefined && at >= Math.max(100, ms) && at <= ms + 100;
    plan.forEach((fault, i) => {
      const kind = fault.world;
      const begin = notes.find((n) => n.id === i + 1 && n.phase === 'begin');
      const end = notes.find((n) => n.id === i + 1 && n.phase === 'end');
      expect(begin?.fault.kind, kind).toBe(kind);
      expect(onNextTick(begin?.at, fault.at), `${kind} begins at ${String(begin?.at)}`).toBe(true);
      expect(onNextTick(end?.at, fault.at + fault.ms), `${kind} ends at ${String(end?.at)}`).toBe(
        true,
      );
    });
  });

  it('does nothing before any train is on the railway, and says so', () => {
    const [begin, end] = faultNotes(run).filter((n) => n.id === 1);
    expect(begin).toMatchObject({ phase: 'begin', ignored: 'noTrain' });
    expect(end).toMatchObject({ phase: 'end', ignored: 'noTrain' });
  });

  it('lands each train fault on a train on the railway, and late braking at its rate', () => {
    const begins = faultNotes(run).filter((n) => n.phase === 'begin' && n.id > 1);
    const trains = new Set(rush.timetable.trains.map((t) => t.id));
    for (const n of begins.filter((b) => 'train' in b.fault)) {
      expect(trains.has(n.train ?? ''), n.fault.kind).toBe(true);
    }
    expect(begins.find((n) => n.fault.kind === 'lateBraking')?.rate).toBeGreaterThan(0);
  });

  it('breaks no safety invariant', () => {
    expect(run.violations).toEqual([]);
  });
});

describe('a plan of every lie and obstruction, by hand', () => {
  const counted = layout.sections.filter((s) => s.axleCounter === true).map((s) => s.id);
  const [onSingle = ''] = counted;
  const plan: WorldFault[] = [
    { at: 30_000, world: 'trackCircuitClear', ms: 20_000, data: { section: 'T_T1' } },
    { at: 40_000, world: 'axleCounterClear', ms: 20_000, data: { section: onSingle } },
    { at: 50_000, world: 'axleCounterDisturbed', ms: 20_000, data: { section: onSingle } },
    {
      at: 60_000,
      world: 'detectionStuck',
      ms: 20_000,
      data: { points: 'J_P1', position: 'reverse' },
    },
    { at: 70_000, world: 'detectionBypassed', ms: 20_000, data: { points: 'L_P1' } },
    { at: 80_000, world: 'obstruction', ms: 20_000, data: { section: 'T_T1', offset: 10 } },
  ];
  let run: Run;
  beforeAll(async () => {
    const s = scenario({
      ...railwayScenarioOptions({ layout, timetable: rush, faults: { own: lieFaults(layout) } }),
      invariants: [],
    });
    run = await s.run({ seed: 1, plan, untilMs: 120_000 });
  }, 60_000);

  it("lands each on the world, the plant carrying it out, with its beginning and end in the plant's notes", () => {
    const notes = faultNotes(run);
    plan.forEach((fault, i) => {
      const begin = notes.find((n) => n.id === i + 1 && n.phase === 'begin');
      const end = notes.find((n) => n.id === i + 1 && n.phase === 'end');
      expect(begin?.fault, fault.world).toEqual({ kind: fault.world, ...(fault.data as object) });
      expect(begin?.ignored).toBeUndefined();
      expect(end?.at ?? 0, fault.world).toBeGreaterThan(begin?.at ?? Infinity);
    });
    expect(counted.length).toBeGreaterThan(0);
  });
});

describe('late braking', () => {
  // Train number 7 is u2 as the fault begins, which brakes for L_S8 while it lasts (seed 1).
  const lateOnU2 = (extraM: number): FaultPlan => [
    { at: 37_310, world: 'lateBraking', ms: 85_472, data: { train: 7, extraM } },
  ];
  const bound = shortestOverlap(layout);
  const lengths = new Map(layout.sections.map((s) => [s.id, s.length]));

  /**
   * The run, with an observer in its world that measures how far each overrunning train's head
   * goes past the end its cab showed, until it next stands or is given another authority.
   */
  async function overrun(plan: FaultPlan) {
    const opts = railwayScenarioOptions({ layout, timetable: rush, faults: { own } });
    const build = opts.world;
    if (build === undefined) throw new Error('The scenario has no world');
    const past = new Map<string, number>();
    const s = scenario({
      ...opts,
      invariants: safetyInvariants(layout),
      world: (ctx) => {
        const world = build(ctx);
        const { plant } = world.world;
        let seen = 0;
        const watching = new Map<string, { head: string; before: number }>();
        plant.field.onTick(() => {
          for (const r of plant.record.slice(seen)) {
            if (r.type === 'incident' && r.kind === 'authorityOverrun' && r.display !== null) {
              const train = plant.snapshot().trains[r.train];
              const head = train?.steps.at(-1)?.section;
              if (head !== undefined) watching.set(r.train, { head, before: 0 });
            }
            if (r.type === 'cabDisplay' && r.display !== null) watching.delete(r.train);
          }
          seen = plant.record.length;
          for (const [id, w] of watching) {
            const train = plant.snapshot().trains[id];
            if (train === undefined) {
              watching.delete(id);
              continue;
            }
            const head = train.steps.at(-1)?.section ?? w.head;
            if (head !== w.head) {
              w.before += lengths.get(w.head) ?? 0;
              w.head = head;
            }
            past.set(id, Math.max(past.get(id) ?? 0, w.before + train.offset));
            if (train.speed === 0) watching.delete(id);
          }
        });
        return world;
      },
    });
    const run = await s.run({ seed: 1, plan, untilMs: 200_000 });
    return { run, past };
  }

  it('overruns its authority within the bound, and noOverrun marks it expected', async () => {
    const { run, past } = await overrun(lateOnU2(bound));
    const overruns = run.expected.filter((v) => v.invariant === NO_OVERRUN);
    expect(overruns.map((v) => v.message)).toContain(
      'Train u2 passed the end of its authority, signal L_S8',
    );
    expect(past.get('u2')).toBeGreaterThan(0);
    expect(past.get('u2')).toBeLessThanOrEqual(bound);
    expect(run.violations).toEqual([]);
  }, 60_000);

  it('fails noOverrun when planted to brake at a lower rate than the bound allows', async () => {
    const { run, past } = await overrun(lateOnU2(2 * bound));
    expect(past.get('u2')).toBeGreaterThan(bound);
    const unexpected = run.violations.filter((v) => v.invariant === NO_OVERRUN);
    expect(unexpected.map((v) => v.message)).toContain(
      'Train u2 passed the end of its authority, signal L_S8',
    );
    expect(unexpected.every((v) => v.expected === undefined)).toBe(true);
  }, 60_000);
});
