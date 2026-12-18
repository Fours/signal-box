// Milestone 5's planted bugs in the interlocking (T7), each switching off one cross-check, on a
// hand-built state: the check holds in the area's model as the app builds it, and gives way in a
// model a rehearsal planted the bug in. The hunt finds each from random seeds, or shows it harmless
// (test/rehearsal/planted.test.ts). The plain line runs T1, S1▸, T2, T3, T4, S2▸, T5; the double
// junction's S1-S4 needs P1 reverse.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Indication, TrainHead } from '../../src/field/index.js';
import {
  areaModel,
  detection,
  outputsOf,
  routeIsClear,
  type AreaModel,
  type AreaState,
  type InterlockingEvent,
  type RouteLock,
} from '../../src/interlocking/index.js';
import type { InterlockingBug } from '../../src/interlocking/planted.js';
import {
  clearingEvents,
  detectorsDisagree,
  reportedEvents,
  resetsAgreed,
  type HeardReport,
} from '../../src/interlocking/suspicion.js';
import { loadLayout, type Layout } from '../../src/layout/index.js';
import { builtIn } from '../plant/helpers.js';
import { plainLine } from './helpers.js';

const SLACK_MS = 2_000;
const line = plainLine();
const model = areaModel(line, 'line');
const plantedOn = (layout: Layout, area: string, bug: InterlockingBug): AreaModel =>
  areaModel(layout, area, bug);

const tc = (occupied: Readonly<Record<string, boolean>>): Indication[] =>
  Object.entries(occupied).map(([id, value]) => ({ kind: 'section', id, occupied: value }));
const CLEAR = { T1: false, T2: false, T3: false, T4: false, T5: false };

/** One report from the field: the indications, then the suspicion they bring about. */
function indicate(m: AreaModel, state: AreaState, values: readonly Indication[]) {
  const after = m.onEvent(state, { type: 'indicated', values });
  const doubts = clearingEvents(m, state, after, new Map(), SLACK_MS);
  return { state: doubts.reduce(m.onEvent, after), doubts };
}

/** Reports in turn. */
function run(m: AreaModel, state: AreaState, ...reports: Readonly<Record<string, boolean>>[]) {
  let now = state;
  const doubts: InterlockingEvent[] = [];
  for (const values of reports) {
    const step = indicate(m, now, tc(values));
    now = step.state;
    doubts.push(...step.doubts);
  }
  return { state: now, doubts };
}

/** Train A at S1's berth, granted S1-S2: its authority over T1 to T4, to S2. */
function withA(m: AreaModel): AreaState {
  const known = indicate(m, m.initial, tc({ ...CLEAR, T1: true })).state;
  return [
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
  ].reduce<AreaState>((s, e) => m.onEvent(s, e as InterlockingEvent), known);
}

const up = (section: string, offset: number): TrainHead => ({ section, offset, direction: 'up' });
const report = (head: TrainHead, speed = 0): HeardReport => ({ head, speed, length: 50 });

/** The plain line with an axle counter on each section but T1. */
function counted(): Layout {
  const file = new URL('../fixtures/layouts/plain-line.json', import.meta.url);
  const spec = JSON.parse(readFileSync(file, 'utf8')) as { sections: { id: string }[] };
  return loadLayout({
    ...spec,
    sections: spec.sections.map((s) => (s.id === 'T1' ? s : { ...s, axleCounter: true })),
  });
}

