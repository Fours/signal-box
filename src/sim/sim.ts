// The simulation: a plant, its field actor, and an interlocking per area, on one system and one
// scheduler. The only place the plant and the control system are wired together (decision 0001).
import { actor, type ActorRef, type ActorSystem, type Scheduler } from '@kylewillett/troupe';
import type { Persistence } from '@kylewillett/troupe/persistence';
import {
  dispatcher,
  type ChangeEnds,
  type DispatcherMsg,
  type DispatcherOptions,
} from '../dispatcher/index.js';
import type { CabMsg, FieldMsg, RadioMsg, TrainId } from '../field/index.js';
import {
  interlocking,
  type InterlockingMsg,
  type InterlockingOptions,
} from '../interlocking/index.js';
import type { AreaId, Layout } from '../layout/index.js';
import {
  cabActor,
  createPlant,
  DEFAULT_CAB_HOLD_MS,
  DEFAULT_TICK_MS,
  fieldActor,
  radioActor,
  type Plant,
  type PlantOptions,
  type RadioActorOptions,
} from '../plant/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import {
  trainComputer,
  trainTimings,
  type TrainComputerOptions,
  type TrainMsg,
} from '../train/index.js';
import { placeTimetabledTrains } from './entering.js';

export interface SimOptions {
  readonly layout: Layout;
  /**
   * The system the field actor and the areas run on. Its scheduler must be `scheduler`, so the
   * plant and the control system share one clock. In tests, the test kit's.
   */
  readonly system: ActorSystem;
  readonly scheduler: Scheduler;
  /** The plant's random stream. */
  readonly random: () => number;
  /** Where every area's journal is kept. */
  readonly persistence: Persistence;
  /** Options for the plant. */
  readonly plant?: Omit<PlantOptions, 'layout' | 'scheduler' | 'random'>;
  /** Options for the field actor and the areas. */
  readonly field?: { readonly cycleMs?: number };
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
  /** Options for each train's radio. */
  readonly radio?: RadioActorOptions;
  /**
   * Options for each train's computer. Its `holdMs` is the plant's cab hold plus two of its ticks.
   */
  readonly train?: Pick<TrainComputerOptions, 'cycleMs' | 'renewMs' | 'marginMs'>;
  /**
   * A timetable to run, as `loadTimetable` gives it. With one, the sim places each train as its
   * first working starts, wakes its computer, and spawns the dispatcher, on the same journal as
   * the areas.
   */
  readonly timetable?: TimetablePlan;
  /** Options for the dispatcher. */
  readonly dispatcher?: Pick<DispatcherOptions, 'pollMs' | 'statusTimeoutMs' | 'routeTimeoutMs'>;
}

/** Where a train's computer runs. */
export interface StartTrainOptions {
  /**
   * The system to spawn the computer on. Default the sim's. A system on a `scaledScheduler` over
   * the sim's stands for a train whose clock drifts.
   */
  readonly system?: ActorSystem;
  /** The node name the computer's status gives. Default none. */
  readonly node?: string;
}

export interface Sim {
  readonly layout: Layout;
  readonly plant: Plant;
  /** The field actor, spawned as `field`. */
  readonly field: ActorRef<FieldMsg>;
  /**
   * Each area's interlocking, spawned as `area-<area id>`: its current run, replaced each time the
   * area starts again. Its neighbours reach it through `to-<area id>`, which passes each message
   * on to whichever run is current, and drops it while the area is stopped.
   */
  readonly areas: Readonly<Record<AreaId, ActorRef<InterlockingMsg>>>;
  /**
   * Stops an area, as if its node died: its signals fall to danger on their own once they stop
   * being commanded. Stopping one that's stopped or stopping does nothing.
   * @throws RangeError for an area the layout doesn't have.
   */
  readonly stopArea: (area: AreaId) => void;
  /**
   * Starts a stopped area again, on the same journal. It recovers as after any restart.
   * @throws RangeError for an area the layout doesn't have.
   * @throws Error if the area is running, or still stopping.
   */
  readonly startArea: (area: AreaId) => ActorRef<InterlockingMsg>;
  /**
   * Stops an area, and starts it again as soon as it has stopped, on the same journal. If it's
   * already stopped, starts it at once.
   * @throws RangeError for an area the layout doesn't have.
   */
  readonly restartArea: (area: AreaId) => void;
  /**
   * Each train's computer that's been started, by train: its latest run. The cab and the radio,
   * `cab-<id>` and `radio-<id>`, are spawned on the sim's system the first time.
   */
  readonly trains: Readonly<Record<TrainId, ActorRef<TrainMsg>>>;
  /**
   * Starts a train's computer, as `train-<id>-<n>` for its nth start, after spawning its cab and
   * radio if this is the first. The train may be placed in the plant before or after: until the
   * computer has seen it, it waits.
   */
  readonly startTrain: (train: TrainId, options?: StartTrainOptions) => ActorRef<TrainMsg>;
  /** Stops a train's computer, as if its node died. Its cab falls to safe once it goes quiet. */
  readonly stopTrain: (train: TrainId) => void;
  /**
   * The dispatcher, spawned as `dispatcher` when the sim has a timetable: reached through
   * `to-dispatcher`, which passes each message on to its current run, and drops it while it's
   * stopped. Null without a timetable.
   */
  readonly dispatcher: ActorRef<DispatcherMsg> | null;
  /**
   * Stops the dispatcher, as if its node died, as `stopArea` does an area.
   * @throws Error if the sim has no timetable.
   */
  readonly stopDispatcher: () => void;
  /**
   * Starts a stopped dispatcher again, on the same journal.
   * @throws Error if the sim has no timetable, or the dispatcher is running or still stopping.
   */
  readonly startDispatcher: () => void;
  /**
   * Stops the dispatcher, and starts it again as soon as it has stopped.
   * @throws Error if the sim has no timetable.
   */
  readonly restartDispatcher: () => void;
}

