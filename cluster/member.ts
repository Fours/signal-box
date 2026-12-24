// One incarnation of a process in the cluster: an actor system on the shared clock, joined over TCP
// and Postgres. What it hosts is set up by the caller, before it's in.
import { createActorSystem, type ActorSystem, type Scheduler } from '@kylewillett/troupe';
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

/** Joins the cluster. Returns at once: `whenUp` says when it's in. */
export function joinAs(options: MemberOptions): { system: ActorSystem; cluster: Cluster } {
  const { env, scheduler, database, log, onDowned } = options;
  // Its chance is the host's own, since its uid is drawn from it and must be new on every start.
  const system = createActorSystem({ name: CLUSTER, scheduler, logger: log.logger });
  log.follow(system);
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
  return { system, cluster };
}
