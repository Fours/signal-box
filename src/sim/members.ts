// What each member of the railway's cluster hosts, set up on a cluster it's handed: the plant's
// member fronts the plant, and a node runs the control system. `createNetwork` calls these with
// the network, store and journal it builds, and milestone 4's scenario calls them from Rehearsal's
// `setup`, so the hunt rehearses the railway the demo runs rather than a copy of it (decision
// 0018). With `createSim`, the only places the plant and the control system are wired together
// (decision 0001).
import type { ActorRef } from '@kylewillett/troupe';
import type { Cluster, EntityType } from '@kylewillett/troupe/cluster';
import type { Persistence } from '@kylewillett/troupe/persistence';
import { dispatcher, type DispatcherMsg } from '../dispatcher/index.js';
import type { CabMsg, FieldMsg, RadioMsg, TrainId } from '../field/index.js';
import { interlocking, type InterlockingMsg } from '../interlocking/index.js';
import type { AreaId, Layout } from '../layout/index.js';
import { cabActor, fieldActor, radioActor, type RadioActorOptions } from '../plant/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import { trainComputer, type TrainMsg } from '../train/index.js';
import type { AreaSimOptions, DispatcherSimOptions, TrainSimOptions } from './options.js';
import { internalsOf, type NodeInternals, type PlantedBug } from './planted.js';
import type { World } from './world.js';

/** The plant's member: its system's name, and its address. */
export const PLANT_MEMBER = 'plant';
/** How many shards each entity type is spread over. */
export const NETWORK_SHARD_COUNT = 12;
/** The dispatcher's entity id: one per cluster (decision 0014). */
export const DISPATCHER_ID = 'main';
/** How often the plant's member wakes every cab train's computer and the dispatcher, in ms. */
export const DEFAULT_WAKE_MS = 5_000;

/** The types the plant's member hosts, and no other member does. */
export const PLANT_TYPES: readonly string[] = ['field', 'cab', 'radio'];
/** The types the nodes host, and the plant's member doesn't. */
export const CONTROL_TYPES: readonly string[] = ['area', 'train', 'dispatcher'];

/** What every member is set up with, the same on each, as checked by `createNetwork`. */
export interface RailwayConfig {
  readonly layout: Layout;
  /** A timetable, as `loadTimetable` gives it, on the same layout. Without one, no dispatcher. */
  readonly timetable?: TimetablePlan;
  /** Options for each area's field. */
  readonly field?: { readonly cycleMs?: number };
  /** Options for the areas. */
  readonly interlocking?: AreaSimOptions;
  /** Options for each train's radio. */
  readonly radio?: RadioActorOptions;
  /** Options for each train's computer. */
  readonly train?: TrainSimOptions;
  /** How long a computer may go without hearing its cab, in ms, as `checkTrainParts` gives it. */
  readonly holdMs: number;
  /** Options for the dispatcher. */
  readonly dispatcher?: DispatcherSimOptions;
  /** How often the plant's member wakes the cab trains' computers and the dispatcher. Default 5 s. */
  readonly wakeMs?: number;
}

/** The control system's types, as one member reaches them. */
export interface ControlTypes {
  readonly areas: EntityType<InterlockingMsg>;
  readonly trains: EntityType<TrainMsg>;
  /** Undefined without a timetable. */
  readonly dispatchers: EntityType<DispatcherMsg> | undefined;
}

/** The plant's types, as one member reaches them. */
export interface PlantTypes {
  readonly fields: EntityType<FieldMsg>;
  readonly cabs: EntityType<CabMsg>;
  readonly radios: EntityType<RadioMsg>;
}

/** Every type a member has set up, and which of them it hosts. */
export interface MemberTypes extends PlantTypes, ControlTypes {
  /** Every type set up, in the order it was, to hand to Rehearsal's `setup`. */
  readonly types: readonly EntityType<never>[];
  /** The names of the types this member hosts. */
  readonly hosted: readonly string[];
}

export interface PlantMember extends MemberTypes {
  /** The dispatcher, entity `main`. Null without a timetable. */
  readonly dispatcher: ActorRef<DispatcherMsg> | null;
  /** Stops waking the computers and the dispatcher. The types stay set up. */
  stop(): void;
}

