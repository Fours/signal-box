// The railway's invariants, in the order a failing seed is shrunk for them: the gravest first
// (milestone 4, "Safety invariants"): the plant's safety, the journals', liveness, then Troupe's.
import { invariants, type Invariant } from '@kylewillett/troupe/rehearsal';
import type { Layout } from '../layout/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import { noConflictingRoutes } from './journal.js';
import { noRoutesLeftLocked, timetableRecovers } from './liveness.js';
import {
  noCollision,
  noOverrun,
  noPointsUnderTrain,
  noRunThrough,
  noUnsafeAuthority,
} from './safety.js';
import type { RailwayInvariant } from './violations.js';

/**
 * How long the cluster has to settle once the faults end, for Troupe's `recovers`: membership
 * agreed and every shard on its owner. The plant's member has to rejoin and the areas fail over.
 */
export const CLUSTER_RECOVERY_MS = 30_000;

/** The safety invariants on a layout: the plant's five, then the journals' one (decision 0019). */
export function safetyInvariants(layout: Layout): RailwayInvariant[] {
  return [
    noCollision(layout),
    noPointsUnderTrain(layout),
    noRunThrough(layout),
    noOverrun(layout),
    noUnsafeAuthority(layout),
    noConflictingRoutes(layout),
  ];
}

/** The liveness invariants on a timetable: the railway gets moving again once the faults end. */
export function livenessInvariants(timetable: TimetablePlan): RailwayInvariant[] {
  return [
    timetableRecovers(timetable.layout, timetable),
    noRoutesLeftLocked(timetable.layout, timetable),
  ];
}

/**
 * Every invariant a run of the railway is checked against: safety, liveness, then Troupe's
 * `oneLiveInstance` over every entity type and `recovers`, since an area or a train's computer
 * running twice at once is the cluster's failure, and belongs in the same run.
 */
export function railwayInvariants(timetable: TimetablePlan): Invariant[] {
  return [
    ...safetyInvariants(timetable.layout),
    ...livenessInvariants(timetable),
    invariants.oneLiveInstance(),
    invariants.recovers({ withinMs: CLUSTER_RECOVERY_MS }),
  ];
}
