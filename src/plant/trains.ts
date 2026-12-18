// Trains: how they move, where they are, what the lineside driver does, and what they run into.
// Every function here is pure, so a tick stays a pure function of what it's given (decision 0003).
import type { CabAuthority } from '../field/index.js';
import type { JointId, PointsId, SectionId, SignalId, Step } from '../layout/index.js';
import {
  aheadOf,
  beyond,
  lengthOf,
  reversed,
  signalKey,
  type Beyond,
  type Track,
} from './track.js';
import type {
  Driver,
  PlantRecord,
  PointsState,
  SignalState,
  TrainId,
  TrainSpec,
  TrainState,
} from './types.js';

/** How far ahead the lineside driver can read a signal, in metres. */
export const SIGHTING_DISTANCE = 400;
/** How far short of a signal at danger, or of buffers, the lineside driver stops, in metres. */
export const STAND_OFF = 20;
/** Closer than this to where it means to stop, the driver stops rather than creeps, in metres. */
const CREEP = 0.5;

/**
 * Moves a speed toward a target over `dt` seconds, accelerating or braking at the given rates,
 * and says how far it went. Exact: a train that reaches its target partway through the interval
 * runs on at it for the rest, so braking from v to a stand takes v²/2b.
 */
export function advance(
  speed: number,
  target: number,
  acceleration: number,
  braking: number,
  dt: number,
): { readonly speed: number; readonly distance: number } {
  if (target === speed) return { speed, distance: speed * dt };
  const rate = target > speed ? acceleration : braking;
  const reachIn = Math.abs(target - speed) / rate;
  if (reachIn >= dt) {
    const next = speed + Math.sign(target - speed) * rate * dt;
    return { speed: next, distance: ((speed + next) / 2) * dt };
  }
  return { speed: target, distance: ((speed + target) / 2) * reachIn + target * (dt - reachIn) };
}

/** What the plant knows when it moves trains: the track, and the points and lamps as they are. */
export interface Surroundings {
  readonly track: Track;
  readonly lineSpeed: number;
  readonly points: Readonly<Record<PointsId, PointsState>>;
  readonly signals: Readonly<Record<SignalId, SignalState>>;
}

/**
 * The speed a train is driven toward. A test's hand holds it to a fixed speed. The lineside
 * driver drives at the lower of line speed and the train's maximum, reads each signal from
 * `SIGHTING_DISTANCE`, and brakes at the train's braking rate to stop `STAND_OFF` short of one at
 * danger, or of buffers. When the signal clears, it no longer sees a reason to stop, and sets off.
 */
export function targetSpeed(around: Surroundings, train: TrainState, dt: number): number {
  const { driver } = train;
  if (driver.kind === 'cab') return driver.held ? 0 : Math.min(driver.targetSpeed, train.maxSpeed);
  if (driver.kind === 'byHand') return Math.min(driver.targetSpeed, train.maxSpeed);
  const cruise = Math.min(around.lineSpeed, train.maxSpeed);
  const stopIn = stoppingPoint(around, train);
  if (stopIn === null) return cruise;
  // Aim for the braking curve where the train will be at the end of this tick, not where it is,
  // so it doesn't lag behind the curve and stop short of where it means to.
  const room = stopIn - STAND_OFF - train.speed * dt;
  if (room < CREEP) return 0;
  return Math.min(cruise, Math.sqrt(2 * train.braking * room));
}

/**
 * How far ahead of the head the driver must stop at, in metres: the first signal within sight at
 * danger, or buffers. Null if there's nothing to stop for in sight. The driver looks along the
 * points as they lie, and can't see past facing points that are moving or trailing points set
 * against it, so it stops looking there.
 */
function stoppingPoint(around: Surroundings, train: TrainState): number | null {
  const { track } = around;
  let step = train.steps.at(-1) as Step;
  let distance = lengthOf(track, step.section) - train.offset;
  while (distance <= SIGHTING_DISTANCE) {
    const joint = aheadOf(track, step);
    const signal = track.signals.get(signalKey(step.section, joint));
    if (signal !== undefined && around.signals[signal]?.lamp === 'danger') return distance;
    const next = beyond(track, around.points, step.section, joint);
    if (next.kind === 'end') return next.buffers ? distance : null;
    if (next.kind !== 'step') return null;
    step = next.step;
    distance += lengthOf(track, step.section);
  }
  return null;
}

/**
 * Moves a train on by `dt` seconds, braking at `braking`: its own rate, unless a fault lowers it.
 * Its head crosses joints as the points lie, and its tail
 * follows the track the head ran over. A train driven by sight that passes a signal at danger
 * records a SPAD. A cab train doesn't read lamps: it records an overrun if its head passes the end
 * its cab shows, or it moves while its cab shows none (`checkCab`). Facing points
 * that are moving derail it, and trailing points set against it are run through: either stops it
 * for good with its head at the joint. Buffers stop it. At the edge of the layout it runs off, and
 * once its tail has gone it's gone, and this returns null.
 */
