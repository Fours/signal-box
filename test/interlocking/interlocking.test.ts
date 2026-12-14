// The interlocking: setting routes and clearing signals, on the test kit, with the plant behind
// the field (decisions 0001, 0002 and 0009). Every run ends with no incident in any plant's record.
import { actor, isJsonValue, type ActorRef } from '@kylewillett/troupe';
import { inMemoryPersistence, type Persistence } from '@kylewillett/troupe/persistence';
import { createTestKit, seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FieldCommand, FieldReport, Indication } from '../../src/field/index.js';
import {
  areaModel,
  interlocking,
  outputsOf,
  type AreaState,
  type InterlockingMsg,
  type RouteReply,
} from '../../src/interlocking/index.js';
import { createPlant, fieldActor } from '../../src/plant/index.js';
import { builtIn, train } from '../plant/helpers.js';
import { journalOf, overlapOverPoints, plants, simSetup } from './helpers.js';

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

const refused = (refusal: unknown) => ({ ok: false, refusal });

describe('setting a route', () => {
  it('persists routeSet, throws its points, and clears only once they are detected and the route and overlap are clear', async () => {
    const t = simSetup(kit);
    t.plant.occupyByHand('T10', true); // S1-S4's overlap
    await t.to(200);

    expect(await t.set('S1-S4')).toEqual({ ok: true });
    expect(await t.decisions()).toEqual([{ type: 'routeSet', route: 'S1-S4', setting: 1 }]);
    await t.to(6_000);
    const [moving] = t.entries('pointsMoving');
    const [detected] = t.entries('pointsDetected');
    expect(moving).toMatchObject({ points: 'P1', to: 'reverse' });
    expect(detected).toMatchObject({ points: 'P1', position: 'reverse' });
    // P1 is detected, but the overlap is occupied: S1 stays at danger.
    expect(t.lamps('S1')).toEqual([]);
    expect((await t.status()).routes['S1-S4']).toEqual({ phase: 'set', setting: 1 });

    t.plant.occupyByHand('T10', false);
    await t.to(7_000);
    const [cleared] = t.lamps('S1');
    expect(cleared).toMatchObject({ lamp: 'proceed', cause: 'commanded' });
    expect(cleared?.at).toBeGreaterThan(detected?.at ?? Infinity);
    const freed = t.entries('occupancy').find((r) => r.section === 'T10' && !r.occupied);
    expect(cleared?.at).toBeGreaterThan(freed?.at ?? Infinity);
    expect(await t.decisions()).toEqual([
      { type: 'routeSet', route: 'S1-S4', setting: 1 },
      { type: 'signalCleared', route: 'S1-S4', setting: 1 },
    ]);

    // The signal stays at proceed while the area refreshes it each cycle.
    await t.to(20_000);
    expect(t.lamp('S1')).toBe('proceed');
    expect(t.lamps('S1')).toHaveLength(1);
  });

  it('works points only where they lie already, or while their section is known clear', () => {
    const model = areaModel(builtIn('double-junction'), 'dj');
    const set = model.onEvent(model.initial, { type: 'routeSet', route: 'S1-S4', setting: 1 });
    const withT3 = (occupied: boolean | 'unknown', detected: 'normal' | 'reverse') =>
      model.onEvent(set, {
        type: 'indicated',
        values: [
          // An unknown section is one the area hasn't heard about yet.
          ...(occupied === 'unknown' ? [] : [{ kind: 'section' as const, id: 'T3', occupied }]),
          { kind: 'points', id: 'P1', detected },
        ],
      });
    expect(outputsOf(model, withT3(false, 'normal')).points.P1).toBe('reverse');
    expect(outputsOf(model, withT3(true, 'normal')).points.P1).toBeUndefined();
    expect(outputsOf(model, withT3('unknown', 'normal')).points.P1).toBeUndefined();
    expect(outputsOf(model, withT3(true, 'reverse')).points.P1).toBe('reverse');
  });

  it('journals signalCleared before the field is told proceed', async () => {
    const log: string[] = [];
    const memory = inMemoryPersistence();
    const persistence: Persistence = {
      ...memory,
      journal: {
        read: (...args) => memory.journal.read(...args),
        readByTag: (...args) => memory.journal.readByTag(...args),
        async append(id, seq, events) {
          await memory.journal.append(id, seq, events);
          for (const e of events) log.push(`persisted ${(e.event as { type: string }).type}`);
        },
      },
    };
    const layout = builtIn('double-junction');
    const plant = createPlant({ layout, scheduler: kit.scheduler, random: seededRandom(1) });
    plants.push(plant);
    const field = kit.system.spawn(fieldActor(plant), 'field');
    const relay = kit.system.spawn(
      actor<FieldCommand, null>({
        initial: null,
        receive(state, msg) {
          if (msg.type === 'aspect' && msg.aspect === 'proceed') log.push(`proceed ${msg.signal}`);
          field.tell(msg);
          return state;
        },
      }),
      'relay',
    );
    const area = kit.system.spawn(
      interlocking({ layout, area: 'dj', field: relay, persistence }),
      'area-dj',
    );
    await kit.advance(200);
    area.tell({ type: 'setRoute', route: 'S1-S2' });
    await kit.advance(2_000);

    const decisions = log.filter((l) => !l.endsWith('indicated') && !l.endsWith('started'));
    expect(decisions.slice(0, 3)).toEqual([
      'persisted routeSet',
      'persisted signalCleared',
      'proceed S1',
    ]);
    // Then the cycle refreshes it.
    expect(decisions.slice(3).every((l) => l === 'proceed S1')).toBe(true);
    expect(plant.snapshot().signals.S1?.lamp).toBe('proceed');
  });

  it('can be set over an occupied section with no points to move, and clears once it is clear', async () => {
    const t = simSetup(kit);
    t.plant.occupyByHand('T4', true);
    await t.to(200);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.to(5_000);
    expect(t.lamps('S1')).toEqual([]);
    expect((await t.events()).map((e) => e.type)).not.toContain('signalCleared');

    t.plant.occupyByHand('T4', false);
    await t.to(5_500);
    expect(t.lamp('S1')).toBe('proceed');
  });
});

