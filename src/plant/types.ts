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
  /**
   * The emergency braking rate, which its cab brakes at when its computer asks (decision 0025).
   * At least the service rate. Default: the service rate.
   */
  readonly emergencyBraking?: number;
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
  /**
   * The `at` of the odometry reading the last `drive` the cab took was worked out from, in ms, or
   * null if it has taken none. The cab holds `cabHoldMs` after it.
   */
  readonly drivenAt: number | null;
  /** When the train last changed ends, in ms, or null if it never has. */
  readonly turnedAt: number | null;
  /** Whether the cab has fallen to safe, unheard for `cabHoldMs`, and brakes to a stand. */
  readonly held: boolean;
  /**
   * Whether the last `drive` asked for the emergency brake (decision 0025). A cab that has fallen
   * to safe brakes at the service rate, whatever this says.
   */
  readonly emergency: boolean;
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
export type StopCause = 'collision' | 'runThrough' | 'derailment' | 'obstruction';

/** A train on the railway, as of the plant's last tick. A plain value. */
export interface TrainState {
  readonly id: TrainId;
  readonly headcode: string;
  readonly length: number;
  readonly maxSpeed: number;
  readonly acceleration: number;
  readonly braking: number;
  readonly emergencyBraking: number;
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

/**
 * A section's axle counter (decision 0024). It counts trains, not axles: in as a head passes a
 * counting head into the section, out as a tail passes one out of it.
 */
export interface AxleCounterState {
  /** How many trains it has counted in and not yet out. Never below 0. */
  readonly count: number;
  /**
   * Whether it has lost its count, by counting out more than it counted in, as after a reset with
   * a train inside. It reads occupied until it's reset.
   */
  readonly disturbed: boolean;
}

/**
 * A fault of the railway's own, which the plant carries out while it lasts (milestone 4, T4). A
 * train is named by a number, since which trains are on the railway isn't known when a fault is
 * drawn: as the fault begins, the plant maps it to one of the trains on the railway, in id order,
 * the number modulo how many there are.
 */
export type RailwayFault =
  /** Drops everything on the train's radio, as `cutRadio` does. */
  | { readonly kind: 'radioCut'; readonly train: number }
  /** Drops each message on the train's radio with probability `loss`, in (0, 1]. */
  | { readonly kind: 'radioLoss'; readonly train: number; readonly loss: number }
  /** Adds a delay to each message on the train's radio, drawn from 0 to `maxMs`. */
  | { readonly kind: 'radioDelay'; readonly train: number; readonly maxMs: number }
  /** The points' motor doesn't move when thrown: they stay where they lie, detected there. */
  | { readonly kind: 'pointsStuck'; readonly points: PointsId }
  /** The field reports the points detected in neither position, wherever they lie. */
  | { readonly kind: 'pointsUndetected'; readonly points: PointsId }
  /** The section's track circuit fails to occupied, as `failTrackCircuit` does. */
  | { readonly kind: 'trackCircuitFailed'; readonly section: SectionId }
  /**
   * The train brakes at a lower rate: one that needs `extraM` metres more to stop from line speed,
   * or from its own top speed if that's lower. Its cab still reports its usual rate.
   */
  | { readonly kind: 'lateBraking'; readonly train: number; readonly extraM: number }
  /**
   * A lie (milestone 5, T2): the section's track circuit reads clear, whatever is on it. On a
   * crossing's section it's the track circuit both sections share, so both read clear.
   */
  | { readonly kind: 'trackCircuitClear'; readonly section: SectionId }
  /** A lie: the section's axle counter reads clear and undisturbed, whatever its count. */
  | { readonly kind: 'axleCounterClear'; readonly section: SectionId }
  /**
   * The section's axle counter loses its count: it reads occupied and disturbed, and a reset
   * doesn't take while the fault lasts. After it ends, it stays disturbed until it's reset.
   */
  | { readonly kind: 'axleCounterDisturbed'; readonly section: SectionId }
  /** A lie: the field reports the points detected in `position`, wherever they lie. */
  | {
      readonly kind: 'detectionStuck';
      readonly points: PointsId;
      readonly position: PointsPosition;
    }
  /**
   * A lie: the field reports the points as working points would be, thrown as these are thrown,
   * wherever they really lie. Harmless while the points work.
   */
  | { readonly kind: 'detectionBypassed'; readonly points: PointsId }
  /**
   * Something fouls the section at `offset` metres from its first end: really there, so its track
   * circuit sees it, but no axle counter counted it in. A train whose extent comes to cover it is
   * struck and stopped.
   */
  | { readonly kind: 'obstruction'; readonly section: SectionId; readonly offset: number };

export type RailwayFaultKind = RailwayFault['kind'];

/** The kinds of fault that lie: a sensor reporting what isn't so, on the wrong side. */
export type LieKind = Extract<
  RailwayFaultKind,
  'trackCircuitClear' | 'axleCounterClear' | 'detectionStuck' | 'detectionBypassed'
>;

/** A railway fault under way. */
export interface ActiveFault {
  /** The id `beginFault` gave it. */
  readonly id: number;
  readonly fault: RailwayFault;
  /** The train it landed on, for a kind on a train. */
  readonly train?: TrainId;
  /** For `lateBraking`, the rate the train brakes at while it lasts, in m/s². */
  readonly rate?: number;
  /** For `detectionBypassed`, the working points its detector reports, thrown as these are. */
  readonly bypass?: PointsState;
  /** For `obstruction`, the trains it has struck, in the order it struck them. */
  readonly struck?: readonly TrainId[];
  /** For a lie, whether it hides something now, as last recorded with `hiding`. */
  readonly hiding?: boolean;
}

/**
 * A train heading for an obstruction as it appeared, as the plant judged it on the truth: how far
 * its head was from the obstruction along the track ahead, as the points lay, how fast it was
 * going, and its braking rate. One already over it is 0 m from it.
 */
export type Approaching = {
  readonly train: TrainId;
  readonly metres: number;
  readonly speed: number;
  readonly braking: number;
  /**
   * The rate its emergency brake gives it, as late braking leaves it then (decision 0025). Absent
   * from a record made before milestone 5's T6, when no train had one.
   */
  readonly emergencyBraking?: number;
  /**
   * Whether its head was already in the obstruction's section, so the section read occupied by
   * the train itself as the obstruction appeared (decision 0025). Absent if not.
   */
  readonly headIn?: true;
};

/** Why a railway fault did nothing: no train on the railway to land on, or its train has gone. */
export type FaultIgnored = 'noTrain' | 'trainGone';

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
  /** The axle counter on each section that has one, by section. */
  readonly axleCounters: Readonly<Record<SectionId, AxleCounterState>>;
  /** The railway's faults under way, in the order they began. */
  readonly faults: readonly ActiveFault[];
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
      /** A train's extent came to cover an obstruction, which stopped it for good. */
      readonly kind: 'obstructionStruck';
      readonly train: TrainId;
      readonly section: SectionId;
      /** The id of the `obstruction` fault it struck. */
      readonly fault: number;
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
  /**
   * A `drive` asked for the emergency brake, or one after it no longer did (decision 0025). A cab
   * braking under an emergency stop shows nothing, and that's no overrun.
   */
  | { readonly type: 'cabEmergency'; readonly train: TrainId; readonly emergency: boolean }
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
  /**
   * A section's axle counter counted a train in or out, was reset, or was disturbed by an
   * `axleCounterDisturbed` beginning: its count and whether it's disturbed after. Every reset is
   * recorded, even one that changed nothing or didn't take.
   */
  | {
      readonly type: 'axleCount';
      readonly section: SectionId;
      readonly count: number;
      readonly disturbed: boolean;
      readonly cause: 'counted' | 'reset' | 'disturbed';
    }
  /**
   * A lie began or stopped hiding something: a track circuit reading clear with something on its
   * section, an axle counter reading clear with a train on its section, or points detected where
   * they don't lie. Judged on the truth each tick, for the lie whose reading the field reports.
   * A lie that ends while hiding records it stopped.
   */
  | { readonly type: 'hiding'; readonly fault: number; readonly hiding: boolean }
  /**
   * A railway fault began or ended, with the train it landed on and, for `lateBraking`, the rate
   * the train brakes at. `ignored` says why it did nothing. An `obstruction` begins with the
   * trains heading for it, in id order, for the limit `insideBraking` (milestone 5, T3).
   */
  | {
      readonly type: 'fault';
      readonly id: number;
      readonly phase: 'begin' | 'end';
      readonly fault: RailwayFault;
      readonly train?: TrainId;
      readonly rate?: number;
      readonly ignored?: FaultIgnored;
      readonly approaching?: readonly Approaching[];
    }
  | Incident
);

