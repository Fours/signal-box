// Cross-checks on occupancy (milestone 5, T4; decision 0023): a section is believed clear only when
// its clearing is explained. The rules first, pure, on the plain line: what explains a section
// going clear, what makes it suspect and how far, what a report says, and what a restart keeps.
// Then whole runs with a train's computer and the plant's lies, standing and running, heard and
// not, the lie beginning before the train enters and after.
//
// The plain line runs T1 (400 m), S1▸, T2, T3, T4 (300 m each), S2▸, T5 (400 m) to the edge at J6,
// and back the other way from S3 on T5 to S4 on T2.
import { readFileSync } from 'node:fs';
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Indication, RadioDownlink, TrainHead } from '../../src/field/index.js';
import {
  areaModel,
  routeIsClear,
  type AreaModel,
  type AreaState,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import {
  clearingEvents,
  detectorsDisagree,
  occupiedUnder,
  reportedEvents,
  resetsAgreed,
  stoodOn,
  type HeardReport,
  type Seen,
} from '../../src/interlocking/suspicion.js';
import { loadLayout, type Layout } from '../../src/layout/index.js';
import type { TrainSpec } from '../../src/plant/index.js';
import { train } from '../plant/helpers.js';
import { journalOf, plainLine, plants, simSetup } from './helpers.js';

const layout = plainLine();
const model = areaModel(layout, 'line');
const SLACK_MS = 2_000;

/** What the field says of each section: occupied, or clear. */
const tc = (occupied: Readonly<Record<string, boolean>>): Indication[] =>
  Object.entries(occupied).map(([id, value]) => ({ kind: 'section', id, occupied: value }));

const CLEAR = { T1: false, T2: false, T3: false, T4: false, T5: false };

/**
 * One report from the field, as the actor takes it: the indications folded in, then the suspicion
 * they bring about. Returns the state after both, and the suspicion.
 */
function indicate(
  state: AreaState,
  values: readonly Indication[],
  reports: ReadonlyMap<string, HeardReport> = new Map(),
  m: AreaModel = model,
): { state: AreaState; doubts: InterlockingEvent[] } {
  const after = m.onEvent(state, { type: 'indicated', values });
  const doubts = clearingEvents(m, state, after, reports, SLACK_MS);
  return { state: doubts.reduce(m.onEvent, after), doubts };
}

/** Indications in turn, each a report of its own. Returns the state, and every suspicion. */
function run(state: AreaState, ...reports: Readonly<Record<string, boolean>>[]) {
  let now = state;
  const doubts: InterlockingEvent[] = [];
  for (const values of reports) {
    const step = indicate(now, tc(values));
    now = step.state;
    doubts.push(...step.doubts);
  }
  return { state: now, doubts };
}

const fold = (state: AreaState, ...events: InterlockingEvent[]): AreaState =>
  events.reduce(model.onEvent, state);

/** Train A at S1's berth, granted S1-S2: its authority over T1 to T4, to S2. */
function withA(): AreaState {
  const known = indicate(model.initial, tc({ ...CLEAR, T1: true })).state;
  return fold(
    known,
    { type: 'trainRegistered', train: 'A', berth: 'S1' },
    { type: 'routeSet', route: 'S1-S2', setting: 1 },
    { type: 'signalCleared', route: 'S1-S2', setting: 1 },
    {
      type: 'authorityGranted',
      train: 'A',
      version: 2,
      routes: [{ route: 'S1-S2', setting: 1 }],
      end: { signal: 'S2' },
    },
  );
}

/** Train A as `withA`, its authority on through S2-J6 to the edge of the layout at J6. */
function withAToEdge(): AreaState {
  return fold(
    withA(),
    { type: 'routeSet', route: 'S2-J6', setting: 1 },
    { type: 'signalCleared', route: 'S2-J6', setting: 1 },
    {
      type: 'authorityGranted',
      train: 'A',
      version: 3,
      routes: [
        { route: 'S1-S2', setting: 1 },
        { route: 'S2-J6', setting: 1 },
      ],
      end: { joint: 'J6' },
    },
  );
}

const up = (section: string, offset: number): TrainHead => ({ section, offset, direction: 'up' });
const report = (head: TrainHead, speed = 0): HeardReport => ({ head, speed, length: 50 });

describe('what explains a section going clear', () => {
  it('a train seen to move on into the next section, as it went occupied behind it', () => {
    const { state, doubts } = run(
      withA(),
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      { ...CLEAR, T2: true, T3: true },
      { ...CLEAR, T3: true },
    );
    expect(doubts).toEqual([]);
    expect(state.suspect).toEqual({});
    expect(state.entered).toEqual({ T3: { train: 'A', from: ['T2'], nothing: false } });
  });

  it('not a train seen to move on, while a fresh report still puts its tail in the section (T8)', () => {
    // The hunt's seed 46 of heavy, in chaos mode: J_T1's track circuit lay clear under u1's tail as
    // its head ran on, and only its next renewal, 5 s on, told the junction.
    const moving = run(withA(), { ...CLEAR, T1: true, T2: true }).state;
    const goneClear = (head: TrainHead, ageMs: number, speed = 5) =>
      indicate(
        moving,
        tc({ ...CLEAR, T2: true }),
        new Map([['A', { ...report(head, speed), ageMs }]]),
      ).doubts;
    // Its tail 40 m back in T1, past its margin of 10 m and 2 s at 5 m/s.
    expect(goneClear(up('T2', 10), 0)).toEqual([
      { type: 'sectionSuspect', section: 'T1', why: 'report', train: 'A' },
    ]);
    expect(goneClear(up('T2', 10), 2_000)).toHaveLength(1);
    // Older than the slack, or its tail within its margin of the joint: the train moved on.
    expect(goneClear(up('T2', 10), 2_500)).toEqual([]);
    expect(goneClear(up('T2', 35), 0)).toEqual([]);
    expect(goneClear(up('T2', 10), 0, 20)).toEqual([]);
    // With no age, as a report from before T8 has, it's no evidence.
    expect(
      indicate(moving, tc({ ...CLEAR, T2: true }), new Map([['A', report(up('T2', 10), 5)]]))
        .doubts,
    ).toEqual([]);
  });

  it('not a section ahead that went occupied before the train came, nor one behind', () => {
    // T3 went occupied while T2 was clear: whatever is in T3, it isn't the train from T2.
    const ahead = run(
      withA(),
      { ...CLEAR, T1: true, T3: true },
      { ...CLEAR, T1: true, T2: true, T3: true },
    );
    const cleared = indicate(ahead.state, tc({ ...CLEAR, T1: true, T3: true }));
    expect(cleared.doubts).toContainEqual({
      type: 'sectionSuspect',
      section: 'T2',
      why: 'vanished',
      train: 'A',
    });
    // A train following into T1 behind one in T2 doesn't explain T2 going clear.
    const free = run(
      model.initial,
      CLEAR,
      { ...CLEAR, T1: true },
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      { ...CLEAR, T1: true, T2: true },
    );
    expect(indicate(free.state, tc({ ...CLEAR, T1: true })).doubts[0]).toMatchObject({
      section: 'T2',
      why: 'vanished',
    });
  });

  it('a train running off the edge of the layout, and its report putting it past', () => {
    const edge = run(
      model.initial,
      CLEAR,
      { ...CLEAR, T4: true },
      { ...CLEAR, T4: true, T5: true },
      { ...CLEAR, T5: true },
      CLEAR,
    );
    expect(edge.doubts).toEqual([]);
    // T2 goes clear with T3 lying under A's head: A's report puts its tail past T2.
    const lying = run(withA(), { ...CLEAR, T1: true, T2: true }, { ...CLEAR, T2: true });
    const past = new Map([['A', report(up('T3', 120), 5)]]);
    expect(indicate(lying.state, tc(CLEAR), past).doubts).toEqual([]);
    // Unheard, or heard with its tail still in T2, nothing explains it.
    const notYet = new Map([['A', report(up('T3', 30), 5)]]);
    expect(indicate(lying.state, tc(CLEAR), notYet).doubts.map((e) => e.type)).toEqual([
      'sectionSuspect',
      'sectionSuspect',
      'sectionSuspect',
    ]);
  });

  it('not running off the edge while a fresh report puts the train still in the section (T8)', () => {
    // A runs through T4 into T5, to the edge, and T5 goes clear: a lie under a train standing in
    // it, or the train gone, by its report.
    const inT5 = run(
      withAToEdge(),
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      { ...CLEAR, T2: true, T3: true },
      { ...CLEAR, T3: true },
      { ...CLEAR, T3: true, T4: true },
      { ...CLEAR, T4: true },
      { ...CLEAR, T4: true, T5: true },
      { ...CLEAR, T5: true },
    ).state;
    const heard = (head: TrainHead, ageMs: number, speed = 0, reach?: number) =>
      new Map([
        ['A', { ...report(head, speed), ageMs, ...(reach === undefined ? {} : { reach }) }],
      ]);
    // Standing 200 m into T5, heard a moment ago: it hasn't gone. Suspect.
    expect(indicate(inT5, tc(CLEAR), heard(up('T5', 200), 500)).doubts).toEqual([
      { type: 'sectionSuspect', section: 'T5', why: 'vanished', train: 'A' },
    ]);
    // Its head 380 m in at 20 m/s: 20 m to the edge, its tail 70 m short, past the 50 m margin.
    expect(indicate(inT5, tc(CLEAR), heard(up('T5', 380), 500, 20)).doubts).toHaveLength(1);
    // Its head run 10 m off the edge at 20 m/s: its tail within the margin of it. Gone.
    expect(indicate(inT5, tc(CLEAR), heard(up('T5', 410), 500, 20)).doubts).toEqual([]);
    // Heard longer ago than the slack, or never: it may have run off since.
    expect(indicate(inT5, tc(CLEAR), heard(up('T5', 200), 2_500)).doubts).toEqual([]);
    // Unless even its reach since leaves its tail short of the edge: 2.5 s ago, standing 200 m in,
    // it can't have run 13 m, let alone 250, and its report holds it there. At 20 m/s, 380 m in, it
    // may have run 60 m, and its tail still be 10 m short; at the edge, 10 m past it.
    expect(indicate(inT5, tc(CLEAR), heard(up('T5', 200), 2_500, 0, 13)).doubts).toEqual([
      { type: 'sectionSuspect', section: 'T5', why: 'report', train: 'A' },
    ]);
    expect(indicate(inT5, tc(CLEAR), heard(up('T5', 380), 2_500, 20, 60)).doubts).toHaveLength(1);
    expect(indicate(inT5, tc(CLEAR), heard(up('T5', 400), 2_500, 20, 60)).doubts).toEqual([]);
    expect(indicate(inT5, tc(CLEAR), new Map([['A', report(up('T5', 200))]])).doubts).toEqual([]);
    // Facing in, away from the edge, its head in T5: it's there.
    const down: TrainHead = { section: 'T5', offset: 450, direction: 'down' };
    expect(indicate(inT5, tc(CLEAR), heard(down, 500, 20)).doubts).toHaveLength(1);
  });

  it('not a section found occupied with nothing come in, while a report holds a train on it (T8)', () => {
    // The hunt's seeds 680 and 101 of lies: u2, braking late, overran L_S6 into L_T10, which it had
    // no authority over, so the single line took it as nothing come in. Standing there, its track
    // circuit lay clear. Nothing had come in, so nothing was lost, and its last report was older
    // than the slack. But no train could have run off it since: its reach holds it there.
    const found = run(model.initial, CLEAR, { ...CLEAR, T3: true }).state;
    const heard = (reach?: number) =>
      new Map([
        [
          'A',
          { ...report(up('T3', 100)), ageMs: 4_000, ...(reach === undefined ? {} : { reach }) },
        ],
      ]);
    expect(indicate(found, tc(CLEAR), heard(5)).doubts).toEqual([
      { type: 'sectionSuspect', section: 'T3', why: 'report', train: 'A' },
    ]);
    // A reach past the section's end, or no reach: it may have gone.
    expect(indicate(found, tc(CLEAR), heard(250)).doubts).toEqual([]);
    expect(indicate(found, tc(CLEAR), heard()).doubts).toEqual([]);
  });

  it('a report running off the edge clears what was suspected of the train there (T8)', () => {
    // A's authority on through S2 to the edge; T5 suspect for A, its track circuit lying.
    const state = fold(run(withAToEdge(), { ...CLEAR, T1: true }).state, {
      type: 'sectionSuspect',
      section: 'T5',
      why: 'vanished',
      train: 'A',
    });
    // Still in T5, or its tail 30 m short of the edge at 5 m/s, past the 20 m margin: it stays.
    expect(reportedEvents(model, state, 'A', report(up('T5', 200), 5), SLACK_MS)).toEqual([]);
    expect(reportedEvents(model, state, 'A', report(up('T5', 420), 5), SLACK_MS)).toEqual([]);
    // Its tail within the margin of the edge: gone from T5, which nothing now suspects.
    expect(reportedEvents(model, state, 'A', report(up('T5', 440), 5), SLACK_MS)).toEqual([
      { type: 'suspicionCleared', section: 'T5', why: 'report' },
    ]);
  });

  it('nothing coming in: a track circuit failed over clear track, and repaired', () => {
    const { doubts, state } = run(model.initial, CLEAR, { ...CLEAR, T3: true }, CLEAR);
    expect(doubts).toEqual([]);
    expect(state.suspect).toEqual({});
    // With a train's authority over it, the train may have come: suspect. A report from behind it
    // doesn't say otherwise, since the report may have come late, and the train run on since.
    const ahead = run(withA(), { ...CLEAR, T1: true, T3: true }, { ...CLEAR, T1: true });
    expect(ahead.doubts).toEqual([
      { type: 'sectionSuspect', section: 'T3', why: 'vanished', train: 'A' },
      { type: 'sectionSuspect', section: 'T4', why: 'reachable', train: 'A' },
    ]);
    expect(reportedEvents(model, ahead.state, 'A', report(up('T1', 350)), SLACK_MS)).toEqual([]);
    // Seen to run on through T3 into T4, it's believed gone from T3. T4, where it stands, stays
    // suspect until it's seen to move on from there too.
    const through = run(
      ahead.state,
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      { ...CLEAR, T2: true, T3: true },
      { ...CLEAR, T3: true },
      { ...CLEAR, T3: true, T4: true },
      { ...CLEAR, T4: true },
    );
    expect(through.doubts).toEqual([{ type: 'suspicionCleared', section: 'T3', why: 'sequence' }]);
    expect(Object.keys(through.state.suspect)).toEqual(['T4']);
  });
});

describe('a train that couldn’t have gone yet (T8)', () => {
  // The line's speed is 20 m/s: no train runs faster, so one can only have moved on, or run off the
  // edge, if it had time to since the area saw the sections go occupied, the field's cycle allowed.
  const seen = (occupiedMs: Record<string, number>, length = 50): Seen => ({
    occupiedMs: new Map(Object.entries(occupiedMs)),
    lengths: new Map([['A', length]]),
  });
  const doubtsOf = (state: AreaState, values: Indication[], s: Seen) =>
    clearingEvents(
      model,
      state,
      model.onEvent(state, { type: 'indicated', values }),
      new Map(),
      SLACK_MS,
      s,
    );

  it('hasn’t run off the edge: the section and its own length more in the time it has read occupied', () => {
    // T8's last round: seed 1905 of chaos heavy, b1 on J_T10, 400 m, under a radio cut, 21.2 s
    // after it ran onto it. Here A runs onto T5, 400 m, to the edge, and T5 goes clear.
    const inT5 = run(
      withAToEdge(),
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      { ...CLEAR, T2: true, T3: true },
      { ...CLEAR, T3: true },
      { ...CLEAR, T3: true, T4: true },
      { ...CLEAR, T4: true },
      { ...CLEAR, T4: true, T5: true },
      { ...CLEAR, T5: true },
    ).state;
    // 1 s, and 2 s for the cycle: 70 m at most, not the 450 m T5 and A's 50 m need.
    expect(doubtsOf(inT5, tc(CLEAR), seen({ T5: 1_000 }))).toContainEqual({
      type: 'sectionSuspect',
      section: 'T5',
      why: 'vanished',
      train: 'A',
    });
    // 21 s: 470 m, the margin with it. It may have gone.
    expect(doubtsOf(inT5, tc(CLEAR), seen({ T5: 21_000 }))).toEqual([]);
    // With no time seen, or no length heard, it may have too.
    expect(doubtsOf(inT5, tc(CLEAR), seen({}))).toEqual([]);
    expect(
      doubtsOf(inT5, tc(CLEAR), { occupiedMs: new Map([['T5', 1_000]]), lengths: new Map() }),
    ).toEqual([]);
  });

  it('hasn’t moved on: its tail can’t have run its length since the next section went occupied', () => {
    // T8's last round: seed 1217 of chaos heavy, b1's head just into J_T10, and a lie read J_T9
    // clear 3.5 s before its tail could have left. Here A's head is into T3 and T2 goes clear.
    const into = run(
      withA(),
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      {
        ...CLEAR,
        T2: true,
        T3: true,
      },
    ).state;
    const clear = tc({ ...CLEAR, T3: true });
    // 200 m long, its tail needs 9.5 s to run 190 m: T3 has read occupied 1 s, 3 s with the cycle.
    expect(doubtsOf(into, clear, seen({ T3: 1_000 }, 200)).map((e) => e.type)).toContain(
      'sectionSuspect',
    );
    // 8 s, 10 s with the cycle: it may have.
    expect(doubtsOf(into, clear, seen({ T3: 8_000 }, 200))).toEqual([]);
    // 50 m long, it needs 2 s: the cycle alone allows it.
    expect(doubtsOf(into, clear, seen({ T3: 0 }, 50))).toEqual([]);
  });
});

describe('a train registered where another moved on from (T8)', () => {
  it('is what stands on the section: the train before having moved on explains nothing of it', () => {
    // T8's last round: seed 1959 of heavy, b1 placed onto J_T1 while an obstruction kept it
    // occupied after u1 moved on, and registered there; a lie read J_T1 clear under b1, and the
    // junction took it for u1 moving on. Here A moves on into T2, T1 stays occupied and released
    // behind A, and B is registered at S1, on T1.
    const moved = run(withA(), { ...CLEAR, T1: true, T2: true }).state;
    const left = fold(moved, {
      type: 'sectionReleased',
      route: 'S1-S2',
      setting: 1,
      section: 'T1',
    });
    expect(left.entered['T1']?.movedOn).toBe(true);
    const b = fold(left, { type: 'trainRegistered', train: 'B', berth: 'S1' });
    expect(b.entered['T1']).toEqual({ train: 'B', from: [], nothing: false });
    expect(indicate(b, tc({ ...CLEAR, T2: true })).doubts).toContainEqual(
      expect.objectContaining({ type: 'sectionSuspect', section: 'T1' }),
    );
    // One registered on a section that reads clear keeps what the area saw there.
    const clear = run(withA(), { ...CLEAR, T1: true, T2: true }, { ...CLEAR, T2: true }).state;
    const there = fold(clear, { type: 'trainRegistered', train: 'B', berth: 'S1' });
    expect(there.entered['T1']).toEqual(clear.entered['T1']);
  });
});

describe('a train that vanishes', () => {
  it('makes suspect the sections it could have reached along its authority, and no further', () => {
    const { doubts, state } = run(
      withA(),
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      CLEAR,
    );
    expect(doubts).toEqual([
      { type: 'sectionSuspect', section: 'T2', why: 'vanished', train: 'A' },
      { type: 'sectionSuspect', section: 'T3', why: 'reachable', train: 'A' },
      { type: 'sectionSuspect', section: 'T4', why: 'reachable', train: 'A' },
    ]);
    // T5, beyond S2 where A's authority ends, isn't.
    expect(Object.keys(state.suspect)).toEqual(['T2', 'T3', 'T4']);
    // Each counts as occupied: S1-S2 can't clear again, nor any route over them.
    for (const route of model.routes.values()) {
      if (route.steps.some((s) => ['T2', 'T3', 'T4'].includes(s.section))) {
        expect(routeIsClear(state, route), route.id).toBe(false);
      }
    }
  });

  it('and one the area doesn’t know, up to the next signal facing the way it ran', () => {
    const upward = run(
      model.initial,
      { ...CLEAR, T1: true },
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      CLEAR,
    );
    expect(upward.doubts).toEqual([
      { type: 'sectionSuspect', section: 'T2', why: 'vanished' },
      { type: 'sectionSuspect', section: 'T3', why: 'reachable' },
      { type: 'sectionSuspect', section: 'T4', why: 'reachable' },
    ]);
    // Running down from T4, where the area found it as it started, it could be no further than
    // S4's berth, T2.
    const downward = run(
      model.initial,
      { ...CLEAR, T4: true },
      { ...CLEAR, T4: true, T3: true },
      { ...CLEAR, T3: true },
      CLEAR,
    );
    expect(downward.doubts).toEqual([
      { type: 'sectionSuspect', section: 'T3', why: 'vanished' },
      { type: 'sectionSuspect', section: 'T2', why: 'reachable' },
    ]);
  });

  it('is believed gone once seen to move on again, or once its report puts it elsewhere', () => {
    const lost = run(withA(), { ...CLEAR, T1: true, T2: true }, { ...CLEAR, T2: true }, CLEAR);
    // Seen again in T2 and leaving it for T3, as its track circuit comes back.
    const seen = run(
      lost.state,
      { ...CLEAR, T2: true },
      { ...CLEAR, T2: true, T3: true },
      { ...CLEAR, T3: true },
    );
    expect(seen.doubts).toEqual([{ type: 'suspicionCleared', section: 'T2', why: 'sequence' }]);
    // Or heard: standing in T3, 100 m in, its tail is past T2. Not T4, ahead of it, which it
    // may have reached since it reported, nor T3, which it's on.
    const heard = reportedEvents(model, lost.state, 'A', report(up('T3', 100)), SLACK_MS);
    expect(heard).toEqual([{ type: 'suspicionCleared', section: 'T2', why: 'report' }]);
  });
});

describe('a train’s report', () => {
  it('makes suspect a section it puts the train on that reads clear', () => {
    const state = run(withA(), { ...CLEAR, T1: true, T2: true }).state;
    // T2 reads occupied, so a report from there is no disagreement.
    expect(reportedEvents(model, state, 'A', report(up('T2', 100)), SLACK_MS)).toEqual([]);
    // From T3, which reads clear: the head 100 m in, and the tail 50 m back, in T3 too.
    expect(reportedEvents(model, state, 'A', report(up('T3', 100)), SLACK_MS)).toEqual([
      { type: 'sectionSuspect', section: 'T3', why: 'report', train: 'A' },
    ]);
    // The head's own section, however far in: a train reports as its head comes into a section,
    // so that a lie under it is seen within a radio round trip. A report that beats the field's
    // makes the section suspect until the train is seen to move on from it.
    expect(reportedEvents(model, state, 'A', report(up('T3', 1), 10), SLACK_MS)).toEqual([
      { type: 'sectionSuspect', section: 'T3', why: 'report', train: 'A' },
    ]);
    // Its tail, only beyond the margin: 30 m into T3, 50 m long and moving at 10 m/s, its tail is
    // 20 m into T2, within 10 m and the 20 m it runs in staleAfterMs. T2 may have cleared rightly.
    const past = run(withA(), { ...CLEAR, T1: true, T3: true }).state;
    expect(reportedEvents(model, past, 'A', report(up('T3', 30), 10), SLACK_MS)).toEqual([]);
  });

  it('from a train the area doesn’t know says nothing, unless it’s fresh (T8)', () => {
    const state = indicate(model.initial, tc(CLEAR)).state;
    expect(reportedEvents(model, state, 'B', report(up('T3', 100)), SLACK_MS)).toEqual([]);
    expect(
      reportedEvents(model, state, 'B', { ...report(up('T3', 100)), ageMs: 2_500 }, SLACK_MS),
    ).toEqual([]);
    // The hunt's seed 46 of heavy: b1 placed onto J_T1 as it lay clear, heard but never known.
    expect(
      reportedEvents(model, state, 'B', { ...report(up('T3', 100)), ageMs: 100 }, SLACK_MS),
    ).toEqual([{ type: 'sectionSuspect', section: 'T3', why: 'report', train: 'B' }]);
  });
});

describe('a train taken up where nothing came in (T8)', () => {
  // The hunt's seed 381 of heavy on tight timings: A comes onto the railway on T1 as it reads
  // clear, so nothing the area knows came in, and registers at S1. Its radio is cut, its
  // authority lapses, and T1's track circuit lies clear under it.
  const came = indicate(indicate(model.initial, tc(CLEAR)).state, tc({ ...CLEAR, T1: true })).state;
  const registered = fold(came, { type: 'trainRegistered', train: 'A', berth: 'S1' });
  const version = registered.trains['A']?.version ?? 0;
  const lapsed = fold(registered, { type: 'authorityLapsed', train: 'A', version });

  it('goes occupied with nothing come in, as a train off the edge does before it registers', () => {
    expect(came.entered['T1']?.nothing).toBe(true);
    expect(registered.entered['T1']?.nothing).toBe(false);
  });

  it('makes suspect its section going clear once the area has forgotten the train', () => {
    expect(lapsed.trains['A']).toBeUndefined();
    expect(indicate(lapsed, tc(CLEAR)).doubts).toEqual([
      { type: 'sectionSuspect', section: 'T1', why: 'vanished' },
    ]);
    // With no train ever taken up there, it's a failed track circuit, repaired.
    expect(indicate(came, tc(CLEAR)).doubts).toEqual([]);
  });
});

describe('a train that stood between two reports (T8)', () => {
  // The hunt's seed 759 of heavy on tight timings: A, 50 m long, stands with its head 45 m into
  // T2 and 5 m of its tail on T1, inside the 10 m margin, as T1's track circuit lies clear.
  const both = run(withA(), { ...CLEAR, T1: true, T2: true }).state;
  const standing = report(up('T2', 45));
  const heard = { head: standing.head, occupied: occupiedUnder(model, both, standing) };
  const lying = indicate(both, tc({ ...CLEAR, T2: true }));

  it('keeps, with each report, the sections under the train that read occupied', () => {
    expect(heard.occupied).toEqual(['T1', 'T2']);
  });

  it('makes suspect a section it stood on that reads clear since its last report', () => {
    // T1 going clear is A's tail leaving, by its reports' margin, so nothing else suspects it.
    expect(lying.doubts).toEqual([]);
    expect(reportedEvents(model, lying.state, 'A', standing, SLACK_MS)).toEqual([]);
    expect(stoodOn(model, lying.state, 'A', standing, heard)).toEqual([
      { type: 'sectionSuspect', section: 'T1', why: 'report', train: 'A' },
    ]);
  });

  it('says nothing of a train that moved, one with no report before, or a section clear then', () => {
    expect(stoodOn(model, lying.state, 'A', report(up('T2', 46)), heard)).toEqual([]);
    expect(stoodOn(model, lying.state, 'A', standing, undefined)).toEqual([]);
    const clearThen = { ...heard, occupied: occupiedUnder(model, lying.state, standing) };
    expect(clearThen.occupied).toEqual(['T2']);
    expect(stoodOn(model, lying.state, 'A', standing, clearThen)).toEqual([]);
  });
});

describe('a crossing (T8)', () => {
  // The hunt's seed 29 of heavy: the junction's crossing halves J_T8 and J_T9 share one track
  // circuit, and b2 on J_T8 was only suspected there, not on J_T9, whose lie it lay under.
  const network = loadLayout(
    JSON.parse(readFileSync(new URL('../../layouts/network.json', import.meta.url), 'utf8')),
  );
  const junction = areaModel(network, 'junction');
  const clear = junction.onEvent(junction.initial, {
    type: 'indicated',
    values: junction.sections.map((id) => ({ kind: 'section', id, occupied: false })),
  });

  it('a fresh report on one half makes both suspect', () => {
    const onT8: HeardReport = {
      head: { section: 'J_T8', offset: 60, direction: 'down' },
      speed: 0,
      length: 50,
      ageMs: 0,
    };
    const doubts = reportedEvents(junction, clear, 'b2', onT8, SLACK_MS);
    expect(doubts).toEqual(
      expect.arrayContaining([
        { type: 'sectionSuspect', section: 'J_T8', why: 'report', train: 'b2' },
        { type: 'sectionSuspect', section: 'J_T9', why: 'report', train: 'b2' },
      ]),
    );
  });

  it('a train come into one half is lost with both, though nothing came into the other', () => {
    // The hunt's seed 346 of heavy: b2 stood in J_T8 for 10 minutes, a lie read the crossing
    // clear, and J_T9's nothing come in explained J_T8 too, so the junction gave b1 authority over
    // it. b2 here, granted J_S5-J_S6, runs from J_T7 into J_T8, which J_T9 reads occupied with.
    const all = (occupied: Readonly<Record<string, boolean>>): Indication[] =>
      junction.sections.map((id) => ({ kind: 'section', id, occupied: occupied[id] ?? false }));
    const granted = [
      { type: 'indicated', values: all({ J_T7: true }) },
      { type: 'trainRegistered', train: 'b2', berth: 'J_S5' },
      { type: 'routeSet', route: 'J_S5-J_S6', setting: 1 },
      { type: 'signalCleared', route: 'J_S5-J_S6', setting: 1 },
      {
        type: 'authorityGranted',
        train: 'b2',
        version: 2,
        routes: [{ route: 'J_S5-J_S6', setting: 1 }],
        end: { signal: 'J_S6' },
      },
    ] satisfies InterlockingEvent[];
    let state = granted.reduce(junction.onEvent, junction.initial);
    const doubts: InterlockingEvent[] = [];
    for (const values of [{ J_T7: true, J_T8: true, J_T9: true }, { J_T8: true, J_T9: true }, {}]) {
      const step = indicate(state, all(values), new Map(), junction);
      state = step.state;
      doubts.push(...step.doubts);
    }
    expect(doubts).toEqual([
      { type: 'sectionSuspect', section: 'J_T8', why: 'vanished', train: 'b2' },
      { type: 'sectionSuspect', section: 'J_T9', why: 'vanished', train: 'b2' },
    ]);
    // Nothing come into either: nothing lost.
    const empty = indicate(clear, all({ J_T8: true, J_T9: true }), new Map(), junction).state;
    expect(indicate(empty, all({}), new Map(), junction).doubts).toEqual([]);
  });

  it('a train standing under its stop holds the half its tail is on, however little of it', () => {
    // The hunt's seed 346 of heavy, shrunk: b2 stood under its stop with its head 78.7 m into
    // J_T13 and 1.3 m of its tail on J_T8, inside the margin, and a lie read the crossing clear,
    // which the sequence took as its tail leaving.
    const all = (occupied: Readonly<Record<string, boolean>>): Indication[] =>
      junction.sections.map((id) => ({ kind: 'section', id, occupied: occupied[id] ?? false }));
    const granted = [
      { type: 'indicated', values: all({ J_T8: true, J_T9: true }) },
      { type: 'trainRegistered', train: 'b2', berth: 'J_S6' },
      { type: 'routeSet', route: 'J_S6-J_S7', setting: 1 },
      { type: 'signalCleared', route: 'J_S6-J_S7', setting: 1 },
      {
        type: 'authorityGranted',
        train: 'b2',
        version: 2,
        routes: [{ route: 'J_S6-J_S7', setting: 1 }],
        end: { signal: 'J_S7' },
      },
    ] satisfies InterlockingEvent[];
    const entered = indicate(
      granted.reduce(junction.onEvent, junction.initial),
      all({ J_T8: true, J_T9: true, J_T13: true }),
      new Map(),
      junction,
    ).state;
    const stopped = junction.onEvent(entered, {
      type: 'emergencyStopped',
      train: 'b2',
      version: 3,
      at: { section: 'J_T13', direction: 'down' },
      cause: { points: 'J_P4', why: 'outOfCorrespondence' },
    });
    const standing = (holds: number): Map<string, HeardReport> =>
      new Map([
        [
          'b2',
          {
            head: { section: 'J_T13', offset: 78.7, direction: 'down' },
            speed: 0,
            length: 80,
            holds,
            ageMs: 3_000,
            reach: 10,
          },
        ],
      ]);
    expect(indicate(stopped, all({ J_T13: true }), standing(3), junction).doubts).toEqual([
      { type: 'sectionSuspect', section: 'J_T8', why: 'report', train: 'b2' },
      { type: 'sectionSuspect', section: 'J_T9', why: 'report', train: 'b2' },
    ]);
    // Not yet standing under it, holding the authority before: it may have run on, and its tail
    // off the crossing.
    expect(indicate(stopped, all({ J_T13: true }), standing(2), junction).doubts).toEqual([]);
  });
});

describe('a train the area doesn’t know, standing with no authority (milestone 7, T8)', () => {
  // The hunt's seed 725 of chaos lies on Little Railway: b1, its authority lapsed, stood in BT1. Its
  // computer's node went down, an obstruction fell on the diamond ahead, and a lie read BT1 clear,
  // which looked like b1 moving on. Its last report, 12 s old, had it standing with nothing.
  const standing: HeardReport = { ...report(up('T1', 390)), holds: 0, ageMs: 12_000, reach: 200 };
  const seemsToMoveOn = (said: HeardReport, from: AreaState = model.initial) => {
    const there = indicate(from, tc({ ...CLEAR, T1: true })).state;
    const ahead = indicate(there, tc({ ...CLEAR, T1: true, T2: true })).state;
    return indicate(ahead, tc({ ...CLEAR, T2: true }), new Map([['A', said]])).doubts;
  };
  const held = [{ type: 'sectionSuspect', section: 'T1', why: 'report', train: 'A' }];

  it('is still where it last said it was, however long ago', () => {
    expect(seemsToMoveOn(standing)).toEqual(held);
  });

  it('may have moved on if it was moving, held authority, or didn’t say', () => {
    expect(seemsToMoveOn({ ...standing, speed: 1 })).toEqual([]);
    expect(seemsToMoveOn({ ...standing, holds: 1 })).toEqual([]);
    const unsaid: HeardReport = { ...report(up('T1', 390)), ageMs: 12_000, reach: 200 };
    expect(seemsToMoveOn(unsaid)).toEqual([]);
  });

  it('may have moved on if the area has given it authority since', () => {
    expect(seemsToMoveOn(standing, withA())).toEqual([]);
  });

  it('isn’t held by its report with its head in another area’s track, which could let it on', () => {
    const network = loadLayout(
      JSON.parse(readFileSync(new URL('../../layouts/network.json', import.meta.url), 'utf8')),
    );
    const junction = areaModel(network, 'junction');
    const all = (...occupied: string[]): Indication[] =>
      junction.sections.map((id) => ({ kind: 'section', id, occupied: occupied.includes(id) }));
    // A's tail is on J_T6 from either: its head 10 m into L_T14, the single line's, or in J_T6.
    const why = (head: TrainHead) => {
      const there = indicate(junction.initial, all('J_T6'), new Map(), junction).state;
      const said = new Map([['A', { ...standing, head }]]);
      return indicate(there, all(), said, junction).doubts[0];
    };
    expect(why({ section: 'L_T14', offset: 10, direction: 'up' })).toMatchObject({
      section: 'J_T6',
      why: 'vanished',
    });
    expect(why({ section: 'J_T6', offset: 200, direction: 'up' })).toMatchObject({
      section: 'J_T6',
      why: 'report',
    });
  });
});

describe('a restart', () => {
  it('keeps every suspicion, and what came into each section, as it forgets what it knew', () => {
    const lost = run(
      withA(),
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      CLEAR,
    ).state;
    const started = model.onEvent(lost, { type: 'started' });
    expect(started.suspect).toEqual(lost.suspect);
    expect(started.sections.T2?.occupied).toBe('unknown');
    // Heard again, every suspect section still counts as occupied.
    const again = indicate(started, tc(CLEAR)).state;
    expect(again.suspect).toEqual(lost.suspect);
  });

  it('doesn’t trust clear a section a train was in when it went down, unless explained', () => {
    const inT3 = run(
      withA(),
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      { ...CLEAR, T2: true, T3: true },
      { ...CLEAR, T3: true },
    ).state;
    const started = model.onEvent(inT3, { type: 'started' });
    expect(started.entered.T3).toEqual({ train: 'A', from: ['T2'], nothing: false });
    // T3 comes clear from unknown, and nothing says where A went.
    expect(indicate(started, tc(CLEAR)).doubts).toEqual([
      { type: 'sectionSuspect', section: 'T3', why: 'vanished', train: 'A' },
      { type: 'sectionSuspect', section: 'T4', why: 'reachable', train: 'A' },
    ]);
    // A section clear when it went down comes clear again with nothing to explain.
    expect(indicate(started, tc({ ...CLEAR, T3: true })).doubts).toEqual([]);
    // Its report, standing well into T4, explains T3.
    const past = new Map([['A', report(up('T4', 200))]]);
    expect(indicate(started, tc({ ...CLEAR, T4: true }), past).doubts).toEqual([]);
  });
});

/** The plain line with an axle counter on each section but T1. */
function counted(): Layout {
  const file = new URL('../fixtures/layouts/plain-line.json', import.meta.url);
  const spec = JSON.parse(readFileSync(file, 'utf8')) as { sections: { id: string }[] };
  return loadLayout({
    ...spec,
    sections: spec.sections.map((s) => (s.id === 'T1' ? s : { ...s, axleCounter: true })),
  });
}

describe('two detectors', () => {
  const m = areaModel(counted(), 'line');
  const both = (id: string, track: boolean, axle: boolean, disturbed = false): Indication[] => [
    { kind: 'section', id, occupied: track },
    { kind: 'axleCounter', id, occupied: axle, disturbed },
  ];
  const allClear = ['T2', 'T3', 'T4', 'T5'].flatMap((id) => both(id, false, false));
  const known = indicate(m.initial, [...tc({ T1: false }), ...allClear], new Map(), m).state;

  it('explain a section going clear when both read clear, and say where they disagree', () => {
    const vanish = indicate(known, both('T3', true, true), new Map(), m).state;
    expect(indicate(vanish, both('T3', false, false), new Map(), m).doubts).toEqual([]);
    const tcOnly = indicate(known, both('T3', true, false), new Map(), m).state;
    expect(detectorsDisagree(m, tcOnly)).toEqual(['T3']);
    // A disturbed counter has lost its count: it reads occupied, and disagrees with nothing.
    const lostCount = indicate(known, both('T3', false, true, true), new Map(), m).state;
    expect(detectorsDisagree(m, lostCount)).toEqual([]);
  });

  it('clear a suspicion once both come to read clear together', () => {
    const doubted = m.onEvent(indicate(known, both('T3', true, false), new Map(), m).state, {
      type: 'sectionSuspect',
      section: 'T3',
      why: 'detectors',
    });
    expect(indicate(doubted, both('T3', false, false), new Map(), m).doubts).toEqual([
      { type: 'suspicionCleared', section: 'T3', why: 'detectors' },
    ]);
  });

  it('let a disturbed counter be reset only while its track circuit reads clear, and it isn’t suspect', () => {
    const lostCount = indicate(known, both('T3', false, true, true), new Map(), m).state;
    expect(resetsAgreed(m, lostCount)).toEqual(['T3']);
    expect(resetsAgreed(m, indicate(lostCount, tc({ T3: true }), new Map(), m).state)).toEqual([]);
    const doubted = m.onEvent(lostCount, { type: 'sectionSuspect', section: 'T3', why: 'report' });
    expect(resetsAgreed(m, doubted)).toEqual([]);
  });
});

describe('an area on the plant', () => {
  let kit: TestKit;

  beforeEach(() => {
    kit = createTestKit({ seed: 1 });
    plants.length = 0;
  });

  afterEach(async () => {
    expect(kit.logs.filter((l) => l.level === 'error')).toEqual([]);
    for (const plant of plants) {
      expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
    }
    await kit.shutdown();
  });

  /**
   * A cab train slow enough to catch each step of its run, and fast enough to reach S2 within its
   * authority's time with its radio cut.
   */
  const SLOW: Partial<TrainSpec> = { maxSpeed: 20, driver: 'cab' };

  function plantSetup(l: Layout = layout) {
    const t = simSetup(kit, l);
    const odometry = () => {
      const read = t.plant.cab.read('A');
      if (read.type !== 'odometry') throw new Error('Train A has gone');
      return read;
    };
    const until = async (check: () => boolean, maxMs = 300_000): Promise<void> => {
      const limit = kit.scheduler.now() + maxMs;
      while (!check()) {
        if (kit.scheduler.now() >= limit) throw new Error(`Gave up waiting at ${String(limit)}`);
        await t.to(kit.scheduler.now() + 100);
      }
    };
    /** Each state of the area's journal, in order, with the event that made it. */
    const states = async (): Promise<{ event: InterlockingEvent; state: AreaState }[]> => {
      let state = model.initial;
      return (await journalOf(t.persistence, l, 'line')).map((event) => {
        state = areaModel(l, 'line').onEvent(state, event);
        return { event, state };
      });
    };
    return { ...t, odometry, until, states };
  }

  type Case = {
    readonly name: string;
    /** The section that lies: T3, which A runs through, or T4, where it stands at S2. */
    readonly lies: 'T3' | 'T4';
    readonly heard: boolean;
    readonly before: boolean;
  };
  const cases: Case[] = [];
  for (const [name, lies] of [
    ['running', 'T3'],
    ['standing', 'T4'],
  ] as const) {
    for (const heard of [true, false]) {
      for (const before of [false, true]) {
        cases.push({
          name: `${name} through it, ${heard ? 'heard' : 'unheard'}, the lie beginning ${before ? 'before' : 'after'} it enters`,
          lies,
          heard,
          before,
        });
      }
    }
  }

  it.each(cases)(
    'a track circuit lying under a train $name is suspect, and no route over it clears',
    async (c) => {
      const t = plantSetup();
      t.plant.placeTrain(train('A', { section: 'T1', offset: 350, direction: 'up' }, SLOW));
      t.sim.startTrain('A');
      const lie = () => t.plant.beginFault({ kind: 'trackCircuitClear', section: c.lies });
      if (c.before) lie();
      await t.to(2_000);
      expect(await t.set('S1-S2')).toEqual({ ok: true });
      if (!c.heard) {
        // Late enough that the authority it holds lasts it to S2.
        await t.until(() => t.odometry().head.section === 'T2' && t.odometry().head.offset > 150);
        t.plant.cutRadio('A', true);
      }
      if (!c.before) {
        await t.until(() => {
          const { head, speed } = t.odometry();
          return head.section === c.lies && (c.lies === 'T3' ? head.offset > 80 : speed === 0);
        });
        lie();
      }
      await t.until(() => t.odometry().speed === 0 && t.odometry().head.section === 'T4');
      await t.to(kit.scheduler.now() + 5_000);

      const states = await t.states();
      const suspected = states.filter(
        (
          s,
        ): s is {
          event: Extract<InterlockingEvent, { type: 'sectionSuspect' }>;
          state: AreaState;
        } => s.event.type === 'sectionSuspect' && s.event.section === c.lies,
      );
      expect(suspected.length, 'made suspect').toBeGreaterThan(0);
      expect(['vanished', 'reachable', 'report']).toContain(suspected[0]?.event.why);
      expect(suspected[0]?.event.train).toBe('A');
      // While it's suspect, no route over it may clear but the one A holds.
      for (const { state } of states) {
        if (state.suspect[c.lies] === undefined) continue;
        for (const route of model.routes.values()) {
          if (route.id === 'S1-S2') continue;
          if (route.steps.some((s) => s.section === c.lies)) {
            expect(routeIsClear(state, route), route.id).toBe(false);
          }
        }
      }
      const status = await t.status();
      if (c.lies === 'T4') {
        // A stands on the lie: still suspect, still occupied to the area.
        expect(status.sections.T4).toMatchObject({ occupied: true });
        expect(status.sections.T4?.suspect).toBeDefined();
      } else if (c.heard) {
        // A has passed T3, and its reports say so.
        expect(status.sections.T3?.suspect).toBeUndefined();
      } else {
        // Unheard, nothing explains T3: it stays suspect.
        expect(status.sections.T3?.suspect).toBeDefined();
      }
    },
    60_000,
  );

  it('believes a train gone off the edge, though a lie hid how long it had been there (T8)', async () => {
    // Milestone 7, T8: seed 2009 of chaos heavy. b1 ran 13 s into J_T10 under a lie, so the area
    // timed it from the lie's end, and suspected it of vanishing as it ran off the edge, for good.
    const t = plantSetup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 350, direction: 'up' }, SLOW));
    t.sim.startTrain('A');
    await t.to(2_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    expect(await t.set('S2-J6')).toEqual({ ok: true });
    await t.until(() => t.odometry().head.section === 'T4');
    const lie = t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T5' });
    await t.until(() => t.odometry().head.section === 'T5' && t.odometry().head.offset > 250);
    expect((await t.status()).sections.T5?.suspect).toBeDefined();
    t.plant.endFault(lie);
    await t.until(() => t.plant.record.some((r) => r.type === 'trainGone'));
    await t.to(kit.scheduler.now() + 1_000);
    const { sections, trains } = await t.status();
    expect(sections.T5).toEqual({ occupied: false, lockedBy: [] });
    expect(trains).toEqual({});
  });

  it('leaves nothing suspect after a track circuit fails over clear track and is repaired', async () => {
    const t = plantSetup();
    await t.to(1_000);
    t.plant.failTrackCircuit('T3', true);
    await t.to(5_000);
    t.plant.failTrackCircuit('T3', false);
    await t.to(8_000);
    expect((await t.events()).filter((e) => e.type === 'sectionSuspect')).toEqual([]);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.to(10_000);
    expect(t.lamp('S1')).toBe('proceed');
  });

  it('restarted over a suspect section, still holds it suspect', async () => {
    const t = plantSetup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 350, direction: 'up' }, SLOW));
    t.sim.startTrain('A');
    await t.to(2_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.until(() => t.odometry().head.section === 'T4');
    t.plant.cutRadio('A', true);
    await t.until(() => t.odometry().speed === 0);
    t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T4' });
    await t.to(kit.scheduler.now() + 2_000);
    const before = (await t.status()).sections.T4;
    expect(before).toMatchObject({ occupied: true, suspect: 'vanished' });
    t.sim.restartArea('line');
    await t.to(kit.scheduler.now() + 6_000);
    // Heard again after the restart, T4 reads clear, but it's as suspect as it was.
    expect((await t.events()).filter((e) => e.type === 'started')).toHaveLength(2);
    expect((await t.status()).sections.T4).toEqual(before);
  });

  it('hears a report that came as it started, once the field has reported the sections (T8)', async () => {
    // The hunt's seed 517 of lies: the terminus started with T_T7's track circuit lying clear
    // under u2, whose report came before the field's first full report. Every section unknown, the
    // report could suspect nothing, and u2's next came 5 s on.
    const t = plantSetup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 350, direction: 'up' }, SLOW));
    t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T1' });
    const radio = kit.probe<RadioDownlink>('radio-A');
    t.area.tell({
      type: 'report',
      train: 'A',
      seq: 1,
      sentAt: kit.scheduler.now(),
      head: { section: 'T1', offset: 350, direction: 'up' },
      speed: 0,
      length: 50,
      holds: 0,
      replyTo: radio.ref,
    });
    await t.to(1_000);
    expect((await t.status()).sections.T1).toEqual({
      occupied: true,
      lockedBy: [],
      suspect: 'report',
    });
    expect(radio.messages()).toEqual([]);
  });

  it('keeps where a train it doesn’t know said it was, for a section going clear (T8)', async () => {
    // T8's last round: seed 1637 of chaos heavy, b1 standing unregistered on J_T1, its report 1.4 s
    // old thrown away as a lie read J_T1 clear, and its next 3.7 s on. Here A stands in T1 facing
    // down, at no berth, and reports once before T1's track circuit lies.
    const t = plantSetup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 200, direction: 'down' }, SLOW));
    await t.to(1_000);
    const radio = kit.probe<RadioDownlink>('radio-A');
    t.area.tell({
      type: 'report',
      train: 'A',
      seq: 1,
      sentAt: kit.scheduler.now(),
      head: { section: 'T1', offset: 200, direction: 'down' },
      speed: 0,
      length: 50,
      holds: 0,
      replyTo: radio.ref,
    });
    await t.to(1_500);
    expect(radio.messages()).toEqual([
      expect.objectContaining({ type: 'noAuthority', why: 'unregistered' }),
    ]);
    t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T1' });
    await t.to(2_500);
    expect((await t.status()).sections.T1).toMatchObject({ suspect: 'report' });
    // It answers it nothing more, and holds it to nothing.
    expect(radio.messages()).toEqual([]);
    expect((await t.status()).trains).toEqual({});
  });

  it('keeps that it stood with no authority, past any reach it could have run (milestone 7, T8)', async () => {
    const t = plantSetup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 200, direction: 'down' }, SLOW));
    await t.to(1_000);
    t.area.tell({
      type: 'report',
      train: 'A',
      seq: 1,
      sentAt: kit.scheduler.now(),
      head: { section: 'T1', offset: 200, direction: 'down' },
      speed: 0,
      length: 50,
      holds: 0,
      replyTo: kit.probe<RadioDownlink>('radio-A').ref,
    });
    // Half a minute on, something falls on T2, and a lie reads T1 clear over A.
    await t.to(31_000);
    t.plant.occupyByHand('T2', true);
    await t.to(32_000);
    t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T1' });
    await t.to(33_000);
    expect((await t.status()).sections.T1).toMatchObject({ suspect: 'report' });
  });

  it('suspects detectors that disagree for two cycles, believes them once they agree, and resets a lost count', async () => {
    const l = counted();
    const t = plantSetup(l);
    await t.to(1_000);
    // Something on T3 that no counting head saw.
    t.plant.occupyByHand('T3', true);
    await t.to(1_600);
    expect((await t.status()).sections.T3?.suspect).toBeUndefined();
    await t.to(3_000);
    expect((await t.status()).sections.T3).toMatchObject({ occupied: true, suspect: 'detectors' });
    t.plant.occupyByHand('T3', false);
    await t.to(4_000);
    expect((await t.status()).sections.T3).toEqual({ occupied: false, lockedBy: [] });
    expect(await t.events()).toContainEqual({
      type: 'suspicionCleared',
      section: 'T3',
      why: 'detectors',
    });

    // T4's counter loses its count. Once its fault is over, and its track circuit reads clear, the
    // area resets it, and believes it clear again.
    t.plant.failTrackCircuit('T4', true);
    await t.to(4_500);
    const id = t.plant.beginFault({ kind: 'axleCounterDisturbed', section: 'T4' });
    await t.to(5_000);
    t.plant.endFault(id);
    await t.to(9_000);
    // Not while its track circuit reads occupied.
    expect(t.entries('axleCount').filter((r) => r.cause === 'reset')).toEqual([]);
    t.plant.failTrackCircuit('T4', false);
    await t.to(12_000);
    expect(t.entries('axleCount').filter((r) => r.cause === 'reset')).toHaveLength(1);
    expect(t.plant.snapshot().axleCounters['T4']).toEqual({ count: 0, disturbed: false });
    expect((await t.status()).sections.T4?.occupied).toBe(false);
  });
});
