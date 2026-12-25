// One step of the plant: a pure function of the last state, the inputs that arrived since, and
// the random stream (decision 0003). The same seed and the same inputs give the same run.
import type { CabAuthority } from '../field/index.js';
import type { Layout, PointsPosition, SectionId, Step } from '../layout/index.js';
import { faulted, type Faulted } from './sensors.js';
import { aheadOf, beyond, lengthOf, trackOf, type Track } from './track.js';
import { changedEnds, contacts, extentOf, moveTrain } from './trains.js';
import type {
  ActiveFault,
  Approaching,
  AxleCounterState,
  CabState,
  PlantInput,
  PlantRecord,
  PlantState,
  PointsState,
  SectionState,
  SignalState,
  RailwayFault,
  TrainId,
  TrainState,
} from './types.js';

/** What a step needs to know about the railway, worked out once when the plant is created. */
export interface StepContext {
  readonly layout: Layout;
  readonly track: Track;
  /** The range a points motor's run time is drawn from, in ms. */
  readonly throwMs: readonly [min: number, max: number];
  /** How long a signal holds its lamp without a command before it drops to danger, in ms. */
  readonly holdMs: number;
  /** How long a cab goes without `drive` before it brakes to a stand, in ms. */
  readonly cabHoldMs: number;
}

export function stepContext(
  layout: Layout,
  throwMs: readonly [number, number],
  holdMs: number,
  cabHoldMs: number,
): StepContext {
  return { layout, track: trackOf(layout), throwMs, holdMs, cabHoldMs };
}

/** The railway as it starts: every section clear, points normal, signals at danger, no trains. */
export function initialState(layout: Layout, at: number): PlantState {
  return {
    at,
    sections: Object.fromEntries(
      layout.sections.map((s) => [s.id, { occupied: false, byHand: false }]),
    ),
    points: Object.fromEntries(layout.points.map((p) => [p.id, { lying: 'normal', motor: null }])),
    signals: Object.fromEntries(
      layout.signals.map((s) => [s.id, { lamp: 'danger', commandedAt: null }]),
    ),
    trains: {},
    contacts: [],
    cutRadios: [],
    failedTrackCircuits: [],
    axleCounters: Object.fromEntries(
      layout.sections
        .filter((s) => s.axleCounter === true)
        .map((s) => [s.id, { count: 0, disturbed: false }]),
    ),
    faults: [],
  };
}

/** The next state as a step builds it, and the changes it records on the way. */
interface Draft {
  readonly ctx: StepContext;
  readonly at: number;
  readonly points: Record<string, PointsState>;
  readonly signals: Record<string, SignalState>;
  readonly byHand: Map<SectionId, boolean>;
  sections: Record<string, SectionState>;
  trains: Record<TrainId, TrainState>;
  contacts: PlantState['contacts'];
  cutRadios: PlantState['cutRadios'];
  failedTrackCircuits: PlantState['failedTrackCircuits'];
  readonly axleCounters: Record<SectionId, AxleCounterState>;
  faults: PlantState['faults'];
  readonly changes: PlantRecord[];
}

/**
 * Moves the plant from `state` to time `at`. In order: motors run on and detect points that
 * reach their position, trains move over the interval past the lamps as they were, the inputs
 * apply in the order they arrived, track circuits read the new occupancy, axle counters count the
 * trains that came onto their sections and left them since the last tick, points moving with
 * their section occupied are recorded once a run, trains newly in contact collide, trains newly
 * over an obstruction strike it, each lie that starts or stops hiding something says so, signals left
 * uncommanded for `holdMs` drop to danger, and cabs not driven for `cabHoldMs` fall to safe. A
 * train placed by an input moves from the next tick, and a cab drives on what it's sent from the
 * next tick too.
 */
