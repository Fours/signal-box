// A running network for the dev view: a timetable on the plant's member and three nodes of a
// Troupe cluster, in the page, on a scheduler that runs time faster than its base. Membership and
// leases are Troupe's defaults (the spec's "The cluster in one process"). In the browser the base
// is the real clock; a test hands in a ManualScheduler.
import { silentLogger, type ActorRef, type Scheduler } from '@kylewillett/troupe';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import {
  createNetwork,
  scaledScheduler,
  type AreaId,
  type AreaStatus,
  type DispatcherStatus,
  type InterlockingMsg,
  type Network,
  type RouteId,
  type RouteReply,
  type ScaledScheduler,
  type TimetablePlan,
  type TrainId,
  type TrainStatus,
} from 'signal-box';

/** How long the view waits for any entity to answer, in ms of the sim's time. */
const ASK_TIMEOUT_MS = 1_000;

/** What the view reads of the control system every refresh. One that doesn't answer is left out. */
export interface NetworkStatuses {
  readonly areas: Readonly<Record<AreaId, AreaStatus>>;
  /** The computer of each train on the railway. */
  readonly trains: Readonly<Record<TrainId, TrainStatus>>;
  readonly dispatcher: DispatcherStatus | null;
}

export interface NetworkRuntime {
  readonly net: Network;
  readonly scheduler: ScaledScheduler;
  /** The scheduler's time when the network started, so the view can count from there. */
  readonly startedAt: number;
  /** Asks an area to set or cancel a route, wherever it runs. */
  readonly request: (
    type: 'setRoute' | 'cancelRoute',
    area: AreaId,
    route: RouteId,
  ) => Promise<RouteReply>;
  statuses(): Promise<NetworkStatuses>;
  /** Turns the dispatcher on or off. */
  dispatch(on: boolean): void;
  /** Stops every system and the plant. */
  stop(): Promise<void>;
}

/** Asks `ref` for its status, giving null if it doesn't answer in time. */
async function statusOf<S>(ref: ActorRef<never>): Promise<S | null> {
  try {
    return await (ref as unknown as ActorRef<unknown>).ask<S>(
      (replyTo) => ({ type: 'status', replyTo }),
      { timeoutMs: ASK_TIMEOUT_MS },
    );
  } catch {
    return null;
  }
}

export function startNetworkRuntime(
  plan: TimetablePlan,
  base: Scheduler,
  speed: number,
  random: () => number,
): NetworkRuntime {
  const scheduler = scaledScheduler(base, speed);
  const net = createNetwork({
    layout: plan.layout,
    scheduler,
    // The dev view needn't repeat, so every system shares one stream.
    random: () => random,
    persistence: inMemoryPersistence({ clock: () => scheduler.now() }),
    logger: silentLogger,
    timetable: plan,
  });
  const startedAt = scheduler.now();
  return {
    net,
    scheduler,
    startedAt,
    request: (type, area, route) =>
      net.areas
        .ref(area)
        .ask<RouteReply>((replyTo): InterlockingMsg => ({ type, route, replyTo }), {
          timeoutMs: ASK_TIMEOUT_MS * 5,
        }),
    async statuses() {
      // Only trains on the railway: a computer asked for one that has gone would start again.
      const trainIds = Object.keys(net.plant.snapshot().trains);
      const [areas, trains, dispatcher] = await Promise.all([
        Promise.all(
          plan.layout.areas.map((a) => statusOf<AreaStatus>(net.areas.ref(a.id) as never)),
        ),
        Promise.all(trainIds.map((t) => statusOf<TrainStatus>(net.trains.ref(t) as never))),
        net.dispatcher === null
          ? null
          : statusOf<DispatcherStatus>(net.dispatcher as ActorRef<never>),
      ]);
      return {
        areas: Object.fromEntries(areas.flatMap((s) => (s === null ? [] : [[s.area, s]]))),
        trains: Object.fromEntries(trains.flatMap((s) => (s === null ? [] : [[s.train, s]]))),
        dispatcher,
      };
    },
    dispatch(on) {
      net.dispatcher?.tell({ type: on ? 'resume' : 'pause' });
    },
    stop: () => net.shutdown(),
  };
}
