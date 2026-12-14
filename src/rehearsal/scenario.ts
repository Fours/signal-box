// The railway as a Rehearsal scenario: the demo network's three nodes and the plant's member, a
// client, on Rehearsal's simulated clock, network and database, with the plant in the run's world
// (decision 0018). Every member is set up by the code createNetwork runs, with the timings the
// site runs, so the hunt rehearses the railway visitors watch.
import {
  scenario,
  type FaultOptions,
  type Invariant,
  type Scenario,
  type ScenarioOptions,
} from '@kylewillett/troupe/rehearsal';
import type { Layout } from '../layout/index.js';
import { DEFAULT_NODES, PLANT_MEMBER } from '../sim/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import { railwayInvariants } from './invariants.js';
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
   * The faults each seed draws, and the network's mode in `network`. Default none, in contract
   * mode: a run has only the faults its plan is given. T5's mixes replace this.
   */
  readonly faults?: FaultOptions;
  /** The invariants each run is checked against. Default `railwayInvariants(layout)`. */
  readonly invariants?: readonly Invariant[];
  /** The code under test, so a replay line names what printed it: the commit. */
  readonly version?: string;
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
  return {
    nodes: DEFAULT_NODES,
    clients: [PLANT_MEMBER],
    durationMs: RUN_MS,
    quietMs: QUIET_MS,
    cluster: { name: CLUSTER_NAME },
    world: (ctx) => railwayWorld(ctx, { layout, timetable }),
    setup: railwaySetup,
    faults: options.faults ?? {},
    invariants: options.invariants ?? railwayInvariants(layout),
    ...(options.version === undefined ? {} : { version: options.version }),
  };
}

/**
 * The railway, rehearsed.
 * @throws RangeError for a timetable on another layout, or one that repeats.
 * @throws TypeError for options Rehearsal's `scenario` refuses.
 */
export function railwayScenario(options: RailwayScenarioOptions): Scenario {
  return scenario(railwayScenarioOptions(options));
}
