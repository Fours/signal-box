// Fringe locks when messages are lost and areas restart (decision 0013). Each area states what it
// wants every cycle, so a lost `fringeWanted` or answer, or a restart of either area at any event,
// ends with both areas agreeing on every lock within two cycles. Every run ends with no incident.
import { actor, type ActorRef, type SystemEvent } from '@kylewillett/troupe';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { createTestKit, seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  interlocking,
  type AreaStatus,
  type InterlockingMsg,
  type RouteReply,
} from '../../src/interlocking/index.js';
import { createPlant, fieldActor } from '../../src/plant/index.js';
import { train } from '../plant/helpers.js';
import { agreeing, plants, twoAreaSetup, twoAreas } from './helpers.js';

let kit: TestKit;

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
  plants.length = 0;
});

afterEach(async () => {
  for (const plant of plants) {
    expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
  }
  await kit.shutdown();
});

const CYCLE_MS = 500;
const TWO_CYCLES = 2 * CYCLE_MS;

/**
 * Two areas wired by hand, each reaching the other through a relay that can drop the next
 * messages of a type on their way to it.
 */
function lossySetup() {
  const layout = twoAreas();
  const persistence = inMemoryPersistence({ clock: () => kit.scheduler.now() });
  const plant = createPlant({ layout, scheduler: kit.scheduler, random: seededRandom(1) });
  plants.push(plant);
  const field = kit.system.spawn(fieldActor(plant), 'field');
  const areas = new Map<string, ActorRef<InterlockingMsg>>();
  const drops = new Map<string, number>();
  const dropped: string[] = [];
  const relay = (to: string) =>
    kit.system.spawn(
      actor<InterlockingMsg, null>({
        initial: null,
        receive(state, msg) {
          const key = `${msg.type} to ${to}`;
          const left = drops.get(key) ?? 0;
          if (left > 0) {
            drops.set(key, left - 1);
            dropped.push(key);
          } else areas.get(to)?.tell(msg);
          return state;
        },
      }),
      `relay-${to}`,
    );
  const neighbours = { west: relay('west'), east: relay('east') };
  for (const area of ['west', 'east']) {
    areas.set(
      area,
      kit.system.spawn(
        interlocking({ layout, area, field, persistence, neighbours }),
        `area-${area}`,
      ),
    );
  }
  const status = async (area: string): Promise<AreaStatus> => {
    const reply = (areas.get(area) as ActorRef<InterlockingMsg>).ask<AreaStatus>((replyTo) => ({
      type: 'status',
      replyTo,
    }));
    await kit.settle();
    return reply;
  };
  return {
    plant,
    dropped,
    /** Drops the next `count` messages of a type on their way to an area. */
    drop(type: 'fringeWanted' | 'fringeAnswer', to: string, count = 1) {
      drops.set(`${type} to ${to}`, count);
    },
    to: (ms: number) => kit.advance(ms - kit.scheduler.now()),
    /** Asks without waiting: a boundary route's reply may be lost with its messages. */
    tell(area: string, msg: InterlockingMsg) {
      areas.get(area)?.tell(msg);
    },
    status,
    async agree(): Promise<boolean> {
      const [west, east] = [await status('west'), await status('east')];
      return agreeing(west, east) && agreeing(east, west);
    },
  };
}

it('agrees on every lock within two cycles when a fringeWanted or an answer is lost', async () => {
  const t = lossySetup();
  await t.to(200);

  for (const [type, to] of [
    ['fringeWanted', 'east'],
    ['fringeAnswer', 'west'],
  ] as const) {
    // A lock asked for, with the first message that would settle it lost.
    t.drop(type, to);
    const at = kit.scheduler.now();
    t.tell('west', { type: 'setRoute', route: 'W_S3-E_S1' });
    await t.to(at + 100);
    expect((await t.status('west')).fringeHeld).toEqual({});
    await t.to(at + TWO_CYCLES);
    const setting = (await t.status('west')).routes['W_S3-E_S1']?.setting ?? 0;
    expect((await t.status('west')).fringeHeld).toEqual({ 'W_S3-E_S1': setting });
    expect(await t.agree()).toBe(true);

    // And its release, with the first message that would settle that lost too.
    t.drop(type, to);
    const cancelledAt = kit.scheduler.now();
    t.tell('west', { type: 'cancelRoute', route: 'W_S3-E_S1' });
    await t.to(cancelledAt + TWO_CYCLES);
    expect((await t.status('east')).fringeLocks).toEqual({});
    expect(await t.agree()).toBe(true);
  }
  expect(t.dropped).toEqual([
    'fringeWanted to east',
    'fringeWanted to east',
    'fringeAnswer to west',
    'fringeAnswer to west',
  ]);
});

interface Run {
  readonly restarts: number;
  readonly trainGone: unknown;
  readonly routes: Record<string, string>;
  readonly fringe: unknown;
  readonly lamps: Record<string, string>;
  /** The longest the areas disagreed on a lock, sampled every 100 ms, in ms. */
  readonly longestDisagreement: number;
}

