// Track circuits that fail to occupied (the spec's "Track circuits that fail"): a plant input, like
// cutting a radio. While a section's track circuit has failed, the field reports it occupied
// whatever is on it, the truth isn't touched, and the record has each failure and repair.
import { describe, expect, it } from 'vitest';
import { setup, train } from './helpers.js';

describe('a failed track circuit', () => {
  it('is reported occupied with nothing on it, and clear again once repaired', () => {
    const t = setup();
    t.to(100);
    expect(t.occupied('T3')).toBe(false);
    t.plant.failTrackCircuit('T3', true);
    expect(t.occupied('T3')).toBe(false); // from the next tick
    t.to(200);
    expect(t.occupied('T3')).toBe(true);
    expect(t.plant.snapshot().sections.T3?.occupied).toBe(false);
    expect(t.plant.snapshot().failedTrackCircuits).toEqual(['T3']);
    expect(t.occupied('T2')).toBe(false);

    t.plant.failTrackCircuit('T3', false);
    t.to(300);
    expect(t.occupied('T3')).toBe(false);
    expect(t.plant.snapshot().failedTrackCircuits).toEqual([]);
  });

  it('leaves the truth as it is, so a train over it enters and leaves it as before', () => {
    const t = setup({ signals: { holdMs: 1e9 } });
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    t.plant.placeTrain(train('A', { section: 'T2', offset: 50, direction: 'up' }, { speed: 10 }));
    t.plant.driveByHand('A', 10);
    t.plant.failTrackCircuit('T3', true);
    t.to(30_000);
    const t3 = t.entries('occupancy').filter((r) => r.section === 'T3');
    expect(t3.map((r) => r.occupied)).toEqual([true, false]);
    expect(t.occupied('T3')).toBe(true);
    expect(t.incidents()).toEqual([]);
  });

  it('records each failure and repair once, in order, and none for asking twice', () => {
    const t = setup();
    t.plant.failTrackCircuit('T3', true);
    t.plant.failTrackCircuit('T4', true);
    t.to(100);
    t.plant.failTrackCircuit('T3', true);
    t.to(200);
    t.plant.failTrackCircuit('T4', false);
    t.to(300);
    t.plant.failTrackCircuit('T4', false);
    t.plant.failTrackCircuit('T3', false);
    t.to(400);
    expect(t.entries('trackCircuit')).toEqual([
      { at: 100, type: 'trackCircuit', section: 'T3', failed: true },
      { at: 100, type: 'trackCircuit', section: 'T4', failed: true },
      { at: 300, type: 'trackCircuit', section: 'T4', failed: false },
      { at: 400, type: 'trackCircuit', section: 'T3', failed: false },
    ]);
    expect(t.plant.snapshot().failedTrackCircuits).toEqual([]);
  });

  it('throws at once for a section the plant doesn’t have', () => {
    const t = setup();
    expect(() => {
      t.plant.failTrackCircuit('T99', true);
    }).toThrow('No section T99');
  });
});
