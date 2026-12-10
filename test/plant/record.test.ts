// The plant's record: every change with its time, occupancy by hand, and points moved under a
// train.
import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

describe('the record', () => {
  it('holds every change in order, each with the time of its tick', () => {
    const t = setup({ points: { throwMs: [3_000, 3_000] } });
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    t.plant.occupyByHand('T5', true);
    t.to(1_000);
    t.plant.occupyByHand('T5', false);
    t.to(4_000);
    expect(t.plant.record).toEqual([
      { at: 100, type: 'pointsMoving', points: 'P1', to: 'reverse', throwMs: 3_000 },
      { at: 100, type: 'lamp', signal: 'S1', lamp: 'proceed', cause: 'commanded' },
      { at: 100, type: 'occupancy', section: 'T5', occupied: true },
      { at: 1_100, type: 'occupancy', section: 'T5', occupied: false },
      { at: 2_000, type: 'lamp', signal: 'S1', lamp: 'danger', cause: 'holdExpired' },
      { at: 3_100, type: 'pointsDetected', points: 'P1', position: 'reverse' },
    ]);
  });

  it('reports occupancy by hand on the next tick, and the snapshot holds the truth', () => {
    const t = setup();
    t.plant.occupyByHand('T1', true);
    expect(t.occupied('T1')).toBe(false);
    t.to(100);
    expect(t.occupied('T1')).toBe(true);
    expect(t.plant.snapshot()).toMatchObject({
      at: 100,
      sections: { T1: { occupied: true, byHand: true }, T2: { occupied: false } },
    });
  });

  it('occupies both sections of a crossing when something is on either', () => {
    const t = setup();
    t.plant.occupyByHand('T8', true);
    t.to(100);
    expect([t.occupied('T8'), t.occupied('T9')]).toEqual([true, true]);
    expect(t.entries('occupancy').map((r) => r.section)).toEqual(['T8', 'T9']);
    t.plant.occupyByHand('T8', false);
    t.to(200);
    expect([t.occupied('T8'), t.occupied('T9')]).toEqual([false, false]);
  });

  it('records pointsMovedUnderTrain when points move with their section occupied, once a run', () => {
    const t = setup({ points: { throwMs: [3_000, 3_000] } });
    t.plant.occupyByHand('T3', true); // P1 is in T3
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(5_000);
    expect(t.entries('incident')).toEqual([
      { at: 100, type: 'incident', kind: 'pointsMovedUnderTrain', points: 'P1', section: 'T3' },
    ]);
  });

  it('records it when the section becomes occupied mid-throw, and again for a reversal', () => {
    const t = setup({ points: { throwMs: [3_000, 3_000] } });
    t.plant.field.command({ type: 'throw', points: 'P3', to: 'reverse' });
    t.to(1_000);
    expect(t.entries('incident')).toEqual([]);
    t.plant.occupyByHand('T2', true); // P3 is in T2
    t.to(1_100);
    t.plant.field.command({ type: 'throw', points: 'P3', to: 'normal' });
    t.to(5_000);
    expect(t.entries('incident')).toEqual([
      { at: 1_100, type: 'incident', kind: 'pointsMovedUnderTrain', points: 'P3', section: 'T2' },
      { at: 1_200, type: 'incident', kind: 'pointsMovedUnderTrain', points: 'P3', section: 'T2' },
    ]);
  });

  it('records no incident for points that lie still under a train', () => {
    const t = setup();
    t.plant.occupyByHand('T3', true);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'normal' });
    t.to(5_000);
    expect(t.entries('incident')).toEqual([]);
  });
});
