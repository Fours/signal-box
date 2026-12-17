// Milestone 5, T2: the lies on the plant's record, each with the stretches it hid something, read
// back from the plant's `fault` and `hiding` entries.
import { describe, expect, it } from 'vitest';
import type { PlantRecord } from '../../src/plant/index.js';
import { isLie, LIE_FAULT_KINDS, LIE_KINDS, liesOf } from '../../src/rehearsal/index.js';
import { setup, train } from '../plant/helpers.js';

describe('liesOf', () => {
  it('lists the lies, and no other fault, in the order they began', () => {
    expect(LIE_FAULT_KINDS).toEqual(expect.arrayContaining([...LIE_KINDS]));
    expect(isLie({ kind: 'trackCircuitFailed', section: 'T1' })).toBe(false);
    expect(isLie({ kind: 'obstruction', section: 'T1', offset: 1 })).toBe(false);
    expect(isLie({ kind: 'axleCounterDisturbed', section: 'T1' })).toBe(false);
    const t = setup();
    t.plant.beginFault({ kind: 'trackCircuitFailed', section: 'T7' });
    const a = t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T1' });
    const b = t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'normal' });
    t.to(500);
    t.plant.endFault(a);
    t.to(1_000);
    expect(liesOf(t.plant.record)).toEqual([
      {
        id: a,
        fault: { kind: 'trackCircuitClear', section: 'T1' },
        began: 100,
        ended: 600,
        hid: [],
      },
      {
        id: b,
        fault: { kind: 'detectionStuck', points: 'P1', position: 'normal' },
        began: 100,
        ended: null,
        hid: [],
      },
    ]);
  });

  it('gives each stretch a lie hid something, open at the end of the record if it still did', () => {
    const t = setup();
    const id = t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T1' });
    const stuck = t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'reverse' });
    t.to(1_000);
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    t.to(2_000);
    t.plant.endFault(id);
    t.to(3_000);
    const [clear, detection] = liesOf(t.plant.record);
    expect(clear).toMatchObject({ id, ended: 2_100, hid: [{ from: 1_100, to: 2_100 }] });
    expect(detection).toMatchObject({ id: stuck, ended: null, hid: [{ from: 100, to: null }] });
  });

  it('skips hiding entries for faults it never saw begin', () => {
    const records: PlantRecord[] = [{ at: 1, type: 'hiding', fault: 9, hiding: true }];
    expect(liesOf(records)).toEqual([]);
  });
});