export function step(
  ctx: StepContext,
  state: PlantState,
  inputs: readonly PlantInput[],
  random: () => number,
  at: number,
): { readonly state: PlantState; readonly changes: readonly PlantRecord[] } {
  const draft: Draft = {
    ctx,
    at,
    points: { ...state.points },
    signals: { ...state.signals },
    byHand: new Map(Object.entries(state.sections).map(([id, s]) => [id, s.byHand])),
    sections: { ...state.sections },
    trains: { ...state.trains },
    contacts: state.contacts,
    cutRadios: state.cutRadios,
    failedTrackCircuits: state.failedTrackCircuits,
    axleCounters: { ...state.axleCounters },
    faults: state.faults,
    changes: [],
  };
  runMotors(draft, at - state.at);
  moveTrains(draft, at - state.at);
  const [min, max] = ctx.throwMs;
  const draw = (): number => Math.round(min + random() * (max - min));
  for (const input of inputs) apply(draft, input, draw);
  readTrackCircuits(draft);
  countTrains(draft, state.trains);
  recordPointsMovedUnderTrain(draft);
  recordCollisions(draft);
  recordStrikes(draft);
  recordHidings(draft);
  expireHolds(draft);
  expireCabHolds(draft);
  const {
    points,
    signals,
    sections,
    trains,
    contacts,
    cutRadios,
    failedTrackCircuits,
    axleCounters,
    faults,
  } = draft;
  return {
    state: {
      at,
      sections,
      points,
      signals,
      trains,
      contacts,
      cutRadios,
      failedTrackCircuits,
      axleCounters,
      faults,
    },
    changes: draft.changes,
  };
}

/** Moves every train on by `elapsed` ms, past the points as they now lie and the lamps as lit. */
function moveTrains(draft: Draft, elapsed: number): void {
  const { ctx } = draft;
  const around = {
    track: ctx.track,
    lineSpeed: ctx.layout.lineSpeed,
    points: draft.points,
    signals: draft.signals,
  };
  const trains: Record<TrainId, TrainState> = {};
  for (const [id, train] of Object.entries(draft.trains)) {
    const braking = brakingOf(draft, train);
    const moved = moveTrain(around, train, elapsed / 1_000, draft.at, draft.changes, braking);
    if (moved !== null) trains[id] = moved;
  }
  draft.trains = trains;
}

/**
 * Runs each moving motor on by `elapsed` ms, and detects the points that reach their position.
 * The working points each `detectionBypassed` reports run on too, unrecorded, since they're only
 * what a sensor says.
 */
function runMotors(draft: Draft, elapsed: number): void {
  for (const [id, current] of Object.entries(draft.points)) {
    const next = runMotor(current, elapsed);
    if (next === current) continue;
    draft.points[id] = next;
    if (next.motor === null) {
      draft.changes.push({
        at: draft.at,
        type: 'pointsDetected',
        points: id,
        position: next.lying,
      });
    }
  }
  draft.faults = draft.faults.map((f) =>
    f.bypass === undefined ? f : { ...f, bypass: runMotor(f.bypass, elapsed) },
  );
}

/** A set of points `elapsed` ms on: still, moving on, or lying where its motor got to. */
function runMotor(current: PointsState, elapsed: number): PointsState {
  if (current.motor === null) return current;
  const doneMs = current.motor.doneMs + elapsed;
  if (doneMs >= current.motor.totalMs) return { lying: current.motor.to, motor: null };
  return { lying: 'moving', motor: { ...current.motor, doneMs } };
}

function apply(draft: Draft, input: PlantInput, draw: () => number): void {
  const { at } = draft;
  switch (input.type) {
    case 'occupyByHand':
      draft.byHand.set(input.section, input.occupied);
      return;
    case 'placeTrain': {
      const { train } = input;
      draft.trains[train.id] = train;
      draft.changes.push({
        at,
        type: 'trainPlaced',
        train: train.id,
        headcode: train.headcode,
        sections: train.steps.map((s) => s.section),
        direction: (train.steps.at(-1) as Step).direction,
      });
      return;
    }
    case 'driveByHand':
      driveByHand(draft, input.train, input.targetSpeed);
      return;
    case 'drive':
      drive(draft, input);
      return;
    case 'changeEnds':
      changeEnds(draft, input.train);
      return;
    case 'cutRadio':
      cutRadio(draft, input.train, input.cut);
      return;
    case 'failTrackCircuit':
      failTrackCircuit(draft, input.section, input.failed);
      return;
    case 'beginFault':
    case 'endFault':
      (input.type === 'beginFault' ? beginFault : endFault)(draft, input.id, input.fault);
      return;
    case 'throw':
      throwInput(draft, input, draw);
      return;
    case 'resetAxleCounter': {
      // A counter still losing its count stays disturbed, whatever it's told.
      const disturbed = draft.faults.some(
        ({ fault }) => fault.kind === 'axleCounterDisturbed' && fault.section === input.section,
      );
      draft.axleCounters[input.section] = { count: 0, disturbed };
      draft.changes.push({
        at,
        type: 'axleCount',
        section: input.section,
        count: 0,
        disturbed,
        cause: 'reset',
      });
      return;
    }
    case 'aspect': {
      const current = draft.signals[input.signal] as SignalState;
      draft.signals[input.signal] = { lamp: input.aspect, commandedAt: input.at };
      if (current.lamp === input.aspect) return;
      draft.changes.push({
        at,
        type: 'lamp',
        signal: input.signal,
        lamp: input.aspect,
        cause: 'commanded',
      });
      return;
    }
  }
}

