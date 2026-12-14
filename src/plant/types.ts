// The plant's state and its record: what's really on the railway, and every change to it.
import type {
  Aspect,
  CabAuthority,
  CabControl,
  CabReport,
  FieldControl,
  Indication,
  TrainHead,
  TrainId,
} from '../field/index.js';
import type {
  AreaId,
  Direction,
  JointId,
  Layout,
  PointsId,
  PointsPosition,
  SectionId,
  SignalId,
  Step,
} from '../layout/index.js';

// A train's id and where its head is are the cab's and the radio's business too, so they're the
// field's types.
export type { TrainHead, TrainId } from '../field/index.js';

/** A train to place on the railway. Lengths are in metres, speeds in m/s, rates in m/s². */
export interface TrainSpec {
  readonly id: TrainId;
  readonly headcode: string;
  readonly length: number;
  readonly maxSpeed: number;
  readonly acceleration: number;
  /** The service braking rate. */
  readonly braking: number;
  /** Its tail lies behind it along the track, following the points as they lie. */
  readonly head: TrainHead;
  /** Its speed as it's placed. Default 0. */
  readonly speed?: number;
  /**
   * Who drives it: the lineside driver, by sight, or its computer through its cab. A cab train
   * starts held, with nothing on its display, until its computer drives it. Default `lineside`.
   */
  readonly driver?: 'lineside' | 'cab';
}

/** A train's cab, which its computer drives, and which brakes when the computer goes quiet. */
export interface CabState {
  readonly kind: 'cab';
  /** The speed the computer last asked for, in m/s. */
  readonly targetSpeed: number;
  /** What the cab's display shows: the end of authority, or none. */
  readonly display: CabAuthority;
  /** When the computer last sent `drive`, in ms, or null if it never has. */
  readonly drivenAt: number | null;
  /** Whether the cab has fallen to safe, unheard for `cabHoldMs`, and brakes to a stand. */
  readonly held: boolean;
  /**
   * Whether the train is moving with nothing on its display, already recorded as an overrun, so
   * it's recorded once until it stands or is given an authority.
   */
  readonly movingWithNone: boolean;
}

/**
 * Who drives a train: the lineside driver, a test holding it to a target speed, or its computer
 * through its cab. The first two drive by sight.
 */
export type Driver =
  | { readonly kind: 'lineside' }
  | { readonly kind: 'byHand'; readonly targetSpeed: number }
  | CabState;

/** What stopped a train for good. */
export type StopCause = 'collision' | 'runThrough' | 'derailment';

/** A train on the railway, as of the plant's last tick. A plain value. */
export interface TrainState {
  readonly id: TrainId;
  readonly headcode: string;
  readonly length: number;
  readonly maxSpeed: number;
  readonly acceleration: number;
  readonly braking: number;
  /** The sections under the train, from tail to head, along the track it really ran over. */
  readonly steps: readonly Step[];
  /**
   * How far the head is along the last step, in metres. Past the end of that section only when
   * the train is running off the edge of the layout.
   */
  readonly offset: number;
  readonly speed: number;
  readonly driver: Driver;
  /** What stopped the train for good, or null if nothing has. */
  readonly stopped: StopCause | null;
}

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
  readonly trains: Readonly<Record<TrainId, TrainState>>;
  /** The pairs of trains in contact, each in id order, so a collision is recorded once. */
  readonly contacts: readonly (readonly [TrainId, TrainId])[];
  /** The trains whose radio link is cut, in id order. */
  readonly cutRadios: readonly TrainId[];
  /** The sections whose track circuit has failed, reporting occupied whatever is on them, in id order. */
  readonly failedTrackCircuits: readonly SectionId[];
}

/** Why a lamp changed: it was commanded, or it went unrefreshed for `holdMs`. */
export type LampCause = 'commanded' | 'holdExpired';

