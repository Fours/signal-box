// What `npm run hunt -- --planted <bug>` found for each planted bug (milestone 4, T6, and milestone
// 5, T7), which planted.test.ts replays. Recorded from the hunt, never edited by hand: a change to what runs draw,
// or when, moves the seeds, and the hunt records them again.
import type { PlantedBug } from '../../src/rehearsal/index.js';

/** A planted bug the hunt found, and shrank. */
export interface FoundPlanted {
  readonly bug: PlantedBug;
  readonly mix: 'all' | 'nodes' | 'network' | 'railway' | 'heavy' | 'lies';
  readonly mode: 'contract' | 'chaos';
  /**
   * The lowest seed whose run broke the invariant with the bug, and nothing before it, and not
   * without it. The site stops a run at its first violation, so one that breaks something else
   * first won't show the bug (milestone 5, T6: `clears-on-occupied`'s seed 34 stood still first).
   */
  readonly seed: number;
  /** How many seeds the hunt ran to find it. */
  readonly seedsRun: number;
  readonly invariant: string;
  readonly message: string;
  /** The seed's faults, then the shrunk plan's. */
  readonly faults: number;
  readonly shrunkTo: number;
  /** The runs its shrink took, as the hunt reported them. */
  readonly runs: number;
  readonly line: string;
}

/** A planted bug the hunt didn't find, and the test that shows why it can't break anything. */
export interface ToleratedPlanted {
  readonly bug: PlantedBug;
  readonly mix: FoundPlanted['mix'];
  readonly mode: FoundPlanted['mode'];
  /** How many seeds the hunt ran without finding it. */
  readonly seedsRun: number;
  readonly why: string;
  /** The test that shows it, from the repo's root. */
  readonly test: string;
}