/**
 * A section is occupied when anything is on it, a train, an obstruction or a test's hand, or on
 * the other section of its crossing.
 */
function readTrackCircuits(draft: Draft): void {
  const { ctx, byHand, at } = draft;
  const before = draft.sections;
  const underTrains = sectionsUnderTrains(draft);
  const obstructed = new Set(
    draft.faults.flatMap(({ fault }) => (fault.kind === 'obstruction' ? [fault.section] : [])),
  );
  const anything = (id: SectionId | undefined): boolean =>
    id !== undefined && (byHand.get(id) === true || underTrains.has(id) || obstructed.has(id));
  draft.sections = {};
  for (const { id } of ctx.layout.sections) {
    const occupied = anything(id) || anything(ctx.track.partner.get(id));
    draft.sections[id] = { occupied, byHand: byHand.get(id) === true };
    if (occupied !== before[id]?.occupied) {
      draft.changes.push({ at, type: 'occupancy', section: id, occupied });
    }
  }
}

/**
 * Counts each train in on every section with an axle counter newly under it since the last tick,
 * and out on every one it has left: its head passing the counting head in, its tail passing one
 * out. A train placed is counted in on the sections under it, as if it had come in past the
 * counting heads, and one run off the edge is counted out. A count out at zero disturbs the
 * counter, which keeps its count at zero and reads occupied until it's reset (decision 0024).
 */
function countTrains(draft: Draft, before: Readonly<Record<TrainId, TrainState>>): void {
  const { ctx, at, axleCounters } = draft;
  if (Object.keys(axleCounters).length === 0) return;
  const under = (train: TrainState | undefined): Set<SectionId> =>
    new Set(
      train === undefined
        ? []
        : extentOf(ctx.track, train)
            .map((e) => e.section)
            .filter((s) => Object.hasOwn(axleCounters, s)),
    );
  const changes = new Map<SectionId, number>();
  const ids = new Set([...Object.keys(before), ...Object.keys(draft.trains)]);
  for (const id of ids) {
    const was = under(before[id]);
    const is = under(draft.trains[id]);
    for (const s of is) if (!was.has(s)) changes.set(s, (changes.get(s) ?? 0) + 1);
    for (const s of was) if (!is.has(s)) changes.set(s, (changes.get(s) ?? 0) - 1);
  }
  for (const { id } of ctx.layout.sections) {
    const change = changes.get(id) ?? 0;
    if (change === 0) continue;
    const counter = axleCounters[id] as AxleCounterState;
    const count = Math.max(0, counter.count + change);
    const disturbed = counter.disturbed || counter.count + change < 0;
    axleCounters[id] = { count, disturbed };
    draft.changes.push({ at, type: 'axleCount', section: id, count, disturbed, cause: 'counted' });
  }
}

/** The sections any train lies on now. */
function sectionsUnderTrains(draft: Draft): Set<SectionId> {
  const under = new Set<SectionId>();
  for (const train of Object.values(draft.trains)) {
    for (const { section } of extentOf(draft.ctx.track, train)) under.add(section);
  }
  return under;
}

