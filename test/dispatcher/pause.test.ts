// The dispatcher paused and resumed, as the dev view's switch does: paused, it sets no route, so a
// train placed on the railway waits at its first signal; resumed, the timetable runs to its end.
// Pausing is journaled, so a restart keeps it paused, and saying it twice journals it once.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { plants } from '../interlocking/helpers.js';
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

describe('pausing the dispatcher', () => {
  it('sets no route while paused, stays paused across a restart, and carries on once resumed', async () => {
    const t = dispatchSetup(kit, timetable('one-trip'));
    const ref = t.sim.dispatcher;
    if (ref === null) throw new Error('No dispatcher');
    ref.tell({ type: 'pause' });
    ref.tell({ type: 'pause' });
    await t.to(60_000);
    t.sim.restartDispatcher();
    await t.to(180_000);

    const status = await t.status();
    expect(status).toMatchObject({ paused: true, workings: {}, stretches: {}, places: {} });
    // The train was placed and registered, and waits at its first signal with nothing set ahead.
    expect(t.plant.snapshot().trains['u1']?.speed).toBe(0);
    expect(t.entries('trainPlaced')).toHaveLength(1);
    expect(t.entries('lamp').filter((l) => l.lamp !== 'danger')).toEqual([]);

    ref.tell({ type: 'resume' });
    ref.tell({ type: 'resume' });
    await t.runToEnd(2_400_000);
    expect((await t.status()).paused).toBe(false);
    const switches = (await t.journal()).filter((e) => e.type === 'paused' || e.type === 'resumed');
    expect(switches).toEqual([{ type: 'paused' }, { type: 'resumed' }]);
  }, 60_000);
});
