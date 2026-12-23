// One incarnation's view of the world. The railway outlives the plant's member: a member that's
// downed ends, and joins again as a new one on the same railway (decision 0015). Rehearsal gives each
// incarnation of its client a view of its own (decision 0018), and so does the plant's process on a
// real cluster (milestone 7), so a member that has ended never acts on the railway.
import type { Plant } from '../plant/index.js';
import type { World } from './world.js';

/** A world as one incarnation sees it, and how to cut it off from the world once it has ended. */
export interface IncarnationView {
  readonly world: World;
  /** Removes every listener added through the view. None is called after this. */
  end(): void;
}

/**
 * A view of the world for one incarnation: each listener added through it, on the plant's ticks,
 * the timetable's start or a train's placing, is called through `hop`, onto the incarnation's own
 * clock, and never once `end` is called. A downed client's process is paused for good, so its
 * actors never stop and never unhook what they added: the view does it for them. Reads and
 * commands go straight to the world.
 */
export function incarnationView(world: World, hop: (run: () => void) => void): IncarnationView {
  let ended = false;
  const stops = new Set<() => void>();
  const hooked =
    <T>(add: (listener: (value: T) => void) => () => void) =>
    (listener: (value: T) => void): (() => void) => {
      if (ended) return () => undefined;
      const stop = add((value) => {
        hop(() => {
          if (!ended) listener(value);
        });
      });
      const own = (): void => {
        stop();
        stops.delete(own);
      };
      stops.add(own);
      return own;
    };
  const plant: Plant = {
    ...world.plant,
    field: {
      ...world.plant.field,
      onTick: hooked((listener) => world.plant.field.onTick(listener)),
    },
  };
  return {
    world: {
      ...world,
      plant,
      onTimetableStarted: hooked((listener) => world.onTimetableStarted(listener)),
      onTrainPlaced: hooked((listener) => world.onTrainPlaced(listener)),
    },
    end() {
      ended = true;
      for (const stop of [...stops]) stop();
    },
  };
}
