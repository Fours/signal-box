// The timetable format: what a file in timetables/ holds (decision 0005). The Zod schema in
// schema.ts checks a file's shape against these types, and checks.ts checks it against its layout.
//
// Times are in seconds from the start of the run, lengths in metres, speeds in m/s and rates in
// m/s², as in layouts.
import type { JointId, LayoutId, RouteId, SignalId } from '../layout/index.js';

export type TimetableId = string;
/** A working's headcode, such as `1T01`: unique in the timetable. */
export type Headcode = string;
/** A train's id, as the plant and the control system know it. */
export type TimetableTrainId = string;

/** A train the timetable runs: its id, and what it is. */
export interface TimetableTrain {
  readonly id: TimetableTrainId;
  readonly length: number;
  readonly maxSpeed: number;
  readonly acceleration: number;
  /** The service braking rate. */
  readonly braking: number;
  /** The emergency braking rate, at least the service rate (decision 0025). */
  readonly emergencyBraking: number;
}

/**
 * How a working starts: its train entering at an edge of the layout, which the sim places on the
 * edge section, or standing at a signal. Either way, its first route is asked for no sooner than
 * `at`.
 */
export type WorkingStart =
  | { readonly enters: JointId; readonly at: number }
  | { readonly standsAt: SignalId; readonly at: number };

/** A stop at a signal, for at least `dwell` seconds, and not before `notBefore` if it's given. */
export interface Call {
  readonly signal: SignalId;
  readonly dwell: number;
  readonly notBefore?: number;
}

/**
 * One train's journey through the layout: the routes it runs over, in order, and where it stops.
 * It ends by leaving at an edge, its last route running to it, or by forming another working once
 * it has changed ends at a buffer stop. One that laps never ends.
 */
export interface Working {
  readonly headcode: Headcode;
  readonly train: TimetableTrainId;
  readonly starts: WorkingStart;
  readonly routes: readonly RouteId[];
  /**
   * Its stops: at a signal its routes run through, or, for a working that forms another, at the
   * signal that one starts at, where the train changes ends once the dwell is over.
   */
  readonly calls: readonly Call[];
  /** The working this one forms, which must start standing where this one ends, facing back. */
  readonly forms?: Headcode;
  /**
   * Runs its routes round and round, for ever, with every call made on every lap. Its last route
   * ends at the signal its first starts at.
   */
  readonly laps?: true;
}

/** A timetable file, as written. */
export interface Timetable {
  /** Where editors find the JSON Schema, usually `./timetable.schema.json`. */
  readonly $schema?: string;
  readonly id: TimetableId;
  /** The layout it runs on, by id. */
  readonly layout: LayoutId;
  readonly description?: string;
  /**
   * How often the timetable runs again, in seconds: each cycle starts this long after the one
   * before, for ever. Cycle 1 runs the trains and workings as written; cycle `k` from 2 on runs
   * each train as `<id>_<k>` and keys each working `<headcode>@<k>`, with every time in it
   * `(k − 1) × repeatsEvery` later. Absent, the timetable runs once.
   */
  readonly repeatsEvery?: number;
  readonly trains: readonly TimetableTrain[];
  readonly workings: readonly Working[];
}
