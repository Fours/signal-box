// The on-board computer's arithmetic: how far its train may run, and how fast it may go and still
// stop in time if the computer dies (decision 0011). Every function here is pure.
import type { AuthorityEnd, CabAuthority, TrainHead } from '../field/index.js';
import {
  shortestOverlap,
  type AreaId,
  type JointId,
  type Layout,
  type Section,
  type SectionId,
  type Signal,
  type SignalId,
  type Step,
} from '../layout/index.js';

/** How far short of the end of authority the computer stops at a signal or buffers, in metres. */
export const STAND_OFF = 20;
/** Closer than this to where it means to stop, the computer stops rather than creeps, in metres. */
const CREEP = 0.5;

/** What the computer needs of the layout. */
export interface TrackModel {
  readonly lineSpeed: number;
  readonly sections: ReadonlyMap<SectionId, Section>;
  readonly signals: ReadonlyMap<SignalId, Signal>;
  /** The joints with buffer stops. */
  readonly buffers: ReadonlySet<JointId>;
  /** The layout's shortest overlap, in metres: the most a train braking late may overrun by. */
  readonly overlap: number;
  /** The area each signal belongs to: the one it faces into. */
  readonly signalAreas: Readonly<Record<SignalId, AreaId>>;
}

export function trackModel(layout: Layout): TrackModel {
  return {
    lineSpeed: layout.lineSpeed,
    sections: new Map(layout.sections.map((s) => [s.id, s])),
    signals: new Map(layout.signals.map((s) => [s.id, s])),
    buffers: new Set(layout.joints.filter((j) => j.buffers === true).map((j) => j.id)),
    overlap: shortestOverlap(layout),
    signalAreas: layout.signalAreas,
  };
}

/** The area a section is in, or undefined for one the layout doesn't have. */
export const areaOf = (track: TrackModel, section: SectionId): AreaId | undefined =>
  track.sections.get(section)?.area;

/**
 * The area of the signal whose berth the head is in, facing it, if any: a boundary signal's is
 * the next area, though the head is in this one's track.
 */
export function berthAreaOf(track: TrackModel, head: TrainHead): AreaId | undefined {
  for (const signal of track.signals.keys()) {
    const berth = berthStep(track, signal);
    if (berth?.section === head.section && berth.direction === head.direction) {
      return track.signalAreas[signal];
    }
  }
  return undefined;
}

/** A signal's berth: the section right behind it, facing it. Undefined for an unknown signal. */
export function berthStep(track: TrackModel, signal: SignalId): Step | undefined {
  const s = track.signals.get(signal);
  const section = s === undefined ? undefined : track.sections.get(s.section);
  if (s === undefined || section === undefined) return undefined;
  return { section: section.id, direction: section.ends[1] === s.end ? 'up' : 'down' };
}

/** The authority a train holds from one area, and when it runs out on the train's own clock. */
export interface Held {
  readonly area: AreaId;
  readonly version: number;
  /** The track it covers, from the train's head when the area answered, and where it ends. */
  readonly steps: readonly Step[];
  readonly end: AuthorityEnd;
  /** When the train must stand by, on its own clock, in ms. */
  readonly deadline: number;
  /** The report the area last answered with it. */
  readonly seq: number;
  /**
   * Whether the next area has accepted the train at the boundary this part ends at, so the train
   * reports to it too. False for a part that ends anywhere else.
   */
  readonly accepted: boolean;
  /**
   * Whether an overlap is held past the signal this part ends at. True for a part that ends at a
   * joint, where none is wanted: a train stops dead at buffers, and runs off at the edge.
   */
  readonly overlap: boolean;
}

/** The run of authority a train is on: its track from the head on, where it ends, and by when. */
export interface Run {
  readonly steps: readonly Step[];
  readonly end: AuthorityEnd;
  /** The earliest deadline of the parts it's made of. */
  readonly deadline: number;
  /** The areas whose authority it's made of, in order. */
  readonly areas: readonly AreaId[];
  /** Whether an overlap is held past where it ends, as the part it ends in says. */
  readonly overlap: boolean;
}

const sameStep = (a: Step | undefined, b: Step | undefined): boolean =>
  a !== undefined && b !== undefined && a.section === b.section && a.direction === b.direction;

/**
 * The run of authority from the train's head: the part whose track the head is on, from the head's
 * section, then on through the next area's part for as long as each part ends at a boundary signal
 * and the next area's starts there, at the berth behind it. Null if the head is on no part.
 */
