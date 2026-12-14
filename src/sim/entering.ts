// Putting a timetable's trains on the railway: the plant's business, not the dispatcher's (the
// spec's "The dispatcher"). A train whose first working stands at a signal is placed there at once;
// one that enters at an edge is placed on the edge section once it's due and the section is clear.
// Each stands `STAND_SHORT_M` short of its first signal, held, and its computer is woken. A
// repeating timetable's later cycles are placed the same way, each train of cycle `k` once the
// cycle has begun: one that stands at a signal appears there as soon as its section is clear.
import type { Step } from '../layout/index.js';
import type { Plant, TrainSpec } from '../plant/index.js';
import {
  cycleStartsAt,
  firstWorkings,
  STAND_SHORT_M,
  startBerth,
  trainAt,
  type TimetablePlan,
  type TimetableTrainId,
  type WorkingPlan,
} from '../timetable/index.js';

/** The train a working starts, standing at its first signal, driven from its cab. */
export function startingTrain(plan: TimetablePlan, working: WorkingPlan): TrainSpec {
  const train = trainAt(plan, working.train);
  if (train === undefined) throw new RangeError(`No train ${working.train} in the timetable`);
  const berth = startBerth(plan, working);
  const section = plan.layout.sections.find((s) => s.id === berth.section);
  return {
    ...train,
    headcode: working.working.headcode,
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

/** When a first working's train may be placed, in ms from the start of the run. */
const placeableFrom = (plan: TimetablePlan, working: WorkingPlan): number =>
  'standsAt' in working.working.starts ? cycleStartsAt(plan, working.cycle) : working.dueMs;

/**
 * Places each train's first working: those standing at a signal at once, and those entering at an
 * edge on the plant's first tick at or after they're due with the edge section clear, calling
 * `wake` for each once it's placed. A repeating timetable's later cycles join the queue as each
 * begins, in timetable order, so a late cycle's trains are placed before the next one's.
 * @returns A function that stops placing trains still to enter.
 */
export function placeTimetabledTrains(
  plant: Plant,
  plan: TimetablePlan,
  wake: (train: TimetableTrainId) => void,
  /** When the timetable's time 0 is on the plant's clock, in ms. */
  startsAt = 0,
): () => void {
  const place = (working: WorkingPlan): void => {
    plant.placeTrain(startingTrain(plan, working));
    wake(working.train);
  };
  const waiting: WorkingPlan[] = [];
  for (const working of firstWorkings(plan, 1)) {
    if ('standsAt' in working.working.starts) place(working);
    else waiting.push(working);
  }
  const repeats = plan.repeatsMs !== null;
  if (waiting.length === 0 && !repeats) return () => undefined;
  let nextCycle = 2;
  const stop = plant.field.onTick((at) => {
    const now = at - startsAt;
    while (repeats && now >= cycleStartsAt(plan, nextCycle)) {
      waiting.push(...firstWorkings(plan, nextCycle));
      nextCycle += 1;
    }
    // A train placed on this tick isn't in the plant until the next, so the sections it takes are
    // kept here, or two trains due at one edge would both be placed on it.
    const taken = new Set<string>();
    for (const working of [...waiting]) {
      if (now < placeableFrom(plan, working)) continue;
      const berth = startBerth(plan, working);
      if (taken.has(berth.section) || occupied(plant, berth)) continue;
      taken.add(berth.section);
      waiting.splice(waiting.indexOf(working), 1);
      place(working);
    }
    if (waiting.length === 0 && !repeats) stop();
  });
  return stop;
}
