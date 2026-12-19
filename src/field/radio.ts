// The radio's messages: the only way between a train's computer and the areas (decision 0001).
// The plant carries them, so a cut radio is a fault of the railway, and neither side imports the
// other. Messages are JSON values plus refs, as Troupe's sharding needs (its decision 0025).
import type { ActorRef } from '@kylewillett/troupe';
import type { AreaId, JointId, SignalId, Step } from '../layout/index.js';
import type { TrainHead, TrainId } from './cab.js';

/** Train to area, over the radio. */
export interface RadioUplink {
  readonly type: 'report';
  readonly train: TrainId;
  readonly seq: number;
  /**
   * When the computer sent it, in ms on its clock, or when the cab read the head it gives, if
   * that's earlier: how old the area judges the report to be, since a message can wait in a buffer
   * while a node fails over, the cab's readings as well as the report (decision 0025, and T8's
   * hunt). Assumes the train's clock, the cab's and the area's agree, as in-cab radio's timestamps
   * do.
   */
  readonly sentAt: number;
  readonly head: TrainHead;
  readonly speed: number;
  readonly length: number;
  /** The version of this area's authority the train holds, or 0 for none. */
  readonly holds: number;
  /** A shortened version the train couldn't accept, since it can't stop short of it. */
  readonly refused?: number;
  /** Where the answer goes. The radio sets it to itself, so every answer comes back over the air. */
  readonly replyTo: ActorRef<RadioDownlink>;
}

/**
 * Why an area gives a train no authority. A train standing at a berth registers again whatever the
 * reason, so each is only for the log: an area that has restarted since says `unregistered`.
 */
export type NoAuthorityReason =
  /** The area doesn't know the train, and it isn't standing at one of the area's berths. */
  | 'unregistered'
  /** The train has left the area. */
  | 'left'
  /** The train's authority passed its deadline on the area's clock, unrenewed. */
  | 'lapsed';

/** Where an authority ends: a signal, the end of the track, or a boundary into the next area. */
export type AuthorityEnd =
  | { readonly signal: SignalId }
  | { readonly joint: JointId }
  | { readonly boundary: SignalId; readonly next: AreaId };

/** Area to train, over the radio. */
export type RadioDownlink =
  | {
      readonly type: 'authority';
      readonly area: AreaId;
      readonly inReplyTo: number;
      readonly version: number;
      /** The track the authority covers, from the train's head, and where it ends. */
      readonly steps: readonly Step[];
      readonly end: AuthorityEnd;
      readonly ttlMs: number;
      /**
       * Present when the authority ends at a boundary and the next area has accepted the train
       * there, so the train reports to it as well.
       */
      readonly accepted?: true;
      /**
       * Present when an overlap is held past the signal the authority ends at, so a train braking
       * late within it runs into nothing. Absent for one that ends at a signal with none, as at a
       * berth a train registered at, where the train plans to stop as if braking late (T8's
       * hunt, decision 0011), and for one that ends at a joint.
       */
      readonly overlap?: true;
    }
  /**
   * Stop at once (decision 0025): something the area didn't expect lies inside the authority
   * ahead of the train. The train brakes at its emergency rate, can't refuse it, and stands until
   * the area gives it a new authority. `at` is where the area last knew the train's head: the
   * authority now runs no further.
   */
  | {
      readonly type: 'emergencyStop';
      readonly area: AreaId;
      readonly inReplyTo: number;
      readonly version: number;
      readonly at: Step;
    }
  | {
      readonly type: 'noAuthority';
      readonly area: AreaId;
      readonly inReplyTo: number;
      readonly why: NoAuthorityReason;
    };

/** What a train's computer gives its radio: where downlinks go, and uplinks to send. */
export type RadioCommand =
  | {
      readonly type: 'subscribe';
      readonly train: TrainId;
      /** Replaces any earlier subscriber. */
      readonly replyTo: ActorRef<RadioDownlink>;
    }
  | { readonly type: 'uplink'; readonly to: ActorRef<RadioUplink>; readonly message: RadioUplink };

/**
 * Everything the radio actor takes: its computer's commands, and downlinks from the areas.
 * `deliverUp` and `deliverDown` are internal, messages whose latency is over, and exported so the
 * type is complete.
 */
export type RadioMsg =
  | RadioCommand
  | RadioDownlink
  | {
      readonly type: 'deliverUp';
      readonly to: ActorRef<RadioUplink>;
      readonly message: RadioUplink;
    }
  | { readonly type: 'deliverDown'; readonly message: RadioDownlink };
