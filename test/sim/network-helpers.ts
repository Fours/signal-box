// The railway as a cluster in one process, for the network's tests: createNetwork on a
// ManualScheduler, driven by the loop, with membership and leases a tenth of Troupe's defaults,
// as Troupe's and Steadfast's own tests use.
import { silentLogger, type ActorRef, type Scheduler, type SystemEvent } from '@kylewillett/troupe';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import type { Aspect } from '../../src/field/index.js';
import {
  areaStreamId,
  type AreaStatus,
  type InterlockingEvent,
  type InterlockingMsg,
  type RouteReply,
} from '../../src/interlocking/index.js';
import { dispatcherStreamId, type DispatcherEvent } from '../../src/dispatcher/index.js';
import type { Layout } from '../../src/layout/index.js';
import {
  createNetwork,
  manualLoop,
  type ClusterTimings,
  type NetworkOptions,
} from '../../src/sim/index.js';
import type { TimetablePlan } from '../../src/timetable/index.js';
import type { TrainStatus } from '../../src/train/index.js';
import { builtIn } from '../plant/helpers.js';

/** Membership and lease timings a tenth or so of Troupe's defaults. */
export const FAST: ClusterTimings = {
  heartbeatMs: 200,
  unreachableAfterMs: 1_000,
  downAfterMs: 1_000,
  seedTimeoutMs: 500,
  leases: { ttlMs: 2_000, renewMs: 500, marginMs: 500 },
};

/** A seed per stream name, so every system has its own and the run repeats. */
export function streamSeed(stream: string): number {
  let hash = 17;
  for (const char of stream) hash = (hash * 31 + char.charCodeAt(0)) % 2_147_483_647;
  return hash;
}

export type NetworkSetupOptions = Partial<
  Omit<NetworkOptions, 'layout' | 'scheduler' | 'persistence' | 'clockOf'>
> & {
  /** What the one scheduler reads as the network starts, in ms. Default 0. */
  readonly startTime?: number;
  /** The clock each member's start reads, made from the one scheduler. Default that scheduler. */
  readonly clockOf?: (scheduler: Scheduler, member: string, start: number) => Scheduler;
};

/** A network on the double junction, or `layout`, once every member is up. */
export async function networkSetup(
  layout: Layout = builtIn('double-junction'),
  { startTime = 0, clockOf, ...options }: NetworkSetupOptions = {},
) {
  const scheduler = new ManualScheduler({ startTime });
  const loop = manualLoop(scheduler, {
    turn: () => new Promise((resolve) => setImmediate(resolve)),
  });
  const persistence = inMemoryPersistence({ clock: () => scheduler.now() });
  const net = createNetwork({
    layout,
    scheduler,
    random: (stream) => seededRandom(streamSeed(stream)),
    persistence,
    logger: silentLogger,
    cluster: FAST,
    ...(clockOf === undefined
      ? {}
      : { clockOf: (member, start) => clockOf(scheduler, member, start) }),
    ...options,
  });
  await loop.until(net.whenUp, { maxMs: 30_000 });
  const areaId = layout.areas[0]?.id ?? '';
  const area = () => net.areas.ref(areaId);

  /** Asks the area, again every second while the ask times out, as across any failover. */
  const ask = async <R>(make: (replyTo: ActorRef<R>) => InterlockingMsg): Promise<R> => {
    for (let tries = 0; ; tries += 1) {
      try {
        return await loop.until(area().ask<R>(make, { timeoutMs: 1_000 }));
      } catch (error) {
        if (tries >= 30) throw error;
      }
    }
  };

  return {
    scheduler,
    loop,
    net,
    plant: net.plant,
    persistence,
    area,
    /** Moves virtual time to `ms`. */
    to: (ms: number) => loop.advanceTo(ms),
    status: () => ask<AreaStatus>((replyTo) => ({ type: 'status', replyTo })),
    /** Sets a route, trying again every 100 ms while the area is recovering. */
    async set(route: string): Promise<RouteReply> {
      for (;;) {
        const reply = await ask<RouteReply>((replyTo) => ({ type: 'setRoute', route, replyTo }));
        if (reply.ok || reply.refusal.reason !== 'recovering') return reply;
        await loop.advance(100);
      }
    },
    /** The area's journal, in order. */
    async events(): Promise<InterlockingEvent[]> {
      const stored = await persistence.journal.read(areaStreamId(layout, areaId), 1, 100_000);
      return stored.map((e) => e.event as InterlockingEvent);
    },
    /** Every system's events from now on, each with the system it came from. */
    watch(): { system: string; event: SystemEvent }[] {
      const seen: { system: string; event: SystemEvent }[] = [];
      const systems = [
        ['plant', net.plantMember.system] as const,
        ...net.names.map((name) => [name, net.node(name).system] as const),
      ];
      for (const [system, s] of systems) {
        s.events.subscribe((event) => seen.push({ system, event }), { messages: true });
      }
      return seen;
    },
    lamp: (signal: string): Aspect => net.plant.snapshot().signals[signal]?.lamp ?? 'danger',
    entries: <T extends string>(type: T) =>
      net.plant.record.filter((r): r is Extract<typeof r, { type: T }> => r.type === type),
    incidents: () => net.plant.record.filter((r) => r.type === 'incident'),
    shutdown: () => loop.until(net.shutdown(), { maxMs: 120_000 }),
  };
}