export interface PlantMemberSetup {
  /** The plant's member's place in the cluster. */
  readonly cluster: Cluster;
  /** The world whose plant it fronts. */
  readonly world: World;
  readonly config: RailwayConfig;
}

export interface NodeSetup {
  /** The node's place in the cluster. */
  readonly cluster: Cluster;
  /** The node's name, which each of its entities says it runs on. */
  readonly node: string;
  /** The journal its areas and dispatcher keep, as this node reaches it. */
  readonly persistence: Persistence;
  /**
   * When the timetable's time 0 is on the railway's clock, in ms, or null before it starts. Read
   * when the dispatcher starts, which it does only once woken after that.
   */
  readonly startsAt: () => number | null;
  readonly config: RailwayConfig;
}

/** An entity factory for a type the member reaches and doesn't host, which Troupe never calls. */
const elsewhere = (type: string, where: string) => (): never => {
  throw new Error(`${type} is hosted on ${where} only`);
};

/** Each area of the layout, reached through `to`. */
const everyArea = (layout: Layout, to: (area: AreaId) => ActorRef<InterlockingMsg>) =>
  Object.fromEntries(layout.areas.map((a) => [a.id, to(a.id)]));

/**
 * The fields, the cabs and the radios: made from the world's plant on the plant's member, and
 * reached on a node, which never holds the plant.
 */
function plantTypes(cluster: Cluster, config: RailwayConfig, world: World | null): PlantTypes {
  const host = world !== null;
  const fieldOptions = config.field ?? {};
  const fields: EntityType<FieldMsg> = cluster.sharding.init({
    type: 'field',
    entity: world
      ? (area: AreaId) => fieldActor(world.plant, { ...fieldOptions, area })
      : elsewhere('field', PLANT_MEMBER),
    shardCount: NETWORK_SHARD_COUNT,
    host,
  });
  const cabs: EntityType<CabMsg> = cluster.sharding.init({
    type: 'cab',
    entity: world
      ? (train: TrainId) => cabActor(world.plant, train, fieldOptions)
      : elsewhere('cab', PLANT_MEMBER),
    shardCount: NETWORK_SHARD_COUNT,
    host,
  });
  const radios: EntityType<RadioMsg> = cluster.sharding.init({
    type: 'radio',
    entity: world
      ? (train: TrainId) => radioActor(world.plant, train, config.radio ?? {})
      : elsewhere('radio', PLANT_MEMBER),
    shardCount: NETWORK_SHARD_COUNT,
    host,
  });
  return { fields, cabs, radios };
}

/** What a node runs its control types with. Null on the plant's member, which only reaches them. */
interface Hosting {
  readonly node: string;
  readonly persistence: Persistence;
  readonly startsAt: () => number | null;
  /** A bug a rehearsal planted. Never set outside one. */
  readonly planted?: PlantedBug;
}

/**
 * The areas, the trains' computers and the dispatcher. On a node, each is made knowing the node
 * it runs on, reaches the plant's types through it, and is remembered, so a killed node's entities
 * start on the others as soon as their shards do.
 */
