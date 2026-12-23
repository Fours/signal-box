// An area's model: its part of the layout, its fold, and everything derived from its state. All of
// it is pure (decision 0009): the fold reads no time or chance and does no I/O, and what the area
// should command is a function of its state alone.
import type { Aspect, FieldControl, Indication, TrainId } from '../field/index.js';
import type {
  AreaId,
  JointId,
  Layout,
  Points,
  PointsId,
  PointsPosition,
  PointsPositions,
  Route,
  RouteId,
  SectionId,
  SignalId,
  Step,
} from '../layout/index.js';
import {
  detection,
  followed,
  forgotten,
  outOfCorrespondence,
  UNKNOWN_POINTS,
  withThrows,
} from './correspondence.js';
import type { InterlockingBug } from './planted.js';
import { onTrainEvent, trimPassed } from './trains.js';
import type {
  AreaState,
  AreaStatus,
  DetectorReadings,
  Entry,
  InterlockingEvent,
  Occupancy,
  Refusal,
  RouteLock,
  SectionBelief,
  TrainEvent,
  TrainAuthority,
} from './protocol.js';

/** One area's part of a layout, its state before any event, and its fold. */
export interface AreaModel {
  readonly layout: Layout;
  readonly area: AreaId;
  /** The area's routes, in id order. */
  readonly routes: ReadonlyMap<RouteId, Route>;
  /** The area's sections, points and signals, in layout order. */
  readonly sections: readonly SectionId[];
  /** The area's fringe: its neighbours' sections it reads, in layout order (decision 0013). */
  readonly fringe: readonly SectionId[];
  /**
   * The area's boundary routes, whose overlap runs into a neighbour, each with that neighbour.
   * The neighbour must lock the overlap before the route's signal may clear.
   */
  readonly boundary: ReadonlyMap<RouteId, AreaId>;
  /** Neighbours' boundary routes whose overlap runs into this area, each with its own area. */
  readonly incoming: ReadonlyMap<RouteId, AreaId>;
  /** The areas this one meets through an overlap either way, in layout order. */
  readonly neighbours: readonly AreaId[];
  readonly points: ReadonlyMap<PointsId, Points>;
  readonly signals: readonly SignalId[];
  /**
   * Each of the area's signals, with its berth: the step right behind it, facing it, where a train
   * registers (decision 0011). A boundary signal's berth is in the neighbour's track, the fringe.
   */
  readonly berths: ReadonlyMap<SignalId, Step>;
  /**
   * Each of the area's signals, with its approach: the run of the area's sections behind it, back
   * to the signal before it facing the same way, a crossing, the area's edge, or points a walk back
   * would have to choose a leg at. A train stranded anywhere on it may register there (decision
   * 0011).
   */
  readonly approaches: ReadonlyMap<SignalId, Approach>;
  /** Every section's length in metres, the area's and its neighbours'. */
  readonly lengths: ReadonlyMap<SectionId, number>;
  /** The sections with an axle counter beside their track circuit, the area's and its fringe's. */
  readonly counted: ReadonlySet<SectionId>;
  /**
   * Each section's neighbours, across each of its joints: through points only to or from the leg
   * they must lie for (decision 0023).
   */
  readonly links: ReadonlyMap<SectionId, readonly Link[]>;
  /** The sections with an end at the edge of the layout, where trains run off. */
  readonly edges: ReadonlySet<SectionId>;
  /** The sections with an end at buffers, where trains turn round. */
  readonly buffered: ReadonlySet<SectionId>;
  /** The bug a rehearsal planted in the area's rules, or null: always null outside one (T6). */
  readonly planted: InterlockingBug | null;
  /** The state before any event: every section and set of points unknown, no route set. */
  readonly initial: AreaState;
  /** Folds one event into the state. Pure. */
  readonly onEvent: (state: AreaState, event: InterlockingEvent) => AreaState;
}

/** A section's neighbour across one of its joints. */
export interface Link {
  readonly joint: JointId;
  readonly to: SectionId;
  /** The points a train crosses to get there, and where they must lie for it. */
  readonly points?: { readonly id: PointsId; readonly position: PointsPosition };
}

/** A signal's approach, toward the signal, and the points a train must find in place on it. */
export interface Approach {
  /** The steps toward the signal, ending with its berth. */
  readonly steps: readonly Step[];
  /**
   * The position each set of points the approach runs through from toe to leg must lie in. A train
   * whose head hasn't passed the toe section needs them detected that way.
   */
  readonly points: PointsPositions;
}

/** What the area commands, derived from its state. */
export interface Outputs {
  /** The aspect for every signal of the area. */
  readonly aspects: Readonly<Record<SignalId, Aspect>>;
  /** Where each locked set of points must lie, for those the area may work now. */
  readonly points: Readonly<Record<PointsId, PointsPosition>>;
}

/**
 * The model of one area of a layout, with a bug planted in its rules only by a rehearsal.
 * @throws RangeError at once if the layout has no such area.
 */
