// Handoff between areas (the spec's "Handoff between areas", decision 0013), on the two-area test
// layout in one process, with cab trains and their computers. A train crosses the boundary without
// its speed dropping when the next area's route is set in time; stops at the boundary signal while
// the next area doesn't answer, and carries on once it does; still crosses, and leaves both areas'
// routes released, when either area restarts at any event; and the area it leaves keeps it until
// its tail has left, and not after. Every run ends with no incident, and with no two trains ever
// holding authority to one signal, checked after every event of both journals.
import type { SystemEvent } from '@kylewillett/troupe';
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { TrainHead } from '../../src/field/index.js';
import {
  areaModel,
  sharedEnds,
  type InterlockingEvent,
  type RouteReply,
} from '../../src/interlocking/index.js';
import { areaStreamId } from '../../src/interlocking/index.js';
import type { TrainStatus } from '../../src/train/index.js';
import { plants, twoAreaSetup, type SimSetupOptions } from '../interlocking/helpers.js';
import { train } from '../plant/helpers.js';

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

/** Train A on W1, 50 m short of W_S1, facing it: at W_S1's berth. */
const AT_W_S1: TrainHead = { section: 'W1', offset: 250, direction: 'up' };

const WEST_ROUTES = ['W_S1-W_S3', 'W_S3-E_S1'];
const EAST_ROUTES = ['E_S1-E_S3', 'E_S3-E_S5', 'E_S5-J7'];

/** The two areas with cab trains and their computers. */
function handoffSetup(options: SimSetupOptions = {}) {
  const t = twoAreaSetup(kit, options);
  const { layout } = t.sim;

  /** Puts a cab train in the plant, standing, starts its computer, and runs to the next tick. */
  const start = async (id: string, head: TrainHead) => {
    t.plant.placeTrain(train(id, head, { driver: 'cab' }));
    t.sim.startTrain(id);
    await t.to(kit.scheduler.now() + 100);
  };
  const gone = (id: string) => t.plant.cab.read(id).type === 'gone';
  const odometry = (id: string) => {
    const read = t.plant.cab.read(id);
    if (read.type !== 'odometry') throw new Error(`Train ${id} has gone`);
    return read;
  };
  /** The sections under a train in truth, tail to head, or none once it's gone. */
  const under = (id: string) => t.plant.snapshot().trains[id]?.steps.map((s) => s.section) ?? [];
  const shortOfEnd = (id: string) => {
    const { head } = odometry(id);
    const section = layout.sections.find((s) => s.id === head.section);
    return (section?.length ?? 0) - head.offset;
  };

  /** Advances 100 ms at a time until `check` holds, calling `each` at every step. */
  const until = async (check: () => boolean, maxMs = 300_000, each = () => {}) => {
    const limit = kit.scheduler.now() + maxMs;
    while (!check()) {
      if (kit.scheduler.now() >= limit) throw new Error(`Gave up waiting at ${String(limit)} ms`);
      await t.to(kit.scheduler.now() + 100);
      each();
    }
    return kit.scheduler.now();
  };

  const trainStatus = async (id: string): Promise<TrainStatus> => {
    const ref = t.sim.trains[id];
    if (ref === undefined) throw new Error(`Train ${id} has no computer`);
    const reply = ref.ask<TrainStatus>((replyTo) => ({ type: 'status', replyTo }));
    await kit.settle();
    return reply;
  };

  /** An area's journal, each event with when it was persisted. */
  const stamped = async (area: string) =>
    (await t.persistence.journal.read(areaStreamId(layout, area), 1, 100_000)).map((e) => ({
      event: e.event as InterlockingEvent,
      at: e.timestamp,
    }));

  /** Checks no two trains ever held authority to one signal, after every event of both areas. */
  const noSharedEnds = async () => {
    for (const area of ['west', 'east']) {
      const model = areaModel(layout, area);
      let state = model.initial;
      for (const [i, event] of (await t.journal(area)).entries()) {
        state = model.onEvent(state, event);
        expect(sharedEnds(state), `${area} after event ${String(i)}`).toEqual([]);
      }
    }
  };

  return {
    ...t,
    start,
    gone,
    odometry,
    under,
    shortOfEnd,
    until,
    trainStatus,
    stamped,
    noSharedEnds,
  };
}

