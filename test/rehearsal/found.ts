// The bugs `npm run hunt` found (milestone 4, T8, milestone 5, T8, and milestone 7, T1 and T8), which found.test.ts replays
// on the fixed code. Each was found from random seeds and shrunk, and its run recorded for the site
// at the commit before its fix, from its line, as `npm run hunt -- --replay '<line>' --record <file>`
// writes it. Recorded from the hunt, never edited by hand. Decision record 0021 tells milestone 4's,
// in data/0021-runs-2026-12-15/, and 0026 milestone 5's, in data/0026-runs/, and milestone 7's, on
// Little Railway in data/0026-little-railway/, and from its last round in data/0026-last-round-runs/.

/** A bug the hunt found, shrunk, recorded and fixed. */
export interface FoundBug {
  /** Its name, which its recorded run is served under, `runs/<name>.json`. */
  readonly name: string;
  readonly mix: 'all' | 'nodes' | 'network' | 'railway' | 'heavy' | 'lies';
  readonly mode: 'contract' | 'chaos';
  /** The seed whose run found it. */
  readonly seed: number;
  /** The invariant that caught it, and what it said of the shrunk run. */
  readonly invariant: string;
  readonly message: string;
  /** The seed's faults, then the shrunk plan's. */
  readonly faults: number;
  readonly shrunkTo: number;
  /** The runs its shrink took, as the hunt reported them. */
  readonly runs: number;
  /** The shrunk run's line, printed at `code`. */
  readonly line: string;
  /**
   * The commit the line was printed at, and its run recorded: one before the fix, where the run
   * broke the invariant. Round 1's finds were printed at 040d4dc, the commit round 1 ran at.
   * A find on tight timings has the line's version name them too, as `+timings=tight`.
   */
  readonly code: string;
  /** What went wrong. */
  readonly wrong: string;
  /** What fixed it. */
  readonly fix: string;
  /** The test that shows the fix, from the repo's root. */
  readonly test: string;
}