function controlTypes(
  cluster: Cluster,
  config: RailwayConfig,
  plant: PlantTypes,
  hosting: Hosting | null,
): ControlTypes {
  const { layout, timetable: plan } = config;
  const host = hosting !== null;
  const internals = internalsOf(hosting?.planted);
  const remember = host ? { remember: true } : {};
  const areas: EntityType<InterlockingMsg> = cluster.sharding.init({
    type: 'area',
    entity: hosting
      ? (area: AreaId) =>
          interlocking(
            {
              ...config.interlocking,
              layout,
              area,
              field: plant.fields.ref(area),
              ref: areas.ref(area),
              neighbours: everyArea(layout, (n) => areas.ref(n)),
              node: hosting.node,
              persistence: hosting.persistence,
            },
            internals.area,
          )
      : elsewhere('area', 'the nodes'),
    shardCount: NETWORK_SHARD_COUNT,
    host,
    ...remember,
  });
  const trains: EntityType<TrainMsg> = cluster.sharding.init({
    type: 'train',
    entity: hosting
      ? (train: TrainId) =>
          trainComputer(
            {
              ...config.train,
              layout,
              train,
              cab: plant.cabs.ref(train),
              radio: plant.radios.ref(train),
              areas: everyArea(layout, (a) => areas.ref(a)),
              ref: trains.ref(train),
              node: hosting.node,
              holdMs: config.holdMs,
            },
            internals.train,
          )
      : elsewhere('train', 'the nodes'),
    shardCount: NETWORK_SHARD_COUNT,
    host,
    ...remember,
  });
  const dispatchers =
    plan === undefined
      ? undefined
      : cluster.sharding.init({
          type: 'dispatcher',
          entity: hosting
            ? () => {
                // Only woken once the timetable has started, so its time 0 is known.
                const startsAt = hosting.startsAt();
                if (startsAt === null) throw new Error('The timetable has not started');
                return dispatcher(
                  {
                    ...config.dispatcher,
                    plan,
                    persistence: hosting.persistence,
                    areas: everyArea(layout, (a) => areas.ref(a)),
                    trains: (t) => trains.ref(t),
                    node: hosting.node,
                    startsAt,
                  },
                  internals.dispatcher,
                );
              }
            : elsewhere('dispatcher', 'the nodes'),
          shardCount: NETWORK_SHARD_COUNT,
          host,
          ...remember,
        });
  return { areas, trains, dispatchers };
}

/** Every type, in the order set up. */
const listed = (plant: PlantTypes, control: ControlTypes): readonly EntityType<never>[] => [
  plant.fields,
  plant.cabs,
  plant.radios,
  control.areas,
  control.trains,
  ...(control.dispatchers === undefined ? [] : [control.dispatchers]),
];

/**
 * Sets up the plant's member: it hosts the fields, the cabs and the radios, made from the world's
 * plant, and reaches the control system's types, since each subscribes to the plant's with its
 * own entity ref, which only a member that knows the type can decode. It wakes each cab train's
 * computer as the world places it, the dispatcher as the timetable starts, and both every
 * `wakeMs` of the plant's time, since a wake starts an entity that isn't running and does nothing
 * to one that is.
 */
export function plantMemberSetup({ cluster, world, config }: PlantMemberSetup): PlantMember {
  const plant = plantTypes(cluster, config, world);
  const control = controlTypes(cluster, config, plant, null);
  const dispatcherRef = control.dispatchers?.ref(DISPATCHER_ID) ?? null;
  const wakeMs = config.wakeMs ?? DEFAULT_WAKE_MS;

  const wake = (): void => {
    for (const train of Object.values(world.plant.snapshot().trains)) {
      if (train.driver.kind === 'cab') control.trains.ref(train.id).tell({ type: 'wake' });
    }
    dispatcherRef?.tell({ type: 'wake' });
  };
  let wokeAt = -Infinity;
  const stops = [
    world.plant.field.onTick((at) => {
      if (at - wokeAt < wakeMs) return;
      wokeAt = at;
      wake();
    }),
    world.onTimetableStarted(() => {
      dispatcherRef?.tell({ type: 'wake' });
    }),
    world.onTrainPlaced((train) => {
      control.trains.ref(train).tell({ type: 'wake' });
    }),
  ];

  return {
    ...plant,
    ...control,
    types: listed(plant, control),
    hosted: PLANT_TYPES,
    dispatcher: dispatcherRef,
    stop() {
      for (const stop of stops) stop();
    },
  };
}

/**
 * Sets up a node: it hosts the areas, the trains' computers and the dispatcher, remembered, on
 * the journal it's handed, and reaches the plant's types, which it never holds. Only a rehearsal
 * plants a bug in what it hosts, through `internals`.
 */
export function nodeSetup(
  { cluster, node, persistence, startsAt, config }: NodeSetup,
  internals: NodeInternals = {},
): MemberTypes {
  const plant = plantTypes(cluster, config, null);
  const control = controlTypes(cluster, config, plant, {
    node,
    persistence,
    startsAt,
    ...(internals.planted === undefined ? {} : { planted: internals.planted }),
  });
  return {
    ...plant,
    ...control,
    types: listed(plant, control),
    hosted: CONTROL_TYPES.filter((t) => t !== 'dispatcher' || control.dispatchers !== undefined),
  };
}
