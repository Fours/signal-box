// The bugs a rehearsal may plant in the control system, gathered from the folders that declare
// them (milestone 4, T6). A node hands each definition its own. Only the scenario's `planted`
// option reaches them: the app's entry exports none of this, and createNetwork never plants one.
import { DISPATCHER_BUGS, type DispatcherBug } from '../dispatcher/planted.js';
import { INTERLOCKING_BUGS, type InterlockingBug } from '../interlocking/planted.js';
import { TRAIN_BUGS, type TrainBug } from '../train/planted.js';

/** Every planted bug, the interlocking's, the train's computer's, then the dispatcher's. */
export const PLANTED_BUGS = [...INTERLOCKING_BUGS, ...TRAIN_BUGS, ...DISPATCHER_BUGS] as const;

export type PlantedBug = InterlockingBug | TrainBug | DispatcherBug;

/** Whether `name` is a planted bug's. */
export const isPlantedBug = (name: unknown): name is PlantedBug =>
  (PLANTED_BUGS as readonly unknown[]).includes(name);

/** What a rehearsal sets on a node that the app can't. */
export interface NodeInternals {
  /** A bug to plant in the control system the node hosts. Default none. */
  readonly planted?: PlantedBug;
}

/** Each definition's own share of a planted bug: its internals. */
export function internalsOf(planted: PlantedBug | undefined): {
  readonly area: { planted?: InterlockingBug };
  readonly train: { planted?: TrainBug };
  readonly dispatcher: { planted?: DispatcherBug };
} {
  const own = <T extends string>(bugs: readonly T[]): { planted?: T } =>
    (bugs as readonly unknown[]).includes(planted) ? { planted: planted as T } : {};
  return {
    area: own(INTERLOCKING_BUGS),
    train: own(TRAIN_BUGS),
    dispatcher: own(DISPATCHER_BUGS),
  };
}
