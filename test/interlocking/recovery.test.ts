// Recovery and fail-safe defaults: what an area does when it starts again, when it dies, when the
// field stops reporting an object, and when it recovers from a snapshot (decisions 0009 and
// 0010). Every run ends with no incident in any plant's record.
import type { SystemEvent } from '@kylewillett/troupe';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { createTestKit, seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AREA_SNAPSHOT_VERSION,
  areaModel,
  areaStreamId,
  interlocking,
  type AreaState,
  type InterlockingEvent,
  type RouteReply,
} from '../../src/interlocking/index.js';
import { createPlant, fieldActor, type Plant } from '../../src/plant/index.js';
import { builtIn, train } from '../plant/helpers.js';
import { journalOf, plants, simSetup } from './helpers.js';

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

const APPROACH_MS = 120_000;
const STALE_AFTER_MS = 2_000;
const HOLD_MS = 2_000;

/** Train A on T1, 300 m behind S1, facing up. */
const trainA = () => train('A', { section: 'T1', offset: 100, direction: 'up' });

/** Advances until `done`, half a second at a time, up to a minute. */
async function until(t: ReturnType<typeof simSetup>, done: () => boolean | Promise<boolean>) {
  const limit = kit.scheduler.now() + 60_000;
  while (!(await done())) {
    if (kit.scheduler.now() > limit) throw new Error('Gave up waiting');
    await t.to(kit.scheduler.now() + 500);
  }
}

describe('a restart', () => {
  it('persists started on every start, and refuses to set a route until a full report', async () => {
    const t = simSetup(kit);
    await t.to(200);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.to(1_000);
    expect(t.lamp('S1')).toBe('proceed');

    // Stopped, and started again with a setRoute waiting in its mailbox: it's refused, since
    // nothing about the railway is known yet. A status says everything is unknown.
    t.sim.stopArea('dj');
    await kit.settle();
    const area = t.sim.startArea('dj');
    const refused = area.ask<RouteReply>((replyTo) => ({
      type: 'setRoute',
      route: 'S7-S8',
      replyTo,
    }));
    const status = t.status();
    await kit.settle();
    expect(await refused).toEqual({ ok: false, refusal: { reason: 'recovering' } });
    const before = await status;
    expect(Object.values(before.sections).every((s) => s.occupied === 'unknown')).toBe(true);
    expect(before.routes['S1-S2']).toEqual({ phase: 'cleared', setting: 1 });
    expect(Object.values(before.signals).every((s) => s.aspect === 'danger')).toBe(true);

    // Once the field's full report has come in, it may set routes, and S1 clears again.
    await t.to(1_200);
    expect(await t.set('S7-S8')).toEqual({ ok: true });
    expect(t.lamp('S1')).toBe('proceed');
    expect((await t.events()).filter((e) => e.type === 'started')).toHaveLength(2);
    // S1 dropped to danger by command as the area started, and cleared again on the report.
    expect(t.lamps('S1').map((l) => [l.lamp, l.cause])).toEqual([
      ['proceed', 'commanded'],
      ['danger', 'commanded'],
      ['proceed', 'commanded'],
    ]);
  });

  it('runs a cancel that waited during recovery once started is persisted, with approach locking', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S2');
    await t.to(5_000);
    expect(t.lamp('S1')).toBe('proceed');

    t.sim.stopArea('dj');
    await kit.settle();
    const area = t.sim.startArea('dj');
    const cancelled = area.ask<RouteReply>((replyTo) => ({
      type: 'cancelRoute',
      route: 'S1-S2',
      replyTo,
    }));
    await kit.settle();
    expect(await cancelled).toEqual({ ok: true });
    // Nothing is known when it runs, so the route may have a train approaching.
    // Persisted right after started, before the field's first report.
    const events = await t.events();
    const i = events.findLastIndex((e) => e.type === 'started');
    expect(events.slice(i, i + 2)).toEqual([
      { type: 'started', correspondence: true },
      { type: 'routeCancelled', route: 'S1-S2', setting: 1, approachLocked: true },
    ]);
  });

  it('holds a route that is approach locked for the full approachReleaseMs from the restart', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S2');
    await t.to(5_000);
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    const cancelledAt = kit.scheduler.now();

    await t.to(cancelledAt + 60_000);
    t.sim.restartArea('dj');
    await kit.settle();
    const restartedAt = kit.scheduler.now();

    // Past when the timer would have run out without the restart, it's still locked.
    await t.to(restartedAt + APPROACH_MS - 1_000);
    expect(restartedAt + APPROACH_MS - 1_000).toBeGreaterThan(cancelledAt + APPROACH_MS);
    expect((await t.status()).routes['S1-S2']).toEqual({ phase: 'approachLocked', setting: 1 });

    await t.to(restartedAt + APPROACH_MS + 1_000);
    expect((await t.stamped()).at(-1)).toEqual({
      event: { type: 'routeReleased', route: 'S1-S2', setting: 1 },
      at: restartedAt + APPROACH_MS,
    });
    // The train stood at S1 throughout.
    expect(t.entries('trainEntered').some((r) => r.section === 'T2')).toBe(false);
  });

  it('keeps a route a train ran through while the area was down locked until it is cancelled', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S4');
    await t.set('S4-J15');
    // The train is past S4, and S1-S4 has released behind it.
    await until(t, async () =>
      (await t.decisions()).some((e) => e.type === 'routeReleased' && e.route === 'S1-S4'),
    );
    t.sim.stopArea('dj');
    await kit.settle();

    // The train runs away off the layout at J15 while the area is down.
    await until(t, () => t.entries('trainGone').length > 0);
    t.sim.startArea('dj');
    await t.to(kit.scheduler.now() + 200_000);

    // Every section of S4-J15 is clear, but the area never saw them release, so it holds them.
    const status = await t.status();
    expect(status.routes['S4-J15']).toEqual({ phase: 'releasing', setting: 1 });
    const held = Object.entries(status.sections).filter(([, s]) => s.lockedBy.includes('S4-J15'));
    expect(held.length).toBeGreaterThan(0);
    expect(held.every(([, s]) => s.occupied === false)).toBe(true);
    expect(t.lamp('S4')).toBe('danger');

    // Cancelled, it's approach locked, and released by the timer.
    expect(await t.cancel('S4-J15')).toEqual({ ok: true });
    const cancelledAt = kit.scheduler.now();
    await t.to(cancelledAt + APPROACH_MS - 1_000);
    expect((await t.status()).routes['S4-J15']).toEqual({ phase: 'approachLocked', setting: 1 });
    await t.to(cancelledAt + APPROACH_MS + 1_000);
    expect((await t.stamped()).at(-1)).toEqual({
      event: { type: 'routeReleased', route: 'S4-J15', setting: 1 },
      at: cancelledAt + APPROACH_MS,
    });
  });
});