export function moveTrain(
  around: Surroundings,
  train: TrainState,
  dt: number,
  at: number,
  changes: PlantRecord[],
  braking: number,
): TrainState | null {
  if (train.stopped !== null) return train;
  const { track } = around;
  // The driver, or the computer, aims by the train's usual rate: only the brakes know otherwise.
  const moved = advance(
    train.speed,
    targetSpeed(around, train, dt),
    train.acceleration,
    braking,
    dt,
  );
  let speed = moved.speed;
  let offset = train.offset + moved.distance;
  let stopped: TrainState['stopped'] = null;
  const steps = [...train.steps];
  for (;;) {
    const head = steps.at(-1) as Step;
    const length = lengthOf(track, head.section);
    if (offset <= length) break;
    const joint = aheadOf(track, head);
    const signal = track.signals.get(signalKey(head.section, joint));
    const next = beyond(track, around.points, head.section, joint);
    if (train.driver.kind === 'cab') {
      if (passesEnd(train.driver.display, signal, joint, next)) {
        changes.push(overrun(at, train.id, train.driver.display));
      }
    } else if (signal !== undefined && around.signals[signal]?.lamp === 'danger') {
      changes.push({ at, type: 'incident', kind: 'spad', train: train.id, signal });
    }
    if (next.kind === 'end') {
      if (next.buffers) {
        offset = length;
        speed = 0;
      }
      break; // At the edge, the head runs on off the layout.
    }
    if (next.kind !== 'step') {
      stopped = next.kind === 'moving' ? 'derailment' : 'runThrough';
      changes.push({ at, type: 'incident', kind: stopped, train: train.id, points: next.points });
      offset = length;
      speed = 0;
      break;
    }
    offset -= length;
    steps.push(next.step);
    const { section, direction } = next.step;
    changes.push({ at, type: 'trainEntered', train: train.id, section, direction });
  }
  const trimmed = trimTail(track, steps, offset, train.length);
  for (const step of steps.slice(0, steps.length - trimmed.length)) {
    changes.push({ at, type: 'trainLeft', train: train.id, section: step.section });
  }
  const head = trimmed.at(-1) as Step;
  if (offset - lengthOf(track, head.section) >= train.length) {
    changes.push({ at, type: 'trainLeft', train: train.id, section: head.section });
    changes.push({ at, type: 'trainGone', train: train.id, joint: aheadOf(track, head) });
    return null;
  }
  const driver = checkCab(train, moved.distance > 0, speed, at, changes);
  return { ...train, steps: trimmed, offset, speed, stopped, driver };
}

/**
 * Whether a head crossing `joint` passes the end of authority a cab shows: the signal it ends at,
 * or the joint, unless that's the edge of the layout, where the authority runs off it, or buffers,
 * which the train can't pass.
 */
function passesEnd(
  display: CabAuthority,
  signal: SignalId | undefined,
  joint: JointId,
  next: Beyond,
): boolean {
  if (display === null) return false;
  const { end } = display;
  if ('signal' in end) return end.signal === signal;
  return end.joint === joint && next.kind !== 'end';
}

const overrun = (at: number, train: TrainId, display: CabAuthority): PlantRecord => ({
  at,
  type: 'incident',
  kind: 'authorityOverrun',
  train,
  display,
});

/**
 * A cab train's driver after it moved: one that moved with nothing on its display is recorded as
 * an overrun, once, until it stands or is given an authority.
 */
function checkCab(
  train: TrainState,
  moved: boolean,
  speed: number,
  at: number,
  changes: PlantRecord[],
): Driver {
  const { driver } = train;
  if (driver.kind !== 'cab') return driver;
  // A cab braking under an emergency stop shows nothing, as it should (decision 0025).
  if (driver.display !== null || driver.emergency || (!moved && speed === 0)) {
    return driver.movingWithNone ? { ...driver, movingWithNone: false } : driver;
  }
  if (!moved || driver.movingWithNone) return driver;
  changes.push(overrun(at, train.id, null));
  return { ...driver, movingWithNone: true };
}

/**
 * The train turned round: its head is where its tail was, and it faces the other way. Only for a
 * train standing still, all of it on the layout.
 */
export function changedEnds(track: Track, train: TrainState): TrainState {
  const [tail] = extentOf(track, train) as [Extent];
  const steps = train.steps.map(reversed).reverse();
  const head = steps.at(-1) as Step;
  const offset = head.direction === 'up' ? tail.to : lengthOf(track, head.section) - tail.from;
  return { ...train, steps, offset };
}