/** Something that went wrong on the railway, judged on the truth, never on a sensor. */
export type Incident = { readonly type: 'incident' } & (
  | {
      readonly kind: 'pointsMovedUnderTrain';
      readonly points: PointsId;
      readonly section: SectionId;
    }
  | {
      /** Two trains' extents overlap, or both are on one crossing. */
      readonly kind: 'collision';
      readonly trains: readonly [TrainId, TrainId];
      /** The section each was on where they met: the same one twice, or a crossing's two. */
      readonly sections: readonly [SectionId, SectionId];
    }
  | {
      /** A train passed trailing points set against it, or moving. */
      readonly kind: 'runThrough';
      readonly train: TrainId;
      readonly points: PointsId;
    }
  | {
      /** A train passed facing points that were moving. */
      readonly kind: 'derailment';
      readonly train: TrainId;
      readonly points: PointsId;
    }
  | {
      /** A train driven by sight passed a signal showing danger. */
      readonly kind: 'spad';
      readonly train: TrainId;
      readonly signal: SignalId;
    }
  | {
      /**
       * A cab train's head passed the end of authority its cab showed, or it moved while its cab
       * showed none.
       */
      readonly kind: 'authorityOverrun';
      readonly train: TrainId;
      readonly display: CabAuthority;
    }
);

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
  | {
      readonly type: 'trainPlaced';
      readonly train: TrainId;
      readonly headcode: string;
      /** The sections under it, from tail to head. */
      readonly sections: readonly SectionId[];
      /** Which way along its head's section it faces. */
      readonly direction: Direction;
    }
  /** The train's head entered a section, facing `direction` along it. */
  | {
      readonly type: 'trainEntered';
      readonly train: TrainId;
      readonly section: SectionId;
      readonly direction: Direction;
    }
  | { readonly type: 'trainLeft'; readonly train: TrainId; readonly section: SectionId }
  /** The train ran off the edge of the layout at a joint, and is no longer in the plant. */
  | { readonly type: 'trainGone'; readonly train: TrainId; readonly joint: JointId }
  /** What a cab's display shows changed. */
  | { readonly type: 'cabDisplay'; readonly train: TrainId; readonly display: CabAuthority }
  /** A cab fell to safe, unheard for `cabHoldMs`, or a `drive` released it. */
  | { readonly type: 'cabHeld'; readonly train: TrainId; readonly held: boolean }
  /** A standing train changed ends: its head is now where its tail was, facing `direction`. */
  | {
      readonly type: 'endsChanged';
      readonly train: TrainId;
      readonly head: SectionId;
      readonly direction: Direction;
    }
  /** A warning: `changeEnds` came for a moving train, and was ignored. */
  | { readonly type: 'changeEndsIgnored'; readonly train: TrainId; readonly speed: number }
  /** A train's radio link was cut, or restored. */
  | { readonly type: 'radioCut'; readonly train: TrainId; readonly cut: boolean }
  /** A section's track circuit failed, so the field reports it occupied, or it was repaired. */
  | { readonly type: 'trackCircuit'; readonly section: SectionId; readonly failed: boolean }
  | Incident
);

/** An input to the plant, held until its next tick, with the time it arrived. */
export type PlantInput = { readonly at: number } & (
  | FieldControl
  | CabControl
  | { readonly type: 'cutRadio'; readonly train: TrainId; readonly cut: boolean }
  | { readonly type: 'occupyByHand'; readonly section: SectionId; readonly occupied: boolean }
  | { readonly type: 'failTrackCircuit'; readonly section: SectionId; readonly failed: boolean }
  | { readonly type: 'placeTrain'; readonly train: TrainState }
  | {
      readonly type: 'driveByHand';
      readonly train: TrainId;
      /** The speed to hold it to, or null to hand it back to the lineside driver. */
      readonly targetSpeed: number | null;
    }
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
  /**
   * Puts a train on the railway from the next tick, driven as its spec says. Its tail lies
   * behind its head along the track, following the points as they lie now.
   * @throws RangeError at once if the spec is invalid, its id is taken, or its tail would run off
   * the track or across points that are moving or set against it.
   */
  placeTrain(train: TrainSpec): void;
  /**
   * For tests only: holds a train to a fixed target speed with no driver, from the next tick, so
   * a test can drive it into trouble. Null hands it back to the lineside driver.
   * @throws RangeError at once for an unknown train, a cab train, or a negative speed.
   */
  driveByHand(train: TrainId, targetSpeed: number | null): void;
  /**
   * For tests only, until milestone 4's faults: cuts a train's radio link from the next tick, or
   * restores it. The radio drops everything while it's cut.
   * @throws RangeError at once for an unknown train.
   */
  cutRadio(train: TrainId, cut: boolean): void;
  /**
   * Fails a section's track circuit to occupied from the next tick, or repairs it: while it's
   * failed, the field reports the section occupied, whatever is on it. The truth isn't touched,
   * so incidents are judged as before. A plant input, recorded, like `cutRadio`.
   * @throws RangeError at once for an unknown section.
   */
  failTrackCircuit(section: SectionId, failed: boolean): void;
  /** The radio's view. The radio actor is its only user. */
  readonly radio: {
    /** Whether a train's radio link is cut, as of the last tick. */
    isCut(train: TrainId): boolean;
  };
  /** The cab's view: odometry to read and controls to work. The cab actor is its only user. */
  readonly cab: {
    /** Where a train is as of the last tick, as its odometry reads it, or that it's gone. */
    read(train: TrainId): CabReport;
    /**
     * Works a cab's control from the next tick.
     * @throws RangeError at once for a train that isn't a cab train in the plant, a target speed
     * that's negative, or an authority ending at a signal or joint the layout doesn't have.
     */
    command(control: CabControl): void;
  };
  /** The field's view: sensors to read and controls to work. The field actor is its only user. */
  readonly field: {
    /** The area's indications as of the last tick: its sections, then points, then signals. */
    read(area: AreaId): Indication[];
    /** Works a control from the next tick. */
    command(control: FieldControl): void;
    /**
     * Calls `listener` after every tick, once its changes are in the record and `read` gives them,
     * with the tick's time. The field actor's only way to know when to report, and the sim's to
     * place trains as they enter.
     * @returns A function that stops the calls.
     */
    onTick(listener: (at: number) => void): () => void;
  };
  /** Stops the plant's tick. Nothing changes after it, whatever is commanded. */
  stop(): void;
}