/**
 * A train runs from west into east over the boundary, then east sets and cancels its own boundary
 * route, with `restart` restarted right after its journal's event `at` is persisted (none for 0).
 */
async function crossing(restart: 'west' | 'east', at: number): Promise<Run & { events: number }> {
  const t = twoAreaSetup(kit, { interlocking: { overlapReleaseMs: 5_000 } });
  const path = t.area(restart).path;
  let restarted = false;
  let restarts = 0;
  kit.system.events.subscribe((event: SystemEvent) => {
    if (event.type === 'recovered' && event.path === path) restarts += 1;
    if (event.type !== 'persisted' || event.path !== path) return;
    if (!restarted && at > 0 && event.toSeq >= at) {
      restarted = true;
      t.sim.restartArea(restart);
    }
  });

  let longest = 0;
  let since: number | null = null;
  /** Moves to `ms` 100 ms at a time, checking at each step that the areas agree. */
  const to = async (ms: number) => {
    while (kit.scheduler.now() < ms) {
      await t.to(Math.min(ms, kit.scheduler.now() + 100));
      const now = kit.scheduler.now();
      if (await t.agree()) since = null;
      else since ??= now;
      if (since !== null) longest = Math.max(longest, now - since);
    }
  };

  /** Sets a route, through a restart: again while recovering, and done once it's set. */
  const set = async (area: string, route: string): Promise<void> => {
    for (let tries = 0; tries < 20; tries += 1) {
      const asked = t
        .area(area)
        .ask<RouteReply>((replyTo) => ({ type: 'setRoute', route, replyTo }), { timeoutMs: 3_000 });
      const reply = await t.waitFor(
        asked.catch(() => null),
        4_000,
      );
      if (reply?.ok === true) return;
      if (reply?.ok === false && reply.refusal.reason === 'neighbourUnavailable') return;
      if ((await t.status(area)).routes[route]?.phase !== 'unset') return;
      await to(kit.scheduler.now() + 100);
    }
    throw new Error(`Couldn't set ${route}`);
  };

  t.plant.placeTrain(train('A', { section: 'W1', offset: 100, direction: 'up' }));
  await to(200);
  for (const route of ['W_S1-W_S3', 'W_S3-E_S1']) await set('west', route);
  for (const route of ['E_S1-E_S3', 'E_S3-E_S5', 'E_S5-J7']) await set('east', route);
  // Once the train has gone, so nothing is on its approach, E_S4-W_S2 is released at once.
  await to(110_000);
  await set('east', 'E_S4-W_S2');
  await to(115_000);
  expect(await t.cancel('east', 'E_S4-W_S2')).toEqual({ ok: true });
  await to(120_000);

  const [west, east] = [await t.status('west'), await t.status('east')];
  return {
    events: (await t.journal(restart)).length,
    restarts,
    trainGone: t.entries('trainGone').map((r) => ({ train: r.train, joint: r.joint })),
    routes: Object.fromEntries(
      [...Object.entries(west.routes), ...Object.entries(east.routes)].map(([id, r]) => [
        id,
        r.phase,
      ]),
    ),
    fringe: {
      west: [west.fringeLocks, west.fringeHeld],
      east: [east.fringeLocks, east.fringeHeld],
    },
    lamps: Object.fromEntries(
      Object.entries(t.plant.snapshot().signals).map(([id, s]) => [id, s.lamp]),
    ),
    longestDisagreement: longest,
  };
}

/** How a run ended, whatever restarted on the way. */
const ending = (run: Run) => ({
  trainGone: run.trainGone,
  routes: run.routes,
  fringe: run.fringe,
  lamps: run.lamps,
});

it('agrees on every lock within two cycles, and ends the same, when either area restarts at any event', async () => {
  for (const restart of ['west', 'east'] as const) {
    kit = createTestKit({ seed: 1 });
    plants.length = 0;
    const once = await crossing(restart, 0);
    await kit.shutdown();
    expect(once).toMatchObject({
      restarts: 1,
      trainGone: [{ train: 'A', joint: 'J7' }],
      fringe: { west: [{}, {}], east: [{}, {}] },
      longestDisagreement: 0,
    });
    expect(Object.values(once.routes).every((phase) => phase === 'unset')).toBe(true);
    const expected = ending(once);

    for (let k = 1; k <= once.events; k += 1) {
      kit = createTestKit({ seed: 1 });
      plants.length = 0;
      try {
        const run = await crossing(restart, k);
        const why = `${restart} restarted after event ${String(k)}`;
        expect(run.restarts, why).toBe(2);
        expect(run.longestDisagreement, why).toBeLessThanOrEqual(TWO_CYCLES);
        expect(ending(run), why).toEqual(expected);
        for (const plant of plants) {
          expect(
            plant.record.filter((r) => r.type === 'incident'),
            why,
          ).toEqual([]);
        }
      } finally {
        await kit.shutdown();
      }
    }
  }
  kit = createTestKit({ seed: 1 });
}, 300_000);