it('crosses the boundary without its speed dropping when the next area sets its route in time', async () => {
  const t = handoffSetup();
  await t.to(1_000);
  for (const route of WEST_ROUTES) expect(await t.set('west', route)).toEqual({ ok: true });
  await t.start('A', AT_W_S1);

  // East's routes are set only once the train is running, well before it would brake for E_S1.
  await t.until(() => t.odometry('A').head.section === 'W2');
  for (const route of EAST_ROUTES) expect(await t.set('east', route)).toEqual({ ok: true });

  let last = 0;
  let dropped = false;
  await t.until(
    () => t.gone('A'),
    300_000,
    () => {
      if (t.gone('A')) return;
      const { speed } = t.odometry('A');
      if (speed < last - 1e-9) dropped = true;
      last = speed;
    },
  );
  expect(dropped).toBe(false);
  expect(last).toBeCloseTo(20, 5);
  expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J7' }]);
  // East accepted the train before it granted it anything, and west let it go once it had left.
  const east = (await t.journal('east')).filter(
    (e) => e.type.startsWith('train') || e.type.startsWith('authority'),
  );
  expect(east.slice(0, 2)).toMatchObject([
    { type: 'trainAccepted', train: 'A', at: 'E_S1', from: 'west' },
    { type: 'authorityGranted', train: 'A', routes: [{ route: 'E_S1-E_S3' }] },
  ]);
  expect(await t.journal('west')).toContainEqual({ type: 'trainLeft', train: 'A' });
  await t.noSharedEnds();
});

it('stops at the boundary signal while the next area does not answer, then carries on when it does', async () => {
  const t = handoffSetup();
  await t.to(1_000);
  for (const route of WEST_ROUTES) expect(await t.set('west', route)).toEqual({ ok: true });
  // East has locked the overlap, and now goes quiet before the train is handed on.
  t.sim.stopArea('east');
  await t.to(2_000);
  await t.start('A', AT_W_S1);

  await t.until(() => t.odometry('A').speed > 0);
  await t.until(() => t.odometry('A').speed === 0);
  expect(t.odometry('A').head.section).toBe('W3');
  expect(t.shortOfEnd('A')).toBeGreaterThanOrEqual(20);
  expect(t.shortOfEnd('A')).toBeLessThan(21);
  expect(await t.trainStatus('A')).toMatchObject({
    end: { boundary: 'E_S1', next: 'east' },
    held: [{ area: 'west', accepted: false }],
  });
  // It stays there, held on west's authority, renewed, for as long as east is down.
  await t.to(kit.scheduler.now() + 90_000);
  expect(t.odometry('A')).toMatchObject({ speed: 0, head: { section: 'W3' } });

  t.sim.startArea('east');
  await t.to(kit.scheduler.now() + 3_000);
  // West asked again, and east accepted it, before the train reported there.
  expect((await t.journal('east')).find((e) => e.type.startsWith('train'))).toEqual({
    type: 'trainAccepted',
    train: 'A',
    at: 'E_S1',
    from: 'west',
  });
  const held = [...(await t.trainStatus('A')).held].sort((a, b) => (a.area < b.area ? -1 : 1));
  expect(held).toMatchObject([
    { area: 'east', end: { signal: 'E_S1' } },
    { area: 'west', accepted: true },
  ]);
  for (const route of EAST_ROUTES) expect(await t.set('east', route)).toEqual({ ok: true });
  await t.until(() => t.gone('A'));
  expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J7' }]);
  await t.noSharedEnds();
});

it('keeps the train in the area it leaves until its tail has left, and not after', async () => {
  const t = handoffSetup();
  await t.to(1_000);
  for (const route of WEST_ROUTES) expect(await t.set('west', route)).toEqual({ ok: true });
  for (const route of EAST_ROUTES) expect(await t.set('east', route)).toEqual({ ok: true });
  await t.start('A', AT_W_S1);

  // While any of the train is in west, west knows it.
  const inWest = () => t.under('A').some((s) => s.startsWith('W'));
  await t.until(() => t.under('A').some((s) => s.startsWith('E')));
  while (inWest()) {
    expect(Object.keys((await t.status('west')).trains)).toEqual(['A']);
    await t.to(kit.scheduler.now() + 100);
  }
  const tailLeft = kit.scheduler.now();

  await t.to(tailLeft + 2_000);
  const west = await t.stamped('west');
  const left = west.find((e) => e.event.type === 'trainLeft');
  const released = west.find(
    (e) =>
      e.event.type === 'sectionReleased' &&
      e.event.route === 'W_S3-E_S1' &&
      e.event.section === 'W3',
  );
  // West let it go with the release of its last section behind it, in the same append, without
  // waiting for the boundary route's overlap in east, which is still on its timer.
  expect(left?.at).toBeDefined();
  expect(left?.at).toBe(released?.at);
  expect(left?.at).toBeLessThanOrEqual(tailLeft + 1_000);
  expect((await t.status('west')).trains).toEqual({});
  expect((await t.status('west')).routes['W_S3-E_S1']?.phase).toBe('releasing');
  // West answers its next report with `left`, and it stops reporting there: it holds only east's.
  await t.to(tailLeft + 6_000);
  expect((await t.trainStatus('A')).held.map((h) => h.area)).toEqual(['east']);
  // West keeps no report of a train it has let go, so if the train comes back much later, west
  // never answers that old report: the train would date its authority from it, already over.
  expect((await t.status('west')).reports).toEqual({});
  expect(Object.keys((await t.status('east')).reports)).toEqual(['A']);
  await t.until(() => t.gone('A'));
  await t.noSharedEnds();
});

