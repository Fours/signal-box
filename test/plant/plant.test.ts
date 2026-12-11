// The plant as a whole: its options, its tick, reading by area, unknown ids, and stopping.
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import { loadLayout } from '../../src/layout/index.js';
import {
  createPlant,
  DEFAULT_HOLD_MS,
  DEFAULT_THROW_MS,
  DEFAULT_TICK_MS,
  type PlantOptions,
} from '../../src/plant/index.js';
import { baseLayout } from '../layout/base.js';
import { builtIn, setup } from './helpers.js';

const plantWith = (options: Partial<PlantOptions>) => () =>
  createPlant({
    layout: builtIn('double-junction'),
    scheduler: new ManualScheduler(),
    random: seededRandom(1),
    ...options,
  });

describe('the plant', () => {
  it('has the spec’s defaults', () => {
    expect([DEFAULT_TICK_MS, DEFAULT_THROW_MS, DEFAULT_HOLD_MS]).toEqual([
      100,
      [3_000, 5_000],
      2_000,
    ]);
  });

  it.each<[string, Partial<PlantOptions>]>([
    ['tickMs', { tickMs: 0 }],
    ['tickMs', { tickMs: -100 }],
    ['tickMs', { tickMs: Number.NaN }],
    ['points.throwMs[0]', { points: { throwMs: [0, 1_000] } }],
    ['points.throwMs[1]', { points: { throwMs: [1_000, Number.POSITIVE_INFINITY] } }],
    ['min <= max', { points: { throwMs: [5_000, 3_000] } }],
    ['signals.holdMs', { signals: { holdMs: 0 } }],
  ])('throws on a bad %s when it’s created', (name, options) => {
    expect(plantWith(options)).toThrow(RangeError);
    expect(plantWith(options)).toThrow(name);
  });

  it('throws on an unknown id as soon as it’s given', () => {
    const { plant } = setup();
    expect(() => {
      plant.field.command({ type: 'throw', points: 'P9', to: 'reverse' });
    }).toThrow('No points P9');
    expect(() => {
      plant.field.command({ type: 'aspect', signal: 'S99', aspect: 'proceed' });
    }).toThrow('No signal S99');
    expect(() => {
      plant.occupyByHand('T99', true);
    }).toThrow('No section T99');
    expect(() => plant.field.read('nowhere')).toThrow('No area nowhere');
  });

  it('reads an area’s sections, then its points, then its signals, as they start', () => {
    const { plant } = setup();
    const read = plant.field.read('dj');
    expect(read.map((i) => i.kind)).toEqual([
      ...Array<string>(16).fill('section'),
      ...Array<string>(4).fill('points'),
      ...Array<string>(8).fill('signal'),
    ]);
    expect(read.slice(0, 2)).toEqual([
      { kind: 'section', id: 'T1', occupied: false },
      { kind: 'section', id: 'T2', occupied: false },
    ]);
    expect(read[16]).toEqual({ kind: 'points', id: 'P1', detected: 'normal' });
    expect(read[20]).toEqual({ kind: 'signal', id: 'S1', lamp: 'danger' });
  });

  it('reads only the objects in the area asked for, with each signal in the area it faces into, and its fringe', () => {
    // Split at J3: S2 stands at the end of L2, in area a, but faces into L4, so area b has it.
    // Area a's route from S1 has its overlap in L4, so a reads L4 too, after its own sections, and
    // b's route from S2 has its approach in L1 and L2, so b reads them.
    const json = baseLayout();
    for (const s of json.sections) if (s.id === 'L4' || s.id === 'L5') s.area = 'b';
    const layout = loadLayout(json);
    const plant = createPlant({
      layout,
      scheduler: new ManualScheduler(),
      random: seededRandom(1),
    });
    const ids = (area: string) => plant.field.read(area).map((i) => `${i.kind} ${i.id}`);
    expect(ids('a')).toEqual([
      'section L1',
      'section L2',
      'section L3',
      'section L4',
      'points P1',
      'signal S1',
    ]);
    expect(ids('b')).toEqual([
      'section L4',
      'section L5',
      'section L1',
      'section L2',
      'signal S2',
      'signal S3',
    ]);
  });

  it('steps every tickMs', () => {
    const t = setup({ tickMs: 250 });
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    t.to(249);
    expect(t.lamp('S1')).toBe('danger');
    t.to(250);
    expect(t.lamp('S1')).toBe('proceed');
    expect(t.plant.snapshot().at).toBe(250);
    t.to(1_000);
    expect(t.plant.snapshot().at).toBe(1_000);
  });

  it('stops stepping when stopped, and ignores what it’s told after', () => {
    const t = setup();
    t.plant.field.command({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    t.plant.stop();
    expect(t.scheduler.pendingTimers()).toBe(0);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.plant.occupyByHand('T1', true);
    t.to(10_000);
    expect(t.plant.record).toEqual([]);
    expect(t.plant.snapshot().at).toBe(0);
  });
});