/** An input to the plant, held until its next tick, with the time it arrived. */
export type PlantInput = { readonly at: number } & (
  | FieldControl
  | CabControl
  | { readonly type: 'cutRadio'; readonly train: TrainId; readonly cut: boolean }
  | { readonly type: 'occupyByHand'; readonly section: SectionId; readonly occupied: boolean }
  | { readonly type: 'failTrackCircuit'; readonly section: SectionId; readonly failed: boolean }
  | { readonly type: 'beginFault'; readonly id: number; readonly fault: RailwayFault }
  | { readonly type: 'endFault'; readonly id: number; readonly fault: RailwayFault }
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
  /**
   * Begins one of the railway's own faults from the next tick, until `endFault`. A plant input,
   * recorded with its beginning and its end, like `failTrackCircuit`.
   * @returns The fault's id, for `endFault`.
   * @throws RangeError at once for a fault the plant can't carry out: an unknown kind, points or
   * section, or a train number, loss, delay or extra distance out of range.
   */
  beginFault(fault: RailwayFault): number;
  /**
   * Ends a fault `beginFault` began, from the next tick.
   * @throws RangeError at once for an id that hasn't begun, or has ended already.
   */
  endFault(id: number): void;
  /** The radio's view. The radio actor is its only user. */
  readonly radio: {
    /** Whether a train's radio link is cut, by hand or by a fault, as of the last tick. */
    isCut(train: TrainId): boolean;
    /**
     * What happens to a message put on a train's radio now: null if it's lost, cut off or dropped
     * by a `radioLoss`, else the delay a `radioDelay` adds, in whole ms, 0 with none. Draws from
     * the plant's fault stream, and only while a loss or delay is under way on the train.
     */
    carry(train: TrainId): number | null;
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
    /**
     * The area's indications as of the last tick: its sections' track circuits, then their axle
     * counters, then points, then signals.
     */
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