export function areaModel(
  layout: Layout,
  area: AreaId,
  planted: InterlockingBug | null = null,
): AreaModel {
  if (!layout.areas.some((a) => a.id === area)) {
    throw new RangeError(`Layout ${layout.id} has no area ${area}`);
  }
  const sectionArea = new Map(layout.sections.map((s) => [s.id, s.area]));
  const inArea = (section: SectionId) => sectionArea.get(section) === area;
  // A signal, and the routes from it, belong to the area it faces into (decision 0013).
  const ours = (signal: SignalId) => layout.signalAreas[signal] === area;
  const sections = layout.sections.filter((s) => s.area === area).map((s) => s.id);
  const points = new Map(layout.points.filter((p) => inArea(p.section)).map((p) => [p.id, p]));
  const signals = layout.signals.filter((s) => ours(s.id)).map((s) => s.id);
  const sectionEnds = new Map(layout.sections.map((s) => [s.id, s.ends]));
  const berths = new Map(
    layout.signals
      .filter((s) => ours(s.id))
      .map((s): [SignalId, Step] => [
        s.id,
        {
          section: s.section,
          direction: sectionEnds.get(s.section)?.[1] === s.end ? 'up' : 'down',
        },
      ]),
  );
  const approaches = approachesOf(layout, area, berths);
  const routes = new Map(layout.routeTable.filter((r) => ours(r.entrance)).map((r) => [r.id, r]));
  const fringe = layout.fringes[area] ?? [];
  // Where each route's overlap runs out of its own area, the area it runs into. The checks keep
  // an overlap to one boundary, so the first section outside is enough.
  const overlapInto = new Map(
    layout.routeTable.flatMap((r): [RouteId, AreaId][] => {
      const own = layout.signalAreas[r.entrance];
      const into = (r.overlap?.steps ?? [])
        .map((s) => sectionArea.get(s.section))
        .find((a) => a !== undefined && a !== own);
      return own === undefined || into === undefined ? [] : [[r.id, into]];
    }),
  );
  const boundary = new Map([...overlapInto].filter(([id]) => routes.has(id)));
  const incoming = new Map(
    [...overlapInto].flatMap(([id, into]): [RouteId, AreaId][] => {
      const from = layout.signalAreas[layout.routeTable.find((r) => r.id === id)?.entrance ?? ''];
      return into === area && from !== undefined ? [[id, from]] : [];
    }),
  );
  const meets = new Set([...boundary.values(), ...incoming.values()]);
  const neighbours = layout.areas.map((a) => a.id).filter((a) => meets.has(a));
  const counted = new Set(layout.sections.filter((s) => s.axleCounter === true).map((s) => s.id));
  const unknown = (id: SectionId): SectionBelief =>
    counted.has(id) ? { occupied: 'unknown', readings: UNKNOWN_READINGS } : { occupied: 'unknown' };
  const initial: AreaState = {
    sections: Object.fromEntries([...sections, ...fringe].map((id) => [id, unknown(id)])),
    points: Object.fromEntries([...points.keys()].map((id) => [id, UNKNOWN_POINTS])),
    pointsChecked: false,
    routes: {},
    settings: {},
    fringeLocks: {},
    fringeHeld: {},
    trains: {},
    authorityVersion: 0,
    trainLocks: {},
    lapsedStops: {},
    suspect: {},
    entered: {},
  };
  const { links, edges, buffered } = topologyOf(layout);
  /** The other half of each crossing's half, which shares its track circuit. */
  const otherHalf = new Map(
    layout.crossings.flatMap(({ sections: [a, b] }): [SectionId, SectionId][] => [
      [a, b],
      [b, a],
    ]),
  );

  /**
   * Folds one event, then the throws the state after it calls for: the area commands a throw only
   * from its state, so what it last threw each set of points to is folded too, never journaled
   * apart, and can't lag the command (milestone 5, T5).
   */
  function onEvent(state: AreaState, event: InterlockingEvent): AreaState {
    const after = step(state, event);
    return after === state ? state : withThrows(after, throwsOf(model, after));
  }

  function step(state: AreaState, event: InterlockingEvent): AreaState {
    switch (event.type) {
      case 'started':
        // Planted: no-correspondence never checks, as on a journal from before T5, so points
        // detected anywhere count as detected there.
        return restarted({
          ...state,
          pointsChecked: planted !== 'no-correspondence' && event.correspondence === true,
        });
      case 'indicated':
        return releaseCleared(stopsWithCause(indicate(state, event.values)));
      case 'indicationsLost':
        return releaseCleared(forget(state, event.ids));
      case 'routeSet': {
        const route = routes.get(event.route);
        if (route === undefined) return state;
        const lock: RouteLock = {
          setting: event.setting,
          phase: 'set',
          locked: route.steps.map((s) => s.section),
          overlapLocked: route.overlap !== null,
        };
        return {
          ...state,
          routes: { ...state.routes, [event.route]: lock },
          settings: { ...state.settings, [event.route]: event.setting },
        };
      }
      case 'signalCleared':
        return change(state, event, (lock) => ({ ...lock, phase: 'cleared' }));
      case 'routeCancelled':
        // A route released at once has its `routeReleased` next, in the same append.
        return event.approachLocked
          ? change(state, event, (lock) => ({ ...lock, phase: 'approachLocked' }))
          : state;
      case 'sectionReleased':
        return trimPassed(
          model,
          change(state, event, (lock) => ({
            ...lock,
            locked: lock.locked.filter((s) => s !== event.section),
          })),
          event.route,
          event.setting,
          event.section,
        );
      case 'overlapReleased':
        return change(state, event, (lock) => ({ ...lock, overlapLocked: false }));
      case 'routeReleased':
        return change(state, event, () => null);
      default:
        return onOther(state, event);
    }
  }

  /**
   * Forgets what it knew, but keeps every route as it was. A route that had cleared stays
   * `cleared`: its `signalCleared` is journaled already, so its signal may show proceed again once
   * fresh indications prove it clear, and approach locking still applies. What the neighbours hold
   * is forgotten too, until they say again. The locks it holds for them are decisions, and kept.
   * Points' detection is forgotten, but not where they were last thrown, nor any doubt (decision
   * 0009).
   */
  function restarted(state: AreaState): AreaState {
    // Planted: trusts the journal's occupancy, as if nothing had moved while it was down.
    if (planted === 'trusts-old-occupancy') {
      return { ...state, points: forgetPoints(state), fringeHeld: {} };
    }
    const forgot = { sections: initial.sections, points: forgetPoints(state), fringeHeld: {} };
    // Planted: forgets-suspicion forgets what it suspected, as it forgets indications.
    if (planted === 'forgets-suspicion') return { ...state, ...forgot, suspect: {} };
    return { ...state, ...forgot };
  }

  /** Folds suspicion, the fringe's events and the trains'. */
  function onOther(
    state: AreaState,
    event: FringeEvent | SuspicionEvent | SeenIn | TrainEvent,
  ): AreaState {
    if (event.type === 'trainSeenIn') {
      const { section, train } = event;
      const entry = state.entered[section];
      if (entry?.nothing !== true) return state;
      const came: Entry = { train, from: entry.from, nothing: false };
      return { ...state, entered: { ...state.entered, [section]: came } };
    }
    if (event.type === 'sectionSuspect' || event.type === 'suspicionCleared') {
      return suspicion(state, event);
    }
    if (isFringeEvent(event)) return onFringe(state, event);
    const after = onTrainEvent({ routes, berths, approaches }, state, event);
    if (event.type === 'trainRegistered') return standsOn(cameIn(after), event.train);
    return event.type === 'trainAccepted' || event.type === 'trainResumed' ? cameIn(after) : after;
  }

  /**
   * A train registered where it stands is what's on each section of its new authority that reads
   * occupied: what came in there before, and moved on, is another train's story. Without it, a
   * train placed onto a section still occupied, as by an obstruction, inherits the train before it
   * having moved on, and a lie reading the section clear is explained by that (T8's last round:
   * seed 1959 of `heavy`, b1 registered on J_T1 after u1 had moved on from it).
   */
  function standsOn(state: AreaState, train: TrainId): AreaState {
    let entered = state.entered;
    for (const step of state.trains[train]?.steps ?? []) {
      const entry = entered[step.section];
      if (reads(state, step.section) !== true || entry?.movedOn !== true) continue;
      entered = { ...entered, [step.section]: { train, from: [], nothing: false } };
    }
    return entered === state.entered ? state : { ...state, entered };
  }

  /**
   * A train the area takes up is in the sections it now holds authority over, so something came
   * into each: one that went occupied with no train known, as a train coming in off the edge does
   * before it registers, no longer explains its own clearing. Once the train lapses and the area
   * forgets it, that clearing is a train lost, not a failed track circuit (T8's hunt: seed 381 of
   * `heavy` on tight timings, b2 registered on J_T11 with its radio cut, its authority lapsing,
   * and a lie reading J_T11 clear under it 25 s later).
   */
  function cameIn(state: AreaState): AreaState {
    let entered = state.entered;
    for (const [id, entry] of Object.entries(state.entered)) {
      if (entry.nothing && trainOver(state, id) !== null) {
        entered = { ...entered, [id]: { ...entry, nothing: false } };
      }
    }
    return entered === state.entered ? state : { ...state, entered };
  }

  /**
   * A section suspect, or believed again (decision 0023). A suspect section counts as occupied, so
   * a signal cleared over it goes back to danger.
   */
  function suspicion(state: AreaState, event: SuspicionEvent): AreaState {
    if (event.type === 'suspicionCleared') {
      return { ...state, suspect: without(state.suspect, event.section) };
    }
    const why =
      event.train === undefined ? { why: event.why } : { why: event.why, train: event.train };
    const suspect = { ...state.suspect, [event.section]: why };
    const entered =
      event.why === 'vanished' ? notMovedOn(state, event.section, event.train) : state.entered;
    return releaseCleared({ ...state, suspect, entered });
  }

  /**
   * What came into each section, once a train vanished from `section`. The section behind it, still
   * occupied, was seen to have its train move on as `section` went occupied. But nothing went on
   * from there, so it may never have moved at all: a track circuit that fails ahead of a train
   * standing still, and is repaired, looks just the same (milestone 7, T1: seed 37 of `lies` on
   * Little Railway, b1 standing on the diamond as BT3 failed and was repaired, and a lie on the
   * diamond 42 s later taken for b1's tail leaving it). Unless it was seen to move on another way.
   */
  function notMovedOn(
    state: AreaState,
    section: SectionId,
    train: TrainId | undefined,
  ): AreaState['entered'] {
    let entered = state.entered;
    for (const { to } of links.get(section) ?? []) {
      const entry = entered[to];
      if (entry?.movedOn !== true || entry.from.includes(section)) continue;
      if (train !== undefined && entry.train !== null && entry.train !== train) continue;
      const another = (links.get(to) ?? []).some(
        (l) => reads(state, l.to) === true && entered[l.to]?.from.includes(to) === true,
      );
      if (another) continue;
      entered = {
        ...entered,
        [to]: { train: entry.train, from: entry.from, nothing: entry.nothing },
      };
    }
    return entered;
  }

  /** Folds one of the fringe's events (decision 0013). */
  function onFringe(state: AreaState, event: FringeEvent): AreaState {
    switch (event.type) {
      case 'fringeLocked':
        return {
          ...state,
          fringeLocks: {
            ...state.fringeLocks,
            [event.route]: { setting: event.setting, by: event.by },
          },
        };
      case 'fringeReleased': {
        const lock = state.fringeLocks[event.route];
        if (lock?.setting !== event.setting || lock.by !== event.by) return state;
        return { ...state, fringeLocks: without(state.fringeLocks, event.route) };
      }
      case 'fringeHeld': {
        const kept = Object.entries(state.fringeHeld).filter(
          ([id]) => boundary.get(id) !== event.by,
        );
        const told = event.routes
          .filter((r) => boundary.get(r.route) === event.by)
          .map((r): [RouteId, number] => [r.route, r.setting]);
        return { ...state, fringeHeld: Object.fromEntries([...kept, ...told]) };
      }
      case 'fringeRefused':
        // The route's signal goes to danger until the neighbour holds the lock again. One that
        // never cleared is released by the `routeReleased` that follows.
        return state.fringeHeld[event.route] === event.setting
          ? { ...state, fringeHeld: without(state.fringeHeld, event.route) }
          : state;
    }
  }

  /**
   * What the area believes once it has these indications. A section with an axle counter is
   * occupied if either of its detectors reads occupied (decision 0024).
   */
  function indicate(state: AreaState, values: readonly Indication[]): AreaState {
    const sections = { ...state.sections };
    const points = { ...state.points };
    for (const value of values) {
      const known = sections[value.id];
      if (value.kind === 'section' && known !== undefined) {
        sections[value.id] =
          known.readings === undefined
            ? { occupied: value.occupied }
            : believed({ ...known.readings, trackCircuit: value.occupied }, planted);
      } else if (value.kind === 'axleCounter' && known?.readings !== undefined) {
        const { occupied, disturbed } = value;
        sections[value.id] = believed(
          { ...known.readings, axleCounter: occupied, disturbed },
          planted,
        );
      } else if (value.kind === 'points') {
        const p = points[value.id];
        if (p === undefined) continue;
        const correspondence = followed(p.correspondence, p.thrown, value.detected);
        points[value.id] = { ...p, detected: value.detected, correspondence };
      }
    }
    const after = { ...state, sections, points };
    return { ...after, entered: entries(state, after, values) };
  }

  /**
   * What came into each section after these indications (decision 0023). A section that goes
   * occupied gains an entry, unless it comes occupied from unknown with one kept from before, the
   * train still in it; one that goes clear loses it. Unknown keeps it, across a restart. Nothing
   * came in only to a section that went occupied from known clear: one found occupied as the area
   * starts may hold a train it doesn't know.
   */
  function entries(
    before: AreaState,
    after: AreaState,
    values: readonly Indication[],
  ): Readonly<Record<SectionId, Entry>> {
    let entered = before.entered;
    for (const id of new Set(values.flatMap((v) => (v.kind === 'points' ? [] : [v.id])))) {
      const was = reads(before, id);
      const is = reads(after, id);
      if (is === false && entered[id] !== undefined) entered = without(entered, id);
      if (is !== true || was === true || (was === 'unknown' && entered[id] !== undefined)) continue;
      // Where it came from: a neighbour reading occupied before this report and still after it. A
      // train crossing a joint occupies both sections for far longer than a field cycle, so one
      // going occupied with this one, in the same report, is no train coming in, and nor is one
      // going clear: a train from there would still be in it. If that neighbour lies clear over the
      // train, its own clearing is unexplained, and its suspicion covers where the train can be.
      // One only suspected is no proof of a train there, but nor is it proof of none.
      // Nor is a neighbour no train came into, a failure or an obstruction, or the other half of a
      // crossing, which shares its track circuit, from a train on this half. Nor a train that came
      // into the neighbour from this section: it's running away from it, and turns round only at
      // buffers.
      // Nor a neighbour whose trains the area knows, none with authority here: a train can't be
      // further than its authority lets it (0011).
      // Nor one whose authority runs the other way through the neighbour, away from here: a lie
      // under its tail ending looks like it moving on backwards (milestone 7, T1: seed 32 of
      // `heavy` on Little Railway, b1's tail on BT6 and its head in BT1).
      // A train may come in from track the area doesn't watch, the neighbour's. One may come in
      // off the edge of the layout too, but registers at a berth before it may move, so going
      // occupied there with no train known is still nothing come in. Coming in off the edge or
      // from a neighbour, it may move on, though.
      const unwatched = (s: SectionId) =>
        (links.get(s) ?? []).some((l) => !(l.to in after.sections));
      // One whose authority ends at a boundary runs on into the neighbour's track, though.
      const blocked = (t: TrainId) => {
        const a = before.trains[t];
        const ends =
          a === undefined ? [] : [a.end, ...(a.replaced === null ? [] : [a.replaced.end])];
        return (
          !trainsOver(before, id).includes(t) &&
          (inArea(id) || ends.every((e) => !('boundary' in e)))
        );
      };
      const known = (n: SectionId) => {
        const over = trainsOver(before, n);
        return (
          over.length > 0 && over.every((t) => blocked(t) || runsAway(before.trains[t], n, id))
        );
      };
      const fouling = fouledBy(before, after, id);
      const away = (n: SectionId) =>
        fouling?.seen === true ||
        (before.entered[n]?.nothing === true && !edges.has(n) && !unwatched(n)) ||
        known(n) ||
        runsTo(before.trains[before.entered[n]?.train ?? ''], id, n) ||
        (before.entered[n]?.from.includes(id) === true && !buffered.has(n));
      const near = (links.get(id) ?? [])
        .filter((l) => passable(after, l) && l.to in after.sections)
        .map((l) => l.to);
      const from = near.filter(
        (n) => reads(before, n) === true && reads(after, n) === true && !away(n),
      );
      const train = trainOver(after, id);
      const nothing =
        was === false &&
        train === null &&
        !unwatched(id) &&
        near.every((n) => occupancy(before, n) === false || reads(after, n) === false || away(n));
      entered = { ...entered, [id]: { train, from, nothing } };
      if (fouling === null) entered = movedOnFrom(after, entered, from, train);
    }
    return entered;
  }

  /** What came in, with each section a train was seen to move on from marked so. */
  function movedOnFrom(
    after: AreaState,
    entered: AreaState['entered'],
    from: readonly SectionId[],
    train: TrainId | null,
  ): AreaState['entered'] {
    let marked = entered;
    for (const n of from) {
      const left = marked[n];
      if (left !== undefined && sameTrain(after, left.train, train, n)) {
        marked = { ...marked, [n]: { ...left, movedOn: true } };
      }
    }
    return marked;
  }

  /**
   * Whether a section went occupied because a train the area knows took its crossing's other half,
   * in this report, and it knows none on this one: the two halves share a track circuit, so that
   * train explains this half, and a train beside it wasn't seen to move on into it (milestone 7,
   * T1: seed 34 of `heavy` on Little Railway, shrunk, b1 standing in BT1 with its authority lapsed
   * as a1 crossed the diamond, and a lie on BT1 taken for b1 having moved on into BT2). `seen` if
   * the area saw that train in the section it came from, so nothing need have come in here.
   */
  function fouledBy(
    before: AreaState,
    after: AreaState,
    id: SectionId,
  ): { readonly seen: boolean } | null {
    const other = otherHalf.get(id);
    if (other === undefined || trainOver(after, id) !== null) return null;
    if (reads(before, other) === true || reads(after, other) !== true) return null;
    const train = trainOver(after, other);
    if (train === null) return null;
    const seen = (links.get(other) ?? []).some(
      ({ to }) =>
        reads(before, to) === true &&
        reads(after, to) === true &&
        before.entered[to]?.train === train,
    );
    return { seen };
  }

  /**
   * Whether every step a train's authority has over a section leaves it for `n`, so the train
   * isn't on its way from there. Only for the train that came into `n`: one that overran its signal
   * has authority up to it, and none over the section past it (milestone 7, T1: seed 901 of chaos
   * `heavy` on Little Railway, b1 past S3, its tail in BT6, where a lie ended).
   */
  function runsTo(train: TrainAuthority | undefined, id: SectionId, n: SectionId): boolean {
    const steps = train?.steps.filter((s) => s.section === id) ?? [];
    if (steps.length === 0 || buffered.has(n)) return false;
    const ends = layout.sections.find((s) => s.id === id)?.ends ?? [];
    const shared = new Set((links.get(id) ?? []).filter((l) => l.to === n).map((l) => l.joint));
    return steps.every((s) => {
      const by = s.direction === 'up' ? ends[1] : ends[0];
      return by !== undefined && shared.has(by);
    });
  }

  /** The lapsed stops whose section doesn't read clear yet: its clearing is their cause gone. */
  function stopsWithCause(state: AreaState): AreaState {
    const gone = Object.entries(state.lapsedStops).filter(
      ([, { cause }]) => 'section' in cause && reads(state, cause.section) === false,
    );
    return gone.length === 0
      ? state
      : { ...state, lapsedStops: gone.reduce((s, [t]) => without(s, t), state.lapsedStops) };
  }

  /**
   * Whether every authority a train holds over section `n`, current or replaced, leaves it by its
   * other end than the one it shares with `id`. Not at buffers, where a train turns round.
   */
  function runsAway(train: TrainAuthority | undefined, n: SectionId, id: SectionId): boolean {
    if (train === undefined || buffered.has(n)) return false;
    const ends = layout.sections.find((s) => s.id === n)?.ends ?? [];
    const shared = new Set((links.get(n) ?? []).filter((l) => l.to === id).map((l) => l.joint));
    const steps = [train, ...(train.replaced === null ? [] : [train.replaced])]
      .flatMap((a) => a.steps)
      .filter((s) => s.section === n);
    return steps.every((s) => {
      const by = s.direction === 'up' ? ends[1] : ends[0];
      return by !== undefined && !shared.has(by);
    });
  }

  /** What the area believes once these objects are unknown. */
  function forget(state: AreaState, ids: readonly string[]): AreaState {
    const sections = { ...state.sections };
    const points = { ...state.points };
    for (const id of ids) {
      const p = points[id];
      if (id in sections) sections[id] = unknown(id);
      else if (p !== undefined) points[id] = forgotten(p);
    }
    return { ...state, sections, points };
  }

  /** Every set of points with its detection forgotten, and its last throw kept. */
  function forgetPoints(state: AreaState): AreaState['points'] {
    return Object.fromEntries(Object.entries(state.points).map(([id, p]) => [id, forgotten(p)]));
  }

  /**
   * Changes a route's lock, or with null releases the route, if the event is for the setting
   * that's set. Otherwise the event is for a setting that's over, and changes nothing.
   */
  function change(
    state: AreaState,
    event: { readonly route: RouteId; readonly setting: number },
    to: (lock: RouteLock) => RouteLock | null,
  ): AreaState {
    const lock = state.routes[event.route];
    if (lock?.setting !== event.setting) return state;
    const changed = to(lock);
    const kept = Object.entries(state.routes).flatMap(([id, l]): [RouteId, RouteLock][] => {
      if (id !== event.route) return [[id, l]];
      return changed === null ? [] : [[id, changed]];
    });
    return { ...state, routes: Object.fromEntries(kept) };
  }

  /** Moves each cleared route that's no longer clear to `releasing`, for good. */
  function releaseCleared(state: AreaState): AreaState {
    let routesNow = state.routes;
    for (const [id, lock] of Object.entries(state.routes)) {
      const route = routes.get(id);
      if (lock.phase === 'cleared' && route !== undefined && !routeIsClear(state, route, planted)) {
        routesNow = { ...routesNow, [id]: { ...lock, phase: 'releasing' } };
      }
    }
    return routesNow === state.routes ? state : { ...state, routes: routesNow };
  }

  const model: AreaModel = {
    layout,
    area,
    routes,
    sections,
    fringe,
    boundary,
    incoming,
    neighbours,
    points,
    signals,
    berths,
    approaches,
    lengths: new Map(layout.sections.map((s) => [s.id, s.length])),
    counted,
    links,
    edges,
    buffered,
    planted,
    initial,
    onEvent,
  };
  return model;
}