describe('a train', () => {
  it('returns the signal to danger as it occupies the route, and the route never clears again for that setting', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    await t.to(200);
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(90_000);

    const entered = t.entries('trainEntered').find((r) => r.section === 'T2');
    const lamps = t.lamps('S1');
    expect(lamps.map((l) => [l.lamp, l.cause])).toEqual([
      ['proceed', 'commanded'],
      ['danger', 'commanded'],
    ]);
    // The area hears of it on the tick, and the plant takes the command on the next.
    expect(lamps[1]?.at).toBe((entered?.at ?? 0) + 100);
    // The lineside driver stopped at S4, at danger.
    expect(t.sim.plant.snapshot().trains.A).toMatchObject({ speed: 0 });
    expect(t.sim.plant.snapshot().trains.A?.steps.at(-1)?.section).toBe('T9');

    // Take the train away on the next route: S1-S4 releases behind it, and S1 stays at danger,
    // since its setting has cleared once.
    expect(await t.set('S4-J15')).toEqual({ ok: true });
    await t.to(180_000);
    expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J15' }]);
    const status = await t.status();
    for (const section of ['T2', 'T3', 'T9', 'T10']) {
      expect(status.sections[section]?.occupied).toBe(false);
    }
    expect(status.routes['S1-S4']).toEqual({ phase: 'unset', setting: 1 });
    expect(t.lamps('S1')).toHaveLength(2);
    expect(t.lamp('S1')).toBe('danger');
  });
});

