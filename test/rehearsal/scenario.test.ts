// Milestone 4, T2: the railway as a Rehearsal scenario, with the plant in the run's world on
// simulation time and its member a client that faults can cut off (decision 0018). With no
// faults, the rush runs to its end; a seed repeats byte for byte; killing every node in turn and
// cutting the plant's member off leave the plant stepping throughout; and `recovers` passes.
import { scenario, type FaultPlan, type History, type Run } from '@kylewillett/troupe/rehearsal';
import { beforeAll, describe, expect, it } from 'vitest';
import { dispatcherStreamId, type DispatcherEvent } from '../../src/dispatcher/index.js';
import type { PlantRecord } from '../../src/plant/index.js';
import {
  PLANT_NOTE,
  QUIET_MS,
  railwayScenario,
  railwayScenarioOptions,
  RUN_MS,
  type RailwayScenarioOptions,
} from '../../src/rehearsal/index.js';
import { DEFAULT_NODES, PLANT_MEMBER } from '../../src/sim/index.js';
import { onceThrough } from '../../src/timetable/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { builtIn } from '../plant/helpers.js';

const rush = timetable('network-rush');
const base: RailwayScenarioOptions = { layout: rush.layout, timetable: rush };
/** The plant's tick, in ms. */
const TICK_MS = 100;

/** The plant's record, from its notes in a run's history. */
const plantNotes = (history: History): PlantRecord[] =>
  history.flatMap((e) =>
    e.kind === 'worldNote' && e.name === PLANT_NOTE ? [e.data as unknown as PlantRecord] : [],
  );

const incidents = (history: History) => plantNotes(history).filter((r) => r.type === 'incident');

/** The dispatcher's journal, from the history's last entry. */
function dispatcherEvents(history: History): DispatcherEvent[] {
  const journal = history.at(-1);
  if (journal?.kind !== 'journal') throw new Error('The history ends with no journal');
  const stream = dispatcherStreamId(rush);
  return journal.events
    .filter((e) => e.persistenceId === stream)
    .map((e) => e.event as unknown as DispatcherEvent);
}

/** Checks every working of the rush called at each of its calls, in order, and ended. */
function expectTimetableRan(history: History): void {
  const events = dispatcherEvents(history);
  for (const working of rush.timetable.workings) {
    const mine = events.filter((e) => 'working' in e && e.working === working.headcode);
    const called = mine.flatMap((e) => (e.type === 'called' ? [e.signal] : []));
    expect(called, working.headcode).toEqual(working.calls.map((c) => c.signal));
    expect(
      mine.some((e) => e.type === 'workingEnded'),
      working.headcode,
    ).toBe(true);
  }
  const gone = plantNotes(history).flatMap((r) => (r.type === 'trainGone' ? [r.train] : []));
  expect(gone.sort()).toEqual(rush.timetable.trains.map((t) => t.id).sort());
}

/**
 * The scenario, with an observer in each run's world that keeps the time of every tick of the
 * plant, as a test can see it and the history can't.
 */
function observed(options: RailwayScenarioOptions = base) {
  const opts = railwayScenarioOptions(options);
  const build = opts.world;
  if (build === undefined) throw new Error('The scenario has no world');
  let ticks: number[] = [];
  const watched = scenario({
    ...opts,
    world: (ctx) => {
      const world = build(ctx);
      ticks = [];
      world.world.plant.field.onTick((at) => ticks.push(at));
      return world;
    },
  });
  return { scenario: watched, ticks: () => ticks };
}

/** Checks the plant ticked every `TICK_MS` from its first tick to the run's end. */
function expectSteppedThroughout(ticks: readonly number[], run: Run): void {
  expect(ticks[0]).toBe(TICK_MS);
  const gaps = new Set(ticks.slice(1).map((t, i) => t - (ticks[i] ?? 0)));
  expect([...gaps]).toEqual([TICK_MS]);
  expect(ticks.at(-1)).toBeGreaterThan(run.untilMs - TICK_MS);
}

/** Each node's incarnations' stop and next start, by node. */
function downtimes(history: History): { node: string; from: number; to: number }[] {
  const down: { node: string; from: number; to: number }[] = [];
  const stopped = new Map<string, number>();
  for (const e of history) {
    if (e.kind === 'stop') stopped.set(e.node, e.time);
    if (e.kind === 'start' && stopped.has(e.node)) {
      down.push({ node: e.node, from: stopped.get(e.node) ?? 0, to: e.time });
      stopped.delete(e.node);
    }
  }
  return down;
}

