// The railway as a cluster in one process, for the network's tests: createNetwork on a
// ManualScheduler, driven by the loop, with membership and leases a tenth of Troupe's defaults,
// as Troupe's and Steadfast's own tests use.
import { silentLogger, type ActorRef, type SystemEvent } from '@kylewillett/troupe';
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
import type { Layout } from '../../src/layout/index.js';
import {
  createNetwork,
  manualLoop,
  type ClusterTimings,
  type NetworkOptions,
} from '../../src/sim/index.js';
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
  Omit<NetworkOptions, 'layout' | 'scheduler' | 'persistence'>
>;

/** A network on the double junction, or `layout`, once every member is up. */
export async function networkSetup(
  layout: Layout = builtIn('double-junction'),
  options: NetworkSetupOptions = {},
) {
  const scheduler = new ManualScheduler();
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
