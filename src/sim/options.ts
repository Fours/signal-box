// What createSim and createNetwork both take for the control system, and the checks on it that
// must throw before anything is spawned.
import type { DispatcherOptions } from '../dispatcher/index.js';
import type { InterlockingOptions } from '../interlocking/index.js';
import {
  cabActor,
  DEFAULT_CAB_HOLD_MS,
  DEFAULT_TICK_MS,
  radioActor,
  type Plant,
  type PlantOptions,
  type RadioActorOptions,
} from '../plant/index.js';
import { trainTimings, type TrainComputerOptions } from '../train/index.js';

/** The areas' options a sim takes: their timings. */
export type AreaSimOptions = Pick<
  InterlockingOptions,
  | 'cycleMs'
  | 'approachReleaseMs'
  | 'overlapReleaseMs'
  | 'staleAfterMs'
  | 'snapshotEvery'
  | 'fringeTimeoutMs'
  | 'ttlMs'
  | 'slowestBraking'
  | 'fastestAcceleration'
>;

/** Each train's computer's options a sim takes: its timings. */
export type TrainSimOptions = Pick<TrainComputerOptions, 'cycleMs' | 'renewMs' | 'marginMs'>;

/** The dispatcher's options a sim takes: its timings. */
export type DispatcherSimOptions = Pick<
  DispatcherOptions,
  'pollMs' | 'statusTimeoutMs' | 'routeTimeoutMs'
>;

/** What the checks on trains, radios and cabs read. */
export interface TrainPartsOptions {
  readonly plant?: Omit<PlantOptions, 'layout' | 'scheduler' | 'random'>;
  readonly field?: { readonly cycleMs?: number };
  readonly radio?: RadioActorOptions;
  readonly train?: TrainSimOptions;
}

/**
 * Checks the options for trains, radios and cabs, so invalid ones throw before anything is
 * spawned, and returns how long a computer may go without hearing its cab, in ms: the cab's hold
 * plus two of the plant's ticks.
 * @throws RangeError for any option the computer, the radio or the cab refuses.
 */
export function checkTrainParts(plant: Plant, options: TrainPartsOptions): number {
  const holdMs =
    (options.plant?.cabs?.holdMs ?? DEFAULT_CAB_HOLD_MS) +
    2 * (options.plant?.tickMs ?? DEFAULT_TICK_MS);
  trainTimings({ ...options.train, holdMs });
  radioActor(plant, '', options.radio ?? {});
  cabActor(plant, '', options.field ?? {});
  return holdMs;
}