/** Records points whose motor runs with their section occupied, once for each run. */
function recordPointsMovedUnderTrain(draft: Draft): void {
  for (const p of draft.ctx.layout.points) {
    const current = draft.points[p.id] as PointsState;
    if (current.motor === null || current.motor.movedUnderTrain) continue;
    if (!(draft.sections[p.section] as SectionState).occupied) continue;
    draft.points[p.id] = { lying: 'moving', motor: { ...current.motor, movedUnderTrain: true } };
    draft.changes.push({
      at: draft.at,
      type: 'incident',
      kind: 'pointsMovedUnderTrain',
      points: p.id,
      section: p.section,
    });
  }
}

/**
 * Records a collision for each pair of trains that has come into contact since the last tick,
 * once, and stops both where they are.
 */
function recordCollisions(draft: Draft): void {
  const before = new Set(draft.contacts.map(([a, b]) => `${a} ${b}`));
  const now = contacts(draft.ctx.track, Object.values(draft.trains));
  for (const { trains, sections } of now) {
    if (before.has(`${trains[0]} ${trains[1]}`)) continue;
    draft.changes.push({ at: draft.at, type: 'incident', kind: 'collision', trains, sections });
    for (const id of trains) {
      const train = draft.trains[id] as TrainState;
      draft.trains[id] = { ...train, speed: 0, stopped: train.stopped ?? 'collision' };
    }
  }
  draft.contacts = now.map((c) => c.trains);
}

/**
 * Records each train whose extent has come to cover an obstruction since the last tick, or lay
 * over it as it appeared, once for each obstruction, and stops it there for good.
 */
function recordStrikes(draft: Draft): void {
  const { ctx, at } = draft;
  draft.faults = draft.faults.map((active) => {
    const { fault, struck } = active;
    if (fault.kind !== 'obstruction' || struck === undefined) return active;
    const hit = Object.values(draft.trains)
      .filter((t) => !struck.includes(t.id))
      .filter((t) =>
        extentOf(ctx.track, t).some(
          (e) => e.section === fault.section && e.from <= fault.offset && fault.offset <= e.to,
        ),
      )
      .map((t) => t.id)
      .sort();
    if (hit.length === 0) return active;
    for (const id of hit) {
      const train = draft.trains[id] as TrainState;
      draft.trains[id] = { ...train, speed: 0, stopped: train.stopped ?? 'obstruction' };
      draft.changes.push({
        at,
        type: 'incident',
        kind: 'obstructionStruck',
        train: id,
        section: fault.section,
        fault: active.id,
      });
    }
    return { ...active, struck: [...struck, ...hit] };
  });
}

/**
 * Records each lie that has started or stopped hiding something since the last tick, judged on
 * the truth as this tick leaves it. Only the lie whose reading the field reports hides anything.
 */
function recordHidings(draft: Draft): void {
  if (!draft.faults.some((f) => f.hiding !== undefined)) return;
  const { ctx, at } = draft;
  const f = faulted(draft, ctx.track.partner);
  const underTrains = sectionsUnderTrains(draft);
  draft.faults = draft.faults.map((active) => {
    if (active.hiding === undefined) return active;
    const hiding = hides(draft, f, underTrains, active);
    if (hiding === active.hiding) return active;
    draft.changes.push({ at, type: 'hiding', fault: active.id, hiding });
    return { ...active, hiding };
  });
}

/**
 * Whether a lie hides something now: a track circuit reading clear with anything on its section,
 * an axle counter reading clear with a train on its section, or points detected where they don't
 * lie. A lie the field doesn't report, under an older one on the same sensor, hides nothing.
 */
function hides(
  draft: Draft,
  f: Faulted,
  underTrains: ReadonlySet<SectionId>,
  active: ActiveFault,
): boolean {
  const { fault, id } = active;
  switch (fault.kind) {
    case 'trackCircuitClear': {
      const other = draft.ctx.track.partner.get(fault.section);
      const reported = [fault.section, other].some(
        (s) => f.trackCircuitClear.get(s ?? '')?.id === id,
      );
      return reported && (draft.sections[fault.section] as SectionState).occupied;
    }
    case 'axleCounterClear':
      return f.axleCounterClear.get(fault.section)?.id === id && underTrains.has(fault.section);
    case 'detectionStuck':
    case 'detectionBypassed': {
      if (f.detection.get(fault.points)?.id !== id) return false;
      const reads = fault.kind === 'detectionStuck' ? fault.position : active.bypass?.lying;
      const lying = (draft.points[fault.points] as PointsState).lying;
      return reads !== undefined && reads !== 'moving' && reads !== lying;
    }
    default:
      return false;
  }
}