describe('an area that dies', () => {
  it('leaves its signals to drop to danger after holdMs, and a train approaching them stops', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S2');
    await t.to(1_000);
    expect(t.lamp('S1')).toBe('proceed');

    t.sim.stopArea('dj');
    await kit.settle();
    const diedAt = kit.scheduler.now();
    await t.to(diedAt + 60_000);

    // S1 was last commanded on the area's last cycle, and dropped holdMs later by itself.
    const [, dropped] = t.lamps('S1');
    expect(dropped).toMatchObject({ lamp: 'danger', cause: 'holdExpired' });
    expect(dropped?.at).toBeLessThanOrEqual(diedAt + HOLD_MS);
    expect(dropped?.at).toBeGreaterThan(diedAt + HOLD_MS - 600);
    // The train stopped at S1, at danger, and never passed it.
    expect(t.plant.snapshot().trains.A).toMatchObject({ speed: 0 });
    expect(t.entries('trainEntered').some((r) => r.section === 'T2')).toBe(false);
  });
});

describe('stale indications', () => {
  it('make a section the field stops reporting unknown after staleAfterMs, and its signal returns to danger', async () => {
    const layout = builtIn('double-junction');
    const persistence = inMemoryPersistence({ clock: () => kit.scheduler.now() });
    const plant = createPlant({ layout, scheduler: kit.scheduler, random: seededRandom(1) });
    plants.push(plant);
    // The field reads the plant through a fault that can hide T3, a section of S1-S2.
    let hidden = false;
    const faulty: Plant = Object.create(plant, {
      field: {
        value: {
          ...plant.field,
          read: (area: string) => plant.field.read(area).filter((v) => !(hidden && v.id === 'T3')),
        },
      },
    }) as Plant;
    const field = kit.system.spawn(fieldActor(faulty), 'field');
    const area = kit.system.spawn(
      interlocking({ layout, area: 'dj', field, persistence, staleAfterMs: STALE_AFTER_MS }),
      'area-dj',
    );
    const lamp = () => plant.snapshot().signals.S1?.lamp;
    await kit.advance(200);
    area.tell({ type: 'setRoute', route: 'S1-S2' });
    await kit.advance(1_000);
    expect(lamp()).toBe('proceed');

    hidden = true;
    const hiddenAt = kit.scheduler.now();
    await kit.advance(STALE_AFTER_MS + 1_000);
    const stored = await persistence.journal.read(areaStreamId(layout, 'dj'), 1, 1_000);
    const lost = stored.find((e) => (e.event as InterlockingEvent).type === 'indicationsLost');
    expect(lost?.event).toEqual({ type: 'indicationsLost', ids: ['T3'] });
    // Last heard on the full report before it was hidden, and lost on the first cycle after.
    expect(lost?.timestamp).toBeGreaterThanOrEqual(hiddenAt + STALE_AFTER_MS - 500);
    expect(lost?.timestamp).toBeLessThanOrEqual(hiddenAt + STALE_AFTER_MS + 500);
    expect(lamp()).toBe('danger');

    // Heard again and clear, S1 still doesn't clear: it stopped being clear for this setting.
    hidden = false;
    await kit.advance(5_000);
    expect(lamp()).toBe('danger');
    const reply = area.ask<{ routes: Record<string, unknown> }>((replyTo) => ({
      type: 'status',
      replyTo,
    }));
    await kit.settle();
    expect((await reply).routes['S1-S2']).toEqual({ phase: 'releasing', setting: 1 });
  });
});

