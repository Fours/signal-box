// The interlocking's protocol, its journal's events and its state (decisions 0002 and 0009).
// Every message is a JSON value plus refs, and every event and state a JSON value, so milestone 2
// can shard areas across nodes unchanged.
import type { ActorRef } from '@kylewillett/troupe';
import type {
  Aspect,
  AuthorityEnd,
  Detection,
  FieldReport,
  Indication,
  RadioUplink,
  TrainHead,
  TrainId,
} from '../field/index.js';
import type {
  AreaId,
  PointsId,
  PointsPosition,
  RouteId,
  SectionId,
  SignalId,
  Step,
} from '../layout/index.js';

/** Why a route wasn't set or cancelled. A command refused persists nothing. */
export type Refusal =
  | { readonly reason: 'unknownRoute' }
  | { readonly reason: 'alreadySet' }
  | { readonly reason: 'notSet' }
  | { readonly reason: 'conflict'; readonly with: RouteId }
  | { readonly reason: 'pointsLocked'; readonly points: PointsId; readonly by: RouteId }
  | { readonly reason: 'pointsOccupied'; readonly points: PointsId }
  | { readonly reason: 'pointsUnknown'; readonly points: PointsId }
  /**
   * The route runs over a section the area has locked for a train it registered on a signal's
   * approach, until the train has passed the signal (decision 0011).
   */
  | { readonly reason: 'heldByTrain'; readonly train: TrainId; readonly section: SectionId }
  /** The area has restarted and hasn't had a full report from the field yet. */
  | { readonly reason: 'recovering' }
  /**
   * The neighbour refused to lock a boundary route's overlap, since it conflicts with a route
   * there or a lock it holds for another area. The route has been released.
   */
  | { readonly reason: 'fringeConflict'; readonly with: RouteId }
  /**
   * The neighbour didn't answer within `fringeTimeoutMs`. The route stays set, with its signal at
   * danger, until the neighbour locks its overlap or the caller cancels it.
   */
  | { readonly reason: 'neighbourUnavailable' };

/** A setting of a route: which route, and which time it was set. */
export interface RouteSetting {
  readonly route: RouteId;
  readonly setting: number;
}

export type RouteReply = { readonly ok: true } | { readonly ok: false; readonly refusal: Refusal };

/** What an area takes. */
export type InterlockingMsg =
  | { readonly type: 'setRoute'; readonly route: RouteId; readonly replyTo?: ActorRef<RouteReply> }
  | {
      readonly type: 'cancelRoute';
      readonly route: RouteId;
      readonly replyTo?: ActorRef<RouteReply>;
    }
  | { readonly type: 'status'; readonly replyTo: ActorRef<AreaStatus> }
  /**
   * From a neighbour, every cycle: the overlaps of its boundary routes it wants locked here. A lock
   * held for it that it no longer lists is released (decision 0013).
   */
  | {
      readonly type: 'fringeWanted';
      readonly from: AreaId;
      readonly routes: readonly RouteSetting[];
    }
  /**
   * From a neighbour, in answer to `fringeWanted`: every lock it holds for this area, and each it
   * refused, with the route it conflicts with.
   */
  | {
      readonly type: 'fringeAnswer';
      readonly from: AreaId;
      readonly locked: readonly RouteSetting[];
      readonly refused: readonly (RouteSetting & { readonly with: RouteId })[];
    }
  /**
   * From a neighbour, every cycle until answered: a train it has given authority to a boundary
   * signal of this area's, which this area should accept there (the spec's "Handoff between
   * areas").
   */
  | {
      readonly type: 'expectTrain';
      readonly train: TrainId;
      readonly at: SignalId;
      readonly from: AreaId;
    }
  /** From a neighbour, in answer to `expectTrain`: it has accepted the train at that signal. */
  | {
      readonly type: 'trainExpected';
      readonly train: TrainId;
      readonly at: SignalId;
      readonly from: AreaId;
    }
  /**
   * From a train, over the radio: where it is, and which authority it holds. Every report is a
   * registration, a renewal and an acknowledgement at once (decision 0011), answered over the
   * radio to its `replyTo`.
   */
  | RadioUplink
  // Internal: from the field, from the area's own timer, and from the area itself. Exported so
  // the type is complete.
  | FieldReport
  /** Told to itself on every start: persist `started`, and forget what it knew. */
  | { readonly type: 'start' }
  | { readonly type: 'cycle' }
  | { readonly type: 'clearSignal'; readonly route: RouteId; readonly setting: number }
  /** A cancelled route's approach locking has run its time. */
  | { readonly type: 'approachTimedOut'; readonly route: RouteId; readonly setting: number }
  /** A route's overlap has waited its time since the train occupied the route's last section. */
  | { readonly type: 'overlapTimedOut'; readonly route: RouteId; readonly setting: number }
  /** A boundary route's neighbour hasn't answered for `fringeTimeoutMs` since it was set. */
  | { readonly type: 'fringeTimedOut'; readonly route: RouteId; readonly setting: number }
  /** A train's authority may have run past its deadline on the area's clock, unrenewed. */
  | { readonly type: 'deadlinePassed'; readonly train: TrainId };