/**
 * Turns a standing train, and clears its cab's display and controls. On a moving one, records a
 * warning. The cab at the other end is nobody's until the computer drives it: a drive for the old
 * one, taken a moment before the turn, would take the train off the other way with no authority
 * (milestone 7, T8: seed 2517 of `all`).
 */
function changeEnds(draft: Draft, id: TrainId): void {
  const { at } = draft;
  const train = draft.trains[id];
  if (train === undefined) return;
  if (train.speed !== 0) {
    draft.changes.push({ at, type: 'changeEndsIgnored', train: id, speed: train.speed });
    return;
  }
  const turned = changedEnds(draft.ctx.track, train);
  draft.trains[id] = turned;
  const head = turned.steps.at(-1) as Step;
  draft.changes.push({
    at,
    type: 'endsChanged',
    train: id,
    head: head.section,
    direction: head.direction,
  });
  if (train.driver.kind === 'cab') {
    show(draft, turned, { ...train.driver, targetSpeed: 0, turnedAt: at }, null);
  }
}

function cutRadio(draft: Draft, train: TrainId, cut: boolean): void {
  if (draft.cutRadios.includes(train) === cut) return;
  draft.cutRadios = cut
    ? [...draft.cutRadios, train].sort()
    : draft.cutRadios.filter((t) => t !== train);
  draft.changes.push({ at: draft.at, type: 'radioCut', train, cut });
}

function failTrackCircuit(draft: Draft, section: SectionId, failed: boolean): void {
  if (draft.failedTrackCircuits.includes(section) === failed) return;
  draft.failedTrackCircuits = failed
    ? [...draft.failedTrackCircuits, section].sort()
    : draft.failedTrackCircuits.filter((s) => s !== section);
  draft.changes.push({ at: draft.at, type: 'trackCircuit', section, failed });
}

/** A test's hand on a train, or the lineside driver given it back. */
function driveByHand(draft: Draft, id: TrainId, targetSpeed: number | null): void {
  const train = draft.trains[id];
  // A train that ran off the layout since is beyond anyone's hand.
  if (train === undefined) return;
  draft.trains[id] = {
    ...train,
    driver: targetSpeed === null ? { kind: 'lineside' } : { kind: 'byHand', targetSpeed },
  };
}

/**
 * A throw command, which a stuck points motor ignores. The working points each
 * `detectionBypassed` on them reports are thrown too, on the same run's length when the real
 * points start one, so they move as working points would: drawn once, and drawn only if needed.
 */
function throwInput(
  draft: Draft,
  input: Extract<PlantInput, { type: 'throw' }>,
  draw: () => number,
): void {
  let drawn: number | undefined;
  const once = (): number => (drawn ??= draw());
  if (!stuck(draft.faults, input.points)) throwReal(draft, input, once);
  draft.faults = draft.faults.map((f) =>
    f.bypass === undefined ||
    f.fault.kind !== 'detectionBypassed' ||
    f.fault.points !== input.points
      ? f
      : { ...f, bypass: throwPoints(f.bypass, input.to, once) },
  );
}

function throwReal(
  draft: Draft,
  input: Extract<PlantInput, { type: 'throw' }>,
  draw: () => number,
): void {
  const { at } = draft;
  const current = draft.points[input.points] as PointsState;
  const next = throwPoints(current, input.to, draw);
  if (next === current) return;
  draft.points[input.points] = next;
  draft.changes.push(
    next.motor === null
      ? { at, type: 'pointsDetected', points: input.points, position: input.to }
      : {
          at,
          type: 'pointsMoving',
          points: input.points,
          to: input.to,
          throwMs: next.motor.totalMs - next.motor.doneMs,
        },
  );
}