export function runOf(parts: readonly Held[], head: TrainHead): Run | null {
  for (const first of parts) {
    const at = first.steps.findIndex((s) => sameStep(s, head));
    if (at === -1) continue;
    let steps = first.steps.slice(at);
    let { end, deadline, overlap } = first;
    const areas = [first.area];
    for (;;) {
      if (!('boundary' in end)) break;
      const { next } = end;
      const part = areas.includes(next) ? undefined : parts.find((p) => p.area === next);
      if (part === undefined || !sameStep(part.steps[0], steps.at(-1))) break;
      steps = [...steps, ...part.steps.slice(1)];
      // A part that ends at the boundary signal itself, as the next area's does once it has
      // accepted the train there, runs no further: what lies past it is this area's route's.
      const atBoundary = 'signal' in part.end && part.end.signal === end.boundary;
      end = part.end;
      overlap = part.overlap || (atBoundary && overlap);
      deadline = Math.min(deadline, part.deadline);
      areas.push(next);
    }
    return { steps, end, deadline, areas, overlap };
  }
  return null;
}

/**
 * How far the head may run on a run, in metres: to the end of its track, less `STAND_OFF` at a
 * signal or buffers. Infinite at the edge of the layout, where the train runs off.
 */
export function roomOf(track: TrackModel, run: Run, head: TrainHead): number {
  const length = (s: SectionId) => track.sections.get(s)?.length ?? 0;
  const ahead = run.steps.slice(1).reduce((sum, s) => sum + length(s.section), 0);
  const distance = length(head.section) - head.offset + ahead;
  if ('joint' in run.end && !track.buffers.has(run.end.joint)) return Infinity;
  return distance - STAND_OFF;
}

/** What the cab shows for an end of authority: a boundary is shown as its signal. */
export function displayOf(end: AuthorityEnd): CabAuthority {
  if ('signal' in end) return { end: { signal: end.signal } };
  if ('boundary' in end) return { end: { signal: end.boundary } };
  return { end: { joint: end.joint } };
}

/**
 * How far a train at `speed` runs if its computer dies now: on at that speed for `holdMs`, until
 * the cab falls to safe, then braking to a stand at `braking`. In metres.
 */
export function stoppingDistance(speed: number, braking: number, holdMs: number): number {
  return speed * (holdMs / 1000) + (speed * speed) / (2 * braking);
}

/**
 * The braking rate to plan at toward an end with no overlap held past it: that of a train braking
 * late by the layout's stated limit, needing `overlap` metres more to stop from line speed than at
 * `braking` (decision 0011). A train braking that late, or less, still stops short of the end,
 * which a train braking late runs past only where an overlap protects it (T8's hunt). At the rate
 * given if no route has an overlap, for want of a limit.
 */
export function unprotectedBraking(braking: number, lineSpeed: number, overlap: number): number {
  if (!Number.isFinite(overlap)) return braking;
  return 1 / (1 / braking + (2 * overlap) / (lineSpeed * lineSpeed));
}

/** The highest speed from which a train stops within `room` metres, by `stoppingDistance`. */
export function speedForRoom(room: number, braking: number, holdMs: number): number {
  if (room === Infinity) return Infinity;
  if (room < CREEP) return 0;
  const h = holdMs / 1000;
  return braking * (Math.sqrt(h * h + (2 * room) / braking) - h);
}

/** The highest speed from which a train is standing within `leftMs`, after `holdMs` at it. */
export function speedForTime(leftMs: number, braking: number, holdMs: number): number {
  return Math.max(0, braking * ((leftMs - holdMs) / 1000));
}

/** What the target speed is worked out from. */
export interface Curve {
  readonly lineSpeed: number;
  readonly maxSpeed: number;
  readonly braking: number;
  readonly holdMs: number;
  /** How far the head may run, in metres. */
  readonly room: number;
  /** How long until the deadline, in ms. */
  readonly leftMs: number;
}

/**
 * The speed to drive toward: the lowest of line speed, the train's maximum, and the speeds from
 * which it would stop short of the end of authority, and before its deadline, if this were the
 * last `drive` the cab heard.
 */
export function targetSpeed(curve: Curve): number {
  const { braking, holdMs } = curve;
  return Math.min(
    curve.lineSpeed,
    curve.maxSpeed,
    speedForRoom(curve.room, braking, holdMs),
    speedForTime(curve.leftMs, braking, holdMs),
  );
}