describe('refusals', () => {
  it('refuses each reason in the case that causes it, and persists nothing', async () => {
    const t = simSetup(kit);
    await t.to(200);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.to(2_000);
    const before = (await t.events()).length;

    expect(await t.set('S9-S10')).toEqual(refused({ reason: 'unknownRoute' }));
    expect(await t.cancel('S9-S10')).toEqual(refused({ reason: 'unknownRoute' }));
    expect(await t.set('S1-S2')).toEqual(refused({ reason: 'alreadySet' }));
    expect(await t.cancel('S3-S6')).toEqual(refused({ reason: 'notSet' }));
    expect(await t.set('S1-S4')).toEqual(refused({ reason: 'conflict', with: 'S1-S2' }));
    expect((await t.events()).length).toBe(before);

    // Something on P4's section, which S7-S8 needs normal; P4 lies normal, so it needn't move.
    t.plant.occupyByHand('T15', true);
    await t.to(2_200);
    const occupied = (await t.events()).length;
    expect(await t.set('S7-S8')).toEqual({ ok: true });
    expect((await t.events()).length).toBe(occupied + 1);
  });

  it('refuses points that must move under something on their section', async () => {
    const t = simSetup(kit);
    t.plant.occupyByHand('T3', true);
    await t.to(200);
    const before = (await t.events()).length;
    expect(await t.set('S1-S4')).toEqual(refused({ reason: 'pointsOccupied', points: 'P1' }));
    expect((await t.events()).length).toBe(before);
  });

  it('refuses points that must move when their section is not known to be clear', async () => {
    const layout = builtIn('double-junction');
    const persistence = inMemoryPersistence();
    const silent = kit.probe<FieldCommand>('silent-field');
    const area = kit.system.spawn(
      interlocking({ layout, area: 'dj', field: silent.ref, persistence }),
      'area-dj',
    );
    await kit.settle();
    const setS1S4 = async () => {
      const reply = area.ask<RouteReply>((replyTo) => ({
        type: 'setRoute',
        route: 'S1-S4',
        replyTo,
      }));
      await kit.settle();
      return reply;
    };
    // No full report yet, so nothing about the railway is known.
    expect(await setS1S4()).toEqual(refused({ reason: 'recovering' }));
    // It subscribed, and commanded every signal to danger, and nothing else.
    expect(silent.messages().map((m) => m.type)).toEqual([
      'subscribe',
      ...Array<string>(8).fill('aspect'),
    ]);

    // A full report by hand, with every section clear and every set of points normal, but
    // nothing about T2 or the points in it, P3.
    const values: Indication[] = [
      ...layout.sections
        .filter((s) => s.id !== 'T2')
        .map((s): Indication => ({ kind: 'section', id: s.id, occupied: false })),
      ...layout.points
        .filter((p) => p.id !== 'P3')
        .map((p): Indication => ({ kind: 'points', id: p.id, detected: 'normal' })),
    ];
    area.tell({ type: 'indications', area: 'dj', full: true, values });
    await kit.settle();
    expect(await setS1S4()).toEqual(refused({ reason: 'pointsUnknown', points: 'P3' }));
    expect((await journalOf(persistence, layout, 'dj')).map((e) => e.type)).toEqual([
      'started',
      'indicated',
    ]);
  });

  it('refuses points held by an overlap that ends on their section', async () => {
    const t = simSetup(kit, overlapOverPoints());
    await t.to(200);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    const before = (await t.events()).length;
    expect(await t.set('S2-J6')).toEqual(
      refused({ reason: 'pointsLocked', points: 'P1', by: 'S1-S2' }),
    );
    expect((await t.events()).length).toBe(before);
    // P1 already lies normal, so the route that needs it there may be set.
    expect(await t.set('S2-J5')).toEqual({ ok: true });
    const status = await t.status();
    expect(status.points.P1).toEqual({
      detected: 'normal',
      lockedBy: ['S1-S2', 'S2-J5'],
      wanted: 'normal',
    });
  });
});

describe('indications', () => {
  it('persists nothing for a cyclic report that changes nothing', async () => {
    const t = simSetup(kit);
    await t.to(200);
    const first = await t.events();
    expect(first.map((e) => e.type)).toEqual(['started', 'indicated']);

    await t.to(10_000); // 20 full reports
    expect(await t.events()).toHaveLength(2);

    t.plant.occupyByHand('T1', true);
    await t.to(10_500);
    expect((await t.events()).slice(2)).toEqual([
      { type: 'indicated', values: [{ kind: 'section', id: 'T1', occupied: true }] },
    ]);
  });

  it('ignores a report for another area', async () => {
    const t = simSetup(kit);
    await t.to(200);
    const before = await t.events();
    const report: FieldReport = {
      type: 'indications',
      area: 'elsewhere',
      full: true,
      values: [{ kind: 'section', id: 'T1', occupied: true }],
    };
    t.area.tell(report);
    await kit.settle();
    expect(await t.events()).toEqual(before);
    expect(kit.logs.map((l) => l.msg)).toContain('Ignored indications for another area');
  });
});

describe('the fold', () => {
  it('is pure: the same events fold to equal states, and every prefix folds to a JSON value', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    await t.to(200);
    await t.set('S1-S4');
    await t.to(60_000);
    const events = await t.events();
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['indicated', 'routeSet', 'signalCleared']),
    );

    const model = areaModel(t.sim.layout, 'dj');
    const fold = () => {
      const states: AreaState[] = [model.initial];
      for (const event of events) states.push(model.onEvent(states.at(-1) as AreaState, event));
      return states;
    };
    const initial = structuredClone(model.initial);
    const once = fold();
    expect(fold()).toEqual(once);
    expect(model.initial).toEqual(initial);
    for (const state of once) expect(isJsonValue(state)).toBe(true);
    // The train has entered the route, so it's releasing, and won't clear again.
    expect(once.at(-1)?.routes['S1-S4']?.phase).toBe('releasing');
  });

  it('ignores events for routes it does not have, and clears only the setting named', () => {
    const model = areaModel(builtIn('double-junction'), 'dj');
    const state = model.onEvent(model.initial, { type: 'routeSet', route: 'S1-S4', setting: 2 });
    expect(model.onEvent(state, { type: 'routeSet', route: 'nope', setting: 1 })).toBe(state);
    expect(model.onEvent(state, { type: 'signalCleared', route: 'S1-S4', setting: 1 })).toBe(state);
    expect(
      model.onEvent(state, { type: 'signalCleared', route: 'S1-S4', setting: 2 }).routes['S1-S4']
        ?.phase,
    ).toBe('cleared');
  });
});

