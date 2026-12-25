// What the dispatcher decides on each poll, from what the areas say and what it has journaled
// (the spec's "The dispatcher"). Pure: the actor gathers the areas' statuses, and persists and
// sends what this returns.
import type { AreaStatus, Occupancy, TrainReport } from '../interlocking/index.js';
import type { AreaId, RouteId, SectionId, SignalId, SingleLine, Step } from '../layout/index.js';
import {
  chainAt,
  cyclesBy,
  signalBerth,
  trainAt,
  trainCycle,
  trainInCycle,
  workingAt,
  workingInCycle,
  type Call,
  type Headcode,
  type TimetablePlan,
  type TimetableTrainId,
  type WorkingPlan,
} from '../timetable/index.js';
import { onDispatcherEvent } from './fold.js';
import type { DispatcherBug } from './planted.js';
import type { Claim, DispatcherEvent, DispatcherState } from './protocol.js';

/** Where an area's authority for a train ends. */
export type AuthorityEnd = AreaStatus['trains'][string]['end'];

/** What the areas said on one poll, read the way the dispatcher needs it. */
export interface View {
  /** Whether every area answered. */
  readonly complete: boolean;
  /** Where each area that knows the train has its authority end. */
  ends(train: TimetableTrainId): readonly AuthorityEnd[];
  /** The train's latest report to any area, if one has heard from it this run. */
  report(train: TimetableTrainId): TrainReport | undefined;
  /** Whether any area knows the train. */
  known(train: TimetableTrainId): boolean;
  /** Whether a section is occupied, as its own area believes, or unknown if it didn't answer. */
  occupied(section: SectionId): Occupancy;
  /** A route's phase in its area, `unset` if it isn't set, or undefined if the area didn't answer. */
  routePhase(route: RouteId): string | undefined;
  /**
   * The routes left with nothing to do, in each area that answered, in route id order, which only
   * a cancel lets go:
   *
   * - `releasing`, with no train's authority there running through it, still locking a section,
   *   and every section it still locks known to be clear. A train ran through while its area was
   *   down, so the area never saw its sections release. The cancel approach locks it, and its
   *   timer releases it. One that locks no section any more waits only on its overlap's timer,
   *   which the area runs from its state, through restarts, so it's left to the area: a boundary
   *   route, just crossed, waits so for its overlap in the neighbour (milestone 3, T5).
   * - `cleared`, with no train's authority there running through it or ending at its entrance. It
   *   was set for a train that has gone, such as one a neighbour asked the area to expect after
   *   the train had passed, whose authority lapsed. The cancel releases it at once if its approach
   *   is clear.
   * - `set`, once every area has answered, with no train's authority in any of them ending at its
   *   entrance: the dispatcher sets a route only for a train whose authority ends there, which may
   *   be the neighbour's, behind a boundary signal. Its train's authority lapsed before its signal
   *   cleared, and the train may since have registered again inside it, so it can neither clear
   *   nor release (T8's hunt). The cancel releases it at once.
   *
   * Every train the dispatcher runs is driven from its cab, so a cleared route no authority reaches
   * has nobody coming to it.
   */
  stranded(): readonly { readonly route: RouteId; readonly area: AreaId }[];
}

const endsAt = (end: AuthorityEnd, signal: SignalId): boolean =>
  ('signal' in end && end.signal === signal) || ('boundary' in end && end.boundary === signal);

