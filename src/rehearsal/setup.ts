// What each incarnation of a member sets up in a Rehearsal run, by the code createNetwork runs too
// (decision 0018). The plant's member is a client that hosts the plant's types and fronts the
// world's plant through a view of its own, so a member that has ended never acts on the world. A
// node hosts the control system, on the run's database.
import type { SetupContext, SetupResult } from '@kylewillett/troupe/rehearsal';
import type { Plant } from '../plant/index.js';
import { nodeSetup, plantMemberSetup, type World } from '../sim/index.js';
import type { NodeInternals } from '../sim/planted.js';
import type { RailwayWorld } from './world.js';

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

/**
 * Sets up one incarnation. On the plant's member, a client: the plant's types on its own view of
 * the world, cut off as it ends, and the timetable started on simulation time the first time the
 * member is up, which is the timetable's time 0. On a node: the control system, journalled to the
 * run's database, with the bug the scenario planted, if any.
 */
export function railwaySetup(
  ctx: SetupContext<RailwayWorld>,
  internals: NodeInternals = {},
): SetupResult {
  const { world, now, config } = ctx.world;
  if (!ctx.client) {
    return nodeSetup(
      {
        cluster: ctx.cluster,
        node: ctx.node,
        persistence: ctx.db.persistence(),
        startsAt: () => world.timetableStartsAt(),
        config,
      },
      internals,
    ).types;
  }
  const view = incarnationView(world, (run) => {
    ctx.scheduler.runSoon(run);
  });
  const member = plantMemberSetup({ cluster: ctx.cluster, world: view.world, config });
  ctx.onEnd(() => {
    member.stop();
    view.end();
  });
  ctx.cluster.whenUp.then(
    () => {
      if (world.timetableStartsAt() === null) world.startTimetable(Math.ceil(now()));
    },
    // Never up: it exits, and its next incarnation starts the timetable instead.
    () => undefined,
  );
  return member.types;
}