describe('planted bugs in the cross-checks', () => {
  it('no-sequence-check believes a section a train vanished from', () => {
    // A enters T2, and T2 goes clear with nothing ahead occupied: it vanished.
    const reports = [{ ...CLEAR, T1: true, T2: true }, { ...CLEAR, T2: true }, CLEAR];
    const asBuilt = run(model, withA(model), ...reports);
    expect(asBuilt.state.suspect.T2).toBeDefined();
    const bug = plantedOn(line, 'line', 'no-sequence-check');
    const planted = run(bug, withA(bug), ...reports);
    expect(planted.doubts).toEqual([]);
    expect(planted.state.suspect).toEqual({});
  });

  it("ignores-reports never suspects a section the train's report puts it on", () => {
    const state = run(model, withA(model), { ...CLEAR, T1: true, T2: true }).state;
    expect(reportedEvents(model, state, 'A', report(up('T3', 100)), SLACK_MS)).toEqual([
      { type: 'sectionSuspect', section: 'T3', why: 'report', train: 'A' },
    ]);
    const bug = plantedOn(line, 'line', 'ignores-reports');
    expect(reportedEvents(bug, state, 'A', report(up('T3', 100)), SLACK_MS)).toEqual([]);
  });

  describe('on sections with axle counters', () => {
    const layout = counted();
    const asBuilt = areaModel(layout, 'line');
    const both = (id: string, track: boolean, axle: boolean, disturbed = false): Indication[] => [
      { kind: 'section', id, occupied: track },
      { kind: 'axleCounter', id, occupied: axle, disturbed },
    ];
    const allClear = ['T2', 'T3', 'T4', 'T5'].flatMap((id) => both(id, false, false));
    const known = (m: AreaModel) =>
      indicate(m, m.initial, [...tc({ T1: false }), ...allClear]).state;

    it('trusts-either-detector believes a section clear on either, and sees no disagreement', () => {
      const bug = plantedOn(layout, 'line', 'trusts-either-detector');
      for (const [track, axle] of [
        [true, false],
        [false, true],
      ] as const) {
        const built = indicate(asBuilt, known(asBuilt), both('T3', track, axle)).state;
        expect(built.sections.T3?.occupied).toBe(true);
        expect(detectorsDisagree(asBuilt, built)).toEqual(['T3']);
        const planted = indicate(bug, known(bug), both('T3', track, axle)).state;
        expect(planted.sections.T3?.occupied).toBe(false);
        expect(detectorsDisagree(bug, planted)).toEqual([]);
      }
      // Both occupied is occupied, bug or not.
      expect(indicate(bug, known(bug), both('T3', true, true)).state.sections.T3?.occupied).toBe(
        true,
      );
    });

    it('resets-without-agreement resets a lost count over an occupied track circuit, or a suspect section', () => {
      const bug = plantedOn(layout, 'line', 'resets-without-agreement');
      for (const m of [asBuilt, bug]) {
        const lostCount = indicate(m, known(m), both('T3', false, true, true)).state;
        const occupied = indicate(m, lostCount, tc({ T3: true })).state;
        const doubted = m.onEvent(lostCount, {
          type: 'sectionSuspect',
          section: 'T3',
          why: 'report',
        });
        const want = m === bug ? ['T3'] : [];
        expect(resetsAgreed(m, lostCount)).toEqual(['T3']);
        expect(resetsAgreed(m, occupied)).toEqual(want);
        expect(resetsAgreed(m, doubted)).toEqual(want);
      }
    });
  });

  it('forgets-suspicion forgets every suspicion over a restart', () => {
    const lost = run(
      model,
      withA(model),
      { ...CLEAR, T1: true, T2: true },
      { ...CLEAR, T2: true },
      CLEAR,
    ).state;
    expect(Object.keys(lost.suspect).length).toBeGreaterThan(0);
    expect(model.onEvent(lost, { type: 'started' }).suspect).toEqual(lost.suspect);
    const bug = plantedOn(line, 'line', 'forgets-suspicion');
    const forgot = bug.onEvent(lost, { type: 'started' });
    expect(forgot.suspect).toEqual({});
    // It forgets what it knew either way, and keeps what came into each section.
    expect(forgot.sections).toEqual(model.onEvent(lost, { type: 'started' }).sections);
    expect(forgot.entered).toEqual(lost.entered);
  });

  describe('on the double junction', () => {
    const layout = builtIn('double-junction');
    const dj = areaModel(layout, 'dj');
    const STARTED: InterlockingEvent = { type: 'started', correspondence: true };
    const p1 = (detected: 'normal' | 'reverse' | 'none'): InterlockingEvent => ({
      type: 'indicated',
      values: [
        { kind: 'section', id: 'T3', occupied: false },
        { kind: 'points', id: 'P1', detected },
      ],
    });

    it('no-correspondence believes points detected where they were never thrown', () => {
      // P1 was last thrown normal, and corresponded, then is detected reverse with no throw.
      const fold = (m: AreaModel) =>
        [STARTED, p1('normal'), p1('reverse')].reduce(m.onEvent, m.initial);
      const built = fold(dj);
      expect(built.pointsChecked).toBe(true);
      expect(detection(built, 'P1')).toBe('none');
      const bug = plantedOn(layout, 'dj', 'no-correspondence');
      const planted = fold(bug);
      expect(planted.pointsChecked).toBe(false);
      expect(detection(planted, 'P1')).toBe('reverse');
    });

    it('clears-before-detection clears a signal before its points are detected', () => {
      const route = dj.routes.get('S1-S4');
      if (route === undefined) throw new Error('no route S1-S4');
      const lock: RouteLock = {
        setting: 1,
        phase: 'cleared',
        locked: route.steps.map((s) => s.section),
        overlapLocked: true,
      };
      // Every section clear, P1 thrown reverse for S1-S4 and not yet detected there.
      const state: AreaState = {
        ...dj.initial,
        pointsChecked: true,
        sections: Object.fromEntries(
          Object.keys(dj.initial.sections).map((s) => [s, { occupied: false }]),
        ),
        points: Object.fromEntries(
          Object.keys(dj.initial.points).map((p) => [
            p,
            p === 'P1'
              ? { detected: 'none', thrown: 'reverse', correspondence: 'droppedOut' }
              : { detected: 'normal', thrown: 'normal', correspondence: 'corresponds' },
          ]),
        ),
        routes: { 'S1-S4': lock },
      };
      expect(routeIsClear(state, route)).toBe(false);
      expect(outputsOf(dj, state).aspects.S1).toBe('danger');
      const bug = plantedOn(layout, 'dj', 'clears-before-detection');
      expect(routeIsClear(state, route, 'clears-before-detection')).toBe(true);
      expect(outputsOf(bug, state).aspects.S1).toBe('proceed');
      // A section of its route occupied still holds it at danger.
      const occupied = { ...state, sections: { ...state.sections, T3: { occupied: true } } };
      expect(outputsOf(bug, occupied).aspects.S1).toBe('danger');
    });
  });
});
