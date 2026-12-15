// Registering on a signal's approach (decision 0011, the spec's "Trains stranded by a fault"). A
// train whose radio is cut for longer than `ttlMs` brakes to a stand between berths, and its area
// lets its authority lapse and forgets it. Once its radio is restored it registers anywhere on the
// approach of the signal ahead: its head's section known occupied, every section between it and the
// signal known clear, and none of them locked, except by the route it's already in. The area locks
// those sections for it until it has passed them, so no route is set over them meanwhile.
//
// On the plain-line test layout, whose S2 has T2, T3 and T4 behind it. The model's checks first,
// pure, then whole runs with a train's computer. Every run ends with no incident in the plant, and
// with no two trains ever holding authority to one signal, checked after every event.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Detection, Indication, RadioUplink, TrainHead } from '../../src/field/index.js';
import {
  approachOf,
  areaModel,
  berthOf,
  DEFAULT_TTL_MS,
  refusalToSet,
  releasesOf,
  sharedEnds,
  type AreaState,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import type { TrainSpec } from '../../src/plant/index.js';
import { builtIn, train } from '../plant/helpers.js';
import { journalOf, plainLine, plants, simSetup } from './helpers.js';

const layout = plainLine();
const model = areaModel(layout, 'line');
const dj = areaModel(builtIn('double-junction'), 'dj');

/** Up, toward S2, 100 m into each section. */
const up = (section: string): TrainHead => ({ section, offset: 100, direction: 'up' });

/** A report from train A, or another, with its head here. */
const from = (head: TrainHead, id = 'A'): Pick<RadioUplink, 'train' | 'head'> => ({
  train: id,
  head,
});

/** The state after these events, from the model's initial state. */
const after = (...events: InterlockingEvent[]): AreaState =>
  events.reduce(model.onEvent, model.initial);

/** What the field says of each section: occupied, clear, or left out, so unknown. */
const sections = (occupied: Readonly<Record<string, boolean>>): InterlockingEvent => ({
  type: 'indicated',
  values: Object.entries(occupied).map(([id, value]): Indication => ({
    kind: 'section',
    id,
    occupied: value,
  })),
});

/** T2 occupied by the stranded train, the rest of the line clear. */
const STRANDED = { T1: false, T2: true, T3: false, T4: false, T5: false };

describe('a signal’s approach', () => {
  it('runs back from the berth through plain sections, to the signal before it', () => {
    const steps = (signal: string) =>
      model.approaches.get(signal)?.steps.map((s) => `${s.section} ${s.direction}`);
    expect(steps('S2')).toEqual(['T2 up', 'T3 up', 'T4 up']);
    expect(steps('S4')).toEqual(['T4 down', 'T3 down', 'T2 down']);
    // At the end of the track, the berth is all there is.
    expect(steps('S1')).toEqual(['T1 up']);
    expect(steps('S3')).toEqual(['T5 down']);
    expect(model.approaches.get('S2')?.points).toEqual({});
  });

  it('runs back through points from a leg to the toe, and stops where it would choose a leg', () => {
    const steps = (signal: string) =>
      dj.approaches.get(signal)?.steps.map((s) => `${s.section} ${s.direction}`);
    // Back from S2's berth, T4, P1's normal leg, to T3, its toe, with P1 normal. Back from T2, the
    // toe of P3, it would have to choose between T1 and T14.
    expect(steps('S2')).toEqual(['T2 up', 'T3 up', 'T4 up']);
    expect(dj.approaches.get('S2')?.points).toEqual({ P1: 'normal' });
    // Every other signal there has a crossing, the toe of points or the end of the track right
    // behind its berth, or its berth is in the crossing itself.
    for (const [signal, approach] of dj.approaches) {
      if (signal !== 'S2') expect(approach).toEqual({ steps: [dj.berths.get(signal)], points: {} });
    }
  });
});

describe('registering on an approach', () => {
  it('registers a train with its head on the approach, with the sections from its head to the berth', () => {
    const state = after(sections(STRANDED));
    expect(approachOf(model, state, from(up('T2')))).toEqual({
      berth: 'S2',
      sections: ['T2', 'T3', 'T4'],
    });
    expect(
      approachOf(model, after(sections({ ...STRANDED, T2: false, T3: true })), from(up('T3'))),
    ).toEqual({ berth: 'S2', sections: ['T3', 'T4'] });
    // At the berth itself it registers there, as before, and not on the approach.
    const atBerth = after(sections({ ...STRANDED, T2: false, T4: true }));
    expect(approachOf(model, atBerth, from(up('T4')))).toBeNull();
    expect(berthOf(model, atBerth, { ...from(up('T4')) } as RadioUplink)).toBe('S2');
  });

  it('folds the registration into authority to the signal, over those sections, locked for it', () => {
    const state = after(sections(STRANDED), {
      type: 'trainRegistered',
      train: 'A',
      berth: 'S2',
      sections: ['T2', 'T3', 'T4'],
    });
    expect(state.trains.A).toEqual({
      version: 1,
      routes: [],
      steps: ['T2', 'T3', 'T4'].map((section) => ({ section, direction: 'up' })),
      end: { signal: 'S2' },
      replaced: null,
    });
    expect(state.trainLocks).toEqual({ A: ['T2', 'T3', 'T4'] });
  });

  it.each<[string, Readonly<Record<string, boolean>>]>([
    ['its own section isn’t known occupied', { ...STRANDED, T2: false }],
    ['a section ahead of it is occupied', { ...STRANDED, T3: true }],
    ['a section ahead of it is occupied, at the berth', { ...STRANDED, T4: true }],
    ['a section ahead of it is unknown', { T1: false, T2: true, T4: false, T5: false }],
  ])('doesn’t register a train when %s', (_, occupied) => {
    expect(approachOf(model, after(sections(occupied)), from(up('T2')))).toBeNull();
  });

  it('doesn’t register a train facing away from the signal', () => {
    const away: TrainHead = { section: 'T3', offset: 100, direction: 'down' };
    const state = after(sections({ ...STRANDED, T2: false, T3: true }));
    // T3 facing down is on S4's approach, and T2, ahead of it that way, is clear.
    expect(approachOf(model, state, from(away))).toEqual({ berth: 'S4', sections: ['T3', 'T2'] });
    expect(approachOf(model, state, from(up('T3')))?.berth).toBe('S2');
  });

  it('doesn’t register a train over sections locked by another route', () => {
    const opposing = after(sections(STRANDED), { type: 'routeSet', route: 'S3-S4', setting: 1 });
    expect(approachOf(model, opposing, from(up('T2')))).toBeNull();
  });

  it('registers a train over sections locked by the route it’s already in, which no train holds', () => {
    const inRoute = after(
      sections({ ...STRANDED, T2: false }),
      { type: 'routeSet', route: 'S1-S2', setting: 1 },
      { type: 'signalCleared', route: 'S1-S2', setting: 1 },
      sections(STRANDED),
    );
    expect(inRoute.routes['S1-S2']?.phase).toBe('releasing');
    expect(approachOf(model, inRoute, from(up('T2')))?.sections).toEqual(['T2', 'T3', 'T4']);

    // Not while another train holds authority through that route, from S1's berth behind it.
    const held = [
      sections({ ...STRANDED, T1: true }),
      { type: 'trainRegistered', train: 'B', berth: 'S1' },
      {
        type: 'authorityGranted',
        train: 'B',
        version: 2,
        routes: [{ route: 'S1-S2', setting: 1 }],
        end: { signal: 'S2' },
      },
    ] satisfies InterlockingEvent[];
    expect(approachOf(model, held.reduce(model.onEvent, inRoute), from(up('T2')))).toBeNull();
  });

  it('doesn’t register a train over sections another train’s authority or lock covers', () => {
    // B registered on S4's approach, facing down, over the track A would run on, as if it stood
    // in A's own section.
    const state = after(sections(STRANDED), {
      type: 'trainRegistered',
      train: 'B',
      berth: 'S4',
      sections: ['T4', 'T3', 'T2'],
    });
    expect(approachOf(model, state, from(up('T2')))).toBeNull();
  });
});

describe('registering on an approach through points', () => {
  /** On the double junction: A in T2, T3 and T4 clear, and P1 detected as given, or unknown. */
  const field = (p1?: Detection): AreaState =>
    dj.onEvent(dj.initial, {
      type: 'indicated',
      values: [
        ...Object.entries({ T2: true, T3: false, T4: false }).map(([id, occupied]): Indication => ({
          kind: 'section',
          id,
          occupied,
        })),
        ...(p1 === undefined ? [] : [{ kind: 'points', id: 'P1', detected: p1 } as const]),
      ],
    });

  it('registers a train short of the points only with them detected the way it runs', () => {
    expect(approachOf(dj, field('normal'), from(up('T2')))).toEqual({
      berth: 'S2',
      sections: ['T2', 'T3', 'T4'],
    });
    for (const p1 of ['reverse', 'none', undefined] as const) {
      expect(approachOf(dj, field(p1), from(up('T2')))).toBeNull();
    }
  });

  it('registers a train with its head in the toe section only with them detected that way', () => {
    const inToe = (p1: Detection) =>
      dj.onEvent(field(p1), sections({ T2: false, T3: true, T4: false }));
    expect(approachOf(dj, inToe('normal'), from(up('T3')))?.sections).toEqual(['T3', 'T4']);
    expect(approachOf(dj, inToe('reverse'), from(up('T3')))).toBeNull();
  });

  it('refuses every route that would move the points, while it holds their section', () => {
    const state = dj.onEvent(field('normal'), {
      type: 'trainRegistered',
      train: 'A',
      berth: 'S2',
      sections: ['T2', 'T3', 'T4'],
    });
    const moving = [...dj.routes.values()].filter(
      (r) => 'P1' in r.points || 'P1' in (r.overlap?.points ?? {}),
    );
    expect(moving.map((r) => r.id)).toContain('S1-S4');
    for (const route of moving) {
      expect(refusalToSet(dj, state, route.id)).toMatchObject({
        reason: 'heldByTrain',
        train: 'A',
      });
    }
  });
});

describe('registering where two approaches meet (T8)', () => {
  // On the demo network's passing loop, L_T7 is P2's toe, and down from it runs onto L_S4's
  // approach with P2 normal, or L_S6's with P2 reverse: both approaches hold L_T7.
  const single = areaModel(builtIn('network'), 'single');
  const field = (p2: Detection, occupied: Readonly<Record<string, boolean>>): AreaState =>
    single.onEvent(single.initial, {
      type: 'indicated',
      values: [
        ...Object.entries(occupied).map(([id, value]): Indication => ({
          kind: 'section',
          id,
          occupied: value,
        })),
        { kind: 'points', id: 'L_P2', detected: p2 },
      ],
    });
  const onToe = from({ section: 'L_T7', offset: 50, direction: 'down' });
  const clear = { L_T7: true, L_T6: false, L_T5: false, L_T12: false, L_T11: false };

  it('holds the toe on both approaches', () => {
    const holds = (signal: string) =>
      single.approaches.get(signal)?.steps.some((s) => s.section === 'L_T7');
    expect(holds('L_S4')).toBe(true);
    expect(holds('L_S6')).toBe(true);
  });

  it('registers on the approach the points lie for, whichever comes first', () => {
    expect(approachOf(single, field('normal', clear), onToe)?.berth).toBe('L_S4');
    expect(approachOf(single, field('reverse', clear), onToe)?.berth).toBe('L_S6');
    // A train standing on the main line, where the other approach runs, stops neither: T8's hunt
    // found a train on the toe stranded for good with the points lying for the loop.
    const mainHeld = { ...clear, L_T5: true };
    expect(approachOf(single, field('reverse', mainHeld), onToe)?.berth).toBe('L_S6');
    expect(approachOf(single, field('normal', mainHeld), onToe)).toBeNull();
    expect(approachOf(single, field('none', clear), onToe)).toBeNull();
  });
});

describe('the sections locked for the train', () => {
  const registered = after(sections(STRANDED), {
    type: 'trainRegistered',
    train: 'A',
    berth: 'S2',
    sections: ['T2', 'T3', 'T4'],
  });

  it('refuses any route over them while they’re held', () => {
    expect(refusalToSet(model, registered, 'S3-S4')).toEqual({
      reason: 'heldByTrain',
      train: 'A',
      section: 'T2',
    });
    expect(refusalToSet(model, registered, 'S1-S2')).toEqual({
      reason: 'heldByTrain',
      train: 'A',
      section: 'T2',
    });
    // The route on from the signal runs over none of them.
    expect(refusalToSet(model, registered, 'S2-J6')).toBeNull();
  });

  it('are released behind the train, one by one, as a route’s sections are', () => {
    let state = registered;
    const decided: InterlockingEvent[] = [];
    const indicate = (occupied: Readonly<Record<string, boolean>>) => {
      const before = state;
      const next = model.onEvent(state, sections(occupied));
      const releases = releasesOf(model, before, next);
      decided.push(...releases);
      state = releases.reduce(model.onEvent, next);
    };
    indicate({ T3: true });
    indicate({ T2: false });
    expect(state.trainLocks).toEqual({ A: ['T3', 'T4'] });
    // A flicker, with nothing ahead occupied, releases nothing.
    indicate({ T4: true, T3: false });
    indicate({ T4: false });
    expect(decided).toEqual([
      { type: 'trainLockReleased', train: 'A', section: 'T2' },
      { type: 'trainLockReleased', train: 'A', section: 'T3' },
    ]);
    expect(state.trainLocks).toEqual({ A: ['T4'] });
    expect(state.trains.A?.steps).toEqual([{ section: 'T4', direction: 'up' }]);
    indicate({ T4: true });

    // Past the signal, once it's given the route on and enters it.
    for (const event of [
      { type: 'routeSet', route: 'S2-J6', setting: 1 },
      { type: 'signalCleared', route: 'S2-J6', setting: 1 },
      {
        type: 'authorityGranted',
        train: 'A',
        version: 2,
        routes: [{ route: 'S2-J6', setting: 1 }],
        end: { joint: 'J6' },
      },
    ] satisfies InterlockingEvent[]) {
      state = model.onEvent(state, event);
    }
    indicate({ T5: true });
    indicate({ T4: false });
    expect(decided.at(-1)).toEqual({ type: 'trainLockReleased', train: 'A', section: 'T4' });
    expect(state.trainLocks).toEqual({});
    expect(state.trains.A?.steps).toEqual([{ section: 'T5', direction: 'up' }]);
  });

  it('are dropped when the area forgets the train', () => {
    const lapsed = model.onEvent(registered, { type: 'authorityLapsed', train: 'A', version: 1 });
    expect(lapsed.trainLocks).toEqual({});
    expect(refusalToSet(model, lapsed, 'S3-S4')).toBeNull();
  });
});

describe('a train stranded by a cut radio', () => {
  let kit: TestKit;
  let t: ReturnType<typeof strandSetup>;

  beforeEach(() => {
    kit = createTestKit({ seed: 1 });
    plants.length = 0;
  });

  afterEach(async () => {
    expect(kit.logs.filter((l) => l.level === 'error')).toEqual([]);
    for (const plant of plants) {
      expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
    }
    let state = model.initial;
    for (const [i, event] of (await journalOf(t.persistence, layout, 'line')).entries()) {
      state = model.onEvent(state, event);
      expect(sharedEnds(state), `after event ${String(i)}, ${event.type}`).toEqual([]);
    }
    await kit.shutdown();
  });

  /** A slow train, so it stands short of S2 when its radio is cut. */
  const SLOW: Partial<TrainSpec> = { maxSpeed: 4, driver: 'cab' };

  function strandSetup() {
    const s = simSetup(kit, layout);
    const odometry = () => {
      const read = s.plant.cab.read('A');
      if (read.type !== 'odometry') throw new Error('Train A has gone');
      return read;
    };
    const gone = () => s.plant.cab.read('A').type === 'gone';
    const until = async (check: () => boolean, maxMs = 400_000): Promise<number> => {
      const limit = kit.scheduler.now() + maxMs;
      while (!check()) {
        if (kit.scheduler.now() >= limit) throw new Error(`Gave up waiting at ${String(limit)}`);
        await s.to(kit.scheduler.now() + 100);
      }
      return kit.scheduler.now();
    };
    /**
     * Runs A from S1's berth on S1-S2, cuts its radio as it gets going, and waits until it has
     * stood between berths and its area has let its authority lapse.
     */
    const strand = async () => {
      s.plant.placeTrain(train('A', { section: 'T1', offset: 350, direction: 'up' }, SLOW));
      s.sim.startTrain('A');
      await s.to(2_000);
      expect(await s.set('S1-S2')).toEqual({ ok: true });
      await until(() => odometry().speed > 3);
      s.plant.cutRadio('A', true);
      const cutAt = kit.scheduler.now();
      await until(() => odometry().speed === 0);
      await until(() => kit.scheduler.now() > cutAt + DEFAULT_TTL_MS + 10_000);
      expect(odometry().head.section).toBe('T2');
      expect((await s.decisions()).at(-1)).toMatchObject({ type: 'authorityLapsed', train: 'A' });
      expect((await s.status()).trains).toEqual({});
      return cutAt;
    };
    return { ...s, odometry, gone, until, strand };
  }

  it('registers on its approach once restored, runs to the signal, and carries on', async () => {
    t = strandSetup();
    const cutAt = await t.strand();
    // Its route behind it is still releasing, and holds the track ahead of it.
    expect((await t.status()).routes['S1-S2']?.phase).toBe('releasing');
    await t.until(() => kit.scheduler.now() > cutAt + 100_000);
    t.plant.cutRadio('A', false);
    await t.until(() => t.odometry().speed > 0, 20_000);

    expect(await t.decisions()).toContainEqual({
      type: 'trainRegistered',
      train: 'A',
      berth: 'S2',
      sections: ['T2', 'T3', 'T4'],
    });
    await t.until(() => t.odometry().speed === 0);
    expect(t.odometry().head.section).toBe('T4');
    expect((await t.status()).trainLocks).toEqual({ A: ['T4'] });

    expect(await t.set('S2-J6')).toEqual({ ok: true });
    await t.until(() => t.gone());
    await t.to(kit.scheduler.now() + 3_000);
    const decisions = await t.decisions();
    expect(decisions.filter((e) => e.type === 'trainLockReleased')).toEqual(
      ['T2', 'T3', 'T4'].map((section) => ({ type: 'trainLockReleased', train: 'A', section })),
    );
    expect(decisions.at(-1)).toEqual({ type: 'trainLeft', train: 'A' });
    expect((await t.status()).trainLocks).toEqual({});
  });

  it('holds the sections ahead of it against any route, once the route behind it has gone', async () => {
    t = strandSetup();
    await t.strand();
    // A signaller, or the dispatcher, cancels the route it was in. Its timer releases it.
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    await t.until(() => kit.scheduler.now() > 300_000);
    expect((await t.status()).routes['S1-S2']?.phase).toBe('unset');

    t.plant.cutRadio('A', false);
    await t.until(() => t.odometry().speed > 0, 20_000);
    expect((await t.status()).trainLocks).toEqual({ A: ['T2', 'T3', 'T4'] });
    expect(await t.set('S3-S4')).toEqual({
      ok: false,
      refusal: { reason: 'heldByTrain', train: 'A', section: 'T2' },
    });
    expect(await t.set('S1-S2')).toMatchObject({ ok: false, refusal: { reason: 'heldByTrain' } });

    await t.until(() => t.odometry().speed === 0);
    expect(t.odometry().head.section).toBe('T4');
    // Standing at S2, it still holds its berth, until it has passed the signal.
    expect(await t.set('S1-S2')).toEqual({
      ok: false,
      refusal: { reason: 'heldByTrain', train: 'A', section: 'T4' },
    });
    expect(await t.set('S2-J6')).toEqual({ ok: true });
    await t.until(() => t.gone());
    expect(await t.set('S1-S2')).toEqual({ ok: true });
  });
});