describe('a run with no faults', () => {
  let run: Run;
  beforeAll(async () => {
    run = await railwayScenario({
      ...base,
    }).run({ seed: 1 });
  }, 60_000);

  it('runs the rush to its end, every working calling where it should, with no incident', () => {
    expect(run.plan).toEqual([]);
    expectTimetableRan(run.history);
    expect(incidents(run.history)).toEqual([]);
  });

  it('notes every entry of the plant record, at the time of the tick that wrote it', () => {
    const notes = run.history.filter((e) => e.kind === 'worldNote');
    expect(notes.length).toBeGreaterThan(100);
    for (const note of notes) {
      expect(note.name).toBe(PLANT_NOTE);
      expect((note.data as { at: number }).at).toBe(note.time);
    }
    const kinds = new Set(plantNotes(run.history).map((r) => r.type));
    for (const kind of ['trainPlaced', 'occupancy', 'pointsMoving', 'lamp', 'cabDisplay']) {
      expect(kinds).toContain(kind);
    }
  });

  it('has the plant member as a client hosting only the plant, and the nodes the rest', () => {
    const starts = run.history.filter((e) => e.kind === 'start');
    expect(starts.map((s) => s.node).sort()).toEqual([...DEFAULT_NODES, PLANT_MEMBER].sort());
    for (const start of starts) {
      expect(start.hosts, start.node).toEqual(
        start.node === PLANT_MEMBER ? ['field', 'cab', 'radio'] : ['area', 'train', 'dispatcher'],
      );
    }
  });

  it('passes every invariant: safety, liveness and the cluster', () => {
    expect(run.violations).toEqual([]);
    expect(run.expected).toEqual([]);
  });

  it('lasts twenty minutes, the last eight of them quiet', () => {
    const entry = run.history[0];
    expect(entry).toMatchObject({ kind: 'run', durationMs: RUN_MS, quietFrom: RUN_MS - QUIET_MS });
    expect(run.untilMs).toBe(RUN_MS);
  });
});

describe('the same seed', () => {
  const faulted = railwayScenario({
    ...base,
    faults: { nodes: true, clocks: true, network: true, disks: true },
  });
  const untilMs = 150_000;

  it('gives the same history twice, byte for byte, and another seed another', async () => {
    const [a, b, c] = await Promise.all([
      faulted.run({ seed: 7, untilMs }),
      faulted.run({ seed: 7, untilMs }),
      faulted.run({ seed: 8, untilMs }),
    ]);
    expect(a.plan.length).toBeGreaterThan(0);
    expect(JSON.stringify(a.history)).toBe(JSON.stringify(b.history));
    expect(c.plan).not.toEqual(a.plan);
    expect(JSON.stringify(c.history)).not.toBe(JSON.stringify(a.history));
  }, 60_000);

  it('repeats from its replay line', async () => {
    const a = await faulted.run({ seed: 7, untilMs });
    const b = await faulted.run({ replay: a.replay });
    expect(JSON.stringify(b.history)).toBe(JSON.stringify(a.history));
  }, 60_000);
});

describe('killing every node in turn', () => {
  const plan: FaultPlan = DEFAULT_NODES.map((node, i) => ({
    at: 60_000 + i * 120_000,
    kill: node,
    restartAfterMs: 10_000,
  }));
  let run: Run;
  let ticks: readonly number[];
  beforeAll(async () => {
    const watched = observed();
    run = await watched.scenario.run({ seed: 1, plan, untilMs: 480_000 });
    ticks = watched.ticks();
  }, 60_000);

  it('leaves the plant stepping throughout, every tick of it', () => {
    const killed = run.history.filter((e) => e.kind === 'stop');
    expect(killed.map((e) => [e.node, e.why])).toEqual(DEFAULT_NODES.map((n) => [n, 'killed']));
    expectSteppedThroughout(ticks, run);
  });

  it('notes the trains moving while each node is down', () => {
    const notes = plantNotes(run.history);
    const down = downtimes(run.history);
    expect(down.map((d) => d.node)).toEqual([...DEFAULT_NODES]);
    for (const { node, from, to } of down) {
      const moved = notes.filter(
        (r) => r.at > from && r.at < to && (r.type === 'trainEntered' || r.type === 'trainLeft'),
      );
      expect(moved.length, node).toBeGreaterThan(0);
    }
    expect(incidents(run.history)).toEqual([]);
  });

  it('passes every safety invariant', () => {
    expect(run.violations).toEqual([]);
  });
});

