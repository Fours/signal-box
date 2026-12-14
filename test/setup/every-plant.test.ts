// The check every test's plant gets when the test ends (test/setup/every-plant.ts): it sees every
// plant and in-memory journal a test makes, judges the plant's record alone and with each journal,
// leaves out a record with an incident, and finds what's unsafe without one.
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { createTestKit } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import { areaStreamId } from '../../src/interlocking/index.js';
import { simSetup } from '../interlocking/helpers.js';
import { setup, train } from '../plant/helpers.js';
import { judge, madeSoFar, unsafeOnPurpose } from './every-plant.js';

describe('the check of every plant', () => {
  it('sees every plant and in-memory journal a test makes, and passes a train run through', async () => {
    const kit = createTestKit({ seed: 1 });
    const t = simSetup(kit);
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    await t.to(200);
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(60_000);
    const { plants, persistences } = madeSoFar();
    expect(plants).toEqual([t.plant]);
    expect(persistences).toContain(t.persistence);
    expect(t.plant.record.some((r) => r.type === 'trainEntered')).toBe(true);
    expect(await judge(t.plant, persistences)).toEqual([]);
    await kit.shutdown();
  });

  it('finds what is unsafe on the plant, and in a journal it is given', async () => {
    const t = setup();
    // Two trains stand apart on T1: in no contact, so the plant records no incident.
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    t.plant.placeTrain(train('B', { section: 'T1', offset: 300, direction: 'up' }));
    t.to(200);
    expect(t.incidents()).toEqual([]);
    const journal = inMemoryPersistence({ clock: () => 0 });
    const stream = areaStreamId(t.plant.layout, 'dj');
    await journal.journal.append(stream, 0, [
      { event: { type: 'routeSet', route: 'S1-S4', setting: 1 }, version: 1, tags: [] },
      { event: { type: 'routeSet', route: 'S3-S6', setting: 1 }, version: 1, tags: [] },
    ]);
    const found = await judge(t.plant, [journal]);
    // The collision once alone and once with the journal, and the conflict with the journal.
    expect(found.map((v) => v.invariant)).toEqual([
      'noCollision',
      'noCollision',
      'noConflictingRoutes',
    ]);
    unsafeOnPurpose(t.plant, 'this test shows the check finding what is unsafe');
  });

  it('leaves out a record with an incident, which its test is about', async () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    t.plant.placeTrain(train('B', { section: 'T1', offset: 300, direction: 'down' }));
    t.plant.driveByHand('A', 10);
    t.plant.driveByHand('B', 10);
    t.to(30_000);
    expect(t.incidents()).toContainEqual(expect.objectContaining({ kind: 'collision' }));
    expect(await judge(t.plant, [])).toEqual([]);
  });

  it('wants to be told why a plant is unsafe on purpose', () => {
    const { plant } = setup();
    expect(() => {
      unsafeOnPurpose(plant, ' ');
    }).toThrow(RangeError);
  });
});