/** The areas' statuses, for one poll. */
export function viewOf(plan: TimetablePlan, statuses: readonly (AreaStatus | null)[]): View {
  const answered = statuses.filter((s): s is AreaStatus => s !== null);
  const byArea = new Map(answered.map((s) => [s.area, s]));
  const sectionArea = new Map(plan.layout.sections.map((s) => [s.id, s.area]));
  const routeArea = new Map(
    plan.layout.routeTable.map((r) => [r.id, plan.layout.signalAreas[r.entrance] as AreaId]),
  );
  const entrance = new Map(plan.layout.routeTable.map((r) => [r.id, r.entrance]));
  const complete = plan.layout.areas.every((a) => byArea.has(a.id));
  const authoritiesOf = (status: AreaStatus) =>
    Object.values(status.trains).flatMap((t) => (t.replaced === null ? [t] : [t, t.replaced]));
  const everywhere = answered.flatMap(authoritiesOf);
  const nobodyAt = (authorities: readonly { end: AuthorityEnd }[], route: RouteId) => {
    const signal = entrance.get(route) ?? '';
    return !authorities.some((a) => endsAt(a.end, signal));
  };
  return {
    complete,
    ends: (train) =>
      answered.flatMap((s) => (s.trains[train] === undefined ? [] : [s.trains[train].end])),
    report(train) {
      let latest: TrainReport | undefined;
      for (const s of answered) {
        const r = s.reports[train];
        if (r !== undefined && (latest === undefined || r.seq > latest.seq)) latest = r;
      }
      return latest;
    },
    known: (train) => answered.some((s) => s.trains[train] !== undefined),
    occupied(section) {
      const area = sectionArea.get(section);
      return (
        (area === undefined ? undefined : byArea.get(area)?.sections[section]?.occupied) ??
        'unknown'
      );
    },
    routePhase(route) {
      const area = routeArea.get(route);
      return area === undefined ? undefined : byArea.get(area)?.routes[route]?.phase;
    },
    stranded: () =>
      answered.flatMap((status) => {
        const authorities = authoritiesOf(status);
        const through = new Set(authorities.flatMap((a) => a.routes.map((r) => r.route)));
        const sections = Object.values(status.sections);
        const nothingIn = (route: RouteId) =>
          sections.some((s) => s.lockedBy.includes(route)) &&
          sections.every((s) => s.occupied === false || !s.lockedBy.includes(route));
        return Object.entries(status.routes)
          .filter(
            ([route, lock]) =>
              !through.has(route) &&
              ((lock.phase === 'releasing' && nothingIn(route)) ||
                (lock.phase === 'cleared' && nobodyAt(authorities, route)) ||
                (lock.phase === 'set' && complete && nobodyAt(everywhere, route))),
          )
          .map(([route]) => ({ route, area: status.area }))
          .sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : 0));
      }),
  };
}

/** A route to ask an area to set, for a working. */
export interface RouteAsk {
  readonly working: Headcode;
  readonly route: RouteId;
  readonly area: AreaId;
}

/**
 * What one poll decides: events to journal, then routes to ask for, routes to cancel, and trains
 * to turn round.
 */
export interface Decision {
  readonly events: readonly DispatcherEvent[];
  readonly asks: readonly RouteAsk[];
  /**
   * Routes left releasing with nothing in them (`View.stranded`), to cancel: asked again on every
   * poll until the area has approach locked them, so nothing about them is journaled.
   */
  readonly cancels: readonly { readonly route: RouteId; readonly area: AreaId }[];
  readonly changeEnds: readonly { readonly train: TimetableTrainId; readonly berth: SignalId }[];
}

/**
 * How far through its routes a working's train has authority: `i` when it ends at the signal its
 * `i`th route starts at, the number of routes when it runs to the last one's end, or -1.
 */
export function reachOf(working: WorkingPlan, ends: readonly AuthorityEnd[]): number {
  if (ends.some((e) => 'joint' in e && e.joint === working.end)) return working.routes.length;
  for (let i = working.routes.length - 1; i >= 0; i -= 1) {
    const signal = working.signals[i] as SignalId;
    if (ends.some((e) => endsAt(e, signal))) return i;
  }
  return -1;
}

/**
 * The route a working's train needs next, by index: `reachOf`, unless the train stands at the
 * berth of a signal one area's authority ends at, with that signal's route unset. The area behind
 * let its authority lapse, and it registered again at the berth, while the area ahead kept the
 * authority it had already given it, beyond that route (T8's hunt).
 */
function nextOf(poll: Poll, w: WorkingPlan, train: TimetableTrainId): number {
  const ends = poll.view.ends(train);
  const report = poll.view.report(train);
  for (const end of ends) {
    if (!('signal' in end)) continue;
    const k = reachOf(w, [end]);
    const route = w.routes[k];
    if (route === undefined || poll.view.routePhase(route.id) !== 'unset') continue;
    if (standing(report, signalBerth(poll.plan.layout, end.signal))) return k;
  }
  return reachOf(w, ends);
}

/** Where along a working's path the head is, or -1 if it isn't on it. */
export function headIndex(working: WorkingPlan, report: TrainReport | undefined): number {
  if (report === undefined) return -1;
  return working.path.findIndex(
    (s) => s.section === report.head.section && s.direction === report.head.direction,
  );
}

/** The last place along a working's path where it runs over any of the sections. */
function lastIndexOf(working: WorkingPlan, sections: ReadonlySet<SectionId>): number {
  for (let i = working.path.length - 1; i >= 0; i -= 1) {
    if (sections.has((working.path[i] as Step).section)) return i;
  }
  return -1;
}

/**
 * Where a train stops beyond a stretch: the last section of the first route, from the `k`th on,
 * that runs past the stretch's last section on the working's path.
 */
