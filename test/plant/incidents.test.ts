// Every incident, provoked on purpose and judged on the truth: collisions, points moved under a
// train, run-throughs, derailments and SPADs. A train that collides, runs through or derails stops
// where it is.
import { describe, expect, it } from 'vitest';
import { setup, train } from './helpers.js';

/** A double junction whose points take exactly 1 s to throw. */
const withPoints = () => setup({ points: { throwMs: [1_000, 1_000] } });

describe('incidents', () => {
  it('records a collision once when two trains are driven into one another, and stops both', () => {
    const t = setup();
    // Head to head on T5, 200 m apart, closing at 20 m/s.
    t.plant.placeTrain(train('A', { section: 'T5', offset: 100, direction: 'up' }, { speed: 10 }));
    t.plant.placeTrain(
      train('B', { section: 'T5', offset: 100, direction: 'down' }, { speed: 10 }),
    );
    t.plant.driveByHand('A', 10);
    t.plant.driveByHand('B', 10);
    t.to(30_000);
    const collisions = t.incidents().filter((i) => 'kind' in i && i.kind === 'collision');
    expect(collisions).toEqual([
      {
        at: 10_100,
        type: 'incident',
        kind: 'collision',
        trains: ['A', 'B'],
        sections: ['T5', 'T5'],
      },
    ]);
    for (const id of ['A', 'B']) {
      expect(t.train(id)).toMatchObject({ speed: 0, stopped: 'collision' });
    }
    expect(t.train('A').offset).toBeCloseTo(200);
    expect(t.plant.snapshot().contacts).toEqual([['A', 'B']]);
  });

  it('records a collision when two trains are both on one crossing', () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T9', offset: 150, direction: 'up' }));
    t.plant.placeTrain(train('B', { section: 'T8', offset: 150, direction: 'down' }));
    t.plant.driveByHand('A', 0);
    t.plant.driveByHand('B', 0);
    t.to(100);
    expect(t.incidents()).toEqual([
      { at: 100, type: 'incident', kind: 'collision', trains: ['A', 'B'], sections: ['T9', 'T8'] },
    ]);
  });

  it('records points thrown under a train', () => {
    const t = withPoints();
    t.plant.placeTrain(train('A', { section: 'T3', offset: 60, direction: 'up' }));
    t.plant.driveByHand('A', 0);
    t.to(100);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(200);
    expect(t.incidents()).toEqual([
      { at: 200, type: 'incident', kind: 'pointsMovedUnderTrain', points: 'P1', section: 'T3' },
    ]);
  });

  it('records a run-through when a train passes trailing points set against it, and stops it there', () => {
    const t = withPoints();
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(1_100);
    // Down T4 toward J4, from P1's normal leg, while P1 lies reverse.
    t.plant.placeTrain(
      train('A', { section: 'T4', offset: 250, direction: 'down' }, { speed: 10 }),
    );
    t.plant.driveByHand('A', 10);
    t.to(10_000);
    expect(t.incidents()).toEqual([
      { at: 6_300, type: 'incident', kind: 'runThrough', train: 'A', points: 'P1' },
    ]);
    expect(t.train('A')).toMatchObject({
      steps: [{ section: 'T4', direction: 'down' }],
      offset: 300,
      speed: 0,
      stopped: 'runThrough',
    });
  });

  it('records a run-through when a train passes trailing points that are moving', () => {
    const t = setup({ points: { throwMs: [20_000, 20_000] } });
    t.plant.placeTrain(
      train('A', { section: 'T4', offset: 250, direction: 'down' }, { speed: 10 }),
    );
    t.plant.driveByHand('A', 10);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(10_000);
    expect(t.incidents()).toContainEqual(
      expect.objectContaining({ kind: 'runThrough', train: 'A', points: 'P1' }),
    );
  });

  it('records a derailment when a train passes facing points that are moving, and stops it there', () => {
    const t = setup({ points: { throwMs: [20_000, 20_000] } });
    // Up T2 and T3 toward P1, which starts moving before the train reaches its section.
    t.plant.placeTrain(train('A', { section: 'T2', offset: 60, direction: 'up' }, { speed: 10 }));
    t.plant.driveByHand('A', 10);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(15_000);
    expect(t.incidents()).toContainEqual({
      at: 14_200,
      type: 'incident',
      kind: 'derailment',
      train: 'A',
      points: 'P1',
    });
    expect(t.train('A')).toMatchObject({ offset: 100, speed: 0, stopped: 'derailment' });
    expect(t.train('A').steps.at(-1)).toEqual({ section: 'T3', direction: 'up' });
  });

  it('records a SPAD when a train is driven past a signal at danger', () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 300, direction: 'up' }, { speed: 10 }));
    t.plant.driveByHand('A', 10);
    t.to(20_000);
    expect(t.incidents()).toEqual([
      { at: 10_200, type: 'incident', kind: 'spad', train: 'A', signal: 'S1' },
    ]);
    // A SPAD doesn't stop the train: only a driver would.
    expect(t.train('A').stopped).toBeNull();
    expect(t.train('A').speed).toBe(10);
  });

  it('passes a signal from behind without a SPAD', () => {
    const t = setup();
    // Down T1, past S1's back.
    t.plant.placeTrain(train('A', { section: 'T2', offset: 50, direction: 'down' }, { speed: 10 }));
    t.plant.driveByHand('A', 10);
    t.to(20_000);
    expect(t.incidents()).toEqual([]);
  });

  it('leaves a train that ran through or derailed where it stopped, whatever it’s told', () => {
    const t = withPoints();
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(1_100);
    t.plant.placeTrain(
      train('A', { section: 'T4', offset: 250, direction: 'down' }, { speed: 10 }),
    );
    t.plant.driveByHand('A', 10);
    t.to(10_000);
    const stopped = t.train('A');
    t.plant.driveByHand('A', 30);
    t.to(60_000);
    expect(t.train('A')).toEqual({ ...stopped, driver: { kind: 'byHand', targetSpeed: 30 } });
  });
});
