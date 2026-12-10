// The simulation: a plant, its field actor, and an interlocking per area, on one system and one
// scheduler. The only place the plant and the control system are wired together (decision 0001).
import type { ActorRef, ActorSystem, Scheduler } from '@kylewillett/troupe';
import type { Persistence } from '@kylewillett/troupe/persistence';
import type { FieldMsg } from '../field/index.js';
import {
  interlocking,
  type InterlockingMsg,
  type InterlockingOptions,
} from '../interlocking/index.js';
import type { AreaId, Layout } from '../layout/index.js';
import { createPlant, fieldActor, type Plant, type PlantOptions } from '../plant/index.js';

export interface SimOptions {
  readonly layout: Layout;
  /**
   * The system the field actor and the areas run on. Its scheduler must be `scheduler`, so the
   * plant and the control system share one clock. In tests, the test kit's.
   */
  readonly system: ActorSystem;
  readonly scheduler: Scheduler;
  /** The plant's random stream. */
  readonly random: () => number;
  /** Where every area's journal is kept. */
  readonly persistence: Persistence;
  /** Options for the plant. */
  readonly plant?: Omit<PlantOptions, 'layout' | 'scheduler' | 'random'>;
  /** Options for the field actor and the areas. */
  readonly field?: { readonly cycleMs?: number };
  readonly interlocking?: Pick<
    InterlockingOptions,
    'cycleMs' | 'approachReleaseMs' | 'overlapReleaseMs'
  >;
}

export interface Sim {
  readonly layout: Layout;
  readonly plant: Plant;
  /** The field actor, spawned as `field`. */
  readonly field: ActorRef<FieldMsg>;
  /** Each area's interlocking, spawned as `area-<area id>`. */
  readonly areas: Readonly<Record<AreaId, ActorRef<InterlockingMsg>>>;
}

/**
 * Makes a plant, spawns its field actor, and spawns an interlocking for every area of the layout.
 * @throws RangeError for invalid plant, field or interlocking options.
 */
export function createSim(options: SimOptions): Sim {
  const { layout, system, scheduler, random, persistence } = options;
  const plant = createPlant({ ...options.plant, layout, scheduler, random });
  const field = system.spawn(fieldActor(plant, options.field ?? {}), 'field');
  const areas = Object.fromEntries(
    layout.areas.map((area) => [
      area.id,
      system.spawn(
        interlocking({ ...options.interlocking, layout, area: area.id, field, persistence }),
        `area-${area.id}`,
      ),
    ]),
  );
  return { layout, plant, field, areas };
}
