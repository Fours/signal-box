// The interlocking's protocol, its journal's events and its state (decisions 0002 and 0009).
// Every message is a JSON value plus refs, and every event and state a JSON value, so milestone 2
// can shard areas across nodes unchanged.
import type { ActorRef } from '@kylewillett/troupe';
import type { Aspect, Detection, FieldReport, Indication } from '../field/index.js';
import type {
  AreaId,
  PointsId,
  PointsPosition,
  RouteId,
  SectionId,
  SignalId,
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
  /** The area has restarted and hasn't had a full report from the field yet. */
  | { readonly reason: 'recovering' };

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
  | { readonly type: 'overlapTimedOut'; readonly route: RouteId; readonly setting: number };

/** What the journal holds: what the area learned, and what it decided. */
export type InterlockingEvent =
  /**
   * The area started, after replaying its journal. Every section and set of points becomes
   * unknown, so nothing it knew before counts until the field reports it again. Routes are kept.
   */
  | { readonly type: 'started' }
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
  | { readonly type: 'routeReleased'; readonly route: RouteId; readonly setting: number };

/**
 * The id of a section or a set of points: an object whose indication the area keeps in its state.
 * Ids are unique across a layout, whatever they name, so a bare id is enough.
 */
export type ObjectId = string;

/** Whether something is on a section, as far as the area knows. */
export type Occupancy = boolean | 'unknown';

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
  readonly sections: Readonly<Record<SectionId, { readonly occupied: Occupancy }>>;
  /** What the area believes about each of its points. Unknown until an indication says. */
  readonly points: Readonly<Record<PointsId, { readonly detected: Detection | 'unknown' }>>;
  /** Every route that's set. */
  readonly routes: Readonly<Record<RouteId, RouteLock>>;
  /** How many times each route has been set. */
  readonly settings: Readonly<Record<RouteId, number>>;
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
    Record<SectionId, { readonly occupied: Occupancy; readonly lockedBy: readonly RouteId[] }>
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
      }
    >
  >;
  /** The aspect the area commands each signal to show. */
  readonly signals: Readonly<Record<SignalId, { readonly aspect: Aspect }>>;
}
