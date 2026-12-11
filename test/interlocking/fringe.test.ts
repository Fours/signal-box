// Fringe locks on the two-area test layout (decision 0013): a boundary route's signal clears only
// once the neighbour has locked its overlap, the neighbour refuses what conflicts with its locks
// and its routes, and the overlap is released by milestone 1's rules. Every run ends with no
// incident in any plant's record.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  answerEvents,
  answerWanted,
  areaModel,
  fringeWanted,
  interlocking,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import { train } from '../plant/helpers.js';
import { plants, twoAreaSetup, twoAreas } from './helpers.js';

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

const OVERLAP_RELEASE_MS = 5_000;

/** Train A on W1, 200 m behind W_S1, running east. */
const trainA = () => train('A', { section: 'W1', offset: 100, direction: 'up' });

describe('a boundary route', () => {
  it('clears its signal only once the neighbour has locked its overlap', async () => {
    const t = twoAreaSetup(kit);
    await t.to(200);

    // East is down: west sets the route, but its signal stays at danger, and after
    // fringeTimeoutMs the caller hears neighbourUnavailable, with the route still set.
    t.sim.stopArea('east');
    await kit.settle();
    const setAt = kit.scheduler.now();
    expect(await t.set('west', 'W_S3-E_S1')).toEqual({
      ok: false,
      refusal: { reason: 'neighbourUnavailable' },
    });
    expect(kit.scheduler.now() - setAt).toBeGreaterThanOrEqual(2_000);
    expect(kit.scheduler.now() - setAt).toBeLessThan(2_200);
    await t.to(10_000);
    expect(t.lamp('W_S3')).toBe('danger');
    expect((await t.status('west')).routes['W_S3-E_S1']).toEqual({ phase: 'set', setting: 1 });
    expect((await t.journal('west')).map((e) => e.type)).not.toContain('signalCleared');

    // East comes back: within a cycle of its start it locks the overlap, west hears so, and only
    // then clears its signal.
    t.sim.startArea('east');
    await t.to(11_000);
    expect(t.lamp('W_S3')).toBe('proceed');
    const east = await t.journal('east');
    expect(east).toContainEqual({
      type: 'fringeLocked',
      route: 'W_S3-E_S1',
      setting: 1,
      by: 'west',
    });
    const west = (await t.journal('west')).map((e) => e.type);
    expect(west.indexOf('fringeHeld')).toBeGreaterThan(-1);
    expect(west.indexOf('fringeHeld')).toBeLessThan(west.indexOf('signalCleared'));
    expect(await t.agree()).toBe(true);
  });

  it('is answered ok once the neighbour has locked its overlap, and after it journals the lock', async () => {
    const t = twoAreaSetup(kit);
    await t.to(200);
    expect(await t.set('west', 'W_S3-E_S1')).toEqual({ ok: true });
    expect(await t.journal('east')).toContainEqual({
      type: 'fringeLocked',
      route: 'W_S3-E_S1',
      setting: 1,
      by: 'west',
    });
    expect((await t.status('west')).fringeHeld).toEqual({ 'W_S3-E_S1': 1 });
    expect((await t.status('east')).fringeLocks).toEqual({
      'W_S3-E_S1': { setting: 1, by: 'west' },
    });
    await t.to(1_000);
    expect(t.lamp('W_S3')).toBe('proceed');
  });

  it('runs a train across, releases its overlap by milestone 1’s rules, and the lock with it', async () => {
    const t = twoAreaSetup(kit, { interlocking: { overlapReleaseMs: OVERLAP_RELEASE_MS } });
    t.plant.placeTrain(trainA());
    await t.to(200);
    for (const route of ['W_S1-W_S3', 'W_S3-E_S1']) {
      expect(await t.set('west', route)).toEqual({ ok: true });
    }
    for (const route of ['E_S1-E_S3', 'E_S3-E_S5', 'E_S5-J7']) {
      expect(await t.set('east', route)).toEqual({ ok: true });
    }

    // W3, the boundary route's last section, releases behind the train once it occupies E1,
    // which west reads in its fringe.
    const occupied = (section: string) =>
      t.entries('occupancy').find((r) => r.section === section && r.occupied)?.at ?? Infinity;
    await t.to(120_000);
    expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J7' }]);
    const stamped = await t.stamped();
    const westDecisions = stamped.filter(
      ({ event }) => 'route' in event && event.route === 'W_S3-E_S1',
    );
    expect(westDecisions.map(({ event }) => event.type)).toEqual([
      'routeSet',
      'signalCleared',
      // The overlap's timer runs out while the train is still on W3, then W3 releases behind it.
      'overlapReleased',
      'sectionReleased',
      'routeReleased',
    ]);
    const at = (type: string) => westDecisions.find(({ event }) => event.type === type)?.at ?? NaN;
    expect(at('sectionReleased')).toBeGreaterThanOrEqual(occupied('E1'));
    // The overlap waits its time from when the train occupied the route's last section, W3.
    expect(at('overlapReleased') - occupied('W3')).toBeGreaterThanOrEqual(OVERLAP_RELEASE_MS);
    expect(at('overlapReleased') - occupied('W3')).toBeLessThan(OVERLAP_RELEASE_MS + 600);

    // Then west stops listing it, and east lets it go.
    const east = await t.journal('east');
    expect(east.filter((e) => e.type.startsWith('fringe'))).toEqual([
      { type: 'fringeLocked', route: 'W_S3-E_S1', setting: 1, by: 'west' },
      { type: 'fringeReleased', route: 'W_S3-E_S1', setting: 1, by: 'west' },
    ]);
    expect((await t.status('east')).fringeLocks).toEqual({});
    expect((await t.status('west')).fringeHeld).toEqual({});
    for (const id of ['west', 'east']) {
      const routes = Object.values((await t.status(id)).routes);
      expect(routes.every((r) => r.phase === 'unset')).toBe(true);
    }
  });

  it('is released at once, and answered fringeConflict, when the neighbour refuses', async () => {
    const t = twoAreaSetup(kit);
    await t.to(200);
    // E_S2-E_S4's overlap runs west over E1, head-on into W_S3-E_S1's.
    expect(await t.set('east', 'E_S2-E_S4')).toEqual({ ok: true });
    expect(await t.set('west', 'W_S3-E_S1')).toEqual({
      ok: false,
      refusal: { reason: 'fringeConflict', with: 'E_S2-E_S4' },
    });
    const west = await t.journal('west');
    expect(west.slice(-3)).toEqual([
      { type: 'routeSet', route: 'W_S3-E_S1', setting: 1 },
      { type: 'fringeRefused', route: 'W_S3-E_S1', setting: 1, with: 'E_S2-E_S4' },
      { type: 'routeReleased', route: 'W_S3-E_S1', setting: 1 },
    ]);
    expect((await t.status('west')).routes['W_S3-E_S1']).toEqual({ phase: 'unset', setting: 1 });
    // A refusal persists nothing in the area that refused.
    expect((await t.journal('east')).some((e) => e.type.startsWith('fringe'))).toBe(false);

    // Once east's route is cancelled, the lock is granted.
    expect(await t.cancel('east', 'E_S2-E_S4')).toEqual({ ok: true });
    expect(await t.set('west', 'W_S3-E_S1')).toEqual({ ok: true });
    await t.to(kit.scheduler.now() + 1_000);
    expect(t.lamp('W_S3')).toBe('proceed');
    expect(await t.agree()).toBe(true);
  });
});