/** What the journal holds: what the area learned, and what it decided. */
export type InterlockingEvent =
  /**
   * The area started, after replaying its journal. Every section and set of points becomes
   * unknown, so nothing it knew before counts until the field reports it again. Routes are kept.
   * `correspondence` says the area checks its points' detection against its throws, as every
   * start since milestone 5's T5 does. A journal from before has none, and is folded as the area
   * then believed its points: wherever they were detected.
   */
  | { readonly type: 'started'; readonly correspondence?: true }
  /** The indications that differ from what the area believed. */
  | { readonly type: 'indicated'; readonly values: readonly Indication[] }
  /** Objects the area hasn't heard about for `staleAfterMs`, which become unknown. */
  | { readonly type: 'indicationsLost'; readonly ids: readonly ObjectId[] }
  | { readonly type: 'routeSet'; readonly route: RouteId; readonly setting: number }
  /** Persisted before the field is told `proceed`, so the journal never lags the lamp. */
  | { readonly type: 'signalCleared'; readonly route: RouteId; readonly setting: number }
  /**
   * A route was cancelled. Approach locked if a train may have seen its signal clear and may not
   * have stopped, in which case it's released later, by its timer or behind the train.
   */
  | {
      readonly type: 'routeCancelled';
      readonly route: RouteId;
      readonly setting: number;
      readonly approachLocked: boolean;
    }
  /** The front section a route still locks was released behind the train. */
  | {
      readonly type: 'sectionReleased';
      readonly route: RouteId;
      readonly setting: number;
      readonly section: SectionId;
    }
  | { readonly type: 'overlapReleased'; readonly route: RouteId; readonly setting: number }
  /** The route holds nothing more, and is no longer set. */
  | { readonly type: 'routeReleased'; readonly route: RouteId; readonly setting: number }
  /**
   * This area locked a neighbour's boundary route's overlap for it, by its consent (decision
   * 0013). It refuses any route that conflicts with it until it's released.
   */
  | {
      readonly type: 'fringeLocked';
      readonly route: RouteId;
      readonly setting: number;
      readonly by: AreaId;
    }
  /** The neighbour no longer wants the lock, so this area let it go. */
  | {
      readonly type: 'fringeReleased';
      readonly route: RouteId;
      readonly setting: number;
      readonly by: AreaId;
    }
  /**
   * What this area learned from a neighbour's answer: which of its boundary routes' overlaps the
   * neighbour holds locked. Knowledge, like an indication: journaled only when it changes what the
   * area believes, and forgotten by `started`.
   */
  | { readonly type: 'fringeHeld'; readonly by: AreaId; readonly routes: readonly RouteSetting[] }
  /**
   * The neighbour refused to lock a boundary route's overlap. A route whose signal never cleared
   * has its `routeReleased` next, in the same append.
   */
  | {
      readonly type: 'fringeRefused';
      readonly route: RouteId;
      readonly setting: number;
      readonly with: RouteId;
    }
  /**
   * The area no longer believes a section clear on its readings alone (decision 0023): it went
   * clear with no explanation, a train could have run on to it from one that did, a train reports
   * itself over it, or its two detectors disagree. A suspect section counts as occupied.
   */
  | {
      readonly type: 'sectionSuspect';
      readonly section: SectionId;
      readonly why: SuspectWhy;
      readonly train?: TrainId;
    }
  /** What the area doubted is explained: the section is believed on its readings again. */
  | { readonly type: 'suspicionCleared'; readonly section: SectionId; readonly why: ClearedWhy }
  /**
   * A train the area knows reported its head in a section the area had taken for one nothing came
   * into, as past the end of its authority: something did, this train. So the section going clear
   * no longer explains itself, even once the area has forgotten the train (milestone 7, T1).
   */
  | { readonly type: 'trainSeenIn'; readonly train: TrainId; readonly section: SectionId }
  | TrainEvent;

