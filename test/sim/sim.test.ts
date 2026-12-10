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
