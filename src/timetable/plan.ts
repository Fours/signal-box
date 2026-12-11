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

/** One working, laid out on the layout. */
export interface WorkingPlan {
  readonly working: Working;
  readonly headcode: Headcode;
  readonly train: TimetableTrainId;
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
  /** The working it forms, and the one it's formed by, if any. */
  readonly forms: Headcode | null;
  readonly formedBy: Headcode | null;
  /** Its calls, by signal. */
  readonly calls: ReadonlyMap<SignalId, Call>;
}

/** A timetable laid out on its layout. */
export interface TimetablePlan {
  readonly timetable: Timetable;
  readonly layout: Layout;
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
      index,
      dueMs: working.starts.at * 1000,
      routes: run,
      signals: [...run.map((r) => r.entrance), last.exit],
      path: run.flatMap((r) => r.steps),
      end: last.end,
      forms: working.forms ?? null,
      formedBy: formedBy.get(working.headcode) ?? null,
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
    workings: byHeadcode,
    trains: new Map(timetable.trains.map((t) => [t.id, t])),
    chains,
    singleLines: layout.singleLines ?? [],
  };
}

/** Where a working's train first stands: the berth of its first route's signal. */
export function startBerth(plan: TimetablePlan, headcode: Headcode): Step {
  const working = plan.workings.get(headcode) as WorkingPlan;
  return signalBerth(plan.layout, working.signals[0] as SignalId) as Step;
}
