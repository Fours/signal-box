// The plant: the railway itself, stepped on a fixed tick from the scheduler it's handed
// (decisions 0001 and 0003). Plain code, not an actor. The field actor fronts it.
import type { Scheduler } from '@kylewillett/troupe';
import type { FieldControl, Indication } from '../field/index.js';
import type { AreaId, Layout, SectionId, Step } from '../layout/index.js';
import { initialState, step, stepContext } from './step.js';
import { placed } from './trains.js';
import type {
  Plant,
  PlantInput,
  PlantRecord,
  PlantState,
  TrainId,
  TrainSpec,
  TrainState,
} from './types.js';

export interface PlantOptions {
  layout: Layout;
  scheduler: Scheduler;
  /** A seeded stream in [0, 1), for points' throw times. */
  random: () => number;
  /** How often the plant steps, in ms of the scheduler's time. Default 100. */
  tickMs?: number;
  points?: {
    /** The range a points motor's run time is drawn from, in ms. Default [3_000, 5_000]. */
    throwMs?: readonly [min: number, max: number];
  };
  signals?: {
    /** How long a signal holds its lamp without a command before it drops to danger. Default 2_000. */
    holdMs?: number;
  };
  cabs?: {
    /** How long a cab goes without `drive` before it brakes to a stand, in ms. Default 2_000. */
    holdMs?: number;
  };
}

export const DEFAULT_TICK_MS = 100;
export const DEFAULT_THROW_MS: readonly [number, number] = [3_000, 5_000];
export const DEFAULT_HOLD_MS = 2_000;
export const DEFAULT_CAB_HOLD_MS = 2_000;

/**
 * Creates the plant for a layout and starts its tick. Everything starts safe: sections clear,
 * points lying normal, signals at danger.
 * @throws RangeError if an option is out of range.
 */
export function createPlant(options: PlantOptions): Plant {
  const { layout, scheduler, random } = options;
  const tickMs = options.tickMs ?? DEFAULT_TICK_MS;
  const throwMs = options.points?.throwMs ?? DEFAULT_THROW_MS;
  const holdMs = options.signals?.holdMs ?? DEFAULT_HOLD_MS;
  const cabHoldMs = options.cabs?.holdMs ?? DEFAULT_CAB_HOLD_MS;
  positive('tickMs', tickMs);
  positive('points.throwMs[0]', throwMs[0]);
  positive('points.throwMs[1]', throwMs[1]);
  if (throwMs[1] < throwMs[0]) {
    throw new RangeError(
      `points.throwMs must be [min, max] with min <= max, got [${String(throwMs[0])}, ${String(throwMs[1])}]`,
    );
  }
  positive('signals.holdMs', holdMs);
  positive('cabs.holdMs', cabHoldMs);

  const ctx = stepContext(layout, [throwMs[0], throwMs[1]], holdMs, cabHoldMs);
  const signals = new Set(layout.signals.map((s) => s.id));
  const joints = new Set(layout.joints.map((j) => j.id));
  const areas = areaMembers(layout);
  const record: PlantRecord[] = [];
  let state: PlantState = initialState(layout, scheduler.now());
  let inputs: PlantInput[] = [];
  let stopped = false;
  const listeners = new Set<(at: number) => void>();

  const tick = (): void => {
    const next = step(ctx, state, inputs, random, scheduler.now());
    inputs = [];
    state = next.state;
    record.push(...next.changes);
    cancel = scheduler.setTimer(tick, tickMs);
    for (const listener of [...listeners]) listener(state.at);
  };
  let cancel = scheduler.setTimer(tick, tickMs);

  const accept = (input: PlantInput): void => {
    if (!stopped) inputs.push(input);
  };
  const pending = (train: TrainId): TrainState | undefined =>
    inputs.find(
      (i): i is Extract<PlantInput, { type: 'placeTrain' }> =>
        i.type === 'placeTrain' && i.train.id === train,
    )?.train;
  /** The train as it is, or as it will be placed on the next tick. */
  const trainOf = (train: TrainId): TrainState => {
    const found = state.trains[train] ?? pending(train);
    if (found === undefined) throw new RangeError(`No train ${train} in the plant`);
    return found;
  };

  return {
    layout,
    record,
    snapshot: () => state,
    placeTrain(spec) {
      checkTrain(spec);
      if (Object.hasOwn(state.trains, spec.id) || pending(spec.id) !== undefined) {
        throw new RangeError(`Train ${spec.id} is already in the plant`);
      }
      known('section', spec.head.section, state.sections);
      const length = ctx.track.sections.get(spec.head.section)?.length ?? 0;
      if (!(spec.head.offset > 0 && spec.head.offset <= length)) {
        throw new RangeError(
          `Train ${spec.id}'s head offset must be in (0, ${String(length)}] on ${spec.head.section}, got ${String(spec.head.offset)}`,
        );
      }
      accept({
        at: scheduler.now(),
        type: 'placeTrain',
        train: placed(ctx.track, state.points, spec),
      });
    },
    driveByHand(train, targetSpeed) {
      if (trainOf(train).driver.kind === 'cab') {
        throw new RangeError(`Train ${train} is driven from its cab, not by hand`);
      }
      if (targetSpeed !== null) speedAtLeastZero(targetSpeed);
      accept({ at: scheduler.now(), type: 'driveByHand', train, targetSpeed });
    },
    cutRadio(train, cut) {
      trainOf(train);
      accept({ at: scheduler.now(), type: 'cutRadio', train, cut });
    },
    radio: {
      isCut: (train) => state.cutRadios.includes(train),
    },
    cab: {
      read(id) {
        const train = state.trains[id];
        if (train === undefined) return { type: 'gone', train: id };
        const head = train.steps.at(-1) as Step;
        return {
          type: 'odometry',
          train: id,
          head: { section: head.section, offset: train.offset, direction: head.direction },
          speed: train.speed,
          characteristics: {
            length: train.length,
            maxSpeed: train.maxSpeed,
            acceleration: train.acceleration,
            braking: train.braking,
          },
          display: train.driver.kind === 'cab' ? train.driver.display : null,
        };
      },
      command(control) {
        if (trainOf(control.train).driver.kind !== 'cab') {
          throw new RangeError(`Train ${control.train} has no cab for a computer to drive`);
        }
        if (control.type === 'drive') {
          speedAtLeastZero(control.targetSpeed);
          const end = control.authority?.end;
          if (end !== undefined && 'signal' in end && !signals.has(end.signal)) {
            throw new RangeError(`No signal ${end.signal} in ${layout.id}`);
          }
          if (end !== undefined && 'joint' in end && !joints.has(end.joint)) {
            throw new RangeError(`No joint ${end.joint} in ${layout.id}`);
          }
        }
        accept({ ...control, at: scheduler.now() });
      },
    },
    failTrackCircuit(section, failed) {
      known('section', section, state.sections);
      accept({ at: scheduler.now(), type: 'failTrackCircuit', section, failed });
    },
    occupyByHand(section, occupied) {
      known('section', section, state.sections);
      accept({ at: scheduler.now(), type: 'occupyByHand', section, occupied });
    },
    field: {
      read(area) {
        const members = areas.get(area);
        if (members === undefined) throw new RangeError(`No area ${area} in ${layout.id}`);
        return indications(state, members);
      },
      command(control: FieldControl) {
        if (control.type === 'throw') known('points', control.points, state.points);
        else known('signal', control.signal, state.signals);
        accept({ ...control, at: scheduler.now() });
      },
      onTick(listener) {
        const own = (at: number): void => {
          listener(at);
        };
        listeners.add(own);
        return () => {
          listeners.delete(own);
        };
      },
    },
    stop() {
      stopped = true;
      inputs = [];
      cancel();
    },
  };
}