export function placeBeyond(working: WorkingPlan, k: number, line: SingleLine): SectionId {
  const last = lastIndexOf(working, new Set(line.sections));
  let end = 0;
  for (const [j, route] of working.routes.entries()) {
    end += route.steps.length;
    if (j >= k && end - 1 > last) return (route.steps.at(-1) as Step).section;
  }
  return (working.path.at(-1) as Step).section;
}

/** Whether the train stands still facing along `step`, on its section, as it last reported. */
const standing = (report: TrainReport | undefined, step: Step | undefined): boolean =>
  report !== undefined &&
  step !== undefined &&
  report.speed === 0 &&
  report.head.section === step.section &&
  report.head.direction === step.direction;

/**
 * The working a train of any cycle is on, by key: its first that hasn't ended, or undefined once
 * all have, as every working of a cycle before `fromCycle` has.
 */
export function currentWorking(
  plan: TimetablePlan,
  state: DispatcherState,
  train: TimetableTrainId,
): Headcode | undefined {
  const cycle = trainCycle(plan, train)?.cycle ?? 0;
  if (cycle < state.fromCycle) return undefined;
  return chainAt(plan, train)?.find((h) => state.workings[h]?.phase !== 'ended');
}

/**
 * Ends a repeating timetable's oldest open cycles that have every working ended, so the state
 * keeps only the cycles still running.
 */
function endCycles(poll: Poll): void {
  if (poll.plan.repeatsMs === null) return;
  for (;;) {
    const cycle = poll.state.fromCycle;
    const keys = [...poll.plan.workings.keys()].map((h) => workingInCycle(h, cycle));
    if (!keys.every((h) => poll.state.workings[h]?.phase === 'ended')) return;
    add(poll, { type: 'cycleEnded', cycle });
  }
}

/** One poll as it's decided: what's known, and what's been decided so far. */
interface Poll {
  readonly plan: TimetablePlan;
  readonly view: View;
  readonly now: number;
  readonly pending: ReadonlySet<RouteId>;
  /** The routes refused for a conflict and still wanted, the longest waiting first. */
  readonly waiting: readonly RouteId[];
  /** The bug a rehearsal planted, or null: always null outside one (T6). */
  readonly planted: DispatcherBug | null;
  /** The state, with every event decided so far folded in. */
  state: DispatcherState;
  readonly events: DispatcherEvent[];
  readonly asks: RouteAsk[];
  readonly changeEnds: { train: TimetableTrainId; berth: SignalId }[];
}

/** Decides an event: journals it, and folds it into what the rest of the poll sees. */
function add(poll: Poll, event: DispatcherEvent): void {
  poll.events.push(event);
  poll.state = onDispatcherEvent(poll.state, event);
}

const workingOf = (poll: Poll, h: Headcode): WorkingPlan => workingAt(poll.plan, h) as WorkingPlan;

/**
 * Whether the train has passed the sections: it's on a later working than the claim's, when
 * `later` says that's enough, or its head is beyond them on the working it's on now.
 */
function passed(poll: Poll, claim: Claim, sections: readonly SectionId[], later: boolean): boolean {
  const current = currentWorking(poll.plan, poll.state, claim.train);
  if (current === undefined || (later && current !== claim.working)) return true;
  const w = workingOf(poll, current);
  const last = lastIndexOf(w, new Set(sections));
  return last < 0 || headIndex(w, poll.view.report(claim.train)) > last;
}

/**
 * Lets go of claims: a stretch once it's clear and its train is past it, or on to its next
 * working; a place once it's clear and its train is past it on the working it's on now, which may
 * run back over it.
 */
function releaseClaims(poll: Poll): void {
  const clear = (sections: readonly SectionId[]) =>
    sections.every((section) => poll.view.occupied(section) === false);
  for (const line of poll.plan.singleLines) {
    const claim = poll.state.stretches[line.id];
    if (claim !== undefined && clear(line.sections) && passed(poll, claim, line.sections, true)) {
      add(poll, { type: 'stretchReleased', stretch: line.id });
    }
  }
  for (const [place, claim] of Object.entries(poll.state.places)) {
    if (clear([place]) && passed(poll, claim, [place], false)) {
      add(poll, { type: 'placeReleased', place });
    }
  }
}

/** Claims each stretch the working's `k`th route runs onto, with the place beyond, if it can. */
function claimStretches(poll: Poll, train: TimetableTrainId, h: Headcode, k: number): boolean {
  // Planted: no-single-line-claim sets routes onto a single line without claiming it.
  if (poll.planted === 'no-single-line-claim') return true;
  const w = workingOf(poll, h);
  const route = w.routes[k] as WorkingPlan['routes'][number];
  for (const line of poll.plan.singleLines) {
    if (!route.steps.some((st) => line.sections.includes(st.section))) continue;
    const holder = poll.state.stretches[line.id];
    if (holder?.train === train && holder.working === h) continue;
    if (holder !== undefined) return false;
    const place = placeBeyond(w, k, line);
    const placed = poll.state.places[place];
    if (placed !== undefined && placed.train !== train) return false;
    add(poll, { type: 'claimed', train, working: h, stretch: line.id, place });
  }
  return true;
}