describe('the neighbour', () => {
  it('refuses a route that conflicts with a fringe lock it holds', async () => {
    const t = twoAreaSetup(kit);
    await t.to(200);
    expect(await t.set('west', 'W_S3-E_S1')).toEqual({ ok: true });
    for (const route of ['E_S2-E_S4', 'E_S4-W_S2']) {
      expect(await t.set('east', route)).toEqual({
        ok: false,
        refusal: { reason: 'conflict', with: 'W_S3-E_S1' },
      });
    }
    // A route that follows on, rather than meeting the overlap head-on, may be set.
    expect(await t.set('east', 'E_S1-E_S3')).toEqual({ ok: true });

    // Once west cancels its route, east lets the lock go within a cycle, and may set them.
    expect(await t.cancel('west', 'W_S3-E_S1')).toEqual({ ok: true });
    await t.to(kit.scheduler.now() + 500);
    expect((await t.status('east')).fringeLocks).toEqual({});
    expect(await t.cancel('east', 'E_S1-E_S3')).toEqual({ ok: true });
    expect(await t.set('east', 'E_S2-E_S4')).toEqual({ ok: true });
  });

  it('refuses a fringe lock that conflicts with a route it has set, or a lock it holds', async () => {
    const t = twoAreaSetup(kit);
    await t.to(200);
    // West's own route W_S1-W_S3 has its overlap over W3 eastward, head-on into the overlap of
    // east's boundary route E_S4-W_S2.
    expect(await t.set('west', 'W_S1-W_S3')).toEqual({ ok: true });
    expect(await t.set('east', 'E_S4-W_S2')).toEqual({
      ok: false,
      refusal: { reason: 'fringeConflict', with: 'W_S1-W_S3' },
    });
    expect(await t.cancel('west', 'W_S1-W_S3')).toEqual({ ok: true });
    expect(await t.set('east', 'E_S4-W_S2')).toEqual({ ok: true });
    // Now west holds E_S4-W_S2's lock, so its own conflicting routes are refused.
    for (const route of ['W_S1-W_S3', 'W_S3-E_S1']) {
      expect(await t.set('west', route)).toEqual({
        ok: false,
        refusal: { reason: 'conflict', with: 'E_S4-W_S2' },
      });
    }
  });
});

