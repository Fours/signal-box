// The baseline (milestone 5, T3): the lies hunted on the interlocking as milestone 4 left it,
// before any cross-check, 1,000 seeds of the `lies` mix in each mode at 9748a03. Each class of
// failure, by lie and invariant, was shrunk from the lowest seed that showed it, its line printed at
// 9748a03, and its run recorded at ca88704, which changed only how the hunt replays a line with a
// lie in it, into docs/decisions/data/0022-baseline/runs/. These are the "before" runs. T4 and T5
// add to baseline.test.ts that each line now runs with no violation, or only `expected` ones.
// Recorded from the hunt, never edited by hand. Decision record 0022 tells each one.
import type { LieKind } from '../../src/plant/index.js';

/** A failure the baseline found, shrunk and recorded. */
export interface BaselineRun {
  /** Its name, which its recorded run is under, `runs/<name>.json`. */
  readonly name: string;
  /** The lie that broke the invariant, or the obstruction. */
  readonly lie: LieKind | 'obstruction';
  readonly mode: 'contract' | 'chaos';
  /** The seed whose run found it, the lowest that showed its class. */
  readonly seed: number;
  /** The invariant that caught it, and what it said of the shrunk run. */
  readonly invariant: string;
  readonly message: string;
  /** The seed's faults, then the shrunk plan's, and the runs its shrink took. */
  readonly faults: number;
  readonly shrunkTo: number;
  readonly runs: number;
  /** The shrunk run's line, printed at `code`. */
  readonly line: string;
  readonly code: string;
  /** What happened, from the recorded run. */
  readonly happened: string;
  /**
   * The limit it hits, for a class the baseline found unmarked that a later task found no
   * interlocking could catch, so `beyond.ts` marks it now (T5's `stuckMidThrow`).
   */
  readonly limit?: string;
}

/** The commit the baseline ran at, and the one its runs were recorded at. */
export const BASELINE_CODE = '9748a03';
export const RECORDED_AT = 'ca88704';

