// The checks a timetable's shape can't express, each against its layout and naming the working,
// or the train, it's about.
import type { Layout, Route, SignalId, Step } from '../layout/index.js';
import { signalBerth, STAND_SHORT_M } from './plan.js';
import type { Timetable, Working } from './types.js';

export interface TimetableProblem {
  /** What it's about: `working 1T01`, `train u1`, or `timetable`. */
  readonly object: string;
  readonly message: string;
}

/** Every problem with a timetable whose shape is valid, against its layout. */
export function checkTimetable(timetable: Timetable, layout: Layout): TimetableProblem[] {
  const problems: TimetableProblem[] = [];
  if (timetable.layout !== layout.id) {
    problems.push({
      object: 'timetable',
      message: `runs on layout ${timetable.layout}, not ${layout.id}`,
    });
    return problems;
  }
  problems.push(...checkIds(timetable));
  problems.push(...checkBrakes(timetable));
  const routes = new Map(layout.routeTable.map((r) => [r.id, r]));
  const byHeadcode = new Map(timetable.workings.map((w) => [w.headcode, w]));
  const trains = new Map(timetable.trains.map((t) => [t.id, t]));
  for (const working of timetable.workings) {
    const report = (message: string) => {
      problems.push({ object: `working ${working.headcode}`, message });
    };
    if (!trains.has(working.train)) report(`runs train ${working.train}, which isn't listed`);
    const run = working.routes.map((id) => routes.get(id));
    const missing = working.routes.filter((_, i) => run[i] === undefined);
    for (const id of missing) report(`runs over route ${id}, which the layout doesn't have`);
    if (missing.length > 0) continue;
    const real = run as Route[];
    if (!checkChain(real, report)) continue;
    checkStart(layout, timetable, working, real, report);
    if (working.laps === true) checkLaps(layout, timetable, working, real, report);
    else checkEnd(layout, byHeadcode, working, real, report);
    checkCalls(layout, byHeadcode, working, real, report);
  }
  problems.push(...checkOneAtATime(timetable));
  problems.push(...checkRepeats(timetable));
  return problems;
}

/**
 * A repeating timetable's own checks: every working starts before the next cycle does, and no
 * train's id already ends the way a later cycle's ids do, `_` and a number. That every train's
 * last working leaves at an edge, so a cycle leaves nothing behind, `checkEnd` holds for every
 * timetable.
 */
function checkRepeats(timetable: Timetable): TimetableProblem[] {
  const every = timetable.repeatsEvery;
  if (every === undefined) return [];
  const problems: TimetableProblem[] = [];
  for (const train of timetable.trains) {
    if (/_\d+$/.test(train.id)) {
      problems.push({
        object: `train ${train.id}`,
        message: `has an id ending in _ and a number, as the timetable names its trains from its second cycle on`,
      });
    }
  }
  for (const working of timetable.workings) {
    if (working.starts.at >= every) {
      problems.push({
        object: `working ${working.headcode}`,
        message: `starts at ${String(working.starts.at)} s, not before the timetable repeats, every ${String(every)} s`,
      });
    }
  }
  return problems;
}

/** Each train's emergency brake stops it at least as hard as its service brake (decision 0025). */
function checkBrakes(timetable: Timetable): TimetableProblem[] {
  return timetable.trains
    .filter((t) => t.emergencyBraking < t.braking)
    .map((t) => ({
      object: `train ${t.id}`,
      message: `has an emergencyBraking of ${String(t.emergencyBraking)} m/s², below its braking of ${String(t.braking)} m/s²`,
    }));
}

/** Train ids and headcodes are unique. */
function checkIds(timetable: Timetable): TimetableProblem[] {
  const problems: TimetableProblem[] = [];
  const twice = (ids: readonly string[]) => ids.filter((id, i) => ids.indexOf(id) !== i);
  for (const id of new Set(twice(timetable.trains.map((t) => t.id)))) {
    problems.push({ object: `train ${id}`, message: 'is listed more than once' });
  }
  for (const id of new Set(twice(timetable.workings.map((w) => w.headcode)))) {
    problems.push({ object: `working ${id}`, message: 'is listed more than once' });
  }
  return problems;
}

/** Each route starts at the signal the one before ends at. */
function checkChain(run: readonly Route[], report: (message: string) => void): boolean {
  let ok = true;
  for (let i = 1; i < run.length; i += 1) {
    const before = run[i - 1] as Route;
    const route = run[i] as Route;
    if (before.exit !== route.entrance) {
      report(
        `route ${route.id} starts at ${route.entrance}, but ${before.id} before it ends at ${before.exit ?? before.end}`,
      );
      ok = false;
    }
  }
  return ok;
}

/** It starts where its first route does: entering at an edge onto that signal's berth, or there. */
function checkStart(
  layout: Layout,
  timetable: Timetable,
  working: Working,
  run: readonly Route[],
  report: (message: string) => void,
): void {
  const first = (run[0] as Route).entrance;
  const berth = signalBerth(layout, first);
  const section = layout.sections.find((s) => s.id === berth?.section);
  if (berth === undefined || section === undefined) return;
  const { starts } = working;
  if ('standsAt' in starts) {
    if (starts.standsAt !== first) {
      report(`stands at ${starts.standsAt}, but its first route starts at ${first}`);
    }
  } else {
    const behind = berth.direction === 'up' ? section.ends[0] : section.ends[1];
    const joint = layout.joints.find((j) => j.id === starts.enters);
    const edge =
      joint !== undefined &&
      joint.buffers !== true &&
      layout.sections.filter((s) => s.ends.includes(joint.id)).length === 1;
    if (!edge || starts.enters !== behind) {
      report(
        `enters at ${starts.enters}, which isn't the edge of the layout behind ${first}, where its first route starts`,
      );
    }
  }
  const train = timetable.trains.find((t) => t.id === working.train);
  if (train !== undefined && train.length + STAND_SHORT_M > section.length) {
    report(
      `starts on ${section.id}, ${String(section.length)} m long, too short for train ${train.id}, ${String(train.length)} m long, to stand ${String(STAND_SHORT_M)} m short of ${first}`,
    );
  }
}

