// The railway as a Troupe cluster in one process (decision 0015): the plant on a member of its
// own, hosting each area's field, and three nodes hosting the areas. Every system shares one
// scheduler, one in-memory network, one shard store and one journal. Each node reaches the store
// and the journal through a gate, so a killed node can't reach either, as a dead process can't.
// The only other place, beside createSim, where the plant and the control system are wired
// together (decision 0001).
import {
  createActorSystem,
  type ActorRef,
  type ActorSystem,
  type Logger,
  type Scheduler,
} from '@kylewillett/troupe';
import {
  inMemoryNetwork,
  inMemoryShardStore,
  joinCluster,
  type Cluster,
  type ClusterOptions,
  type EntityType,
  type Member,
  type ShardStore,
} from '@kylewillett/troupe/cluster';
import type { Persistence } from '@kylewillett/troupe/persistence';
import type { FieldMsg } from '../field/index.js';
import {
  interlocking,
  type InterlockingMsg,
  type InterlockingOptions,
} from '../interlocking/index.js';
import type { AreaId, Layout } from '../layout/index.js';
import { createPlant, fieldActor, type Plant, type PlantOptions } from '../plant/index.js';

/** The plant's member: its system's name, and its address. Never killed. */
export const PLANT_MEMBER = 'plant';
/** The nodes, unless the options name others. */
export const DEFAULT_NODES: readonly string[] = ['node-1', 'node-2', 'node-3'];
/** How many shards `field` and `area` are each spread over. */
export const NETWORK_SHARD_COUNT = 12;

/** Membership and lease timings, every node the same. Troupe's defaults unless given. */
export type ClusterTimings = Pick<
  ClusterOptions,
  'heartbeatMs' | 'unreachableAfterMs' | 'downAfterMs' | 'seedTimeoutMs' | 'leases'
>;

export interface NetworkOptions {
  readonly layout: Layout;
  /** The one scheduler every system and the plant run on. In tests, a `ManualScheduler`. */
  readonly scheduler: Scheduler;
  /**
   * A random stream for each name: `railway` for the plant, `plant` for its member's system, a
   * node's name for its first start, and `<name>.<n>` for its nth start after that. In tests, a
   * `seededRandom` per name, so the run repeats (decision 0003).
   */
  readonly random: (stream: string) => () => number;
  /** The journal every area keeps, shared by every node, as nodes share Postgres. */
  readonly persistence: Persistence;
  /** The nodes' names, which are their addresses too. Default `node-1` to `node-3`. */
  readonly nodes?: readonly string[];
  /** Where every system logs. Default Troupe's. */
  readonly logger?: Logger;
  /** How long a frame takes between members, in ms. Default 1. */
  readonly latencyMs?: number;
  readonly cluster?: ClusterTimings;
  /** Options for the plant. */
  readonly plant?: Omit<PlantOptions, 'layout' | 'scheduler' | 'random'>;
  /** Options for each area's field. */
  readonly field?: { readonly cycleMs?: number };
  /** Options for the areas. */
  readonly interlocking?: Pick<
    InterlockingOptions,
    | 'cycleMs'
    | 'approachReleaseMs'
    | 'overlapReleaseMs'
    | 'staleAfterMs'
    | 'snapshotEvery'
    | 'fringeTimeoutMs'
    | 'ttlMs'
    | 'slowestBraking'
  >;
}

/** One node, as the network has it. */
export interface NetworkNode {
  readonly name: string;
  /** Its current start's system and place in the cluster. */
  readonly system: ActorSystem;
  readonly cluster: Cluster;
  /** Whether this start of it is alive: false once it's killed. */
  readonly alive: boolean;
  /** How many times it has started, from 1. */
  readonly starts: number;
}