/** Whether a train may cross a link as the area believes the points lie. */
export function passable(state: AreaState, link: Link): boolean {
  return link.points === undefined || detection(state, link.points.id) === link.points.position;
}

/**
 * The first train, in id order, holding authority over a section, current or replaced, or null.
 */
export function trainOver(state: AreaState, section: SectionId): TrainId | null {
  return trainsOver(state, section)[0] ?? null;
}

/**
 * Whether a train entering a section may be the one the area saw enter the section behind it: it
 * is, or the area knew of neither, or it holds authority over that section too.
 */
export const sameTrain = (
  state: AreaState,
  behind: TrainId | null,
  ahead: TrainId | null,
  section: SectionId,
): boolean => ahead === null || ahead === behind || trainsOver(state, section).includes(ahead);

/** Every train with authority over a section, current or replaced, in id order. */
export function trainsOver(state: AreaState, section: SectionId): TrainId[] {
  return Object.entries(state.trains)
    .filter(([, t]) =>
      [t, ...(t.replaced === null ? [] : [t.replaced])].some((a) =>
        a.steps.some((s) => s.section === section),
      ),
    )
    .map(([id]) => id)
    .sort();
}

/** Every section's links, and which end at the layout's edge or at buffers. */
function topologyOf(layout: Layout): {
  links: Map<SectionId, Link[]>;
  edges: Set<SectionId>;
  buffered: Set<SectionId>;
} {
  const onJoint = new Map<JointId, SectionId[]>();
  for (const s of layout.sections) {
    for (const joint of s.ends) onJoint.set(joint, [...(onJoint.get(joint) ?? []), s.id]);
  }
  const pointsAt = new Map(layout.points.map((p) => [p.joint, p]));
  const buffers = new Set(layout.joints.filter((j) => j.buffers === true).map((j) => j.id));
  const links = new Map<SectionId, Link[]>();
  const edges = new Set<SectionId>();
  const buffered = new Set<SectionId>();
  for (const s of layout.sections) {
    const found: Link[] = [];
    for (const joint of s.ends) {
      const others = (onJoint.get(joint) ?? []).filter((id) => id !== s.id);
      if (others.length === 0) (buffers.has(joint) ? buffered : edges).add(s.id);
      const p = pointsAt.get(joint);
      for (const to of others) {
        if (p === undefined) {
          found.push({ joint, to });
          continue;
        }
        const leg = (id: SectionId): PointsPosition | null =>
          id === p.normal ? 'normal' : id === p.reverse ? 'reverse' : null;
        const position = s.id === p.toe ? leg(to) : to === p.toe ? leg(s.id) : null;
        if (position !== null) found.push({ joint, to, points: { id: p.id, position } });
      }
    }
    links.set(s.id, found);
  }
  return { links, edges, buffered };
}