/**
 * A working not yet started: its train's first working, standing at a signal, claims the place it
 * stands, unless it laps, since one that laps keeps off the single lines places are claimed for.
 * It starts once the train has authority to its first signal.
 */
function startWorking(poll: Poll, train: TimetableTrainId, h: Headcode): void {
  const w = workingOf(poll, h);
  const { starts } = w.working;
  if (w.formedBy === null && !w.laps && 'standsAt' in starts) {
    const berth = signalBerth(poll.plan.layout, starts.standsAt) as Step;
    if (poll.state.places[berth.section] === undefined) {
      add(poll, { type: 'claimed', train, working: h, stretch: null, place: berth.section });
    }
  }
  if (poll.view.ends(train).some((e) => endsAt(e, w.signals[0] as SignalId))) {
    add(poll, { type: 'workingStarted', working: h });
  }
}

/**
 * Whether the working has ended: one that forms another, once the train has authority from the
 * signal that one starts at; one that leaves, once it's leaving and every area has let its train
 * go. A train every area has let go before that has had its authority lapse, and is still there.
 * One whose authority lapsed as it was leaving is still there too, and is taken up again
 * (`leavingAgain`).
 */
function hasEnded(poll: Poll, train: TimetableTrainId, w: WorkingPlan): boolean {
  if (w.forms !== null) {
    const berth = workingOf(poll, w.forms).signals[0] as SignalId;
    return poll.view.ends(train).some((e) => endsAt(e, berth));
  }
  const leaving = poll.state.workings[w.headcode]?.phase === 'leaving';
  return leaving && poll.view.complete && !poll.view.known(train);
}

/**
 * Whether the train may leave a signal, given its call there, if any: once the call is seen, its
 * dwell is over, and it's no earlier than the call's `notBefore`. Journals the call when the train
 * is seen standing at `step`.
 */
function callKept(
  poll: Poll,
  h: Headcode,
  call: Call | undefined,
  step: Step | undefined,
): boolean {
  if (call === undefined) return true;
  const { signal } = call;
  const seen = poll.state.workings[h]?.calls[signal];
  if (seen?.departed === true) return true;
  if (seen === undefined) {
    const report = poll.view.report(workingOf(poll, h).train);
    if (standing(report, step)) add(poll, { type: 'called', working: h, signal, at: poll.now });
    return false;
  }
  return poll.now >= seen.at + call.dwell * 1000 && poll.now >= (call.notBefore ?? 0) * 1000;
}

/** How long a train of any cycle is, in metres: its platform is longer, as the timetable's checks see. */
const lengthOf = (plan: TimetablePlan, train: TimetableTrainId): number =>
  trainAt(plan, train)?.length ?? 0;

/**
 * Where the working's routes end. At the end of the track it leaves by, it's leaving. At a buffer
 * stop it calls, then the train changes ends to the signal the working it forms starts at. Not
 * while its tail is still outside the platform, as an emergency stop can leave it: turned round
 * there, its head would be past that signal, where nothing can register it (milestone 7, T8: seed
 * 1723 of `nodes`, u1 stopped with its tail over T_P2, the stop lifted, and its radio losing that).
 */
function turnRound(poll: Poll, train: TimetableTrainId, h: Headcode, w: WorkingPlan): void {
  if (w.forms === null) {
    if (poll.state.workings[h]?.phase !== 'leaving') add(poll, { type: 'leaving', working: h });
    return;
  }
  const berth = workingOf(poll, w.forms).signals[0] as SignalId;
  const head = poll.view.report(train)?.head;
  if (head === undefined || head.offset < lengthOf(poll.plan, train)) return;
  // A turnround is a call, of no dwell unless the timetable gives one.
  const call = w.calls.get(berth) ?? { signal: berth, dwell: 0 };
  if (callKept(poll, h, call, w.path.at(-1))) poll.changeEnds.push({ train, berth });
}

/**
 * Whether a route one that laps wants next conflicts with one refused before it. Trains are taken
 * in timetable order, so without this the earlier of two that lap would take a diamond again as
 * soon as it was free, on every lap, and the other would never cross. On a railway its trains
 * leave, order is enough: each runs out of routes.
 */
