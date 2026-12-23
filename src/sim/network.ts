// The railway as a Troupe cluster in one process (decision 0015): the world, with the plant, and
// its member, hosting each area's field and each train's cab and radio, and three nodes hosting the
// areas, the trains' computers and the dispatcher, each set up by the code in members.ts that
// milestone 4's scenario runs too (decision 0018). Every system shares one scheduler, one
// in-memory network, one shard store and one journal. Each node reaches the store and the journal
// through a gate, so a killed node can't reach either, as a dead process can't.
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
import { dispatcher, type DispatcherMsg } from '../dispatcher/index.js';
import type { FieldMsg } from '../field/index.js';
import { interlocking, type InterlockingMsg } from '../interlocking/index.js';
import type { Layout } from '../layout/index.js';
import {
  fieldActor,
  type Plant,
  type PlantOptions,
  type RadioActorOptions,
} from '../plant/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import type { TrainMsg } from '../train/index.js';
import {
  DEFAULT_WAKE_MS,
  nodeSetup,
  PLANT_MEMBER,
  plantMemberSetup,
  type RailwayConfig,
} from './members.js';
import {
  checkTrainParts,
  type AreaSimOptions,
  type DispatcherSimOptions,
  type TrainSimOptions,
} from './options.js';
import { createWorld } from './world.js';

/** The nodes, unless the options name others. */
export const DEFAULT_NODES: readonly string[] = ['node-1', 'node-2', 'node-3'];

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
   * The clock each member reads, by its name and which start of it this is, from 1: a view of
   * `scheduler` that may read ahead of it or behind, as `offsetScheduler` gives, since a process
   * reads a clock of its own. The plant steps on its member's. The network between members, the
   * shard store and so its leases stay on `scheduler`, as Postgres keeps leases by its own clock.
   * Default `scheduler` for every member.
   */
  readonly clockOf?: (member: string, start: number) => Scheduler;
  /**
   * A random stream for each name: `railway` for the plant, `plant` for its member's system, a
   * node's name for its first start, and `<name>.<n>` for its nth start after that. In tests, a
   * `seededRandom` per name, so the run repeats (decision 0003).
   */
  readonly random: (stream: string) => () => number;
  /** The journal every area and the dispatcher keep, shared by every node, as nodes share Postgres. */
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
  readonly interlocking?: AreaSimOptions;
  /** Options for each train's radio. */
  readonly radio?: RadioActorOptions;
  /**
   * Options for each train's computer. Its `holdMs` is the plant's cab hold plus two of its ticks.
   */
  readonly train?: TrainSimOptions;
  /**
   * A timetable to run, as `loadTimetable` gives it. With one, once the cluster is up, the network
   * starts the dispatcher and places each train as its first working starts.
   */
  readonly timetable?: TimetablePlan;
  /** Options for the dispatcher. */
  readonly dispatcher?: DispatcherSimOptions;
  /**
   * How often the network wakes the computer of every cab train on the railway, and the
   * dispatcher, in ms of the plant's time. A wake starts an entity that isn't running, and does
   * nothing to one that is, so it's sent again in case one is lost. Default 5,000.
   */
  readonly wakeMs?: number;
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
  /** Each cab train's computer, by train, reached through the plant's member. */
  readonly trains: EntityType<TrainMsg>;
  /** The dispatcher, entity `main`, reached through the plant's member. Null without a timetable. */
  readonly dispatcher: ActorRef<DispatcherMsg> | null;
  /**
   * When the timetable's time 0 is on the plant's clock, in ms: the moment the cluster came up.
   * Null until then, or without a timetable.
   */
  timetableStartsAt(): number | null;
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

/** What `createNetwork` checks of its options, and what it reads from them. */
interface Checked {
  readonly names: readonly string[];
  /** What every member is set up with. */
  readonly config: RailwayConfig;
}

/** What every member is set up with, from the network's options once they're checked. */
function configOf(options: NetworkOptions, holdMs: number, wakeMs: number): RailwayConfig {
  const o = options;
  return {
    layout: o.layout,
    holdMs,
    wakeMs,
    ...(o.timetable === undefined ? {} : { timetable: o.timetable }),
    ...(o.field === undefined ? {} : { field: o.field }),
    ...(o.interlocking === undefined ? {} : { interlocking: o.interlocking }),
    ...(o.radio === undefined ? {} : { radio: o.radio }),
    ...(o.train === undefined ? {} : { train: o.train }),
    ...(o.dispatcher === undefined ? {} : { dispatcher: o.dispatcher }),
  };
}

/** A ref that drops everything, to make a definition only to check its options. */
const placeholder = <M>() => ({ tell: () => undefined }) as unknown as ActorRef<M>;

/**
 * Checks every option, so invalid ones throw before anything starts: the nodes' names, `wakeMs`,
 * and each definition's own options, by making one with refs that drop everything. The world has
 * checked the timetable's layout.
 */
