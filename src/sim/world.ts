// The railway's world: the plant, stepped on the scheduler it's handed, and the timetable's trains
// put on it. It knows nothing of the cluster. The demo builds it in `createNetwork`, and
// milestone 4's scenario builds it in Rehearsal's world, on simulation time, so the plant outlives
// every fault to the members (decision 0018).
import type { Scheduler } from '@kylewillett/troupe';
import type { Layout } from '../layout/index.js';
import { createPlant, type Plant, type PlantOptions } from '../plant/index.js';
import type { TimetablePlan, TimetableTrainId } from '../timetable/index.js';
import { placeTimetabledTrains } from './entering.js';

export interface WorldOptions {
  readonly layout: Layout;
  /** The scheduler the plant steps on. */
  readonly scheduler: Scheduler;
  /** The plant's random stream (decision 0003). */
  readonly random: () => number;
  /** Options for the plant. */
  readonly plant?: Omit<PlantOptions, 'layout' | 'scheduler' | 'random'>;
  /** A timetable to run, as `loadTimetable` gives it, on the same layout. */
  readonly timetable?: TimetablePlan;
}

export interface World {
  readonly layout: Layout;
  readonly plant: Plant;
  /** The timetable it runs, if any. */
  readonly timetable: TimetablePlan | undefined;
  /**
   * Starts the timetable, with its time 0 at `startsAt` on the plant's clock: calls each
   * `onTimetableStarted` listener, then places each train as its first working starts, calling
   * each `onTrainPlaced` listener as it does. Does nothing without a timetable.
   * @throws Error if the timetable has started already.
   */
  startTimetable(startsAt: number): void;
  /** When the timetable's time 0 is on the plant's clock, in ms. Null until it starts. */
  timetableStartsAt(): number | null;
  /**
   * Calls `listener` once the timetable starts.
   * @returns A function that stops the calls.
   */
  onTimetableStarted(listener: (startsAt: number) => void): () => void;
  /**
   * Calls `listener` with each train the timetable places, as it's placed.
   * @returns A function that stops the calls.
   */
  onTrainPlaced(listener: (train: TimetableTrainId) => void): () => void;
  /** Stops placing trains still to enter. The plant steps on. */
  stopTimetable(): void;
  /** Stops placing trains, and stops the plant. */
  stop(): void;
}

/** Calls every listener in a set, in the order they were added. */
function listeners<T>() {
  const all = new Set<(value: T) => void>();
  return {
    add(listener: (value: T) => void): () => void {
      // Wrapped, so the same function added twice is called twice and removed once each.
      const own = (value: T): void => {
        listener(value);
      };
      all.add(own);
      return () => {
        all.delete(own);
      };
    },
    call(value: T): void {
      for (const listener of [...all]) listener(value);
    },
  };
}

/**
 * Makes the plant, and the timetable's placing of trains, which waits for `startTimetable`.
 * @throws RangeError for invalid plant options, or a timetable on another layout.
 */
export function createWorld(options: WorldOptions): World {
  const { layout, scheduler, random, timetable } = options;
  const plant = createPlant({ ...options.plant, layout, scheduler, random });
  if (timetable !== undefined && timetable.layout.id !== layout.id) {
    throw new RangeError(`The timetable runs on layout ${timetable.layout.id}, not ${layout.id}`);
  }
  const started = listeners<number>();
  const placed = listeners<TimetableTrainId>();
  let startsAt: number | null = null;
  let stopPlacing = (): void => undefined;
  return {
    layout,
    plant,
    timetable,
    startTimetable(at) {
      if (startsAt !== null) throw new Error('The timetable has started already');
      if (timetable === undefined) return;
      startsAt = at;
      started.call(at);
      stopPlacing = placeTimetabledTrains(
        plant,
        timetable,
        (train) => {
          placed.call(train);
        },
        at,
      );
    },
    timetableStartsAt: () => startsAt,
    onTimetableStarted: (listener) => started.add(listener),
    onTrainPlaced: (listener) => placed.add(listener),
    stopTimetable() {
      stopPlacing();
    },
    stop() {
      stopPlacing();
      plant.stop();
    },
  };
}
