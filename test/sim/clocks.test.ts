// Clocks that disagree (milestone 7, T2; decisions 0003 and 0025). Every member has shared one clock
// until now, and an area compares its own with the plant's and each train's computer's, to work out
// how old a report is. Here each member of the in-process network reads a clock of its own.
//
// First what goes wrong on the clocks processes have by default, each counting from its own start:
// the area misjudges its trains' reports, both ways. Then the most two processes may be apart, each
// checking its own clock against the database's. Then clocks a second or two apart, each way, on
// each node in turn, over the rush, with another node killed partway: nothing unsafe, and the
// timetable finishes. Nothing falls on the line in those runs. How far apart it takes for a train to
// strike something that does is measured by `npm run measure:clocks`, and recorded in 0025.
import type { Scheduler } from '@kylewillett/troupe';
import { ManualScheduler } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import { CLOCK_APART_MS } from '../../cluster/clock.js';
import { areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import type { Plant } from '../../src/plant/index.js';
import { DEFAULT_NODES, offsetScheduler } from '../../src/sim/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { judgeAll } from '../setup/every-plant.js';
import { timetableSetup, type NetworkSetupOptions } from './network-helpers.js';

const rush = timetable('network-rush');

/** A clock that counts from its process's start, as `performance.now()` does. */
const ownZero = (scheduler: Scheduler): Scheduler => offsetScheduler(scheduler, -scheduler.now());

/** The rush, with `restarted` killed at 8 s and started again at 45 s. */
async function rushWith(restarted: string, options: NetworkSetupOptions) {
  const t = await timetableSetup(rush, options);
  await t.to(8_000);
  t.net.killNode(restarted);
  await t.to(45_000);
  await t.loop.until(t.net.startNode(restarted));
  await t.to(70_000);
  const single = async () =>
    (await t.persistence.journal.read(areaStreamId(rush.layout, 'single'), 1, 1_000_000)).map(
      (e) => ({ at: e.timestamp, event: e.event as InterlockingEvent }),
    );
  return {
    ...t,
    /** The single line's emergency stops of u1, each with when it was journaled. */
    stops: async () =>
      (await single()).flatMap(({ at, event }) =>
        event.type === 'emergencyStopped' && event.train === 'u1' ? [{ at, event }] : [],
      ),
  };
}

/** Whether u1's head is `offset` m or more into `section`. */
const headAt = (t: { plant: Plant }, section: string, offset: number): boolean => {
  const train = t.plant.snapshot().trains['u1'];
  return train?.steps.at(-1)?.section === section && train.offset >= offset;
};

describe('clocks that each count from their process’s own start', () => {
  /**
   * u1 runs up the single line at 20 m/s, and something falls 270 m ahead of it, in L_T5, which
   * begins 150 m ahead. u1 needs 227 m to stop. Its computer runs on node-3, the node started
   * again, and the single line's area on node-2.
   */
  async function somethingFalls(options: NetworkSetupOptions) {
    const t = await rushWith('node-3', options);
    try {
      await t.loop.untilTrue(() => headAt(t, 'L_T4', 50));
      expect(await t.holders()).toMatchObject({ 'train u1': 'node-3', 'area single': 'node-2' });
      const fellAt = t.scheduler.now();
      t.plant.beginFault({ kind: 'obstruction', section: 'L_T5', offset: 120 });
      await t.to(fellAt + 60_000);
      return {
        struck: t.incidents().map((r) => r.kind),
        stops: await t.stops(),
        fellAt,
        violations: await judgeAll(t.plant, [t.persistence]),
      };
    } finally {
      await t.shutdown();
    }
  }

  it('let a train run on into something it should be stopped for, taking its reports for old', async () => {
    const run = await somethingFalls({ clockOf: ownZero });
    // The computer's clock is 45 s behind the area's, so each report looks 45 s old, and L_T5 going
    // occupied is within what u1 may have run since.
    expect(run.struck).toEqual(['obstructionStruck']);
    // Judged with the areas' journals and without, and no limit excuses it either way.
    expect(run.violations.map((v) => v.invariant)).toEqual(['noCollision', 'noCollision']);
    expect(run.violations.filter((v) => v.expected !== undefined)).toEqual([]);
  }, 60_000);

  it('where on one clock the area stops it short, at once', async () => {
    const run = await somethingFalls({});
    expect(run.struck).toEqual([]);
    expect(run.violations).toEqual([]);
    expect(run.stops).toMatchObject([{ event: { cause: { section: 'L_T5', why: 'occupied' } } }]);
    expect((run.stops[0]?.at ?? Infinity) - run.fellAt).toBeLessThanOrEqual(1_000);
  }, 60_000);

  /**
   * u1's radio delays each message by up to 10 s as it runs up the single line, with nothing in its
   * way. The single line's area runs on node-2, the node started again, and u1's computer on node-3.
   */
  async function radioDelayed(options: NetworkSetupOptions) {
    const t = await rushWith('node-2', options);
    try {
      expect(await t.holders()).toMatchObject({ 'train u1': 'node-3', 'area single': 'node-2' });
      await t.loop.untilTrue(() => headAt(t, 'L_T1', 0));
      // The fault picks its train by its place among the trains' ids, sorted.
      const train = Object.keys(t.plant.snapshot().trains).sort().indexOf('u1');
      t.plant.beginFault({ kind: 'radioDelay', train, maxMs: 10_000 });
      await t.to(t.scheduler.now() + 45_000);
      return { stops: await t.stops(), entered: t.entries('trainEntered') };
    } finally {
      await t.shutdown();
    }
  }

  it('have an old report trusted as new, and the train stopped for itself', async () => {
    const { stops, entered } = await radioDelayed({ clockOf: ownZero });
    // The area's clock is behind the plant's, so a report 10 s old says it was sent in the area's
    // future, and is taken as sent as it came. The section u1 has run into since is taken for
    // something ahead of it, with nothing else on the line.
    const [stop] = stops;
    const cause = stop?.event.cause;
    expect(cause).toMatchObject({ why: 'occupied' });
    // u1 was the train in it, by the plant's record.
    const section = cause !== undefined && 'section' in cause ? cause.section : '';
    const last = entered.filter((r) => r.train === 'u1' && r.at <= (stop?.at ?? 0)).at(-1);
    expect(last?.section).toBe(section);
  }, 60_000);

  it('where on one clock the area knows how old it is, and the train runs on', async () => {
    expect((await radioDelayed({})).stops).toEqual([]);
  }, 60_000);
});

describe('clocks as far apart as each process checking its own allows', () => {
  /**
   * Whether u1 strikes something that falls 240 m ahead of it, past the 227 m it needs, on L_T5,
   * which begins 70 m ahead, or a tick or two's running less: just past the 60 m that
   * `alreadyOccupied` excuses. The clock of the single line's area is `aheadMs` ahead of the rest.
   */
  async function struckWith(aheadMs: number): Promise<boolean> {
    const t = await timetableSetup(rush, {
      clockOf: (scheduler, member) =>
        member === 'node-2' ? offsetScheduler(scheduler, aheadMs) : scheduler,
    });
    try {
      await t.loop.untilTrue(() => headAt(t, 'L_T4', 130), { maxMs: 200_000 });
      expect(await t.holders()).toMatchObject({ 'area single': 'node-2' });
      t.plant.beginFault({ kind: 'obstruction', section: 'L_T5', offset: 170 });
      await t.to(t.scheduler.now() + 30_000);
      return t.incidents().length > 0;
    } finally {
      await t.shutdown();
    }
  }

  it('still have the train stopped, where 1 s apart lets it run on', async () => {
    expect(await struckWith(2 * CLOCK_APART_MS)).toBe(false);
    expect(await struckWith(1_000)).toBe(true);
  }, 60_000);
});

describe('clocks apart, over the rush, with a node killed partway', () => {
  const cases = [1_000, 2_000].flatMap((ms) =>
    DEFAULT_NODES.flatMap((node) => [[ms, node] as const, [-ms, node] as const]),
  );
  it.each(cases)(
    '%i ms on %s: nothing unsafe, and the timetable finishes',
    async (offsetMs, node) => {
      const t = await timetableSetup(rush, {
        // Far enough on that a clock behind it still reads a time, as a real one does.
        startTime: 10_000_000,
        clockOf: (scheduler, member) =>
          member === node ? offsetScheduler(scheduler, offsetMs) : scheduler,
      });
      try {
        // Another node dies, so some of what it held moves onto the node whose clock is out.
        const killed =
          DEFAULT_NODES[(DEFAULT_NODES.indexOf(node) + 1) % DEFAULT_NODES.length] ?? '';
        await t.to(t.startsAt + 90_000);
        t.net.killNode(killed);
        await t.to(t.startsAt + 150_000);
        await t.loop.until(t.net.startNode(killed));
        await t.runToEnd(t.startsAt + 1_200_000);
        expect(await judgeAll(t.plant, [t.persistence])).toEqual([]);
        expect(t.incidents()).toEqual([]);
      } finally {
        await t.shutdown();
      }
    },
    60_000,
  );
});

describe('offsetScheduler', () => {
  it("reads ahead of its base or behind it, and runs its tasks and timers as its base's", () => {
    const base = new ManualScheduler({ startTime: 5_000 });
    const [ahead, behind] = [offsetScheduler(base, 2_000), offsetScheduler(base, -2_000)];
    expect([ahead.now(), behind.now()]).toEqual([7_000, 3_000]);
    const ran: string[] = [];
    ahead.setTimer(() => ran.push(`ahead at ${String(ahead.now())}`), 100);
    behind.setTimer(() => ran.push('never'), 100)();
    behind.runSoon(() => ran.push('soon'));
    base.advanceTo(5_100);
    expect(ran).toEqual(['soon', 'ahead at 7100']);
  });

  it('throws for an offset that isn’t a whole number of ms', () => {
    expect(() => offsetScheduler(new ManualScheduler(), 0.5)).toThrow(RangeError);
  });
});
