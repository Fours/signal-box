// A plant on the double junction, on virtual time, for the plant's tests. Ticks fall every
// 100 ms from 0, so the first is at 100.
import { readFileSync } from 'node:fs';
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import type { Detection, Indication } from '../../src/field/index.js';
import { loadLayout, type Layout } from '../../src/layout/index.js';
import {
  createPlant,
  type PlantOptions,
  type TrainHead,
  type TrainSpec,
  type TrainState,
} from '../../src/plant/index.js';

export function builtIn(name: string): Layout {
  const file = new URL(`../../layouts/${name}.json`, import.meta.url);
  return loadLayout(JSON.parse(readFileSync(file, 'utf8')));
}

/** A train for tests: 50 m long, 30 m/s at most, accelerating and braking at 1 m/s². */
export function train(id: string, head: TrainHead, overrides: Partial<TrainSpec> = {}): TrainSpec {
  return {
    id,
    headcode: `1${id}00`,
    length: 50,
    maxSpeed: 30,
    acceleration: 1,
    braking: 1,
    head,
    ...overrides,
  };
}

export type SetupOptions = Partial<Omit<PlantOptions, 'scheduler' | 'random'>> & { seed?: number };

export function setup(options: SetupOptions = {}) {
  const { seed = 1, ...rest } = options;
  const scheduler = new ManualScheduler();
  const plant = createPlant({
    layout: builtIn('double-junction'),
    scheduler,
    random: seededRandom(seed),
    ...rest,
  });
  const area = plant.layout.areas[0]?.id ?? '';
  const find = <K extends Indication['kind']>(kind: K, id: string) => {
    const found = plant.field
      .read(area)
      .find((i): i is Extract<Indication, { kind: K }> => i.kind === kind && i.id === id);
    if (found === undefined) throw new Error(`No ${kind} ${id} in area ${area}`);
    return found;
  };
  return {
    scheduler,
    plant,
    /** Moves virtual time to `ms`, running every tick on the way. */
    to(ms: number): void {
      scheduler.advanceTo(ms);
    },
    detected: (id: string): Detection => find('points', id).detected,
    lamp: (id: string) => find('signal', id).lamp,
    occupied: (id: string) => find('section', id).occupied,
    /** A train as the plant has it now. */
    train(id: string): TrainState {
      const found = plant.snapshot().trains[id];
      if (found === undefined) throw new Error(`No train ${id} in the plant`);
      return found;
    },
    /** The incidents in the record. */
    incidents: () => plant.record.filter((r) => r.type === 'incident'),
    /** The record's entries of one type. */
    entries: <T extends string>(type: T) =>
      plant.record.filter((r): r is Extract<typeof r, { type: T }> => r.type === type),
  };
}