/**
 * It ends by leaving at an edge, or by running to a buffer stop and forming another working of
 * the same train, which starts standing on the last section, facing back.
 */
function checkEnd(
  layout: Layout,
  byHeadcode: ReadonlyMap<string, Working>,
  working: Working,
  run: readonly Route[],
  report: (message: string) => void,
): void {
  // Every route before the last ends at a signal, since the next starts at one.
  const last = run.at(-1) as Route;
  const joint = layout.joints.find((j) => j.id === last.end);
  const buffers = last.exit === null && joint?.buffers === true;
  const edge = last.exit === null && joint?.buffers !== true;
  if (working.forms === undefined) {
    if (!edge) report(`ends at ${last.exit ?? last.end}, which isn't the edge of the layout`);
    return;
  }
  const formed = byHeadcode.get(working.forms);
  if (formed === undefined) {
    report(`forms ${working.forms}, which isn't listed`);
    return;
  }
  if (!buffers) {
    report(`forms ${working.forms}, but ends at ${last.exit ?? last.end}, not a buffer stop`);
    return;
  }
  if (formed.train !== working.train) {
    report(`forms ${formed.headcode}, which train ${formed.train} runs, not ${working.train}`);
  }
  const step = last.steps.at(-1) as Step;
  if (!facesBack(layout, formed, step)) {
    report(`forms ${formed.headcode}, which doesn't start standing on ${step.section} facing back`);
  }
}

/**
 * One that laps comes back to the signal it starts from, over more than one route, since its calls
 * are renewed as it sets the next. It never ends, so it forms nothing, and its timetable can't
 * repeat. It keeps off single lines: the dispatcher claims those a working at a time, and lets a
 * claim go once the working is past, which a lap never is.
 */
function checkLaps(
  layout: Layout,
  timetable: Timetable,
  working: Working,
  run: readonly Route[],
  report: (message: string) => void,
): void {
  const first = (run[0] as Route).entrance;
  const last = run.at(-1) as Route;
  if (last.exit !== first) {
    report(`laps, but ends at ${last.exit ?? last.end}, not at ${first}, where it starts`);
  }
  if (run.length < 2) report('laps over one route, but needs two or more');
  if (working.forms !== undefined) {
    report(`laps, so it never ends, but forms ${working.forms}`);
  }
  if (timetable.repeatsEvery !== undefined) {
    report('laps, so it never leaves the railway, but the timetable repeats');
  }
  const over = new Set(run.flatMap((r) => r.steps.map((s) => s.section)));
  for (const line of layout.singleLines ?? []) {
    if (line.sections.some((s) => over.has(s))) {
      report(`laps over single line ${line.id}, which it would never let go`);
    }
  }
}

/** Whether a working starts standing on the section `step` ends on, facing back along it. */
function facesBack(layout: Layout, formed: Working, step: Step): boolean {
  const berth =
    'standsAt' in formed.starts ? signalBerth(layout, formed.starts.standsAt) : undefined;
  return berth?.section === step.section && berth.direction !== step.direction;
}

/** Every call is at a signal on the path, or where the working it forms starts. */
function checkCalls(
  layout: Layout,
  byHeadcode: ReadonlyMap<string, Working>,
  working: Working,
  run: readonly Route[],
  report: (message: string) => void,
): void {
  const on = new Set<SignalId>(
    run.flatMap((r) => (r.exit === null ? [r.entrance] : [r.entrance, r.exit])),
  );
  const formed = working.forms === undefined ? undefined : byHeadcode.get(working.forms);
  if (formed !== undefined && 'standsAt' in formed.starts) on.add(formed.starts.standsAt);
  const seen = new Set<SignalId>();
  for (const call of working.calls) {
    if (!layout.signals.some((s) => s.id === call.signal) || !on.has(call.signal)) {
      report(`calls at ${call.signal}, which isn't on its path`);
    }
    if (seen.has(call.signal)) report(`calls at ${call.signal} more than once`);
    seen.add(call.signal);
  }
}

/**
 * No train has two workings at once: each train's first working is the one no other forms, and
 * every other is formed by the one before it.
 */
function checkOneAtATime(timetable: Timetable): TimetableProblem[] {
  const problems: TimetableProblem[] = [];
  const formed = new Map<string, string[]>();
  for (const w of timetable.workings) {
    if (w.forms !== undefined) formed.set(w.forms, [...(formed.get(w.forms) ?? []), w.headcode]);
  }
  for (const [headcode, by] of formed) {
    if (by.length > 1) {
      problems.push({ object: `working ${headcode}`, message: `is formed by ${by.join(' and ')}` });
    }
  }
  for (const train of new Set(timetable.workings.map((w) => w.train))) {
    const firsts = timetable.workings.filter((w) => w.train === train && !formed.has(w.headcode));
    if (firsts.length === 0) {
      const looped = timetable.workings.find((w) => w.train === train) as Working;
      problems.push({
        object: `working ${looped.headcode}`,
        message: `is one of train ${train}'s workings, which form each other in a loop`,
      });
    } else if (firsts.length > 1) {
      problems.push({
        object: `working ${(firsts[1] as Working).headcode}`,
        message: `runs train ${train} while ${(firsts[0] as Working).headcode} does: a train's later workings must each be formed by the one before`,
      });
    }
  }
  return problems;
}