/** Every class of failure the baseline found, by lie, then invariant. */
export const BASELINE: readonly BaselineRun[] = [
  {
    name: 'track-circuit-clear-unnoticed',
    lie: 'trackCircuitClear',
    mode: 'contract',
    seed: 1,
    invariant: 'liesNoticed',
    message: "Area single didn't notice, 3.0 s on, that L_T5's track circuit read clear over u4",
    faults: 26,
    shrunkTo: 1,
    runs: 14,
    line: 'eyJzZWVkIjoxLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NjcwNDcyLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjQ5NTI4LCJkYXRhIjp7InNlY3Rpb24iOiJMX1Q1In19XSwidW50aWxNcyI6NzA0NzAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoibGllc05vdGljZWQiLCJtZXNzYWdlIjoiQXJlYSBzaW5nbGUgZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgTF9UNSdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIHU0In0sInNjZW5hcmlvVmVyc2lvbiI6Ijk3NDhhMDMiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: BASELINE_CODE,
    happened:
      "L_T5's track circuit read clear for 49.5 s from 670.5 s, with u4 on it. L_T5 is one of the single line's loop sections, with no axle counter, and milestone 4's interlocking has no other way to doubt a reading of clear, so the single line believed L_T5 clear while u4 stood there. Any route over it could have been set.",
  },
  {
    name: 'detection-stuck-unnoticed',
    lie: 'detectionStuck',
    mode: 'contract',
    seed: 3,
    invariant: 'liesNoticed',
    message:
      "Area terminus didn't notice, 3.0 s on, that points T_P4 read detected reverse where they didn't lie",
    faults: 29,
    shrunkTo: 1,
    runs: 133,
    line: 'eyJzZWVkIjozLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MzU3MTAwLCJ3b3JsZCI6ImRldGVjdGlvblN0dWNrIiwibXMiOjMwNzQsImRhdGEiOnsicG9pbnRzIjoiVF9QNCIsInBvc2l0aW9uIjoicmV2ZXJzZSJ9fV0sInVudGlsTXMiOjM2MDEwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEgdGVybWludXMgZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgcG9pbnRzIFRfUDQgcmVhZCBkZXRlY3RlZCByZXZlcnNlIHdoZXJlIHRoZXkgZGlkbid0IGxpZSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI5NzQ4YTAzIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: BASELINE_CODE,
    happened:
      "T_P4's detection stuck at reverse for 3.1 s from 357.1 s, with the points lying normal. The terminus believed what the detector said, and had no record of where it last threw them to doubt it by.",
  },
  {
    name: 'detection-stuck-authority',
    lie: 'detectionStuck',
    mode: 'contract',
    seed: 260,
    invariant: 'noUnsafeAuthority',
    message: "Train u1's cab shows authority to signal L_S1 across points L_P3, which are moving",
    faults: 31,
    shrunkTo: 1,
    runs: 84,
    line: 'eyJzZWVkIjoyNjAsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoxNDMwMCwid29ybGQiOiJkZXRlY3Rpb25TdHVjayIsIm1zIjoxMDEzNCwiZGF0YSI6eyJwb2ludHMiOiJMX1AzIiwicG9zaXRpb24iOiJyZXZlcnNlIn19XSwidW50aWxNcyI6MTUxMDEsInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub1Vuc2FmZUF1dGhvcml0eSIsIm1lc3NhZ2UiOiJUcmFpbiB1MSdzIGNhYiBzaG93cyBhdXRob3JpdHkgdG8gc2lnbmFsIExfUzEgYWNyb3NzIHBvaW50cyBMX1AzLCB3aGljaCBhcmUgbW92aW5nIn0sInNjZW5hcmlvVmVyc2lvbiI6Ijk3NDhhMDMiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: BASELINE_CODE,
    happened:
      'The single line threw L_P3 reverse at 10.1 s for the route to L_S1, on a throw of 5.0 s. At 14.3 s, with the points still moving, their detection stuck at reverse, where they were going. The single line had seen the drop-out, took them as reverse, cleared the route and gave u1 authority across them for the 0.8 s before they lay reverse. Working points read just so, so no cross-check can tell: T5 marks it stuckMidThrow.',
    limit: 'stuckMidThrow',
  },
  {
    name: 'obstruction-struck',
    lie: 'obstruction',
    mode: 'contract',
    seed: 9,
    invariant: 'noCollision',
    message: 'The plant recorded train u2 striking the obstruction on J_T15',
    faults: 26,
    shrunkTo: 1,
    runs: 124,
    line: 'eyJzZWVkIjo5LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NTA4MTAwLCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjQwNjY5LCJkYXRhIjp7InNlY3Rpb24iOiJKX1QxNSIsIm9mZnNldCI6NzR9fV0sInVudGlsTXMiOjUyNTUwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vQ29sbGlzaW9uIiwibWVzc2FnZSI6IlRoZSBwbGFudCByZWNvcmRlZCB0cmFpbiB1MiBzdHJpa2luZyB0aGUgb2JzdHJ1Y3Rpb24gb24gSl9UMTUifSwic2NlbmFyaW9WZXJzaW9uIjoiOTc0OGEwMyIsInZlcnNpb24iOiIxLjguMCJ9',
    code: BASELINE_CODE,
    happened:
      "An obstruction fell on J_T15 at 508.1 s, 348 m ahead of u2 at 20 m/s, 2 m more than u2 needed to stop at its service rate once the junction could have known. J_T15's track circuit read it occupied at once, but milestone 4's interlocking never shortens an authority a train already holds (milestone 3's open question 6), so u2 ran on for 17 s and struck it.",
  },
];

/**
 * Each lie that found no violation the limits don't mark on the demo network, with why: what it
 * hid, and why that was never a danger to milestone 4's interlocking. `test` shows it.
 */