/**
 * Each signal's approach: from its berth, back through the area's own sections while each is a
 * plain section, with no points and no crossing, and isn't the berth of a signal before it facing
 * the same way. A boundary signal's berth, in the neighbour's track, is its whole approach. In
 * order toward the signal.
 */
function approachesOf(
  layout: Layout,
  area: AreaId,
  berths: ReadonlyMap<SignalId, Step>,
): Map<SignalId, Approach> {
  const sections = new Map(layout.sections.map((s) => [s.id, s]));
  const onJoint = new Map<string, SectionId[]>();
  for (const s of layout.sections) {
    for (const joint of s.ends) onJoint.set(joint, [...(onJoint.get(joint) ?? []), s.id]);
  }
  const crossed = new Set(layout.crossings.flatMap((c) => c.sections));
  const pointsAt = new Map(layout.points.map((p) => [p.joint, p]));
  const signalAt = new Set(layout.signals.map((s) => `${s.section}@${s.end}`));
  const open = (id: SectionId) => sections.get(id)?.area === area && !crossed.has(id);
  // The section behind one, back through a joint: across points only from a leg to the toe, since
  // from the toe a walk back would have to choose a leg.
  const behind = (from: SectionId, joint: string): [SectionId, PointsPositions] | undefined => {
    const p = pointsAt.get(joint);
    if (p === undefined) return [(onJoint.get(joint) ?? []).find((id) => id !== from) ?? '', {}];
    if (from === p.normal) return [p.toe, { [p.id]: 'normal' }];
    if (from === p.reverse) return [p.toe, { [p.id]: 'reverse' }];
    return undefined;
  };
  return new Map(
    [...berths].map(([signal, berth]): [SignalId, Approach] => {
      const steps: Step[] = [berth];
      let points: PointsPositions = {};
      for (let at = berth; open(at.section);) {
        const section = sections.get(at.section);
        const back = at.direction === 'up' ? section?.ends[0] : section?.ends[1];
        const found = back === undefined ? undefined : behind(at.section, back);
        if (back === undefined || found === undefined) break;
        const [next, through] = found;
        if (!open(next) || signalAt.has(`${next}@${back}`)) break;
        if (steps.some((s) => s.section === next)) break;
        at = { section: next, direction: sections.get(next)?.ends[1] === back ? 'up' : 'down' };
        steps.unshift(at);
        points = { ...points, ...through };
      }
      return [signal, { steps, points }];
    }),
  );
}

