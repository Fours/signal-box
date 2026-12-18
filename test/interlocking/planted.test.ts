// The interlocking's planted bugs (milestone 4, T6), each on a hand-built state: the rule it breaks
// holds in the area's model as the app builds it, and gives way in a model a rehearsal planted the
// bug in. The hunt finds each from random seeds (test/rehearsal/planted.test.ts).
import { describe, expect, it } from 'vitest';
import {
  areaModel,
  outputsOf,
  refusalToSet,
  releasesOf,
  routeIsClear,
  type AreaModel,
  type AreaState,
  type RouteLock,
} from '../../src/interlocking/index.js';
import type { InterlockingBug } from '../../src/interlocking/planted.js';
import { builtIn } from '../plant/helpers.js';

const layout = builtIn('double-junction');
const model = areaModel(layout, 'dj');
const planted = (bug: InterlockingBug): AreaModel => areaModel(layout, 'dj', bug);

/** Points thrown and detected in one position, in correspondence. */
const lying = (position: 'normal' | 'reverse') =>
  ({ detected: position, thrown: position, correspondence: 'corresponds' }) as const;

/** Every section clear, every set of points detected normal, and these routes set. */
function clear(
  routes: Readonly<Record<string, RouteLock>> = {},
  occupied: readonly string[] = [],
): AreaState {
  return {
    ...model.initial,
    sections: Object.fromEntries(
      Object.keys(model.initial.sections).map((s) => [s, { occupied: occupied.includes(s) }]),
    ),
    points: Object.fromEntries(Object.keys(model.initial.points).map((p) => [p, lying('normal')])),
    routes,
  };
}

const lock = (route: string, phase: RouteLock['phase'] = 'set'): RouteLock => ({
  setting: 1,
  phase,
  locked: model.routes.get(route)?.steps.map((s) => s.section) ?? [],
  overlapLocked: true,
});

const route = (id: string) => {
  const r = model.routes.get(id);
  if (r === undefined) throw new Error(`no route ${id}`);
  return r;
};

