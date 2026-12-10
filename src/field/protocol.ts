// The field's messages: the only way between the plant and the control system (decision 0001).
// Both sides import these types, and neither imports the other.
//
// T3 needs only what the plant reads and is told. T5 adds the messages the field actor carries.
import type { PointsId, PointsPosition, SectionId, SignalId } from '../layout/index.js';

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