type SuspicionEvent = Extract<InterlockingEvent, { type: 'sectionSuspect' | 'suspicionCleared' }>;
type SeenIn = Extract<InterlockingEvent, { type: 'trainSeenIn' }>;

type FringeEvent = Extract<
  InterlockingEvent,
  { type: 'fringeLocked' | 'fringeReleased' | 'fringeHeld' | 'fringeRefused' }
>;

const FRINGE_EVENTS: ReadonlySet<string> = new Set([
  'fringeLocked',
  'fringeReleased',
  'fringeHeld',
  'fringeRefused',
]);

/** Whether an event is one of the fringe's (decision 0013). */
const isFringeEvent = (event: InterlockingEvent): event is FringeEvent =>
  FRINGE_EVENTS.has(event.type);

/** A record without one key. */
function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

/**
 * Whether a route's overlap is locked wherever it needs to be: always, for a route whose overlap
 * stays in its own area, and for a boundary route, once the neighbour is known to hold it for this
 * setting (decision 0013). Anything not known counts as not held.
 */
export function overlapHeld(model: AreaModel, state: AreaState, id: RouteId, setting: number) {
  return !model.boundary.has(id) || state.fringeHeld[id] === setting;
}

/** A route's setting as one string, `<route>#<setting>`, for sets of them. */
export const settingKey = (route: RouteId, setting: number): string =>
  `${route}#${String(setting)}`;

