// The railway as a Troupe cluster in one process (decision 0015): the plant on a member of its
// own, hosting each area's field and each train's cab and radio, and three nodes hosting the
// areas, the trains' computers and the dispatcher. Every system shares one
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
import { dispatcher, type DispatcherMsg } from '../dispatcher/index.js';
import type { CabMsg, FieldMsg, RadioMsg, TrainId } from '../field/index.js';
import { interlocking, type InterlockingMsg } from '../interlocking/index.js';
import type { AreaId, Layout } from '../layout/index.js';
import {
  cabActor,
  createPlant,
  fieldActor,
  radioActor,
  type Plant,
  type PlantOptions,
  type RadioActorOptions,
} from '../plant/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import { trainComputer, type TrainMsg } from '../train/index.js';
import { placeTimetabledTrains } from './entering.js';
import {
  checkTrainParts,
  type AreaSimOptions,
  type DispatcherSimOptions,
  type TrainSimOptions,
} from './options.js';

/** The plant's member: its system's name, and its address. Never killed. */
export const PLANT_MEMBER = 'plant';
/** The nodes, unless the options name others. */
export const DEFAULT_NODES: readonly string[] = ['node-1', 'node-2', 'node-3'];
/** How many shards each entity type is spread over. */
export const NETWORK_SHARD_COUNT = 12;
/** The dispatcher's entity id: one per cluster (decision 0014). */
export const DISPATCHER_ID = 'main';
/** How often the network wakes every cab train's computer and the dispatcher, in ms. */
export const DEFAULT_WAKE_MS = 5_000;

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
   * When the timetable's time 0 is on the scheduler's clock, in ms: the moment the cluster came up.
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
  readonly wakeMs: number;
  /** How long a computer may go without hearing its cab, in ms. */
  readonly holdMs: number;
}

/** A ref that drops everything, to make a definition only to check its options. */
const placeholder = <M>() => ({ tell: () => undefined }) as unknown as ActorRef<M>;

