// Putting a timetable's trains on the railway: the plant's business, not the dispatcher's (the
// spec's "The dispatcher"). A train whose first working stands at a signal is placed there at once;
// one that enters at an edge is placed on the edge section once it's due and the section is clear.
// Each stands `STAND_SHORT_M` short of its first signal, held, and its computer is woken.
import type { Step } from '../layout/index.js';
import type { Plant, TrainSpec } from '../plant/index.js';
import {
  STAND_SHORT_M,
  startBerth,
  type TimetablePlan,
  type TimetableTrainId,
  type WorkingPlan,
} from '../timetable/index.js';

/** The train a working starts, standing at its first signal, driven from its cab. */
export function startingTrain(plan: TimetablePlan, working: WorkingPlan): TrainSpec {
  const train = plan.trains.get(working.train);
  if (train === undefined) throw new RangeError(`No train ${working.train} in the timetable`);
  const berth = startBerth(plan, working.headcode);
  const section = plan.layout.sections.find((s) => s.id === berth.section);
  return {
    ...train,
    headcode: working.headcode,
    head: {
      section: berth.section,
      offset: (section?.length ?? 0) - STAND_SHORT_M,
      direction: berth.direction,
    },
    driver: 'cab',
  };
}

/** Whether any train in the plant has a step on the section. */
const occupied = (plant: Plant, step: Step): boolean =>
  Object.values(plant.snapshot().trains).some((t) =>
    t.steps.some((s) => s.section === step.section),
  );

/**
 * Places each train's first working: those standing at a signal at once, and those entering at an
 * edge on the plant's first tick at or after they're due with the edge section clear, calling
 * `wake` for each once it's placed.
 * @returns A function that stops placing trains still to enter.
 */
export function placeTimetabledTrains(
  plant: Plant,
  plan: TimetablePlan,
  wake: (train: TimetableTrainId) => void,
  /** When the timetable's time 0 is on the plant's clock, in ms. */
  startsAt = 0,
): () => void {
  const firsts = [...plan.chains.values()].map(
    (chain) => plan.workings.get(chain[0] as string) as WorkingPlan,
  );
  const place = (working: WorkingPlan): void => {
    plant.placeTrain(startingTrain(plan, working));
    wake(working.train);
  };
  const waiting: WorkingPlan[] = [];
  for (const working of firsts) {
    if ('standsAt' in working.working.starts) place(working);
    else waiting.push(working);
  }
  if (waiting.length === 0) return () => undefined;
  const stop = plant.field.onTick((at) => {
    for (const working of [...waiting]) {
      if (at - startsAt < working.dueMs) continue;
      if (occupied(plant, startBerth(plan, working.headcode))) continue;
      waiting.splice(waiting.indexOf(working), 1);
      place(working);
    }
    if (waiting.length === 0) stop();
  });
  return stop;
}