export interface Network {
  readonly layout: Layout;
  readonly plant: Plant;
  /** The plant's member: its system hosts every area's field, and nothing of the control system. */
  readonly plantMember: Cluster;
  /** The shard store every member shares, never cut off, for tests to read. */
  readonly store: ShardStore;
  /** Each area's field, reached through the plant's member. */
  readonly fields: EntityType<FieldMsg>;
  /** Each area, reached through the plant's member, so it's reachable whatever node dies. */
  readonly areas: EntityType<InterlockingMsg>;
  /** The nodes' names, in order. */
  readonly names: readonly string[];
  /**
   * A node's current start.
   * @throws RangeError for a node the network doesn't have.
   */
  node(name: string): NetworkNode;
  /** The members as the plant's member sees them. */
  members(): readonly Member[];
  /** Resolves once the plant's member and every node is in the cluster. */
  readonly whenUp: Promise<void>;
  /**
   * Kills a node as `kill -9` would: no goodbye, no shard store and no journal from that moment,
   * and its connections drop. Its shards move once their leases run out. Killing a dead node does
   * nothing.
   * @throws RangeError for a node the network doesn't have.
   */
  killNode(name: string): void;
  /**
   * Starts a killed node again, on a fresh system at the same address, and resolves once it's in
   * the cluster.
   * @throws RangeError for a node the network doesn't have.
   * @throws Error if the node is alive.
   */
  startNode(name: string): Promise<void>;
  /**
   * Terminates every live system, gracefully, and stops the plant. Runs on the scheduler's
   * timers, so on a manual one, advance time until it resolves.
   */
  shutdown(): Promise<void>;
}

