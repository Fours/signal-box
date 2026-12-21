// The railway's world in a Rehearsal run: the plant and the timetable's placing of trains, built
// once per run on simulation time, which outlives every fault to the members (decision 0018). It
// notes every entry of the plant's record into the run's history as the plant writes it, so the
// invariants judge on the plant's record and nothing else (decision 0001). The railway's own faults
// land here, and the plant carries them out.
import type { JsonValue } from '@kylewillett/troupe';
import type { WorldContext } from '@kylewillett/troupe/rehearsal';
import { seededRandom } from '@kylewillett/troupe/testkit';
import type { CabAuthority } from '../field/index.js';
import type { Layout, Step } from '../layout/index.js';
import type { PlantState, TrainId } from '../plant/index.js';
import {
  checkTrainParts,
  createWorld,
  DEFAULT_WAKE_MS,
  type RailwayConfig,
  type World,
} from '../sim/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import { railwayFaultOf } from './faults.js';
import { TIGHT_TIMINGS, type Timings } from './timings.js';

/** The name of the notes that carry the plant's record. */
export const PLANT_NOTE = 'plant';
/** The name of the notes that sample the trains, for drawing a run on the panel (T7). */
export const SAMPLE_NOTE = 'sample';
/** How often the trains are sampled, in ms of simulation time: every whole second. */
export const SAMPLE_EVERY_MS = 1_000;

/** A train as a sample has it: where it is, how fast, and what its cab displays. */
export interface SampledTrain {
  readonly id: TrainId;
  readonly headcode: string;
  /** Its length, in metres. */
  readonly length: number;
  /** The sections under it, from tail to head, with the way it runs along each. */
  readonly steps: readonly Step[];
  readonly offset: number;
  readonly speed: number;
  /** The end of authority its cab displays, or null for none, or a train driven by sight. */
  readonly authority: CabAuthority;
}

/** What a `sample` note says: the timetable's time 0, and every train, in the plant's order. */
export interface Sample {
  /** When the timetable started, in ms of simulation time, or null if it hasn't yet. */
  readonly startsAt: number | null;
  readonly trains: readonly SampledTrain[];
}

/** The trains of the plant's state, as a sample has them. */
export function sampledTrains(plant: PlantState): SampledTrain[] {
  return Object.values(plant.trains).map((t) => ({
    id: t.id,
    headcode: t.headcode,
    length: t.length,
    steps: t.steps,
    offset: t.offset,
    speed: t.speed,
    authority: t.driver.kind === 'cab' ? t.driver.display : null,
  }));
}

export interface RailwayWorldOptions {
  readonly layout: Layout;
  /** The timetable to run, once through, as `loadTimetable` gives it, on the same layout. */
  readonly timetable: TimetablePlan;
  /**
   * Whether to note every train's position, speed and cab display after the plant's tick on each
   * whole second of simulation time, as `sample` notes, so the run can be drawn on the panel.
   * Nothing else in the run changes. Default false: the hunt leaves it off.
   */
  readonly samples?: boolean;
  /** The timings every member runs on: the site's, or tight ones (T8). Default the site's. */
  readonly timings?: Timings;
}

/** What every incarnation's setup gets: the world, the time it runs on, and the members' config. */
export interface RailwayWorld {
  readonly world: World;
  /** Simulation time, in ms, which never drifts or pauses. */
  readonly now: () => number;
  /** What every member is set up with, as `createNetwork` sets it up: its defaults, or tight. */
  readonly config: RailwayConfig;
}

/**
 * Builds the run's world from Rehearsal's world context: the plant on simulation time, drawing
 * from the world's own stream, a note of each entry of its record after every tick, and each of
 * the railway's faults handed to the plant as it begins and ends. What the faults draw as they go
 * comes from a stream of their own, seeded from the world's, so it never shifts the points.
 * @throws RangeError for a timetable on another layout.
 */
export function railwayWorld(ctx: WorldContext, options: RailwayWorldOptions): RailwayWorld {
  const { layout, timetable } = options;
  const { scheduler, chance, note } = ctx;
  const faultRandom = seededRandom(chance.int(0, 2 ** 31 - 1));
  const world = createWorld({
    layout,
    scheduler,
    random: chance.next,
    timetable,
    plant: { faultRandom },
  });
  const { plant } = world;
  const timings = options.timings === 'tight' ? TIGHT_TIMINGS : {};
  const config: RailwayConfig = {
    layout,
    timetable,
    holdMs: checkTrainParts(plant, timings),
    wakeMs: DEFAULT_WAKE_MS,
    ...timings,
  };
  // Added before any member's, so a tick's changes are noted before anything acts on them.
  let noted = 0;
  const samples = options.samples ?? false;
  plant.field.onTick((at) => {
    const { record } = plant;
    for (const entry of record.slice(noted)) note(PLANT_NOTE, entry);
    noted = record.length;
    if (samples && at % SAMPLE_EVERY_MS === 0) {
      const sample: Sample = {
        startsAt: world.timetableStartsAt(),
        trains: sampledTrains(plant.snapshot()),
      };
      note(SAMPLE_NOTE, sample as unknown as JsonValue);
    }
  });
  // The plant's id for each fault under way, by the fault as the plan has it, oldest first.
  const ids = new Map<string, number[]>();
  ctx.faults.on((fault, phase) => {
    const key = JSON.stringify(fault);
    const under = ids.get(key) ?? [];
    if (phase === 'begin') {
      ids.set(key, [...under, plant.beginFault(railwayFaultOf(fault))]);
      return;
    }
    const [id, ...rest] = under;
    if (id === undefined) return;
    ids.set(key, rest);
    plant.endFault(id);
  });
  return { world, now: () => scheduler.now(), config };
}