/** Every bug the hunt found, in the order it found them. */
export const FOUND: readonly FoundBug[] = [
  {
    name: 'radio-storm',
    mix: 'all',
    mode: 'contract',
    seed: 87,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 634.2 s to 1054.2 s, 420.0 s after a train last moved the timetable on: u1, u4 on it reached no call and didn't leave",
    faults: 43,
    shrunkTo: 9,
    runs: 501,
    line: 'eyJzZWVkIjo4NywibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjI1MTAwLCJ3b3JsZCI6InJhZGlvRGVsYXkiLCJtcyI6OTkwMjcsImRhdGEiOnsidHJhaW4iOjAsIm1heE1zIjo0MzQ1fX0seyJhdCI6MTA0NjAwLCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjg1MzI3LCJkYXRhIjp7InRyYWluIjoyfX0seyJhdCI6MTA3MTMzLCJraWxsIjoibm9kZS0zIiwicmVzdGFydEFmdGVyTXMiOjEwNDZ9LHsiYXQiOjMzMDA5OSwid29ybGQiOiJyYWRpb0RlbGF5IiwibXMiOjM0MTcxLCJkYXRhIjp7InRyYWluIjozLCJtYXhNcyI6NTQxOX19LHsiYXQiOjMzOTA5OSwicGF1c2UiOiJub2RlLTIiLCJtcyI6NzYxN30seyJhdCI6MzU1NTk5LCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjoxMTgzMzQsImRhdGEiOnsidHJhaW4iOjMsImxvc3MiOjAuMzd9fSx7ImF0Ijo0MTI0MTIsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjExOTM3NSwiZGF0YSI6eyJ0cmFpbiI6MCwibG9zcyI6MC43fX0seyJhdCI6NDQwODAwLCJ3b3JsZCI6InJhZGlvRGVsYXkiLCJtcyI6MzE4MDgsImRhdGEiOnsidHJhaW4iOjUsIm1heE1zIjo2ODUxfX0seyJhdCI6NjIwNzIxLCJraWxsIjoibm9kZS0zIiwicmVzdGFydEFmdGVyTXMiOjYyNjR9XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6InRpbWV0YWJsZVJlY292ZXJzIiwibWVzc2FnZSI6IlRoZSByYWlsd2F5IHN0b29kIHN0aWxsIGZyb20gNjM0LjIgcyB0byAxMDU0LjIgcywgNDIwLjAgcyBhZnRlciBhIHRyYWluIGxhc3QgbW92ZWQgdGhlIHRpbWV0YWJsZSBvbjogdTEsIHU0IG9uIGl0IHJlYWNoZWQgbm8gY2FsbCBhbmQgZGlkbid0IGxlYXZlIn0sInNjZW5hcmlvVmVyc2lvbiI6ImQ5ODc2NDYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: 'd987646',
    wrong:
      "A train's computer, started again with nothing held while its train stood inside the 20 m it " +
      'stops short of a signal, counted less than no room to the end of the authority the area ' +
      'registered it with, and refused it, though the train was standing. A registration replaces ' +
      'nothing, so the area answered the refusal with the same version. The computer refused that ' +
      'and reported again at once, with no wait between the two: up to 6,000 answers in ten ' +
      'seconds, and a train that never moved again.',
    fix:
      'A standing train takes up any authority, since it is short of whatever is ahead of it. And ' +
      'a version already refused is refused again without a report, so the next renewal says so.',
    test: 'test/train/computer.test.ts',
  },
  {
    name: 'release-after-restart',
    mix: 'all',
    mode: 'contract',
    seed: 10,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 597.0 s to 1017.0 s, 420.0 s after a train last moved the timetable on: u1, u4 on it reached no call and didn't leave",
    faults: 54,
    shrunkTo: 1,
    runs: 135,
    line: 'eyJzZWVkIjoxMCwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjUwMzAwNSwiY3V0Ijoibm9kZS0xIiwibXMiOjc1Nzd9XSwidW50aWxNcyI6MTAxNzAwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6InRpbWV0YWJsZVJlY292ZXJzIiwibWVzc2FnZSI6IlRoZSByYWlsd2F5IHN0b29kIHN0aWxsIGZyb20gNTk3LjAgcyB0byAxMDE3LjAgcywgNDIwLjAgcyBhZnRlciBhIHRyYWluIGxhc3QgbW92ZWQgdGhlIHRpbWV0YWJsZSBvbjogdTEsIHU0IG9uIGl0IHJlYWNoZWQgbm8gY2FsbCBhbmQgZGlkbid0IGxlYXZlIn0sInNjZW5hcmlvVmVyc2lvbiI6IjA0MGQ0ZGMiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '040d4dc',
    wrong:
      'An area restarted, after a partition cut its node off, while a train ran out of the ' +
      'terminus through a route it had begun to release. The sections the train left while the ' +
      'area was down came back known clear from unknown, never from occupied, so none of them ' +
      'released, and the route stayed releasing for good. It held T_T4 and T_T5, the points ' +
      'with them, and the next trains stood at their signals.',
    fix:
      'A section that comes known clear from unknown, behind a train already releasing the ' +
      'route, releases as one that clears behind the train.',
    test: 'test/interlocking/release.test.ts',
  },
  {
    name: 'blank-cab',
    mix: 'all',
    mode: 'contract',
    seed: 48,
    invariant: 'noOverrun',
    message: 'Train u2 moved with no authority on its cab',
    faults: 52,
    shrunkTo: 2,
    runs: 285,
    line: 'eyJzZWVkIjo0OCwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjE3MDYwNywicGF1c2UiOiJub2RlLTMiLCJtcyI6MjAyMn0seyJhdCI6MTkwNTcwLCJsZWF2ZSI6Im5vZGUtMSIsInJlam9pbkFmdGVyTXMiOjI3ODJ9XSwidW50aWxNcyI6MTkxMjAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9PdmVycnVuIiwibWVzc2FnZSI6IlRyYWluIHUyIG1vdmVkIHdpdGggbm8gYXV0aG9yaXR5IG9uIGl0cyBjYWIifSwic2NlbmFyaW9WZXJzaW9uIjoiMDQwZDRkYyIsInZlcnNpb24iOiIxLjguMCJ9',
    code: '040d4dc',
    wrong:
      "A node left the cluster as u2 ran, and u2's computer started again on another. It " +
      "reported only to the area its head was in, which didn't know the train and answered with " +
      'no authority, and the computer drove the cab at 0 with nothing on the display, though ' +
      "the train was still running on the next area's authority.",
    fix:
      'A computer with no authority it holds, or past its deadline, drives nothing while its ' +
      'train moves, so the cab runs on under the display it shows and brakes by itself within ' +
      'its hold. Standing, it holds the train at 0 with nothing on the display.',
    test: 'test/train/computer.test.ts',
  },
  {
    name: 'repaired-track-circuit',
    mix: 'railway',
    mode: 'contract',
    seed: 1,
    invariant: 'noOverrun',
    message: 'Train u2 moved with no authority on its cab',
    faults: 19,
    shrunkTo: 4,
    runs: 24,
    line: 'eyJzZWVkIjoxLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MTkyNjYyLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdEZhaWxlZCIsIm1zIjoxMTQ1MzksImRhdGEiOnsic2VjdGlvbiI6IkxfVDkifX0seyJhdCI6MzA3MjAxLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdEZhaWxlZCIsIm1zIjoyNzQyNCwiZGF0YSI6eyJzZWN0aW9uIjoiTF9UNyJ9fSx7ImF0Ijo0MzI0OTcsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjgxMTQ4LCJkYXRhIjp7InNlY3Rpb24iOiJMX1QxMyJ9fSx7ImF0Ijo1MzQxODksIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjExODQxMywiZGF0YSI6eyJzZWN0aW9uIjoiSl9UMTYifX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9PdmVycnVuIiwibWVzc2FnZSI6IlRyYWluIHUyIG1vdmVkIHdpdGggbm8gYXV0aG9yaXR5IG9uIGl0cyBjYWIifSwic2NlbmFyaW9WZXJzaW9uIjoiMDQwZDRkYyIsInZlcnNpb24iOiIxLjguMCJ9',
    code: '040d4dc',
    wrong:
      "Found by T4's fail-safe test, with track circuits failing alone at ten times their rate " +
      "(milestone 4's open question 9), and shrunk outside the hunt, a fault at a time. J_T16's " +
      'track circuit failed to occupied after route J_S8-J_J7, its only section, to the edge of ' +
      'the layout, was set for ' +
      'u2. Repaired, it read clear, and the junction took that for u2 leaving the layout: it ' +
      'released the route ahead of u2, running at 20 m/s two sections short of it, and took its ' +
      'authority away.',
    fix:
      'The last section of a route to the edge releases on reading clear only once no train ' +
      "holding authority through the route still has a step behind it that isn't known clear.",
    test: 'test/interlocking/release.test.ts',
  },
  {
    name: 'stale-drives',
    mix: 'all',
    mode: 'contract',
    seed: 107,
    invariant: 'noOverrun',
    message: 'Train u2 passed the end of its authority, signal L_S6',
    faults: 45,
    shrunkTo: 7,
    runs: 501,
    line: 'eyJzZWVkIjoxMDcsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoxNjkxMjAsImtpbGwiOiJub2RlLTMiLCJyZXN0YXJ0QWZ0ZXJNcyI6NTI2OH0seyJhdCI6MjY1MDY0LCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjI4MTU4LCJkYXRhIjp7InRyYWluIjoxfX0seyJhdCI6MjgxMTIwLCJsZWF2ZSI6Im5vZGUtMSIsInJlam9pbkFmdGVyTXMiOjc4NDN9LHsiYXQiOjI4MzYxMSwicGF1c2UiOiJub2RlLTIiLCJtcyI6MTU4Nn0seyJhdCI6Mjg4OTYzLCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjgwNDEyLCJkYXRhIjp7InRyYWluIjo3fX0seyJhdCI6Mzk5MzUzLCJjdXQiOiJub2RlLTIiLCJtcyI6NjM1NX0seyJhdCI6NDAxOTA4LCJkaXNrIjoiZXJyb3IiLCJyYXRlIjowLjczLCJtcyI6NjQwMn1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9PdmVycnVuIiwibWVzc2FnZSI6IlRyYWluIHUyIHBhc3NlZCB0aGUgZW5kIG9mIGl0cyBhdXRob3JpdHksIHNpZ25hbCBMX1M2In0sInNjZW5hcmlvVmVyc2lvbiI6IjA0MGQ0ZGMiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '040d4dc',
    wrong:
      "u2's computer stopped and started again on another node as u2 ran at 18 m/s toward L_S6. " +
      'The cab fell to its hold, then two drives came in together and let it go, and the ' +
      "computer planned each drive as if the train were where the cab's last reading put it, " +
      'not where it had run on to since. u2 began braking too late, and passed L_S6 at 3.4 m/s.',
    fix:
      'Every drive names the reading it was planned from, and the cab ignores one from a ' +
      'reading its hold old or more. The computer plans on how far the train may have run since ' +
      'that reading.',
    test: 'test/plant/cab.test.ts',
  },
  {
    name: 'no-overlap-end',
    mix: 'all',
    mode: 'contract',
    seed: 1,
    invariant: 'noRunThrough',
    message: 'Train u1 ran through trailing points T_P2',
    faults: 44,
    shrunkTo: 1,
    runs: 151,
    line: 'eyJzZWVkIjoxLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NjE5NjAwLCJ3b3JsZCI6ImxhdGVCcmFraW5nIiwibXMiOjEyNjQ1LCJkYXRhIjp7InRyYWluIjowLCJleHRyYU0iOjE3MH19XSwidW50aWxNcyI6NjM4OTAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9SdW5UaHJvdWdoIiwibWVzc2FnZSI6IlRyYWluIHUxIHJhbiB0aHJvdWdoIHRyYWlsaW5nIHBvaW50cyBUX1AyIn0sInNjZW5hcmlvVmVyc2lvbiI6IjA0MGQ0ZGMiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '040d4dc',
    wrong:
      'u1 turned round at the terminus and registered at T_S3, 258 m back from it, braking late ' +
      "by 170 m. A registration's authority ends at its signal with no overlap locked beyond " +
      'it, but the computer braked toward it as toward any end, counting on an overlap to catch ' +
      'it. u1 ran past T_S3, and through T_P2, set against it for u4.',
    fix:
      'An authority says whether its end has an overlap locked beyond it. Toward an end with ' +
      "none, the computer plans as if braking late by the layout's shortest overlap, so a train " +
      'braking that late still stops at the end.',
    test: 'test/train/curve.test.ts',
  },
  {
    name: 'handoff-after-restart',
    mix: 'all',
    mode: 'contract',
    seed: 237,
    invariant: 'noOverrun',
    message: 'Train u1 passed the end of its authority, signal L_S7',
    faults: 45,
    shrunkTo: 1,
    runs: 123,
    line: 'eyJzZWVkIjoyMzcsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0Ijo2Mjk5NSwiZGlzayI6ImhhbmciLCJtcyI6Nzc1Mn1dLCJ1bnRpbE1zIjo3MjYwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vT3ZlcnJ1biIsIm1lc3NhZ2UiOiJUcmFpbiB1MSBwYXNzZWQgdGhlIGVuZCBvZiBpdHMgYXV0aG9yaXR5LCBzaWduYWwgTF9TNyJ9LCJzY2VuYXJpb1ZlcnNpb24iOiIwNDczOTI0IiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '0473924',
    wrong:
      'A disk hung for 7.8 s, and every area stopped and started again as u1 ran toward L_S7, ' +
      'the boundary from the junction into single. The junction came back asking single every ' +
      'half second to expect u1. Single had accepted u1 at L_S7 already, and extended its ' +
      "authority past it, so it no longer took the junction's train for the one it had " +
      "accepted, and never answered. u1 held only the junction's authority to L_S7, with no " +
      "acceptance, and from its speed couldn't stop: it passed L_S7.",
    fix:
      "A train the area knows, holding authority that runs on from the signal's berth, is the " +
      'train accepted there, and the area answers the neighbour as it does for one whose ' +
      'authority ends at the signal.',
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'ran-on-past',
    mix: 'all',
    mode: 'contract',
    seed: 385,
    invariant: 'noRoutesLeftLocked',
    message:
      'When the run ended, area single held the overlap of T_S5-L_S8 locked, for no working still running',
    faults: 50,
    shrunkTo: 4,
    runs: 349,
    line: 'eyJzZWVkIjozODUsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoyNjcwNjQsIndvcmxkIjoicG9pbnRzU3R1Y2siLCJtcyI6NjgzOTcsImRhdGEiOnsicG9pbnRzIjoiTF9QMiJ9fSx7ImF0IjozNjE0OTgsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6ODg1MDIsImRhdGEiOnsidHJhaW4iOjN9fSx7ImF0Ijo2ODI3MDIsImN1dCI6Im5vZGUtMSIsIm1zIjo3NjI3fSx7ImF0Ijo3MTYzMDQsImxlYXZlIjoibm9kZS0yIiwicmVqb2luQWZ0ZXJNcyI6MzY5NX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9Sb3V0ZXNMZWZ0TG9ja2VkIiwibWVzc2FnZSI6IldoZW4gdGhlIHJ1biBlbmRlZCwgYXJlYSBzaW5nbGUgaGVsZCB0aGUgb3ZlcmxhcCBvZiBUX1M1LUxfUzggbG9ja2VkLCBmb3Igbm8gd29ya2luZyBzdGlsbCBydW5uaW5nIn0sInNjZW5hcmlvVmVyc2lvbiI6IjU2M2Y2MTEiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '563f611',
    wrong:
      'The terminus was cut off for 7.6 s as u4 ran through route T_S5-L_S8 toward single. ' +
      "Started again, it saw the route's sections come known clear, never occupied, so none " +
      'released behind u4. u4 ran on into single and kept reporting to the terminus, whose ' +
      'authority for it ended at the boundary, L_S8, so the terminus kept renewing it, and held ' +
      "the route, and single held the route's overlap, for good.",
    fix:
      "A train whose own report puts its head in the next area's track, past the boundary its " +
      'authority ends at, with every section of that authority known clear, has left.',
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'unknown-at-exit',
    mix: 'all',
    mode: 'contract',
    seed: 295,
    invariant: 'noRoutesLeftLocked',
    message:
      'When the run ended, area single held L_S6-J_S10 releasing, for no working still running',
    faults: 49,
    shrunkTo: 2,
    runs: 106,
    line: 'eyJzZWVkIjoyOTUsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoyNjA4NjEsImtpbGwiOiJub2RlLTEiLCJyZXN0YXJ0QWZ0ZXJNcyI6NzA5MH0seyJhdCI6NDMxODc3LCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjU4ODEyLCJkYXRhIjp7InRyYWluIjo0fX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9Sb3V0ZXNMZWZ0TG9ja2VkIiwibWVzc2FnZSI6IldoZW4gdGhlIHJ1biBlbmRlZCwgYXJlYSBzaW5nbGUgaGVsZCBMX1M2LUpfUzEwIHJlbGVhc2luZywgZm9yIG5vIHdvcmtpbmcgc3RpbGwgcnVubmluZyJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI2MmFmMTVlIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '62af15e',
    wrong:
      "Shrunk outside the hunt, keeping only plans that ran clean with the fix: the hunt's own " +
      'shrink at 62af15e found a train standing inside a route instead (taken-up-in-route). ' +
      "u2's radio was cut as it drew up at J_S10, the boundary from single into the junction. " +
      "Its authority lapsed in both areas as it stood in L_T15, the last section of single's " +
      "route L_S6-J_S10. From then on single heard u2 only as a train it didn't know, and a " +
      "train it doesn't know standing there didn't let the route go, as one it knows does: the " +
      'route was held releasing for good.',
    fix:
      "A train the area doesn't know, standing in a boundary route's last section, lets the " +
      'route go as a train it knows does.',
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'taken-up-in-route',
    mix: 'all',
    mode: 'contract',
    seed: 94,
    invariant: 'noRoutesLeftLocked',
    message:
      'When the run ended, area junction held J_S1-J_S4 releasing, for no working still running',
    faults: 38,
    shrunkTo: 3,
    runs: 79,
    line: 'eyJzZWVkIjo5NCwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjEyMDMxLCJraWxsIjoibm9kZS0zIiwicmVzdGFydEFmdGVyTXMiOjE4MTh9LHsiYXQiOjEyMjE1NywibGVhdmUiOiJub2RlLTMiLCJyZWpvaW5BZnRlck1zIjo0OTIxfSx7ImF0IjoxNjI5NTIsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6NTYzODcsImRhdGEiOnsidHJhaW4iOjh9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub1JvdXRlc0xlZnRMb2NrZWQiLCJtZXNzYWdlIjoiV2hlbiB0aGUgcnVuIGVuZGVkLCBhcmVhIGp1bmN0aW9uIGhlbGQgSl9TMS1KX1M0IHJlbGVhc2luZywgZm9yIG5vIHdvcmtpbmcgc3RpbGwgcnVubmluZyJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI4M2UxZjQzIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '83e1f43',
    wrong:
      "Shrunk outside the hunt, keeping only plans that ran clean with the fix. b1's radio was " +
      'cut for 56 s just after the junction granted it route J_S1-J_S4. Its computer stopped it ' +
      'before its deadline, in J_T10, inside the route, and its authority lapsed. No berth or ' +
      'approach could register it again there, so it stood for good, and the junction held the ' +
      'route releasing behind a train it no longer knew.',
    fix:
      "A train the area doesn't know, standing in a section a route still holds, facing its " +
      'way, with every section ahead still locked and known clear and no other train holding ' +
      'the route, is given the rest of the route again (trainResumed).',
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'restart-before-release',
    mix: 'nodes',
    mode: 'contract',
    seed: 12,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 603.2 s to 1023.2 s, 420.0 s after a train last moved the timetable on: u1, u4 on it reached no call and didn't leave",
    faults: 50,
    shrunkTo: 3,
    runs: 296,
    line: 'eyJzZWVkIjoxMiwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjE4NjcwOCwiZGlzayI6ImVycm9yIiwicmF0ZSI6MC4zMiwibXMiOjEyNzV9LHsiYXQiOjMxMDA1OSwiY3V0Ijoibm9kZS0yIiwibXMiOjc3MX0seyJhdCI6NDUyMzAyLCJraWxsIjoibm9kZS0xIiwicmVzdGFydEFmdGVyTXMiOjF9XSwidW50aWxNcyI6MTAyMzIwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6InRpbWV0YWJsZVJlY292ZXJzIiwibWVzc2FnZSI6IlRoZSByYWlsd2F5IHN0b29kIHN0aWxsIGZyb20gNjAzLjIgcyB0byAxMDIzLjIgcywgNDIwLjAgcyBhZnRlciBhIHRyYWluIGxhc3QgbW92ZWQgdGhlIHRpbWV0YWJsZSBvbjogdTEsIHU0IG9uIGl0IHJlYWNoZWQgbm8gY2FsbCBhbmQgZGlkbid0IGxlYXZlIn0sInNjZW5hcmlvVmVyc2lvbiI6ImM2YjkxMGYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: 'c6b910f',
    wrong:
      'A node was killed and restarted at once as u1 ran from single into the terminus through ' +
      "T_S7-T_J6, on the tick its tail left T_T15, the route's first section, before any of the " +
      'route had released. Started again, the terminus saw T_T15 come known clear from unknown, ' +
      "which isn't proof the train left it, so nothing released: the route held all of its " +
      'sections behind u1 for good, and u4, waiting at T_S5 to go out onto the single line, ' +
      'never left.',
    fix:
      "A known train's report releases, in each route of its authority, the sections from the " +
      "front that come before its head and read known clear, while its head's section reads " +
      'occupied.',
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'platform-held',
    mix: 'network',
    mode: 'contract',
    seed: 63,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u4 on it reached no call and didn't leave",
    faults: 34,
    shrunkTo: 5,
    runs: 84,
    line: 'eyJzZWVkIjo2MywibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjE4MjkwMywid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6MTA4OTU5LCJkYXRhIjp7InRyYWluIjowLCJsb3NzIjowLjE3fX0seyJhdCI6MzM1OTUzLCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjo5MjIzNiwiZGF0YSI6eyJ0cmFpbiI6NiwibG9zcyI6MC43Mn19LHsiYXQiOjM2NzMwMSwid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6NjY5OTQsImRhdGEiOnsidHJhaW4iOjAsImxvc3MiOjAuNTZ9fSx7ImF0Ijo2MDYxMTUsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjEwMzkxMCwiZGF0YSI6eyJzZWN0aW9uIjoiVF9UMyJ9fSx7ImF0Ijo2MjE2MTYsIndvcmxkIjoicG9pbnRzVW5kZXRlY3RlZCIsIm1zIjo5ODM4NCwiZGF0YSI6eyJwb2ludHMiOiJUX1AzIn19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6InRpbWV0YWJsZVJlY292ZXJzIiwibWVzc2FnZSI6IlRoZSByYWlsd2F5IHN0b29kIHN0aWxsIGZyb20gNzIwLjAgcyB0byAxMTQwLjAgcywgNDIwLjAgcyBhZnRlciB0aGUgZmF1bHRzIGVuZGVkOiB1MSwgdTQgb24gaXQgcmVhY2hlZCBubyBjYWxsIGFuZCBkaWRuJ3QgbGVhdmUifSwic2NlbmFyaW9WZXJzaW9uIjoiZTZmMWVhZCIsInZlcnNpb24iOiIxLjguMCJ9',
    code: 'e6f1ead',
    wrong:
      "Shrunk outside the hunt, keeping only plans that ran clean with the fix. T_T3's track " +
      'circuit failed to occupied as u1 ran through it into the platform at buffers, holding ' +
      'the front of route T_S7-T_J6 while u1 ran on into T_T5. Repaired, T_T3 read clear with ' +
      'T_T4 clear too, which is how a flicker looks, so nothing released. By then u1 had turned ' +
      "round and registered at T_S3, holding none of the route, and standing there didn't let " +
      'the route go: it held T_T5 for good, and u4 never left the terminus.',
    fix:
      'In a route a train has entered, the front releases when it and every section after it up ' +
      'to an occupied one read known clear. A route to the end of the track goes once it holds ' +
      'only the section a train stands in, facing either way.',
    test: 'test/interlocking/release.test.ts',
  },
  {
    name: 'short-of-boundary',
    mix: 'all',
    mode: 'contract',
    seed: 35,
    invariant: 'noOverrun',
    message: 'Train u2 passed the end of its authority, signal J_S10',
    faults: 52,
    shrunkTo: 7,
    runs: 578,
    line: 'eyJzZWVkIjozNSwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjE5NDc1MywicGF1c2UiOiJub2RlLTEiLCJtcyI6Nzc0NH0seyJhdCI6MjA0MjY1LCJyZW9yZGVyIjoibm9kZS0xIiwid2luZG93TXMiOjcwLCJtcyI6MjQ2MX0seyJhdCI6MjYyNjIzLCJjdXQiOiJub2RlLTEiLCJtcyI6NDI5NX0seyJhdCI6NDA1OTcxLCJjdXQiOiJub2RlLTMiLCJtcyI6Mzg2OH0seyJhdCI6NDI5NzAxLCJjdXQiOiJub2RlLTIiLCJtcyI6NzkzNX0seyJhdCI6NDc1MTk4LCJsZWF2ZSI6Im5vZGUtMSIsInJlam9pbkFmdGVyTXMiOjU3ODV9LHsiYXQiOjQ3OTA4MSwiZGlzayI6ImVycm9yIiwicmF0ZSI6MC40NiwibXMiOjMwMzR9XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vT3ZlcnJ1biIsIm1lc3NhZ2UiOiJUcmFpbiB1MiBwYXNzZWQgdGhlIGVuZCBvZiBpdHMgYXV0aG9yaXR5LCBzaWduYWwgSl9TMTAifSwic2NlbmFyaW9WZXJzaW9uIjoiZTZmMWVhZCIsInZlcnNpb24iOiIxLjguMCJ9',
    code: 'e6f1ead',
    wrong:
      "Shrunk outside the hunt from the hunt's 20 faults, keeping only plans that ran clean " +
      "with the fix. The junction left the cluster for 5.8 s and came back, and u2's computer " +
      'started again on another node as u2 ran at 20 m/s toward J_S10, the boundary from single ' +
      "into the junction. It heard only single's authority, which ended at J_S10, and the " +
      "junction, whose authority u2 had been running on, was moving node again and didn't " +
      'answer for ten seconds. Braking for J_S10 from too close to stop, u2 passed it.',
    fix:
      "Short of a boundary it can't stop at, the computer drives nothing, so the cab brakes " +
      'under the display it shows, which the next area still holds. Told the next area has ' +
      'accepted the train, it reports every cycle until that area answers.',
    test: 'test/train/computer.test.ts',
  },
  {
    name: 'drive-before-turn',
    mix: 'heavy',
    mode: 'chaos',
    seed: 74,
    invariant: 'noUnsafeAuthority',
    message:
      "Train u1's cab shows authority to joint T_J6 across points T_P2, which lie against it",
    faults: 101,
    shrunkTo: 14,
    runs: 410,
    line: 'eyJzZWVkIjo3NCwibW9kZSI6ImNoYW9zIiwicGxhbiI6W3siYXQiOjI2NTQsImR1cGxpY2F0ZSI6Im5vZGUtMyIsInJhdGUiOjAuMjEsIm1zIjo3MDk1fSx7ImF0IjoyNjAwOCwid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6Njc5MzgsImRhdGEiOnsidHJhaW4iOjAsImxvc3MiOjAuMn19LHsiYXQiOjcwNTcxLCJraWxsIjoibm9kZS0yIiwicmVzdGFydEFmdGVyTXMiOjczNzl9LHsiYXQiOjEwMDk2NSwibGVhdmUiOiJub2RlLTEiLCJyZWpvaW5BZnRlck1zIjo1MzMzfSx7ImF0IjoxNDA4NDMsInBhdXNlIjoibm9kZS0xIiwibXMiOjIyOTN9LHsiYXQiOjE1ODE1MywicGF1c2UiOiJub2RlLTEiLCJtcyI6MTM0OH0seyJhdCI6MTU5NTAxLCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjoxMDQ4NDcsImRhdGEiOnsidHJhaW4iOjksImxvc3MiOjAuMTF9fSx7ImF0IjoyNDgzMjYsInBhdXNlIjoibm9kZS0yIiwibXMiOjc2MzB9LHsiYXQiOjI1NDE4MywianVtcCI6NTgxfSx7ImF0IjozMjg5OTAsImRyaWZ0Ijoibm9kZS0xIiwicHBtIjotMTAwNDYsIm1zIjo2NzcyfSx7ImF0IjozODEyMzksImRpc2siOiJsb3N0UmVwbGllcyIsInJhdGUiOjAuMTgsIm1zIjozMDUwfSx7ImF0Ijo1NDYxNDksInBhdXNlIjoibm9kZS0yIiwibXMiOjc4ODZ9LHsiYXQiOjYxNDMzNywia2lsbCI6Im5vZGUtMSIsInJlc3RhcnRBZnRlck1zIjoxNjIxfSx7ImF0Ijo2MjAyNzcsImRlbGF5Ijoibm9kZS0zIiwicGVlciI6InBsYW50IiwibGF0ZW5jeU1zIjpbMzAsMzgyXSwibXMiOjcxNzl9XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vVW5zYWZlQXV0aG9yaXR5IiwibWVzc2FnZSI6IlRyYWluIHUxJ3MgY2FiIHNob3dzIGF1dGhvcml0eSB0byBqb2ludCBUX0o2IGFjcm9zcyBwb2ludHMgVF9QMiwgd2hpY2ggbGllIGFnYWluc3QgaXQifSwic2NlbmFyaW9WZXJzaW9uIjoiMDliZGVlOCIsInZlcnNpb24iOiIxLjguMCJ9',
    code: '09bdee8',
    wrong:
      'Shrunk outside the hunt, keeping only plans that ran clean with the fix. u1 stood at the ' +
      'end of T_S7-T_J6 in the platform at buffers and turned round to leave. A drive its ' +
      'computer had planned from a reading 0.3 s before the turn came 0.4 s after it, held up in the ' +
      'network, and the cab showed its end of authority, T_J6, behind the train now, as if ' +
      'ahead, along points that lay against the way it faced.',
    fix: 'The cab ignores a drive from a reading taken before the train last changed ends.',
    test: 'test/plant/cab.test.ts',
  },
  {
    name: 'late-drive-hold',
    mix: 'all',
    mode: 'chaos',
    seed: 38,
    invariant: 'noOverrun',
    message: 'Train u2 passed the end of its authority, signal J_S10',
    faults: 56,
    shrunkTo: 12,
    runs: 171,
    line: 'eyJzZWVkIjozOCwibW9kZSI6ImNoYW9zIiwicGxhbiI6W3siYXQiOjUwOTkyLCJwYXVzZSI6Im5vZGUtMiIsIm1zIjo3MTY3fSx7ImF0Ijo1ODE1OSwiZHVwbGljYXRlIjoibm9kZS0xIiwicGVlciI6Im5vZGUtMyIsInJhdGUiOjAuMDksIm1zIjo3MzI2fSx7ImF0Ijo3NzY3NSwia2lsbCI6Im5vZGUtMyIsInJlc3RhcnRBZnRlck1zIjozMDMxfSx7ImF0IjoxMzE2ODYsImxlYXZlIjoibm9kZS0xIiwicmVqb2luQWZ0ZXJNcyI6NjQ5OH0seyJhdCI6MTQ2MTEzLCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjo0MDk3OSwiZGF0YSI6eyJ0cmFpbiI6NSwibG9zcyI6MC44NX19LHsiYXQiOjE1NTU0NSwibGVhdmUiOiJub2RlLTMiLCJyZWpvaW5BZnRlck1zIjo0MDM4fSx7ImF0IjoxNjgxNTgsInBhdXNlIjoibm9kZS0zIiwibXMiOjE2MTR9LHsiYXQiOjI2MTg1NCwid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6NjYxNjMsImRhdGEiOnsidHJhaW4iOjQsImxvc3MiOjAuNjl9fSx7ImF0IjozNTEzNjUsInBhcnRpdGlvbiI6W1sibm9kZS0xIiwicGxhbnQiXSxbIm5vZGUtMiIsIm5vZGUtMyJdXSwib25lV2F5Ijp0cnVlLCJtcyI6MjI5Mn0seyJhdCI6Mzk0MTUxLCJ3b3JsZCI6InBvaW50c1VuZGV0ZWN0ZWQiLCJtcyI6MTEyMDg2LCJkYXRhIjp7InBvaW50cyI6IkpfUDQifX0seyJhdCI6NDc4NzkxLCJkaXNrIjoiaGFuZyIsIm1zIjo3OTE1fSx7ImF0Ijo0OTc5NjcsImxlYXZlIjoibm9kZS0xIiwicmVqb2luQWZ0ZXJNcyI6NzM0Mn1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9PdmVycnVuIiwibWVzc2FnZSI6IlRyYWluIHUyIHBhc3NlZCB0aGUgZW5kIG9mIGl0cyBhdXRob3JpdHksIHNpZ25hbCBKX1MxMCJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI5OTFiMzc0IiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '991b374',
    wrong:
      'Shrunk outside the hunt, keeping only plans that ran clean with the fix. A disk hang ' +
      "held up u2's computer as u2 ran at 19 m/s toward J_S10, and its drive planned from the " +
      "reading at 485.0 s came at 486.7 s. The cab ran on at that drive's speed for a full 2 s " +
      "hold from when it came, 1.7 s further than the computer's curve allowed for, and braking " +
      'from there at its service rate, u2 passed J_S10 at 1 m/s.',
    fix:
      "The cab holds cabHoldMs after the reading a drive was planned from, as the computer's " +
      'curve assumes, not after the drive comes. It ignores a drive from a reading older than ' +
      'the last one it took.',
    test: 'test/plant/cab.test.ts',
  },
  {
    name: 'left-by-lapse',
    mix: 'heavy',
    mode: 'chaos',
    seed: 3,
    invariant: 'noRoutesLeftLocked',
    message:
      'When the run ended, area junction held J_S1-J_S4 releasing, for no working still running',
    faults: 96,
    shrunkTo: 10,
    runs: 206,
    line: 'eyJzZWVkIjozLCJtb2RlIjoiY2hhb3MiLCJwbGFuIjpbeyJhdCI6Mzg2NSwiZGVsYXkiOiJwbGFudCIsInBlZXIiOiJub2RlLTEiLCJsYXRlbmN5TXMiOls1Nyw4MF0sIm1zIjozNTY1fSx7ImF0Ijo0MDM2OSwid29ybGQiOiJyYWRpb0RlbGF5IiwibXMiOjM4MDU5LCJkYXRhIjp7InRyYWluIjo0LCJtYXhNcyI6NjE4N319LHsiYXQiOjc4NDI4LCJkZWxheSI6Im5vZGUtMyIsInBlZXIiOiJwbGFudCIsImxhdGVuY3lNcyI6Wzg0LDEzN10sIm1zIjo2NDQwfSx7ImF0Ijo5MTgzNywid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6MTEzODk4LCJkYXRhIjp7InRyYWluIjo3LCJsb3NzIjowLjMzfX0seyJhdCI6MTYzMTYwLCJkZWxheSI6Im5vZGUtMSIsImxhdGVuY3lNcyI6WzQ3LDM5N10sIm1zIjo0NzY0fSx7ImF0IjoxODUwMTIsImR1cGxpY2F0ZSI6InBsYW50IiwicmF0ZSI6MC4xNywibXMiOjY1NjV9LHsiYXQiOjIwNDcwNCwia2lsbCI6Im5vZGUtMyIsInJlc3RhcnRBZnRlck1zIjo3Mzc1fSx7ImF0IjoyMTg2MDMsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjExODU0NSwiZGF0YSI6eyJ0cmFpbiI6NCwibG9zcyI6MC45fX0seyJhdCI6MjIwMTE5LCJsZWF2ZSI6Im5vZGUtMyIsInJlam9pbkFmdGVyTXMiOjI5Njd9LHsiYXQiOjMzMzI2MSwid29ybGQiOiJsYXRlQnJha2luZyIsIm1zIjoxMTMyNTksImRhdGEiOnsidHJhaW4iOjgsImV4dHJhTSI6OTJ9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub1JvdXRlc0xlZnRMb2NrZWQiLCJtZXNzYWdlIjoiV2hlbiB0aGUgcnVuIGVuZGVkLCBhcmVhIGp1bmN0aW9uIGhlbGQgSl9TMS1KX1M0IHJlbGVhc2luZywgZm9yIG5vIHdvcmtpbmcgc3RpbGwgcnVubmluZyJ9LCJzY2VuYXJpb1ZlcnNpb24iOiJjNjAyODZhIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: 'c60286a',
    wrong:
      'Shrunk outside the hunt, keeping only plans that ran clean with the fix. b1 had ' +
      'authority to the edge of the railway, so its working 1B01 was leaving, when its radio ' +
      'began losing nine messages in ten, still short of J_S4. Its authority lapsed, every area ' +
      'let it go, and the dispatcher ended 1B01 as if b1 had left. Taken up again 40 s later, ' +
      'b1 ran to J_S4 and stood there for good, J_S1-J_S4 still held: no working of its asked ' +
      'for J_S4-J_J15.',
    fix:
      'A leaving working that ended is leaving again once an area knows its train again, and ' +
      'the dispatcher sets the routes it still needs.',
    test: 'test/dispatcher/stranded.test.ts',
  },
  {
    name: 'set-for-lapsed',
    mix: 'nodes',
    mode: 'contract',
    seed: 38,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u2, u4 on it reached no call and didn't leave",
    faults: 38,
    shrunkTo: 3,
    runs: 79,
    line: 'eyJzZWVkIjozOCwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjEwMjY5LCJ3b3JsZCI6ImxhdGVCcmFraW5nIiwibXMiOjEwNDExMCwiZGF0YSI6eyJ0cmFpbiI6MSwiZXh0cmFNIjoxNDB9fSx7ImF0IjoyMzA4NDcsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6ODQ2NDEsImRhdGEiOnsidHJhaW4iOjR9fSx7ImF0Ijo2NTY5ODIsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjYzMDE4LCJkYXRhIjp7InRyYWluIjo0LCJsb3NzIjowLjE5fX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA3MjAuMCBzIHRvIDExNDAuMCBzLCA0MjAuMCBzIGFmdGVyIHRoZSBmYXVsdHMgZW5kZWQ6IHUxLCB1MiwgdTQgb24gaXQgcmVhY2hlZCBubyBjYWxsIGFuZCBkaWRuJ3QgbGVhdmUifSwic2NlbmFyaW9WZXJzaW9uIjoiZTkxMWI0ZCIsInZlcnNpb24iOiIxLjguMCJ9',
    code: 'e911b4d',
    wrong:
      'Shrunk outside the hunt, keeping only plans that ran clean with the fix. L_S8-L_S2 was ' +
      "set for u2 at 188 s, and its signal hadn't cleared when u2's radio was cut and its " +
      "authority lapsed. u2 registered again at L_S2 and ran into the route's sections, so the " +
      "route could neither clear nor release. It refused u2's next route, L_S2-L_S6, on every " +
      'poll, and u1 and u4 waited behind u2 for good.',
    fix:
      "The dispatcher cancels a set route that no train's authority in any area ends at the " +
      'entrance of, once every area has answered: it sets a route only for a train whose ' +
      'authority ends there.',
    test: 'test/dispatcher/stranded.test.ts',
  },
  {
    name: 'unheard-at-boundary',
    mix: 'all',
    mode: 'contract',
    seed: 7,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u2, u4 on it reached no call and didn't leave",
    faults: 47,
    shrunkTo: 3,
    runs: 97,
    line: 'eyJzZWVkIjo3LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MTU3MDUwLCJkaXNrIjoiZXJyb3IiLCJyYXRlIjowLjk3LCJtcyI6NjA1OH0seyJhdCI6MTU4NzY3LCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjc4NTEzLCJkYXRhIjp7InRyYWluIjoyfX0seyJhdCI6Njk2OTEzLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdEZhaWxlZCIsIm1zIjoyMzA4NywiZGF0YSI6eyJzZWN0aW9uIjoiSl9UMTQifX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA3MjAuMCBzIHRvIDExNDAuMCBzLCA0MjAuMCBzIGFmdGVyIHRoZSBmYXVsdHMgZW5kZWQ6IHUxLCB1MiwgdTQgb24gaXQgcmVhY2hlZCBubyBjYWxsIGFuZCBkaWRuJ3QgbGVhdmUifSwic2NlbmFyaW9WZXJzaW9uIjoiYWIwOTQ1NiIsInZlcnNpb24iOiIxLjguMCJ9',
    code: 'ab09456',
    wrong:
      'Shrunk outside the hunt, keeping only plans that ran clean with the fix. u2 stood at ' +
      'L_S8, the boundary from the terminus into the single line, when its radio was cut, and ' +
      'its authority lapsed in both areas. With its radio back, its computer reported only to ' +
      'the terminus, whose track it stood in. The terminus answered that its authority had ' +
      "lapsed, and can't register it at the single line's signal, so nobody took u2 up again, " +
      'and u1 and u4 waited behind it for good.',
    fix:
      'The computer also reports to the area whose signal its head stands at the berth of, ' +
      'which registers it there.',
    test: 'test/train/computer.test.ts',
  },
  {
    name: 'due-behind',
    mix: 'all',
    mode: 'contract',
    seed: 923,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u4 on it reached no call and didn't leave",
    faults: 46,
    shrunkTo: 4,
    runs: 95,
    line: 'eyJzZWVkIjo5MjMsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjozOTIxODYsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6NDczMDYsImRhdGEiOnsidHJhaW4iOjl9fSx7ImF0Ijo0Mzk0OTIsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6NjYyMjksImRhdGEiOnsidHJhaW4iOjZ9fSx7ImF0Ijo0NDg5MzQsImN1dCI6Im5vZGUtMiIsIm1zIjo3NjY1fSx7ImF0Ijo2ODc1OTUsIndvcmxkIjoicmFkaW9EZWxheSIsIm1zIjozMjQwNSwiZGF0YSI6eyJ0cmFpbiI6MiwibWF4TXMiOjk1OTV9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJ0aW1ldGFibGVSZWNvdmVycyIsIm1lc3NhZ2UiOiJUaGUgcmFpbHdheSBzdG9vZCBzdGlsbCBmcm9tIDcyMC4wIHMgdG8gMTE0MC4wIHMsIDQyMC4wIHMgYWZ0ZXIgdGhlIGZhdWx0cyBlbmRlZDogdTEsIHU0IG9uIGl0IHJlYWNoZWQgbm8gY2FsbCBhbmQgZGlkbid0IGxlYXZlIn0sInNjZW5hcmlvVmVyc2lvbiI6IjAwMDljYTQiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '0009ca4',
    wrong:
      "Shrunk outside the hunt, keeping only plans that ran clean with the fix. u1's radio was " +
      'cut twice in a row as it ran into the terminus on T_S7-T_J6, and its computer stopped it ' +
      'with its head past T_S7 and its tail still on the single line. The terminus let its ' +
      'authority lapse. The single line, still holding u1 by its tail, asked the terminus to ' +
      'expect it at T_S7, so the terminus knew u1 only as due at a signal behind it, and gave ' +
      'it nothing more. u1 stood there for good, and u4 waited behind it.',
    fix:
      "A train an area knows only as due at a route's entrance, holding no route, that stands " +
      'inside the route it has entered, is taken up again there, with the rest of the route.',
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'front-failed',
    mix: 'nodes',
    mode: 'contract',
    seed: 191,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 714.5 s to 1134.5 s, 420.0 s after the faults ended: u1, u4 on it reached no call and didn't leave",
    faults: 35,
    shrunkTo: 6,
    runs: 73,
    line: 'eyJzZWVkIjoxOTEsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoxODU0Miwid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo2MTQyMiwiZGF0YSI6eyJ0cmFpbiI6MH19LHsiYXQiOjU2MDAyLCJwYXVzZSI6Im5vZGUtMiIsIm1zIjo2OTQ4fSx7ImF0Ijo3OTk2NCwia2lsbCI6Im5vZGUtMiIsInJlc3RhcnRBZnRlck1zIjo0MDUwfSx7ImF0Ijo0OTg2MDUsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjk3Njg1LCJkYXRhIjp7InNlY3Rpb24iOiJUX1QxNSJ9fSx7ImF0Ijo1OTYyOTAsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6Nzc3NjEsImRhdGEiOnsidHJhaW4iOjZ9fSx7ImF0Ijo3MDg3MzUsImRpc2siOiJoYW5nIiwibXMiOjU3NjJ9XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6InRpbWV0YWJsZVJlY292ZXJzIiwibWVzc2FnZSI6IlRoZSByYWlsd2F5IHN0b29kIHN0aWxsIGZyb20gNzE0LjUgcyB0byAxMTM0LjUgcywgNDIwLjAgcyBhZnRlciB0aGUgZmF1bHRzIGVuZGVkOiB1MSwgdTQgb24gaXQgcmVhY2hlZCBubyBjYWxsIGFuZCBkaWRuJ3QgbGVhdmUifSwic2NlbmFyaW9WZXJzaW9uIjoiNDFiYjgxYiIsInZlcnNpb24iOiIxLjguMCJ9',
    code: '41bb81b',
    wrong:
      "Shrunk outside the hunt, keeping only plans that ran clean with the fix. T_T15's track " +
      'circuit failed to occupied as u1 ran into the terminus on T_S7-T_J6, to the platform at ' +
      "buffers. T_T15 is the route's first section, so nothing released behind u1. Repaired, it " +
      "read clear with u1 standing in T_T5, but u1's radio had been cut, its authority lapsed, " +
      'and it registered again at T_S3, facing out, holding none of the route. The route held ' +
      'every section for good, and u1 and u4 waited.',
    fix:
      "A train standing in a route's last section lets the route go once every section before " +
      'it reads known clear, with no other train holding authority through it, not only once ' +
      "they've released.",
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'edge-let-go',
    mix: 'heavy',
    mode: 'chaos',
    seed: 594,
    invariant: 'noRoutesLeftLocked',
    message:
      'When the run ended, area junction held J_S1-J_S4 releasing, for no working still running',
    faults: 80,
    shrunkTo: 10,
    runs: 175,
    line: 'eyJzZWVkIjo1OTQsIm1vZGUiOiJjaGFvcyIsInBsYW4iOlt7ImF0Ijo2MTQwLCJwYXVzZSI6Im5vZGUtMyIsIm1zIjoyNjI4fSx7ImF0IjoxNjQ4NCwid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6OTIxODksImRhdGEiOnsidHJhaW4iOjksImxvc3MiOjAuNjl9fSx7ImF0IjoxNzg3NCwiZGlzayI6InNsb3ciLCJsYXRlbmN5TXMiOlsyODEsMTA4NF0sIm1zIjo0MDY0fSx7ImF0IjoyNDA1Mywid29ybGQiOiJyYWRpb0RlbGF5IiwibXMiOjExMzcxNywiZGF0YSI6eyJ0cmFpbiI6NSwibWF4TXMiOjQwNTV9fSx7ImF0Ijo0MDU3MCwiZGlzayI6ImVycm9yIiwicmF0ZSI6MC4xMywibXMiOjIzMTR9LHsiYXQiOjQyODg0LCJraWxsIjoibm9kZS0zIiwicmVzdGFydEFmdGVyTXMiOjMyNjV9LHsiYXQiOjQ2MTQ5LCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjoxMDY3NjAsImRhdGEiOnsidHJhaW4iOjQsImxvc3MiOjAuNzZ9fSx7ImF0IjoxODk3NTcsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjExMjgxMCwiZGF0YSI6eyJ0cmFpbiI6OCwibG9zcyI6MC42Mn19LHsiYXQiOjE5NTQyMiwia2lsbCI6Im5vZGUtMyIsInJlc3RhcnRBZnRlck1zIjo3NjY3fSx7ImF0IjoyMDMwODksIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjYzMDE5LCJkYXRhIjp7InRyYWluIjo4LCJsb3NzIjowLjUzfX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9Sb3V0ZXNMZWZ0TG9ja2VkIiwibWVzc2FnZSI6IldoZW4gdGhlIHJ1biBlbmRlZCwgYXJlYSBqdW5jdGlvbiBoZWxkIEpfUzEtSl9TNCByZWxlYXNpbmcsIGZvciBubyB3b3JraW5nIHN0aWxsIHJ1bm5pbmcifSwic2NlbmFyaW9WZXJzaW9uIjoiMTJjMzY2MCIsInZlcnNpb24iOiIxLjguMCJ9',
    code: '12c3660',
    wrong:
      "Shrunk outside the hunt, keeping only plans that ran clean with the fix. b1's computer " +
      'was killed and started again as b1 ran on J_S4-J_J15, off the edge of the railway, under ' +
      "a long radio loss. No authority reached it, so it never drove again, and the cab's hold " +
      "stopped b1 just inside J_T10, its tail still in J_T9. Standing in the route's last " +
      "section let the route go, so once b1's authority lapsed nothing could take it up again, " +
      'and it held J_S1-J_S4 by its tail for good.',
    fix:
      'A route off the edge of the railway is never let go by a train standing in it: only a ' +
      'route to buffers or to an exit signal is. Taken up again inside the route, the train ' +
      'runs on off the railway.',
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'two-failed',
    mix: 'railway',
    mode: 'contract',
    seed: 851,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u4 on it reached no call and didn't leave",
    faults: 28,
    shrunkTo: 5,
    runs: 59,
    line: 'eyJzZWVkIjo4NTEsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoxMTg2Nywid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo0Nzc2NCwiZGF0YSI6eyJ0cmFpbiI6Nn19LHsiYXQiOjUwNzkwLCJ3b3JsZCI6InJhZGlvRGVsYXkiLCJtcyI6MjM4MzgsImRhdGEiOnsidHJhaW4iOjMsIm1heE1zIjo5ODE4fX0seyJhdCI6MjI0NDYwLCJ3b3JsZCI6InBvaW50c1VuZGV0ZWN0ZWQiLCJtcyI6NDk5NjQsImRhdGEiOnsicG9pbnRzIjoiTF9QMiJ9fSx7ImF0Ijo2MzY4MzgsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjgzMTYyLCJkYXRhIjp7InNlY3Rpb24iOiJMX1Q4In19LHsiYXQiOjY3NzA3NCwid29ybGQiOiJ0cmFja0NpcmN1aXRGYWlsZWQiLCJtcyI6MzcyODYsImRhdGEiOnsic2VjdGlvbiI6IkxfVDkifX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA3MjAuMCBzIHRvIDExNDAuMCBzLCA0MjAuMCBzIGFmdGVyIHRoZSBmYXVsdHMgZW5kZWQ6IHUxLCB1NCBvbiBpdCByZWFjaGVkIG5vIGNhbGwgYW5kIGRpZG4ndCBsZWF2ZSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI5ZjY0YzEwIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '9f64c10',
    wrong:
      "Shrunk outside the hunt, keeping only plans that ran clean with the fix. L_T8's track " +
      "circuit failed to occupied, then L_T9's, as u4 ran from the terminus toward them on " +
      "L_S8-L_S2. When L_T9's was repaired, it went from occupied to clear with L_T8 occupied, " +
      'as a train leaving it would, and the single line released it while u4, still in the ' +
      "terminus's T_T16, held authority through it. u4 came to a stand just inside L_T9, a " +
      'section no longer in its authority, and stayed there, and u1 waited.',
    fix:
      'No section releases while a train holding authority through its route still has a step ' +
      "behind it that isn't known clear, or last reported its head in a neighbour's track, off " +
      'its steps.',
    test: 'test/interlocking/release.test.ts',
  },
  {
    name: 'gap-behind',
    mix: 'network',
    mode: 'contract',
    seed: 483,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: b1, u1, u2, u4 on it reached no call and didn't leave",
    faults: 37,
    shrunkTo: 4,
    runs: 77,
    line: 'eyJzZWVkIjo0ODMsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoyMjQxLCJ3b3JsZCI6InBvaW50c1VuZGV0ZWN0ZWQiLCJtcyI6ODE5NDQsImRhdGEiOnsicG9pbnRzIjoiSl9QMyJ9fSx7ImF0Ijo4NDE4NSwicGFydGl0aW9uIjpbWyJub2RlLTEiLCJub2RlLTIiLCJwbGFudCJdLFsibm9kZS0zIl1dLCJtcyI6NzE2MX0seyJhdCI6OTEzNDYsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6NTA0NDgsImRhdGEiOnsidHJhaW4iOjV9fSx7ImF0Ijo2NzIxNzIsIndvcmxkIjoicmFkaW9EZWxheSIsIm1zIjo0NzgyOCwiZGF0YSI6eyJ0cmFpbiI6MywibWF4TXMiOjk2NjV9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJ0aW1ldGFibGVSZWNvdmVycyIsIm1lc3NhZ2UiOiJUaGUgcmFpbHdheSBzdG9vZCBzdGlsbCBmcm9tIDcyMC4wIHMgdG8gMTE0MC4wIHMsIDQyMC4wIHMgYWZ0ZXIgdGhlIGZhdWx0cyBlbmRlZDogYjEsIHUxLCB1MiwgdTQgb24gaXQgcmVhY2hlZCBubyBjYWxsIGFuZCBkaWRuJ3QgbGVhdmUifSwic2NlbmFyaW9WZXJzaW9uIjoiODQxMWVkMiIsInZlcnNpb24iOiIxLjguMCJ9',
    code: '8411ed2',
    wrong:
      "Shrunk outside the hunt, keeping only plans that ran clean with the fix. u1's radio was " +
      'cut as it stood at J_S2, and the junction let its authority lapse and cancelled ' +
      'J_S2-L_S7. u1 registered again at J_S2, but the single line kept the authority it had ' +
      'already given u1 beyond L_S7, to L_S3. Going by the furthest end, the dispatcher looked ' +
      'only past L_S3, and never asked for J_S2-L_S7 again, so u1 stood for good, and every ' +
      'other train waited.',
    fix:
      "A train standing at the berth of a signal an area's authority ends at, with that " +
      "signal's route unset, gets that route asked for first.",
    test: 'test/dispatcher/stranded.test.ts',
  },
  {
    name: 'radio-unsubscribed',
    mix: 'network',
    mode: 'chaos',
    seed: 927,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u2, u4 on it reached no call and didn't leave",
    faults: 42,
    shrunkTo: 2,
    runs: 87,
    line: 'eyJzZWVkIjo5MjcsIm1vZGUiOiJjaGFvcyIsInBsYW4iOlt7ImF0IjozOTA5LCJsb3NlIjoicGxhbnQiLCJwZWVyIjoibm9kZS0xIiwicmF0ZSI6MC4yMywibXMiOjYyOTZ9LHsiYXQiOjY2OTU5NCwid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo1MDQwNiwiZGF0YSI6eyJ0cmFpbiI6Nn19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6InRpbWV0YWJsZVJlY292ZXJzIiwibWVzc2FnZSI6IlRoZSByYWlsd2F5IHN0b29kIHN0aWxsIGZyb20gNzIwLjAgcyB0byAxMTQwLjAgcywgNDIwLjAgcyBhZnRlciB0aGUgZmF1bHRzIGVuZGVkOiB1MSwgdTIsIHU0IG9uIGl0IHJlYWNoZWQgbm8gY2FsbCBhbmQgZGlkbid0IGxlYXZlIn0sInNjZW5hcmlvVmVyc2lvbiI6IjI4ZjY4NGIiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '28f684b',
    wrong:
      'Shrunk outside the hunt, keeping only plans that ran clean with the fix. A fault ' +
      "dropping messages between node-1 and the plant's member lost u2's computer's subscribe " +
      'to its radio, 5 s into the run. Its subscribe to its cab got through, and the cab kept ' +
      'talking, so the computer never subscribed again, and no answer reached it all run. u2 ' +
      'never drove, and u1 and u4 waited for it.',
    fix: 'The computer subscribes to its radio again once two renewals have gone unanswered.',
    test: 'test/train/computer.test.ts',
  },
  {
    name: 'due-at-berth',
    mix: 'heavy',
    mode: 'chaos',
    seed: 768,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: b1, u1, u2, u4 on it reached no call and didn't leave",
    faults: 81,
    shrunkTo: 5,
    runs: 165,
    line: 'eyJzZWVkIjo3NjgsIm1vZGUiOiJjaGFvcyIsInBsYW4iOlt7ImF0IjozMjkwMiwid29ybGQiOiJwb2ludHNVbmRldGVjdGVkIiwibXMiOjI3NDE5LCJkYXRhIjp7InBvaW50cyI6IlRfUDYifX0seyJhdCI6NzQ5MTAsInBhdXNlIjoibm9kZS0xIiwibXMiOjY2ODB9LHsiYXQiOjgxNTkwLCJkaXNrIjoibG9zdFJlcGxpZXMiLCJub2RlIjoibm9kZS0xIiwicmF0ZSI6MC40MSwibXMiOjI5MjV9LHsiYXQiOjgzNzE0LCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjc2NDA1LCJkYXRhIjp7InRyYWluIjoyfX0seyJhdCI6Njk2NzM2LCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjoyMzI2NCwiZGF0YSI6eyJ0cmFpbiI6MywibG9zcyI6MC42Nn19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6InRpbWV0YWJsZVJlY292ZXJzIiwibWVzc2FnZSI6IlRoZSByYWlsd2F5IHN0b29kIHN0aWxsIGZyb20gNzIwLjAgcyB0byAxMTQwLjAgcywgNDIwLjAgcyBhZnRlciB0aGUgZmF1bHRzIGVuZGVkOiBiMSwgdTEsIHUyLCB1NCBvbiBpdCByZWFjaGVkIG5vIGNhbGwgYW5kIGRpZG4ndCBsZWF2ZSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiIwZjAxNDQ4IiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '0f01448',
    wrong:
      "Shrunk outside the hunt, keeping only plans that ran clean with the fix. u1's radio was " +
      'cut as it stood at L_S1, at the end of L_S7-L_S1, and the single line let its authority ' +
      'lapse. The junction, still holding u1, asked the single line to expect it at L_S7 again, ' +
      'so the single line knew u1 only as due at a signal behind it. A train the area knows ' +
      "doesn't register at a berth, so u1 couldn't register at L_S1, and stood there for good, " +
      'and every other train waited.',
    fix:
      'A train an area knows only as due at a signal, holding no route, registers at the berth ' +
      "of another of the area's signals it stands still at.",
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'handed-behind',
    mix: 'heavy',
    mode: 'contract',
    seed: 663,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u2, u4 on it reached no call and didn't leave",
    faults: 68,
    shrunkTo: 6,
    runs: 501,
    line: 'eyJzZWVkIjo2NjMsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoyODYxMiwicGF1c2UiOiJub2RlLTMiLCJtcyI6NTgyMX0seyJhdCI6NDEwMDAsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjEwMjM5MCwiZGF0YSI6eyJzZWN0aW9uIjoiSl9UMiJ9fSx7ImF0IjoyNzgwMjUsImRpc2siOiJlcnJvciIsInJhdGUiOjAuOSwibXMiOjI4OTB9LHsiYXQiOjI3OTMwMCwicGFydGl0aW9uIjpbWyJub2RlLTEiXSxbIm5vZGUtMiIsIm5vZGUtMyIsInBsYW50Il1dLCJtcyI6NjkxMn0seyJhdCI6Mjg3MzM0LCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjgzNjc5LCJkYXRhIjp7InRyYWluIjo5fX0seyJhdCI6NzE4NjE5LCJkaXNrIjoibG9zdFJlcGxpZXMiLCJyYXRlIjowLjQzLCJtcyI6MTM4MH1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA3MjAuMCBzIHRvIDExNDAuMCBzLCA0MjAuMCBzIGFmdGVyIHRoZSBmYXVsdHMgZW5kZWQ6IHUxLCB1MiwgdTQgb24gaXQgcmVhY2hlZCBubyBjYWxsIGFuZCBkaWRuJ3QgbGVhdmUifSwic2NlbmFyaW9WZXJzaW9uIjoiMjJkYzhjMSIsInZlcnNpb24iOiIxLjguMCJ9',
    code: '22dc8c1',
    wrong:
      "Found by the second run of round 1, with every earlier fix in. The single line let u1's " +
      "authority lapse under a radio cut as it stood at L_S3. The junction, which J_T2's failed " +
      'track circuit had kept from seeing u1 leave, asked the single line to expect it at L_S7 ' +
      'again, and the single line gave u1 L_S7-L_S1, a route behind it. Holding a route, u1 ' +
      "couldn't register at L_S3, and stood there for good, and every other train waited.",
    fix:
      "A train handed on, every authority it holds starting in the neighbour's track, that " +
      "stands still at another of the area's berths off every step of them registers there.",
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'overran-in-route',
    mix: 'network',
    mode: 'contract',
    seed: 7539,
    invariant: 'noRoutesLeftLocked',
    message:
      'When the run ended, area single held L_S6-J_S10 releasing, for no working still running',
    faults: 37,
    shrunkTo: 4,
    runs: 354,
    line: 'eyJzZWVkIjo3NTM5LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NDA1MjAwLCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjcyNjExLCJkYXRhIjp7InRyYWluIjo3fX0seyJhdCI6NDgwMzAwLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdEZhaWxlZCIsIm1zIjo0MTI1NCwiZGF0YSI6eyJzZWN0aW9uIjoiSl9UMiJ9fSx7ImF0Ijo1MTgzMDAsIndvcmxkIjoibGF0ZUJyYWtpbmciLCJtcyI6MjcxNDMsImRhdGEiOnsidHJhaW4iOjEsImV4dHJhTSI6Njl9fSx7ImF0Ijo2NDMwMzQsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6NzY5NjUsImRhdGEiOnsidHJhaW4iOjR9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub1JvdXRlc0xlZnRMb2NrZWQiLCJtZXNzYWdlIjoiV2hlbiB0aGUgcnVuIGVuZGVkLCBhcmVhIHNpbmdsZSBoZWxkIExfUzYtSl9TMTAgcmVsZWFzaW5nLCBmb3Igbm8gd29ya2luZyBzdGlsbCBydW5uaW5nIn0sInNjZW5hcmlvVmVyc2lvbiI6ImRmMjU1NzkiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: 'df25579',
    wrong:
      "u2's late braking, by 69 m, carried it past J_S10, the end of its authority, as it left " +
      'the single line for the junction. It stood with its head in J_T5 and its tail in L_T13, ' +
      "the last section of single's route L_S6-J_S10, which single rightly kept locked under " +
      "it. A radio cut let u2's authority lapse in both areas, the dispatcher ended its " +
      'working, and no area could take up a train that overran, so the invariant found the ' +
      'route held for no working still running.',
    fix:
      'No change to the railway: a route held under a train that overran, standing in it until ' +
      'a signaller sends it on, is expected, as its standstill already was.',
    test: 'test/rehearsal/liveness.test.ts',
  },
  {
    name: 'ran-into-cancelled',
    mix: 'network',
    mode: 'chaos',
    seed: 5925,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 549.8 s to 969.8 s, 420.0 s after a train last moved the timetable on: u1, u4 on it reached no call and didn't leave",
    faults: 39,
    shrunkTo: 3,
    runs: 216,
    line: 'eyJzZWVkIjo1OTI1LCJtb2RlIjoiY2hhb3MiLCJwbGFuIjpbeyJhdCI6Mjc4OTIyLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdEZhaWxlZCIsIm1zIjoxMTEwNzgsImRhdGEiOnsic2VjdGlvbiI6IlRfVDE2In19LHsiYXQiOjQyNTIwMCwid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo4NTM2MiwiZGF0YSI6eyJ0cmFpbiI6MH19LHsiYXQiOjQ0NzEwMCwid29ybGQiOiJsYXRlQnJha2luZyIsIm1zIjo4NTc3MywiZGF0YSI6eyJ0cmFpbiI6MCwiZXh0cmFNIjoxOTR9fV0sInVudGlsTXMiOjk2OTgwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6InRpbWV0YWJsZVJlY292ZXJzIiwibWVzc2FnZSI6IlRoZSByYWlsd2F5IHN0b29kIHN0aWxsIGZyb20gNTQ5LjggcyB0byA5NjkuOCBzLCA0MjAuMCBzIGFmdGVyIGEgdHJhaW4gbGFzdCBtb3ZlZCB0aGUgdGltZXRhYmxlIG9uOiB1MSwgdTQgb24gaXQgcmVhY2hlZCBubyBjYWxsIGFuZCBkaWRuJ3QgbGVhdmUifSwic2NlbmFyaW9WZXJzaW9uIjoiZGYyNTU3OSIsInZlcnNpb24iOiIxLjguMCJ9',
    code: 'df25579',
    wrong:
      "u1's radio was cut as it ran toward T_S7, and both areas let its authority lapse while " +
      'it was still on the approach, so the terminus cancelled T_S7-T_J6 under approach ' +
      'locking. Braking late, by 194 m, u1 ran on past T_S7 into T_T15 on the authority its cab ' +
      'still showed, and stood there with its tail in L_T9. The terminus took up only a train ' +
      'standing in a route releasing, so nothing took u1 up, and with u1 across the boundary u4 ' +
      'never got the single line.',
    fix:
      "A train the area doesn't know, standing in a route approach locked behind it, facing its " +
      'way, with every section ahead still locked and known clear, is taken up again as in one ' +
      'releasing, and the route releases behind it from then on.',
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'edge-standing',
    mix: 'lies',
    mode: 'contract',
    seed: 78,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 3.0 s on, that J_T10's track circuit read clear over b1",
    faults: 31,
    shrunkTo: 4,
    runs: 501,
    line: 'eyJzZWVkIjo3OCwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjkwMDAsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6MTQ2MzIsImRhdGEiOnsic2VjdGlvbiI6IkpfVDUiLCJvZmZzZXQiOjY2fX0seyJhdCI6ODQ4MDAsInBhcnRpdGlvbiI6W1sibm9kZS0xIl0sWyJub2RlLTIiLCJub2RlLTMiLCJwbGFudCJdXSwibXMiOjMyNDl9LHsiYXQiOjIyMTAwMCwid29ybGQiOiJheGxlQ291bnRlckRpc3R1cmJlZCIsIm1zIjo2MjY1MiwiZGF0YSI6eyJzZWN0aW9uIjoiTF9UMTUifX0seyJhdCI6MzQ3NzAwLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjMxMDksImRhdGEiOnsic2VjdGlvbiI6IkpfVDEwIn19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEganVuY3Rpb24gZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgSl9UMTAncyB0cmFjayBjaXJjdWl0IHJlYWQgY2xlYXIgb3ZlciBiMSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiIzNzAxZTRiIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '3701e4b',
    wrong:
      'b1 ran up into J_T10, the edge section its authority ran off the layout by, and ' +
      "J_T10's track circuit lay clear under it 3 s before its tail left. The area took the " +
      "clearing for b1 running off the edge, since nothing but a train's report could say " +
      "otherwise and b1's last, 2.6 s old, was past the 2 s slack: its next was due 2.4 s " +
      'later. So the area released the route and forgot b1, with b1 still on the section.',
    fix:
      "A train's report, however old, keeps it on an edge section while even the farthest " +
      'it could have run since, by emergencyReach, leaves its tail short of the edge; a ' +
      'fresh one does by more than its margin. J_T10 is suspect, vanished, and the route ' +
      'holds.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'unknown-unheeded',
    mix: 'heavy',
    mode: 'contract',
    seed: 46,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 3.0 s on, that J_T1's track circuit read clear over b1",
    faults: 56,
    shrunkTo: 1,
    runs: 114,
    line: 'eyJzZWVkIjo0NiwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjU1MzAwLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjI2Nzg5LCJkYXRhIjp7InNlY3Rpb24iOiJKX1QxIn19XSwidW50aWxNcyI6NTgzMDEsInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJsaWVzTm90aWNlZCIsIm1lc3NhZ2UiOiJBcmVhIGp1bmN0aW9uIGRpZG4ndCBub3RpY2UsIDMuMCBzIG9uLCB0aGF0IEpfVDEncyB0cmFjayBjaXJjdWl0IHJlYWQgY2xlYXIgb3ZlciBiMSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiIzNzAxZTRiIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '3701e4b',
    wrong:
      "b1 came onto the railway standing in J_T1, and J_T1's track circuit lay clear under " +
      "it from 0.1 s later. Its first report came 10 ms after that, but the area didn't " +
      'know b1: a train registers by standing at a berth whose section reads occupied, and ' +
      "a report from a train the area didn't know said nothing. b1's next report was due 5 " +
      's later, so J_T1 was believed clear with b1 standing in it.',
    fix:
      "A fresh report from a train the area doesn't know suspects the sections it puts the " +
      "train on that read clear, report, as a known train's does. A section suspected only " +
      "by that train's own report is no proof it stands at a berth, so the train doesn't " +
      'register on it. The same fix holds seed 46 in chaos mode.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'clear-under-tail',
    mix: 'heavy',
    mode: 'contract',
    seed: 29,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 3.0 s on, that J_T9's track circuit read clear over b2",
    faults: 72,
    shrunkTo: 1,
    runs: 129,
    line: 'eyJzZWVkIjoyOSwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjEwODcwMCwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo4NTEyMCwiZGF0YSI6eyJzZWN0aW9uIjoiSl9UOSJ9fV0sInVudGlsTXMiOjExMTcwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEganVuY3Rpb24gZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgSl9UOSdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIGIyIn0sInNjZW5hcmlvVmVyc2lvbiI6IjM3MDFlNGIiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '3701e4b',
    wrong:
      "b2 ran down out of J_T8, one half of the junction's crossing, into J_T13, and " +
      "reported with its head 2 m in. 0.9 s later the crossing's track circuit, which J_T8 " +
      "and J_T9 share, lay clear under b2's tail, still 60 m back in J_T8. The area took " +
      'J_T8 going clear for b2 seen to move on, since J_T13 had gone occupied ahead of it, ' +
      "and released J_T8 with b2's tail on it for 3 s more.",
    fix:
      "A train seen to move on doesn't explain a section going clear while a fresh report " +
      'still puts its tail there by more than its margin: the section is suspect, report, ' +
      "with its crossing's other half.",
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'crossing-half',
    mix: 'heavy',
    mode: 'contract',
    seed: 29,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 3.0 s on, that J_T9's track circuit read clear over b2",
    faults: 72,
    shrunkTo: 1,
    runs: 168,
    line: 'eyJzZWVkIjoyOSwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjEwNzkwMCwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo4NTEyMCwiZGF0YSI6eyJzZWN0aW9uIjoiSl9UOSJ9fV0sInVudGlsTXMiOjExMDkwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEganVuY3Rpb24gZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgSl9UOSdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIGIyIn0sInNjZW5hcmlvVmVyc2lvbiI6ImFhMGI4NzYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: 'aa0b876',
    wrong:
      'Seed 29 again, once clear-under-tail was fixed. b2 ran down out of J_T8 into J_T13, ' +
      "and 0.1 s later the crossing's track circuit, which J_T8 and J_T9 share, lay clear " +
      "under its tail. b2's last report was 2.8 s old, too old to put its tail there, so " +
      'the area took J_T8 going clear for b2 seen to move on. Its next report, 10 ms later, ' +
      'put the tail back in J_T8, and J_T8 was suspect, but not J_T9, the half the lie was ' +
      'on: a report suspected only the sections it put the train on.',
    fix:
      'A report that puts a train on one half of a crossing suspects both halves that read ' +
      'clear, since they share a track circuit and a train on one fouls the other, as a ' +
      'tail going clear under a train already did.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'found-standing',
    mix: 'lies',
    mode: 'contract',
    seed: 680,
    invariant: 'liesNoticed',
    message: "Area single didn't notice, 3.0 s on, that L_T10's track circuit read clear over u2",
    faults: 35,
    shrunkTo: 6,
    runs: 501,
    line: 'eyJzZWVkIjo2ODAsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoyMDYwMzIsInBhdXNlIjoibm9kZS0yIiwibXMiOjI5NTJ9LHsiYXQiOjIyMDEwMCwid29ybGQiOiJyYWRpb0N1dCIsIm1zIjoyODUwNywiZGF0YSI6eyJ0cmFpbiI6MX19LHsiYXQiOjMxNzk5Niwia2lsbCI6Im5vZGUtMyIsInJlc3RhcnRBZnRlck1zIjozMDA2fSx7ImF0IjozMjYzMDAsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6NDY5MjgsImRhdGEiOnsic2VjdGlvbiI6IkxfVDciLCJvZmZzZXQiOjExfX0seyJhdCI6NDE5NjAwLCJ3b3JsZCI6ImxhdGVCcmFraW5nIiwibXMiOjEyNzQ4LCJkYXRhIjp7InRyYWluIjoxLCJleHRyYU0iOjEwNH19LHsiYXQiOjY3MDk4MSwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo0OTAxOSwiZGF0YSI6eyJzZWN0aW9uIjoiTF9UMTAifX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoibGllc05vdGljZWQiLCJtZXNzYWdlIjoiQXJlYSBzaW5nbGUgZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgTF9UMTAncyB0cmFjayBjaXJjdWl0IHJlYWQgY2xlYXIgb3ZlciB1MiJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI4OGNhMWUzIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '88ca1e3',
    wrong:
      'u2, braking late, overran L_S6 into L_T10, where it held no authority, so the single ' +
      "line didn't take L_T10 going occupied for a train. A lie then read L_T10 clear under it. " +
      "With no train in it, nothing was lost, and u2's last report was older than the slack, " +
      "too old to put it there: the line believed L_T10 clear until u2's next report, 4.1 s on.",
    fix:
      "A report of any age holds a train on a section by its reach: its head's section while " +
      'even the farthest it could have run since leaves it short of the end, and those its tail ' +
      'lies over by more than that. A section it holds that goes clear is suspect `report`, ' +
      'unless its two detectors agree.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'standing-tail',
    mix: 'heavy',
    mode: 'contract',
    seed: 346,
    invariant: 'noUnsafeAuthority',
    message: "Train b1's cab shows authority to signal J_S4 over J_T9, where train b2 is",
    faults: 62,
    shrunkTo: 2,
    runs: 154,
    line: 'eyJzZWVkIjozNDYsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoxMDI2MDAsIndvcmxkIjoiZGV0ZWN0aW9uU3R1Y2siLCJtcyI6OTcsImRhdGEiOnsicG9pbnRzIjoiSl9QNCIsInBvc2l0aW9uIjoicmV2ZXJzZSJ9fSx7ImF0Ijo3MTM4NzEsIndvcmxkIjoidHJhY2tDaXJjdWl0Q2xlYXIiLCJtcyI6NjEyOCwiZGF0YSI6eyJzZWN0aW9uIjoiSl9UOSJ9fV0sInVudGlsTXMiOjcyMDIwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vVW5zYWZlQXV0aG9yaXR5IiwibWVzc2FnZSI6IlRyYWluIGIxJ3MgY2FiIHNob3dzIGF1dGhvcml0eSB0byBzaWduYWwgSl9TNCBvdmVyIEpfVDksIHdoZXJlIHRyYWluIGIyIGlzIn0sInNjZW5hcmlvVmVyc2lvbiI6Ijg4Y2ExZTMiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '88ca1e3',
    wrong:
      'b2 stood under an emergency stop for ten minutes, its head 78.7 m into J_T13 and 1.3 m ' +
      'of its 80 m tail on J_T8, one half of the crossing. A lie on J_T9, the other half, read ' +
      "the crossing's track circuit clear, and the junction took it for b2's tail leaving: 1.3 m " +
      'is inside the 10 m a report must put a train on a section by. It set J_S1-J_S4 over ' +
      'J_T9 and gave b1 authority over it.',
    fix:
      'A train standing under its emergency stop runs no further until the area lifts it, so ' +
      'its report holds it exactly where it is, however little of it is on a section and ' +
      "however old the report. A section it's on that goes clear, with its crossing's other " +
      'half, is suspect `report`. The area now keeps the version each report says the train ' +
      'holds, which it had dropped, so it can tell the train stands under its stop.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'waking-report',
    mix: 'lies',
    mode: 'contract',
    seed: 517,
    invariant: 'liesNoticed',
    message: "Area terminus didn't notice, 3.0 s on, that T_T7's track circuit read clear over u2",
    faults: 29,
    shrunkTo: 1,
    runs: 123,
    line: 'eyJzZWVkIjo1MTcsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0Ijo1MjAwLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjEwMjg5LCJkYXRhIjp7InNlY3Rpb24iOiJUX1Q3In19XSwidW50aWxNcyI6ODQwMCwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEgdGVybWludXMgZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgVF9UNydzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIHUyIn0sInNjZW5hcmlvVmVyc2lvbiI6IjJlMWNhNWYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '2e1ca5f',
    wrong:
      'The terminus started for the first time at 5.2 s, as u2 was placed on T_T7 and a lie read ' +
      "T_T7 clear. u2's first report reached it before the field's first full report, while it " +
      'knew no section, and it dropped the report unanswered. The field then read T_T7 clear, ' +
      "and u2's next report was 5 s off, past the 3 s the lie had to be noticed in.",
    fix:
      "A report heard before the field's first full report of a run is kept, unanswered, and " +
      'judged once the field has reported the sections, as one heard then would be: a report ' +
      'putting a train on a section that reads clear makes it suspect.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'taken-for-the-train',
    mix: 'heavy',
    mode: 'contract',
    seed: 371,
    invariant: 'noCollision',
    message: 'The plant recorded train u2 striking the obstruction on T_T6',
    faults: 48,
    shrunkTo: 2,
    runs: 27,
    line: 'eyJzZWVkIjozNzEsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoxMjc1LCJ3b3JsZCI6InBvaW50c1N0dWNrIiwibXMiOjM0NTI0LCJkYXRhIjp7InBvaW50cyI6IkxfUDMifX0seyJhdCI6MTg1OTAsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6NDU1NDYsImRhdGEiOnsic2VjdGlvbiI6IlRfVDYiLCJvZmZzZXQiOjU0fX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9Db2xsaXNpb24iLCJtZXNzYWdlIjoiVGhlIHBsYW50IHJlY29yZGVkIHRyYWluIHUyIHN0cmlraW5nIHRoZSBvYnN0cnVjdGlvbiBvbiBUX1Q2In0sInNjZW5hcmlvVmVyc2lvbiI6ImFjYWIxZDYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: 'acab1d6',
    wrong:
      "An obstruction fell 46 m into T_T6 as u2 ran toward it, 17.3 m short. u2's last report " +
      'was 2.5 s old, and with 2 s for the clocks its reach, 21.3 m, covered T_T6, so the ' +
      "terminus took the section going occupied for u2's head. u2's next report put it 14.2 m " +
      "short, after the section had gone occupied, but the area judged by that report's reach " +
      'now, which still covered T_T6. u2 ran into it, and struck the obstruction 7 s later.',
    fix:
      "What occupies a section ahead is taken for the train only if, by the train's latest " +
      'report, it could have got there by when the area first saw the section occupied. And ' +
      "never a section whose axle counter reads clear, since the train's axles would have been " +
      'counted in. Shrunk outside the hunt, keeping only plans the fix ran clean.',
    test: 'test/interlocking/emergency.test.ts',
  },
  {
    name: 'stop-before-write',
    mix: 'heavy',
    mode: 'contract',
    seed: 762,
    invariant: 'noCollision',
    message: 'The plant recorded train u2 striking the obstruction on J_T4',
    faults: 66,
    shrunkTo: 18,
    runs: 501,
    line: 'eyJzZWVkIjo3NjIsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoxMjczMTEsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6Mjc1ODksImRhdGEiOnsidHJhaW4iOjV9fSx7ImF0IjoyMTk2NjQsIndvcmxkIjoiYXhsZUNvdW50ZXJEaXN0dXJiZWQiLCJtcyI6MTg4NTQsImRhdGEiOnsic2VjdGlvbiI6IkxfVDgifX0seyJhdCI6Mjc3NzM3LCJwYXVzZSI6Im5vZGUtMiIsIm1zIjoyNTMxfSx7ImF0IjozMDIyMDgsIndvcmxkIjoidHJhY2tDaXJjdWl0Q2xlYXIiLCJtcyI6MTE4NTM3LCJkYXRhIjp7InNlY3Rpb24iOiJMX1Q4In19LHsiYXQiOjMxMDI1Miwid29ybGQiOiJwb2ludHNTdHVjayIsIm1zIjoxMDI1NjUsImRhdGEiOnsicG9pbnRzIjoiVF9QNCJ9fSx7ImF0IjozNTg5MzAsImRlbGF5IjoicGxhbnQiLCJsYXRlbmN5TXMiOlszNCwzMzldLCJtcyI6NjUyMX0seyJhdCI6MzY2MzY2LCJsZWF2ZSI6Im5vZGUtMSIsInJlam9pbkFmdGVyTXMiOjUwMjV9LHsiYXQiOjM3MjE5MiwicmVvcmRlciI6Im5vZGUtMyIsInBlZXIiOiJwbGFudCIsIndpbmRvd01zIjo4LCJtcyI6NTg3OH0seyJhdCI6NDEyODE3LCJ3b3JsZCI6ImF4bGVDb3VudGVyRGlzdHVyYmVkIiwibXMiOjUwODY2LCJkYXRhIjp7InNlY3Rpb24iOiJMX1QxMyJ9fSx7ImF0Ijo0MjE3MzEsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjE3OTAyLCJkYXRhIjp7InNlY3Rpb24iOiJKX1QxMSJ9fSx7ImF0Ijo0ODcwODUsImN1dCI6Im5vZGUtMSIsIm1zIjoxODkwfSx7ImF0Ijo0OTY5OTYsInBhcnRpdGlvbiI6W1sibm9kZS0yIl0sWyJub2RlLTEiLCJub2RlLTMiLCJwbGFudCJdXSwibXMiOjU2MjF9LHsiYXQiOjU0OTc0Mywid29ybGQiOiJsYXRlQnJha2luZyIsIm1zIjo3MTkzNiwiZGF0YSI6eyJ0cmFpbiI6NCwiZXh0cmFNIjoxNTB9fSx7ImF0Ijo1Njk3MzUsImRpc2siOiJsb3N0UmVwbGllcyIsInJhdGUiOjAuMjQsIm1zIjo0OTA2fSx7ImF0Ijo1NzE1OTIsImxlYXZlIjoibm9kZS0zIiwicmVqb2luQWZ0ZXJNcyI6MjcxNn0seyJhdCI6NTczNDEzLCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjM1MjI4LCJkYXRhIjp7InNlY3Rpb24iOiJKX1Q0Iiwib2Zmc2V0IjoyNTV9fSx7ImF0Ijo2NzgwNDYsIndvcmxkIjoicG9pbnRzVW5kZXRlY3RlZCIsIm1zIjo0MTkzOSwiZGF0YSI6eyJwb2ludHMiOiJUX1A0In19LHsiYXQiOjcxNDA5MiwiZGlzayI6InNsb3ciLCJsYXRlbmN5TXMiOlsyOTcsMjA0Ml0sIm1zIjo1OTA3fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub0NvbGxpc2lvbiIsIm1lc3NhZ2UiOiJUaGUgcGxhbnQgcmVjb3JkZWQgdHJhaW4gdTIgc3RyaWtpbmcgdGhlIG9ic3RydWN0aW9uIG9uIEpfVDQifSwic2NlbmFyaW9WZXJzaW9uIjoiNjQwY2M5YSIsInZlcnNpb24iOiIxLjguMCJ9',
    code: '640cc9a',
    wrong:
      'u2 ran toward the junction on J_S8-J_J7 as J_T4 ahead of it read occupied, an obstruction, ' +
      "at 573.5 s. The junction wrote the reading, and that write's reply was lost. The stop " +
      'for u2 waited behind it: the area holds every message until a write lands, and told a ' +
      "stop only once its own write had. It waited out its journal's 10 s, failed and started " +
      'again, and could tell u2 only at its next report, at 587.5 s, 14 s on. u2 struck the ' +
      'obstruction at 603.8 s.',
    fix:
      'The area tells each train an emergency stop at once, before the write, and again once ' +
      'it lands, as it tells any change of authority. A stop is safe whether or not its write ' +
      'lands. Nothing that lets a train move goes before its write.',
    test: 'test/interlocking/authority.test.ts',
  },
  {
    name: 'old-reading',
    mix: 'nodes',
    mode: 'contract',
    seed: 520,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u4 on it reached no call and didn't leave",
    faults: 42,
    shrunkTo: 8,
    runs: 501,
    line: 'eyJzZWVkIjo1MjAsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0Ijo5MTcwMCwid29ybGQiOiJyYWRpb0RlbGF5IiwibXMiOjQyNDc4LCJkYXRhIjp7InRyYWluIjoxLCJtYXhNcyI6MTg5Mn19LHsiYXQiOjI4NDUzOSwid29ybGQiOiJyYWRpb0RlbGF5IiwibXMiOjUzMTYxLCJkYXRhIjp7InRyYWluIjoxLCJtYXhNcyI6MzIwNn19LHsiYXQiOjM3Mjk2Miwia2lsbCI6Im5vZGUtMyIsInJlc3RhcnRBZnRlck1zIjoyNzYzfSx7ImF0Ijo1MjczOTYsIndvcmxkIjoicmFkaW9EZWxheSIsIm1zIjoyODIyMiwiZGF0YSI6eyJ0cmFpbiI6MCwibWF4TXMiOjU3NjV9fSx7ImF0Ijo2MDk3MTksIndvcmxkIjoicG9pbnRzVW5kZXRlY3RlZCIsIm1zIjoyNjU5NCwiZGF0YSI6eyJwb2ludHMiOiJUX1A2In19LHsiYXQiOjY2MzY5MSwiZGlzayI6ImhhbmciLCJtcyI6NjgyMH0seyJhdCI6NzE4MDk1LCJraWxsIjoibm9kZS0zIiwicmVzdGFydEFmdGVyTXMiOjE5MDV9LHsiYXQiOjcxOTk5OCwicGF1c2UiOiJub2RlLTIiLCJtcyI6MX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA3MjAuMCBzIHRvIDExNDAuMCBzLCA0MjAuMCBzIGFmdGVyIHRoZSBmYXVsdHMgZW5kZWQ6IHUxLCB1NCBvbiBpdCByZWFjaGVkIG5vIGNhbGwgYW5kIGRpZG4ndCBsZWF2ZSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI4OGNhMWUzIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '88ca1e3',
    wrong:
      "u4's computer restarted on node-3, killed at 718.1 s and back 1.9 s later. The cab's " +
      'readings of where u4 stood had waited in a buffer through the failover, and the computer ' +
      'reported each as it came, stamped with the time it was sent, not the time the cab read ' +
      "it: u4's head 80 m into T_T16 as if just now, when it had long since moved on. The " +
      "terminus took T_T15, where u4's head was, for a section ahead of it gone occupied, and " +
      'stopped u4 for it. A stop for the section a train stands in is never lifted, and the ' +
      'railway stood still.',
    fix:
      'A report says when the cab read the head it gives, if that was earlier than its sending, ' +
      'so the area times the reach from the reading, and a reading held in a buffer is as old ' +
      'as it is.',
    test: 'test/train/computer.test.ts',
  },
  {
    name: 'approaching-unstopped',
    mix: 'heavy',
    mode: 'contract',
    seed: 897,
    invariant: 'noCollision',
    message: 'The plant recorded train u1 striking the obstruction on T_T15',
    faults: 64,
    shrunkTo: 4,
    runs: 414,
    line: 'eyJzZWVkIjo4OTcsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoyNTY1NDIsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjExODc1OCwiZGF0YSI6eyJzZWN0aW9uIjoiTF9UMTEifX0seyJhdCI6NTAwMTAwLCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjg2NjQ0LCJkYXRhIjp7InNlY3Rpb24iOiJUX1QxNSIsIm9mZnNldCI6Nzd9fSx7ImF0Ijo1MTEwMDAsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6MzAwMDQsImRhdGEiOnsidHJhaW4iOjN9fSx7ImF0Ijo3MTk5OTgsImRpc2siOiJoYW5nIiwibXMiOjF9XSwidW50aWxNcyI6NTM1MDAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9Db2xsaXNpb24iLCJtZXNzYWdlIjoiVGhlIHBsYW50IHJlY29yZGVkIHRyYWluIHUxIHN0cmlraW5nIHRoZSBvYnN0cnVjdGlvbiBvbiBUX1QxNSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiIyZTFjYTVmIiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: '2e1ca5f',
    wrong:
      "u1 ran up the single line toward the terminus at 20 m/s, on the terminus's authority " +
      'over T_S7-T_J6, just given. An obstruction fell on T_T15, its first section, 691 m ' +
      "ahead, room enough to stop. But u1's head was in L_T8, the single line's, off every step " +
      "of the terminus's authority, and the terminus looks for a cause only from the step a " +
      "train's head is on. It found nothing to stop u1 for until u1 ran into T_T15 itself, 30 s " +
      'on, and u1 struck the obstruction 4 s later.',
    fix:
      'A train coming in from a neighbour, its head beyond the area and its authority beginning ' +
      'on a fringe section, has every step of that authority ahead of it: the fringe section as ' +
      "its own, since its head may be in it by now, and the rest from that section's length on.",
    test: 'test/interlocking/emergency.test.ts',
  },
  {
    name: 'crossing-nothing',
    mix: 'heavy',
    mode: 'contract',
    seed: 346,
    invariant: 'noUnsafeAuthority',
    message: "Train b1's cab shows authority to signal J_S4 over J_T9, where train b2 is",
    faults: 62,
    shrunkTo: 7,
    runs: 114,
    line: 'eyJzZWVkIjozNDYsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjoyOTMxMSwid29ybGQiOiJkZXRlY3Rpb25TdHVjayIsIm1zIjo5OTg2MCwiZGF0YSI6eyJwb2ludHMiOiJKX1A0IiwicG9zaXRpb24iOiJyZXZlcnNlIn19LHsiYXQiOjMwMjM3LCJyZW9yZGVyIjoibm9kZS0zIiwid2luZG93TXMiOjM5LCJtcyI6Njc5M30seyJhdCI6Mzg0Njk4LCJwYXJ0aXRpb24iOltbInBsYW50Il0sWyJub2RlLTEiLCJub2RlLTIiLCJub2RlLTMiXV0sIm9uZVdheSI6dHJ1ZSwibXMiOjUwMTd9LHsiYXQiOjM5NDQ5NCwibGVhdmUiOiJub2RlLTMiLCJyZWpvaW5BZnRlck1zIjo2NDQ5fSx7ImF0Ijo1NTA4OTEsImxlYXZlIjoibm9kZS0yIiwicmVqb2luQWZ0ZXJNcyI6NzA5Mn0seyJhdCI6NTU1Njk5LCJsZWF2ZSI6Im5vZGUtMSIsInJlam9pbkFmdGVyTXMiOjMwNDR9LHsiYXQiOjY5NTU0Niwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo2MTI4LCJkYXRhIjp7InNlY3Rpb24iOiJKX1Q5In19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vVW5zYWZlQXV0aG9yaXR5IiwibWVzc2FnZSI6IlRyYWluIGIxJ3MgY2FiIHNob3dzIGF1dGhvcml0eSB0byBzaWduYWwgSl9TNCBvdmVyIEpfVDksIHdoZXJlIHRyYWluIGIyIGlzIn0sInNjZW5hcmlvVmVyc2lvbiI6IjcwMzBlZGYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '7030edf',
    wrong:
      'b2 stood at J_S6 for ten minutes, all of it in J_T8, one half of the crossing, its head ' +
      '20.4 m short of the end. Its last report was 4.7 s old, so its reach ran past that end, ' +
      "and no report held it there. A lie on J_T9, the other half, read the crossing's shared " +
      'track circuit clear. Nothing had come into J_T9, so its clearing was explained as ' +
      "nothing lost, and the area took that to explain J_T8's too: it believed b2 gone, and " +
      "gave b1 authority over J_T9. b2's next report, 0.5 s later, came too late.",
    fix:
      "A crossing's clearing is explained as nothing come in only if nothing came into either " +
      'half: a train that came into one half came into the track circuit the other reads. ' +
      'Shrunk outside the hunt, keeping only plans the fix ran clean.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'unwritten-stop',
    mix: 'all',
    mode: 'contract',
    seed: 160,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u4 on it reached no call and didn't leave",
    faults: 39,
    shrunkTo: 6,
    runs: 65,
    line: 'eyJzZWVkIjoxNjAsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0Ijo0NzU4NDUsIndvcmxkIjoicG9pbnRzVW5kZXRlY3RlZCIsIm1zIjoxMDY1NTksImRhdGEiOnsicG9pbnRzIjoiVF9QMyJ9fSx7ImF0Ijo1ODM0NDEsInBhcnRpdGlvbiI6W1sibm9kZS0yIiwibm9kZS0zIl0sWyJub2RlLTEiLCJwbGFudCJdXSwibXMiOjQ1NTR9LHsiYXQiOjYwNzIwOSwibGVhdmUiOiJub2RlLTEiLCJyZWpvaW5BZnRlck1zIjo2MTkyfSx7ImF0Ijo2Mzk4NjQsInJlc2V0IjpbInBsYW50Iiwibm9kZS0yIl19LHsiYXQiOjY1MTE1Mywid29ybGQiOiJsYXRlQnJha2luZyIsIm1zIjo2ODg0NywiZGF0YSI6eyJ0cmFpbiI6OSwiZXh0cmFNIjo0fX0seyJhdCI6NjY3MTU2LCJwYXVzZSI6Im5vZGUtMSIsIm1zIjo3OTM0fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJ0aW1ldGFibGVSZWNvdmVycyIsIm1lc3NhZ2UiOiJUaGUgcmFpbHdheSBzdG9vZCBzdGlsbCBmcm9tIDcyMC4wIHMgdG8gMTE0MC4wIHMsIDQyMC4wIHMgYWZ0ZXIgdGhlIGZhdWx0cyBlbmRlZDogdTEsIHU0IG9uIGl0IHJlYWNoZWQgbm8gY2FsbCBhbmQgZGlkbid0IGxlYXZlIn0sInNjZW5hcmlvVmVyc2lvbiI6IjIzNjU1ODEiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '2365581',
    wrong:
      'node-1 paused for 7.9 s as u4 ran through the terminus at 20 m/s, and the terminus started ' +
      'again on another node. When node-1 woke, the terminus left behind on it told u4, then in ' +
      'T_T1, a stop as version 8, before its write, as a stop is told. The journal refused ' +
      'the write, since the area had moved, so the terminus that ran the area never knew of the ' +
      "stop, and answered u4's reports with its authority at version 6. u4's computer took that for " +
      'older than the stop, and u4 stood at L_S8, under the stop, for good. u1 stood in T_T5 too.',
    fix:
      'An authority older than a stop the train holds, answering a later report than the stop did, ' +
      'lifts it: an area answers nothing until its write lands, so the area that sent it never wrote ' +
      "the stop. Its answer is the area's word now, and the area derives its stops afresh.",
    test: 'test/train/computer.test.ts',
  },
  {
    name: 'registered-on-nothing',
    mix: 'heavy',
    mode: 'contract',
    seed: 381,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 9.0 s on, that J_T11's track circuit read clear over b2",
    faults: 60,
    shrunkTo: 2,
    runs: 52,
    line: 'eyJzZWVkIjozODEsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0Ijo2NTM0MSwid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo3ODc3NywiZGF0YSI6eyJ0cmFpbiI6MX19LHsiYXQiOjEyMzI1Miwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo3MDk3MiwiZGF0YSI6eyJzZWN0aW9uIjoiSl9UMTEifX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoibGllc05vdGljZWQiLCJtZXNzYWdlIjoiQXJlYSBqdW5jdGlvbiBkaWRuJ3Qgbm90aWNlLCA5LjAgcyBvbiwgdGhhdCBKX1QxMSdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIGIyIn0sInNjZW5hcmlvVmVyc2lvbiI6IjU0YjkwZDErdGltaW5ncz10aWdodCIsInZlcnNpb24iOiIxLjguMCJ9',
    code: '54b90d1',
    wrong:
      'On tight timings, b2 came onto the railway on J_T11 off the edge of the layout as its radio ' +
      'was cut, so the junction saw J_T11 go occupied with nothing come in, then took b2 up there. ' +
      "Its authority lapsed under the cut, and the junction forgot it. When J_T11's track circuit " +
      'lay clear under b2, nothing coming in explained it, as a failed track circuit repaired, and ' +
      'the junction believed J_T11 clear with b2 standing on it, unheard.',
    fix:
      'A train the area takes up, registered, accepted or resumed, came into the sections it holds ' +
      'authority over, so none of them goes clear explained by nothing coming in. Once the train is ' +
      'forgotten, its section going clear is a train lost, and suspect.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'stood-still',
    mix: 'heavy',
    mode: 'contract',
    seed: 759,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 9.0 s on, that J_T1's track circuit read clear over b1",
    faults: 53,
    shrunkTo: 5,
    runs: 55,
    line: 'eyJzZWVkIjo3NTksIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0Ijo3MzQ5LCJraWxsIjoibm9kZS0yIiwicmVzdGFydEFmdGVyTXMiOjM5ODJ9LHsiYXQiOjU3MDA4LCJ3b3JsZCI6ImF4bGVDb3VudGVyRGlzdHVyYmVkIiwibXMiOjkxMDQyLCJkYXRhIjp7InNlY3Rpb24iOiJMX1QzIn19LHsiYXQiOjE1ODkyMSwia2lsbCI6Im5vZGUtMSIsInJlc3RhcnRBZnRlck1zIjo2NzU0fSx7ImF0IjoxNzQzOTksIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjEwOTI2OCwiZGF0YSI6eyJ0cmFpbiI6MCwibG9zcyI6MC42OX19LHsiYXQiOjI3ODU0Miwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo2MzAwMywiZGF0YSI6eyJzZWN0aW9uIjoiSl9UMSJ9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJsaWVzTm90aWNlZCIsIm1lc3NhZ2UiOiJBcmVhIGp1bmN0aW9uIGRpZG4ndCBub3RpY2UsIDkuMCBzIG9uLCB0aGF0IEpfVDEncyB0cmFjayBjaXJjdWl0IHJlYWQgY2xlYXIgb3ZlciBiMSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI2MDE4NTc4K3RpbWluZ3M9dGlnaHQiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: '6018578',
    wrong:
      'On tight timings, b1 stood with its head 70.7 m into J_T2, so 9.3 m of its 80 m lay on J_T1, ' +
      "inside the 10 m margin a report must place a train by. When J_T1's track circuit lay clear " +
      "under it, the junction took that for b1's tail leaving, by its report's margin, though b1's " +
      "reports before and after put its head at the same spot: it hadn't moved.",
    fix:
      'A train whose report puts its head exactly where its last one did stood still between them. ' +
      'A section that last report put it on at all, which read occupied as it was heard, still holds ' +
      'it, so one that reads clear now is suspect.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'too-soon',
    mix: 'heavy',
    mode: 'contract',
    seed: 1968,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 3.0 s on, that J_T10's track circuit read clear over b1",
    faults: 74,
    shrunkTo: 3,
    runs: 44,
    line: 'eyJzZWVkIjoxOTY4LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MTQzOTE4LCJwYXVzZSI6Im5vZGUtMyIsIm1zIjo0OTQ2fSx7ImF0IjoxNjA1NzYsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6NzQyMjQsImRhdGEiOnsidHJhaW4iOjR9fSx7ImF0IjoyMDg5NjEsIndvcmxkIjoidHJhY2tDaXJjdWl0Q2xlYXIiLCJtcyI6NTU1OTQsImRhdGEiOnsic2VjdGlvbiI6IkpfVDEwIn19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEganVuY3Rpb24gZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgSl9UMTAncyB0cmFjayBjaXJjdWl0IHJlYWQgY2xlYXIgb3ZlciBiMSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiJmZDZjMzY2IiwidmVyc2lvbiI6IjEuOC4wIn0',
    code: 'fd6c366',
    wrong:
      'b1 ran onto J_T10, 400 m long at the edge of the layout, at 187.6 s, under a radio cut ' +
      'since 160.6 s. At 209.0 s a lie read J_T10 clear, 21.4 s after it went occupied, and the ' +
      'junction took it for b1 running off the edge, released the section and let b1 go. At the ' +
      "line's 20 m/s, b1, 80 m long, needed 23.5 s to run off it.",
    fix:
      'A train runs no faster than the line speed. It has run off the edge only if, since the area ' +
      "saw the section go occupied, and a field cycle more, it could have run the section's length " +
      'and its own, less the 10 m margin; and moved on only if its tail could have run its length ' +
      'less the margin since each section it moved into went occupied. Its length is by any report ' +
      'the area heard from it, kept for the run, since it never changes.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'strangers',
    mix: 'heavy',
    mode: 'chaos',
    seed: 1637,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 3.0 s on, that J_T1's track circuit read clear over b1",
    faults: 64,
    shrunkTo: 4,
    runs: 82,
    line: 'eyJzZWVkIjoxNjM3LCJtb2RlIjoiY2hhb3MiLCJwbGFuIjpbeyJhdCI6MjcxNjYsIndvcmxkIjoiYXhsZUNvdW50ZXJEaXN0dXJiZWQiLCJtcyI6ODIyMjUsImRhdGEiOnsic2VjdGlvbiI6IkpfVDIifX0seyJhdCI6MzU3NjA5LCJ3b3JsZCI6ImF4bGVDb3VudGVyRGlzdHVyYmVkIiwibXMiOjg2NTczLCJkYXRhIjp7InNlY3Rpb24iOiJKX1QyIn19LHsiYXQiOjQ3ODk3Niwia2lsbCI6Im5vZGUtMyIsInJlc3RhcnRBZnRlck1zIjo2MTE0fSx7ImF0Ijo1MTMzMzEsIndvcmxkIjoidHJhY2tDaXJjdWl0Q2xlYXIiLCJtcyI6NDk1NDQsImRhdGEiOnsic2VjdGlvbiI6IkpfVDEifX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoibGllc05vdGljZWQiLCJtZXNzYWdlIjoiQXJlYSBqdW5jdGlvbiBkaWRuJ3Qgbm90aWNlLCAzLjAgcyBvbiwgdGhhdCBKX1QxJ3MgdHJhY2sgY2lyY3VpdCByZWFkIGNsZWFyIG92ZXIgYjEifSwic2NlbmFyaW9WZXJzaW9uIjoiZmQ2YzM2NiIsInZlcnNpb24iOiIxLjguMCJ9',
    code: 'fd6c366',
    wrong:
      'b1 stood 380 m into J_T1, at the edge of the layout, holding no authority, and the junction ' +
      "didn't know it. At 513.4 s a lie read J_T1 clear. b1 had reported itself there 1.2 s before, " +
      "but the junction threw away every report from a train it didn't know, so nothing held b1 on " +
      "the section, and J_T1 was suspected only at b1's next report, 3.8 s on, past the 3 s the lie " +
      'had to be noticed in.',
    fix:
      "A train the area doesn't know leaves its last report behind, kept for ttlMs only to say " +
      "where a section going clear may still hold it, by its tail and its reach, as a known train's " +
      'does. It never explains a section clear, which needs authority the train holds, and never ' +
      'answers or stops a train.',
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'stands-on',
    mix: 'heavy',
    mode: 'contract',
    seed: 1959,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 3.0 s on, that J_T1's track circuit read clear over b1",
    faults: 54,
    shrunkTo: 3,
    runs: 41,
    line: 'eyJzZWVkIjoxOTU5LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MTgwMDAsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6Njk4MDAsImRhdGEiOnsic2VjdGlvbiI6IkpfVDEiLCJvZmZzZXQiOjE0fX0seyJhdCI6MTIxNDUzLCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjg5OTMwLCJkYXRhIjp7InRyYWluIjo1fX0seyJhdCI6MTQ0MjMxLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjUyNzI4LCJkYXRhIjp7InNlY3Rpb24iOiJKX1QxIn19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEganVuY3Rpb24gZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgSl9UMSdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIGIxIn0sInNjZW5hcmlvVmVyc2lvbiI6ImZkNmMzNjYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: 'fd6c366',
    wrong:
      'u1 was placed on J_T1 at 5.2 s, and an obstruction fell behind it there at 18.0 s, lying ' +
      'until 87.8 s (moved by hand from 0.4 s in the shrunk line, where u1 ran through it). u1 moved ' +
      'on at 31.4 s, and J_T1 stayed occupied by the obstruction. b1 was placed onto J_T1 at 55.2 s ' +
      "and registered there, but the section's entry still said its train had moved on. At 144.3 s, " +
      "b1 under a radio cut, a lie read J_T1 clear, and the junction took it for u1's sequence and " +
      'believed it.',
    fix:
      'A train registered where it stands is what came into each section of its new authority ' +
      "that reads occupied and whose train had moved on: that was another train's story.",
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'past-the-boundary',
    mix: 'network',
    mode: 'contract',
    seed: 3182,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u4 on it reached no call and didn't leave",
    faults: 41,
    shrunkTo: 6,
    runs: 148,
    line: 'eyJzZWVkIjozMTgyLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6Mzc5ODgzLCJ3b3JsZCI6InJhZGlvRGVsYXkiLCJtcyI6MTA0OTAsImRhdGEiOnsidHJhaW4iOjAsIm1heE1zIjo2NTA3fX0seyJhdCI6NDEwMjY4LCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjo0MTgxOCwiZGF0YSI6eyJ0cmFpbiI6NywibG9zcyI6MC43N319LHsiYXQiOjUwMDMxOCwid29ybGQiOiJsYXRlQnJha2luZyIsIm1zIjo0Mjg4NSwiZGF0YSI6eyJ0cmFpbiI6MywiZXh0cmFNIjoxNDB9fSx7ImF0Ijo1OTk1MzAsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjgwMzU0LCJkYXRhIjp7InRyYWluIjo5LCJsb3NzIjowLjc3fX0seyJhdCI6NjE2NTEzLCJwYXJ0aXRpb24iOltbInBsYW50Il0sWyJub2RlLTEiLCJub2RlLTIiLCJub2RlLTMiXV0sIm9uZVdheSI6dHJ1ZSwibXMiOjc3NjR9LHsiYXQiOjY5OTc1OSwid29ybGQiOiJsYXRlQnJha2luZyIsIm1zIjoyMDI0MSwiZGF0YSI6eyJ0cmFpbiI6MCwiZXh0cmFNIjoxMDh9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJ0aW1ldGFibGVSZWNvdmVycyIsIm1lc3NhZ2UiOiJUaGUgcmFpbHdheSBzdG9vZCBzdGlsbCBmcm9tIDcyMC4wIHMgdG8gMTE0MC4wIHMsIDQyMC4wIHMgYWZ0ZXIgdGhlIGZhdWx0cyBlbmRlZDogdTEsIHU0IG9uIGl0IHJlYWNoZWQgbm8gY2FsbCBhbmQgZGlkbid0IGxlYXZlIn0sInNjZW5hcmlvVmVyc2lvbiI6ImZkNmMzNjYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: 'fd6c366',
    wrong:
      "A one-way cut held the field's reports from the areas at 616.5 s, and the terminus, its " +
      'points T_P6 undetected, stopped u4 at 618.8 s, as u4 ran from T_T15 toward the single line. ' +
      'Under a 77% radio loss, u4 heard the stop only at 675.4 s, its head by then on L_T9, past ' +
      'the boundary its authority ended at, and its tail on T_T15. The terminus lifts a stop only ' +
      'with every step ahead of the head clear, and found none ahead of it, so u4 stood across the ' +
      'boundary, with u1 behind it, until the run ended.',
    fix:
      "A train whose head stands past the boundary its authority ends at, in the next area's own " +
      'track, has nothing of this area ahead of it, so its way here is clear and its stop can be ' +
      "lifted: the next area's authority takes it on from there.",
    test: 'test/interlocking/emergency.test.ts',
  },
  {
    name: 'unheard-since-start',
    mix: 'heavy',
    mode: 'contract',
    seed: 2962,
    invariant: 'noCollision',
    message: 'The plant recorded train u2 striking the obstruction on L_T7',
    faults: 80,
    shrunkTo: 10,
    runs: 141,
    line: 'eyJzZWVkIjoyOTYyLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NTU5Mywid29ybGQiOiJheGxlQ291bnRlckRpc3R1cmJlZCIsIm1zIjoxMDMxMzcsImRhdGEiOnsic2VjdGlvbiI6IkpfVDMifX0seyJhdCI6OTk3Mywia2lsbCI6Im5vZGUtMiIsInJlc3RhcnRBZnRlck1zIjo2OTcwfSx7ImF0IjoxNzgwMCwid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo2NDY0OCwiZGF0YSI6eyJ0cmFpbiI6N319LHsiYXQiOjQ1NTg4LCJjdXQiOiJub2RlLTIiLCJtcyI6NzU4NX0seyJhdCI6OTIzMTksImRlbGF5IjoicGxhbnQiLCJsYXRlbmN5TXMiOlszMCwyNDJdLCJtcyI6Nzk1M30seyJhdCI6MTAwMjcyLCJwYXVzZSI6Im5vZGUtMSIsIm1zIjo0ODg4fSx7ImF0IjoyMDQ0NzIsInBhdXNlIjoibm9kZS0xIiwibXMiOjI3NDl9LHsiYXQiOjI1MjgzMiwia2lsbCI6Im5vZGUtMSIsInJlc3RhcnRBZnRlck1zIjo3NTgxfSx7ImF0IjoyNjA0MTMsImN1dCI6Im5vZGUtMiIsIm1zIjo3Njg4fSx7ImF0IjoyNjgxMDEsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6MTY1MTcsImRhdGEiOnsic2VjdGlvbiI6IkxfVDciLCJvZmZzZXQiOjM3fX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9Db2xsaXNpb24iLCJtZXNzYWdlIjoiVGhlIHBsYW50IHJlY29yZGVkIHRyYWluIHUyIHN0cmlraW5nIHRoZSBvYnN0cnVjdGlvbiBvbiBMX1Q3In0sInNjZW5hcmlvVmVyc2lvbiI6ImZkNmMzNjYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: 'fd6c366',
    wrong:
      'node-1 was killed at 252.8 s, and the single line started again on node-2 at 268.1 s, after ' +
      'a cut. At 268.2 s an obstruction fell on L_T7, 75 m ahead of u2 running at 3.1 m/s under its ' +
      'authority. The single judged a train only from where its last report put it, and had heard ' +
      "nothing from u2 since it started, so it stopped nothing. u2's next report had its head in " +
      "L_T7, its own section by then, which can't be a cause, and u2 struck the obstruction at " +
      '279.7 s.',
    fix:
      "A train the area holds authority for but hasn't heard from since it started may be anywhere " +
      "on its authority, so it's taken to be at its first step, and stopped only for what can't be " +
      'it: a section ahead occupied or suspect whose axle counter reads it clear, and points on its ' +
      'way not where its routes need them.',
    test: 'test/interlocking/emergency.test.ts',
  },
  {
    name: 'lifted-on-suspicion',
    mix: 'lies',
    mode: 'contract',
    seed: 3832,
    invariant: 'noCollision',
    message: 'The plant recorded train u2 striking the obstruction on T_T15',
    faults: 28,
    shrunkTo: 4,
    runs: 36,
    line: 'eyJzZWVkIjozODMyLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MTc4MjIsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjEwNzUwMSwiZGF0YSI6eyJzZWN0aW9uIjoiVF9UMTUifX0seyJhdCI6MzMxMDAsInBhdXNlIjoibm9kZS0yIiwibXMiOjc4MDN9LHsiYXQiOjE5NDQ2OCwicGFydGl0aW9uIjpbWyJub2RlLTIiLCJub2RlLTMiLCJwbGFudCJdLFsibm9kZS0xIl1dLCJtcyI6MzE3OX0seyJhdCI6MjAzMzA5LCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjExNjc4NiwiZGF0YSI6eyJzZWN0aW9uIjoiVF9UMTUiLCJvZmZzZXQiOjE4MH19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vQ29sbGlzaW9uIiwibWVzc2FnZSI6IlRoZSBwbGFudCByZWNvcmRlZCB0cmFpbiB1MiBzdHJpa2luZyB0aGUgb2JzdHJ1Y3Rpb24gb24gVF9UMTUifSwic2NlbmFyaW9WZXJzaW9uIjoiZmQ2YzM2NiIsInZlcnNpb24iOiIxLjguMCJ9',
    code: 'fd6c366',
    wrong:
      "A partition at 194.5 s took the terminus's indications, and it stopped u2 for T_P6 " +
      'undetected. At 203.4 s an obstruction fell 180 m into T_T15, which the terminus suspected ' +
      'at 204.8 s, its axle counter reading clear as its track circuit read occupied. u2 braked ' +
      'into T_T15 and stood there, and at 212.5 s, T_P6 detected again, the terminus lifted the ' +
      "stop: T_T15 was the head's own section, so not ahead of it. u2 ran on and struck the " +
      'obstruction at 232.3 s.',
    fix:
      'No stop is lifted while the section the head stands in is suspect of anything but the ' +
      "train, whatever the stop was for: what's suspected may lie ahead of the head, and a stop for " +
      "one cause doesn't show the next.",
    test: 'test/interlocking/emergency.test.ts',
  },
  {
    name: 'resumed-further-on',
    mix: 'heavy',
    mode: 'chaos',
    seed: 2336,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 720.0 s to 1140.0 s, 420.0 s after the faults ended: u1, u2, u4 on it reached no call and didn't leave",
    faults: 70,
    shrunkTo: 6,
    runs: 96,
    line: 'eyJzZWVkIjoyMzM2LCJtb2RlIjoiY2hhb3MiLCJwbGFuIjpbeyJhdCI6MTMxNDUsImN1dCI6Im5vZGUtMSIsIm1zIjo3ODE5fSx7ImF0IjoyMTUwOSwia2lsbCI6Im5vZGUtMSIsInJlc3RhcnRBZnRlck1zIjo0ODE2fSx7ImF0IjozMjYwOCwid29ybGQiOiJ0cmFja0NpcmN1aXRGYWlsZWQiLCJtcyI6OTM5MjQsImRhdGEiOnsic2VjdGlvbiI6IkpfVDIifX0seyJhdCI6MTAxMzAyLCJwYXVzZSI6Im5vZGUtMSIsIm1zIjo3NDc3fSx7ImF0IjoxMDYwNzYsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6Njk3MjYsImRhdGEiOnsidHJhaW4iOjd9fSx7ImF0Ijo3MTQyNDIsIndvcmxkIjoiZGV0ZWN0aW9uU3R1Y2siLCJtcyI6NTc1OCwiZGF0YSI6eyJwb2ludHMiOiJUX1A2IiwicG9zaXRpb24iOiJub3JtYWwifX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA3MjAuMCBzIHRvIDExNDAuMCBzLCA0MjAuMCBzIGFmdGVyIHRoZSBmYXVsdHMgZW5kZWQ6IHUxLCB1MiwgdTQgb24gaXQgcmVhY2hlZCBubyBjYWxsIGFuZCBkaWRuJ3QgbGVhdmUifSwic2NlbmFyaW9WZXJzaW9uIjoiZmQ2YzM2NiIsInZlcnNpb24iOiIxLjguMCJ9',
    code: 'fd6c366',
    wrong:
      'u1 ran under a radio cut from 106.1 s to 175.9 s, through L_S7-L_S1 and into L_S1-L_S3, ' +
      "standing in L_T4. The single line's authority for it lapsed at 161.1 s, and at 161.5 s the " +
      'junction, still holding u1, asked the single to expect it at L_S7 again. A train due at a ' +
      "signal was taken up only in a route from that signal, so once u1's radio came back the " +
      'single never took it up in L_S1-L_S3, and u1 stood there, the railway behind it, until the ' +
      'run ended.',
    fix:
      'A train due at a signal, holding no route, is taken up in any route it has entered and ' +
      'stands in, not only one from that signal: it may have run on through more than one before ' +
      'it stopped, and only the train that entered a route can stand in it.',
    test: 'test/interlocking/authority-fold.test.ts',
  },
  {
    name: 'behind-its-steps',
    mix: 'heavy',
    mode: 'chaos',
    seed: 2432,
    invariant: 'noCollision',
    message: 'The plant recorded train b2 striking the obstruction on J_T15',
    faults: 61,
    shrunkTo: 3,
    runs: 38,
    line: 'eyJzZWVkIjoyNDMyLCJtb2RlIjoiY2hhb3MiLCJwbGFuIjpbeyJhdCI6MTgwNiwid29ybGQiOiJwb2ludHNVbmRldGVjdGVkIiwibXMiOjExNTM3NiwiZGF0YSI6eyJwb2ludHMiOiJKX1AzIn19LHsiYXQiOjEwNDIwOCwid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6ODg4NjAsImRhdGEiOnsidHJhaW4iOjAsImxvc3MiOjAuNzR9fSx7ImF0IjoxMTM3NzIsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6MTE2MjkwLCJkYXRhIjp7InNlY3Rpb24iOiJKX1QxNSIsIm9mZnNldCI6Mzl9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub0NvbGxpc2lvbiIsIm1lc3NhZ2UiOiJUaGUgcGxhbnQgcmVjb3JkZWQgdHJhaW4gYjIgc3RyaWtpbmcgdGhlIG9ic3RydWN0aW9uIG9uIEpfVDE1In0sInNjZW5hcmlvVmVyc2lvbiI6ImZkNmMzNjYiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
    code: 'fd6c366',
    wrong:
      'b2 ran under a 74% radio loss from 104.2 s, and the junction last heard it at 100.2 s, its ' +
      'head in J_T8. b2 ran on into J_T13, and J_T8 was released behind it. At 113.8 s an ' +
      "obstruction fell on J_T15, 349 m ahead of b2 at 20 m/s. The junction found b2's head off " +
      "its steps and judged nothing, and stopped nothing until b2's next report reached it, from " +
      'J_T15 at 128.4 s, too late: b2 struck the obstruction at 131.5 s. With the fix the junction ' +
      'stops b2 at 113.8 s, but the loss keeps the stop from b2 until after the strike, which is ' +
      "stopUnheard's stop lost.",
    fix:
      'A head behind its steps, in a section of its routes the area has released as the train left ' +
      "it, is an old report's: the train has moved on into its first step, which counts as its own, " +
      'and every step is counted from there.',
    test: 'test/interlocking/emergency.test.ts',
  },
  // Milestone 7, T1: Little Railway.
  {
    name: 'one-train-twice',
    mix: 'network',
    mode: 'chaos',
    seed: 35,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 776.1 s to 1196.1 s, 420.0 s after a train last moved the timetable on: a1, b1 on it reached no call and didn't leave",
    faults: 42,
    shrunkTo: 2,
    runs: 126,
    line: 'eyJzZWVkIjozNSwibW9kZSI6ImNoYW9zIiwicGxhbiI6W3siYXQiOjYzMTE5Miwid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo1ODkwOCwiZGF0YSI6eyJ0cmFpbiI6Mn19LHsiYXQiOjcxNjcwMCwicGFydGl0aW9uIjpbWyJub2RlLTEiXSxbIm5vZGUtMiIsIm5vZGUtMyIsInBsYW50Il1dLCJtcyI6MTc4MH1dLCJ1bnRpbE1zIjoxMTk2MTAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA3NzYuMSBzIHRvIDExOTYuMSBzLCA0MjAuMCBzIGFmdGVyIGEgdHJhaW4gbGFzdCBtb3ZlZCB0aGUgdGltZXRhYmxlIG9uOiBhMSwgYjEgb24gaXQgcmVhY2hlZCBubyBjYWxsIGFuZCBkaWRuJ3QgbGVhdmUifSwic2NlbmFyaW9WZXJzaW9uIjoiMGI1NjZmMCtyYWlsd2F5PWxpdHRsZS1yYWlsd2F5IiwidmVyc2lvbiI6IjEuOS4wIn0',
    code: '0b566f0',
    wrong:
      "The area lost its indications with b1 on the diamond, and found AT2 occupied with no train it knew. As b1 left, AT2 and BT2, on one track circuit, went clear together, and it took AT2's for a second train vanishing. It suspected all of loop A of a train nobody knew, which no report clears, and held a1, the only train that could have swept the loop, for good.",
    fix: 'Where the area knows the train on one half of a crossing and none on the other, and both go clear together, both are suspect of that one train, and its report clears both.',
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'one-train-twice-again',
    mix: 'heavy',
    mode: 'contract',
    seed: 30,
    invariant: 'timetableRecovers',
    message:
      'a1 reached no call and came round no lap from 720.0 s to 1140.0 s, 420.0 s after the faults ended, while the railway moved',
    faults: 88,
    shrunkTo: 22,
    runs: 501,
    line: 'eyJzZWVkIjozMCwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjQ4NzE0LCJ3b3JsZCI6InRyYWNrQ2lyY3VpdEZhaWxlZCIsIm1zIjo2MDk4NiwiZGF0YSI6eyJzZWN0aW9uIjoiQVQzIn19LHsiYXQiOjE4MTcxNSwiZHJpZnQiOiJub2RlLTMiLCJwcG0iOjEyMTcwLCJtcyI6NzI4Nn0seyJhdCI6MTkyOTg1LCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjc4OTkwLCJkYXRhIjp7InNlY3Rpb24iOiJBVDYiLCJvZmZzZXQiOjYyfX0seyJhdCI6MTk2MzMxLCJ3b3JsZCI6InJhZGlvRGVsYXkiLCJtcyI6MzYzMTcsImRhdGEiOnsidHJhaW4iOjUsIm1heE1zIjozNTAzfX0seyJhdCI6MjQ3ODY4LCJjdXQiOiJub2RlLTIiLCJtcyI6MzcyMH0seyJhdCI6MjgwOTc5LCJraWxsIjoibm9kZS0zIiwicmVzdGFydEFmdGVyTXMiOjE3OTJ9LHsiYXQiOjMwMDk4Mywid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo0NDEwMCwiZGF0YSI6eyJ0cmFpbiI6Nn19LHsiYXQiOjMwNTA4NywicGFydGl0aW9uIjpbWyJub2RlLTMiXSxbIm5vZGUtMSIsIm5vZGUtMiIsInBsYW50Il1dLCJtcyI6MzUyNH0seyJhdCI6MzE5ODEwLCJjdXQiOiJub2RlLTIiLCJtcyI6NzIyMX0seyJhdCI6MzI4ODAxLCJsZWF2ZSI6Im5vZGUtMyIsInJlam9pbkFmdGVyTXMiOjU1MjV9LHsiYXQiOjMzNDk2OSwiY3V0Ijoibm9kZS0yIiwibXMiOjI0NDh9LHsiYXQiOjMzOTc2NCwid29ybGQiOiJ0cmFja0NpcmN1aXRGYWlsZWQiLCJtcyI6MTA5NDk0LCJkYXRhIjp7InNlY3Rpb24iOiJBVDQifX0seyJhdCI6MzQ1OTIyLCJkaXNrIjoic2xvdyIsImxhdGVuY3lNcyI6WzEyNywyMDI1XSwibXMiOjUxNTh9LHsiYXQiOjM0NzIyMCwiZGVsYXkiOiJub2RlLTMiLCJsYXRlbmN5TXMiOlsxNiwxODNdLCJtcyI6NDg2N30seyJhdCI6NDI4NDQ0LCJ3b3JsZCI6InRyYWNrQ2lyY3VpdEZhaWxlZCIsIm1zIjoxMDYxMzksImRhdGEiOnsic2VjdGlvbiI6IkFUMSJ9fSx7ImF0Ijo0MzQ3OTksInBhdXNlIjoibm9kZS0xIiwibXMiOjI3MDJ9LHsiYXQiOjQ1MDM2OCwicGF1c2UiOiJub2RlLTEiLCJtcyI6MTgwMH0seyJhdCI6NDU3NTMwLCJwYXVzZSI6Im5vZGUtMyIsIm1zIjo2OTE1fSx7ImF0Ijo0OTI2NDgsIndvcmxkIjoidHJhY2tDaXJjdWl0Q2xlYXIiLCJtcyI6MTE0NDk3LCJkYXRhIjp7InNlY3Rpb24iOiJCVDEifX0seyJhdCI6NTQ4ODc1LCJ3b3JsZCI6ImxhdGVCcmFraW5nIiwibXMiOjU0NDM3LCJkYXRhIjp7InRyYWluIjozLCJleHRyYU0iOjc0fX0seyJhdCI6NTg5ODE2LCJraWxsIjoibm9kZS0yIiwicmVzdGFydEFmdGVyTXMiOjM3Njl9LHsiYXQiOjYxMTM3Niwid29ybGQiOiJvYnN0cnVjdGlvbiIsIm1zIjoxMDg2MjQsImRhdGEiOnsic2VjdGlvbiI6IkJUMyIsIm9mZnNldCI6MzE1fX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiYTEgcmVhY2hlZCBubyBjYWxsIGFuZCBjYW1lIHJvdW5kIG5vIGxhcCBmcm9tIDcyMC4wIHMgdG8gMTE0MC4wIHMsIDQyMC4wIHMgYWZ0ZXIgdGhlIGZhdWx0cyBlbmRlZCwgd2hpbGUgdGhlIHJhaWx3YXkgbW92ZWQifSwic2NlbmFyaW9WZXJzaW9uIjoiMGI1NjZmMCtyYWlsd2F5PWxpdHRsZS1yYWlsd2F5IiwidmVyc2lvbiI6IjEuOS4wIn0',
    code: '0b566f0',
    wrong:
      'The same as one-train-twice, by another way in: the area found AT2 occupied with b1 on BT2, and took the one train on the diamond for two. Loop A stayed suspect after the faults ended, and a1 stood while b1 lapped.',
    fix: 'The same: one train on a crossing explains both halves.',
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'moved-on-backwards',
    mix: 'heavy',
    mode: 'contract',
    seed: 32,
    invariant: 'liesNoticed',
    message: "Area loops didn't notice, 3.0 s on, that BT1's track circuit read clear over b1",
    faults: 72,
    shrunkTo: 9,
    runs: 501,
    line: 'eyJzZWVkIjozMiwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjEzODAwLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjEyMjg5LCJkYXRhIjp7InNlY3Rpb24iOiJCVDYifX0seyJhdCI6MjYwMDAsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjEwODY1MCwiZGF0YSI6eyJzZWN0aW9uIjoiQlQ0In19LHsiYXQiOjEzNjIwMCwid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo3ODEzNywiZGF0YSI6eyJ0cmFpbiI6NX19LHsiYXQiOjE2NjI2OSwicGFydGl0aW9uIjpbWyJub2RlLTIiLCJwbGFudCJdLFsibm9kZS0xIiwibm9kZS0zIl1dLCJtcyI6NTg5MX0seyJhdCI6MTcyMTYwLCJkaXNrIjoibG9zdFJlcGxpZXMiLCJyYXRlIjowLjQ5LCJtcyI6NjUxN30seyJhdCI6MTg0OTQ4LCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjk0MzgsImRhdGEiOnsic2VjdGlvbiI6IkJUMSJ9fSx7ImF0Ijo3MTk5NjMsIndvcmxkIjoicmFkaW9EZWxheSIsIm1zIjoxLCJkYXRhIjp7InRyYWluIjo1LCJtYXhNcyI6ODI0MX19LHsiYXQiOjcxOTk5OCwiZGlzayI6ImVycm9yIiwibm9kZSI6InBsYW50IiwicmF0ZSI6MC45MSwibXMiOjF9LHsiYXQiOjcxOTk5OCwid29ybGQiOiJ0cmFja0NpcmN1aXRGYWlsZWQiLCJtcyI6MSwiZGF0YSI6eyJzZWN0aW9uIjoiQVQ0In19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEgbG9vcHMgZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgQlQxJ3MgdHJhY2sgY2lyY3VpdCByZWFkIGNsZWFyIG92ZXIgYjEifSwic2NlbmFyaW9WZXJzaW9uIjoiMGI1NjZmMCtyYWlsd2F5PWxpdHRsZS1yYWlsd2F5IiwidmVyc2lvbiI6IjEuOS4wIn0',
    code: '0b566f0',
    wrong:
      "A lie read BT6 clear under b1's tail as it ran on into BT1. The lie ended, and BT6 going occupied looked entered from BT1, as if b1 had moved on backwards, so BT1 was marked as left. Once b1's authority lapsed there, a lie reading BT1 clear over it was taken for its tail leaving.",
    fix: "A section going occupied isn't entered from a neighbour whose train's every authority leaves it by its other end.",
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'overran-unseen',
    mix: 'heavy',
    mode: 'contract',
    seed: 34,
    invariant: 'liesNoticed',
    message: "Area loops didn't notice, 3.0 s on, that BT1's track circuit read clear over b1",
    faults: 87,
    shrunkTo: 5,
    runs: 470,
    line: 'eyJzZWVkIjozNCwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjc5NjAwLCJwYXJ0aXRpb24iOltbInBsYW50Il0sWyJub2RlLTEiLCJub2RlLTIiLCJub2RlLTMiXV0sIm1zIjo3MDI4fSx7ImF0Ijo4NzAzMiwia2lsbCI6Im5vZGUtMSIsInJlc3RhcnRBZnRlck1zIjoxfSx7ImF0Ijo1MzI2MDAsIndvcmxkIjoibGF0ZUJyYWtpbmciLCJtcyI6NDMyMzAsImRhdGEiOnsidHJhaW4iOjEsImV4dHJhTSI6ODR9fSx7ImF0Ijo2MDUwMDAsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6ODg0ODcsImRhdGEiOnsidHJhaW4iOjF9fSx7ImF0Ijo2OTIwMDAsIndvcmxkIjoidHJhY2tDaXJjdWl0Q2xlYXIiLCJtcyI6NDIyNiwiZGF0YSI6eyJzZWN0aW9uIjoiQlQxIn19XSwidW50aWxNcyI6Njk1MDAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoibGllc05vdGljZWQiLCJtZXNzYWdlIjoiQXJlYSBsb29wcyBkaWRuJ3Qgbm90aWNlLCAzLjAgcyBvbiwgdGhhdCBCVDEncyB0cmFjayBjaXJjdWl0IHJlYWQgY2xlYXIgb3ZlciBiMSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiIwYjU2NmYwK3JhaWx3YXk9bGl0dGxlLXJhaWx3YXkiLCJ2ZXJzaW9uIjoiMS45LjAifQ',
    code: '0b566f0',
    wrong:
      'b1 braked late and stood past S3, in BT1. Its authority ended at S3, so the area took BT1 going occupied for a failed track circuit, though b1 reported from there. Its authority lapsed under a radio cut, and a lie reading BT1 clear over it was taken for the failure repaired. Shrunk, it showed a second bug: a1 crossed the diamond beside b1, BT2 read occupied with AT2, and that was taken for b1 moving on out of BT1.',
    fix: "A train the area knows that reports its head in a section it had taken for one nothing came into is what came in, journaled as trainSeenIn. And a train beside a crossing isn't seen to move on into it as another train takes its other half.",
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'overran-unseen-again',
    mix: 'heavy',
    mode: 'chaos',
    seed: 24,
    invariant: 'liesNoticed',
    message: "Area loops didn't notice, 3.0 s on, that AT4's track circuit read clear over a1",
    faults: 92,
    shrunkTo: 3,
    runs: 334,
    line: 'eyJzZWVkIjoyNCwibW9kZSI6ImNoYW9zIiwicGxhbiI6W3siYXQiOjEzMTcwMCwid29ybGQiOiJsYXRlQnJha2luZyIsIm1zIjo5MTM3OCwiZGF0YSI6eyJ0cmFpbiI6MCwiZXh0cmFNIjo3M319LHsiYXQiOjI0MzEwMCwid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo4ODgyNCwiZGF0YSI6eyJ0cmFpbiI6Nn19LHsiYXQiOjMzMDEwMCwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo0MTE2LCJkYXRhIjp7InNlY3Rpb24iOiJBVDQifX1dLCJ1bnRpbE1zIjozMzMxMDEsInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJsaWVzTm90aWNlZCIsIm1lc3NhZ2UiOiJBcmVhIGxvb3BzIGRpZG4ndCBub3RpY2UsIDMuMCBzIG9uLCB0aGF0IEFUNCdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIGExIn0sInNjZW5hcmlvVmVyc2lvbiI6IjBiNTY2ZjArcmFpbHdheT1saXR0bGUtcmFpbHdheSIsInZlcnNpb24iOiIxLjkuMCJ9',
    code: '0b566f0',
    wrong:
      'The same as overran-unseen, in chaos mode: a train that braked late stood past its signal in a section the area held nothing had come into, and a lie over it was believed.',
    fix: 'The same: its report says what came in.',
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'heard-a-lap-ago',
    mix: 'heavy',
    mode: 'contract',
    seed: 57,
    invariant: 'liesNoticed',
    message:
      "Area loops didn't notice, 3.0 s on, that BT6's track circuit read clear over an obstruction",
    faults: 85,
    shrunkTo: 7,
    runs: 501,
    line: 'eyJzZWVkIjo1NywibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjQyNzE0Niwia2lsbCI6Im5vZGUtMyIsInJlc3RhcnRBZnRlck1zIjo0OTM4fSx7ImF0Ijo0Mjc3MDAsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6MjgzNDMsImRhdGEiOnsidHJhaW4iOjN9fSx7ImF0Ijo0ODc3MDAsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6MTE2Mjc0LCJkYXRhIjp7InNlY3Rpb24iOiJCVDYiLCJvZmZzZXQiOjEyMH19LHsiYXQiOjU0Njk5OCwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo0NjMxMSwiZGF0YSI6eyJzZWN0aW9uIjoiQlQ2In19LHsiYXQiOjcxOTk5OCwicGF1c2UiOiJub2RlLTMiLCJtcyI6MX0seyJhdCI6NzE5OTk4LCJjdXQiOiJub2RlLTEiLCJtcyI6MX0seyJhdCI6NzE5OTk4LCJwYXJ0aXRpb24iOltbIm5vZGUtMSJdLFsibm9kZS0yIiwibm9kZS0zIiwicGxhbnQiXV0sIm1zIjoxfV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJsaWVzTm90aWNlZCIsIm1lc3NhZ2UiOiJBcmVhIGxvb3BzIGRpZG4ndCBub3RpY2UsIDMuMCBzIG9uLCB0aGF0IEJUNidzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIGFuIG9ic3RydWN0aW9uIn0sInNjZW5hcmlvVmVyc2lvbiI6IjBiNTY2ZjArcmFpbHdheT1saXR0bGUtcmFpbHdheSIsInZlcnNpb24iOiIxLjkuMCJ9',
    code: '0b566f0',
    wrong:
      'b1 was last heard in BT3, and came round its loop to BT6 under a radio cut. BT3 is ahead of BT6 in the authority for its next lap, so its report from before put it past BT6, and a lie reading BT6 clear was taken for b1 having gone. Shrunk, what lay under the lie was an obstruction, and the same old report explained it.',
    fix: 'A report explains a section going clear only if it was sent since the area saw the section go occupied.',
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'half-a-crossing',
    mix: 'heavy',
    mode: 'contract',
    seed: 75,
    invariant: 'liesNoticed',
    message: "Area loops didn't notice, 3.0 s on, that BT2's track circuit read clear over a1",
    faults: 77,
    shrunkTo: 14,
    runs: 501,
    line: 'eyJzZWVkIjo3NSwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjkyMjk5LCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjU1MDMsImRhdGEiOnsidHJhaW4iOjR9fSx7ImF0IjoxMjE5MDAsIndvcmxkIjoicmFkaW9EZWxheSIsIm1zIjoxMDIwMCwiZGF0YSI6eyJ0cmFpbiI6MiwibWF4TXMiOjc2NDJ9fSx7ImF0IjoxNjUwNjUsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjExMDAzNSwiZGF0YSI6eyJ0cmFpbiI6MCwibG9zcyI6MC41OH19LHsiYXQiOjMwMDIyNiwid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6MTAwMTk4LCJkYXRhIjp7InRyYWluIjo4LCJsb3NzIjowLjgzfX0seyJhdCI6MzM1MTAwLCJ3b3JsZCI6InJhZGlvRGVsYXkiLCJtcyI6Nzc0MTMsImRhdGEiOnsidHJhaW4iOjcsIm1heE1zIjo5MTg3fX0seyJhdCI6MzczMDAwLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdEZhaWxlZCIsIm1zIjoyMzU5MywiZGF0YSI6eyJzZWN0aW9uIjoiQlQxIn19LHsiYXQiOjM5MDIzNywid29ybGQiOiJyYWRpb0RlbGF5IiwibXMiOjk3MjM4LCJkYXRhIjp7InRyYWluIjo4LCJtYXhNcyI6OTkyMn19LHsiYXQiOjQxMjIwMiwiZGlzayI6ImhhbmciLCJtcyI6NTYzMn0seyJhdCI6NDE3NTMxLCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjQxOTk4LCJkYXRhIjp7InRyYWluIjo4fX0seyJhdCI6NDQxNzU0LCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjEwMTU5MywiZGF0YSI6eyJzZWN0aW9uIjoiQlQyIn19LHsiYXQiOjQ2ODY3Mywid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6OTA4NzYsImRhdGEiOnsidHJhaW4iOjAsImxvc3MiOjAuNzR9fSx7ImF0Ijo0ODc0NzUsIndvcmxkIjoidHJhY2tDaXJjdWl0Q2xlYXIiLCJtcyI6MjUwODIsImRhdGEiOnsic2VjdGlvbiI6IkFUNSJ9fSx7ImF0Ijo3MTk5OTgsInBhcnRpdGlvbiI6W1sibm9kZS0zIl0sWyJub2RlLTEiLCJub2RlLTIiLCJwbGFudCJdXSwibXMiOjF9LHsiYXQiOjcxOTk5OCwiZGlzayI6ImhhbmciLCJtcyI6MX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoibGllc05vdGljZWQiLCJtZXNzYWdlIjoiQXJlYSBsb29wcyBkaWRuJ3Qgbm90aWNlLCAzLjAgcyBvbiwgdGhhdCBCVDIncyB0cmFjayBjaXJjdWl0IHJlYWQgY2xlYXIgb3ZlciBhMSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiIwYjU2NmYwK3JhaWx3YXk9bGl0dGxlLXJhaWx3YXkiLCJ2ZXJzaW9uIjoiMS45LjAifQ',
    code: '0b566f0',
    wrong:
      "a1 vanished under a lie, and every section it could have run on to was suspect, AT2 among them, but not BT2, the diamond's other half, on the same track circuit. a1 ran on to the diamond under a second lie, and the area believed BT2 clear with a1 across it.",
    fix: 'A train that could have run on to one half of a crossing makes both suspect, as a report from it does.',
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'refused-by-its-own-lock',
    mix: 'lies',
    mode: 'contract',
    seed: 1,
    invariant: 'timetableRecovers',
    message:
      'a1 reached no call and came round no lap from 720.0 s to 1140.0 s, 420.0 s after the faults ended, while the railway moved',
    faults: 28,
    shrunkTo: 4,
    runs: 311,
    line: 'eyJzZWVkIjoxLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MzcxNTAwLCJ3b3JsZCI6ImxhdGVCcmFraW5nIiwibXMiOjg5NjY5LCJkYXRhIjp7InRyYWluIjo2LCJleHRyYU0iOjkwfX0seyJhdCI6NDg1Mjc2LCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjY0NjI0LCJkYXRhIjp7InRyYWluIjo2fX0seyJhdCI6NTkyMDYzLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjU5NjM3LCJkYXRhIjp7InNlY3Rpb24iOiJBVDYifX0seyJhdCI6NzE5OTk4LCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjEsImRhdGEiOnsic2VjdGlvbiI6IkFUNSIsIm9mZnNldCI6MTUyfX1dLCJ1bnRpbE1zIjoxMTQwMDAwLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiYTEgcmVhY2hlZCBubyBjYWxsIGFuZCBjYW1lIHJvdW5kIG5vIGxhcCBmcm9tIDcyMC4wIHMgdG8gMTE0MC4wIHMsIDQyMC4wIHMgYWZ0ZXIgdGhlIGZhdWx0cyBlbmRlZCwgd2hpbGUgdGhlIHJhaWx3YXkgbW92ZWQifSwic2NlbmFyaW9WZXJzaW9uIjoiMGI1NjZmMCtyYWlsd2F5PWxpdHRsZS1yYWlsd2F5IiwidmVyc2lvbiI6IjEuOS4wIn0',
    code: '0b566f0',
    wrong:
      "a1 registered on S1's approach, which locked AT5 and AT6 for it. AT6 lay clear under a1 as it ran on, so AT5 went clear with nothing ahead reading occupied, and the lock was never let go. a1 came round to the station again and was refused its next route by its own lock, for good.",
    fix: "A train's lock lets go of a section that reads known clear once its authority has been trimmed past it, whatever the section ahead read as it went.",
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'moved-on-to-nothing',
    mix: 'lies',
    mode: 'contract',
    seed: 37,
    invariant: 'liesNoticed',
    message: "Area loops didn't notice, 3.0 s on, that AT2's track circuit read clear over b1",
    faults: 32,
    shrunkTo: 7,
    runs: 483,
    line: 'eyJzZWVkIjozNywibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjM1MDIxLCJwYXVzZSI6Im5vZGUtMiIsIm1zIjo2NDY5fSx7ImF0IjoxODY0MDAsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6MjI1LCJkYXRhIjp7InNlY3Rpb24iOiJCVDIiLCJvZmZzZXQiOjMzfX0seyJhdCI6NjM1OTA5LCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjg0MDkwLCJkYXRhIjp7InRyYWluIjo3fX0seyJhdCI6Njk3MjAwLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdEZhaWxlZCIsIm1zIjo1MSwiZGF0YSI6eyJzZWN0aW9uIjoiQlQzIn19LHsiYXQiOjcxNDMzOSwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo1NjYwLCJkYXRhIjp7InNlY3Rpb24iOiJBVDIifX0seyJhdCI6NzE5OTk4LCJwYXJ0aXRpb24iOltbIm5vZGUtMSJdLFsibm9kZS0yIiwibm9kZS0zIiwicGxhbnQiXV0sIm1zIjoxfSx7ImF0Ijo3MTk5OTgsIndvcmxkIjoicmFkaW9EZWxheSIsIm1zIjoxLCJkYXRhIjp7InRyYWluIjo5LCJtYXhNcyI6NDA5OH19XSwidW50aWxNcyI6NzE3NDAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoibGllc05vdGljZWQiLCJtZXNzYWdlIjoiQXJlYSBsb29wcyBkaWRuJ3Qgbm90aWNlLCAzLjAgcyBvbiwgdGhhdCBBVDIncyB0cmFjayBjaXJjdWl0IHJlYWQgY2xlYXIgb3ZlciBiMSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiIwYjU2NmYwK3JhaWx3YXk9bGl0dGxlLXJhaWx3YXkiLCJ2ZXJzaW9uIjoiMS45LjAifQ',
    code: '0b566f0',
    wrong:
      "b1 stood on the diamond as BT3's track circuit failed ahead of it, which looked like b1 moving on into BT3, and was repaired. The area suspected BT3 of b1, but still held that b1 had left BT2, so a lie on the diamond was taken for its tail leaving.",
    fix: 'A train that vanishes from the section ahead may never have moved on into it, so the section behind is no longer marked as left.',
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'ran-back-under-its-tail',
    mix: 'heavy',
    mode: 'chaos',
    seed: 901,
    invariant: 'liesNoticed',
    message: "Area loops didn't notice, 3.0 s on, that BT1's track circuit read clear over b1",
    faults: 88,
    shrunkTo: 6,
    runs: 501,
    line: 'eyJzZWVkIjo5MDEsIm1vZGUiOiJjaGFvcyIsInBsYW4iOlt7ImF0Ijo1MzU0NiwicGFydGl0aW9uIjpbWyJub2RlLTMiXSxbIm5vZGUtMSIsIm5vZGUtMiIsInBsYW50Il1dLCJtcyI6Mzk1NH0seyJhdCI6NjAwMDgsInBhcnRpdGlvbiI6W1sibm9kZS0xIl0sWyJub2RlLTIiLCJub2RlLTMiLCJwbGFudCJdXSwibXMiOjUxMTF9LHsiYXQiOjk5MjAwLCJ3b3JsZCI6ImxhdGVCcmFraW5nIiwibXMiOjQ1ODk2LCJkYXRhIjp7InRyYWluIjo5LCJleHRyYU0iOjYxfX0seyJhdCI6NTEwMzAwLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjE2LCJkYXRhIjp7InNlY3Rpb24iOiJCVDYifX0seyJhdCI6Njc1MDAwLCJ3b3JsZCI6InJhZGlvQ3V0IiwibXMiOjMwOTUyLCJkYXRhIjp7InRyYWluIjozfX0seyJhdCI6NzA0MjkyLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjQyOTMsImRhdGEiOnsic2VjdGlvbiI6IkJUMSJ9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJsaWVzTm90aWNlZCIsIm1lc3NhZ2UiOiJBcmVhIGxvb3BzIGRpZG4ndCBub3RpY2UsIDMuMCBzIG9uLCB0aGF0IEJUMSdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIGIxIn0sInNjZW5hcmlvVmVyc2lvbiI6IjQxYmQ0NGQrcmFpbHdheT1saXR0bGUtcmFpbHdheSIsInZlcnNpb24iOiIxLjkuMCJ9',
    code: '41bd44d',
    wrong:
      "b1 braked late and stood just past S3, its head in BT1, where its authority didn't reach, and its tail on BT6. A lie under its tail ended, and BT6 going occupied looked entered from BT1, as if b1 had moved on backwards, so BT1 was marked as left. A lie reading BT1 clear over it was then taken for its tail leaving.",
    fix: "The train that came into a section isn't on its way back from it if every step of its authority in the section behind runs on into it.",
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'stop-forgotten',
    mix: 'heavy',
    mode: 'contract',
    seed: 1,
    invariant: 'noCollision',
    message: 'The plant recorded train b1 striking the obstruction on BT4',
    faults: 2,
    shrunkTo: 2,
    runs: 1,
    line: 'eyJzZWVkIjoxLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NTQwMDAsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6MjAwMDAwLCJkYXRhIjp7InNlY3Rpb24iOiJCVDQiLCJvZmZzZXQiOjY2fX0seyJhdCI6NjkwMDAsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6NzUwMDAsImRhdGEiOnsidHJhaW4iOjF9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub0NvbGxpc2lvbiIsIm1lc3NhZ2UiOiJUaGUgcGxhbnQgcmVjb3JkZWQgdHJhaW4gYjEgc3RyaWtpbmcgdGhlIG9ic3RydWN0aW9uIG9uIEJUNCJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI0MWJkNDRkK3JhaWx3YXk9bGl0dGxlLXJhaWx3YXkiLCJ2ZXJzaW9uIjoiMS45LjAiLCJ1bnRpbE1zIjoyNDAwMDB9',
    code: '41bd44d',
    wrong:
      'Found by hand, from seed 756. b1 heard its stop and stood in BT4, short of an obstruction there. Its radio was cut until its authority lapsed, and the area forgot the stop with it. Registered again at S4, b1 was given a route and sent on into the obstruction.',
    fix: "The area keeps a stop for a section that went occupied past the authority's lapse, until that section reads clear, and puts the train back under it when it's registered again.",
    test: 'test/interlocking/little-railway.test.ts',
  },
  {
    name: 'behind-the-next-train',
    mix: 'railway',
    mode: 'contract',
    seed: 630,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 700.7 s to 1120.7 s, 420.0 s after a train last moved the timetable on: b1, u1, u2, u4 on it reached no call and didn't leave",
    faults: 22,
    shrunkTo: 1,
    runs: 125,
    line: 'eyJzZWVkIjo2MzAsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjozNzAwMCwid29ybGQiOiJ0cmFja0NpcmN1aXRGYWlsZWQiLCJtcyI6NTM1MzAsImRhdGEiOnsic2VjdGlvbiI6IkpfVDIifX1dLCJ1bnRpbE1zIjoxMTIwNzAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA3MDAuNyBzIHRvIDExMjAuNyBzLCA0MjAuMCBzIGFmdGVyIGEgdHJhaW4gbGFzdCBtb3ZlZCB0aGUgdGltZXRhYmxlIG9uOiBiMSwgdTEsIHUyLCB1NCBvbiBpdCByZWFjaGVkIG5vIGNhbGwgYW5kIGRpZG4ndCBsZWF2ZSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI1YWZjNzIzIiwidmVyc2lvbiI6IjEuOS4wIn0',
    code: '5afc723',
    wrong:
      "J_T2's track circuit failed as u1 ran over it, so nothing released behind u1, and it was still failed as b1 came onto J_T1. The junction lets a train go once it reports itself past the boundary, but only with every section of its authority clear, and b1 now stood in the first. b1 couldn't register there while u1 held it, and u1, long gone, held it for good.",
    fix: "A train's report from past its boundary lets it go though something stands where it started from, if the whole train fits in the routes it has run through since.",
    test: 'test/interlocking/near-misses.test.ts',
  },
  {
    name: 'turned-round-outside',
    mix: 'nodes',
    mode: 'contract',
    seed: 1723,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 696.3 s to 1116.3 s, 420.0 s after the faults ended: u1, u4 on it reached no call and didn't leave",
    faults: 41,
    shrunkTo: 12,
    runs: 301,
    line: 'eyJzZWVkIjoxNzIzLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MjI5ODAsImtpbGwiOiJub2RlLTMiLCJyZXN0YXJ0QWZ0ZXJNcyI6MTAwMH0seyJhdCI6MjMzMDAsIndvcmxkIjoicG9pbnRzVW5kZXRlY3RlZCIsIm1zIjo0MzgwMywiZGF0YSI6eyJwb2ludHMiOiJUX1AzIn19LHsiYXQiOjI0MjE1LCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjoxMTE2OTksImRhdGEiOnsidHJhaW4iOjMsImxvc3MiOjAuMzl9fSx7ImF0Ijo0MzgzNiwid29ybGQiOiJwb2ludHNVbmRldGVjdGVkIiwibXMiOjQ5MjkyLCJkYXRhIjp7InBvaW50cyI6IlRfUDMifX0seyJhdCI6OTg0MDEsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjE1NTY5LCJkYXRhIjp7InNlY3Rpb24iOiJMX1Q3In19LHsiYXQiOjExNDU1OSwicGF1c2UiOiJub2RlLTEiLCJtcyI6NDcxNX0seyJhdCI6MTcxNzc1LCJ3b3JsZCI6InJhZGlvRGVsYXkiLCJtcyI6MzAwNzgsImRhdGEiOnsidHJhaW4iOjUsIm1heE1zIjoxMzgyfX0seyJhdCI6MzYxOTc3LCJwYXVzZSI6Im5vZGUtMiIsIm1zIjo2OTU5fSx7ImF0Ijo0MDY3MTAsIndvcmxkIjoicG9pbnRzVW5kZXRlY3RlZCIsIm1zIjo5NjU3NCwiZGF0YSI6eyJwb2ludHMiOiJUX1A0In19LHsiYXQiOjYwMjEwMywicGF1c2UiOiJub2RlLTIiLCJtcyI6NjA2M30seyJhdCI6NjA4MTY2LCJwYXVzZSI6Im5vZGUtMSIsIm1zIjo1NjI5fSx7ImF0Ijo2MzAxMDEsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjY2MTU2LCJkYXRhIjp7InRyYWluIjo4LCJsb3NzIjowLjY2fX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA2OTYuMyBzIHRvIDExMTYuMyBzLCA0MjAuMCBzIGFmdGVyIHRoZSBmYXVsdHMgZW5kZWQ6IHUxLCB1NCBvbiBpdCByZWFjaGVkIG5vIGNhbGwgYW5kIGRpZG4ndCBsZWF2ZSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiI1YWZjNzIzIiwidmVyc2lvbiI6IjEuOS4wIn0',
    code: '5afc723',
    wrong:
      "The terminus stopped u1 with its head in the platform, T_T5, and its tail still over T_P2, then lifted the stop, which u1's radio lost. The dispatcher took u1 for standing at its call and turned it round. Its head was then past T_S3, the signal it was to start from, where no area could register it, so it stood there for good.",
    fix: 'A train is turned round only once the whole of it is in the platform, by its last report and its length in the timetable.',
    test: 'test/dispatcher/stranded.test.ts',
  },
  {
    name: 'timed-from-the-lie',
    mix: 'heavy',
    mode: 'chaos',
    seed: 2009,
    invariant: 'noRoutesLeftLocked',
    message:
      'When the run ended, area junction held J_S4-J_J15 releasing, for no working still running',
    faults: 69,
    shrunkTo: 4,
    runs: 301,
    line: 'eyJzZWVkIjoyMDA5LCJtb2RlIjoiY2hhb3MiLCJwbGFuIjpbeyJhdCI6MTIxMDAsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjIzNDM5LCJkYXRhIjp7InNlY3Rpb24iOiJUX1Q0In19LHsiYXQiOjI3MDAwLCJkaXNrIjoibG9zdFJlcGxpZXMiLCJyYXRlIjowLjQ1LCJtcyI6NDI1OH0seyJhdCI6MTA5NjQ0LCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjEwNTQ1OSwiZGF0YSI6eyJzZWN0aW9uIjoiSl9UMTAifX0seyJhdCI6MTQ1NTgxLCJwYXVzZSI6Im5vZGUtMiIsIm1zIjozODg5fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub1JvdXRlc0xlZnRMb2NrZWQiLCJtZXNzYWdlIjoiV2hlbiB0aGUgcnVuIGVuZGVkLCBhcmVhIGp1bmN0aW9uIGhlbGQgSl9TNC1KX0oxNSByZWxlYXNpbmcsIGZvciBubyB3b3JraW5nIHN0aWxsIHJ1bm5pbmcifSwic2NlbmFyaW9WZXJzaW9uIjoiNWFmYzcyMyIsInZlcnNpb24iOiIxLjkuMCJ9',
    code: '5afc723',
    wrong:
      "b1 ran into J_T10, the last section before the edge of the railway, under a lie that read it clear, and its report made the section suspect. The lie ended 13 s later. The junction timed b1's stay from then, so as b1 ran off the edge it seemed not to have had time to. J_T10 was suspected of it for good, with its route still locked.",
    fix: "A section already suspected when it goes occupied has been occupied for longer than the area knows, as one found occupied at a start has, so it's no longer timed from then.",
    test: 'test/interlocking/suspicion.test.ts',
  },
  {
    name: 'drive-through-turn',
    mix: 'all',
    mode: 'contract',
    seed: 2517,
    invariant: 'noOverrun',
    message: 'Train u1 moved with no authority on its cab',
    faults: 50,
    shrunkTo: 9,
    runs: 501,
    line: 'eyJzZWVkIjoyNTE3LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MjUyMDAsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjcyNzkzLCJkYXRhIjp7InRyYWluIjowLCJsb3NzIjowLjYzfX0seyJhdCI6MzAwMDUsImN1dCI6Im5vZGUtMyIsIm1zIjo3NjY3fSx7ImF0IjoxODQzODksImRpc2siOiJoYW5nIiwibXMiOjY1MDN9LHsiYXQiOjI3NDY2NiwicGF1c2UiOiJub2RlLTMiLCJtcyI6MzgyMH0seyJhdCI6MzMxNTAwLCJ3b3JsZCI6InJhZGlvRGVsYXkiLCJtcyI6MzE0NjAsImRhdGEiOnsidHJhaW4iOjAsIm1heE1zIjoxNTMwfX0seyJhdCI6MzgwMTUzLCJkcmlmdCI6Im5vZGUtMiIsInBwbSI6MTgzOTcsIm1zIjo0NjUwfSx7ImF0Ijo0MjczNDgsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjIxNDU2LCJkYXRhIjp7InRyYWluIjo4LCJsb3NzIjowLjc4fX0seyJhdCI6NDk2MzY2LCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjoxMTU5OTMsImRhdGEiOnsidHJhaW4iOjksImxvc3MiOjAuODV9fSx7ImF0Ijo1NzMzMzcsIndvcmxkIjoicmFkaW9Mb3NzIiwibXMiOjEwMDUwMSwiZGF0YSI6eyJ0cmFpbiI6NSwibG9zcyI6MC4zOH19XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vT3ZlcnJ1biIsIm1lc3NhZ2UiOiJUcmFpbiB1MSBtb3ZlZCB3aXRoIG5vIGF1dGhvcml0eSBvbiBpdHMgY2FiIn0sInNjZW5hcmlvVmVyc2lvbiI6Ijc0Yjg4YjkiLCJ2ZXJzaW9uIjoiMS45LjAifQ',
    code: '74b88b9',
    wrong:
      "u1's computer told the cab to drive on, and 0.1 s later was told to turn the train round, while the cab's last reading still had it standing. The cab took both in one step and kept the drive, so u1 set off the other way with no authority on its display.",
    fix: 'A cab goes to a stand as its train changes ends, whatever it was last told to do.',
    test: 'test/plant/cab.test.ts',
  },
  {
    name: 'old-reading-reported',
    mix: 'lies',
    mode: 'chaos',
    seed: 725,
    invariant: 'liesNoticed',
    message: "Area loops didn't notice, 3.0 s on, that BT1's track circuit read clear over b1",
    faults: 30,
    shrunkTo: 8,
    runs: 501,
    line: 'eyJzZWVkIjo3MjUsIm1vZGUiOiJjaGFvcyIsInBsYW4iOlt7ImF0IjoxNzk3MSwicGFydGl0aW9uIjpbWyJub2RlLTIiLCJwbGFudCJdLFsibm9kZS0xIiwibm9kZS0zIl1dLCJtcyI6MjUyOX0seyJhdCI6MjUwMDAsIndvcmxkIjoicmFkaW9EZWxheSIsIm1zIjoyNjk5NywiZGF0YSI6eyJ0cmFpbiI6NSwibWF4TXMiOjIxNDJ9fSx7ImF0IjozNjcwMCwid29ybGQiOiJ0cmFja0NpcmN1aXRGYWlsZWQiLCJtcyI6ODEsImRhdGEiOnsic2VjdGlvbiI6IkJUMiJ9fSx7ImF0Ijo0NTYwNzEsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6NzEwMjcsImRhdGEiOnsidHJhaW4iOjl9fSx7ImF0Ijo1MTk1NjEsImtpbGwiOiJub2RlLTMiLCJyZXN0YXJ0QWZ0ZXJNcyI6Mzk1N30seyJhdCI6NTIzNTE4LCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjExNjAwMiwiZGF0YSI6eyJzZWN0aW9uIjoiQVQyIiwib2Zmc2V0IjozMX19LHsiYXQiOjUyNzExMiwid29ybGQiOiJ0cmFja0NpcmN1aXRDbGVhciIsIm1zIjo5MjQzMSwiZGF0YSI6eyJzZWN0aW9uIjoiQlQxIn19LHsiYXQiOjcxOTk5OCwia2lsbCI6Im5vZGUtMiIsInJlc3RhcnRBZnRlck1zIjoxfV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJsaWVzTm90aWNlZCIsIm1lc3NhZ2UiOiJBcmVhIGxvb3BzIGRpZG4ndCBub3RpY2UsIDMuMCBzIG9uLCB0aGF0IEJUMSdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIGIxIn0sInNjZW5hcmlvVmVyc2lvbiI6ImFmMWM3NzIrcmFpbHdheT1saXR0bGUtcmFpbHdheSIsInZlcnNpb24iOiIxLjkuMCJ9',
    code: 'af1c772',
    wrong:
      'b1 stood in BT1. Its computer started again on another node, and first reported a reading that had waited 4.7 s in a buffer, too old for the area to go by. It said nothing more until its next renewal, 5 s on, while a lie read BT1 clear over it.',
    fix: 'A computer that has reported an old reading reports again at its first fresh one.',
    test: 'test/train/computer.test.ts',
  },
  {
    // Found in the full run of seed 725, whose shrink slid to `old-reading-reported`: shrunk by hand
    // instead, keeping only what fails before this fix and passes with it alone.
    name: 'standing-unknown',
    mix: 'lies',
    mode: 'chaos',
    seed: 725,
    invariant: 'liesNoticed',
    message: "Area loops didn't notice, 3.0 s on, that BT1's track circuit read clear over b1",
    faults: 30,
    shrunkTo: 8,
    runs: 52,
    line: 'eyJzZWVkIjo3MjUsIm1vZGUiOiJjaGFvcyIsInBsYW4iOlt7ImF0IjoxMjUyNywid29ybGQiOiJyYWRpb0RlbGF5IiwibXMiOjEwNzk5MCwiZGF0YSI6eyJ0cmFpbiI6NSwibWF4TXMiOjIxNDJ9fSx7ImF0IjoxNzk2MiwicGFydGl0aW9uIjpbWyJub2RlLTIiLCJwbGFudCJdLFsibm9kZS0xIiwibm9kZS0zIl1dLCJtcyI6MjUyOX0seyJhdCI6MjA4MzcsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjgzNDE3LCJkYXRhIjp7InNlY3Rpb24iOiJCVDIifX0seyJhdCI6MTA4ODczLCJraWxsIjoibm9kZS0yIiwicmVzdGFydEFmdGVyTXMiOjEzNjJ9LHsiYXQiOjIzNjMxNywid29ybGQiOiJyYWRpb0N1dCIsIm1zIjo3MTAyNywiZGF0YSI6eyJ0cmFpbiI6OX19LHsiYXQiOjUxOTU2MSwia2lsbCI6Im5vZGUtMyIsInJlc3RhcnRBZnRlck1zIjozOTU3fSx7ImF0Ijo1MjM1MTgsIndvcmxkIjoib2JzdHJ1Y3Rpb24iLCJtcyI6MTE2MDAyLCJkYXRhIjp7InNlY3Rpb24iOiJBVDIiLCJvZmZzZXQiOjMxfX0seyJhdCI6NTI3MTEyLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjkyNDMxLCJkYXRhIjp7InNlY3Rpb24iOiJCVDEifX1dLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoibGllc05vdGljZWQiLCJtZXNzYWdlIjoiQXJlYSBsb29wcyBkaWRuJ3Qgbm90aWNlLCAzLjAgcyBvbiwgdGhhdCBCVDEncyB0cmFjayBjaXJjdWl0IHJlYWQgY2xlYXIgb3ZlciBiMSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiJhZjFjNzcyK3JhaWx3YXk9bGl0dGxlLXJhaWx3YXkiLCJ2ZXJzaW9uIjoiMS45LjAifQ',
    code: 'af1c772',
    wrong:
      "b1 stood in BT1 with no authority, and the area no longer knew it. An obstruction fell on the diamond just ahead, then a lie read BT1 clear, with the node b1's computer ran on just killed. The area took it for b1 moving on to the diamond, though b1's last report, 12 s old, had it standing there with nothing to move on.",
    fix: "A train the area doesn't know, last reported standing in the area's own track with no authority, is still there, however old the report.",
    test: 'test/interlocking/suspicion.test.ts',
  },
];