/**
 * The rate a train brakes at now: its emergency rate while its cab asks for it and hasn't fallen
 * to safe, and its service rate otherwise (decision 0025). Late braking lowers either, needing the
 * fault's extra distance more to stop: the lowest rate, if more than one fault is on it.
 */
function brakingOf(draft: Draft, train: TrainState): number {
  const { driver } = train;
  const emergency = driver.kind === 'cab' && driver.emergency && !driver.held;
  return emergency ? emergencyRateOf(draft, train) : serviceRateOf(draft.faults, train);
}

/** A train's service rate, as late braking leaves it. */
function serviceRateOf(faults: readonly ActiveFault[], train: TrainState): number {
  let rate = train.braking;
  for (const f of faults) {
    if (f.train === train.id && f.rate !== undefined) rate = Math.min(rate, f.rate);
  }
  return rate;
}

/** A train's emergency rate, as late braking leaves it: lowered by the same extra distance. */
function emergencyRateOf(draft: Draft, train: TrainState): number {
  let rate = train.emergencyBraking;
  const speed = Math.min(draft.ctx.layout.lineSpeed, train.maxSpeed);
  for (const { fault, train: on } of draft.faults) {
    if (on !== train.id || fault.kind !== 'lateBraking') continue;
    rate = Math.min(rate, lateRate(speed, train.emergencyBraking, fault.extraM));
  }
  return rate;
}

/** Whether a `pointsStuck` is under way on the points, so a throw doesn't move them. */
function stuck(faults: readonly ActiveFault[], points: string): boolean {
  return faults.some(({ fault }) => fault.kind === 'pointsStuck' && fault.points === points);
}

/** The kinds of fault that land on a train. */
const ON_A_TRAIN: ReadonlySet<RailwayFault['kind']> = new Set([
  'radioCut',
  'radioLoss',
  'radioDelay',
  'lateBraking',
]);

/**
 * Begins a railway fault. One on a train lands on a train on the railway now, by its number in id
 * order, and with none on the railway does nothing, and says so. Late braking works out the train's
 * rate here, from line speed or its top speed, whichever is lower.
 */
function beginFault(draft: Draft, id: number, fault: RailwayFault): void {
  const { at } = draft;
  if (!ON_A_TRAIN.has(fault.kind) || !('train' in fault)) {
    draft.faults = [...draft.faults, { id, fault, ...onTheRailway(draft, fault) }];
    draft.changes.push({
      at,
      type: 'fault',
      id,
      phase: 'begin',
      fault,
      ...(fault.kind === 'obstruction'
        ? { approaching: approaching(draft, fault.section, fault.offset) }
        : {}),
    });
    if (fault.kind === 'axleCounterDisturbed') disturb(draft, fault.section);
    return;
  }
  const ids = Object.keys(draft.trains).sort();
  const train = ids[fault.train % Math.max(1, ids.length)];
  if (train === undefined) {
    draft.changes.push({ at, type: 'fault', id, phase: 'begin', fault, ignored: 'noTrain' });
    return;
  }
  if (fault.kind !== 'lateBraking') {
    draft.faults = [...draft.faults, { id, fault, train }];
    draft.changes.push({ at, type: 'fault', id, phase: 'begin', fault, train });
    return;
  }
  const state = draft.trains[train] as TrainState;
  const rate = lateRate(
    Math.min(draft.ctx.layout.lineSpeed, state.maxSpeed),
    state.braking,
    fault.extraM,
  );
  draft.faults = [...draft.faults, { id, fault, train, rate }];
  draft.changes.push({ at, type: 'fault', id, phase: 'begin', fault, train, rate });
}

/**
 * The trains heading for a point `offset` metres along a section: each whose head reaches it along
 * the track ahead, as the points lie now, with how far it has to go, and each already over it, 0 m
 * from it. In id order.
 */
function approaching(draft: Draft, section: SectionId, offset: number): Approaching[] {
  const { track } = draft.ctx;
  return Object.values(draft.trains)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((train): Approaching[] => {
      const over = extentOf(track, train).some(
        (e) => e.section === section && e.from <= offset && offset <= e.to,
      );
      const metres = over ? 0 : distanceAhead(draft, train, section, offset);
      if (metres === null) return [];
      const headIn = train.steps.at(-1)?.section === section;
      return [
        {
          train: train.id,
          metres,
          speed: train.speed,
          braking: train.braking,
          emergencyBraking: emergencyRateOf(draft, train),
          ...(headIn ? { headIn: true as const } : {}),
        },
      ];
    });
}

