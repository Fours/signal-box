// What Signal Box's invariants report: Rehearsal's violation, with the objects on the railway it's
// about, so a replay can draw it where it happened (milestone 4, "Replay on the panel").
import type { History, Invariant, Violation } from '@kylewillett/troupe/rehearsal';
import type { AreaId, PointsId, SectionId, SignalId } from '../layout/index.js';
import type { TrainId } from '../plant/index.js';
import type { Limit } from './beyond.js';

/** The objects a violation is about. A kind with none is left out. */
export interface ViolationObjects {
  readonly sections?: readonly SectionId[];
  readonly points?: readonly PointsId[];
  readonly signals?: readonly SignalId[];
  readonly trains?: readonly TrainId[];
  readonly areas?: readonly AreaId[];
}

/** A violation of one of the railway's invariants, with what it's about. */
export interface RailwayViolation extends Violation {
  readonly about: ViolationObjects;
  /**
   * The limit beyond the interlocking it hit, beside `expected`, which says why (decision 0022).
   * Only on a violation `beyond.ts` marked expected.
   */
  readonly limit?: Limit;
}

/** One of the railway's invariants: a pure function of a run's history (decision 0019). */
export interface RailwayInvariant extends Invariant {
  check(history: History): readonly RailwayViolation[];
}

/** A violation still being built: `until` is set once what it found stops being true. */
type Open = { -readonly [K in keyof RailwayViolation]: RailwayViolation[K] };

/**
 * Violations that last: each found once when it begins, under a key, and given `until` at the
 * first moment it's no longer seen. Call `see` for everything true at a moment, then `end` with it.
 */
export interface Episodes {
  /** Records what's true now under `key`, building its violation with `make` if it's new. */
  see(key: string, make: () => RailwayViolation): void;
  /** Whether something is under way under `key`. */
  open(key: string): boolean;
  /** Adds a violation that doesn't last, such as one the plant recorded as an incident. */
  add(violation: RailwayViolation): void;
  /** Closes everything not seen since the last `end`, as of `time`. */
  end(time: number): void;
  /** Every violation found, in the order found. */
  readonly found: readonly RailwayViolation[];
}

export function episodes(): Episodes {
  const found: RailwayViolation[] = [];
  const under = new Map<string, Open>();
  const seen = new Set<string>();
  return {
    see(key, make) {
      seen.add(key);
      if (under.has(key)) return;
      const violation: Open = { ...make() };
      under.set(key, violation);
      found.push(violation);
    },
    open: (key) => under.has(key),
    add(violation) {
      found.push(violation);
    },
    end(time) {
      for (const [key, violation] of under) {
        if (seen.has(key)) continue;
        violation.until = time;
        under.delete(key);
      }
      seen.clear();
    },
    found,
  };
}

/** Ids in order, with no repeats, for a violation's objects. */
export const sorted = <T extends string>(ids: Iterable<T>): T[] => [...new Set(ids)].sort();
