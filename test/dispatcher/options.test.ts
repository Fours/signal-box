// The dispatcher's options throw when they're passed in, and so does a sim asked to dispatch
// without a timetable, or a timetable for another layout. A dispatcher keeps going while an area
// doesn't answer, acting on the areas that do, and carries on once it's back.
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { createTestKit, seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dispatcher, type DispatcherOptions } from '../../src/dispatcher/index.js';
import { createSim } from '../../src/sim/index.js';
import { plants } from '../interlocking/helpers.js';
import { builtIn } from '../plant/helpers.js';
import { dispatchSetup, timetable } from './helpers.js';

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

describe('dispatcher options', () => {
  const plan = timetable('one-trip');
  const ref = { tell: () => undefined } as unknown as DispatcherOptions['areas'][string];
  const base: DispatcherOptions = {
    plan,
    persistence: inMemoryPersistence(),
    areas: { junction: ref, single: ref, terminus: ref },
    trains: { u1: ref as unknown as DispatcherOptions['trains'][string] },
  };

  it('accepts what it needs', () => {
    expect(() => dispatcher(base)).not.toThrow();
  });

  it.each<[string, Partial<DispatcherOptions>, RegExp]>([
    ['pollMs of 0', { pollMs: 0 }, /^pollMs must be a positive whole number of ms, got 0$/],
    ['a fractional statusTimeoutMs', { statusTimeoutMs: 1.5 }, /^statusTimeoutMs must be/],
    ['a negative routeTimeoutMs', { routeTimeoutMs: -1 }, /^routeTimeoutMs must be/],
    ['a fractional startsAt', { startsAt: 0.5 }, /^startsAt must be a whole number of ms/],
    ['no ref for an area', { areas: { junction: ref, single: ref } }, /no ref for area terminus/],
    ['no ref for a train', { trains: {} }, /^trains has no ref for train u1$/],
  ])('throws a RangeError at once for %s', (_, options, message) => {
    expect(() => dispatcher({ ...base, ...options })).toThrow(RangeError);
    expect(() => dispatcher({ ...base, ...options })).toThrow(message);
  });
});

describe('the sim with a dispatcher', () => {
  it('has no dispatcher without a timetable, and refuses to stop or start one', () => {
    const sim = createSim({
      layout: builtIn('network'),
      system: kit.system,
      scheduler: kit.scheduler,
      random: seededRandom(1),
      persistence: inMemoryPersistence(),
    });
    plants.push(sim.plant);
    expect(sim.dispatcher).toBeNull();
    for (const call of [sim.stopDispatcher, sim.startDispatcher, sim.restartDispatcher]) {
      expect(call).toThrow('The sim has no timetable to dispatch');
    }
  });

  it('refuses a timetable for another layout', () => {
    expect(() =>
      createSim({
        layout: builtIn('terminus'),
        system: kit.system,
        scheduler: kit.scheduler,
        random: seededRandom(1),
        persistence: inMemoryPersistence(),
        timetable: timetable('one-trip'),
      }),
    ).toThrow(new RangeError('The timetable runs on layout network, not terminus'));
  });

  it('stops and starts the dispatcher, and refuses to start one that is running', async () => {
    const t = dispatchSetup(kit, timetable('one-trip'));
    expect(() => {
      t.sim.startDispatcher();
    }).toThrow('The dispatcher is running, not stopped');
    t.sim.stopDispatcher();
    t.sim.stopDispatcher();
    t.sim.restartDispatcher();
    await t.to(1_000);
    expect(() => {
      t.sim.startDispatcher();
    }).toThrow('The dispatcher is running, not stopped');
    t.sim.stopDispatcher();
    await t.to(2_000);
    t.sim.startDispatcher();
    t.sim.restartDispatcher();
    await t.to(3_000);
    expect((await t.status()).workings).toMatchObject({ '1T01': { phase: 'started' } });
    await t.runToEnd(1_800_000);
  }, 60_000);

  it('keeps going while an area is down, and carries on once it is back', async () => {
    const t = dispatchSetup(kit, timetable('one-trip'), {
      dispatcher: { pollMs: 1_000, statusTimeoutMs: 500, routeTimeoutMs: 1_000 },
    });
    // The train runs into the single line and stops at the loop; the terminus goes down meanwhile,
    // so the dispatcher hears nothing from it, and the route on into the terminus waits.
    await t.to(120_000);
    t.sim.stopArea('terminus');
    await t.to(400_000);
    const { trains } = t.plant.snapshot();
    expect(trains['u1']?.speed).toBe(0);
    expect(trains['u1']?.steps.some((s) => s.section.startsWith('T_'))).toBe(false);
    t.sim.startArea('terminus');
    await t.runToEnd(1_800_000);
    expect(t.entries('endsChanged')).toHaveLength(1);
  }, 60_000);
});

describe('the dispatcher reaching areas', () => {
  it('treats an area that never answers as down, and decides nothing without it', async () => {
    const silent = kit.system.spawn({ initial: () => null, receive: (s: null) => s }, 'silent');
    const def = dispatcher({
      plan: timetable('one-trip'),
      persistence: inMemoryPersistence(),
      areas: { junction: silent, single: silent, terminus: silent },
      trains: { u1: silent },
      statusTimeoutMs: 200,
    });
    const ref = kit.system.spawn(def, 'lonely');
    await kit.advance(5_000);
    const status = ref.ask((replyTo) => ({ type: 'status', replyTo }));
    await kit.settle();
    expect(await status).toEqual({
      workings: {},
      stretches: {},
      places: {},
      paused: false,
      node: null,
    });
  });
});