/** The position each set of points must lie in for a route and its overlap. */
export function pointsNeeded(route: Route): PointsPositions {
  return { ...route.points, ...route.overlap?.points };
}

/** The sections a route that's set still holds: its locked sections, and its overlap's. */
export function sectionsHeld(route: Route, lock: RouteLock): readonly SectionId[] {
  const overlap = lock.overlapLocked ? (route.overlap?.steps ?? []).map((s) => s.section) : [];
  return [...lock.locked, ...overlap];
}

/** The routes that are set, in id order, with their locks. */
export function setRoutes(model: AreaModel, state: AreaState): [Route, RouteLock][] {
  const set: [Route, RouteLock][] = [];
  for (const [id, route] of model.routes) {
    const lock = state.routes[id];
    if (lock !== undefined) set.push([route, lock]);
  }
  return set;
}

/**
 * Whether a section is occupied, as far as the area believes: occupied if it reads occupied, or if
 * the area suspects it (decision 0023), so every rule that needs a section clear needs it known
 * clear and not suspect. Unknown for one it doesn't have.
 */
export function occupancy(state: AreaState, section: SectionId): Occupancy {
  if (state.suspect[section] !== undefined) return true;
  return reads(state, section);
}

/**
 * What a section's detectors read, as the area last heard, suspect or not. For the few rules that
 * need proof a train is really there, such as the section ahead of one it leaves: a train the area
 * only suspects is no proof that it moved on.
 */
export function reads(state: AreaState, section: SectionId): Occupancy {
  return state.sections[section]?.occupied ?? 'unknown';
}

