// The railway's world in a Rehearsal run: the plant and the timetable's placing of trains, built
// once per run on simulation time, which outlives every fault to the members (decision 0018). It
// notes every entry of the plant's record into the run's history as the plant writes it, so the
// invariants judge on the plant's record and nothing else (decision 0001).
import type { WorldContext } from '@kylewillett/troupe/rehearsal';
import type { Layout } from '../layout/index.js';
import {
  checkTrainParts,
  createWorld,
  DEFAULT_WAKE_MS,
  type RailwayConfig,
  type World,
} from '../sim/index.js';
import type { TimetablePlan } from '../timetable/index.js';

/** The name of the notes that carry the plant's record. */
export const PLANT_NOTE = 'plant';

export interface RailwayWorldOptions {
  readonly layout: Layout;
  /** The timetable to run, once through, as `loadTimetable` gives it, on the same layout. */
  readonly timetable: TimetablePlan;
}

/** What every incarnation's setup gets: the world, the time it runs on, and the members' config. */
export interface RailwayWorld {
  readonly world: World;
  /** Simulation time, in ms, which never drifts or pauses. */
  readonly now: () => number;
  /** What every member is set up with, as `createNetwork` sets it up with its defaults. */
  readonly config: RailwayConfig;
}

/**
 * Builds the run's world from Rehearsal's world context: the plant on simulation time, drawing
 * from the world's own stream, and a note of each entry of its record after every tick.
 * @throws RangeError for a timetable on another layout.
 */
export function railwayWorld(ctx: WorldContext, options: RailwayWorldOptions): RailwayWorld {
  const { layout, timetable } = options;
  const { scheduler, chance, note } = ctx;
  const world = createWorld({ layout, scheduler, random: chance.next, timetable });
  const { plant } = world;
  const config: RailwayConfig = {
    layout,
    timetable,
    holdMs: checkTrainParts(plant, {}),
    wakeMs: DEFAULT_WAKE_MS,
  };
  // Added before any member's, so a tick's changes are noted before anything acts on them.
  let noted = 0;
  plant.field.onTick(() => {
    const { record } = plant;
    for (const entry of record.slice(noted)) note(PLANT_NOTE, entry);
    noted = record.length;
  });
  return { world, now: () => scheduler.now(), config };
}