function checkNetwork(options: NetworkOptions, plant: Plant): Checked {
  const { layout, persistence, timetable: plan } = options;
  const names = options.nodes ?? DEFAULT_NODES;
  if (names.length === 0) throw new RangeError('A network needs at least one node');
  if (new Set(names).size !== names.length || names.includes(PLANT_MEMBER)) {
    throw new RangeError(
      `Node names must be unique and not ${PLANT_MEMBER}, got ${names.join(', ')}`,
    );
  }
  const wakeMs = options.wakeMs ?? DEFAULT_WAKE_MS;
  if (!Number.isSafeInteger(wakeMs) || wakeMs <= 0) {
    throw new RangeError(`wakeMs must be a positive whole number of ms, got ${String(wakeMs)}`);
  }
  fieldActor(plant, options.field ?? {});
  const holdMs = checkTrainParts(plant, options);
  const areas = Object.fromEntries(layout.areas.map((a) => [a.id, placeholder<InterlockingMsg>()]));
  for (const area of layout.areas) {
    interlocking({
      ...options.interlocking,
      layout,
      area: area.id,
      field: placeholder<FieldMsg>(),
      persistence,
      neighbours: areas,
    });
  }
  if (plan !== undefined) {
    dispatcher({
      ...options.dispatcher,
      plan,
      persistence,
      areas,
      trains: () => placeholder<TrainMsg>(),
    });
  }
  return { names, config: configOf(options, holdMs, wakeMs) };
}

/**
 * Makes the plant, its member and the nodes, and joins them into one cluster. Returns at once:
 * `whenUp` says when they're all in. With a timetable, the dispatcher starts then, and trains are
 * placed from then on.
 * @throws RangeError for invalid plant, field, interlocking, radio, train or dispatcher options, a
 * `wakeMs` that isn't a positive whole number, a timetable on another layout, or node names that
 * are empty, repeated, or the plant member's.
 */
export function createNetwork(options: NetworkOptions): Network {
  const { layout, scheduler, random, persistence } = options;
  const clockOf = options.clockOf ?? (() => scheduler);
  const plantClock = clockOf(PLANT_MEMBER, 1);
  const world = createWorld({
    layout,
    scheduler: plantClock,
    random: random('railway'),
    ...(options.plant === undefined ? {} : { plant: options.plant }),
    ...(options.timetable === undefined ? {} : { timetable: options.timetable }),
  });
  const { plant } = world;
  const { names, config } = checkNetwork(options, plant);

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
  const systemFor = (name: string, stream: string, clock: Scheduler): ActorSystem =>
    createActorSystem({
      name,
      scheduler: clock,
      random: random(stream),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });

  // The plant's member, the first seed, never killed here.
  const plantSystem = systemFor(PLANT_MEMBER, PLANT_MEMBER, plantClock);
  const plantMember = join(plantSystem, PLANT_MEMBER, store);
  const member = plantMemberSetup({ cluster: plantMember, world, config });

  const nodes = new Map<string, NodeState>();
  const start = (name: string, starts: number): NodeState => {
    const state = { alive: true, starts } as NodeState;
    const dead = (): boolean => !state.alive;
    const stream = starts === 1 ? name : `${name}.${String(starts)}`;
    state.system = systemFor(name, stream, clockOf(name, starts));
    state.cluster = join(state.system, name, gated(store, dead, `${name}'s shard store`));
    const gatedPersistence: Persistence = {
      journal: gated(persistence.journal, dead, `${name}'s journal`),
      ...(persistence.snapshots === undefined
        ? {}
        : { snapshots: gated(persistence.snapshots, dead, `${name}'s snapshots`) }),
    };
    nodeSetup({
      cluster: state.cluster,
      node: name,
      persistence: gatedPersistence,
      startsAt: () => world.timetableStartsAt(),
      config,
    });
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

  const whenUp = Promise.all([
    plantMember.whenUp,
    ...[...nodes.values()].map((n) => n.cluster.whenUp),
  ]).then(() => undefined);

  // The timetable's time 0 is the moment every member is in.
  quietly(
    whenUp.then(() => {
      world.startTimetable(Math.ceil(plantClock.now()));
    }),
  );

  return {
    layout,
    plant,
    plantMember,
    store,
    fields: member.fields,
    areas: member.areas,
    trains: member.trains,
    dispatcher: member.dispatcher,
    timetableStartsAt: () => world.timetableStartsAt(),
    names,
    node(name) {
      const { system, cluster, alive, starts } = known(name);
      return { name, system, cluster, alive, starts };
    },
    members: () => plantMember.members(),
    whenUp,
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
      member.stop();
      world.stopTimetable();
      const live = [...nodes.values()].filter((n) => n.alive);
      await Promise.all([...live.map((n) => n.system.terminate()), plantSystem.terminate()]);
      world.stop();
    },
  };
}
