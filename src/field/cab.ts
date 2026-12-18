// The cab's messages: how a train's on-board computer reads where its train is, and works its
// controls (decision 0001). The computer is part of the control system and the cab is part of the
// plant, so these live here, between them, as the field's messages do.
// Messages are JSON values plus refs, as Troupe's sharding needs (its decision 0025).
import type { ActorRef } from '@kylewillett/troupe';
import type { Direction, JointId, SectionId, SignalId } from '../layout/index.js';

export type TrainId = string;

/** Where a train's head is: on a section, how far along it, and which way it's moving. */
export interface TrainHead {
  readonly section: SectionId;
  /** How far the head is along the section in the train's direction, in metres. */
  readonly offset: number;
  readonly direction: Direction;
}

/**
 * What the cab's display shows: the end of authority, a signal or a joint, or none, which means
 * stand still.
 */
export type CabAuthority = { readonly end: { signal: SignalId } | { joint: JointId } } | null;

/** A control in the cab, which only the train's computer works. */
export type CabControl =
  | {
      readonly type: 'drive';
      readonly train: TrainId;
      /** The speed to drive toward, in m/s. The cab holds the train to its maximum. */
      readonly targetSpeed: number;
      readonly authority: CabAuthority;
      /**
       * The `at` of the odometry the drive was worked out from. The cab ignores a drive from a
       * reading `holdMs` old or more by the time it comes, as one held up in the network, so it
       * holds the train as if no drive had come (decision 0010).
       */
      readonly basedOn: number;
      /**
       * Brake at the train's emergency rate, not its service rate, toward `targetSpeed`: the
       * computer's answer to an emergency stop (decision 0025). Absent for a service brake.
       */
      readonly emergency?: true;
    }
  /** Turns a standing train: its tail becomes its head. Ignored on a moving train. */
  | { readonly type: 'changeEnds'; readonly train: TrainId };

/** What the train is: its length in metres, its maximum in m/s, and its rates in m/s². */
export interface TrainCharacteristics {
  readonly length: number;
  readonly maxSpeed: number;
  readonly acceleration: number;
  /** The service braking rate, which the cab brakes at when it falls to safe. */
  readonly braking: number;
  /**
   * The emergency braking rate, at least the service rate, which the cab brakes at when its
   * computer asks for it in `drive` (decision 0025).
   */
  readonly emergencyBraking: number;
}

/** Plant to computer: where the train is, or that it has gone. */
export type CabReport =
  | {
      readonly type: 'odometry';
      readonly train: TrainId;
      /** When the reading was taken, in ms of the plant's time. */
      readonly at: number;
      readonly head: TrainHead;
      readonly speed: number;
      readonly characteristics: TrainCharacteristics;
      /** What the cab's display shows now. */
      readonly display: CabAuthority;
    }
  /** The train has run off the edge of the layout, or was never on it. */
  | { readonly type: 'gone'; readonly train: TrainId };

/** Computer to cab: subscribe to the train's odometry, or work a control. */
export type CabCommand =
  | {
      readonly type: 'subscribe';
      readonly train: TrainId;
      /** Replaces any earlier subscriber. */
      readonly replyTo: ActorRef<CabReport>;
    }
  | CabControl;

/**
 * Everything the cab actor takes. `tick` is internal, from the plant after each of its ticks, and
 * exported so the type is complete.
 */
export type CabMsg = CabCommand | { readonly type: 'tick'; readonly at: number };
