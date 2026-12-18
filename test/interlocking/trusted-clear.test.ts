// Milestone 4's rules that took a reading of clear as proof (milestone 5, "Milestone 4's rules that
// trust a reading of clear"; decision 0023). The hunt's fixes in milestone 4 kept the railway
// moving after restarts and failed track circuits by trusting clear in more places, each exactly
// where a lie bites. For each, a plan made by hand with a lie where the rule reads clear: first
// what the rule did with the lie taken as the truth, then that it now releases nothing ahead of a
// train and gives no train authority over another, since every one reads "known clear and not
// suspect". The area is driven as its actor drives it: each report from the field folded in, then
// the suspicion it brings, then the releases; each train's report, what it says of where the train
// is, then what it decides.
import { describe, expect, it } from 'vitest';
import type { Indication, RadioUplink, TrainHead } from '../../src/field/index.js';
import {
  areaModel,
  releasesOf,
  reportEvents,
  resumeOf,
  type AreaModel,
  type AreaState,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import {
  clearingEvents,
  reportedEvents,
  type HeardReport,
} from '../../src/interlocking/suspicion.js';
import type { Layout } from '../../src/layout/index.js';
import { plainLine, twoAreas } from './helpers.js';

const SLACK_MS = 2_000;

/** An area driven by hand, as its actor drives it. */
function driven(layout: Layout, area: string) {
  const model: AreaModel = areaModel(layout, area);
  const reports = new Map<string, HeardReport>();
  let state = model.initial;
  const journal: InterlockingEvent[] = [];
  const apply = (events: readonly InterlockingEvent[]) => {
    for (const e of events) {
      journal.push(e);
      state = model.onEvent(state, e);
    }
  };
  return {
    model,
    get state() {
      return state;
    },
    journal,
    apply,
    /** A report from the field, with what it brings about. Returns what was persisted. */
    field(occupied: Readonly<Record<string, boolean>>): InterlockingEvent[] {
      const values = Object.entries(occupied).map(([id, value]): Indication => ({
        kind: 'section',
        id,
        occupied: value,
      }));
      const before = state;
      const indicated: InterlockingEvent = { type: 'indicated', values };
      const after = model.onEvent(before, indicated);
      const doubts = clearingEvents(model, before, after, reports, SLACK_MS);
      const releases = releasesOf(model, before, doubts.reduce(model.onEvent, after));
      const events = [indicated, ...doubts, ...releases];
      apply(events);
      return events;
    },
    /** A train's report, with what it brings about. Returns what was persisted. */
    report(train: string, head: TrainHead, speed = 0): InterlockingEvent[] {
      const msg = {
        type: 'report',
        train,
        seq: 1,
        sentAt: 0,
        head,
        speed,
        length: 50,
        holds: 0,
      } as RadioUplink;
      reports.set(train, msg);
      const doubts = reportedEvents(model, state, train, msg, SLACK_MS);
      const believed = doubts.reduce(model.onEvent, state);
      const heads = new Map([...reports].map(([t, r]) => [t, r.head]));
      const freed = doubts.some((e) => e.type === 'suspicionCleared')
        ? releasesOf(model, state, believed, heads)
        : [];
      const heard = freed.reduce(model.onEvent, believed);
      const events = [
        ...doubts,
        ...freed,
        ...reportEvents(model, heard, msg, new Set([train]), new Set()),
      ];
      apply(events);
      return events;
    },
  };
}

/** The same state, with every suspicion forgotten: the reading of clear taken as the truth. */
const trusting = (state: AreaState): AreaState => ({ ...state, suspect: {} });

/** What milestone 4 released on a report from the field, believing every clearing. */
function trustedField(a: ReturnType<typeof driven>, occupied: Readonly<Record<string, boolean>>) {
  const values = Object.entries(occupied).map(([id, value]): Indication => ({
    kind: 'section',
    id,
    occupied: value,
  }));
  const before = trusting(a.state);
  return releasesOf(a.model, before, a.model.onEvent(before, { type: 'indicated', values }));
}

/** A report from train A, 50 m long, standing. */
const reportOf = (head: TrainHead): RadioUplink =>
  ({
    type: 'report',
    train: 'A',
    seq: 1,
    sentAt: 0,
    head,
    speed: 0,
    length: 50,
    holds: 0,
  }) as RadioUplink;

/** What milestone 4 decided on A's report, believing every clearing. */
const trustedReport = (a: ReturnType<typeof driven>, head: TrainHead) =>
  reportEvents(a.model, trusting(a.state), reportOf(head), new Set(['A']), new Set());

const up = (section: string, offset: number): TrainHead => ({ section, offset, direction: 'up' });
const released = (events: readonly InterlockingEvent[]) =>
  events.filter((e) => e.type === 'sectionReleased').map((e) => e.section);

const CLEAR = { T1: false, T2: false, T3: false, T4: false, T5: false };

/** The plain line, with train A at S1 and granted S1-S2, over T2, T3 and T4 to S2. */
function plainWithA() {
  const a = driven(plainLine(), 'line');
  a.field({ ...CLEAR, T1: true });
  a.apply([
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
  ]);
  return a;
}

describe('milestone 4’s rules that trusted clear, each with a lie where it reads clear', () => {
  it('release-after-restart: a front come known clear from unknown, the section ahead occupied', () => {
    const a = plainWithA();
    a.field({ ...CLEAR, T1: true, T2: true });
    a.field({ ...CLEAR, T2: true });
    a.field({ ...CLEAR, T2: true, T3: true });
    expect(released(a.field({ ...CLEAR, T3: true }))).toEqual(['T2']);
    // The area goes down with A in T3. While it's down, A's head runs into T4. Back, it finds T4
    // occupied and T3 clear, which lies: A's tail is still in it.
    a.apply([{ type: 'started' }]);
    const back = { ...CLEAR, T3: false, T4: true };
    expect(released(trustedField(a, back))).toEqual(['T3']);
    // T3 came clear with nothing seen to explain it.
    const events = a.field(back);
    expect(events).toContainEqual({
      type: 'sectionSuspect',
      section: 'T3',
      why: 'vanished',
      train: 'A',
    });
    expect(released(events)).toEqual([]);
    // Nor does A's report, 20 m into T4, its tail 30 m back in T3.
    expect(released(a.report('A', up('T4', 20)))).toEqual([]);
    expect(a.state.routes['S1-S2']?.locked).toEqual(['T3', 'T4']);
    // Once its report puts it clear of T3, T3 is believed, and releases.
    const clear = a.report('A', up('T4', 150));
    expect(clear).toContainEqual({ type: 'suspicionCleared', section: 'T3', why: 'report' });
    expect(released(clear)).toEqual(['T3']);
  });

  it('restart-before-release: a report releasing what reads clear behind its head', () => {
    const a = plainWithA();
    a.field({ ...CLEAR, T1: true, T2: true });
    a.field({ ...CLEAR, T2: true });
    a.field({ ...CLEAR, T2: true, T3: true });
    a.apply([{ type: 'started' }]);
    // Back, T2 reads clear, and lies: A's tail is still in it, its head 20 m into T3. A was seen
    // to move on into T3 before the area went down, so the sequence can't tell.
    a.field({ ...CLEAR, T3: true });
    const head = up('T3', 20);
    expect(released(trustedReport(a, head))).toEqual(['T2']);
    // A's report puts its tail in T2: suspect, so nothing releases it.
    const events = a.report('A', head);
    expect(events[0]).toEqual({ type: 'sectionSuspect', section: 'T2', why: 'report', train: 'A' });
    expect(released(events)).toEqual([]);
    expect(a.state.routes['S1-S2']?.locked).toEqual(['T2', 'T3', 'T4']);
  });

  it('platform-held: a train standing in a route’s last section lets the route go', () => {
    const a = plainWithA();
    a.field({ ...CLEAR, T1: true, T2: true });
    a.field({ ...CLEAR, T2: true });
    a.field({ ...CLEAR, T2: true, T3: true });
    a.field({ ...CLEAR, T3: true });
    a.field({ ...CLEAR, T3: true, T4: true });
    a.apply([{ type: 'overlapReleased', route: 'S1-S2', setting: 1 }]);
    // A stands at S2, 20 m into T4, its tail 30 m back in T3, which lies clear. To the field it
    // looks like A moving on, so T3 releases behind it.
    expect(released(a.field({ ...CLEAR, T4: true }))).toEqual(['T3']);
    const head = up('T4', 20);
    // Believing T3, the route goes once A stands, and T3 with it: free for any route.
    expect(trustedReport(a, head).map((e) => e.type)).toContain('routeReleased');
    // A's report puts its tail in T3, which reads clear: T3 is suspect before the route goes, and
    // counts as occupied for every route over it.
    const events = a.report('A', head);
    expect(events[0]).toEqual({ type: 'sectionSuspect', section: 'T3', why: 'report', train: 'A' });
    expect(a.state.suspect.T3).toEqual({ why: 'report', train: 'A' });
    // Until A's report puts its tail clear of T3.
    expect(a.report('A', up('T4', 200))[0]).toEqual({
      type: 'suspicionCleared',
      section: 'T3',
      why: 'report',
    });
    expect(a.state.suspect).toEqual({});
  });

  it('front-failed: a front released when it and the sections up to an occupied one read clear', () => {
    const a = plainWithA();
    a.field({ ...CLEAR, T1: true, T2: true });
    a.field({ ...CLEAR, T2: true });
    a.field({ ...CLEAR, T2: true, T3: true });
    expect(released(a.field({ ...CLEAR, T3: true }))).toEqual(['T2']);
    // A stands in T3, whose track circuit lies: it vanished, so T3 and T4 are suspect.
    a.field(CLEAR);
    expect(Object.keys(a.state.suspect)).toEqual(['T3', 'T4']);
    // T4's track circuit fails, occupied. Believing T3, A must be in T4: T3 releases under it.
    expect(released(trustedField(a, { ...CLEAR, T4: true }))).toEqual(['T3']);
    expect(released(a.field({ ...CLEAR, T4: true }))).toEqual([]);
    expect(a.state.routes['S1-S2']?.locked).toEqual(['T3', 'T4']);
  });

  it('taken-up-in-route: a train taken up again inside a route whose sections ahead read clear', () => {
    const a = plainWithA();
    a.field({ ...CLEAR, T1: true, T2: true });
    a.field({ ...CLEAR, T2: true });
    a.field({ ...CLEAR, T2: true, T3: true });
    a.field({ ...CLEAR, T3: true });
    // A's authority lapses as it stands in T3. Ahead, T4 lies clear over train B, which the area
    // suspected when B's report put it there.
    a.apply([
      { type: 'authorityLapsed', train: 'A', version: 2 },
      { type: 'sectionSuspect', section: 'T4', why: 'report', train: 'B' },
    ]);
    const report = { head: up('T3', 100), speed: 0 };
    expect(resumeOf(a.model, trusting(a.state), report)).toMatchObject({
      route: 'S1-S2',
      section: 'T3',
    });
    expect(resumeOf(a.model, a.state, report)).toBeNull();
    expect(a.report('A', up('T3', 100)).map((e) => e.type)).not.toContain('trainResumed');
  });

  it('ran-on-past: a train let go once its report is past the boundary and its track reads clear', () => {
    const w = driven(twoAreas(), 'west');
    const all = { W1: false, W2: false, W3: false, E1: false, E2: false };
    w.field({ ...all, W2: true });
    w.apply([
      { type: 'trainRegistered', train: 'A', berth: 'W_S3' },
      { type: 'routeSet', route: 'W_S3-E_S1', setting: 1 },
      { type: 'fringeHeld', by: 'east', routes: [{ route: 'W_S3-E_S1', setting: 1 }] },
      { type: 'signalCleared', route: 'W_S3-E_S1', setting: 1 },
      {
        type: 'authorityGranted',
        train: 'A',
        version: 2,
        routes: [{ route: 'W_S3-E_S1', setting: 1 }],
        end: { boundary: 'E_S1', next: 'east' },
      },
    ]);
    w.field({ ...all, W2: true, W3: true });
    w.field({ ...all, W3: true });
    w.field({ ...all, W3: true, E1: true });
    // W3 lies clear as A's head runs into the east's own track: its tail is still in W3.
    w.field({ ...all, E1: true });
    const head = up('E1', 20);
    const msg = { ...reportOf(head), speed: 2 };
    const trusted = reportEvents(w.model, trusting(w.state), msg, new Set(['A']), new Set());
    expect(trusted).toContainEqual({ type: 'trainLeft', train: 'A' });
    // Its report puts its tail over W3: suspect, so A isn't let go while the area may yet need
    // its reports to clear it.
    const events = w.report('A', head, 2);
    expect(events[0]).toEqual({ type: 'sectionSuspect', section: 'W3', why: 'report', train: 'A' });
    expect(events).not.toContainEqual({ type: 'trainLeft', train: 'A' });
    expect(w.state.trains.A).toBeDefined();
    // Once its report puts it wholly past, it is.
    const past = w.report('A', up('E1', 150), 2);
    expect(past).toContainEqual({ type: 'suspicionCleared', section: 'W3', why: 'report' });
    expect(past).toContainEqual({ type: 'trainLeft', train: 'A' });
  });
});
