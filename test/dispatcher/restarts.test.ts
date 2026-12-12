// A dispatcher restarted at any minute of network-hour ends the timetable the same way, a little
// later at most: every working ends, with the same calls kept, no claim doubled across the
// restarts, and no incident (the spec's T8, decision 0014). One run restarts it every minute, and
// others once each, at minutes spread through the hour. Each restart falls at a different moment
// within the dispatcher's poll, so some lose asks in flight.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DispatcherEvent } from '../../src/dispatcher/index.js';
import { plants } from '../interlocking/helpers.js';
import { onceThrough } from '../../src/timetable/index.js';
import { dispatchSetup, doubleClaims, timetable } from './helpers.js';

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

const plan = onceThrough(timetable('network-hour'));

/** How much later than with no restart each working may end: a little, a few polls. */
const SLACK_MS = 15_000;

/** How a run ended: when each working did, and the calls the dispatcher saw, by working. */
interface Outcome {
  readonly ends: ReadonlyMap<string, number>;
  readonly calls: readonly string[];
  readonly lastEnd: number;
  readonly journal: readonly DispatcherEvent[];
}

/**
 * Runs network-hour to its end, restarting the dispatcher at each of `minutes`, each at a different
 * moment within the poll, so some restarts lose asks in flight.
 */
async function run(minutes: readonly number[]): Promise<Outcome> {
  const t = dispatchSetup(kit, plan);
  let restarts = 0;
  kit.system.events.subscribe((e) => {
    if (e.type === 'stopped' && e.path === '/user/dispatcher') restarts += 1;
  });
  for (const minute of minutes) {
    await t.to(minute * 60_000 + ((minute * 137) % 1_000));
    if (await t.finished()) break;
    t.sim.restartDispatcher();
  }
  const lastEnd = await t.runToEnd();
  expect(restarts).toBe(minutes.filter((m) => m * 60_000 < lastEnd).length);
  const stored = await t.persistence.journal.read(`dispatcher-${plan.timetable.id}`, 1, 1e6);
  const ends = new Map(
    stored.flatMap(({ event, timestamp }) => {
      const e = event as DispatcherEvent;
      return e.type === 'workingEnded' ? [[e.working, timestamp] as const] : [];
    }),
  );
  const journal = stored.map((e) => e.event as DispatcherEvent);
  const calls = journal.flatMap((e) => (e.type === 'called' ? [`${e.working}@${e.signal}`] : []));
  return { ends, calls: [...calls].sort(), lastEnd, journal };
}

/** Each working ends no more than `slackMs` later than it did with no restart. */
function expectSameEnding(outcome: Outcome, baseline: Outcome, slackMs: number): void {
  expect([...outcome.ends.keys()].sort()).toEqual([...baseline.ends.keys()].sort());
  expect(outcome.calls).toEqual(baseline.calls);
  for (const [working, at] of outcome.ends) {
    expect(at, working).toBeLessThanOrEqual((baseline.ends.get(working) ?? 0) + slackMs);
  }
  expect(doubleClaims(outcome.journal)).toEqual([]);
}

describe('a restarted dispatcher', () => {
  let baseline: Outcome;

  beforeAll(async () => {
    const own = createTestKit({ seed: 1 });
    const saved = kit;
    kit = own;
    baseline = await run([]);
    kit = saved;
    await own.shutdown();
  }, 120_000);

  it('ends the timetable the same way when restarted every minute', async () => {
    const minutes = Array.from({ length: 75 }, (_, i) => i + 1);
    const outcome = await run(minutes);
    // Each restart forgets the asks in flight, which cost a poll or two at most.
    expectSameEnding(outcome, baseline, SLACK_MS);
    const started = outcome.journal.filter((e) => e.type === 'workingStarted');
    expect(started).toHaveLength(plan.workings.size);
  }, 120_000);

  // Minutes 9, 17 and 34 shifted a train's handoff onto an area that still kept its report from
  // an earlier pass, which T8 found and fixed: see the handoff test.
  it.each([9, 17, 34, 52])(
    'ends the timetable the same way when restarted at minute %i',
    async (minute) => {
      expectSameEnding(await run([minute]), baseline, SLACK_MS);
    },
    120_000,
  );
});
