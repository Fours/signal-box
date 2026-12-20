// The emergency stop's rules (milestone 5, T6; decision 0025), pure: what stops a train, what may
// be the train itself, what the stop does to its authority and what the train hears, and what
// lifts it. Whole runs, with the plant's obstructions and failed track circuits, are in
// test/rehearsal/emergency.test.ts.
//
// The plain line runs T1 (400 m), S1▸, T2, T3, T4 (300 m each), S2▸, T5 (400 m) to the edge at J6.
import { readFileSync } from 'node:fs';
import { createTestKit } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import type { Indication, TrainHead } from '../../src/field/index.js';
import {
  areaModel,
  causeAhead,
  causeUnderTrain,
  clearAhead,
  downlinkOf,
  emergencyEvents,
  emergencyReach,
  grantEvents,
  interlocking,
  liftEvents,
  reportEvents,
  routeIsClear,
  standingUnderStop,
  type AreaModel,
  type AreaState,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import { stepsAhead } from '../../src/interlocking/emergency.js';
import { reportedEvents } from '../../src/interlocking/suspicion.js';
import type { TrainAuthority } from '../../src/interlocking/protocol.js';
import { loadLayout } from '../../src/layout/index.js';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { builtIn } from '../plant/helpers.js';
import { plainLine } from './helpers.js';

const layout = plainLine();
const model = areaModel(layout, 'line');

const tc = (occupied: Readonly<Record<string, boolean>>): Indication[] =>
  Object.entries(occupied).map(([id, value]) => ({ kind: 'section', id, occupied: value }));
const CLEAR = { T1: false, T2: false, T3: false, T4: false, T5: false };

const foldIn = (m: AreaModel, state: AreaState, ...events: InterlockingEvent[]): AreaState =>
  events.reduce(m.onEvent, state);
const fold = (state: AreaState, ...events: InterlockingEvent[]) => foldIn(model, state, ...events);

/** Train A registered at S1 and granted S1-S2, its authority over T1 to T4, to S2. */
const withA_decisions: InterlockingEvent[] = [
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
];

/** Train A granted S1-S2, its authority over T1 to T4, to S2, with its head in T2. */
function withA(): AreaState {
  return fold(
    model.initial,
    { type: 'started', correspondence: true },
    { type: 'indicated', values: tc({ ...CLEAR, T1: true }) },
    ...withA_decisions,
    { type: 'indicated', values: tc({ ...CLEAR, T1: true, T2: true }) },
  );
}

const up = (section: string, offset: number): TrainHead => ({ section, offset, direction: 'up' });
/** Where A is: its head 100 m into T2, and as far past as it may have run. */
const at = (reach = 10) => ({ head: up('T2', 100), reach });
const ahead = (state: AreaState, reach = 10, reported = true) =>
  causeAhead(model, state, 'A', at(reach), reported);

describe('what stops a train', () => {
  it('a section of its authority ahead of it going occupied, unknown or suspect', () => {
    const state = withA();
    expect(ahead(state)).toBeNull();
    const occupied = fold(state, { type: 'indicated', values: tc({ T4: true }) });
    expect(ahead(occupied)).toEqual({
      at: { section: 'T2', direction: 'up' },
      cause: { section: 'T4', why: 'occupied' },
    });
    const lost = fold(state, { type: 'indicationsLost', ids: ['T3'] });
    expect(ahead(lost)?.cause).toEqual({ section: 'T3', why: 'unknown' });
    const suspect = fold(state, { type: 'sectionSuspect', section: 'T4', why: 'detectors' });
    expect(ahead(suspect)?.cause).toEqual({ section: 'T4', why: 'suspect' });
  });

  it('not a section behind it, beyond its authority, or suspected only of the train itself', () => {
    const state = withA();
    expect(ahead(fold(state, { type: 'indicated', values: tc({ T1: true }) }))).toBeNull();
    expect(ahead(fold(state, { type: 'indicated', values: tc({ T5: true }) }))).toBeNull();
    const itself = fold(state, {
      type: 'sectionSuspect',
      section: 'T4',
      why: 'reachable',
      train: 'A',
    });
    expect(ahead(itself)).toBeNull();
  });

  it('not one the train may have run into since its report: its own head, come into it', () => {
    // T3 begins 200 m beyond A's head in T2.
    const occupied = fold(withA(), { type: 'indicated', values: tc({ T3: true }) });
    expect(ahead(occupied, 199)?.cause).toEqual({ section: 'T3', why: 'occupied' });
    expect(ahead(occupied, 200)).toBeNull();
  });

  it('but one it could not have reached by when the area first saw it occupied (T8)', () => {
    // The hunt's seeds 371, 691 and 485 of heavy: an obstruction 20 m into a stale report's 23 m
    // reach, which the next report put the train 13 m short of, was taken for the train until it
    // ran onto it. Here A may have run 250 m by now, but 100 m by when T3 went occupied.
    const occupied = fold(withA(), { type: 'indicated', values: tc({ T3: true }) });
    const where = { ...at(250), reachBy: (t: number) => t / 10 };
    const when = (ms: number) => new Map([['T3', ms]]);
    expect(causeAhead(model, occupied, 'A', where, true, when(1_000))?.cause).toEqual({
      section: 'T3',
      why: 'occupied',
    });
    // By 2 s it could have been in T3, 200 m on; and not knowing when, it may be now.
    expect(causeAhead(model, occupied, 'A', where, true, when(2_000))).toBeNull();
    expect(causeAhead(model, occupied, 'A', where, true)).toBeNull();
    expect(causeAhead(model, occupied, 'A', at(250), true, when(1_000))).toBeNull();
  });

  it('nor one whose axle counter reads it clear: the train would have been counted in (T8)', () => {
    // The hunt's seed 485 of heavy: an obstruction 14 m ahead of a train's report, inside its
    // reach, its track circuit occupied and its counter clear. Here T3 has a counter.
    const file = new URL('../fixtures/layouts/plain-line.json', import.meta.url);
    const spec = JSON.parse(readFileSync(file, 'utf8')) as { sections: { id: string }[] };
    const m = areaModel(
      loadLayout({
        ...spec,
        sections: spec.sections.map((s) => (s.id === 'T3' ? { ...s, axleCounter: true } : s)),
      }),
      'line',
    );
    const counter = (occupied: boolean): Indication => ({
      kind: 'axleCounter',
      id: 'T3',
      occupied,
      disturbed: false,
    });
    const granted = foldIn(
      m,
      m.initial,
      { type: 'started', correspondence: true },
      { type: 'indicated', values: [...tc({ ...CLEAR, T1: true }), counter(false)] },
      ...withA_decisions,
      { type: 'indicated', values: tc({ T2: true }) },
    );
    const where = at(250);
    const reads = (ac: boolean) =>
      foldIn(m, granted, { type: 'indicated', values: [...tc({ T3: true }), counter(ac)] });
    expect(causeAhead(m, reads(false), 'A', where, true)?.cause).toEqual({
      section: 'T3',
      why: 'occupied',
    });
    // Counted in: it may be A.
    expect(causeAhead(m, reads(true), 'A', where, true)).toBeNull();
  });

  it('not an unknown section before the field has given its first full report since a start', () => {
    const lost = fold(withA(), { type: 'indicationsLost', ids: ['T3'] });
    expect(ahead(lost, 10, false)).toBeNull();
    const occupied = fold(lost, { type: 'indicated', values: tc({ T4: true }) });
    expect(ahead(occupied, 10, false)?.cause).toEqual({ section: 'T4', why: 'occupied' });
  });

  it('a set of points on its way that is undetected, or out of correspondence', () => {
    // On the double junction, S1-S2 runs T2, T3, T4 over P3 on T2, at J2 behind a head in T2, and
    // P1 on T3, at J4 ahead.
    const dj = builtIn('double-junction');
    const m = areaModel(dj, 'dj');
    const detected = (p3: string, p1: string): Indication[] => [
      ...tc({ T1: false, T2: true, T3: false, T4: false }),
      { kind: 'points', id: 'P3', detected: p3 as 'normal' },
      { kind: 'points', id: 'P1', detected: p1 as 'normal' },
    ];
    const state = foldIn(
      m,
      m.initial,
      { type: 'started', correspondence: true },
      { type: 'indicated', values: detected('normal', 'normal') },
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
    const where = { head: up('T2', 50), reach: 10 };
    expect(causeAhead(m, state, 'A', where, true)).toBeNull();
    const p1 = foldIn(m, state, { type: 'indicated', values: detected('normal', 'none') });
    expect(causeAhead(m, p1, 'A', where, true)?.cause).toEqual({
      points: 'P1',
      why: 'undetected',
    });
    // Detected reverse with no throw: out of correspondence.
    const lost = foldIn(m, state, { type: 'indicated', values: detected('normal', 'reverse') });
    expect(causeAhead(m, lost, 'A', where, true)?.cause).toEqual({
      points: 'P1',
      why: 'outOfCorrespondence',
    });
    // P3, at the joint behind the head, may be under the train: no cause.
    const p3 = foldIn(m, state, { type: 'indicated', values: detected('none', 'normal') });
    expect(causeAhead(m, p3, 'A', where, true)).toBeNull();
  });

  it('nothing for a train already stopped, one the area does not know, or one off its steps', () => {
    const occupied = fold(withA(), { type: 'indicated', values: tc({ T4: true }) });
    const [stop] = emergencyEvents(model, occupied, new Map([['A', at()]]), true);
    expect(stop).toMatchObject({ type: 'emergencyStopped', train: 'A', version: 3 });
    const stopped = fold(occupied, stop as InterlockingEvent);
    expect(emergencyEvents(model, stopped, new Map([['A', at()]]), true)).toEqual([]);
    expect(causeAhead(model, occupied, 'B', at(), true)).toBeNull();
    expect(causeAhead(model, occupied, 'A', { head: up('T5', 10), reach: 10 }, true)).toBeNull();
    // Nor a train the area hasn't heard this run: the section may be the train itself.
    expect(emergencyEvents(model, occupied, new Map(), true)).toEqual([]);
  });

  it('for a train unheard since the area started, only what can’t be the train (T8)', () => {
    // T8's last round: seed 2962 of heavy, an obstruction fell on L_T7 as the single restarted,
    // 75 m ahead of u2, which the single couldn't stop until u2 reported, its head in L_T7 by then,
    // its own section. Here u2, registered on L_T5 at L_S3, holds L_S3-T_S7, over L_T6 to L_T9,
    // and the single hasn't heard it.
    const single = areaModel(builtIn('network'), 'single');
    // Its points detected where its route needs them.
    const points = Object.entries(single.routes.get('L_S3-T_S7')?.points ?? {}).map(
      ([id, detected]): Indication => ({ kind: 'points', id, detected }),
    );
    const sections = (occupied: Record<string, boolean>): Indication[] => [
      ...['L_T5', 'L_T6', 'L_T7', 'L_T8', 'L_T9'].flatMap((id): Indication[] => [
        { kind: 'section', id, occupied: occupied[id] ?? false },
        ...(single.counted.has(id)
          ? [{ kind: 'axleCounter', id, occupied: false, disturbed: false } as Indication]
          : []),
      ]),
      ...points,
    ];
    const held = foldIn(
      single,
      single.initial,
      { type: 'started', correspondence: true },
      { type: 'indicated', values: sections({ L_T5: true }) },
      { type: 'trainRegistered', train: 'u2', berth: 'L_S3' },
      { type: 'routeSet', route: 'L_S3-T_S7', setting: 1 },
      { type: 'signalCleared', route: 'L_S3-T_S7', setting: 1 },
      {
        type: 'authorityGranted',
        train: 'u2',
        version: 2,
        routes: [{ route: 'L_S3-T_S7', setting: 1 }],
        end: { boundary: 'T_S7', next: 'terminus' },
      },
    );
    const first = held.trains['u2']?.steps[0];
    expect(first?.section).toBe('L_T5');
    // L_T7's track circuit occupied, its axle counter clear: not u2, which it would have counted.
    const obstructed = foldIn(single, held, {
      type: 'indicated',
      values: sections({ L_T5: true, L_T7: true }),
    });
    expect(emergencyEvents(single, obstructed, new Map(), true)).toEqual([
      {
        type: 'emergencyStopped',
        train: 'u2',
        version: 3,
        at: first,
        cause: { section: 'L_T7', why: 'occupied' },
      },
    ]);
    // Counted in, or a section with no axle counter, it may be u2.
    const counted = foldIn(single, held, {
      type: 'indicated',
      values: [
        ...sections({ L_T5: true, L_T7: true }),
        { kind: 'axleCounter', id: 'L_T7', occupied: true, disturbed: false },
      ],
    });
    expect(emergencyEvents(single, counted, new Map(), true)).toEqual([]);
    expect(emergencyEvents(single, held, new Map(), true)).toEqual([]);
  });
});

describe('the steps ahead of a train', () => {
  it('for one coming in from a neighbour, are all of them, the fringe section its own (T8)', () => {
    // The hunt's seed 897 of heavy: a train accepted over a section gone occupied ran into it, as
    // the junction couldn't stop it till its head came in. Here u1 comes from single's L_T13 into
    // the junction's J_T5, 200 m on, and J_T4 beyond it, 400 m more.
    const network = builtIn('network');
    const junction = areaModel(network, 'junction');
    const authority = {
      version: 2,
      routes: [],
      steps: [
        { section: 'L_T13', direction: 'down' },
        { section: 'J_T5', direction: 'down' },
        { section: 'J_T4', direction: 'down' },
      ],
      end: { signal: 'J_S2' },
      replaced: null,
    } satisfies TrainAuthority;
    const head = (section: string, offset: number): TrainHead => ({
      section,
      offset,
      direction: 'down',
    });
    const from = (h: TrainHead) =>
      stepsAhead(junction, authority, h).map((a) => [a.step.section, a.from, a.own]);
    expect(from(head('L_T14', 50))).toEqual([
      ['L_T13', 0, true],
      ['J_T5', 200, false],
      ['J_T4', 600, false],
    ]);
    // Its head in: from its head on, as for any train.
    expect(from(head('J_T5', 100))).toEqual([
      ['J_T5', 0, true],
      ['J_T4', 300, false],
    ]);
    // Its head on a section of the junction's off its steps: none.
    expect(from(head('J_T1', 100))).toEqual([]);
  });

  it('for one whose report is from behind them, in its routes, are all of them (T8)', () => {
    // T8's last round: seed 2432 of chaos heavy, b2's last report 14 s old under a radio loss, from
    // J_T8, released since, and an obstruction falling on J_T15 ahead, which the junction never
    // stopped b2 for. Here b2 holds J_S3-J_S6 to J_S8-J_J7, its steps left J_T13 to J_T16.
    const junction = areaModel(builtIn('network'), 'junction');
    const authority = {
      version: 6,
      routes: ['J_S3-J_S6', 'J_S6-J_S7', 'J_S7-J_S8', 'J_S8-J_J7'].map((route) => ({
        route,
        setting: 1,
      })),
      steps: ['J_T13', 'J_T15', 'J_T16'].map((section) => ({
        section,
        direction: 'down' as const,
      })),
      end: { joint: 'J_J7' },
      replaced: null,
    } satisfies TrainAuthority;
    const from = (section: string, offset: number) =>
      stepsAhead(junction, authority, { section, offset, direction: 'down' }).map((a) => [
        a.step.section,
        a.from,
        a.own,
      ]);
    expect(from('J_T8', 136)).toEqual([
      ['J_T13', 0, true],
      ['J_T15', 400, false],
      ['J_T16', 500, false],
    ]);
    // In its steps, from its head on; off its routes, none.
    expect(from('J_T15', 2)).toEqual([
      ['J_T15', 0, true],
      ['J_T16', 98, false],
    ]);
    expect(from('J_T1', 100)).toEqual([]);
  });
});

describe('how far a train may have run since its report', () => {
  it('accelerating all the while, never faster than line speed, and a margin besides', () => {
    // From a stand, 2 s at 1 m/s²: 2 m.
    expect(emergencyReach(0, 2_000, 1, 20)).toBe(12);
    // At line speed, 2 s: 40 m, not faster.
    expect(emergencyReach(20, 2_000, 1, 20)).toBe(50);
    expect(emergencyReach(10, 2_000, 1, 20)).toBe(32);
  });
});

describe('what the stop does', () => {
  const stopped = () => {
    const occupied = fold(withA(), { type: 'indicated', values: tc({ T4: true }) });
    return fold(occupied, {
      type: 'emergencyStopped',
      train: 'A',
      version: 3,
      at: { section: 'T2', direction: 'up' },
      cause: { section: 'T4', why: 'occupied' },
    });
  };

  it('keeps the authority, its routes locked, under a new version, and the signal drops', () => {
    const state = stopped();
    expect(state.trains['A']).toMatchObject({
      version: 3,
      routes: [{ route: 'S1-S2', setting: 1 }],
      end: { signal: 'S2' },
      emergency: { at: { section: 'T2', direction: 'up' } },
    });
    expect(state.authorityVersion).toBe(3);
    expect(state.routes['S1-S2']?.phase).toBe('releasing');
    expect(routeIsClear(state, model.routes.get('S1-S2') as never)).toBe(false);
  });

  it('is what the train hears, every time it reports, until it is lifted', () => {
    const report = {
      type: 'report' as const,
      train: 'A',
      seq: 9,
      sentAt: 0,
      head: up('T2', 120),
      speed: 15,
      length: 50,
      holds: 2,
      replyTo: undefined as never,
    };
    expect(downlinkOf(model, stopped(), report, 60_000)).toEqual({
      type: 'emergencyStop',
      area: 'line',
      inReplyTo: 9,
      version: 3,
      at: { section: 'T2', direction: 'up' },
    });
  });

  it('is kept by a restart, and by a shortening, and a refusal changes nothing', () => {
    const restarted = fold(stopped(), { type: 'started', correspondence: true });
    expect(restarted.trains['A']?.emergency).toBeDefined();
    const shortened = fold(stopped(), {
      type: 'authorityShortened',
      train: 'A',
      version: 4,
      end: { signal: 'S1' },
    });
    expect(shortened.trains['A']?.emergency).toBeDefined();
    // A train that says it refused the stop's version can't refuse it: nothing to take back.
    const refusing = {
      type: 'report' as const,
      train: 'A',
      seq: 10,
      sentAt: 0,
      head: up('T3', 10),
      speed: 18,
      length: 50,
      holds: 3,
      refused: 3,
      replyTo: undefined as never,
    };
    const events = reportEvents(model, stopped(), refusing, new Set(['A']), new Set());
    expect(events.filter((e) => e.type === 'shorteningRefused')).toEqual([]);
  });

  it('gives the train nothing further while it stands', () => {
    // S2-J6 clears from S2, where A's authority ends: A would be granted it, but for the stop.
    const onward: InterlockingEvent[] = [
      { type: 'indicated', values: tc({ T4: false }) },
      { type: 'routeSet', route: 'S2-J6', setting: 1 },
      { type: 'signalCleared', route: 'S2-J6', setting: 1 },
    ];
    expect(grantEvents(model, fold(stopped(), ...onward))).toEqual([]);
    const lifted = fold(stopped(), ...onward, { type: 'emergencyLifted', train: 'A', version: 4 });
    expect(grantEvents(model, lifted)).toMatchObject([
      { type: 'authorityGranted', train: 'A', routes: [{ route: 'S2-J6', setting: 1 }] },
    ]);
  });
});

describe('what lifts it', () => {
  const stopped = (t4: boolean) =>
    fold(
      withA(),
      { type: 'indicated', values: tc({ T4: true }) },
      {
        type: 'emergencyStopped',
        train: 'A',
        version: 3,
        at: { section: 'T2', direction: 'up' },
        cause: { section: 'T4', why: 'occupied' },
      },
      { type: 'indicated', values: tc({ T4: t4 }) },
    );
  const standing = { train: 'A', speed: 0, holds: 3, head: up('T2', 180) };

  it('the train standing under it, holding it, with its authority clear ahead again', () => {
    expect(standingUnderStop(stopped(false), standing)).toBe(true);
    expect(liftEvents(model, stopped(false), standing)).toEqual([
      { type: 'emergencyLifted', train: 'A', version: 4 },
    ]);
    const lifted = fold(stopped(false), { type: 'emergencyLifted', train: 'A', version: 4 });
    expect(lifted.trains['A']).toEqual({
      version: 4,
      routes: [{ route: 'S1-S2', setting: 1 }],
      steps: withA().trains['A']?.steps,
      end: { signal: 'S2' },
      replaced: null,
    });
  });

  it('never for a cause in the section the train stands in: it reads occupied by the train', () => {
    // Stopped for T3, A braked into it, and stands there. T3 reads occupied whatever is in it.
    const inT3 = fold(
      withA(),
      { type: 'indicated', values: tc({ T3: true }) },
      {
        type: 'emergencyStopped',
        train: 'A',
        version: 3,
        at: { section: 'T2', direction: 'up' },
        cause: { section: 'T3', why: 'occupied' },
      },
      { type: 'indicated', values: tc({ T2: false, T3: true }) },
    );
    const there = { train: 'A', speed: 0, holds: 3, head: up('T3', 40) };
    expect(causeUnderTrain(inT3, 'A', there.head)).toBe(true);
    expect(clearAhead(model, inT3, inT3.trains['A'] as never, there.head)).toBe(true);
    expect(liftEvents(model, inT3, there)).toEqual([]);
    // Short of it, it would be lifted once T3 read clear.
    expect(causeUnderTrain(inT3, 'A', up('T2', 250))).toBe(false);
  });

  it('for a cause the train stands in that was unknown, once the area knows it again', () => {
    // Stopped for T3 unknown, as its field went quiet, A braked into it. Known again, T3 reads
    // occupied: by A, which the area sees come in.
    const lost = fold(
      withA(),
      { type: 'indicationsLost', ids: ['T3'] },
      {
        type: 'emergencyStopped',
        train: 'A',
        version: 3,
        at: { section: 'T2', direction: 'up' },
        cause: { section: 'T3', why: 'unknown' },
      },
    );
    const there = { train: 'A', speed: 0, holds: 3, head: up('T3', 40) };
    expect(causeUnderTrain(lost, 'A', there.head)).toBe(true);
    expect(liftEvents(model, lost, there)).toEqual([]);
    const known = fold(lost, { type: 'indicated', values: tc({ T2: false, T3: true }) });
    expect(causeUnderTrain(known, 'A', there.head)).toBe(false);
    expect(liftEvents(model, known, there)).toEqual([
      { type: 'emergencyLifted', train: 'A', version: 4 },
    ]);
  });

  it('not while it moves, before it holds the stop, or while the cause is still there', () => {
    expect(liftEvents(model, stopped(false), { ...standing, speed: 3 })).toEqual([]);
    expect(liftEvents(model, stopped(false), { ...standing, holds: 2 })).toEqual([]);
    expect(liftEvents(model, stopped(true), standing)).toEqual([]);
  });

  it('over the routes still ahead: one the train has run through has released behind it', () => {
    // A stands in T5, past S2, on S1-S2 then S2-J6. S1-S2 has released behind it.
    const onward = fold(
      stopped(false),
      { type: 'indicated', values: tc({ T4: false, T5: true }) },
      { type: 'routeSet', route: 'S2-J6', setting: 1 },
      { type: 'signalCleared', route: 'S2-J6', setting: 1 },
    );
    const a = onward.trains['A'];
    if (a === undefined) throw new Error('A is known');
    const both = {
      ...a,
      routes: [...a.routes, { route: 'S2-J6', setting: 1 }],
      steps: [...a.steps, { section: 'T5', direction: 'up' as const }],
    };
    const released = fold(onward, { type: 'routeReleased', route: 'S1-S2', setting: 1 });
    expect(clearAhead(model, released, both, up('T5', 10))).toBe(true);
    // Ahead of a head in T2, S1-S2 has to be locked still.
    expect(clearAhead(model, released, both, up('T2', 180))).toBe(false);
  });

  it('over the routes beyond its own section: one it stands at the end of has released under it', () => {
    // Stopped at S2, at the end of T4, A releases S1-S2 (`trainStopped`), as in the short hunt's
    // contract `all` seed 27. Its way on is S2-J6, which has to be locked still, and its authority
    // only to S2 has nothing ahead of it to wait for.
    const atS2 = fold(
      stopped(false),
      { type: 'indicated', values: tc({ T2: false, T4: true }) },
      { type: 'routeSet', route: 'S2-J6', setting: 1 },
      { type: 'signalCleared', route: 'S2-J6', setting: 1 },
      { type: 'routeReleased', route: 'S1-S2', setting: 1 },
    );
    const a = atS2.trains['A'];
    if (a === undefined) throw new Error('A is known');
    const head = up('T4', 195);
    expect(clearAhead(model, atS2, a, head)).toBe(true);
    const both = {
      ...a,
      routes: [...a.routes, { route: 'S2-J6', setting: 1 }],
      steps: [...a.steps, { section: 'T5', direction: 'up' as const }],
    };
    expect(clearAhead(model, atS2, both, head)).toBe(true);
    const gone = fold(atS2, { type: 'routeReleased', route: 'S2-J6', setting: 1 });
    expect(clearAhead(model, gone, both, head)).toBe(false);
  });

  it('not over a route that has gone, nor a train off its steps', () => {
    const gone = fold(stopped(false), { type: 'routeReleased', route: 'S1-S2', setting: 1 });
    const train = gone.trains['A'];
    expect(train === undefined || !clearAhead(model, gone, train, standing.head)).toBe(true);
    const a = stopped(false).trains['A'];
    if (a === undefined) throw new Error('A is known');
    expect(clearAhead(model, stopped(false), a, up('T5', 10))).toBe(false);
  });

  it('not while the section it stands in is suspect of anything but the train (T8)', () => {
    // T8's last round: seed 2156 of chaos heavy, u2 stopped for L_P1 undetected, braked into L_T2,
    // which was suspect of detectors, an obstruction 82 m in, and had its stop lifted there.
    const suspect = (train?: string) =>
      fold(stopped(false), {
        type: 'sectionSuspect',
        section: 'T2',
        why: 'detectors',
        ...(train === undefined ? {} : { train }),
      });
    expect(liftEvents(model, suspect(), standing)).toEqual([]);
    expect(liftEvents(model, suspect('B'), standing)).toEqual([]);
    // Suspect of the train itself, it's the train.
    expect(liftEvents(model, suspect('A'), standing)).toEqual([
      { type: 'emergencyLifted', train: 'A', version: 4 },
    ]);
  });

  it('for a train stopped across the boundary its authority ends at, nothing of this area ahead (T8)', () => {
    // T8's last round: seed 3182 of network, u4 stopped with its head on L_T9 and its tail on
    // T_T15, its authority from the terminus ending at L_S8, and held by the terminus for good.
    const network = builtIn('network');
    const terminus = areaModel(network, 'terminus');
    const authority = {
      version: 5,
      routes: [{ route: 'T_S3-L_S8', setting: 1 }],
      steps: ['T_T16', 'T_T15'].map((section) => ({ section, direction: 'down' as const })),
      end: { boundary: 'L_S8', next: 'single' },
      replaced: null,
    } satisfies TrainAuthority;
    const head = (section: string): TrainHead => ({ section, offset: 20, direction: 'down' });
    expect(clearAhead(terminus, terminus.initial, authority, head('L_T9'))).toBe(true);
    // Its head anywhere else off its steps isn't: not the next area's, or not past a boundary.
    expect(clearAhead(terminus, terminus.initial, authority, head('J_T1'))).toBe(false);
    const toS1 = { ...authority, end: { signal: 'T_S1' } };
    expect(clearAhead(terminus, terminus.initial, toS1, head('L_T9'))).toBe(false);
  });

  it("the train's standing report clears what's suspected of it ahead: it goes nowhere", () => {
    const suspected = fold(stopped(false), {
      type: 'sectionSuspect',
      section: 'T4',
      why: 'reachable',
      train: 'A',
    });
    const report = { head: up('T2', 180), speed: 0, length: 50, holds: 3 };
    expect(reportedEvents(model, suspected, 'A', report, 2_000)).toContainEqual({
      type: 'suspicionCleared',
      section: 'T4',
      why: 'report',
    });
    // A report from before it took the stop, or moving, could be wrong about what's ahead.
    expect(
      reportedEvents(model, suspected, 'A', { ...report, holds: 2 }, 2_000).filter(
        (e) => e.type === 'suspicionCleared',
      ),
    ).toEqual([]);
  });
});

describe('options', () => {
  it('refuses a fastestAcceleration that is not a positive number, when passed in', () => {
    const kit = createTestKit();
    const field = kit.probe('field').ref;
    for (const bad of [0, -1, Number.NaN]) {
      expect(() =>
        interlocking({
          layout,
          area: 'line',
          field,
          persistence: inMemoryPersistence(),
          fastestAcceleration: bad,
        }),
      ).toThrow(/fastestAcceleration must be a positive number/);
    }
  });
});