describe('planted bugs in the interlocking', () => {
  it('no model plants a bug unless a rehearsal asks', () => {
    expect(model.planted).toBeNull();
    expect(planted('points-unlocked').planted).toBe('points-unlocked');
  });

  it('no-conflict-check sets a route over a conflicting one', () => {
    // S1-S2 and S1-S4 conflict: they leave the same signal.
    const state = clear({ 'S1-S2': lock('S1-S2') });
    expect(refusalToSet(model, state, 'S1-S4')).toEqual({ reason: 'conflict', with: 'S1-S2' });
    expect(refusalToSet(planted('no-conflict-check'), state, 'S1-S4')?.reason).not.toBe('conflict');
  });

  it("points-unlocked moves points another route's lock holds", () => {
    // With the conflict table out of the way, P1 on T3 is held normal by S1-S2.
    const state = clear({ 'S1-S2': lock('S1-S2') });
    const noConflicts = (m: AreaModel): AreaModel => ({
      ...m,
      layout: { ...layout, conflicts: {} },
    });
    expect(refusalToSet(noConflicts(model), state, 'S1-S4')).toEqual({
      reason: 'pointsLocked',
      points: 'P1',
      by: 'S1-S2',
    });
    expect(refusalToSet(noConflicts(planted('points-unlocked')), state, 'S1-S4')).toBeNull();
  });

  it('points-unlocked moves points under a train', () => {
    // No route holds T3, but a train stands on it, over P1.
    const state = clear({}, ['T3']);
    expect(refusalToSet(model, state, 'S1-S4')).toEqual({ reason: 'pointsOccupied', points: 'P1' });
    expect(refusalToSet(planted('points-unlocked'), state, 'S1-S4')).toBeNull();
    // Not known to be clear still stops them, bug or not.
    const unknown = {
      ...state,
      sections: { ...state.sections, T3: { occupied: 'unknown' as const } },
    };
    expect(refusalToSet(planted('points-unlocked'), unknown, 'S1-S4')?.reason).toBe(
      'pointsUnknown',
    );
  });

  it('points-unlocked meets a route or train lock first, for any train the area knows (tolerated)', () => {
    // A train the area knows is held by its route's lock or, standing where it registered, its
    // own train lock, and both are checked before the points' locks: only a train the area holds
    // nothing for reaches the checks the bug drops.
    const bug = planted('points-unlocked');
    const standing = { ...clear({}, ['T3']), trainLocks: { A: ['T3'] } };
    expect(refusalToSet(bug, standing, 'S1-S4')).toEqual({
      reason: 'heldByTrain',
      train: 'A',
      section: 'T3',
    });
    const running = clear({ 'S1-S2': lock('S1-S2', 'cleared') }, ['T3']);
    expect(refusalToSet(bug, running, 'S1-S4')).toEqual({ reason: 'conflict', with: 'S1-S2' });
  });

  it('clears-on-occupied clears a signal with a section of its route occupied', () => {
    const state = clear({ 'S1-S2': lock('S1-S2', 'cleared') }, ['T3']);
    expect(routeIsClear(state, route('S1-S2'))).toBe(false);
    expect(routeIsClear(state, route('S1-S2'), 'clears-on-occupied')).toBe(true);
    expect(outputsOf(model, state).aspects.S1).toBe('danger');
    expect(outputsOf(planted('clears-on-occupied'), state).aspects.S1).toBe('proceed');
  });

  it("releases-at-head releases a section as the train's head leaves it", () => {
    const releasing = { 'S1-S2': lock('S1-S2', 'releasing') };
    const before = clear(releasing, ['T2']);
    const after = clear(releasing, ['T2', 'T3']);
    expect(releasesOf(model, before, after)).toEqual([]);
    expect(releasesOf(planted('releases-at-head'), before, after)).toEqual([
      { type: 'sectionReleased', route: 'S1-S2', setting: 1, section: 'T2' },
    ]);
    // Its tail leaving still releases it, bug or not.
    const gone = clear(releasing, ['T3']);
    for (const m of [model, planted('releases-at-head')]) {
      expect(releasesOf(m, after, gone)).toEqual([
        { type: 'sectionReleased', route: 'S1-S2', setting: 1, section: 'T2' },
      ]);
    }
  });

  it('releases-at-head changes no answer and no aspect, on any layout (tolerated)', () => {
    // A section the bug releases early is still behind its route, which stays set, so in the
    // conflict table, until the train's tail leaves its last section. A route that shares the
    // section only by its overlap, in the same direction, may be set either way, and its signal
    // needs the section clear. So releasing at the head, not the tail, changes nothing.
    let compared = 0;
    for (const name of ['double-junction', 'passing-loop', 'terminus', 'network']) {
      const l = builtIn(name);
      for (const { id: area } of l.areas) {
        const m = areaModel(l, area, 'releases-at-head');
        for (const [id, r] of m.routes) {
          const needs: Record<string, string> = { ...r.points, ...r.overlap?.points };
          for (const [i, step] of r.steps.slice(0, -1).entries()) {
            // The train's tail on the section, its head on the next.
            const on = [step.section, r.steps[i + 1]?.section ?? ''];
            const holding = (from: number): AreaState => ({
              ...m.initial,
              sections: Object.fromEntries(
                Object.keys(m.initial.sections).map((s) => [s, { occupied: on.includes(s) }]),
              ),
              points: Object.fromEntries(
                Object.keys(m.initial.points).map((p) => [
                  p,
                  lying((needs[p] ?? 'normal') as 'normal' | 'reverse'),
                ]),
              ),
              routes: {
                [id]: {
                  setting: 1,
                  phase: 'releasing',
                  locked: r.steps.slice(from).map((s) => s.section),
                  overlapLocked: true,
                },
              },
            });
            const early = holding(i + 1);
            const asBuilt = holding(i);
            expect(outputsOf(m, early).aspects).toEqual(outputsOf(m, asBuilt).aspects);
            for (const other of m.routes.keys()) {
              if (other === id) continue;
              expect(refusalToSet(m, early, other), `${id} at ${step.section}: ${other}`).toEqual(
                refusalToSet(m, asBuilt, other),
              );
              compared += 1;
            }
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(1_000);
  });

  it("trusts-old-occupancy keeps the journal's occupancy over a restart", () => {
    const state = clear({}, ['T2']);
    const restarted = model.onEvent(state, { type: 'started' });
    expect(restarted.sections.T2).toEqual({ occupied: 'unknown' });
    expect(restarted.sections.T3).toEqual({ occupied: 'unknown' });
    const trusting = planted('trusts-old-occupancy').onEvent(state, { type: 'started' });
    expect(trusting.sections.T2).toEqual({ occupied: true });
    expect(trusting.sections.T3).toEqual({ occupied: false });
    // Points' detection is forgotten either way, and where they were last thrown kept.
    expect(trusting.points).toEqual(restarted.points);
    for (const p of Object.values(trusting.points)) {
      expect(p).toEqual({ detected: 'unknown', thrown: 'normal', correspondence: 'corresponds' });
    }
  });

  it('trusts-old-occupancy clears no signal over points before the first report replaces it (tolerated)', () => {
    // A train entered T3 on S1-S2 while the area was down: its journal still says clear.
    const bug = planted('trusts-old-occupancy');
    const before = clear({ 'S1-S2': lock('S1-S2', 'cleared') });
    const restarted = bug.onEvent(before, { type: 'started' });
    expect(restarted.sections.T3).toEqual({ occupied: false });
    // Every set of points is unknown until the field reports, so S1-S2 stays at danger.
    expect(routeIsClear(restarted, route('S1-S2'), 'trusts-old-occupancy')).toBe(false);
    expect(outputsOf(bug, restarted).aspects.S1).toBe('danger');
    // The field's first report, asked for as the area recovers, replaces every section at once.
    const reported = bug.onEvent(restarted, {
      type: 'indicated',
      values: [
        ...Object.keys(before.sections).map((id) => ({
          kind: 'section' as const,
          id,
          occupied: id === 'T3',
        })),
        ...Object.keys(before.points).map((id) => ({
          kind: 'points' as const,
          id,
          detected: 'normal' as const,
        })),
      ],
    });
    expect(reported.sections.T3).toEqual({ occupied: true });
    expect(outputsOf(bug, reported).aspects.S1).toBe('danger');
  });
});
