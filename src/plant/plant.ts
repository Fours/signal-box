// The plant: the railway itself, stepped on a fixed tick from the scheduler it's handed
// (decisions 0001 and 0003). Plain code, not an actor. The field actor fronts it.
import type { Scheduler } from '@kylewillett/troupe';
import type { FieldControl, Indication } from '../field/index.js';
import type { AreaId, Layout, SectionId, Step } from '../layout/index.js';
import type { Track } from './track.js';
import { axleCounterReads, detectionReads, faulted, trackCircuitReads } from './sensors.js';
import { initialState, step, stepContext } from './step.js';
import { placed } from './trains.js';
import type {
  Plant,
  PlantInput,
  PlantRecord,
  PlantState,
  RailwayFault,
  TrainId,
  TrainSpec,
  TrainState,
} from './types.js';

export interface PlantOptions {
  layout: Layout;
  scheduler: Scheduler;
  /** A seeded stream in [0, 1), for points' throw times. */
  random: () => number;
  /**
   * A seeded stream in [0, 1) for what the railway's faults draw as they go: each message a
   * `radioLoss` might drop, and each delay a `radioDelay` adds. Default `random`. Give one of its
   * own so the faults' draws never shift the points' throw times.
   */
  faultRandom?: () => number;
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
  const faultRandom = options.faultRandom ?? random;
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
  /** The faults begun and not yet ended, by id, so `endFault` can be checked when it's called. */
  const begun = new Map<number, RailwayFault>();
  let faults = 0;
  const onTrain = (train: TrainId, kind: RailwayFault['kind']) =>
    state.faults.filter((f) => f.train === train && f.fault.kind === kind);
  const isCut = (train: TrainId): boolean =>
    state.cutRadios.includes(train) || onTrain(train, 'radioCut').length > 0;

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
    beginFault(fault) {
      checkFault(fault, ctx.track, new Set(Object.keys(state.axleCounters)));
      faults += 1;
      const id = faults;
      begun.set(id, fault);
      accept({ at: scheduler.now(), type: 'beginFault', id, fault });
      return id;
    },
    endFault(id) {
      const fault = begun.get(id);
      if (fault === undefined) throw new RangeError(`No fault ${String(id)} under way`);
      begun.delete(id);
      accept({ at: scheduler.now(), type: 'endFault', id, fault });
    },
    radio: {
      isCut,
      carry(train) {
        if (isCut(train)) return null;
        for (const { fault } of onTrain(train, 'radioLoss')) {
          if (fault.kind === 'radioLoss' && faultRandom() < fault.loss) return null;
        }
        let delay = 0;
        for (const { fault } of onTrain(train, 'radioDelay')) {
          if (fault.kind !== 'radioDelay') continue;
          delay = Math.max(delay, Math.round(faultRandom() * fault.maxMs));
        }
        return delay;
      },
    },
    cab: {
      read(id) {
        const train = state.trains[id];
        if (train === undefined) return { type: 'gone', train: id };
        const head = train.steps.at(-1) as Step;
        return {
          type: 'odometry',
          train: id,
          at: state.at,
          head: { section: head.section, offset: train.offset, direction: head.direction },
          speed: train.speed,
          characteristics: {
            length: train.length,
            maxSpeed: train.maxSpeed,
            acceleration: train.acceleration,
            braking: train.braking,
            emergencyBraking: train.emergencyBraking,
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
        return indications(state, members, ctx.track.partner);
      },
      command(control: FieldControl) {
        if (control.type === 'throw') known('points', control.points, state.points);
        else if (control.type === 'aspect') known('signal', control.signal, state.signals);
        else known('axle counter on section', control.section, state.axleCounters);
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

/**
 * What the field reports, as `sensors.ts` reads it: each section's track circuit, then the axle
 * counters of those that have one, then points, then signals.
 */
function indications(
  state: PlantState,
  members: AreaMembers,
  partner: ReadonlyMap<SectionId, SectionId>,
): Indication[] {
  const values: Indication[] = [];
  const f = faulted(state, partner);
  for (const id of members.sections) {
    values.push({ kind: 'section', id, occupied: trackCircuitReads(state, f, id) });
  }
  for (const id of members.sections) {
    const counter = axleCounterReads(state, f, id);
    if (counter !== null) values.push({ kind: 'axleCounter', id, ...counter });
  }
  for (const id of members.points) {
    values.push({ kind: 'points', id, detected: detectionReads(state, f, id) });
  }
  for (const id of members.signals) {
    values.push({ kind: 'signal', id, lamp: state.signals[id]?.lamp ?? 'danger' });
  }
  return values;
}

/** Checks a railway fault the plant is asked to carry out. */
function checkFault(fault: RailwayFault, track: Track, counted: ReadonlySet<string>): void {
  const sections = new Set(track.sections.keys());
  const points = new Set([...track.pointsAt.values()].map((p) => p.id));
  const f = fault as unknown as Record<string, unknown>;
  const where = `A ${String(f['kind'])} fault`;
  const trainNumber = (): void => {
    const n = f['train'];
    if (!(typeof n === 'number' && Number.isInteger(n) && n >= 0)) {
      throw new RangeError(`${where} needs a train number, a whole number at least 0`);
    }
  };
  const inRange = (key: string, ok: (value: number) => boolean, what: string) => (): void => {
    trainNumber();
    const value = f[key];
    if (!(typeof value === 'number' && Number.isFinite(value) && ok(value))) {
      throw new RangeError(`${where}'s ${key} must be ${what}, got ${String(value)}`);
    }
  };
  const named = (key: string, kind: string, ids: ReadonlySet<string>) => (): void => {
    const id = f[key];
    if (typeof id !== 'string' || !ids.has(id)) {
      throw new RangeError(`No ${kind} ${String(id)} in the plant`);
    }
  };
  const checks: Record<RailwayFault['kind'], () => void> = {
    radioCut: trainNumber,
    radioLoss: inRange('loss', (v) => v > 0 && v <= 1, 'in (0, 1]'),
    radioDelay: inRange(
      'maxMs',
      (v) => Number.isInteger(v) && v > 0,
      'a whole number of ms above 0',
    ),
    lateBraking: inRange('extraM', (v) => v >= 0, 'at least 0'),
    pointsStuck: named('points', 'points', points),
    pointsUndetected: named('points', 'points', points),
    trackCircuitFailed: named('section', 'section', sections),
    trackCircuitClear: named('section', 'section', sections),
    axleCounterClear: named('section', 'axle counter on section', counted),
    axleCounterDisturbed: named('section', 'axle counter on section', counted),
    detectionStuck: () => {
      named('points', 'points', points)();
      const position = f['position'];
      if (position !== 'normal' && position !== 'reverse') {
        throw new RangeError(
          `${where}'s position must be normal or reverse, got ${String(position)}`,
        );
      }
    },
    detectionBypassed: named('points', 'points', points),
    obstruction: () => {
      named('section', 'section', sections)();
      const length = track.sections.get(f['section'] as string)?.length ?? 0;
      const offset = f['offset'];
      if (!(
        typeof offset === 'number' &&
        Number.isFinite(offset) &&
        offset >= 0 &&
        offset <= length
      )) {
        throw new RangeError(
          `${where}'s offset must be from 0 to ${String(length)} m along ${String(f['section'])}, got ${String(offset)}`,
        );
      }
    },
  };
  const check = Object.hasOwn(checks, fault.kind) ? checks[fault.kind] : undefined;
  if (check === undefined) throw new RangeError(`${where} isn't one the plant carries out`);
  check();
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
  const emergency = spec.emergencyBraking ?? spec.braking;
  if (!Number.isFinite(emergency) || emergency < spec.braking) {
    throw new RangeError(
      `Train ${spec.id}'s emergencyBraking must be at least its braking, ${String(spec.braking)}, got ${String(emergency)}`,
    );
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