/**
 * Why a section is suspect (decision 0023):
 * - `vanished`: it went clear while a train was in it, and nothing explained the clearing;
 * - `reachable`: a train that vanished could have run on to it;
 * - `report`: a train the area knows reports itself over it, while it reads clear;
 * - `detectors`: its track circuit and axle counter have disagreed for longer than a train takes
 *   to pass a joint.
 */
export type SuspectWhy = 'vanished' | 'reachable' | 'report' | 'detectors';

/**
 * What explained a suspect section: a train seen to leave it into the next, a train's report
 * putting it elsewhere, or both detectors reading clear.
 */
export type ClearedWhy = 'sequence' | 'report' | 'detectors';

/** Why a section is suspect, and the train it's about, if the area knows one. */
export interface Suspicion {
  readonly why: SuspectWhy;
  readonly train?: TrainId;
}

/**
 * What an area saw come into a section it now believes occupied, kept until it reads clear, and
 * across a restart (decision 0023). Folded from the indications, as a route's move to `releasing`
 * is.
 */
export interface Entry {
  /** The train the area knew to hold authority over the section as it went occupied, or null. */
  readonly train: TrainId | null;
  /** The neighbouring sections already occupied as it went occupied: where a train came from. */
  readonly from: readonly SectionId[];
  /**
   * Nothing came in: it went occupied from known clear, with no train able to come in from a
   * neighbour and no train holding authority over it, as a failed track circuit or an obstruction
   * does. Going clear again explains itself, if no train the area knows holds authority over it by
   * then. A train taken up in it since, registered, accepted or resumed there, came in, and so did
   * one that reports its head there: then it's false (T8's hunt, and milestone 7's T1).
   */
  readonly nothing: boolean;
  /**
   * The train in it was seen to move on: a neighbour went occupied from it, by the same train. Its
   * going clear later is explained, even once that neighbour is clear again, as it is when a
   * failed track circuit held it occupied after the train had gone.
   */
  readonly movedOn?: true;
}

/**
 * What an area decided about trains and their authority (decision 0011). Only decisions: renewals
 * and positions aren't journaled.
 */
