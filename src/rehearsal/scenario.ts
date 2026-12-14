// The railway as a Rehearsal scenario: the demo network's three nodes and the plant's member, a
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
import type { TimetablePlan } from '../timetable/index.js';
import { railwayInvariants } from './invariants.js';
import { faultsOf, type Mix } from './mixes.js';
import { railwaySetup } from './setup.js';
import { railwayWorld, type RailwayWorld } from './world.js';

/** How long a run lasts, in ms of simulation time (the spec's T2 sets it). */
export const RUN_MS = 20 * 60_000;
/** How long a run ends with no fault, in ms, so the railway can be seen to recover. */
export const QUIET_MS = 8 * 60_000;
/** The cluster's name, as createNetwork's. */
export const CLUSTER_NAME = 'signal-box';

export interface RailwayScenarioOptions {
  readonly layout: Layout;
  /** The timetable, once through, as `loadTimetable` gives it: `network-rush` for the hunt. */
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
}

/** No faults drawn, with the network in `mode`, for a run on a plan of its own or a replay. */
const noFaults = (mode: NetworkMode): FaultOptions =>
  mode === 'contract' ? {} : { network: mode, only: [] };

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
    world: (ctx) => railwayWorld(ctx, { layout, timetable }),
    setup: railwaySetup,
    faults,
    invariants: options.invariants ?? railwayInvariants(timetable),
    ...(options.version === undefined ? {} : { version: options.version }),
  };
}

/**
 * The railway, rehearsed.
 * @throws RangeError for a timetable on another layout, or one that repeats.
 * @throws TypeError for a mix with faults of its own, or options Rehearsal's `scenario` refuses.
 */
export function railwayScenario(options: RailwayScenarioOptions): Scenario {
  return scenario(railwayScenarioOptions(options));
}