/** A store, or a journal, whose every call rejects once `dead()` holds, as a dead process's would. */
function gated<T extends object>(inner: T, dead: () => boolean, what: string): T {
  return new Proxy(inner, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (dead()) return Promise.reject(new Error(`${what}: the node is dead`));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

/** Swallows a promise's rejection, so one nobody waits for isn't unhandled. */
function quietly(promise: Promise<unknown>): void {
  promise.catch(() => undefined);
}

interface NodeState {
  system: ActorSystem;
  cluster: Cluster;
  alive: boolean;
  starts: number;
}

/**
 * Makes the plant, its member and the nodes, and joins them into one cluster. Returns at once:
 * `whenUp` says when they're all in.
 * @throws RangeError for invalid plant, field or interlocking options, or node names that are
 * empty, repeated, or the plant member's.
 */
export function createNetwork(options: NetworkOptions): Network {
  const { layout, scheduler, random, persistence } = options;
  const names = options.nodes ?? DEFAULT_NODES;
  if (names.length === 0) throw new RangeError('A network needs at least one node');
  if (new Set(names).size !== names.length || names.includes(PLANT_MEMBER)) {
    throw new RangeError(
      `Node names must be unique and not ${PLANT_MEMBER}, got ${names.join(', ')}`,
    );
  }
  const plant = createPlant({ ...options.plant, layout, scheduler, random: random('railway') });
  const fieldOptions = options.field ?? {};
  const areaOptions = options.interlocking ?? {};
  // Checked once, here, so invalid options throw before anything starts.
  fieldActor(plant, fieldOptions);
  const placeholder = <M>() => ({ tell: () => undefined }) as unknown as ActorRef<M>;
  /** Each area of the layout, reached through `to`. */
  const everyArea = (to: (area: AreaId) => ActorRef<InterlockingMsg>) =>
    Object.fromEntries(layout.areas.map((a) => [a.id, to(a.id)]));
  for (const area of layout.areas) {
    interlocking({
      ...areaOptions,
      layout,
      area: area.id,
      field: placeholder<FieldMsg>(),
      persistence,
      neighbours: everyArea(() => placeholder<InterlockingMsg>()),
    });
  }

  const network = inMemoryNetwork({ scheduler, latencyMs: options.latencyMs ?? 1 });
  const store = inMemoryShardStore({ clock: () => scheduler.now() });
  const seeds = [PLANT_MEMBER, ...names];
  const join = (system: ActorSystem, address: string, shards: ShardStore): Cluster =>
    joinCluster(system, {
      ...options.cluster,
      name: 'signal-box',
      transport: network.transport(address),
      seeds,
      shards,
    });
  const systemFor = (name: string, stream: string): ActorSystem =>
    createActorSystem({
      name,
      scheduler,
      random: random(stream),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });

  /** The field: one per area, on the plant's member only. */
  const fieldType = (cluster: Cluster, host: boolean): EntityType<FieldMsg> =>
    cluster.sharding.init({
      type: 'field',
      entity: (area: AreaId) => fieldActor(plant, { ...fieldOptions, area }),
      shardCount: NETWORK_SHARD_COUNT,
      host,
    });

  /** The areas: hosted by the nodes, each made knowing the node it runs on. */
  const areaType = (
    cluster: Cluster,
    host: boolean,
    node: string,
    gatedPersistence: Persistence,
  ): EntityType<InterlockingMsg> => {
    const fields = host ? fieldType(cluster, false) : undefined;
    const areas: EntityType<InterlockingMsg> = cluster.sharding.init({
      type: 'area',
      entity: (area: AreaId) =>
        interlocking({
          ...areaOptions,
          layout,
          area,
          field: (fields as EntityType<FieldMsg>).ref(area),
          ref: areas.ref(area),
          neighbours: everyArea((n) => areas.ref(n)),
          node,
          persistence: gatedPersistence,
        }),
      shardCount: NETWORK_SHARD_COUNT,
      host,
      ...(host ? { remember: true } : {}),
    });
    return areas;
  };

  // The plant's member: hosts the fields, and reaches the areas, since each subscribes to its
  // field with its own entity ref, which only a member that knows the type can decode.
  const plantSystem = systemFor(PLANT_MEMBER, PLANT_MEMBER);
  const plantMember = join(plantSystem, PLANT_MEMBER, store);
  const fields = fieldType(plantMember, true);
  const areas = areaType(plantMember, false, PLANT_MEMBER, persistence);

  const nodes = new Map<string, NodeState>();
  const start = (name: string, starts: number): NodeState => {
    const state = { alive: true, starts } as NodeState;
    const dead = (): boolean => !state.alive;
    state.system = systemFor(name, starts === 1 ? name : `${name}.${String(starts)}`);
    state.cluster = join(state.system, name, gated(store, dead, `${name}'s shard store`));
    const gatedPersistence: Persistence = {
      journal: gated(persistence.journal, dead, `${name}'s journal`),
      ...(persistence.snapshots === undefined
        ? {}
        : { snapshots: gated(persistence.snapshots, dead, `${name}'s snapshots`) }),
    };
    areaType(state.cluster, true, name, gatedPersistence);
    quietly(state.cluster.whenUp);
    nodes.set(name, state);
    return state;
  };
  for (const name of names) start(name, 1);

  const known = (name: string): NodeState => {
    const state = nodes.get(name);
    if (state === undefined) throw new RangeError(`The network has no node ${name}`);
    return state;
  };

  return {
    layout,
    plant,
    plantMember,
    store,
    fields,
    areas,
    names,
    node(name) {
      const { system, cluster, alive, starts } = known(name);
      return { name, system, cluster, alive, starts };
    },
    members: () => plantMember.members(),
    whenUp: Promise.all([
      plantMember.whenUp,
      ...[...nodes.values()].map((n) => n.cluster.whenUp),
    ]).then(() => undefined),
    killNode(name) {
      const state = known(name);
      if (!state.alive) return;
      state.alive = false;
      network.kill(name);
      // What's left of it in this process stops, and reaches nothing, as the process can't.
      quietly(state.system.terminate());
    },
    async startNode(name) {
      const state = known(name);
      if (state.alive) throw new Error(`Node ${name} is alive`);
      await start(name, state.starts + 1).cluster.whenUp;
    },
    async shutdown() {
      const live = [...nodes.values()].filter((n) => n.alive);
      await Promise.all([...live.map((n) => n.system.terminate()), plantSystem.terminate()]);
      plant.stop();
    },
  };
}