/**
 * How far a train's head has to run to reach a point `offset` metres along a section, along the
 * track ahead as the points lie, or null if the track ahead never reaches it: it ends, meets points
 * moving or set against it, or comes round to a section it has passed.
 */
function distanceAhead(
  draft: Draft,
  train: TrainState,
  section: SectionId,
  offset: number,
): number | null {
  const { track } = draft.ctx;
  // How far along a step, in the train's direction, the point is.
  const along = (step: Step): number =>
    step.direction === 'up' ? offset : lengthOf(track, step.section) - offset;
  let step = train.steps.at(-1);
  if (step === undefined) return null;
  if (step.section === section && along(step) >= train.offset) return along(step) - train.offset;
  let metres = lengthOf(track, step.section) - train.offset;
  const visited = new Set<SectionId>([step.section]);
  for (;;) {
    const next = beyond(track, draft.points, step.section, aheadOf(track, step));
    if (next.kind !== 'step' || visited.has(next.step.section)) return null;
    step = next.step;
    visited.add(step.section);
    if (step.section === section) return metres + along(step);
    metres += lengthOf(track, step.section);
  }
}

/** What a fault that isn't on a train starts with: a lie hides nothing yet. */
function onTheRailway(draft: Draft, fault: RailwayFault): Partial<ActiveFault> {
  switch (fault.kind) {
    case 'detectionBypassed':
      return { bypass: draft.points[fault.points] as PointsState, hiding: false };
    case 'obstruction':
      return { struck: [] };
    case 'trackCircuitClear':
    case 'axleCounterClear':
    case 'detectionStuck':
      return { hiding: false };
    default:
      return {};
  }
}

/** An axle counter losing its count: it keeps its count, and reads occupied until it's reset. */
function disturb(draft: Draft, section: SectionId): void {
  const counter = draft.axleCounters[section] as AxleCounterState;
  draft.axleCounters[section] = { count: counter.count, disturbed: true };
  draft.changes.push({
    at: draft.at,
    type: 'axleCount',
    section,
    count: counter.count,
    disturbed: true,
    cause: 'disturbed',
  });
}

/**
 * The braking rate that needs `extraM` metres more than `braking` does to stop from `speed`.
 * Rounded up to a thousandth of a m/s², so the extra distance is never more than asked.
 */
export function lateRate(speed: number, braking: number, extraM: number): number {
  const usual = (speed * speed) / (2 * braking);
  return Math.ceil((speed * speed * 1_000) / (2 * (usual + extraM))) / 1_000;
}

/**
 * Ends a railway fault. One whose train has left the railway since, or that found no train, does
 * nothing, and says so.
 */
function endFault(draft: Draft, id: number, fault: RailwayFault): void {
  const { at } = draft;
  const active = draft.faults.find((f) => f.id === id);
  draft.faults = draft.faults.filter((f) => f.id !== id);
  if (active === undefined) {
    draft.changes.push({ at, type: 'fault', id, phase: 'end', fault, ignored: 'noTrain' });
    return;
  }
  if (active.hiding === true) {
    draft.changes.push({ at, type: 'hiding', fault: id, hiding: false });
  }
  const { train, rate } = active;
  const on = {
    ...(train === undefined ? {} : { train }),
    ...(rate === undefined ? {} : { rate }),
  };
  const gone = train !== undefined && !Object.hasOwn(draft.trains, train);
  draft.changes.push({
    at,
    type: 'fault',
    id,
    phase: 'end',
    fault,
    ...on,
    ...(gone ? { ignored: 'trainGone' as const } : {}),
  });
}

/**
 * A cab's controls set as the computer sent them, and its hold released until `cabHoldMs` after
 * the reading the drive was worked out from, which the computer planned its curve from (T8's
 * hunt). A drive worked out from a reading `cabHoldMs` old or more is ignored, as one held up in
 * the network: the computer that sent it didn't know where the train is now, and the cab holds as
 * if no drive had come (T8's hunt, decision 0010). So is one from a reading older than the last
 * drive's, or taken before the train last changed ends, whose end of authority may lie behind it
 * now.
 */
