// What the hunt counts beside its violations (milestone 5, T8): for each kind of lie, how many a
// run drew, how many hid something, how many their areas noticed within `noticeMs`, and how many
// went unnoticed for a limit beyond the interlocking, by limit. And for each violation a run
// marked `expected`, the reason it was: a limit's name, or the liveness rule's own reason, such as
// a suspicion only a signaller could clear (open question 3). And how many lies hid something
// while a node was down, paused or cut off (open question 8). Decision 0026 reports them all.
import type { History } from '@kylewillett/troupe/rehearsal';
import type { Stretch } from './lies.js';
import type { Layout } from '../layout/index.js';
import type { LieKind } from '../plant/index.js';
import { limitsOf, marked, type BeyondOptions, type Limit } from './beyond.js';
import { liesJudged } from './lies.js';
import type { RailwayViolation } from './violations.js';

/** How a run's lies of one kind fared. */
export interface LieCount {
  /** Lies the run began. */
  readonly drawn: number;
  /** Of those, the lies that hid something, in an area that ran, so `liesNoticed` judged them. */
  readonly hid: number;
  /**
   * Of those, the lies noticed: no stretch went unnoticed for `noticeMs`. A lie that stopped hiding
   * before its time was up counts here, as `liesNoticed` doesn't judge it.
   */
  readonly noticed: number;
  /** Of those, the lies every unnoticed stretch of which hit a limit, by the first stretch's. */
  readonly beyond: Readonly<Partial<Record<Limit, number>>>;
  /** Of those, the lies with a stretch unnoticed and no limit to excuse it: what fails a seed. */
  readonly unnoticed: number;
  /**
   * Of the lies that hid something, those that hid it while a node fault was under way: a node
   * killed, leaving, paused, partitioned, cut off from the database, or its disk failing (open
   * question 8).
   */
  readonly underNodeFault: number;
}

/** How a run's lies fared, by kind. A kind the run drew none of is left out. */
export type LieTally = Readonly<Partial<Record<LieKind, LieCount>>>;

const NONE: LieCount = {
  drawn: 0,
  hid: 0,
  noticed: 0,
  beyond: {},
  unnoticed: 0,
  underNodeFault: 0,
};

/** The kinds of fault that take a node down, stop it, or cut it off. */
const NODE_FAULTS = ['kill', 'leave', 'pause', 'partition', 'cut', 'disk'] as const;

/** When each node fault was under way, from the history's `fault` entries. */
function nodeFaults(history: History): Stretch[] {
  const begun = new Map<number, number>();
  const stretches: Stretch[] = [];
  for (const e of history) {
    if (e.kind !== 'fault' || !NODE_FAULTS.some((k) => k in e.fault)) continue;
    if (e.phase === 'begin') begun.set(e.index, e.time);
    else stretches.push({ from: begun.get(e.index) ?? e.time, to: e.time });
    if (e.phase === 'end') begun.delete(e.index);
  }
  for (const from of begun.values()) stretches.push({ from, to: null });
  return stretches;
}

const overlaps = (a: Stretch, b: Stretch): boolean =>
  (a.to === null || b.from <= a.to) && (b.to === null || a.from <= b.to);

/** The lies of one run, counted by kind, as `liesNoticed` and `beyond.ts` judge them. */
export function lieTally(layout: Layout, options: BeyondOptions): (history: History) => LieTally {
  const judged = liesJudged(layout, options);
  return (history) => {
    const tally: Partial<Record<LieKind, LieCount>> = {};
    let judge: ((v: RailwayViolation) => RailwayViolation) | undefined;
    let down: Stretch[] | undefined;
    for (const { lie, judged: was, violations } of judged(history)) {
      const kind = lie.fault.kind;
      const count = tally[kind] ?? NONE;
      if (!was) {
        tally[kind] = { ...count, drawn: count.drawn + 1 };
        continue;
      }
      down ??= nodeFaults(history);
      const under = lie.hid.some((s) => down?.some((d) => overlaps(s, d)) === true);
      const hid = {
        ...count,
        drawn: count.drawn + 1,
        hid: count.hid + 1,
        underNodeFault: count.underNodeFault + (under ? 1 : 0),
      };
      if (violations.length === 0) {
        tally[kind] = { ...hid, noticed: hid.noticed + 1 };
        continue;
      }
      if (judge === undefined) {
        const limits = limitsOf(layout, history, options);
        judge = (v) => marked(v, limits(v));
      }
      const limits = violations.map((v) => judge?.(v).limit);
      const first = limits[0];
      tally[kind] =
        first !== undefined && limits.every((l) => l !== undefined)
          ? { ...hid, beyond: { ...hid.beyond, [first]: (hid.beyond[first] ?? 0) + 1 } }
          : { ...hid, unnoticed: hid.unnoticed + 1 };
    }
    return tally;
  };
}

/** Two tallies added together, kind by kind and limit by limit. */
export function addTallies(a: LieTally, b: LieTally): LieTally {
  const sum: Partial<Record<LieKind, LieCount>> = { ...a };
  for (const [kind, n] of Object.entries(b) as [LieKind, LieCount][]) {
    const m = sum[kind] ?? NONE;
    const beyond: Partial<Record<Limit, number>> = { ...m.beyond };
    for (const [limit, k] of Object.entries(n.beyond) as [Limit, number][]) {
      beyond[limit] = (beyond[limit] ?? 0) + k;
    }
    sum[kind] = {
      drawn: m.drawn + n.drawn,
      hid: m.hid + n.hid,
      noticed: m.noticed + n.noticed,
      beyond,
      unnoticed: m.unnoticed + n.unnoticed,
      underNodeFault: m.underNodeFault + n.underNodeFault,
    };
  }
  return sum;
}

/**
 * The reasons the liveness rules give for a violation they expect, each matched on the words that
 * say it (`src/rehearsal/liveness.ts`). Kept beside the limits so the hunt can count both.
 */
const OWN_REASONS = [
  ['stoppedForGood', 'where the plant stopped'],
  ['overran', 'past the end of authority'],
  ['stranded', "where no signal's approach reaches"],
  ['suspectOutlasting', 'still suspect from before the faults ended'],
  ['correspondenceOutlasting', 'still out of correspondence from before the faults ended'],
  ['stopOutlasting', 'under an emergency stop from before the faults ended'],
] as const;

/** A reason a liveness rule expects a violation, by name. */
export type OwnReason = (typeof OWN_REASONS)[number][0];

/**
 * Why a violation was expected, as names: its limit, or each of the liveness rule's own reasons
 * its words give, or `other` if they give none. Nothing for one that wasn't expected.
 */
export function expectedReasons(violation: RailwayViolation): (Limit | OwnReason | 'other')[] {
  if (violation.expected === undefined) return [];
  if (violation.limit !== undefined) return [violation.limit];
  const why = violation.expected;
  const own = OWN_REASONS.filter(([, words]) => why.includes(words)).map(([name]) => name);
  return own.length > 0 ? own : ['other'];
}