export const NOT_FOUND: readonly {
  readonly lie: LieKind;
  readonly why: string;
  readonly test: string;
}[] = [
  {
    lie: 'axleCounterClear',
    why: 'Axle counters sit only beside track circuits (decision 0024), and either reading occupied counts, so a counter lying clear is overruled by the track circuit beside it. In 2,000 runs it went unnoticed only when the track circuit lied at once, which bothDetectors marks.',
    test: 'test/rehearsal/lies.test.ts',
  },
  {
    lie: 'detectionBypassed',
    why: "It reports what working points would, so it hides something only on points whose motor has stuck, during a throw. In 2,000 runs no violation came from it, marked or not, as T2's measure found it hid nothing in 600 seeds; with pointsStuck it is bypassedAndStuck.",
    test: 'test/rehearsal/beyond.test.ts',
  },
];

/**
 * Failures the baseline found that are no interlocking's to prevent: an obstruction that fell on
 * points already moving. `beyond.ts` marks them `onMovingPoints` since T3, so they aren't classes
 * of the baseline; each shrunk line now runs with the violation marked.
 */
export const BASELINE_LIMITS: readonly {
  readonly seed: number;
  readonly limit: string;
  readonly message: string;
  readonly faults: number;
  readonly shrunkTo: number;
  readonly runs: number;
  readonly line: string;
}[] = [
  {
    seed: 131,
    limit: 'onMovingPoints',
    message: 'Points J_P4 are moving with J_T15 occupied',
    faults: 35,
    shrunkTo: 2,
    runs: 211,
    line: 'eyJzZWVkIjoxMzEsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjozODUxNDksImtpbGwiOiJub2RlLTEiLCJyZXN0YXJ0QWZ0ZXJNcyI6MX0seyJhdCI6Mzk5NDAwLCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjE0MiwiZGF0YSI6eyJzZWN0aW9uIjoiSl9UMTUiLCJvZmZzZXQiOjc2fX1dLCJ1bnRpbE1zIjozOTk1MDEsInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub1BvaW50c1VuZGVyVHJhaW4iLCJtZXNzYWdlIjoiUG9pbnRzIEpfUDQgYXJlIG1vdmluZyB3aXRoIEpfVDE1IG9jY3VwaWVkIn0sInNjZW5hcmlvVmVyc2lvbiI6Ijk3NDhhMDMiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
  },
  {
    seed: 700,
    limit: 'onMovingPoints',
    message: 'Points L_P3 are moving with L_T15 occupied',
    faults: 25,
    shrunkTo: 1,
    runs: 99,
    line: 'eyJzZWVkIjo3MDAsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoxNDAwMCwid29ybGQiOiJvYnN0cnVjdGlvbiIsIm1zIjo1MywiZGF0YSI6eyJzZWN0aW9uIjoiTF9UMTUiLCJvZmZzZXQiOjE4fX1dLCJ1bnRpbE1zIjoxNDEwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vUG9pbnRzVW5kZXJUcmFpbiIsIm1lc3NhZ2UiOiJQb2ludHMgTF9QMyBhcmUgbW92aW5nIHdpdGggTF9UMTUgb2NjdXBpZWQifSwic2NlbmFyaW9WZXJzaW9uIjoiOTc0OGEwMyIsInZlcnNpb24iOiIxLjguMCJ9',
  },
  {
    seed: 737,
    limit: 'onMovingPoints',
    message: 'Points T_P2 are moving with T_T4 occupied',
    faults: 28,
    shrunkTo: 1,
    runs: 148,
    line: 'eyJzZWVkIjo3MzcsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoxNjIwMCwid29ybGQiOiJvYnN0cnVjdGlvbiIsIm1zIjo1MywiZGF0YSI6eyJzZWN0aW9uIjoiVF9UNCIsIm9mZnNldCI6MjJ9fV0sInVudGlsTXMiOjE2MzAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9Qb2ludHNVbmRlclRyYWluIiwibWVzc2FnZSI6IlBvaW50cyBUX1AyIGFyZSBtb3Zpbmcgd2l0aCBUX1Q0IG9jY3VwaWVkIn0sInNjZW5hcmlvVmVyc2lvbiI6Ijk3NDhhMDMiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
  },
];