describe('status and options', () => {
  it('reports each route, section, set of points and signal', async () => {
    const t = simSetup(kit);
    const unknown = await t.status();
    expect(unknown.sections.T1).toEqual({ occupied: 'unknown', lockedBy: [] });
    expect(unknown.points.P1).toEqual({ detected: 'unknown', lockedBy: [], wanted: null });

    await t.to(200);
    await t.set('S1-S4');
    await t.to(10_000);
    const status = await t.status();
    expect(status.area).toBe('dj');
    expect(Object.keys(status.routes)).toEqual(t.sim.layout.routeTable.map((r) => r.id));
    expect(status.routes['S1-S4']).toEqual({ phase: 'cleared', setting: 1 });
    expect(status.routes['S1-S2']).toEqual({ phase: 'unset', setting: 0 });
    expect(status.sections.T9).toEqual({ occupied: false, lockedBy: ['S1-S4'] });
    expect(status.sections.T10).toEqual({ occupied: false, lockedBy: ['S1-S4'] });
    expect(status.points.P1).toEqual({
      detected: 'reverse',
      lockedBy: ['S1-S4'],
      wanted: 'reverse',
    });
    expect(status.signals.S1).toEqual({ aspect: 'proceed' });
    expect(status.signals.S2).toEqual({ aspect: 'danger' });
    expect(isJsonValue(status)).toBe(true);
  });

  it('throws at once for an unknown area or a bad cycleMs, approachReleaseMs or overlapReleaseMs', () => {
    const layout = builtIn('double-junction');
    const field = kit.probe<FieldCommand>().ref;
    const persistence = inMemoryPersistence();
    expect(() => interlocking({ layout, area: 'nope', field, persistence })).toThrow(RangeError);
    for (const bad of [0, -1, 1.5, Number.NaN, Infinity]) {
      for (const option of ['cycleMs', 'approachReleaseMs', 'overlapReleaseMs']) {
        expect(() =>
          interlocking({ layout, area: 'dj', field, persistence, [option]: bad }),
        ).toThrow(RangeError);
      }
    }
  });

  it('re-sends every output each cycleMs', async () => {
    const layout = builtIn('double-junction');
    const field = kit.probe<FieldCommand>('field');
    const area: ActorRef<InterlockingMsg> = kit.system.spawn(
      interlocking({
        layout,
        area: 'dj',
        field: field.ref,
        persistence: inMemoryPersistence(),
        cycleMs: 1_000,
      }),
      'area-dj',
    );
    await kit.settle();
    field.messages();
    area.tell({ type: 'cycle' });
    await kit.advance(3_000);
    // One cycle by hand, then three on the timer, each with all eight aspects. The field never
    // reports, so the area subscribes again once it has been quiet for staleAfterMs.
    const sent = field.messages();
    expect(sent.filter((m) => m.type === 'aspect')).toHaveLength(4 * 8);
    expect(sent.filter((m) => m.type === 'subscribe')).toHaveLength(1);
  });

  it('subscribes to its field again once it has been quiet for staleAfterMs, and not while it reports', async () => {
    const layout = builtIn('double-junction');
    const field = kit.probe<FieldCommand>('field');
    kit.system.spawn(
      interlocking({
        layout,
        area: 'dj',
        field: field.ref,
        persistence: inMemoryPersistence(),
        cycleMs: 500,
        staleAfterMs: 2_000,
      }),
      'area-dj',
    );
    await kit.settle();
    const subscribes = () => field.messages().filter((m) => m.type === 'subscribe').length;
    expect(subscribes()).toBe(1);
    await kit.advance(1_900);
    expect(subscribes()).toBe(0);
    await kit.advance(600);
    expect(subscribes()).toBe(1);
    await kit.advance(2_000);
    expect(subscribes()).toBe(1);
  });
});
