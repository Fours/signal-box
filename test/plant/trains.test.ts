// Trains: placement, acceleration and braking, their extent along the track they ran over, and
// following the points as they lie. All on the double junction, whose up main runs T1 to T5 east.
import { describe, expect, it } from 'vitest';
import type { TrainState } from '../../src/plant/index.js';
import { builtIn, setup, train } from './helpers.js';

/** Where each section of the up main starts, in metres from J1. */
const UP_MAIN: Record<string, number> = { T1: 0, T2: 400, T3: 500, T4: 600, T5: 900 };

/** How far along the up main a train's head is, in metres from J1. */
function along(t: TrainState): number {
  const head = t.steps.at(-1);
  const start = UP_MAIN[head?.section ?? ''];
  if (start === undefined) throw new Error(`${t.id} is off the up main`);
  return start + t.offset;
}

/** A plant whose signals hold whatever they're told, with the up main's signals at proceed. */
function clearRun() {
  const t = setup({ signals: { holdMs: 1e9 } });
  for (const signal of ['S1', 'S2']) {
    t.plant.field.command({ type: 'aspect', signal, aspect: 'proceed' });
  }
  return t;
}

describe('trains', () => {
  it('accelerate at their rate to line speed', () => {
    const t = clearRun();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
    const speeds: number[] = [];
    for (let ms = 200; ms <= 25_000; ms += 100) {
      t.to(ms);
      speeds.push(t.train('A').speed);
    }
    expect(speeds[0]).toBeCloseTo(0.1); // 1 m/s² for 100 ms
    expect(speeds[99]).toBeCloseTo(10);
    expect(Math.max(...speeds)).toBe(20);
    expect(speeds.at(-1)).toBe(20);
    expect(t.incidents()).toEqual([]);
  });

  it('accelerate only to their maximum when it’s lower than line speed', () => {
    const t = clearRun();
    t.plant.placeTrain(
      train('A', { section: 'T1', offset: 100, direction: 'up' }, { maxSpeed: 15 }),
    );
    t.to(25_000);
    expect(t.train('A').speed).toBe(15);
  });

  it('take the distance their braking rate gives to stop', () => {
    const t = setup();
    t.plant.placeTrain(
      train('A', { section: 'T1', offset: 50, direction: 'up' }, { speed: 20, braking: 0.8 }),
    );
    t.plant.driveByHand('A', 20);
    t.to(100);
    t.plant.driveByHand('A', 0); // from the tick at 200
    t.to(200);
    const from = along(t.train('A'));
    expect(t.train('A').speed).toBe(20);
    t.to(60_000);
    expect(t.train('A').speed).toBe(0);
    expect(along(t.train('A')) - from).toBeCloseTo(20 ** 2 / (2 * 0.8), 6);
  });

  it('occupy exactly the sections under them', () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T2', offset: 50, direction: 'up' }, { length: 150 }));
    t.to(100);
    expect(t.train('A').steps).toEqual([
      { section: 'T1', direction: 'up' },
      { section: 'T2', direction: 'up' },
    ]);
    expect(['T1', 'T2', 'T3', 'T4'].map((s) => t.occupied(s))).toEqual([true, true, false, false]);
    expect(t.entries('trainPlaced')).toEqual([
      {
        at: 100,
        type: 'trainPlaced',
        train: 'A',
        headcode: '1A00',
        sections: ['T1', 'T2'],
        direction: 'up',
      },
    ]);
  });

  it('occupy several sections when they’re long', () => {
    const t = setup();
    t.plant.placeTrain(
      train('A', { section: 'T4', offset: 250, direction: 'up' }, { length: 600 }),
    );
    t.to(100);
    expect(['T1', 'T2', 'T3', 'T4', 'T5'].map((s) => t.occupied(s))).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  it('change occupancy on the tick they cross a joint', () => {
    const t = clearRun();
    // 10 m/s is 1 m a tick, so the head reaches J2 at 1100 and crosses it at 1200, and the 50 m
    // tail clears J2 at 6100.
    t.plant.placeTrain(train('A', { section: 'T1', offset: 390, direction: 'up' }, { speed: 10 }));
    t.plant.driveByHand('A', 10);
    t.to(1_100);
    expect(t.occupied('T2')).toBe(false);
    t.to(1_200);
    expect(t.occupied('T2')).toBe(true);
    t.to(6_100);
    expect(t.occupied('T1')).toBe(false);
    expect(t.entries('occupancy')).toEqual([
      { at: 100, type: 'occupancy', section: 'T1', occupied: true },
      { at: 1_200, type: 'occupancy', section: 'T2', occupied: true },
      { at: 6_100, type: 'occupancy', section: 'T1', occupied: false },
    ]);
    expect(t.entries('trainEntered')).toEqual([
      { at: 1_200, type: 'trainEntered', train: 'A', section: 'T2', direction: 'up' },
    ]);
    expect(t.entries('trainLeft')).toEqual([
      { at: 6_100, type: 'trainLeft', train: 'A', section: 'T1' },
    ]);
  });

  it('follow points as they lie, and keep to the track they ran over when the points move behind them', () => {
    const t = setup({ points: { throwMs: [1_000, 1_000] }, signals: { holdMs: 1e9 } });
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.plant.field.command({ type: 'aspect', signal: 'S4', aspect: 'proceed' });
    t.to(1_100);
    expect(t.detected('P1')).toBe('reverse');
    t.plant.placeTrain(train('A', { section: 'T3', offset: 60, direction: 'up' }, { speed: 10 }));
    t.plant.driveByHand('A', 10);
    t.to(11_000); // the tail has cleared T3 and the head is on T9
    expect(t.occupied('T3')).toBe(false);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'normal' });
    t.to(15_000);
    expect(t.detected('P1')).toBe('normal');
    expect(t.train('A').steps.map((s) => s.section)).toEqual(['T9']);
    t.to(40_000);
    expect(t.entries('trainEntered').map((e) => e.section)).toEqual(['T9', 'T10']);
    expect(t.occupied('T4')).toBe(false);
    expect(t.incidents()).toEqual([]);
  });

  it('run off the edge of the layout and leave the plant', () => {
    const t = setup();
    t.plant.placeTrain(
      train('A', { section: 'T5', offset: 300, direction: 'up' }, { length: 100 }),
    );
    t.to(60_000);
    expect(t.plant.snapshot().trains).toEqual({});
    expect(t.occupied('T5')).toBe(false);
    const [left] = t.entries('trainLeft');
    expect(t.entries('trainGone')).toEqual([
      { at: left?.at, type: 'trainGone', train: 'A', joint: 'J6' },
    ]);
    expect(() => {
      t.plant.driveByHand('A', 10);
    }).toThrow('No train A');
  });

  it('can’t be driven by hand once they’ve gone, even when told just before', () => {
    const run = (handAt: number | null) => {
      const t = setup();
      t.plant.placeTrain(train('A', { section: 'T5', offset: 300, direction: 'up' }));
      if (handAt !== null) {
        t.to(handAt);
        t.plant.driveByHand('A', 0);
      }
      t.to(60_000);
      return t.entries('trainGone')[0]?.at;
    };
    const goneAt = run(null) ?? 0;
    expect(run(goneAt - 100)).toBe(goneAt);
  });

  it('stop at buffers', () => {
    const t = setup({ layout: builtIn('terminus') });
    // Platform T5 runs up to the buffers at J6.
    t.plant.placeTrain(train('A', { section: 'T5', offset: 100, direction: 'up' }, { speed: 5 }));
    t.plant.driveByHand('A', 5);
    t.to(120_000);
    expect(t.train('A')).toMatchObject({ offset: 400, speed: 0, stopped: null });
    expect(t.incidents()).toEqual([]);
  });

  it('move the same way from the same seed', () => {
    const run = () => {
      const t = setup({ seed: 3 });
      t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
      t.plant.placeTrain(train('A', { section: 'T1', offset: 200, direction: 'up' }));
      t.to(60_000);
      return t.plant.record;
    };
    expect(run()).toEqual(run());
  });
});

