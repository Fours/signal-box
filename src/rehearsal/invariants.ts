// The railway's invariants, in the order a failing seed is shrunk for them: the gravest first
// (milestone 4, "Safety invariants"). T5 adds liveness, then Troupe's own.
import type { Layout } from '../layout/index.js';
import { noConflictingRoutes } from './journal.js';
import {
  noCollision,
  noOverrun,
  noPointsUnderTrain,
  noRunThrough,
  noUnsafeAuthority,
} from './safety.js';
import type { RailwayInvariant } from './violations.js';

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

/** Every invariant a run of the railway is checked against. */
export function railwayInvariants(layout: Layout): RailwayInvariant[] {
  return safetyInvariants(layout);
}