export type TrainEvent =
  /**
   * A train reported from a berth, the section right behind one of the area's signals, facing it,
   * and the area registered it there, with authority to that signal. A train registered further
   * back on the signal's approach has `sections`: those from its head's to the berth, which the
   * area locks for it until it has passed them (decision 0011).
   */
  | {
      readonly type: 'trainRegistered';
      readonly train: TrainId;
      readonly berth: SignalId;
      readonly sections?: readonly SectionId[];
    }
  /**
   * A train the area didn't know reported standing inside a route it had entered, its head in a
   * section the route still holds, facing the way the route runs, with the route's sections ahead
   * of it known clear: its authority had lapsed as it ran, and stopped it there. The area gave it
   * the rest of the route again, from `section` to the route's end (T8's hunt).
   */
  | {
      readonly type: 'trainResumed';
      readonly train: TrainId;
      readonly route: RouteId;
      readonly setting: number;
      readonly section: SectionId;
      readonly end: AuthorityEnd;
    }
  /** A section locked for a train registered on an approach was released behind it. */
  | { readonly type: 'trainLockReleased'; readonly train: TrainId; readonly section: SectionId }
  /**
   * A neighbour gave the train authority to one of this area's boundary signals, and this area
   * accepted it there: authority to that signal, over its berth, as a registration gives, before
   * the train arrives. So a route that clears from the signal extends it, and the train runs on.
   */
  | {
      readonly type: 'trainAccepted';
      readonly train: TrainId;
      readonly at: SignalId;
      readonly from: AreaId;
    }
  /**
   * The train's authority was extended over routes that have cleared their signals, in order, to a
   * new end. Persisted before the train is told, so the journal never lags the authority.
   */
  | {
      readonly type: 'authorityGranted';
      readonly train: TrainId;
      readonly version: number;
      readonly routes: readonly RouteSetting[];
      readonly end: AuthorityEnd;
    }
  /** A route the authority ran through was cancelled, so it now ends at that route's entrance. */
  | {
      readonly type: 'authorityShortened';
      readonly train: TrainId;
      readonly version: number;
      readonly end: AuthorityEnd;
    }
  /**
   * The train couldn't stop short of a shortened authority, so the area takes back the shortening:
   * the authority it replaced is current again, under a new version.
   */
  | { readonly type: 'shorteningRefused'; readonly train: TrainId; readonly version: number }
  /** The train holds the shortened authority, so the one it replaced no longer reaches anywhere. */
  | { readonly type: 'authorityAcknowledged'; readonly train: TrainId; readonly version: number }
  /**
   * Something the area didn't expect lies inside the train's authority ahead of it (decision
   * 0025), so it's sent an emergency stop, under a new version: it may run no further than `at`,
   * where the area last knew its head. It can't be refused, so the authority it had is kept, and
   * its routes stay locked, until the train stands and the stop is lifted.
   */
  | {
      readonly type: 'emergencyStopped';
      readonly train: TrainId;
      readonly version: number;
      readonly at: Step;
      readonly cause: EmergencyCause;
    }
  /**
   * The train stands under its emergency stop, and nothing ahead of it on its authority would stop
   * it again: the authority it had is current again, under a new version.
   */
  | { readonly type: 'emergencyLifted'; readonly train: TrainId; readonly version: number }
  /**
   * The train reported standing still where a route's overlap, or an approach-locked route, needn't
   * wait for its timer. The releases follow in the same append.
   */
  | {
      readonly type: 'trainStopped';
      readonly train: TrainId;
      readonly route: RouteId;
      readonly setting: number;
    }
  /**
   * The train has left the area: every section of every route of its authority released, and its
   * track clear. A boundary route's overlap, in the neighbour, may still wait on its timer.
   */
  | { readonly type: 'trainLeft'; readonly train: TrainId }
  /**
   * The train's authority passed its deadline on the area's clock unrenewed, so the area forgets
   * it. A train that reports again registers again, from a berth.
   */
  | { readonly type: 'authorityLapsed'; readonly train: TrainId; readonly version: number };

/**
 * What made the area stop a train (decision 0025): a section of its authority ahead of it that
 * reads occupied or unknown, or that the area suspects of something other than this train; or a
 * set of points on its way there that isn't detected where its route needs it, or is out of
 * correspondence.
 */
export type EmergencyCause =
  | { readonly section: SectionId; readonly why: 'occupied' | 'unknown' | 'suspect' }
  | { readonly points: PointsId; readonly why: 'undetected' | 'outOfCorrespondence' };

/** An emergency stop a train is under: where it may run no further than, and why. */
export interface EmergencyStop {
  readonly at: Step;
  readonly cause: EmergencyCause;
}

/** How far a train may go: the track it covers, the routes it runs through, and where it ends. */
export interface Authority {
  /** A number the area gives each authority it grants or shortens, rising across all its trains. */
  readonly version: number;
  /** The routes it runs through, in order, each for the setting it was granted over. */
  readonly routes: readonly RouteSetting[];
  /**
   * The track it covers, from the berth the train registered at. Trimmed from the front as
   * sectional release proves the train has passed.
   */
  readonly steps: readonly Step[];
  readonly end: AuthorityEnd;
}

/** A train the area knows, and its authority. */
export interface TrainAuthority extends Authority {
  /**
   * While a shortening waits for the train's answer, the authority it replaced, which the train
   * may still be running on. Null otherwise.
   */
  readonly replaced: Authority | null;
  /**
   * The emergency stop the train is under, if it is (decision 0025): the area tells it to stand,
   * whatever the rest says, which is kept for when the stop is lifted.
   */
  readonly emergency?: EmergencyStop;
  /**
   * The routes it has run through and left wholly behind, each once, so a train that laps has no
   * more than its area's. It uses none of them, but a report from one is an old one: the train has
   * moved on into its steps.
   */
  readonly behind?: readonly RouteId[];
}