/** Every planted bug, in the spec's order. */
export const PLANTED_RUNS: readonly (FoundPlanted | ToleratedPlanted)[] = [
  {
    bug: 'no-conflict-check',
    mix: 'railway',
    mode: 'contract',
    seed: 1,
    seedsRun: 17,
    invariant: 'noConflictingRoutes',
    message: 'Area single holds L_S1-L_S3 and L_S8-L_S2 at once, which conflict',
    faults: 21,
    shrunkTo: 0,
    runs: 6,
    line: 'eyJzZWVkIjoxLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbXSwidW50aWxNcyI6MTgxMTA5LCJ2aW9sYXRpb24iOnsiaW52YXJpYW50Ijoibm9Db25mbGljdGluZ1JvdXRlcyIsIm1lc3NhZ2UiOiJBcmVhIHNpbmdsZSBob2xkcyBMX1MxLUxfUzMgYW5kIExfUzgtTF9TMiBhdCBvbmNlLCB3aGljaCBjb25mbGljdCJ9LCJzY2VuYXJpb1ZlcnNpb24iOiJkMmMwNGI3K2NoYW5nZXMrcGxhbnRlZD1uby1jb25mbGljdC1jaGVjayIsInZlcnNpb24iOiIxLjguMCJ9',
  },
  {
    bug: 'points-unlocked',
    mix: 'railway',
    mode: 'contract',
    seedsRun: 1_000,
    why:
      "A train the area knows is held by its route's lock or, standing where it registered, by its " +
      'own train lock, and setRoute checks both before the locks on its points. Only a train the ' +
      'area holds nothing for reaches the checks the bug drops, and no seed made one.',
    test: 'test/interlocking/planted.test.ts',
  },
  {
    bug: 'clears-on-occupied',
    mix: 'railway',
    mode: 'contract',
    seed: 93,
    seedsRun: 93,
    invariant: 'noUnsafeAuthority',
    message: "Train b1's cab shows authority to signal L_S3 over L_T1, where train u1 is",
    faults: 21,
    shrunkTo: 2,
    runs: 201,
    line: 'eyJzZWVkIjo5MywibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjYwMTAwLCJ3b3JsZCI6InJhZGlvTG9zcyIsIm1zIjo5MjI4OSwiZGF0YSI6eyJ0cmFpbiI6OSwibG9zcyI6MC44N319LHsiYXQiOjEwNTEwMCwid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6MTYyNDEsImRhdGEiOnsidHJhaW4iOjMsImxvc3MiOjAuMTJ9fV0sInVudGlsTXMiOjEyNDYwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6Im5vVW5zYWZlQXV0aG9yaXR5IiwibWVzc2FnZSI6IlRyYWluIGIxJ3MgY2FiIHNob3dzIGF1dGhvcml0eSB0byBzaWduYWwgTF9TMyBvdmVyIExfVDEsIHdoZXJlIHRyYWluIHUxIGlzIn0sInNjZW5hcmlvVmVyc2lvbiI6ImRkYjg2NzgrY2hhbmdlcytwbGFudGVkPWNsZWFycy1vbi1vY2N1cGllZCIsInZlcnNpb24iOiIxLjguMCJ9',
  },
  {
    bug: 'releases-at-head',
    mix: 'railway',
    mode: 'contract',
    seedsRun: 1_000,
    why:
      'A section released at the head is still behind its route, which stays set, and so in the ' +
      'conflict table, until the tail leaves its last section, and a route sharing the section by ' +
      'its overlap needs it clear to clear. On every layout, releasing at the head changes no ' +
      'answer to setRoute and no aspect.',
    test: 'test/interlocking/planted.test.ts',
  },
  {
    bug: 'trusts-old-occupancy',
    mix: 'all',
    mode: 'contract',
    seedsRun: 1_000,
    why:
      'While an area is down it grants nothing, so a train can enter only track it was given, ' +
      'still locked for it. Restarted, the area has every set of points unknown and refuses ' +
      "setRoute until the field's first full report replaces every section. Only a route with no " +
      "points, three of the junction's, could clear before that report, over its own train. " +
      'Hunted on the nodes mix too, 1,000 seeds.',
    test: 'test/interlocking/planted.test.ts',
  },
  {
    bug: 'no-sequence-check',
    mix: 'lies',
    mode: 'contract',
    seed: 506,
    seedsRun: 517,
    invariant: 'liesNoticed',
    message: "Area terminus didn't notice, 3.0 s on, that T_T3's track circuit read clear over u2",
    faults: 38,
    shrunkTo: 3,
    runs: 258,
    line: 'eyJzZWVkIjo1MDYsIm1vZGUiOiJjb250cmFjdCIsInBsYW4iOlt7ImF0IjozNjIwMCwid29ybGQiOiJyYWRpb0xvc3MiLCJtcyI6MTAwMzYsImRhdGEiOnsidHJhaW4iOjQsImxvc3MiOjAuODh9fSx7ImF0Ijo1MDAwMCwid29ybGQiOiJyYWRpb0RlbGF5IiwibXMiOjEzMzEwLCJkYXRhIjp7InRyYWluIjo3LCJtYXhNcyI6NTIwMn19LHsiYXQiOjUyMjAwLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjMxNDQsImRhdGEiOnsic2VjdGlvbiI6IlRfVDMifX1dLCJ1bnRpbE1zIjo1NTIwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEgdGVybWludXMgZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgVF9UMydzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIHUyIn0sInNjZW5hcmlvVmVyc2lvbiI6IjgwZWEzYzUrY2hhbmdlcytwbGFudGVkPW5vLXNlcXVlbmNlLWNoZWNrIiwidmVyc2lvbiI6IjEuOC4wIn0',
  },
  {
    bug: 'ignores-reports',
    mix: 'lies',
    mode: 'contract',
    seed: 1,
    seedsRun: 14,
    invariant: 'liesNoticed',
    message: "Area single didn't notice, 3.0 s on, that L_T5's track circuit read clear over u4",
    faults: 26,
    shrunkTo: 1,
    runs: 16,
    line: 'eyJzZWVkIjoxLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NjcwNDcyLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjQ5NTI4LCJkYXRhIjp7InNlY3Rpb24iOiJMX1Q1In19XSwidW50aWxNcyI6NzAzNzAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoibGllc05vdGljZWQiLCJtZXNzYWdlIjoiQXJlYSBzaW5nbGUgZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgTF9UNSdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIHU0In0sInNjZW5hcmlvVmVyc2lvbiI6ImUzOWU4ZmErY2hhbmdlcytwbGFudGVkPWlnbm9yZXMtcmVwb3J0cyIsInZlcnNpb24iOiIxLjguMCJ9',
  },
  {
    bug: 'trusts-either-detector',
    mix: 'lies',
    mode: 'contract',
    seed: 6,
    seedsRun: 15,
    invariant: 'noCollision',
    message: 'The plant recorded train u4 striking the obstruction on T_T16',
    faults: 30,
    shrunkTo: 1,
    runs: 55,
    line: 'eyJzZWVkIjo2LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NjEzODc3LCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjEwNjEyMiwiZGF0YSI6eyJzZWN0aW9uIjoiVF9UMTYiLCJvZmZzZXQiOjc2fX1dLCJ1bnRpbE1zIjo2MjU5MDEsInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub0NvbGxpc2lvbiIsIm1lc3NhZ2UiOiJUaGUgcGxhbnQgcmVjb3JkZWQgdHJhaW4gdTQgc3RyaWtpbmcgdGhlIG9ic3RydWN0aW9uIG9uIFRfVDE2In0sInNjZW5hcmlvVmVyc2lvbiI6ImUzOWU4ZmErY2hhbmdlcytwbGFudGVkPXRydXN0cy1laXRoZXItZGV0ZWN0b3IiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
  },
  {
    bug: 'resets-without-agreement',
    mix: 'lies',
    mode: 'contract',
    seedsRun: 1_000,
    why:
      'A counter reset over a train still has the track circuit beside it reading the train, so ' +
      'the section reads occupied, and once the train counts out past zero the counter is ' +
      'disturbed again. Only a track circuit lying at the same moment could hide the train: ' +
      'resetOverTrain, two failures. Hunted on heavy, and on lies in chaos mode, 1,000 seeds each.',
    test: 'test/rehearsal/tolerated.test.ts',
  },
  {
    bug: 'forgets-suspicion',
    mix: 'heavy',
    mode: 'contract',
    seed: 89,
    seedsRun: 99,
    invariant: 'liesNoticed',
    message: "Area junction didn't notice, 3.0 s on, that J_T1's track circuit read clear over b1",
    faults: 59,
    shrunkTo: 7,
    runs: 503,
    line: 'eyJzZWVkIjo4OSwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjQ0Mzg3LCJwYXVzZSI6Im5vZGUtMSIsIm1zIjo0NDI0fSx7ImF0IjoxNzIzMDAsIndvcmxkIjoiZGV0ZWN0aW9uU3R1Y2siLCJtcyI6MTYxLCJkYXRhIjp7InBvaW50cyI6IkpfUDMiLCJwb3NpdGlvbiI6InJldmVyc2UifX0seyJhdCI6NTQ0NzEzLCJraWxsIjoibm9kZS0xIiwicmVzdGFydEFmdGVyTXMiOjM4ODZ9LHsiYXQiOjYwMDU3OCwiZGlzayI6ImhhbmciLCJtcyI6NzE0Mn0seyJhdCI6NjIwNTk2LCJjdXQiOiJub2RlLTEiLCJtcyI6NzE2NH0seyJhdCI6NjI3OTkyLCJ3b3JsZCI6InRyYWNrQ2lyY3VpdENsZWFyIiwibXMiOjY3NDAyLCJkYXRhIjp7InNlY3Rpb24iOiJKX1QxIn19LHsiYXQiOjYyODA1OSwibGVhdmUiOiJub2RlLTMiLCJyZWpvaW5BZnRlck1zIjo0NzR9XSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEganVuY3Rpb24gZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgSl9UMSdzIHRyYWNrIGNpcmN1aXQgcmVhZCBjbGVhciBvdmVyIGIxIn0sInNjZW5hcmlvVmVyc2lvbiI6IjA1MDdhOWUrY2hhbmdlcytwbGFudGVkPWZvcmdldHMtc3VzcGljaW9uIiwidmVyc2lvbiI6IjEuOC4wIn0',
  },
  {
    bug: 'no-correspondence',
    mix: 'lies',
    mode: 'contract',
    seed: 3,
    seedsRun: 12,
    invariant: 'liesNoticed',
    message:
      "Area terminus didn't notice, 3.0 s on, that points T_P4 read detected reverse where they didn't lie",
    faults: 29,
    shrunkTo: 1,
    runs: 135,
    line: 'eyJzZWVkIjozLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6MzU3MTAwLCJ3b3JsZCI6ImRldGVjdGlvblN0dWNrIiwibXMiOjMwNzQsImRhdGEiOnsicG9pbnRzIjoiVF9QNCIsInBvc2l0aW9uIjoicmV2ZXJzZSJ9fV0sInVudGlsTXMiOjM2MDEwMSwidmlvbGF0aW9uIjp7ImludmFyaWFudCI6ImxpZXNOb3RpY2VkIiwibWVzc2FnZSI6IkFyZWEgdGVybWludXMgZGlkbid0IG5vdGljZSwgMy4wIHMgb24sIHRoYXQgcG9pbnRzIFRfUDQgcmVhZCBkZXRlY3RlZCByZXZlcnNlIHdoZXJlIHRoZXkgZGlkbid0IGxpZSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiJlMzllOGZhK2NoYW5nZXMrcGxhbnRlZD1uby1jb3JyZXNwb25kZW5jZSIsInZlcnNpb24iOiIxLjguMCJ9',
  },
  {
    bug: 'clears-before-detection',
    mix: 'railway',
    mode: 'contract',
    seed: 1,
    seedsRun: 8,
    invariant: 'noUnsafeAuthority',
    message: "Train u1's cab shows authority to signal L_S1 across points L_P3, which are moving",
    faults: 21,
    shrunkTo: 0,
    runs: 7,
    line: 'eyJzZWVkIjoxLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbXSwidW50aWxNcyI6MTQ1MDEsInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub1Vuc2FmZUF1dGhvcml0eSIsIm1lc3NhZ2UiOiJUcmFpbiB1MSdzIGNhYiBzaG93cyBhdXRob3JpdHkgdG8gc2lnbmFsIExfUzEgYWNyb3NzIHBvaW50cyBMX1AzLCB3aGljaCBhcmUgbW92aW5nIn0sInNjZW5hcmlvVmVyc2lvbiI6ImUzOWU4ZmErY2hhbmdlcytwbGFudGVkPWNsZWFycy1iZWZvcmUtZGV0ZWN0aW9uIiwidmVyc2lvbiI6IjEuOC4wIn0',
  },
  {
    bug: 'deadline-from-answer',
    mix: 'railway',
    mode: 'contract',
    seedsRun: 1_000,
    why:
      "An authority that outlives the area's lease covers only track the area still holds locked " +
      'for the train, by its route and by occupancy, so radio delays of 10 s on every train break ' +
      'no safety invariant.',
    test: 'test/rehearsal/tolerated.test.ts',
  },
  {
    bug: 'emergency-refusable',
    mix: 'lies',
    mode: 'contract',
    seed: 19,
    seedsRun: 28,
    invariant: 'noCollision',
    message: 'The plant recorded train b2 striking the obstruction on J_T13',
    faults: 25,
    shrunkTo: 1,
    runs: 128,
    line: 'eyJzZWVkIjoxOSwibW9kZSI6ImNvbnRyYWN0IiwicGxhbiI6W3siYXQiOjk3MTAwLCJ3b3JsZCI6Im9ic3RydWN0aW9uIiwibXMiOjI3OTU3LCJkYXRhIjp7InNlY3Rpb24iOiJKX1QxMyIsIm9mZnNldCI6Mzk1fX1dLCJ1bnRpbE1zIjoxMDg1MDEsInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub0NvbGxpc2lvbiIsIm1lc3NhZ2UiOiJUaGUgcGxhbnQgcmVjb3JkZWQgdHJhaW4gYjIgc3RyaWtpbmcgdGhlIG9ic3RydWN0aW9uIG9uIEpfVDEzIn0sInNjZW5hcmlvVmVyc2lvbiI6ImUzOWU4ZmErY2hhbmdlcytwbGFudGVkPWVtZXJnZW5jeS1yZWZ1c2FibGUiLCJ2ZXJzaW9uIjoiMS44LjAifQ',
  },
  {
    bug: 'no-single-line-claim',
    mix: 'railway',
    mode: 'contract',
    seed: 2,
    seedsRun: 15,
    invariant: 'timetableRecovers',
    message:
      "The railway stood still from 552.8 s to 972.8 s, 420.0 s after a train last moved the timetable on: u1, u4 on it reached no call and didn't leave",
    faults: 21,
    shrunkTo: 0,
    runs: 6,
    line: 'eyJzZWVkIjoyLCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbXSwidW50aWxNcyI6OTcyODAxLCJ2aW9sYXRpb24iOnsiaW52YXJpYW50IjoidGltZXRhYmxlUmVjb3ZlcnMiLCJtZXNzYWdlIjoiVGhlIHJhaWx3YXkgc3Rvb2Qgc3RpbGwgZnJvbSA1NTIuOCBzIHRvIDk3Mi44IHMsIDQyMC4wIHMgYWZ0ZXIgYSB0cmFpbiBsYXN0IG1vdmVkIHRoZSB0aW1ldGFibGUgb246IHUxLCB1NCBvbiBpdCByZWFjaGVkIG5vIGNhbGwgYW5kIGRpZG4ndCBsZWF2ZSJ9LCJzY2VuYXJpb1ZlcnNpb24iOiJjMWI5ZDc0K2NoYW5nZXMrcGxhbnRlZD1uby1zaW5nbGUtbGluZS1jbGFpbSIsInZlcnNpb24iOiIxLjguMCJ9',
  },
  {
    bug: 'keeps-leftover-routes',
    mix: 'nodes',
    mode: 'contract',
    seed: 5,
    seedsRun: 18,
    invariant: 'noRoutesLeftLocked',
    message:
      'When the run ended, area single held the overlap of T_S4-L_S8 locked, for no working still running',
    faults: 40,
    shrunkTo: 1,
    runs: 146,
    line: 'eyJzZWVkIjo1LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6Njk4MDAsIndvcmxkIjoidHJhY2tDaXJjdWl0RmFpbGVkIiwibXMiOjExODMzNiwiZGF0YSI6eyJzZWN0aW9uIjoiVF9UMiJ9fV0sInZpb2xhdGlvbiI6eyJpbnZhcmlhbnQiOiJub1JvdXRlc0xlZnRMb2NrZWQiLCJtZXNzYWdlIjoiV2hlbiB0aGUgcnVuIGVuZGVkLCBhcmVhIHNpbmdsZSBoZWxkIHRoZSBvdmVybGFwIG9mIFRfUzQtTF9TOCBsb2NrZWQsIGZvciBubyB3b3JraW5nIHN0aWxsIHJ1bm5pbmcifSwic2NlbmFyaW9WZXJzaW9uIjoiYzYwMjg2YStjaGFuZ2VzK3BsYW50ZWQ9a2VlcHMtbGVmdG92ZXItcm91dGVzIiwidmVyc2lvbiI6IjEuOC4wIn0',
  },
];
