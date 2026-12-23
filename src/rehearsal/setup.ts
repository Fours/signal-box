// What each incarnation of a member sets up in a Rehearsal run, by the code createNetwork runs too
// (decision 0018). The plant's member is a client that hosts the plant's types and fronts the
// world's plant through a view of its own, so a member that has ended never acts on the world. A
// node hosts the control system, on the run's database.
import type { SetupContext, SetupResult } from '@kylewillett/troupe/rehearsal';
import { incarnationView, nodeSetup, plantMemberSetup } from '../sim/index.js';
import type { NodeInternals } from '../sim/planted.js';
import type { RailwayWorld } from './world.js';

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