type Phase = 'running' | 'stopping' | 'restarting' | 'stopped';

/** The dispatcher as the sim runs it: stopped and started as its node would be. */
interface DispatcherLife {
  /** A stable way to reach it, whichever run is current: its ref changes on every start. */
  readonly ref: ActorRef<DispatcherMsg>;
  readonly phase: () => Phase;
  readonly start: () => void;
  readonly stop: () => void;
  readonly restart: () => void;
  /** Hears that an actor has stopped, and starts the dispatcher again if it was restarting. */
  readonly stopped: (path: string) => void;
}

/**
 * Checks the options for trains, radios and cabs, so invalid ones throw before anything is
 * spawned, and returns how long a computer may go without hearing its cab, in ms.
 */
function checkOptions(plant: Plant, options: SimOptions): number {
  const holdMs =
    (options.plant?.cabs?.holdMs ?? DEFAULT_CAB_HOLD_MS) +
    2 * (options.plant?.tickMs ?? DEFAULT_TICK_MS);
  trainTimings({ ...options.train, holdMs });
  radioActor(plant, '', options.radio ?? {});
  cabActor(plant, '', options.field ?? {});
  return holdMs;
}

/** Spawns `to-dispatcher` to reach the dispatcher; the dispatcher itself waits for `start`. */
function dispatcherLife(system: ActorSystem, options: DispatcherOptions): DispatcherLife {
  const def = dispatcher(options);
  let current: ActorRef<DispatcherMsg> | undefined;
  let phase: Phase = 'stopped';
  const start = () => {
    current = system.spawn(def, 'dispatcher');
    phase = 'running';
  };
  const stop = () => {
    if (phase !== 'running' || current === undefined) return;
    phase = 'stopping';
    system.stop(current);
  };
  const ref = system.spawn(
    actor<DispatcherMsg, null>({
      initial: null,
      receive(state, msg) {
        if (phase === 'running') current?.tell(msg);
        return state;
      },
    }),
    'to-dispatcher',
  );
  return {
    ref,
    phase: () => phase,
    start,
    stop,
    restart() {
      if (phase === 'stopped') start();
      else if (phase === 'running') {
        stop();
        phase = 'restarting';
      } else if (phase === 'stopping') phase = 'restarting';
    },
    stopped(path) {
      if (current?.path !== path) return;
      const was = phase;
      phase = 'stopped';
      if (was === 'restarting') start();
    },
  };
}

/** Spawns `to-train-<id>`, which passes the dispatcher's word on to the train's current computer. */
function toTrain(
  system: ActorSystem,
  trains: Readonly<Record<TrainId, ActorRef<TrainMsg>>>,
  train: TrainId,
): ActorRef<ChangeEnds> {
  return system.spawn(
    actor<ChangeEnds, null>({
      initial: null,
      receive(state, msg) {
        trains[train]?.tell(msg);
        return state;
      },
    }),
    `to-train-${train}`,
  );
}

/**
 * Makes a plant, spawns its field actor, and spawns an interlocking for every area of the layout,
 * each with its neighbours.
 * @throws RangeError for invalid plant, field or interlocking options.
 */
