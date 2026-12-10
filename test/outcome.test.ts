// The milestone's outcome as one test, on the double junction: set a route, watch its points move
// and lock and its signal clear, see a conflicting route refused, run a train through, watch the
// sections release behind it, then set the route that was refused. The plant records no incident,
// and no two conflicting routes are ever set at once.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { areaModel, type AreaState } from '../src/interlocking/index.js';
import { simSetup } from './interlocking/helpers.js';
import { train } from './plant/helpers.js';

let kit: TestKit;

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
});

afterEach(async () => {
  await kit.shutdown();
});

it('runs the outcome on the double junction', async () => {
  const t = simSetup(kit);
  t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
  await t.to(200);

  // Set S1-S4: P1 moves to reverse, is detected there and locked, and then S1 clears.
  expect(await t.set('S1-S4')).toEqual({ ok: true });
  await t.to(6_000);
  const [moving] = t.entries('pointsMoving');
  const [detected] = t.entries('pointsDetected');
  expect(moving).toMatchObject({ points: 'P1', to: 'reverse' });
  expect(detected).toMatchObject({ points: 'P1', position: 'reverse' });
  const [cleared] = t.lamps('S1');
  expect(cleared).toMatchObject({ lamp: 'proceed' });
  expect(cleared?.at).toBeGreaterThan(detected?.at ?? Infinity);
  expect((await t.status()).points.P1).toEqual({
    detected: 'reverse',
    lockedBy: ['S1-S4'],
    wanted: 'reverse',
  });

  // S3-S6 crosses S1-S4 at the diamond, so it's refused, with the route in the way.
  expect(await t.set('S3-S6')).toEqual({
    ok: false,
    refusal: { reason: 'conflict', with: 'S1-S4' },
  });

  // The train runs through S1-S4 and away on S4-J15, and leaves the layout at J15.
  expect(await t.set('S4-J15')).toEqual({ ok: true });
  await t.to(180_000);
  expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J15' }]);
  const decisions = await t.decisions();
  const released = decisions.filter(
    (e) => 'route' in e && e.route === 'S1-S4' && e.type.endsWith('Released'),
  );
  expect(released).toEqual([
    { type: 'sectionReleased', route: 'S1-S4', setting: 1, section: 'T2' },
    { type: 'sectionReleased', route: 'S1-S4', setting: 1, section: 'T3' },
    { type: 'overlapReleased', route: 'S1-S4', setting: 1 },
    { type: 'sectionReleased', route: 'S1-S4', setting: 1, section: 'T9' },
    { type: 'routeReleased', route: 'S1-S4', setting: 1 },
  ]);

  // Now the route that was refused sets, its points move, and its signal clears.
  expect(await t.set('S3-S6')).toEqual({ ok: true });
  await t.to(190_000);
  expect(t.plant.snapshot().points.P2).toEqual({ lying: 'reverse', motor: null });
  expect(t.lamp('S3')).toBe('proceed');

  // The plant records no incident.
  expect(t.plant.record.filter((r) => r.type === 'incident')).toEqual([]);

  // No two conflicting routes are set at once, after any event of the journal.
  const model = areaModel(t.sim.layout, 'dj');
  let state: AreaState = model.initial;
  for (const event of await t.events()) {
    state = model.onEvent(state, event);
    const set = Object.keys(state.routes);
    for (const route of set) {
      const conflicts = t.sim.layout.conflicts[route] ?? [];
      expect(
        set.filter((other) => conflicts.includes(other)),
        `${route} after ${event.type}`,
      ).toEqual([]);
    }
  }
  expect(Object.keys(state.routes)).toEqual(['S3-S6']);
});