/** Drops the steps at the tail that the train has wholly left. */
function trimTail(
  track: Track,
  steps: readonly Step[],
  offset: number,
  length: number,
): readonly Step[] {
  // How far back from the head the far end of steps[from] is.
  let back = offset;
  let from = steps.length - 1;
  while (from > 0 && back < length) {
    from -= 1;
    back += lengthOf(track, (steps[from] as Step).section);
  }
  return steps.slice(from);
}

/**
 * Builds a train from its spec, with its tail laid back from its head along the track as the
 * points lie.
 * @throws RangeError if the tail would run off the track, or across points moving or set against
 * the way the train came.
 */
export function placed(
  track: Track,
  points: Readonly<Record<PointsId, PointsState>>,
  spec: TrainSpec,
): TrainState {
  const { head } = spec;
  const steps: Step[] = [{ section: head.section, direction: head.direction }];
  let back = head.offset;
  while (back < spec.length) {
    // Walking back is moving forward the other way, from the tail's section into the joint.
    const tail = reversed(steps[0] as Step);
    const next = beyond(track, points, tail.section, aheadOf(track, tail));
    if (next.kind === 'end') {
      throw new RangeError(`Train ${spec.id} would run back off the track at ${next.joint}`);
    }
    if (next.kind !== 'step') {
      const why = next.kind === 'moving' ? 'which are moving' : 'which are set against it';
      throw new RangeError(`Train ${spec.id} would lie across points ${next.points}, ${why}`);
    }
    steps.unshift(reversed(next.step));
    back += lengthOf(track, next.step.section);
  }
  return {
    id: spec.id,
    headcode: spec.headcode,
    length: spec.length,
    maxSpeed: spec.maxSpeed,
    acceleration: spec.acceleration,
    braking: spec.braking,
    emergencyBraking: spec.emergencyBraking ?? spec.braking,
    steps,
    offset: head.offset,
    speed: spec.speed ?? 0,
    driver:
      spec.driver === 'cab'
        ? {
            kind: 'cab',
            targetSpeed: 0,
            display: null,
            drivenAt: null,
            turnedAt: null,
            held: true,
            emergency: false,
            movingWithNone: false,
          }
        : { kind: 'lineside' },
    stopped: null,
  };
}

/** A stretch of a section a train lies on, measured in metres from the section's first end. */
export interface Extent {
  readonly section: SectionId;
  readonly from: number;
  readonly to: number;
}

/** The stretches of track a train lies on, from tail to head. */
export function extentOf(track: Track, train: TrainState): Extent[] {
  const extents: Extent[] = [];
  const last = train.steps.length - 1;
  // How far back from the head the end of the current step ahead of the train is.
  let behind = 0;
  for (let i = last; i >= 0; i--) {
    const step = train.steps[i] as Step;
    const length = lengthOf(track, step.section);
    // The ends of the train's stretch, measured along the step in the train's direction.
    let head: number;
    let tail: number;
    if (i === last) {
      head = Math.min(train.offset, length);
      tail = Math.max(0, train.offset - train.length);
      behind = train.offset;
    } else {
      head = length;
      tail = Math.max(0, length - (train.length - behind));
      behind += length;
    }
    extents.unshift(
      step.direction === 'up'
        ? { section: step.section, from: tail, to: head }
        : { section: step.section, from: length - head, to: length - tail },
    );
  }
  return extents;
}

/**
 * The pairs of trains in contact, in id order, with the sections where they met: two trains
 * whose extents overlap or touch on a section, or that are both on one crossing.
 */
export function contacts(
  track: Track,
  trains: readonly TrainState[],
): {
  readonly trains: readonly [TrainId, TrainId];
  readonly sections: readonly [SectionId, SectionId];
}[] {
  const extents = new Map(trains.map((t) => [t.id, extentOf(track, t)]));
  const ids = [...extents.keys()].sort();
  const found = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i] as TrainId;
      const b = ids[j] as TrainId;
      const met = meeting(track, extents.get(a) ?? [], extents.get(b) ?? []);
      if (met !== null) found.push({ trains: [a, b] as const, sections: met });
    }
  }
  return found;
}

function meeting(
  track: Track,
  a: readonly Extent[],
  b: readonly Extent[],
): readonly [SectionId, SectionId] | null {
  for (const x of a) {
    for (const y of b) {
      if (x.section === y.section && x.from <= y.to && y.from <= x.to) {
        return [x.section, y.section];
      }
      if (track.partner.get(x.section) === y.section) return [x.section, y.section];
    }
  }
  return null;
}