/** A route set here that conflicts with `id`, or a neighbour's whose overlap this area holds. */
function conflictOf(model: AreaModel, state: AreaState, id: RouteId): RouteId | undefined {
  // Planted: no-conflict-check sets a route whatever conflicts with it.
  if (model.planted === 'no-conflict-check') return undefined;
  return (model.layout.conflicts[id] ?? []).find(
    (r) => state.routes[r] !== undefined || state.fringeLocks[r] !== undefined,
  );
}

/**
 * Why points a route needs can't move, by their locks: a route that doesn't need them where this
 * one does holds their section, or a train occupies it. Null if neither.
 */
function pointsLockRefusal(
  model: AreaModel,
  state: AreaState,
  toMove: readonly { readonly points: Points; readonly position: PointsPosition }[],
): Refusal | null {
  // Planted: points-unlocked moves points whatever holds or occupies their section.
  if (model.planted === 'points-unlocked') return null;
  const set = setRoutes(model, state);
  for (const { points, position } of toMove) {
    const holder = set.find(
      ([other, lock]) =>
        sectionsHeld(other, lock).includes(points.section) &&
        pointsNeeded(other)[points.id] !== position,
    );
    if (holder !== undefined) {
      return { reason: 'pointsLocked', points: points.id, by: holder[0].id };
    }
  }
  for (const { points } of toMove) {
    if (occupancy(state, points.section) === true) {
      return { reason: 'pointsOccupied', points: points.id };
    }
  }
  return null;
}

/**
 * Why `setRoute` must refuse a route, or null if it may be set. Checks in the protocol's order,
 * and gives the first reason found. A set of points the route needs, and that isn't detected
 * where it needs it, must move: it's locked if a route that doesn't need it there holds its
 * section, and it can't move if its section is occupied, or not known to be clear.
 */
export function refusalToSet(model: AreaModel, state: AreaState, id: RouteId): Refusal | null {
  const route = model.routes.get(id);
  if (route === undefined) return { reason: 'unknownRoute' };
  if (state.routes[id] !== undefined) return { reason: 'alreadySet' };
  const conflicting = conflictOf(model, state, id);
  if (conflicting !== undefined) return { reason: 'conflict', with: conflicting };
  const over = [...route.steps, ...(route.overlap?.steps ?? [])].map((s) => s.section);
  for (const [train, sections] of Object.entries(state.trainLocks)) {
    const section = sections.find((s) => over.includes(s));
    if (section !== undefined) return { reason: 'heldByTrain', train, section };
  }

  const toMove = Object.entries(pointsNeeded(route)).flatMap(([pointsId, position]) => {
    const points = model.points.get(pointsId);
    const detected = detection(state, pointsId);
    return points === undefined || detected === position ? [] : [{ points, position }];
  });
  const locked = pointsLockRefusal(model, state, toMove);
  if (locked !== null) return locked;
  for (const { points } of toMove) {
    if (occupancy(state, points.section) === 'unknown') {
      return { reason: 'pointsUnknown', points: points.id };
    }
  }
  return null;
}

/** Why `cancelRoute` must refuse a route, or null if it's set. */
export function refusalToCancel(model: AreaModel, state: AreaState, id: RouteId): Refusal | null {
  if (!model.routes.has(id)) return { reason: 'unknownRoute' };
  if (state.routes[id] === undefined) return { reason: 'notSet' };
  return null;
}

/**
 * Whether a route's signal may show proceed: every set of points the route and its overlap need
 * is detected where it should be, and every section of both is known to be clear. Anything
 * unknown counts as occupied. Says nothing of the route's phase. `planted` is the area's planted
 * bug, from its model.
 */
export function routeIsClear(
  state: AreaState,
  route: Route,
  planted: InterlockingBug | null = null,
): boolean {
  const pointsReady = Object.entries(pointsNeeded(route)).every(
    ([id, position]) => detection(state, id) === position,
  );
  const sections = [...route.steps, ...(route.overlap?.steps ?? [])].map((s) => s.section);
  const clear = sections.every((s) => occupancy(state, s) === false);
  // Planted: clears-on-occupied reads only the points, and clears-before-detection only the track.
  if (planted === 'clears-on-occupied') return pointsReady;
  if (planted === 'clears-before-detection') return clear;
  return pointsReady && clear;
}

/**
 * The routes whose signal may clear now: set, not yet cleared, clear, and with their overlap held
 * by the neighbour if it runs into one. In id order.
 */
export function routesToClear(model: AreaModel, state: AreaState): [RouteId, number][] {
  return setRoutes(model, state)
    .filter(
      ([route, lock]) =>
        lock.phase === 'set' &&
        routeIsClear(state, route, model.planted) &&
        overlapHeld(model, state, route.id, lock.setting),
    )
    .map(([route, lock]) => [route.id, lock.setting]);
}

/**
 * What the area commands. A signal shows proceed only while its route is `cleared` and still
 * clear, and a boundary route's overlap is known to be held by the neighbour, so it returns to
 * danger as soon as anything it relies on changes or isn't known. The fold has then
 * moved the route on to `releasing`, so it doesn't clear again for the same setting. A set of
 * points is commanded where its route needs it while the route still holds its section, and while
 * it lies there already or its section is known to be clear: never moved under what might be a
 * train.
 */
export function outputsOf(model: AreaModel, state: AreaState): Outputs {
  const aspects: Record<SignalId, Aspect> = Object.fromEntries(
    model.signals.map((s) => [s, 'danger']),
  );
  for (const [route, lock] of setRoutes(model, state)) {
    if (
      lock.phase === 'cleared' &&
      routeIsClear(state, route, model.planted) &&
      overlapHeld(model, state, route.id, lock.setting)
    ) {
      aspects[route.entrance] = 'proceed';
    }
  }
  return { aspects, points: throwsOf(model, state) };
}

/**
 * Where the area commands each set of points: where a route needs them while it still holds their
 * section, and while the area believes them lying there already or their section is known to be
 * clear. Believed, not merely detected: a detector that lies is no reason to throw points under
 * what might be a train (milestone 5, T5).
 */