/**
 * The id of a section or a set of points: an object whose indication the area keeps in its state.
 * Ids are unique across a layout, whatever they name, so a bare id is enough.
 */
export type ObjectId = string;

/** Whether something is on a section, as far as the area knows. */
export type Occupancy = boolean | 'unknown';

/**
 * What a section's two detectors last read, on a section with an axle counter (decision 0024).
 * Unknown until an indication says, as `occupied` is.
 */
export interface DetectorReadings {
  readonly trackCircuit: Occupancy;
  readonly axleCounter: Occupancy;
  /** Whether the axle counter says it has lost its count. False while it's unknown. */
  readonly disturbed: boolean;
}

/** What an area believes about one section. */
export interface SectionBelief {
  /**
   * Whether something is on it. On a section with an axle counter, occupied if either detector
   * reads occupied, else unknown if either is unknown, and clear only if both read clear.
   */
  readonly occupied: Occupancy;
  /** On a section with an axle counter only, what each of its detectors last read. */
  readonly readings?: DetectorReadings;
}

/**
 * Whether a set of points' detection has followed the area's last throw of them (milestone 5, T5,
 * and decision 0010):
 * - `thrown`: thrown, and not yet seen to drop out of detection;
 * - `away`: thrown while the area was away, or before it heard of them, so it may have missed the
 *   drop-out, and trusts them detected where they were thrown;
 * - `droppedOut`: seen undetected since the throw, so seen to move;
 * - `corresponds`: detected where they were thrown, once seen to move;
 * - `lost`: detected where they weren't thrown, or in the new position without being seen to move.
 *   Out of correspondence, and counted as undetected, until they're thrown again.
 */
export type Correspondence = 'thrown' | 'away' | 'droppedOut' | 'corresponds' | 'lost';

/** What an area believes about one set of points. */
export interface PointsBelief {
  /** Where the field last said they're detected, whatever the area makes of it. */
  readonly detected: Detection | 'unknown';
  /**
   * Where the area last threw them, folded from what its routes called for, and kept across a
   * restart (decision 0009). Normal before its first throw, as the plant starts them.
   */
  readonly thrown: PointsPosition;
  readonly correspondence: Correspondence;
}

/** A route that's set, and how far through its life it is. */
export interface RouteLock {
  /** Which setting of the route this is: 1 the first time it's set, 2 the next, and so on. */
  readonly setting: number;
  /**
   * `set` until its signal clears, then `cleared` while it shows proceed. As soon as anything the
   * signal relies on stops being true, such as the train occupying the route, it's `releasing`,
   * and its signal never clears again for this setting. A route cancelled after its signal
   * cleared, while a train may be approaching it or in it, is `approachLocked` until its timer
   * runs out.
   */
  readonly phase: 'set' | 'cleared' | 'approachLocked' | 'releasing';
  /** Sections still locked by this route, in order. Sectional release removes from the front. */
  readonly locked: readonly SectionId[];
  /** Whether the route's overlap is still locked. */
  readonly overlapLocked: boolean;
}