describe('placing a train', () => {
  const head = { section: 'T1', offset: 100, direction: 'up' } as const;

  it.each<[string, Parameters<typeof train>[2], string]>([
    ['a length of 0', { length: 0 }, 'length must be positive'],
    ['a negative maxSpeed', { maxSpeed: -1 }, 'maxSpeed must be positive'],
    ['an infinite acceleration', { acceleration: Infinity }, 'acceleration must be positive'],
    ['no braking', { braking: 0 }, 'braking must be positive'],
    ['a speed above its maximum', { speed: 31 }, 'speed must be from 0 to its maxSpeed'],
    ['a negative speed', { speed: -1 }, 'speed must be from 0 to its maxSpeed'],
  ])('throws on %s at once', (_what, overrides, message) => {
    const { plant } = setup();
    expect(() => {
      plant.placeTrain(train('A', head, overrides));
    }).toThrow(message);
  });

  it.each<[string, { section: string; offset: number }, string]>([
    ['an unknown section', { section: 'T99', offset: 10 }, 'No section T99'],
    ['an offset of 0', { section: 'T1', offset: 0 }, 'head offset must be in (0, 400]'],
    [
      'an offset past the section',
      { section: 'T1', offset: 401 },
      'head offset must be in (0, 400]',
    ],
  ])('throws on %s at once', (_what, where, message) => {
    const { plant } = setup();
    expect(() => {
      plant.placeTrain(train('A', { ...where, direction: 'up' }));
    }).toThrow(message);
  });

  it('throws on an id already in the plant, or already being placed', () => {
    const t = setup();
    t.plant.placeTrain(train('A', head));
    expect(() => {
      t.plant.placeTrain(train('A', { section: 'T5', offset: 100, direction: 'up' }));
    }).toThrow('Train A is already in the plant');
    t.to(100);
    expect(() => {
      t.plant.placeTrain(train('A', { section: 'T5', offset: 100, direction: 'up' }));
    }).toThrow('Train A is already in the plant');
  });

  it('throws when its tail would run off the track', () => {
    const { plant } = setup();
    expect(() => {
      plant.placeTrain(train('A', { section: 'T1', offset: 40, direction: 'up' }));
    }).toThrow('Train A would run back off the track at J1');
  });

  it('throws when its tail would lie across points set against it, or moving', () => {
    const t = setup({ points: { throwMs: [1_000, 1_000] } });
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(100);
    // Moving: walking back from T3 toward T4 meets P1 facing, mid-throw.
    expect(() => {
      t.plant.placeTrain(
        train('A', { section: 'T3', offset: 50, direction: 'down' }, { length: 100 }),
      );
    }).toThrow('Train A would lie across points P1, which are moving');
    t.to(1_100);
    // Set against: walking back from T4 trails through P1, which lies reverse.
    expect(() => {
      t.plant.placeTrain(
        train('A', { section: 'T4', offset: 50, direction: 'up' }, { length: 100 }),
      );
    }).toThrow('Train A would lie across points P1, which are set against it');
  });

  it('lays its tail back along the points as they lie', () => {
    const t = setup({ points: { throwMs: [1_000, 1_000] } });
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(1_100);
    t.plant.placeTrain(
      train('A', { section: 'T3', offset: 50, direction: 'down' }, { length: 100 }),
    );
    t.to(1_200);
    expect(t.train('A').steps).toEqual([
      { section: 'T9', direction: 'down' },
      { section: 'T3', direction: 'down' },
    ]);
    // T9 crosses T8 at X1, so the crossing's track circuit shows both.
    expect(['T3', 'T9', 'T8', 'T4'].map((s) => t.occupied(s))).toEqual([true, true, true, false]);
  });

  it('throws on driving an unknown train, or at a negative speed', () => {
    const { plant } = setup();
    expect(() => {
      plant.driveByHand('Z', 10);
    }).toThrow('No train Z');
    plant.placeTrain(train('A', head));
    expect(() => {
      plant.driveByHand('A', -1);
    }).toThrow('A target speed must be at least 0');
    expect(() => {
      plant.driveByHand('A', Number.NaN);
    }).toThrow('A target speed must be at least 0');
  });
});