describe('a partition that cuts the plant member off', () => {
  const from = 30_000;
  const ms = 20_000;
  const plan: FaultPlan = [{ at: from, partition: [[PLANT_MEMBER], [...DEFAULT_NODES]], ms }];
  let run: Run;
  let ticks: readonly number[];
  beforeAll(async () => {
    const watched = observed();
    run = await watched.scenario.run({ seed: 1, plan });
    ticks = watched.ticks();
  }, 60_000);

  it('downs the plant member, which starts again once the partition heals', () => {
    const plant = run.history.filter(
      (e) => (e.kind === 'start' || e.kind === 'stop') && e.node === PLANT_MEMBER,
    );
    expect(plant.map((e) => e.kind)).toEqual(['start', 'stop', 'start']);
    expect(plant[1]).toMatchObject({ why: 'exited' });
    expect(plant[1]?.time).toBeGreaterThan(from);
  });

  it('drops the lamps to danger and brakes the cab trains, while the plant steps on', () => {
    const notes = plantNotes(run.history).filter((r) => r.at >= from && r.at < from + ms);
    const dropped = notes.filter(
      (r) => r.type === 'lamp' && r.lamp === 'danger' && r.cause === 'holdExpired',
    );
    expect(dropped.length).toBeGreaterThan(0);
    const before = plantNotes(run.history).filter((r) => r.at < from);
    const on = new Set(before.flatMap((r) => (r.type === 'trainPlaced' ? [r.train] : [])));
    for (const r of before) if (r.type === 'trainGone') on.delete(r.train);
    const held = new Set(notes.flatMap((r) => (r.type === 'cabHeld' && r.held ? [r.train] : [])));
    expect([...held].sort()).toEqual([...on].sort());
    expectSteppedThroughout(ticks, run);
  });

  it('runs on once it heals: every train on the railway moves again, with no incident', () => {
    // An area that lost its indications while a train left it holds that train's route until its
    // authority lapses, which delays the branch train by minutes. The railway never stands still
    // for longer than timetableRecovers allows, so it passes (T5).
    const healed = from + ms;
    const notes = plantNotes(run.history);
    const on = new Set(
      notes.flatMap((r) => (r.type === 'trainPlaced' && r.at < healed ? [r.train] : [])),
    );
    for (const r of notes) if (r.type === 'trainGone' && r.at < healed) on.delete(r.train);
    expect(on.size).toBeGreaterThan(0);
    for (const train of on) {
      const moved = notes.some(
        (r) => r.at > healed && r.type === 'trainEntered' && r.train === train,
      );
      expect(moved, train).toBe(true);
    }
    const events = dispatcherEvents(run.history);
    for (const working of rush.timetable.workings) {
      const called = events.flatMap((e) =>
        e.type === 'called' && e.working === working.headcode ? [e.signal] : [],
      );
      const due = working.calls.map((c) => c.signal);
      expect(called, working.headcode).toEqual(due.slice(0, called.length));
    }
    const ended = events.filter((e) => e.type === 'workingEnded');
    expect(ended.length).toBeGreaterThan(rush.timetable.workings.length / 2);
    expect(incidents(run.history)).toEqual([]);
  });

  it('passes every invariant, liveness included', () => {
    expect(run.violations).toEqual([]);
  });
});

describe('railwayScenario', () => {
  it('refuses a timetable on another layout, or one that repeats', () => {
    expect(() => railwayScenario({ ...base, layout: builtIn('terminus') })).toThrow(RangeError);
    const hour = timetable('network-hour');
    expect(() => railwayScenario({ layout: hour.layout, timetable: hour })).toThrow(
      /runs once through/,
    );
    expect(() =>
      railwayScenario({ layout: hour.layout, timetable: onceThrough(hour) }),
    ).not.toThrow();
  });

  it('checks every invariant, gravest first, unless it is given others', () => {
    const names = (options: RailwayScenarioOptions) =>
      (railwayScenarioOptions(options).invariants ?? []).map((i) => i.name);
    expect(names(base)).toEqual([
      'noCollision',
      'noPointsUnderTrain',
      'noRunThrough',
      'noOverrun',
      'noUnsafeAuthority',
      'noConflictingRoutes',
      'liesNoticed',
      'timetableRecovers',
      'noRoutesLeftLocked',
      'oneLiveInstance',
      'acknowledgedWritesKept',
      'recovers',
    ]);
    expect(names({ ...base, invariants: [] })).toEqual([]);
  });

  it('names the version it is given', () => {
    expect(railwayScenario({ ...base, version: 'abc1234' }).version).toBe('abc1234');
  });
});