export function throwsOf(model: AreaModel, state: AreaState): Record<PointsId, PointsPosition> {
  const points: Record<PointsId, PointsPosition> = {};
  for (const [route, lock] of setRoutes(model, state)) {
    const needed = lock.overlapLocked ? pointsNeeded(route) : route.points;
    const held = sectionsHeld(route, lock);
    for (const [id, position] of Object.entries(needed)) {
      const section = model.points.get(id)?.section ?? '';
      if (!held.includes(section)) continue; // released behind the train
      const lies = detection(state, id) === position;
      if (lies || occupancy(state, section) === false) points[id] = position;
    }
  }
  return points;
}

/** Every command for a set of outputs: each signal's aspect, then each set of points. */
export function commandsOf(outputs: Outputs): FieldControl[] {
  return [
    ...Object.entries(outputs.aspects).map(([signal, aspect]): FieldControl => ({
      type: 'aspect',
      signal,
      aspect,
    })),
    ...Object.entries(outputs.points).map(([points, to]): FieldControl => ({
      type: 'throw',
      points,
      to,
    })),
  ];
}

/** The commands in `after` that differ from `before`. */
export function changedCommands(before: Outputs, after: Outputs): FieldControl[] {
  return commandsOf(after).filter((c) => {
    switch (c.type) {
      case 'aspect':
        return before.aspects[c.signal] !== c.aspect;
      case 'throw':
        return before.points[c.points] !== c.to;
      case 'resetAxleCounter':
        return true;
    }
  });
}

/** A section with an axle counter, unknown to both its detectors. */
const UNKNOWN_READINGS: DetectorReadings = {
  trackCircuit: 'unknown',
  axleCounter: 'unknown',
  disturbed: false,
};

/**
 * What an area believes of a section with an axle counter, from its two detectors' readings:
 * occupied if either reads occupied, else unknown if either is unknown, else clear (decisions
 * 0010 and 0024).
 */
export function believed(
  readings: DetectorReadings,
  planted: InterlockingBug | null = null,
): SectionBelief {
  const { trackCircuit, axleCounter } = readings;
  // Planted: trusts-either-detector believes a section clear if either detector reads clear.
  if (planted === 'trusts-either-detector' && (trackCircuit === false || axleCounter === false)) {
    return { occupied: false, readings };
  }
  const occupied: Occupancy =
    trackCircuit === true || axleCounter === true
      ? true
      : trackCircuit === 'unknown' || axleCounter === 'unknown'
        ? 'unknown'
        : false;
  return { occupied, readings };
}

/**
 * The indications that differ from what the area believes, in the order given. Lamps aren't
 * part of what it believes in milestone 1, and objects of other areas are ignored.
 */
export function changedIndications(state: AreaState, values: readonly Indication[]): Indication[] {
  return values.filter((value) => {
    switch (value.kind) {
      case 'section': {
        const known = state.sections[value.id];
        if (known === undefined) return false;
        const reads = known.readings === undefined ? known.occupied : known.readings.trackCircuit;
        return reads !== value.occupied;
      }
      case 'axleCounter': {
        const readings = state.sections[value.id]?.readings;
        return (
          readings !== undefined &&
          (readings.axleCounter !== value.occupied || readings.disturbed !== value.disturbed)
        );
      }
      case 'points': {
        const known = state.points[value.id];
        return known !== undefined && known.detected !== value.detected;
      }
      case 'signal':
        return false;
    }
  });
}

/** The area as `status` reports it, but for the node it runs on, which only the actor knows. */
export function statusOf(model: AreaModel, state: AreaState): Omit<AreaStatus, 'node' | 'reports'> {
  const set = setRoutes(model, state);
  const holders = (section: SectionId) =>
    set.filter(([route, lock]) => sectionsHeld(route, lock).includes(section)).map(([r]) => r.id);
  const outputs = outputsOf(model, state);
  return {
    area: model.area,
    routes: Object.fromEntries(
      [...model.routes.keys()].map((id) => {
        const lock = state.routes[id];
        return [id, { phase: lock?.phase ?? 'unset', setting: state.settings[id] ?? 0 }];
      }),
    ),
    sections: Object.fromEntries(
      model.sections.map((id) => {
        const why = state.suspect[id]?.why;
        const section = { occupied: occupancy(state, id), lockedBy: holders(id) };
        return [id, why === undefined ? section : { ...section, suspect: why }];
      }),
    ),
    points: Object.fromEntries(
      [...model.points.values()].map((p) => {
        const lockedBy = holders(p.section);
        const wanted =
          set
            .filter(([route]) => lockedBy.includes(route.id))
            .map(([route]) => pointsNeeded(route)[p.id])
            .find((position) => position !== undefined) ?? null;
        const points = { detected: detection(state, p.id), lockedBy, wanted };
        return [
          p.id,
          outOfCorrespondence(state, p.id) ? { ...points, outOfCorrespondence: true } : points,
        ];
      }),
    ),
    signals: Object.fromEntries(
      Object.entries(outputs.aspects).map(([id, aspect]) => [id, { aspect }]),
    ),
    fringe: Object.fromEntries(model.fringe.map((id) => [id, { occupied: occupancy(state, id) }])),
    fringeLocks: state.fringeLocks,
    fringeHeld: state.fringeHeld,
    trains: state.trains,
    trainLocks: state.trainLocks,
  };
}

/**
 * The objects the area knows about but hasn't heard about for `staleAfterMs`: each section, fringe
 * section and set of points it doesn't hold as unknown, last heard at least that long before `now`, or never. In
 * layout order. Pure: the actor hands it the times, which it keeps outside its state.
 */
export function staleObjects(
  model: AreaModel,
  state: AreaState,
  lastHeard: ReadonlyMap<string, number>,
  now: number,
  staleAfterMs: number,
): string[] {
  const stale = (id: string) => now - (lastHeard.get(id) ?? -Infinity) >= staleAfterMs;
  return [
    ...[...model.sections, ...model.fringe].filter(
      (id) => state.sections[id]?.occupied !== 'unknown' && stale(id),
    ),
    ...[...model.points.keys()].filter(
      (id) => state.points[id]?.detected !== 'unknown' && stale(id),
    ),
  ];
}
