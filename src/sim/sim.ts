// The simulation: a plant, its field actor, and an interlocking per area, on one system and one
// scheduler. The only place the plant and the control system are wired together (decision 0001).
import { actor, type ActorRef, type ActorSystem, type Scheduler } from '@kylewillett/troupe';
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
    | 'cycleMs'
    | 'approachReleaseMs'
    | 'overlapReleaseMs'
    | 'staleAfterMs'
    | 'snapshotEvery'
    | 'fringeTimeoutMs'
    | 'ttlMs'
    | 'slowestBraking'
  >;
}

export interface Sim {
  readonly layout: Layout;
  readonly plant: Plant;
  /** The field actor, spawned as `field`. */
  readonly field: ActorRef<FieldMsg>;
  /**
   * Each area's interlocking, spawned as `area-<area id>`: its current run, replaced each time the
   * area starts again. Its neighbours reach it through `to-<area id>`, which passes each message
   * on to whichever run is current, and drops it while the area is stopped.
   */
  readonly areas: Readonly<Record<AreaId, ActorRef<InterlockingMsg>>>;
  /**
   * Stops an area, as if its node died: its signals fall to danger on their own once they stop
   * being commanded. Stopping one that's stopped or stopping does nothing.
   * @throws RangeError for an area the layout doesn't have.
   */
  readonly stopArea: (area: AreaId) => void;
  /**
   * Starts a stopped area again, on the same journal. It recovers as after any restart.
   * @throws RangeError for an area the layout doesn't have.
   * @throws Error if the area is running, or still stopping.
   */
  readonly startArea: (area: AreaId) => ActorRef<InterlockingMsg>;
  /**
   * Stops an area, and starts it again as soon as it has stopped, on the same journal. If it's
   * already stopped, starts it at once.
   * @throws RangeError for an area the layout doesn't have.
   */
  readonly restartArea: (area: AreaId) => void;
}

/**
 * Makes a plant, spawns its field actor, and spawns an interlocking for every area of the layout,
 * each with its neighbours.
 * @throws RangeError for invalid plant, field or interlocking options.
 */
export function createSim(options: SimOptions): Sim {
  const { layout, system, scheduler, random, persistence } = options;
  const plant = createPlant({ ...options.plant, layout, scheduler, random });
  const areas: Record<AreaId, ActorRef<InterlockingMsg>> = {};
  // Each area's state between runs: running, stopping (and whether to start once stopped), or
  // stopped.
  const phase = new Map<AreaId, 'running' | 'stopping' | 'restarting' | 'stopped'>();
  const everyArea = (to: (area: AreaId) => ActorRef<InterlockingMsg>) =>
    Object.fromEntries(layout.areas.map((a) => [a.id, to(a.id)]));
  const field = system.spawn(fieldActor(plant, options.field ?? {}), 'field');
  // A stable way to reach each area, whichever run is current: its refs change on every start.
  const forwarders = everyArea((area) =>
    system.spawn(
      actor<InterlockingMsg, null>({
        initial: null,
        receive(state, msg) {
          if (phase.get(area) === 'running') areas[area]?.tell(msg);
          return state;
        },
      }),
      `to-${area}`,
    ),
  );
  // Checked once, here, so invalid options throw before any area is spawned.
  const defs = new Map(
    layout.areas.map((area) => [
      area.id,
      interlocking({
        ...options.interlocking,
        layout,
        area: area.id,
        field,
        persistence,
        neighbours: forwarders,
      }),
    ]),
  );

  const known = (area: AreaId) => {
    if (!defs.has(area)) throw new RangeError(`Layout ${layout.id} has no area ${area}`);
  };
  const spawn = (area: AreaId) => {
    const def = defs.get(area) as ReturnType<typeof interlocking>; // checked by the caller
    const ref = system.spawn(def, `area-${area}`);
    areas[area] = ref;
    phase.set(area, 'running');
    return ref;
  };
  for (const area of defs.keys()) spawn(area);

  system.events.subscribe((event) => {
    if (event.type !== 'stopped') return;
    for (const [area, ref] of Object.entries(areas)) {
      if (ref.path !== event.path) continue;
      const was = phase.get(area);
      phase.set(area, 'stopped');
      if (was === 'restarting') spawn(area);
    }
  });

  const stopArea = (area: AreaId): void => {
    known(area);
    if (phase.get(area) !== 'running') return;
    phase.set(area, 'stopping');
    system.stop(areas[area] as ActorRef<InterlockingMsg>);
  };

  return {
    layout,
    plant,
    field,
    areas,
    stopArea,
    startArea(area) {
      known(area);
      if (phase.get(area) !== 'stopped') {
        throw new Error(`Area ${area} is ${String(phase.get(area))}, not stopped`);
      }
      return spawn(area);
    },
    restartArea(area) {
      known(area);
      const now = phase.get(area);
      if (now === 'stopped') spawn(area);
      else if (now === 'running') {
        stopArea(area);
        phase.set(area, 'restarting');
      } else if (now === 'stopping') phase.set(area, 'restarting');
    },
  };
}