describe('wants that make no sense', () => {
  it('are ignored: from an area this one doesn’t meet, or for routes that aren’t boundary routes into it', async () => {
    const t = twoAreaSetup(kit);
    await t.to(200);
    const before = (await t.journal('east')).length;
    t.area('east').tell({
      type: 'fringeWanted',
      from: 'nowhere',
      routes: [{ route: 'W_S3-E_S1', setting: 1 }],
    });
    t.area('east').tell({
      type: 'fringeWanted',
      from: 'west',
      routes: [{ route: 'W_S1-W_S3', setting: 1 }],
    });
    await t.to(400);
    expect((await t.journal('east')).slice(before).filter((e) => e.type !== 'indicated')).toEqual(
      [],
    );
    expect((await t.status('east')).fringeLocks).toEqual({});
  });
});

describe('fringe locks, as pure functions', () => {
  const layout = twoAreas();
  const west = areaModel(layout, 'west');
  const east = areaModel(layout, 'east');
  const fold = (model: typeof west, events: InterlockingEvent[]) =>
    events.reduce(model.onEvent, model.initial);

  it('know each area’s boundary routes, the neighbours’ routes into it, and its neighbours', () => {
    expect([...west.boundary]).toEqual([['W_S3-E_S1', 'east']]);
    expect([...west.incoming]).toEqual([['E_S4-W_S2', 'east']]);
    expect(west.neighbours).toEqual(['east']);
    expect(west.fringe).toEqual(['E1', 'E2']);
    expect(Object.keys(west.initial.sections)).toEqual(['W1', 'W2', 'W3', 'E1', 'E2']);
  });

  it('want every boundary route whose overlap is still locked, and an empty list otherwise', () => {
    expect(fringeWanted(west, west.initial)).toEqual(new Map([['east', []]]));
    const set = fold(west, [{ type: 'routeSet', route: 'W_S3-E_S1', setting: 2 }]);
    expect(fringeWanted(west, set)).toEqual(
      new Map([['east', [{ route: 'W_S3-E_S1', setting: 2 }]]]),
    );
    const released = west.onEvent(set, { type: 'overlapReleased', route: 'W_S3-E_S1', setting: 2 });
    expect(fringeWanted(west, released)).toEqual(new Map([['east', []]]));
  });

  it('release a lock for an earlier setting before locking the next', () => {
    const held = fold(east, [{ type: 'fringeLocked', route: 'W_S3-E_S1', setting: 1, by: 'west' }]);
    const answer = answerWanted(east, held, 'west', [{ route: 'W_S3-E_S1', setting: 2 }]);
    expect(answer.events).toEqual([
      { type: 'fringeReleased', route: 'W_S3-E_S1', setting: 1, by: 'west' },
      { type: 'fringeLocked', route: 'W_S3-E_S1', setting: 2, by: 'west' },
    ]);
    expect(answer.locked).toEqual([{ route: 'W_S3-E_S1', setting: 2 }]);
  });

  it('ignore wants for routes that aren’t the asker’s boundary routes into this area', () => {
    const answer = answerWanted(east, east.initial, 'west', [
      { route: 'W_S1-W_S3', setting: 1 },
      { route: 'E_S4-W_S2', setting: 1 },
    ]);
    expect(answer).toEqual({
      events: [],
      locked: [],
      refused: [],
      ignored: ['W_S1-W_S3', 'E_S4-W_S2'],
    });
  });

  it('ignore answers for a setting that’s over, and journal what’s held only when it changes', () => {
    const set = fold(west, [
      { type: 'routeSet', route: 'W_S3-E_S1', setting: 1 },
      { type: 'routeReleased', route: 'W_S3-E_S1', setting: 1 },
      { type: 'routeSet', route: 'W_S3-E_S1', setting: 2 },
    ]);
    const old = [{ route: 'W_S3-E_S1', setting: 1 }];
    expect(answerEvents(west, set, 'east', old, [])).toEqual([]);
    expect(
      answerEvents(west, set, 'east', [], [{ ...old[0], with: 'E_S2-E_S4' }] as never),
    ).toEqual([]);
    const now = [{ route: 'W_S3-E_S1', setting: 2 }];
    const events = answerEvents(west, set, 'east', now, []);
    expect(events).toEqual([{ type: 'fringeHeld', by: 'east', routes: now }]);
    const held = fold(west, [{ type: 'routeSet', route: 'W_S3-E_S1', setting: 2 }, ...events]);
    expect(answerEvents(west, held, 'east', now, [])).toEqual([]);
    // The neighbour no longer listing it, without a refusal, unsettles what's believed.
    expect(answerEvents(west, held, 'east', [], [])).toEqual([
      { type: 'fringeHeld', by: 'east', routes: [] },
    ]);
  });

  it('keep a cleared route set when its overlap is refused, with its signal at danger', () => {
    const cleared = fold(west, [
      { type: 'routeSet', route: 'W_S3-E_S1', setting: 1 },
      { type: 'fringeHeld', by: 'east', routes: [{ route: 'W_S3-E_S1', setting: 1 }] },
      { type: 'signalCleared', route: 'W_S3-E_S1', setting: 1 },
    ]);
    const events = answerEvents(
      west,
      cleared,
      'east',
      [],
      [{ route: 'W_S3-E_S1', setting: 1, with: 'E_S2-E_S4' }],
    );
    expect(events).toEqual([
      { type: 'fringeRefused', route: 'W_S3-E_S1', setting: 1, with: 'E_S2-E_S4' },
    ]);
    const after = fold(west, [
      { type: 'routeSet', route: 'W_S3-E_S1', setting: 1 },
      { type: 'fringeHeld', by: 'east', routes: [{ route: 'W_S3-E_S1', setting: 1 }] },
      { type: 'signalCleared', route: 'W_S3-E_S1', setting: 1 },
      ...events,
    ]);
    expect(after.routes['W_S3-E_S1']?.phase).toBe('cleared');
    expect(after.fringeHeld).toEqual({});
  });

  it('forget what neighbours hold on started, and keep the locks held for them', () => {
    const state = fold(west, [
      { type: 'routeSet', route: 'W_S3-E_S1', setting: 1 },
      { type: 'fringeHeld', by: 'east', routes: [{ route: 'W_S3-E_S1', setting: 1 }] },
      { type: 'fringeLocked', route: 'E_S4-W_S2', setting: 3, by: 'east' },
      { type: 'started' },
    ]);
    expect(state.fringeHeld).toEqual({});
    expect(state.fringeLocks).toEqual({ 'E_S4-W_S2': { setting: 3, by: 'east' } });
  });

  it('throw at once for an area missing a neighbour’s ref, or a bad fringeTimeoutMs', () => {
    const field = { tell: () => undefined } as never;
    const persistence = {} as never;
    expect(() => interlocking({ layout, area: 'west', field, persistence })).toThrow(
      'Area west meets east, but neighbours has no ref for it',
    );
    expect(() =>
      interlocking({
        layout,
        area: 'west',
        field,
        persistence,
        neighbours: { east: field },
        fringeTimeoutMs: 0,
      }),
    ).toThrow('fringeTimeoutMs must be a positive whole number of ms, got 0');
  });
});
