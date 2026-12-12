// A failed track circuit, as the interlocking sees it (decision 0010): the section reads occupied,
// so the area errs to the safe side with nothing in it changed for this. A route over a failed
// section is set but its signal stays at danger, and one that needs points moved in it is refused
// `pointsOccupied`. A cleared route over one drops its signal and moves to `releasing`. Once it's
// repaired, both set again. On the double junction, in one process.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_APPROACH_RELEASE_MS } from '../../src/interlocking/index.js';
import { plants, simSetup } from './helpers.js';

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

describe('a failed track circuit', () => {
  it('holds a route over it at danger, and refuses one that must move points in it', async () => {
    const t = simSetup(kit);
    await t.to(1_000);
    t.plant.failTrackCircuit('T4', true);
    t.plant.failTrackCircuit('T3', true);
    await t.to(2_000);
    const status = await t.status();
    expect(status.sections.T4?.occupied).toBe(true);
    expect(status.sections.T3?.occupied).toBe(true);
    expect(t.plant.snapshot().sections.T4?.occupied).toBe(false);

    // S1-S2 needs nothing moved: it's set, and waits at danger.
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    // S1-S4 needs P1, in T3, moved to reverse.
    expect(await t.set('S1-S4')).toMatchObject({
      ok: false,
      refusal: { reason: 'conflict' },
    });
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    expect(await t.set('S1-S4')).toEqual({
      ok: false,
      refusal: { reason: 'pointsOccupied', points: 'P1' },
    });
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.to(10_000);
    expect((await t.status()).routes['S1-S2']?.phase).toBe('set');
    expect(t.lamp('S1')).toBe('danger');

    // Repaired, the route set clears, and once it's gone the other can be set and clear.
    t.plant.failTrackCircuit('T4', false);
    t.plant.failTrackCircuit('T3', false);
    await t.to(12_000);
    expect((await t.status()).routes['S1-S2']?.phase).toBe('cleared');
    expect(t.lamp('S1')).toBe('proceed');
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(20_000);
    expect((await t.status()).routes['S1-S4']?.phase).toBe('cleared');
    expect(t.lamp('S1')).toBe('proceed');
  });

  it('drops the signal of a cleared route over it, and after repair the route sets and clears again', async () => {
    const t = simSetup(kit);
    await t.to(1_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.to(3_000);
    expect(t.lamp('S1')).toBe('proceed');

    t.plant.failTrackCircuit('T4', true);
    await t.to(4_000);
    expect(t.lamp('S1')).toBe('danger');
    expect((await t.status()).routes['S1-S2']?.phase).toBe('releasing');
    expect(t.lamps('S1').at(-1)).toMatchObject({ lamp: 'danger', cause: 'commanded' });

    // Repaired, the route stays `releasing`: its signal never clears again for that setting. It
    // has to be cancelled, as the dispatcher would, and approach locking runs its time.
    t.plant.failTrackCircuit('T4', false);
    await t.to(6_000);
    expect(t.lamp('S1')).toBe('danger');
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    await t.to(6_000 + DEFAULT_APPROACH_RELEASE_MS + 1_000);
    expect((await t.status()).routes['S1-S2']?.phase).toBe('unset');

    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.to(kit.scheduler.now() + 2_000);
    expect((await t.status()).routes['S1-S2']).toEqual({ phase: 'cleared', setting: 2 });
    expect(t.lamp('S1')).toBe('proceed');
    expect(t.entries('trackCircuit')).toHaveLength(2);
  });
});