interface AreaMembers {
  readonly sections: readonly SectionId[];
  readonly points: readonly string[];
  readonly signals: readonly string[];
}

/**
 * Each area's sections and then its fringe, the neighbours' sections it reads but never commands;
 * the points that stand in its own sections; and the signals it commands, which are those that
 * face into it (decision 0013). Each in layout order.
 */
function areaMembers(layout: Layout): ReadonlyMap<AreaId, AreaMembers> {
  const areaOf = new Map(layout.sections.map((s) => [s.id, s.area]));
  const inArea = (area: AreaId) => (item: { section: SectionId }) =>
    areaOf.get(item.section) === area;
  return new Map(
    layout.areas.map(({ id }) => [
      id,
      {
        sections: [
          ...layout.sections.filter((s) => s.area === id).map((s) => s.id),
          ...(layout.fringes[id] ?? []),
        ],
        points: layout.points.filter(inArea(id)).map((p) => p.id),
        signals: layout.signals.filter((s) => layout.signalAreas[s.id] === id).map((s) => s.id),
      },
    ]),
  );
}

/** What the field reports: a failed track circuit reads occupied, whatever is on the section. */
function indications(state: PlantState, members: AreaMembers): Indication[] {
  const values: Indication[] = [];
  const failed = new Set(state.failedTrackCircuits);
  for (const id of members.sections) {
    const occupied = failed.has(id) || (state.sections[id]?.occupied ?? true);
    values.push({ kind: 'section', id, occupied });
  }
  for (const id of members.points) {
    const lying = state.points[id]?.lying ?? 'moving';
    values.push({ kind: 'points', id, detected: lying === 'moving' ? 'none' : lying });
  }
  for (const id of members.signals) {
    values.push({ kind: 'signal', id, lamp: state.signals[id]?.lamp ?? 'danger' });
  }
  return values;
}

function checkTrain(spec: TrainSpec): void {
  const rates: [string, number][] = [
    ['length', spec.length],
    ['maxSpeed', spec.maxSpeed],
    ['acceleration', spec.acceleration],
    ['braking', spec.braking],
  ];
  for (const [name, value] of rates) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`Train ${spec.id}'s ${name} must be positive, got ${String(value)}`);
    }
  }
  const speed = spec.speed ?? 0;
  if (!Number.isFinite(speed) || speed < 0 || speed > spec.maxSpeed) {
    throw new RangeError(
      `Train ${spec.id}'s speed must be from 0 to its maxSpeed, got ${String(speed)}`,
    );
  }
}

function speedAtLeastZero(speed: number): void {
  if (!(Number.isFinite(speed) && speed >= 0)) {
    throw new RangeError(`A target speed must be at least 0, got ${String(speed)}`);
  }
}

function positive(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive number of ms, got ${String(value)}`);
  }
}

function known(kind: string, id: string, ids: Readonly<Record<string, unknown>>): void {
  if (!Object.hasOwn(ids, id)) throw new RangeError(`No ${kind} ${id} in the plant`);
}
