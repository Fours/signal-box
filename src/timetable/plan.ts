// A checked timetable's workings, laid out on its layout: the routes, signals and track each runs
// over, which working forms which, and when each is due. The dispatcher and the sim work from it.
import type { JointId, Layout, Route, SignalId, SingleLine, Step } from '../layout/index.js';
import type {
  Call,
  Headcode,
  Timetable,
  TimetableTrain,
  TimetableTrainId,
  Working,
} from './types.js';

/** How far short of a signal a train stands when it's placed, as a computer stops, in metres. */
export const STAND_SHORT_M = 20;

/** The step right behind a signal, facing it: where a train stands to start from it. */
export function signalBerth(layout: Layout, signal: SignalId): Step | undefined {
  const found = layout.signals.find((s) => s.id === signal);
  const section = layout.sections.find((s) => s.id === found?.section);
  if (found === undefined || section === undefined) return undefined;
  return { section: section.id, direction: found.end === section.ends[1] ? 'up' : 'down' };
}

/**
 * One working, laid out on the layout, in one cycle of the timetable. In cycle 1 its headcode and
 * train are the file's; from cycle 2 on they're keyed by the cycle, and its times are later
 * (`cycles.ts`).
 */
export interface WorkingPlan {
  /** The working as the file has it. */
  readonly working: Working;
  /** The working's key: its headcode, or from cycle 2 on `<headcode>@<cycle>`. */
  readonly headcode: Headcode;
  /** The train that runs it: as listed, or from cycle 2 on `<id>_<cycle>`. */
  readonly train: TimetableTrainId;
  /** The cycle of the timetable it's in, from 1. */
  readonly cycle: number;
  /** Its place in the file, for ties in timetable order. */
  readonly index: number;
  /** When its first route may be set, in ms from the start of the run. */
  readonly dueMs: number;
  readonly routes: readonly Route[];
  /**
   * The signal each route starts at, in order, then the last route's exit signal, or null when
   * it runs to the end of the track.
   */
  readonly signals: readonly (SignalId | null)[];
  /** The track its routes run over, in order. */
  readonly path: readonly Step[];
  /** The joint its last route ends at: the edge it leaves at, or the buffer stop it runs to. */
  readonly end: JointId;
  /** The working it forms, and the one it's formed by, if any, by key. */
  readonly forms: Headcode | null;
  readonly formedBy: Headcode | null;
  /** Whether it runs its routes round and round, for ever: its last ends where its first starts. */
  readonly laps: boolean;
  /** Its calls, by signal, with each `notBefore` in its cycle. */
  readonly calls: ReadonlyMap<SignalId, Call>;
}

/**
 * A timetable laid out on its layout. Its maps hold cycle 1, as the file has it; `cycles.ts`
 * reaches the working or train of any cycle.
 */
export interface TimetablePlan {
  readonly timetable: Timetable;
  readonly layout: Layout;
  /** How often it runs again, in ms, or null if it runs once. */
  readonly repeatsMs: number | null;
  /** Every working by headcode, in timetable order: by when it's due, then by its place. */
  readonly workings: ReadonlyMap<Headcode, WorkingPlan>;
  /** Each train, and its workings in the order it runs them. */
  readonly trains: ReadonlyMap<TimetableTrainId, TimetableTrain>;
  readonly chains: ReadonlyMap<TimetableTrainId, readonly Headcode[]>;
  /** The single-line stretches of the layout. */
  readonly singleLines: readonly SingleLine[];
}

/**
 * Lays out a timetable that has passed its checks. Undefined behaviour for one that hasn't:
 * `loadTimetable` returns this, so nothing else need call it.
 */
export function planTimetable(timetable: Timetable, layout: Layout): TimetablePlan {
  const routes = new Map(layout.routeTable.map((r) => [r.id, r]));
  const formedBy = new Map<Headcode, Headcode>();
  for (const w of timetable.workings) if (w.forms !== undefined) formedBy.set(w.forms, w.headcode);
  const plans = timetable.workings.map((working, index): WorkingPlan => {
    const run = working.routes.map((id) => routes.get(id) as Route);
    const last = run.at(-1) as Route;
    return {
      working,
      headcode: working.headcode,
      train: working.train,
      cycle: 1,
      index,
      dueMs: working.starts.at * 1000,
      routes: run,
      signals: [...run.map((r) => r.entrance), last.exit],
      path: run.flatMap((r) => r.steps),
      end: last.end,
      forms: working.forms ?? null,
      formedBy: formedBy.get(working.headcode) ?? null,
      laps: working.laps === true,
      calls: new Map(working.calls.map((c) => [c.signal, c])),
    };
  });
  plans.sort((a, b) => a.dueMs - b.dueMs || a.index - b.index);
  const chains = new Map<TimetableTrainId, Headcode[]>();
  const byHeadcode = new Map(plans.map((p) => [p.headcode, p]));
  for (const plan of plans) {
    if (plan.formedBy !== null) continue;
    const chain: Headcode[] = [];
    for (let at: WorkingPlan | undefined = plan; at !== undefined;) {
      chain.push(at.headcode);
      at = at.forms === null ? undefined : byHeadcode.get(at.forms);
    }
    chains.set(plan.train, chain);
  }
  return {
    timetable,
    layout,
    repeatsMs: timetable.repeatsEvery === undefined ? null : timetable.repeatsEvery * 1000,
    workings: byHeadcode,
    trains: new Map(timetable.trains.map((t) => [t.id, t])),
    chains,
    singleLines: layout.singleLines ?? [],
  };
}

/** Where a working's train first stands: the berth of its first route's signal. */
export function startBerth(plan: TimetablePlan, working: WorkingPlan): Step {
  return signalBerth(plan.layout, working.signals[0] as SignalId) as Step;
}