/**
 * A network running `plan` on three nodes, with ways to watch it: the dispatcher's journal, and
 * which node holds each area, train and the dispatcher, from what each says of itself.
 */
export async function timetableSetup(plan: TimetablePlan, options: NetworkSetupOptions = {}) {
  const t = await networkSetup(plan.layout, { ...options, timetable: plan });
  const startsAt = t.net.timetableStartsAt() ?? 0;
  const stream = dispatcherStreamId(plan);

  /** The dispatcher's journal, in order, with when each event was stored. */
  const stored = async () =>
    (await t.persistence.journal.read(stream, 1, 1_000_000)).map((e) => ({
      event: e.event as DispatcherEvent,
      at: e.timestamp,
    }));

  /** Every working ended in the dispatcher's journal, and every train gone from the plant. */
  const finished = async (): Promise<boolean> => {
    const ended = new Set(
      (await stored()).flatMap(({ event }) =>
        event.type === 'workingEnded' ? [event.working] : [],
      ),
    );
    return (
      [...plan.workings.keys()].every((h) => ended.has(h)) &&
      Object.keys(t.plant.snapshot().trains).length === 0
    );
  };

  /** Asks `ref`, giving null if no answer comes within a second. */
  const tryAsk = async <R>(
    ref: ActorRef<never>,
    make: (replyTo: ActorRef<R>) => unknown,
  ): Promise<R | null> => {
    try {
      const asking = (ref as unknown as ActorRef<unknown>).ask<R>(make, { timeoutMs: 1_000 });
      return await t.loop.until(asking);
    } catch {
      return null;
    }
  };

  /**
   * Which node holds each area, each train on the railway, and the dispatcher, as each says of
   * itself, or null for one that doesn't answer within a second.
   */
  const holders = async (): Promise<Record<string, string | null>> => {
    const asks: [string, ActorRef<never>][] = [
      ...plan.layout.areas.map((a) => [`area ${a.id}`, t.net.areas.ref(a.id)] as [string, never]),
      // Only trains on the railway: a computer asked for one that has gone would start again.
      ...Object.keys(t.plant.snapshot().trains).map(
        (id) => [`train ${id}`, t.net.trains.ref(id)] as [string, never],
      ),
      ['dispatcher', t.net.dispatcher as ActorRef<never>],
    ];
    const answers = await Promise.all(
      asks.map(async ([what, ref]) => {
        const status = await tryAsk<{ node: string | null }>(ref, (replyTo) => ({
          type: 'status',
          replyTo,
        }));
        return [what, status?.node ?? null] as const;
      }),
    );
    return Object.fromEntries(answers);
  };

  return {
    ...t,
    plan,
    startsAt,
    stored,
    finished,
    holders,
    /** A train's computer's status, or null if it doesn't answer within a second. */
    trainStatus: (train: string) =>
      tryAsk<TrainStatus>(t.net.trains.ref(train), (replyTo) => ({
        type: 'status',
        replyTo,
      })),
    /**
     * Advances `stepMs` at a time until the timetable has finished, and returns when the last
     * working ended, from its journal stamp.
     * @throws Error if it hasn't finished by `maxMs` on the scheduler's clock.
     */
    async runToEnd(maxMs = 7_200_000, stepMs = 10_000): Promise<number> {
      while (!(await finished())) {
        const now = t.scheduler.now();
        if (now >= maxMs) throw new Error(`The timetable hadn't finished at ${String(now)} ms`);
        await t.loop.advance(stepMs);
      }
      return Math.max(
        ...(await stored()).filter(({ event }) => event.type === 'workingEnded').map((e) => e.at),
      );
    },
  };
}