export function createSim(options: SimOptions): Sim {
  const { layout, system, scheduler, random, persistence } = options;
  if (options.timetable !== undefined && options.timetable.layout.id !== layout.id) {
    throw new RangeError(
      `The timetable runs on layout ${options.timetable.layout.id}, not ${layout.id}`,
    );
  }
  const plant = createPlant({ ...options.plant, layout, scheduler, random });
  const holdMs = checkOptions(plant, options);
  const areas: Record<AreaId, ActorRef<InterlockingMsg>> = {};
  // Each area's state between runs: running, stopping (and whether to start once stopped), or
  // stopped.
  const phase = new Map<AreaId, 'running' | 'stopping' | 'restarting' | 'stopped'>();
  const everyArea = (to: (area: AreaId) => ActorRef<InterlockingMsg>) =>
    Object.fromEntries(layout.areas.map((a) => [a.id, to(a.id)]));
  const field = system.spawn(fieldActor(plant, options.field ?? {}), 'field');
  // A stable way to reach each area, whichever run is current: its refs change on every start.
  const forwarders = everyArea((area) =>
    system.spawn(
      actor<InterlockingMsg, null>({
        initial: null,
        receive(state, msg) {
          if (phase.get(area) === 'running') areas[area]?.tell(msg);
          return state;
        },
      }),
      `to-${area}`,
    ),
  );
  // Checked once, here, so invalid options throw before any area is spawned.
  const defs = new Map(
    layout.areas.map((area) => [
      area.id,
      interlocking({
        ...options.interlocking,
        layout,
        area: area.id,
        field,
        persistence,
        neighbours: forwarders,
      }),
    ]),
  );

  const computerOptions = (train: TrainId, node?: string) => ({
    ...options.train,
    layout,
    train,
    areas: forwarders,
    holdMs,
    ...(node === undefined ? {} : { node }),
  });
  const trains: Record<TrainId, ActorRef<TrainMsg>> = {};
  const parts = new Map<TrainId, { cab: ActorRef<CabMsg>; radio: ActorRef<RadioMsg> }>();
  const starts = new Map<TrainId, number>();
  /** The system each train's latest computer was spawned on. */
  const hosts = new Map<TrainId, ActorSystem>();

  const startTrain = (train: TrainId, opts: StartTrainOptions = {}): ActorRef<TrainMsg> => {
    let wired = parts.get(train);
    if (wired === undefined) {
      wired = {
        cab: system.spawn(cabActor(plant, train, options.field ?? {}), `cab-${train}`),
        radio: system.spawn(radioActor(plant, train, options.radio ?? {}), `radio-${train}`),
      };
      parts.set(train, wired);
    }
    const n = (starts.get(train) ?? 0) + 1;
    starts.set(train, n);
    const def = trainComputer({ ...computerOptions(train, opts.node), ...wired });
    const host = opts.system ?? system;
    const ref = host.spawn(def, `train-${train}-${String(n)}`);
    trains[train] = ref;
    hosts.set(train, host);
    return ref;
  };

  const stopTrain = (train: TrainId): void => {
    const ref = trains[train];
    const host = hosts.get(train);
    if (ref === undefined || host === undefined) {
      throw new RangeError(`Train ${train} has no computer started`);
    }
    try {
      host.stop(ref);
    } catch {
      // It has stopped already, as a computer does once its train has gone.
    }
  };

  const known = (area: AreaId) => {
    if (!defs.has(area)) throw new RangeError(`Layout ${layout.id} has no area ${area}`);
  };
  const spawn = (area: AreaId) => {
    const def = defs.get(area) as ReturnType<typeof interlocking>; // checked by the caller
    const ref = system.spawn(def, `area-${area}`);
    areas[area] = ref;
    phase.set(area, 'running');
    return ref;
  };
  for (const area of defs.keys()) spawn(area);

  // The dispatcher, when there's a timetable, and the trains as it reaches them.
  const plan = options.timetable;
  const dispatching =
    plan === undefined
      ? undefined
      : dispatcherLife(system, {
          ...options.dispatcher,
          plan,
          persistence,
          areas: forwarders,
          trains: Object.fromEntries(
            [...plan.trains.keys()].map((train) => [train, toTrain(system, trains, train)]),
          ),
        });
  const lifeOfDispatcher = (): DispatcherLife => {
    if (dispatching === undefined) throw new Error('The sim has no timetable to dispatch');
    return dispatching;
  };

  system.events.subscribe((event) => {
    if (event.type !== 'stopped') return;
    for (const [area, ref] of Object.entries(areas)) {
      if (ref.path !== event.path) continue;
      const was = phase.get(area);
      phase.set(area, 'stopped');
      if (was === 'restarting') spawn(area);
    }
    dispatching?.stopped(event.path);
  });

  if (dispatching !== undefined && plan !== undefined) {
    dispatching.start();
    placeTimetabledTrains(plant, plan, (train) => {
      startTrain(train);
    });
  }

  const stopArea = (area: AreaId): void => {
    known(area);
    if (phase.get(area) !== 'running') return;
    phase.set(area, 'stopping');
    system.stop(areas[area] as ActorRef<InterlockingMsg>);
  };

  return {
    layout,
    plant,
    field,
    areas,
    stopArea,
    startArea(area) {
      known(area);
      if (phase.get(area) !== 'stopped') {
        throw new Error(`Area ${area} is ${String(phase.get(area))}, not stopped`);
      }
      return spawn(area);
    },
    trains,
    startTrain,
    stopTrain,
    dispatcher: dispatching?.ref ?? null,
    stopDispatcher() {
      lifeOfDispatcher().stop();
    },
    startDispatcher() {
      const life = lifeOfDispatcher();
      if (life.phase() !== 'stopped') {
        throw new Error(`The dispatcher is ${life.phase()}, not stopped`);
      }
      life.start();
    },
    restartDispatcher() {
      lifeOfDispatcher().restart();
    },
    restartArea(area) {
      known(area);
      const now = phase.get(area);
      if (now === 'stopped') spawn(area);
      else if (now === 'running') {
        stopArea(area);
        phase.set(area, 'restarting');
      } else if (now === 'stopping') phase.set(area, 'restarting');
    },
  };
}
