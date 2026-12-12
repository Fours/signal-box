// A repeating timetable's cycles (the milestone 3 spec's "A timetable that repeats"). Cycle 1 is
// the file as written. Cycle `k` from 2 on runs each train as `<id>_<k>`, since a train that has
// left the railway never comes back, and keys each working `<headcode>@<k>`, with every time in it
// `(k − 1) × repeatsEvery` later. Headcodes repeat, as they do on a real railway from one day to
// the next, so the plant still shows the file's.
import type { TimetablePlan, WorkingPlan } from './plan.js';
import type { Call, Headcode, TimetableTrain, TimetableTrainId } from './types.js';

/** A train's id or a working's key, taken apart: the file's id, and the cycle. */
export interface InCycle {
  readonly id: string;
  readonly cycle: number;
}

/** A train's id in a cycle: as listed in cycle 1, `<id>_<cycle>` after. */
export const trainInCycle = (train: TimetableTrainId, cycle: number): TimetableTrainId =>
  cycle === 1 ? train : `${train}_${String(cycle)}`;

/** A working's key in a cycle: its headcode in cycle 1, `<headcode>@<cycle>` after. */
export const workingInCycle = (headcode: Headcode, cycle: number): Headcode =>
  cycle === 1 ? headcode : `${headcode}@${String(cycle)}`;

/** The cycle a train id or working key names, if `known` has its id and the plan repeats. */
function parse(
  plan: TimetablePlan,
  key: string,
  mark: string,
  known: (id: string) => boolean,
): InCycle | undefined {
  if (known(key)) return { id: key, cycle: 1 };
  if (plan.repeatsMs === null) return undefined;
  const at = key.lastIndexOf(mark);
  const id = key.slice(0, at);
  const digits = key.slice(at + 1);
  if (at < 0 || !/^[1-9]\d*$/.test(digits) || !known(id)) return undefined;
  const cycle = Number(digits);
  return cycle >= 2 && Number.isSafeInteger(cycle) ? { id, cycle } : undefined;
}

/** The train an id names, and its cycle, or undefined if it isn't one of the plan's. */
export const trainCycle = (plan: TimetablePlan, train: TimetableTrainId): InCycle | undefined =>
  parse(plan, train, '_', (id) => plan.trains.has(id));

/** The working a key names, and its cycle, or undefined if it isn't one of the plan's. */
export const workingCycle = (plan: TimetablePlan, key: Headcode): InCycle | undefined =>
  parse(plan, key, '@', (id) => plan.workings.has(id));

/** The cycle a working key is in, read from the key alone: 1 unless it ends `@<cycle>`. */
export function cycleOfKey(key: Headcode): number {
  const match = /@([1-9]\d*)$/.exec(key);
  return match === null ? 1 : Number(match[1]);
}

/** A train of any cycle, as listed but for its id. */
export function trainAt(plan: TimetablePlan, train: TimetableTrainId): TimetableTrain | undefined {
  const found = trainCycle(plan, train);
  const listed = found === undefined ? undefined : plan.trains.get(found.id);
  return listed === undefined ? undefined : { ...listed, id: train };
}

/** Cycled working plans, by plan, so a poll doesn't build each one again. Cleared as it fills. */
const built = new WeakMap<TimetablePlan, Map<Headcode, WorkingPlan>>();

/** A working of any cycle, laid out, or undefined if the key isn't one of the plan's. */
export function workingAt(plan: TimetablePlan, key: Headcode): WorkingPlan | undefined {
  const found = workingCycle(plan, key);
  if (found === undefined) return undefined;
  const base = plan.workings.get(found.id) as WorkingPlan;
  if (found.cycle === 1) return base;
  let cache = built.get(plan);
  if (cache === undefined) {
    cache = new Map();
    built.set(plan, cache);
  }
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  if (cache.size >= 8 * plan.workings.size) cache.clear();
  const { cycle } = found;
  const shiftMs = (cycle - 1) * (plan.repeatsMs as number);
  const shift = (call: Call): Call =>
    call.notBefore === undefined ? call : { ...call, notBefore: call.notBefore + shiftMs / 1000 };
  const working: WorkingPlan = {
    ...base,
    headcode: key,
    train: trainInCycle(base.train, cycle),
    cycle,
    dueMs: base.dueMs + shiftMs,
    forms: base.forms === null ? null : workingInCycle(base.forms, cycle),
    formedBy: base.formedBy === null ? null : workingInCycle(base.formedBy, cycle),
    calls: new Map([...base.calls].map(([signal, call]) => [signal, shift(call)])),
  };
  cache.set(key, working);
  return working;
}

/** A train's workings, by key, in the order it runs them, or undefined if it isn't the plan's. */
export function chainAt(
  plan: TimetablePlan,
  train: TimetableTrainId,
): readonly Headcode[] | undefined {
  const found = trainCycle(plan, train);
  const chain = found === undefined ? undefined : plan.chains.get(found.id);
  return chain?.map((h) => workingInCycle(h, (found as InCycle).cycle));
}

/** How many cycles have begun by `now`, in ms from the start of the run: 1 if it runs once. */
export function cyclesBy(plan: TimetablePlan, now: number): number {
  if (plan.repeatsMs === null) return 1;
  return Math.max(1, Math.floor(now / plan.repeatsMs) + 1);
}

/** When a cycle begins, in ms from the start of the run. */
export const cycleStartsAt = (plan: TimetablePlan, cycle: number): number =>
  (cycle - 1) * (plan.repeatsMs ?? 0);

/** Each train's first working in a cycle, in timetable order. */
export function firstWorkings(plan: TimetablePlan, cycle: number): WorkingPlan[] {
  return [...plan.chains.values()].map(
    (chain) => workingAt(plan, workingInCycle(chain[0] as Headcode, cycle)) as WorkingPlan,
  );
}

/**
 * The plan run once, as if it didn't repeat: for a run that ends when the railway is empty, such
 * as milestone 2's outcome.
 */
export const onceThrough = (plan: TimetablePlan): TimetablePlan => ({ ...plan, repeatsMs: null });
