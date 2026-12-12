// A timetable that repeats, on the demo network in one process (the milestone 3 spec's "A
// timetable that repeats"): network-hour runs three cycles, each with its own trains, and every
// train of each calls where it should; a first cycle held late doesn't hold up the second, and
// both end. Every run ends with no incident in the plant's record, and no error logged.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DispatcherEvent } from '../../src/dispatcher/index.js';
import {
  cycleOfKey,
  workingAt,
  workingInCycle,
  type TimetablePlan,
  type WorkingPlan,
} from '../../src/timetable/index.js';
import { plants } from '../interlocking/helpers.js';
import { callsKept, dispatchSetup, doubleClaims, timetable, watchPlant } from './helpers.js';

let kit: TestKit;

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
  plants.length = 0;
});

afterEach(async () => {
  expect(kit.logs.filter((l) => l.level === 'error')).toEqual([]);
  for (const plant of plants) {
    expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
  }
  await kit.shutdown();
});

const HOUR = 3_600_000;
const plan = timetable('network-hour');

/** Every working of cycles 1 to `cycles`, laid out. */
const workingsTo = (p: TimetablePlan, cycles: number): WorkingPlan[] =>
  Array.from({ length: cycles }, (_, i) =>
    [...p.workings.keys()].map((h) => workingAt(p, workingInCycle(h, i + 1)) as WorkingPlan),
  ).flat();

/** The workings each event of the journal ended, with when it was stored. */
const endings = (events: readonly { event: DispatcherEvent; at: number }[]) =>
  new Map(
    events.flatMap(({ event, at }) =>
      event.type === 'workingEnded' ? [[event.working, at] as const] : [],
    ),
  );

/** The setup, with the dispatcher's journal read with when each event was stored. */
function setup() {
  const t = dispatchSetup(kit, plan);
  const stored = async () =>
    (await t.persistence.journal.read('dispatcher-network-hour', 1, 1_000_000)).map((e) => ({
      event: e.event as DispatcherEvent,
      at: e.timestamp,
    }));
  /** Advances a minute at a time until every working of the given ones has ended. */
  const runUntilEnded = async (workings: readonly WorkingPlan[], maxMs: number) => {
    for (;;) {
      const ended = endings(await stored());
      if (workings.every((w) => ended.has(w.headcode))) return ended;
      if (kit.scheduler.now() >= maxMs) {
        const left = workings.filter((w) => !ended.has(w.headcode)).map((w) => w.headcode);
        throw new Error(`At ${String(kit.scheduler.now())} ms, still running: ${left.join(', ')}`);
      }
      await kit.advance(60_000);
    }
  };
  return { ...t, stored, runUntilEnded };
}

describe('a timetable that repeats', () => {
  it('runs network-hour three times, each cycle with its own trains, keeping every call', async () => {
    const t = setup();
    const watch = watchPlant(plan, t.plant);
    const three = workingsTo(plan, 3);
    const ended = await t.runUntilEnded(three, 4.5 * HOUR);
    watch.done();

    expect(callsKept(plan, watch.stands, 0, three)).toEqual([]);
    expect(watch.bothWays).toEqual([]);
    const journal = (await t.stored()).map((s) => s.event);
    expect(doubleClaims(journal)).toEqual([]);
    // Each cycle's last working ends within an hour and a quarter of the cycle starting.
    for (const cycle of [1, 2, 3]) {
      const last = Math.max(
        ...three.filter((w) => w.cycle === cycle).map((w) => ended.get(w.headcode) ?? 0),
      );
      expect(last - (cycle - 1) * HOUR, `cycle ${String(cycle)}`).toBeGreaterThan(50 * 60_000);
      expect(last - (cycle - 1) * HOUR, `cycle ${String(cycle)}`).toBeLessThan(75 * 60_000);
    }
    // Every cycle placed its own eight trains, with the file's headcodes, and each left at an
    // edge.
    const firstThree = /^[a-z]\d(_[23])?$/;
    const placed = t.entries('trainPlaced').filter((p) => firstThree.test(p.train));
    expect(placed.map((p) => p.train).sort()).toEqual(
      [...plan.trains.keys()].flatMap((id) => [id, `${id}_2`, `${id}_3`]).sort(),
    );
    expect(placed.find((p) => p.train === 'u1_3')?.headcode).toBe('1T01');
    const gone = t.entries('trainGone').filter((g) => firstThree.test(g.train));
    expect(gone).toHaveLength(24);
    expect(gone.every((g) => g.joint === 'J_J7' || g.joint === 'J_J15')).toBe(true);
    // The dispatcher let cycles 1 and 2 go once each had ended, and keeps only those still open.
    expect(journal.filter((e) => e.type === 'cycleEnded')).toEqual(
      expect.arrayContaining([
        { type: 'cycleEnded', cycle: 1 },
        { type: 'cycleEnded', cycle: 2 },
      ]),
    );
    const status = await t.status();
    expect(status.fromCycle).toBeGreaterThanOrEqual(3);
    expect(Object.keys(status.workings).every((h) => cycleOfKey(h) >= status.fromCycle)).toBe(true);
  }, 180_000);

  it('places the second cycle on time while the first is held late, and both end', async () => {
    const t = setup();
    const ref = t.sim.dispatcher;
    if (ref === null) throw new Error('No dispatcher');
    // Ten minutes stopped, from 50 minutes in, holds the first cycle's last trains past the hour.
    await t.to(50 * 60_000);
    ref.tell({ type: 'pause' });
    await t.to(60 * 60_000);
    ref.tell({ type: 'resume' });
    const two = workingsTo(plan, 2);
    const ended = await t.runUntilEnded(two, 3.5 * HOUR);

    const lastOfFirst = Math.max(
      ...two.filter((w) => w.cycle === 1).map((w) => ended.get(w.headcode) ?? 0),
    );
    expect(lastOfFirst).toBeGreaterThan(HOUR + 5 * 60_000);
    // The second cycle's first train entered at its time, while the first cycle still ran.
    const entered = t.entries('trainPlaced').find((p) => p.train === 'u1_2');
    expect(entered?.at).toBeGreaterThanOrEqual(HOUR);
    expect(entered?.at).toBeLessThan(HOUR + 60_000);
    expect(entered?.at).toBeLessThan(lastOfFirst);
    const journal = (await t.stored()).map((s) => s.event);
    expect(doubleClaims(journal)).toEqual([]);
    const started = journal.flatMap((e) => (e.type === 'workingStarted' ? [e.working] : []));
    expect(started.indexOf('1T01@2')).toBeGreaterThanOrEqual(0);
  }, 180_000);
});
