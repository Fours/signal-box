// The railway as a Rehearsal scenario: the demo network's, or Little Railway's, three nodes and the plant's member, a
// client, on Rehearsal's simulated clock, network and database, with the plant in the run's world
// (decision 0018). Every member is set up by the code createNetwork runs, with the timings the
// site runs, so the hunt rehearses the railway visitors watch.
import {
  scenario,
  type FaultOptions,
  type Invariant,
  type NetworkMode,
  type Scenario,
  type ScenarioOptions,
} from '@kylewillett/troupe/rehearsal';
import type { Layout } from '../layout/index.js';
import { DEFAULT_NODES, PLANT_MEMBER } from '../sim/index.js';
import { isPlantedBug, PLANTED_BUGS, type PlantedBug } from '../sim/planted.js';
import type { TimetablePlan } from '../timetable/index.js';
import { railwayInvariants } from './invariants.js';
import { faultsOf, type Mix } from './mixes.js';
import { railwayVersion } from './railways.js';
import { railwaySetup } from './setup.js';
import { isTimings, TIMINGS, timingsVersion, type Timings } from './timings.js';
import { railwayWorld, type RailwayWorld } from './world.js';

/** How long a run lasts, in ms of simulation time (the spec's T2 sets it). */
export const RUN_MS = 20 * 60_000;
/** How long a run ends with no fault, in ms, so the railway can be seen to recover. */
export const QUIET_MS = 8 * 60_000;
/** The cluster's name, as createNetwork's. */
export const CLUSTER_NAME = 'signal-box';

export interface RailwayScenarioOptions {
  readonly layout: Layout;
  /**
   * The timetable, once through, as `loadTimetable` gives it: `network-rush` for the hunt, or
   * `little-railway`, whose trains lap. On another layout than the network the version gains
   * `+railway=<layout>`.
   */
  readonly timetable: TimetablePlan;
  /**
   * The fault mix each seed draws from, as the hunt runs it. Default none: a run has only the
   * faults its plan is given. Not with `faults`.
   */
  readonly mix?: Mix;
  /**
   * The network's mode: for the mix, or with no mix for a replay. Default contract. Not with
   * `faults`.
   */
  readonly mode?: NetworkMode;
  /**
   * The faults each seed draws, and the network's mode in `network`, for a test that wants other
   * faults than a mix's. Not with `mix` or `mode`.
   */
  readonly faults?: FaultOptions;
  /** The invariants each run is checked against. Default `railwayInvariants(timetable)`. */
  readonly invariants?: readonly Invariant[];
  /** The code under test, so a replay line names what printed it: the commit. */
  readonly version?: string;
  /**
   * A bug to plant in the control system on every node incarnation, to show an invariant catches
   * it (T6). The version gains `+planted=<bug>`, so every line the scenario prints names it. The
   * site never sets it. Default none.
   */
  readonly planted?: PlantedBug;
  /**
   * Whether the world samples the trains every second, as `sample` notes, for drawing the run on
   * the panel (T7). A replay and a recorded run turn it on; the hunt leaves it off. Default false.
   */
  readonly samples?: boolean;
  /**
   * The timings the railway runs on: the site's, or tight ones to look for orderings the site's
   * hide (T8). On tight ones the version gains `+timings=tight`, before any planted bug, so every
   * line the scenario prints names them. Default the site's.
   */
  readonly timings?: Timings;
}

/** What a scenario's version gains when it plants a bug. */
const PLANTED_MARK = '+planted=';

/** The version a scenario with `planted` gives Troupe: the code's, then the bug. */
export function plantedVersion(version: string | undefined, planted: PlantedBug): string {
  return `${version ?? ''}${PLANTED_MARK}${planted}`;
}

/**
 * The bug a scenario's version says it planted, as a replay line's `scenarioVersion` carries it,
 * or undefined for none.
 * @throws RangeError for a version that names a bug there isn't.
 */
export function plantedOf(version: string | undefined): PlantedBug | undefined {
  const at = version?.lastIndexOf(PLANTED_MARK) ?? -1;
  if (version === undefined || at === -1) return undefined;
  const name = version.slice(at + PLANTED_MARK.length);
  if (!isPlantedBug(name)) throw new RangeError(`No planted bug is called ${name}`);
  return name;
}

/** No faults drawn, with the network in `mode`, for a run on a plan of its own or a replay. */
const noFaults = (mode: NetworkMode): FaultOptions =>
  mode === 'contract' ? {} : { network: mode, only: [] };

/**
 * The version a scenario gives Troupe: the code's, its railway if it isn't the network, its timings
 * if they're tight, and the bug it plants.
 * @throws RangeError for a planted bug there isn't.
 */
function versionOf(options: RailwayScenarioOptions, timings: Timings): string | undefined {
  const { planted } = options;
  const version = timingsVersion(railwayVersion(options.version, options.layout.id), timings);
  if (planted === undefined) return version;
  if (!isPlantedBug(planted)) {
    throw new RangeError(
      `No planted bug is called ${String(planted)}: there are ${PLANTED_BUGS.join(', ')}`,
    );
  }
  return plantedVersion(version, planted);
}

/**
 * The timings a scenario runs on: the site's unless it's given others.
 * @throws RangeError for timings there aren't.
 */
function timingsIn({ timings = 'site' }: RailwayScenarioOptions): Timings {
  if (isTimings(timings)) return timings;
  throw new RangeError(`No timings are called ${String(timings)}: there are ${TIMINGS.join(', ')}`);
}

/** What `railwayScenario` hands Rehearsal's `scenario`, for tests that wrap its world. */
export function railwayScenarioOptions(
  options: RailwayScenarioOptions,
): ScenarioOptions<RailwayWorld> {
  const { layout, timetable } = options;
  if (timetable.layout.id !== layout.id) {
    throw new RangeError(`The timetable runs on layout ${timetable.layout.id}, not ${layout.id}`);
  }
  if (timetable.repeatsMs !== null) {
    throw new RangeError('A rehearsed timetable runs once through, as onceThrough gives it');
  }
  if (options.faults !== undefined && (options.mix !== undefined || options.mode !== undefined)) {
    throw new TypeError('A scenario takes a mix and a mode, or its own faults, not both');
  }
  const { planted } = options;
  const samples = options.samples ?? false;
  const timings = timingsIn(options);
  const version = versionOf(options, timings);
  const faults =
    options.faults ??
    (options.mix === undefined
      ? noFaults(options.mode ?? 'contract')
      : faultsOf(layout, options.mode ?? 'contract', options.mix));
  return {
    nodes: DEFAULT_NODES,
    clients: [PLANT_MEMBER],
    durationMs: RUN_MS,
    quietMs: QUIET_MS,
    cluster: { name: CLUSTER_NAME },
    world: (ctx) =>
      railwayWorld(ctx, {
        layout,
        timetable,
        ...(samples ? { samples } : {}),
        ...(timings === 'site' ? {} : { timings }),
      }),
    setup: planted === undefined ? railwaySetup : (ctx) => railwaySetup(ctx, { planted }),
    faults,
    invariants:
      options.invariants ??
      railwayInvariants(timetable, { timings, ...(planted === undefined ? {} : { planted }) }),
    ...(version === undefined ? {} : { version }),
  };
}

/**
 * The railway, rehearsed.
 * @throws RangeError for a timetable on another layout, one that repeats, or a planted bug or
 * timings there aren't.
 * @throws TypeError for a mix with faults of its own, or options Rehearsal's `scenario` refuses.
 */
export function railwayScenario(options: RailwayScenarioOptions): Scenario {
  return scenario(railwayScenarioOptions(options));
}
