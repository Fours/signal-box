// The field's messages: the only way between the plant and the control system (decision 0001).
// Both sides import these types, and neither imports the other.
// Messages are JSON values plus refs, as Troupe's sharding needs (its decision 0025), so milestone
// 2 can carry them between nodes unchanged.
import type { ActorRef } from '@kylewillett/troupe';
import type { AreaId, PointsId, PointsPosition, SectionId, SignalId } from '../layout/index.js';

/** What a signal's lamp shows: stop, or go on. Milestone 1's signals have two aspects. */
export type Aspect = 'danger' | 'proceed';

/** Where a set of points is detected: in one position, or in neither while it moves. */
export type Detection = PointsPosition | 'none';

/** One sensor reading from the plant. */
export type Indication =
  | { readonly kind: 'section'; readonly id: SectionId; readonly occupied: boolean }
  | { readonly kind: 'points'; readonly id: PointsId; readonly detected: Detection }
  | { readonly kind: 'signal'; readonly id: SignalId; readonly lamp: Aspect };

/** A control the plant works: throw a set of points, or set a signal's lamp. */
export type FieldControl =
  | { readonly type: 'throw'; readonly points: PointsId; readonly to: PointsPosition }
  | { readonly type: 'aspect'; readonly signal: SignalId; readonly aspect: Aspect };

/** Control to plant: subscribe to an area's indications, or work a control. */
export type FieldCommand =
  | {
      readonly type: 'subscribe';
      readonly area: AreaId;
      /** Replaces any earlier subscriber for the area. */
      readonly replyTo: ActorRef<FieldReport>;
    }
  | FieldControl;

/**
 * Plant to control: an area's indications. A full report has every one of the area's objects; any
 * other has only those that changed since the last report to this subscriber.
 */
export interface FieldReport {
  readonly type: 'indications';
  readonly area: AreaId;
  readonly full: boolean;
  readonly values: readonly Indication[];
}

/**
 * Everything the field actor takes. `tick` is internal, from the plant after each of its ticks,
 * and exported so the type is complete.
 */
export type FieldMsg = FieldCommand | { readonly type: 'tick'; readonly at: number };