describe('snapshots', () => {
  it('recover the same state as every event', async () => {
    const t = simSetup(kit, builtIn('double-junction'), { interlocking: { snapshotEvery: 3 } });
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S4');
    // Mid-run, with S1-S4 part released behind the train, and S4 waiting to be set.
    await until(t, async () => (await t.decisions()).some((e) => e.type === 'sectionReleased'));
    t.sim.stopArea('dj');
    await kit.settle();

    // The snapshot is the fold of the events up to it.
    const model = areaModel(t.sim.layout, 'dj');
    const events = await t.events();
    const snapshot = await t.persistence.snapshots?.load(areaStreamId(t.sim.layout, 'dj'));
    expect(snapshot?.seq).toBeGreaterThan(3);
    expect(snapshot?.version).toBe(AREA_SNAPSHOT_VERSION);
    const fold = (from: AreaState, list: readonly InterlockingEvent[]) =>
      list.reduce((state, event) => model.onEvent(state, event), from);
    const seq = snapshot?.seq ?? 0;
    expect(snapshot?.state).toEqual(fold(model.initial, events.slice(0, seq)));
    expect(fold(snapshot?.state as AreaState, events.slice(seq))).toEqual(
      fold(model.initial, events),
    );

    // An area started from it recovers from the snapshot...
    const recovered: Extract<SystemEvent, { type: 'recovered' }>[] = [];
    kit.system.events.subscribe((e) => {
      if (e.type === 'recovered') recovered.push(e);
    });
    t.sim.startArea('dj');
    await kit.settle();
    expect(recovered).toMatchObject([{ snapshotSeq: seq, lastSeq: events.length }]);
    const fromSnapshot = await t.status();

    // ...and says what one does that replays every event of a copy of the journal.
    const copy = inMemoryPersistence();
    const stored = await t.persistence.journal.read(areaStreamId(t.sim.layout, 'dj'), 1, 10_000);
    await copy.journal.append(
      areaStreamId(t.sim.layout, 'dj'),
      0,
      stored.slice(0, events.length).map((e) => ({ event: e.event, version: e.version, tags: [] })),
    );
    const silent = kit.probe('silent-field');
    const replayed = kit.system.spawn(
      interlocking({ layout: t.sim.layout, area: 'dj', field: silent.ref, persistence: copy }),
      'area-copy',
    );
    await kit.settle();
    expect(recovered.at(-1)).toMatchObject({ snapshotSeq: 0, lastSeq: events.length });
    const reply = replayed.ask<typeof fromSnapshot>((replyTo) => ({ type: 'status', replyTo }));
    await kit.settle();
    const fromEvents = await reply;
    expect(fromEvents.routes).toEqual(fromSnapshot.routes);
    // The area on the snapshot has had a full report since, so compare what it decided.
    const locks = (s: typeof fromSnapshot) => ({
      sections: Object.fromEntries(Object.entries(s.sections).map(([id, x]) => [id, x.lockedBy])),
      points: Object.fromEntries(
        Object.entries(s.points).map(([id, x]) => [id, [x.lockedBy, x.wanted]]),
      ),
    });
    expect(locks(fromEvents)).toEqual(locks(fromSnapshot));
    expect(Object.values(fromEvents.routes).some((r) => r.phase !== 'unset')).toBe(true);
    expect((await journalOf(copy, t.sim.layout, 'dj')).at(-1)).toEqual({
      type: 'started',
      correspondence: true,
    });
  });
});

describe('options', () => {
  it('throw at once for a staleAfterMs or snapshotEvery that is not a positive whole number', () => {
    const layout = builtIn('double-junction');
    const base = {
      layout,
      area: 'dj',
      field: kit.probe('f').ref,
      persistence: inMemoryPersistence(),
    };
    expect(() => interlocking({ ...base, staleAfterMs: 0 })).toThrow(/staleAfterMs/);
    expect(() => interlocking({ ...base, snapshotEvery: 1.5 })).toThrow(/snapshotEvery.*events/);
  });
});