function givesWay(poll: Poll, w: WorkingPlan, route: RouteId): boolean {
  if (!w.laps) return false;
  const conflicts = poll.plan.layout.conflicts[route] ?? [];
  const first = poll.waiting.find((r) => r === route || conflicts.includes(r));
  return first !== undefined && first !== route;
}

/** Takes one train a step on along its working: ends, turns or calls, claims and asks. */
function advance(poll: Poll, train: TimetableTrainId, h: Headcode): void {
  const w = workingOf(poll, h);
  if (poll.state.workings[h] === undefined) {
    startWorking(poll, train, h);
    return;
  }
  if (hasEnded(poll, train, w)) {
    add(poll, { type: 'workingEnded', working: h });
    return;
  }
  const k = nextOf(poll, w, train);
  if (k < 0) return;
  if (k === w.routes.length) {
    turnRound(poll, train, h, w);
    return;
  }
  if (k === 0 && poll.now < w.dueMs) return;
  const signal = w.signals[k] as SignalId;
  if (!callKept(poll, h, w.calls.get(signal), signalBerth(poll.plan.layout, signal))) return;
  const route = w.routes[k] as WorkingPlan['routes'][number];
  if (poll.view.routePhase(route.id) !== 'unset' || poll.pending.has(route.id)) return;
  if (givesWay(poll, w, route.id)) return;
  if (!claimStretches(poll, train, h, k)) return;
  poll.asks.push({
    working: h,
    route: route.id,
    area: poll.plan.layout.signalAreas[signal] as AreaId,
  });
}

/**
 * A train that every area let go as it was leaving, so that its last working ended, and that an
 * area knows again: its authority lapsed, as its radio failed, and it's still there (T8's hunt). Its
 * working is leaving again, to ask for the routes it still needs.
 */
function leavingAgain(poll: Poll): void {
  const { plan, state, view } = poll;
  for (let cycle = state.fromCycle; cycle <= cyclesBy(plan, poll.now); cycle += 1) {
    for (const listed of plan.chains.keys()) {
      const train = trainInCycle(listed, cycle);
      const last = chainAt(plan, train)?.at(-1);
      if (last === undefined || state.workings[last]?.phase !== 'ended') continue;
      if (workingOf(poll, last).forms === null && view.known(train)) {
        add(poll, { type: 'leaving', working: last });
      }
    }
  }
}

/**
 * Every train of each cycle begun by `now` and not yet ended, on the working it's on, in timetable
 * order: by when that's due, then by its place in the file, so a late cycle's trains go before the
 * next cycle's.
 */
function trainsToAdvance(poll: Poll): { train: TimetableTrainId; current: Headcode }[] {
  const { plan } = poll;
  const trains: { train: TimetableTrainId; current: Headcode }[] = [];
  for (let cycle = poll.state.fromCycle; cycle <= cyclesBy(plan, poll.now); cycle += 1) {
    for (const listed of plan.chains.keys()) {
      const train = trainInCycle(listed, cycle);
      const current = currentWorking(plan, poll.state, train);
      if (current !== undefined) trains.push({ train, current });
    }
  }
  return trains.sort((a, b) => {
    const [x, y] = [workingOf(poll, a.current), workingOf(poll, b.current)];
    return x.dueMs - y.dueMs || x.index - y.index;
  });
}

/**
 * Decides one poll: releases claims the train has passed, takes up a working whose train left only
 * by its authority lapsing, then, for each train in timetable order,
 * starts and ends its working, records its calls, claims single lines, and asks for its next route,
 * or tells it to change ends, and last ends any cycle every working of which has. `now` is in ms
 * from the start of the run; `pending` holds the routes asked for and not yet answered, and
 * `waiting` those refused for a conflict and still wanted, the longest waiting first.
 */
export function decide(
  plan: TimetablePlan,
  state: DispatcherState,
  view: View,
  now: number,
  pending: ReadonlySet<RouteId>,
  planted: DispatcherBug | null = null,
  waiting: readonly RouteId[] = [],
): Decision {
  const poll: Poll = {
    plan,
    view,
    now,
    pending,
    waiting,
    planted,
    state,
    events: [],
    asks: [],
    changeEnds: [],
  };
  releaseClaims(poll);
  leavingAgain(poll);
  for (const { train, current } of trainsToAdvance(poll)) advance(poll, train, current);
  endCycles(poll);
  return {
    events: poll.events,
    asks: poll.asks,
    // Planted: keeps-leftover-routes never cancels a route left set with nothing in it.
    cancels: planted === 'keeps-leftover-routes' ? [] : view.stranded(),
    changeEnds: poll.changeEnds,
  };
}
