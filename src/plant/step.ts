// One step of the plant: a pure function of the last state, the inputs that arrived since, and
// the random stream (decision 0003). The same seed and the same inputs give the same run.
import type { Layout, PointsPosition, SectionId } from '../layout/index.js';
import type {
  PlantInput,
  PlantRecord,
  PlantState,
  PointsState,
  SectionState,
  SignalState,
} from './types.js';

/** What a step needs to know about the railway, worked out once when the plant is created. */
export interface StepContext {
  readonly layout: Layout;
  /** Each crossed section's partner, which shares its track circuit. */
  readonly partner: ReadonlyMap<SectionId, SectionId>;
  /** The range a points motor's run time is drawn from, in ms. */
  readonly throwMs: readonly [min: number, max: number];
  /** How long a signal holds its lamp without a command before it drops to danger, in ms. */
  readonly holdMs: number;
}

export function stepContext(
  layout: Layout,
  throwMs: readonly [number, number],
  holdMs: number,
): StepContext {
  const partner = new Map<SectionId, SectionId>();
  for (const {
    sections: [a, b],
  } of layout.crossings) {
    partner.set(a, b);
    partner.set(b, a);
  }
  return { layout, partner, throwMs, holdMs };
}

/** The railway as it starts: every section clear, points normal, signals at danger. */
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
  readonly changes: PlantRecord[];
}

/**
 * Moves the plant from `state` to time `at`. In order: motors run on and detect points that
 * reach their position, the inputs apply in the order they arrived, track circuits read the new
 * occupancy, points moving with their section occupied are recorded once a run, and signals left
 * uncommanded for `holdMs` drop to danger.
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
    changes: [],
  };
  runMotors(draft, at - state.at);
  const [min, max] = ctx.throwMs;
  const draw = (): number => Math.round(min + random() * (max - min));
  for (const input of inputs) apply(draft, input, draw);
  readTrackCircuits(draft);
  recordPointsMovedUnderTrain(draft);
  expireHolds(draft);
  const { points, signals, sections, changes } = draft;
  return { state: { at, sections, points, signals }, changes };
}

/** Runs each moving motor on by `elapsed` ms, and detects the points that reach their position. */
function runMotors(draft: Draft, elapsed: number): void {
  for (const [id, current] of Object.entries(draft.points)) {
    if (current.motor === null) continue;
    const doneMs = current.motor.doneMs + elapsed;
    if (doneMs >= current.motor.totalMs) {
      draft.points[id] = { lying: current.motor.to, motor: null };
      draft.changes.push({
        at: draft.at,
        type: 'pointsDetected',
        points: id,
        position: current.motor.to,
      });
    } else {
      draft.points[id] = { lying: 'moving', motor: { ...current.motor, doneMs } };
    }
  }
}

function apply(draft: Draft, input: PlantInput, draw: () => number): void {
  const { at } = draft;
  switch (input.type) {
    case 'occupyByHand':
      draft.byHand.set(input.section, input.occupied);
      return;
    case 'throw': {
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

/** A section is occupied when anything is on it, or on the other section of its crossing. */
function readTrackCircuits(draft: Draft): void {
  const { ctx, byHand, at } = draft;
  const before = draft.sections;
  draft.sections = {};
  for (const { id } of ctx.layout.sections) {
    const partner = ctx.partner.get(id);
    const occupied =
      byHand.get(id) === true || (partner !== undefined && byHand.get(partner) === true);
    draft.sections[id] = { occupied, byHand: byHand.get(id) === true };
    if (occupied !== before[id]?.occupied) {
      draft.changes.push({ at, type: 'occupancy', section: id, occupied });
    }
  }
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
