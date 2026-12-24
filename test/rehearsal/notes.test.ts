// Milestone 7, T7: the plant's record read back, entry by entry. The safety invariants judge on
// what this makes of it, so mutation testing asks of it directly what their own tests never put to
// it: which end of a turned train is its head, and when each train was on each section.
import { describe, expect, it } from 'vitest';
import { railwayOf, spansOf } from '../../src/rehearsal/index.js';
import type { PlantRecord } from '../../src/plant/index.js';
import { builtIn } from '../plant/helpers.js';
import { entered, gone, left, placed } from './histories.js';

const layout = builtIn('double-junction');

const trainsAfter = (...records: PlantRecord[]) => {
  const railway = railwayOf(layout);
  for (const r of records) railway.apply(r);
  return railway.trains;
};

describe('railwayOf', () => {
  it('keeps a train’s sections from its tail to its head, the other way round once it turns', () => {
    const on = [placed(100, 'A', ['T1'], 'up'), entered(200, 'A', 'T2', 'up')];
    expect(trainsAfter(...on).get('A')).toMatchObject({ sections: ['T1', 'T2'], direction: 'up' });
    const turned = { at: 300, type: 'endsChanged', train: 'A', head: 'T1', direction: 'down' };
    expect(trainsAfter(...on, turned as PlantRecord).get('A')).toMatchObject({
      sections: ['T2', 'T1'],
      direction: 'down',
    });
  });

  it('takes a train off the section it left, and no other, and off the railway as it goes', () => {
    const on = [placed(100, 'A', ['T1', 'T2'], 'up'), placed(100, 'B', ['T5'], 'up')];
    expect(trainsAfter(...on, left(200, 'A', 'T1')).get('A')?.sections).toEqual(['T2']);
    expect(trainsAfter(...on, left(200, 'A', 'T5')).get('A')?.sections).toEqual(['T1', 'T2']);
    expect([...trainsAfter(...on, gone(200, 'A', 'J1')).keys()]).toEqual(['B']);
  });
});

describe('spansOf', () => {
  it('gives each span a train spent on a section, open if it had not left by the end', () => {
    const records = [
      placed(100, 'A', ['T1'], 'up'),
      entered(200, 'A', 'T2', 'up'),
      left(300, 'A', 'T1'),
      entered(400, 'A', 'T1', 'down'),
    ];
    expect(spansOf(records)).toEqual([
      { train: 'A', section: 'T1', from: 100, to: 300 },
      { train: 'A', section: 'T2', from: 200, to: null },
      { train: 'A', section: 'T1', from: 400, to: null },
    ]);
  });

  it('ends every span still open as a train goes, and none it had left before, or another train’s', () => {
    const records = [
      placed(100, 'A', ['T1', 'T2'], 'up'),
      placed(100, 'B', ['T5'], 'up'),
      left(300, 'A', 'T1'),
      gone(900, 'A', 'J1'),
    ];
    expect(spansOf(records)).toEqual([
      { train: 'A', section: 'T1', from: 100, to: 300 },
      { train: 'A', section: 'T2', from: 100, to: 900 },
      { train: 'B', section: 'T5', from: 100, to: null },
    ]);
  });
});
