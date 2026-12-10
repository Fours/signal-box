// The sim: a plant, its field actor and an area per layout area, on one system and scheduler.
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { createTestKit, seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AreaStatus } from '../../src/interlocking/index.js';
import { loadLayout } from '../../src/layout/index.js';
import { createSim } from '../../src/sim/index.js';
import { baseLayout } from '../layout/base.js';
import { builtIn } from '../plant/helpers.js';

let kit: TestKit;

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
});

afterEach(async () => {
  await kit.shutdown();
});

const options = () => ({
  system: kit.system,
  scheduler: kit.scheduler,
  random: seededRandom(1),
  persistence: inMemoryPersistence(),
});

describe('createSim', () => {
  it('spawns the field and an area per layout area, which learn the railway through the field', async () => {
    const layout = loadLayout(baseLayout());
    const sim = createSim({ layout, ...options() });
    expect(sim.field.path).toBe('/user/field');
    expect(Object.keys(sim.areas)).toEqual(['a', 'b']);
    expect(sim.areas.a?.path).toBe('/user/area-a');

    await kit.advance(200);
    const reply = sim.areas.a?.ask<AreaStatus>((replyTo) => ({ type: 'status', replyTo }));
    await kit.settle();
    const status = await reply;
    expect(status?.sections.L1).toEqual({ occupied: false, lockedBy: [] });
    expect(status?.points.P1?.detected).toBe('normal');
  });

  it('passes options to the plant, the field and the areas, and throws for bad ones', () => {
    const layout = builtIn('double-junction');
    expect(() => createSim({ layout, ...options(), plant: { tickMs: 0 } })).toThrow(RangeError);
    expect(() => createSim({ layout, ...options(), field: { cycleMs: 0 } })).toThrow(RangeError);
    expect(() => createSim({ layout, ...options(), interlocking: { cycleMs: 0 } })).toThrow(
      RangeError,
    );
  });
});

describe('stopping and starting areas', () => {
  it('stops an area, starts it again on the same journal, and restarts it in one call', async () => {
    const layout = builtIn('double-junction');
    const sim = createSim({ layout, ...options() });
    const stopped: string[] = [];
    kit.system.events.subscribe((e) => {
      if (e.type === 'stopped' && e.path === '/user/area-dj') stopped.push(e.path); // not the field's forwarders
    });
    await kit.advance(200);
    const first = sim.areas.dj;

    expect(() => sim.startArea('dj')).toThrow(/dj is running/);
    sim.stopArea('dj');
    sim.stopArea('dj'); // stopping already: does nothing
    expect(() => sim.startArea('dj')).toThrow(/dj is stopping/);
    await kit.settle();
    expect(stopped).toEqual(['/user/area-dj']);
    sim.stopArea('dj'); // stopped: does nothing

    const second = sim.startArea('dj');
    expect(sim.areas.dj).toBe(second);
    expect(second).not.toBe(first);

    // From running, it starts again once stopped.
    sim.restartArea('dj');
    await kit.settle();
    expect(stopped).toHaveLength(2);
    expect(sim.areas.dj).not.toBe(second);

    // From stopping, likewise; from stopped, at once.
    sim.stopArea('dj');
    sim.restartArea('dj');
    await kit.settle();
    expect(stopped).toHaveLength(3);
    sim.stopArea('dj');
    await kit.settle();
    sim.restartArea('dj');
    await kit.advance(200);
    const reply = sim.areas.dj?.ask<AreaStatus>((replyTo) => ({ type: 'status', replyTo }));
    await kit.settle();
    expect((await reply)?.sections.T1?.occupied).toBe(false);

    for (const call of [sim.stopArea, sim.startArea, sim.restartArea]) {
      expect(() => {
        call('nope');
      }).toThrow(RangeError);
    }
  });
});
