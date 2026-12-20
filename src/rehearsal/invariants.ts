// The railway's invariants, in the order a failing seed is shrunk for them: the gravest first
// (milestone 4, "Safety invariants"): the plant's safety, the journals', liveness, then Troupe's.
import { invariants, type Invariant } from '@kylewillett/troupe/rehearsal';
import type { Layout } from '../layout/index.js';
import type { PlantedBug } from '../sim/planted.js';
import type { TimetablePlan } from '../timetable/index.js';
import { withLimits } from './beyond.js';
import { noConflictingRoutes } from './journal.js';
import { liesNoticed } from './lies.js';
import { noRoutesLeftLocked, timetableRecovers } from './liveness.js';
import {
  noCollision,
  noOverrun,
  noPointsUnderTrain,
  noRunThrough,
  noUnsafeAuthority,
} from './safety.js';
import { noticeMsOf, type Timings } from './timings.js';
import type { RailwayInvariant } from './violations.js';

/**
 * How long the cluster has to settle once the faults end, for Troupe's `recovers`: membership
 * agreed and every shard on its owner. The plant's member has to rejoin and the areas fail over.
 */
export const CLUSTER_RECOVERY_MS = 30_000;

/** What the railway's invariants need to know of a run beyond its timetable. */
export interface InvariantOptions {
  /** The timings the run was on, which say how long an area has to notice a lie. Default `site`. */
  readonly timings?: Timings;
  /**
   * The bug the run planted, if any: each area's journal is then folded with the rules it kept,
   * the bug included, so what the invariants read back is what the area believed (T7).
   */
  readonly planted?: PlantedBug;
}

/**
 * The safety invariants on a layout: the plant's five, then the journals' one (decision 0019).
 * Each asks `beyond.ts` whether a violation hit a limit beyond the interlocking, and marks it
 * `expected` if it did (decision 0022).
 */
export function safetyInvariants(
  layout: Layout,
  options: InvariantOptions = {},
): RailwayInvariant[] {
  const { planted } = options;
  const limits = {
    noticeMs: noticeMsOf(options.timings ?? 'site'),
    ...(planted === undefined ? {} : { planted }),
  };
  return [
    noCollision(layout),
    noPointsUnderTrain(layout),
    noRunThrough(layout),
    noOverrun(layout),
    noUnsafeAuthority(layout),
    noConflictingRoutes(layout, planted),
  ].map((invariant) => withLimits(layout, invariant, limits));
}

/**
 * `liesNoticed`, on the plant's record and the journals together, asking `beyond.ts` too: after
 * safety, before liveness, so a seed is still shrunk for a collision before a lie merely unnoticed.
 */
export function lieInvariants(layout: Layout, options: InvariantOptions = {}): RailwayInvariant[] {
  const { planted } = options;
  const limits = {
    noticeMs: noticeMsOf(options.timings ?? 'site'),
    ...(planted === undefined ? {} : { planted }),
  };
  return [withLimits(layout, liesNoticed(layout, limits), limits)];
}

/** The liveness invariants on a timetable: the railway gets moving again once the faults end. */
export function livenessInvariants(
  timetable: TimetablePlan,
  planted?: PlantedBug,
): RailwayInvariant[] {
  return [
    timetableRecovers(timetable.layout, timetable, planted === undefined ? {} : { planted }),
    noRoutesLeftLocked(timetable.layout, timetable, planted),
  ];
}

/**
 * Every invariant a run of the railway is checked against: safety, `liesNoticed`, liveness, then
 * Troupe's `oneLiveInstance` over every entity type, `acknowledgedWritesKept` and `recovers`,
 * since an area or a train's computer running twice at once is the cluster's failure, and belongs
 * in the same run. With no options, `acknowledgedWritesKept` checks every journal stream for gaps:
 * with no client operations in a run, that's what shows the journal held, so Troupe marks an
 * overlap past the lease's margin `expected` (its 0059).
 */
export function railwayInvariants(
  timetable: TimetablePlan,
  options: InvariantOptions = {},
): Invariant[] {
  return [
    ...safetyInvariants(timetable.layout, options),
    ...lieInvariants(timetable.layout, options),
    ...livenessInvariants(timetable, options.planted),
    invariants.oneLiveInstance(),
    invariants.acknowledgedWritesKept(),
    invariants.recovers({ withinMs: CLUSTER_RECOVERY_MS }),
  ];
}