function drive(draft: Draft, input: Extract<PlantInput, { type: 'drive' }>): void {
  const train = draft.trains[input.train];
  // A train that ran off the layout since has no cab to drive.
  if (train?.driver.kind !== 'cab') return;
  if (input.at - input.basedOn >= draft.ctx.cabHoldMs) return;
  const { drivenAt, turnedAt } = train.driver;
  if (input.basedOn < Math.max(drivenAt ?? -Infinity, turnedAt ?? -Infinity)) return;
  const cab: CabState = {
    ...train.driver,
    targetSpeed: input.targetSpeed,
    drivenAt: input.basedOn,
    held: false,
    emergency: input.emergency === true,
  };
  if (train.driver.held) {
    draft.changes.push({ at: draft.at, type: 'cabHeld', train: train.id, held: false });
  }
  if (train.driver.emergency !== cab.emergency) {
    draft.changes.push({
      at: draft.at,
      type: 'cabEmergency',
      train: train.id,
      emergency: cab.emergency,
    });
  }
  show(draft, train, cab, input.authority);
}

/** Puts a cab on a train, showing `display`, and records the display if it changed. */
function show(draft: Draft, train: TrainState, cab: CabState, display: CabAuthority): void {
  draft.trains[train.id] = { ...train, driver: { ...cab, display } };
  if (sameAuthority(cab.display, display)) return;
  draft.changes.push({ at: draft.at, type: 'cabDisplay', train: train.id, display });
}

function sameAuthority(a: CabAuthority, b: CabAuthority): boolean {
  if (a === null || b === null) return a === b;
  if ('signal' in a.end) return 'signal' in b.end && a.end.signal === b.end.signal;
  return 'joint' in b.end && a.end.joint === b.end.joint;
}

/**
 * Holds every cab that hasn't been driven for `cabHoldMs`, or ever: it brakes to a stand at the
 * train's service rate from the next tick (decision 0010).
 */
function expireCabHolds(draft: Draft): void {
  const { at } = draft;
  for (const [id, train] of Object.entries(draft.trains)) {
    const { driver } = train;
    if (driver.kind !== 'cab' || driver.held) continue;
    if (at - (driver.drivenAt ?? -Infinity) < draft.ctx.cabHoldMs) continue;
    draft.trains[id] = { ...train, driver: { ...driver, held: true } };
    draft.changes.push({ at, type: 'cabHeld', train: id, held: true });
  }
}

/** Drops to danger every signal that hasn't been commanded for `holdMs` (decision 0010). */
function expireHolds(draft: Draft): void {
  const { at } = draft;
  for (const [id, current] of Object.entries(draft.signals)) {
    if (current.lamp === 'danger') continue;
    if (at - (current.commandedAt ?? -Infinity) < draft.ctx.holdMs) continue;
    draft.signals[id] = { ...current, lamp: 'danger' };
    draft.changes.push({ at, type: 'lamp', signal: id, lamp: 'danger', cause: 'holdExpired' });
  }
}

/**
 * A throw command's effect on a set of points. To the position they lie in, or are already
 * moving to, it does nothing. From the other position it starts the motor on a run of a drawn
 * length. Mid-run it reverses the motor from where it is, so going back takes as long as it has
 * run, and nothing new is drawn.
 */
function throwPoints(current: PointsState, to: PointsPosition, draw: () => number): PointsState {
  if (current.motor === null) {
    if (current.lying === to) return current;
    return {
      lying: 'moving',
      motor: { from: current.lying, to, totalMs: draw(), doneMs: 0, movedUnderTrain: false },
    };
  }
  const { motor } = current;
  if (motor.to === to) return current;
  // Reversed before it has moved at all, it's still lying where it was.
  if (motor.doneMs === 0) return { lying: to, motor: null };
  return {
    lying: 'moving',
    motor: {
      from: motor.to,
      to,
      totalMs: motor.totalMs,
      doneMs: motor.totalMs - motor.doneMs,
      movedUnderTrain: false,
    },
  };
}
