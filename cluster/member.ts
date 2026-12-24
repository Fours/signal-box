// One incarnation of a process in the cluster: an actor system on the shared clock, joined over TCP
// and Postgres. What it hosts is set up by the caller, before it's in. With a port for it, the
// incarnation serves its own Backstage.
import { createActorSystem, type Scheduler } from '@kylewillett/troupe';
import { serveBackstage } from '@kylewillett/troupe/backstage/server';
import { joinCluster, type Cluster, type ClusterOptions } from '@kylewillett/troupe/cluster';
import { tcpTransport } from '@kylewillett/troupe/cluster/tcp';
import type { Database } from './database.ts';
import type { MemberEnv } from './env.ts';
import type { Log } from './log.ts';

/** The cluster's name, as `createNetwork` has it. */
const CLUSTER = 'signal-box';

export interface MemberOptions {
  readonly env: MemberEnv;
  readonly scheduler: Scheduler;
  readonly database: Database;
  readonly log: Log;
  /**
   * Called once, if this incarnation is downed, by itself or by another member. It has left already,
   * and can only come back as a new incarnation (Troupe's 0028 and 0042).
   */
  readonly onDowned: () => void;
}

export interface Member {
  readonly cluster: Cluster;
  /** Leaves the cluster, handing over every shard first (Troupe's 0030), and frees its ports. */
  readonly end: () => Promise<void>;
}

/** Joins the cluster. Returns at once: `whenUp` says when it's in. */
export function joinAs(options: MemberOptions): Member {
  const { env, scheduler, database, log, onDowned } = options;
  // Its chance is the host's own, since its uid is drawn from it and must be new on every start.
  const system = createActorSystem({ name: CLUSTER, scheduler, logger: log.logger });
  log.follow(system);
  // Before the cluster, so its history has every member and shard from the first. The railway
  // doesn't stop for want of its inspector: a port that's taken is logged.
  const backstage =
    env.backstage === undefined
      ? Promise.resolve(undefined)
      : serveBackstage(system, env.backstage).catch((error: unknown) => {
          log.logger.error("couldn't serve Backstage", { error });
          return undefined;
        });
  const cluster = joinCluster(system, {
    name: CLUSTER,
    transport: tcpTransport({
      port: env.port,
      host: env.host,
      advertise: env.advertise,
      secret: env.secret,
    }),
    seeds: env.seeds,
    shards: database.shards,
    ...(env.timings as Partial<ClusterOptions>),
  });
  const { address, uid } = cluster.self;
  let downed = false;
  const down = (): void => {
    if (downed) return;
    downed = true;
    log.emit('downed', { address, uid });
    onDowned();
  };
  system.events.subscribe((event) => {
    if (event.type === 'memberDown' && event.address === address && event.uid === uid) down();
  });
  let ended: Promise<void> | undefined;
  const end = (): Promise<void> =>
    (ended ??= (async () => {
      await system.terminate();
      await (await backstage)?.close();
    })());
  return { cluster, end };
}
