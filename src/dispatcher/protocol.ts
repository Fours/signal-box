// The dispatcher's protocol, its journal's events and its state (decision 0014). Every message is a
// JSON value plus refs, and every event and state a JSON value, so T9 can shard it unchanged.
import type { ActorRef } from '@kylewillett/troupe';
import type { AreaStatus, RouteReply } from '../interlocking/index.js';
import type { AreaId, RouteId, SectionId, SignalId, SingleLineId } from '../layout/index.js';
import type { Headcode, TimetableTrainId } from '../timetable/index.js';

/**
 * What the dispatcher tells a train's computer: turn round, to stand at `berth`'s signal. A ref to
 * the computer takes it, since it's one of the computer's own messages, so the dispatcher needn't
 * import the computer.
 */
export interface ChangeEnds {
  readonly type: 'changeEnds';
  readonly berth: SignalId;
}

/** What the dispatcher takes. */
export type DispatcherMsg =
  | { readonly type: 'status'; readonly replyTo: ActorRef<DispatcherStatus> }
  /**
   * Does nothing. In a cluster, its first message starts the dispatcher as an entity, and the sim
   * sends it again now and then in case one is lost.
   */
  | { readonly type: 'wake' }
  /**
   * Stops the dispatcher acting, or starts it again: while paused it sets and cancels no routes and
   * turns no train round, so a signaller can work the railway by hand. Journaled, so a restarted
   * dispatcher stays as it was. Saying it again does nothing.
   */
  | { readonly type: 'pause' }
  | { readonly type: 'resume' }
  // Internal: from its own timer, and its piped asks. Exported so the type is complete.
  | { readonly type: 'poll' }
  | {
      readonly type: 'statusAnswered';
      /** Which of this run's polls it answers. */
      readonly poll: number;
      readonly area: AreaId;
      /** The area's status, or null if it didn't answer in time. */
      readonly status: AreaStatus | null;
    }
  | {
      readonly type: 'routeAnswered';
      readonly working: Headcode;
      readonly route: RouteId;
      /** The reply, or null if none came in time. */
      readonly reply: RouteReply | null;
    };

/** What the dispatcher's journal holds: only what it decided (the spec's "The dispatcher"). */
export type DispatcherEvent =
  /** The working's train stands at its first signal, so the working has begun. */
  | { readonly type: 'workingStarted'; readonly working: Headcode }
  /** The train was seen standing at a call, at `at` on the dispatcher's clock. */
  | {
      readonly type: 'called';
      readonly working: Headcode;
      readonly signal: SignalId;
      readonly at: number;
    }
  /** The route out of a call was set, so the train has been let go. */
  | { readonly type: 'departed'; readonly working: Headcode; readonly signal: SignalId }
  /**
   * A route on from a call has been set for a working that laps, so the calls it has left are to be
   * made again, the next time round.
   */
  | { readonly type: 'callsRenewed'; readonly working: Headcode }
  /**
   * The train's authority runs to the end of the track, where the working leaves the railway. Once
   * no area knows the train after this, it has left. Before it, a train no area knows has had its
   * authority lapse, and stands somewhere on its working still (the spec's "Trains stranded by a
   * fault").
   */
  | { readonly type: 'leaving'; readonly working: Headcode }
  /** The working has nothing more to do: its train has left, or has formed the next working. */
  | { readonly type: 'workingEnded'; readonly working: Headcode }
  /**
   * A single-line stretch claimed for a train, for one working, with the place it will stand
   * beyond it. Or, with `stretch` null, a place claimed for a train that starts standing there.
   */
  | {
      readonly type: 'claimed';
      readonly train: TimetableTrainId;
      readonly working: Headcode;
      readonly stretch: SingleLineId | null;
      readonly place: SectionId;
    }
  /** A claim let go: the train has passed the stretch, or left the place. */
  | { readonly type: 'stretchReleased'; readonly stretch: SingleLineId }
  | { readonly type: 'placeReleased'; readonly place: SectionId }
  /** Told to stop acting, or to start again. */
  | { readonly type: 'paused' }
  | { readonly type: 'resumed' }
  /**
   * Every working of a repeating timetable's oldest open cycle has ended, so the state lets that
   * cycle's workings go, and counts them as ended from now on.
   */
  | { readonly type: 'cycleEnded'; readonly cycle: number };

/** A claim on a stretch or a place: whose it is, and for which working. */
export interface Claim {
  readonly train: TimetableTrainId;
  readonly working: Headcode;
}

/** How far a working has got. */
export interface WorkingProgress {
  /** `leaving` once its train's authority runs to the end of the track it leaves by. */
  readonly phase: 'started' | 'leaving' | 'ended';
  /** Each call the train has been seen standing at, with when, and whether it has left. */
  readonly calls: Readonly<Record<SignalId, { readonly at: number; readonly departed: boolean }>>;
}

/** The dispatcher's state: the fold of its journal. A JSON value. */
export interface DispatcherState {
  /**
   * Each working that has started, by key: its headcode, or `<headcode>@<cycle>` from a repeating
   * timetable's second cycle on. One not here hasn't, unless its cycle is before `fromCycle`.
   */
  readonly workings: Readonly<Record<Headcode, WorkingProgress>>;
  /** The oldest cycle with a working still to end: every working of a cycle before it has. */
  readonly fromCycle: number;
  /** Each claimed single-line stretch. */
  readonly stretches: Readonly<Record<SingleLineId, Claim>>;
  /** Each claimed place to stand: a loop line, a platform, or the track beyond a stretch. */
  readonly places: Readonly<Record<SectionId, Claim>>;
  /** Whether it has been told to stop acting, and not yet to start again. */
  readonly paused: boolean;
}

/** The dispatcher as `status` reports it, for tests, the dev view and milestone 3's panel. */
export interface DispatcherStatus extends DispatcherState {
  /** The node the dispatcher runs on, as its options name it, or null if they don't. */
  readonly node: string | null;
}
