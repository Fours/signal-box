// What `npm run hunt -- --planted <bug>` found for each planted bug (milestone 4, T6), which
// planted.test.ts replays. Recorded from the hunt, never edited by hand: a change to what runs draw,
// or when, moves the seeds, and the hunt records them again.
import type { PlantedBug } from '../../src/rehearsal/index.js';

/** A planted bug the hunt found, and shrank. */
export interface FoundPlanted {
  readonly bug: PlantedBug;
  readonly mix: 'all' | 'nodes' | 'network' | 'railway' | 'heavy';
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
