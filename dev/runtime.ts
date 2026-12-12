// A running sim for the dev view: the plant and the areas on one actor system, on a scheduler
// that runs time faster than its base. In the browser the base is the real clock; a test hands
// in a ManualScheduler.
import { createActorSystem, silentLogger, type Scheduler } from '@kylewillett/troupe';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import {
  createSim,
  scaledScheduler,
  type AreaId,
  type AreaStatus,
  type InterlockingMsg,
  type Layout,
  type RouteId,
  type RouteReply,
  type ScaledScheduler,
  type Sim,
} from 'signal-box';

export interface Runtime {
  readonly sim: Sim;
  readonly scheduler: ScaledScheduler;
  /** The scheduler's time when the sim started, so the view can count from there. */
  readonly startedAt: number;
  /** Asks an area to set or cancel a route. */
  readonly request: (
    type: 'setRoute' | 'cancelRoute',
    area: AreaId,
    route: RouteId,
  ) => Promise<RouteReply>;
  /** Every area's status, by area id. An area that doesn't answer, such as one restarting, is left out. */
  statuses(): Promise<Record<AreaId, AreaStatus>>;
  /** Stops the plant and the actor system. */
  stop(): Promise<void>;
}

export function startRuntime(
  layout: Layout,
  base: Scheduler,
  speed: number,
  random: () => number,
): Runtime {
  const scheduler = scaledScheduler(base, speed);
  const system = createActorSystem({
    name: 'dev',
    scheduler,
    random,
    logger: silentLogger,
    askTimeoutMs: 2_000,
  });
  const sim = createSim({
    layout,
    system,
    scheduler,
    random,
    persistence: inMemoryPersistence({ clock: () => scheduler.now() }),
  });
  const areaRef = (area: AreaId) => {
    const ref = sim.areas[area];
    if (ref === undefined) throw new RangeError(`No area ${area}`);
    return ref;
  };
  return {
    sim,
    scheduler,
    startedAt: scheduler.now(),
    request: (type, area, route) =>
      areaRef(area).ask<RouteReply>((replyTo): InterlockingMsg => ({ type, route, replyTo })),
    async statuses() {
      const answers = await Promise.allSettled(
        layout.areas.map((a) =>
          areaRef(a.id).ask<AreaStatus>((replyTo) => ({ type: 'status', replyTo })),
        ),
      );
      const out: Record<AreaId, AreaStatus> = {};
      for (const answer of answers) {
        if (answer.status === 'fulfilled') out[answer.value.area] = answer.value;
      }
      return out;
    },
    async stop() {
      sim.plant.stop();
      await system.terminate();
    },
  };
}