/** An area's state: the fold of its journal. A JSON value. */
export interface AreaState {
  /** What the area believes about each of its sections. Unknown until an indication says. */
  readonly sections: Readonly<Record<SectionId, SectionBelief>>;
  /**
   * What the area believes about each of its points: where they're detected, unknown until an
   * indication says, and whether that follows where it last threw them (milestone 5, T5).
   */
  readonly points: Readonly<Record<PointsId, PointsBelief>>;
  /**
   * Whether the area checks its points' detection against its throws: since its last `started`
   * said so. False before any `started`, and on a journal from before milestone 5's T5.
   */
  readonly pointsChecked: boolean;
  /** Every route that's set. */
  readonly routes: Readonly<Record<RouteId, RouteLock>>;
  /** How many times each route has been set. */
  readonly settings: Readonly<Record<RouteId, number>>;
  /** The locks this area holds on neighbours' boundary routes' overlaps, by route. */
  readonly fringeLocks: Readonly<Record<RouteId, FringeLock>>;
  /**
   * This area's boundary routes whose overlap the neighbour is known to hold locked, and for which
   * setting. Forgotten by `started`, until the neighbour says again.
   */
  readonly fringeHeld: Readonly<Record<RouteId, number>>;
  /** The trains the area knows, each with its authority (decision 0011). */
  readonly trains: Readonly<Record<TrainId, TrainAuthority>>;
  /** The last authority version the area gave. */
  readonly authorityVersion: number;
  /**
   * The sections locked for each train registered on a signal's approach, from its tail end to the
   * berth. Released from the front, as a route's are, and dropped when the area forgets the train.
   */
  readonly trainLocks: Readonly<Record<TrainId, readonly SectionId[]>>;
  /**
   * The emergency stop each train was under for a section that went occupied, when its authority
   * lapsed, until that section reads clear (decision 0025; milestone 7, T1). The train, taken up
   * again, is under it still.
   */
  readonly lapsedStops: Readonly<Record<TrainId, EmergencyStop>>;
  /** The area's own sections it doesn't believe on their readings, each with why (decision 0023). */
  readonly suspect: Readonly<Record<SectionId, Suspicion>>;
  /**
   * What came into each section the area believes occupied, or did when it last knew. Kept across
   * a restart, so a section a train was in when the area went down isn't trusted clear unexplained.
   */
  readonly entered: Readonly<Record<SectionId, Entry>>;
}

/** A lock an area holds in its own track on a neighbour's boundary route's overlap. */
export interface FringeLock {
  readonly setting: number;
  /** The neighbour whose route it is. */
  readonly by: AreaId;
}

/** An area as `status` reports it, for the dev view and milestone 3's panel. */
export interface AreaStatus {
  readonly area: AreaId;
  /** The node the area runs on, as its options name it, or null if they don't. */
  readonly node: string | null;
  /** Every route of the area, set or not. */
  readonly routes: Readonly<
    Record<RouteId, { readonly phase: RouteLock['phase'] | 'unset'; readonly setting: number }>
  >;
  readonly sections: Readonly<
    Record<
      SectionId,
      {
        /** Occupied if the area believes it occupied, or suspects it. */
        readonly occupied: Occupancy;
        readonly lockedBy: readonly RouteId[];
        /** Why the area suspects it, if it does (decision 0023). */
        readonly suspect?: SuspectWhy;
      }
    >
  >;
  readonly points: Readonly<
    Record<
      PointsId,
      {
        readonly detected: Detection | 'unknown';
        /** The routes holding the points, through their sections. */
        readonly lockedBy: readonly RouteId[];
        /** Where the routes holding them need them, or null if none does. */
        readonly wanted: PointsPosition | null;
        /**
         * Set if the area holds them out of correspondence (decision 0010): their detection
         * didn't follow the last throw, so they count as undetected until thrown again.
         */
        readonly outOfCorrespondence?: true;
      }
    >
  >;
  /** The aspect the area commands each signal to show. */
  readonly signals: Readonly<Record<SignalId, { readonly aspect: Aspect }>>;
  /** What the area believes of each fringe section, the neighbours' track it reads. */
  readonly fringe: Readonly<Record<SectionId, { readonly occupied: Occupancy }>>;
  /** The locks the area holds for its neighbours, by route. */
  readonly fringeLocks: Readonly<Record<RouteId, FringeLock>>;
  /** The area's boundary routes whose overlap the neighbour is known to hold, by route. */
  readonly fringeHeld: Readonly<Record<RouteId, number>>;
  /** Each train the area knows, and its authority. */
  readonly trains: Readonly<Record<TrainId, TrainAuthority>>;
  /** The sections locked for trains registered on an approach, by train. */
  readonly trainLocks: Readonly<Record<TrainId, readonly SectionId[]>>;
  /**
   * Each train's last report to this run of the area: where it was and how fast it was going. Per
   * run, not journaled, so empty after a restart until each train reports again.
   */
  readonly reports: Readonly<Record<TrainId, TrainReport>>;
}

/** Where a train last said it was, as an area's status gives it. */
export interface TrainReport {
  readonly head: TrainHead;
  readonly speed: number;
  /** The report's sequence number: a later report has a higher one. */
  readonly seq: number;
}