interface Crossing {
  readonly restarts: number;
  readonly trainGone: unknown;
  readonly routes: Record<string, string>;
  readonly trains: unknown;
  readonly events: number;
}

/**
 * A train runs from west into east with every route set ahead of it, with `restart` restarted
 * right after its journal's event `at` is persisted (none for 0).
 */
async function crossing(restart: 'west' | 'east', at: number): Promise<Crossing> {
  const t = handoffSetup({ interlocking: { overlapReleaseMs: 5_000 } });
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
      await t.to(kit.scheduler.now() + 100);
    }
    throw new Error(`Couldn't set ${route}`);
  };

  await t.to(1_000);
  for (const route of WEST_ROUTES) await set('west', route);
  await t.start('A', AT_W_S1);
  for (const route of EAST_ROUTES) await set('east', route);
  await t.until(() => t.gone('A'));
  await t.to(kit.scheduler.now() + 30_000);

  const [west, east] = [await t.status('west'), await t.status('east')];
  await t.noSharedEnds();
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
    trains: { west: west.trains, east: east.trains },
  };
}

it('still ends with the train across and both areas released when either area restarts at any event', async () => {
  for (const restart of ['west', 'east'] as const) {
    kit = createTestKit({ seed: 1 });
    plants.length = 0;
    const once = await crossing(restart, 0);
    await kit.shutdown();
    expect(once).toMatchObject({
      restarts: 1,
      trainGone: [{ train: 'A', joint: 'J7' }],
      trains: { west: {}, east: {} },
    });
    expect(Object.values(once.routes).every((phase) => phase === 'unset')).toBe(true);

    for (let k = 1; k <= once.events; k += 1) {
      kit = createTestKit({ seed: 1 });
      plants.length = 0;
      try {
        const run = await crossing(restart, k);
        const why = `${restart} restarted after event ${String(k)}`;
        expect(run.restarts, why).toBe(2);
        expect(run.trainGone, why).toEqual(once.trainGone);
        expect(run.trains, why).toEqual(once.trains);
        expect(run.routes, why).toEqual(once.routes);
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

it('ignores a handoff from an area it does not meet, refuses one it cannot take, and lapses one that never reports', async () => {
  const t = handoffSetup();
  await t.to(1_000);
  const handed = { type: 'expectTrain', train: 'X', at: 'E_S1', from: 'west' } as const;
  t.area('east').tell({ ...handed, from: 'nowhere' });
  // E_S3's berth is east's own track, not a boundary into it: refused, and not answered.
  t.area('east').tell({ ...handed, at: 'E_S3' });
  // West ignores an answer for a train it never handed on.
  t.area('west').tell({ type: 'trainExpected', train: 'X', at: 'E_S1', from: 'east' });
  await t.to(2_000);
  expect(kit.logs.filter((l) => l.level === 'warn').map((l) => l.msg)).toContain(
    "Ignored a train handed on by an area this one doesn't meet",
  );
  expect((await t.decisions()).filter((e) => e.type.startsWith('train'))).toEqual([]);
  expect(await t.journal('east')).not.toContainEqual(
    expect.objectContaining({ type: 'trainAccepted' }),
  );

  // Accepted once, however often it's asked, then forgotten when it never reports.
  t.area('east').tell(handed);
  t.area('east').tell(handed);
  await t.to(3_000);
  const accepted = (await t.journal('east')).filter((e) => e.type === 'trainAccepted');
  expect(accepted).toEqual([{ type: 'trainAccepted', train: 'X', at: 'E_S1', from: 'west' }]);
  await t.to(3_000 + 60_000);
  expect(await t.journal('east')).toContainEqual({
    type: 'authorityLapsed',
    train: 'X',
    version: 1,
  });
  expect((await t.status('east')).trains).toEqual({});
});