/**
 * Checks every option, so invalid ones throw before anything starts: the nodes' names, the
 * timetable's layout, `wakeMs`, and each definition's own options, by making one with refs that
 * drop everything.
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
  if (plan !== undefined && plan.layout.id !== layout.id) {
    throw new RangeError(`The timetable runs on layout ${plan.layout.id}, not ${layout.id}`);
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
      trains: Object.fromEntries([...plan.trains.keys()].map((t) => [t, placeholder<TrainMsg>()])),
    });
  }
  return { names, wakeMs, holdMs };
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
  const plan = options.timetable;
  const plant = createPlant({ ...options.plant, layout, scheduler, random: random('railway') });
  const { names, wakeMs, holdMs } = checkNetwork(options, plant);
  const fieldOptions = options.field ?? {};
  const areaOptions = options.interlocking ?? {};
  const radioOptions = options.radio ?? {};
  /** Each area of the layout, reached through `to`. */
  const everyArea = (to: (area: AreaId) => ActorRef<InterlockingMsg>) =>
    Object.fromEntries(layout.areas.map((a) => [a.id, to(a.id)]));
  /** Each train of the timetable, reached through `to`. */
  const everyTrain = (to: (train: TrainId) => ActorRef<TrainMsg>) =>
    Object.fromEntries([...(plan?.trains.keys() ?? [])].map((t) => [t, to(t)]));
  /** When the timetable's time 0 is, set once the cluster is up. */
  let startsAt: number | null = null;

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

  /** Each train's cab: one per train, on the plant's member only. */
  const cabType = (cluster: Cluster, host: boolean): EntityType<CabMsg> =>
    cluster.sharding.init({
      type: 'cab',
      entity: (train: TrainId) => cabActor(plant, train, fieldOptions),
      shardCount: NETWORK_SHARD_COUNT,
      host,
    });

  /** Each train's radio: one per train, on the plant's member only. */
  const radioType = (cluster: Cluster, host: boolean): EntityType<RadioMsg> =>
    cluster.sharding.init({
      type: 'radio',
      entity: (train: TrainId) => radioActor(plant, train, radioOptions),
      shardCount: NETWORK_SHARD_COUNT,
      host,
    });

  /** The control system's types on one member: hosted by the nodes, reached by the plant's. */
  interface ControlTypes {
    readonly areas: EntityType<InterlockingMsg>;
    readonly trains: EntityType<TrainMsg>;
    readonly dispatchers: EntityType<DispatcherMsg> | undefined;
  }

  /**
   * The areas, the trains' computers and the dispatcher. On a node, each is made knowing the node
   * it runs on, reaches the plant's types through it, and is remembered, so a killed node's
   * entities start on the others as soon as their shards do.
   */
  const controlTypes = (
    cluster: Cluster,
    host: boolean,
    node: string,
    gatedPersistence: Persistence,
  ): ControlTypes => {
    const fields = host ? fieldType(cluster, false) : undefined;
    const cabs = host ? cabType(cluster, false) : undefined;
    const radios = host ? radioType(cluster, false) : undefined;
    const hosting = host ? { remember: true } : {};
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
      ...hosting,
    });
    const trains: EntityType<TrainMsg> = cluster.sharding.init({
      type: 'train',
      entity: (train: TrainId) =>
        trainComputer({
          ...options.train,
          layout,
          train,
          cab: (cabs as EntityType<CabMsg>).ref(train),
          radio: (radios as EntityType<RadioMsg>).ref(train),
          areas: everyArea((a) => areas.ref(a)),
          ref: trains.ref(train),
          node,
          holdMs,
        }),
      shardCount: NETWORK_SHARD_COUNT,
      host,
      ...hosting,
    });
    const dispatchers =
      plan === undefined
        ? undefined
        : cluster.sharding.init({
            type: 'dispatcher',
            entity: () => {
              // Only woken once the timetable has started, so its time 0 is known.
              if (startsAt === null) throw new Error('The timetable has not started');
              return dispatcher({
                ...options.dispatcher,
                plan,
                persistence: gatedPersistence,
                areas: everyArea((a) => areas.ref(a)),
                trains: everyTrain((t) => trains.ref(t)),
                node,
                startsAt,
              });
            },
            shardCount: NETWORK_SHARD_COUNT,
            host,
            ...hosting,
          });
    return { areas, trains, dispatchers };
  };

  // The plant's member: hosts the fields, the cabs and the radios, and reaches the control
  // system's types, since each subscribes to the plant's with its own entity ref, which only a
  // member that knows the type can decode.
  const plantSystem = systemFor(PLANT_MEMBER, PLANT_MEMBER);
  const plantMember = join(plantSystem, PLANT_MEMBER, store);
  const fields = fieldType(plantMember, true);
  cabType(plantMember, true);
  radioType(plantMember, true);
  const { areas, trains, dispatchers } = controlTypes(
    plantMember,
    false,
    PLANT_MEMBER,
    persistence,
  );
  const dispatcherRef = dispatchers?.ref(DISPATCHER_ID) ?? null;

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
    controlTypes(state.cluster, true, name, gatedPersistence);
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

  // Every cab train's computer, and the dispatcher, woken now and then. The plant is never killed,
  // so this keeps going whichever node dies.
  const wake = (): void => {
    for (const train of Object.values(plant.snapshot().trains)) {
      if (train.driver.kind === 'cab') trains.ref(train.id).tell({ type: 'wake' });
    }
    dispatcherRef?.tell({ type: 'wake' });
  };
  let wokeAt = -Infinity;
  const stopWaking = plant.field.onTick((at) => {
    if (at - wokeAt < wakeMs) return;
    wokeAt = at;
    wake();
  });
  let stopPlacing = (): void => undefined;
  quietly(
    whenUp.then(() => {
      if (plan === undefined) return;
      startsAt = Math.ceil(scheduler.now());
      dispatcherRef?.tell({ type: 'wake' });
      stopPlacing = placeTimetabledTrains(
        plant,
        plan,
        (train) => {
          trains.ref(train).tell({ type: 'wake' });
        },
        startsAt,
      );
    }),
  );

  return {
    layout,
    plant,
    plantMember,
    store,
    fields,
    areas,
    trains,
    dispatcher: dispatcherRef,
    timetableStartsAt: () => startsAt,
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
      stopWaking();
      stopPlacing();
      const live = [...nodes.values()].filter((n) => n.alive);
      await Promise.all([...live.map((n) => n.system.terminate()), plantSystem.terminate()]);
      plant.stop();
    },
  };
}
