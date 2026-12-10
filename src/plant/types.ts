// The plant's state and its record: what's really on the railway, and every change to it.
import type { Aspect, FieldControl, Indication } from '../field/index.js';
import type {
  AreaId,
  Layout,
  PointsId,
  PointsPosition,
  SectionId,
  SignalId,
} from '../layout/index.js';

/** A points motor partway through a run, from one position to the other. */
export interface PointsMotor {
  readonly from: PointsPosition;
  readonly to: PointsPosition;
  /** How long this run takes from end to end, in ms. */
  readonly totalMs: number;
  /** How far into the run the motor is, in ms. */
  readonly doneMs: number;
  /** Whether this run has already recorded `pointsMovedUnderTrain`, so it's recorded once. */
  readonly movedUnderTrain: boolean;
}

/** A set of points: lying in one position, or moving between them under its motor. */
export type PointsState =
  | { readonly lying: PointsPosition; readonly motor: null }
  | { readonly lying: 'moving'; readonly motor: PointsMotor };

export interface SignalState {
  readonly lamp: Aspect;
  /** When the signal was last commanded, in ms, or null if it never has been. */
  readonly commandedAt: number | null;
}

export interface SectionState {
  /** Whether anything is on the section, or on the other section of its crossing. */
  readonly occupied: boolean;
  /** Whether a test has occupied it by hand. */
  readonly byHand: boolean;
}

/** The truth about the railway, as of the plant's last tick. A plain value. */
export interface PlantState {
  /** The time of the last tick, in ms on the plant's scheduler. */
  readonly at: number;
  readonly sections: Readonly<Record<SectionId, SectionState>>;
  readonly points: Readonly<Record<PointsId, PointsState>>;
  readonly signals: Readonly<Record<SignalId, SignalState>>;
}

/** Why a lamp changed: it was commanded, or it went unrefreshed for `holdMs`. */
export type LampCause = 'commanded' | 'holdExpired';

/** Something that went wrong on the railway, judged on the truth, never on a sensor. */
export type Incident = {
  readonly type: 'incident';
  readonly kind: 'pointsMovedUnderTrain';
  readonly points: PointsId;
  readonly section: SectionId;
};

/** One change in the plant, with the time of the tick it happened on. */
export type PlantRecord = { readonly at: number } & (
  | { readonly type: 'occupancy'; readonly section: SectionId; readonly occupied: boolean }
  | {
      readonly type: 'pointsMoving';
      readonly points: PointsId;
      readonly to: PointsPosition;
      /** How long the motor will take to get there, in ms. */
      readonly throwMs: number;
    }
  | {
      readonly type: 'pointsDetected';
      readonly points: PointsId;
      readonly position: PointsPosition;
    }
  | {
      readonly type: 'lamp';
      readonly signal: SignalId;
      readonly lamp: Aspect;
      readonly cause: LampCause;
    }
  | Incident
);

/** An input to the plant, held until its next tick, with the time it arrived. */
export type PlantInput = { readonly at: number } & (
  | FieldControl
  | { readonly type: 'occupyByHand'; readonly section: SectionId; readonly occupied: boolean }
);

/** The railway itself, stepped on its scheduler (decision 0001). */
export interface Plant {
  readonly layout: Layout;
  /** The plant's own record: every change and every incident, in order. */
  readonly record: readonly PlantRecord[];
  /** The truth, for tests, the record's readers and the dev view. Never for the control system. */
  snapshot(): PlantState;
  /**
   * For tests only, as `snapshot` is: puts something on a section, or takes it off, from the
   * next tick. It sets the truth, not a sensor, so incidents are judged on it.
   */
  occupyByHand(section: SectionId, occupied: boolean): void;
  /** The field's view: sensors to read and controls to work. The field actor is its only user. */
  readonly field: {
    /** The area's indications as of the last tick: its sections, then points, then signals. */
    read(area: AreaId): Indication[];
    /** Works a control from the next tick. */
    command(control: FieldControl): void;
  };
  /** Stops the plant's tick. Nothing changes after it, whatever is commanded. */
  stop(): void;
}
