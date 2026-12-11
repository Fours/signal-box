// The train fold and authority's pure functions, on states built by hand: what the actor's tests
// don't reach, such as events for a version that's over, a second shortening, and boundary ends.
import { describe, expect, it } from 'vitest';
import {
  areaModel,
  authorityDownlink,
  endOf,
  endSignal,
  leftEvents,
  sharedEnds,
  type AreaModel,
  type AreaState,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import type { Route } from '../../src/layout/index.js';
import { builtIn } from '../plant/helpers.js';
import { twoAreas } from './helpers.js';

const model = areaModel(builtIn('double-junction'), 'dj');

const fold = (m: AreaModel, events: readonly InterlockingEvent[], from = m.initial): AreaState =>
  events.reduce(m.onEvent, from);

const route = (m: AreaModel, id: string): Route => {
  const found = m.routes.get(id);
  if (found === undefined) throw new Error(`No route ${id}`);
  return found;
};

/** A registered at S1, granted S1-S2 then S2-J6, to the end of the track. */
const granted: InterlockingEvent[] = [
  { type: 'routeSet', route: 'S1-S2', setting: 1 },
  { type: 'routeSet', route: 'S2-J6', setting: 1 },
  { type: 'trainRegistered', train: 'A', berth: 'S1' },
  {
    type: 'authorityGranted',
    train: 'A',
    version: 2,
    routes: [
      { route: 'S1-S2', setting: 1 },
      { route: 'S2-J6', setting: 1 },
    ],
    end: { joint: 'J6' },
  },
];

describe('the train fold', () => {
  it('builds an authority from the berth through each route granted', () => {
    const state = fold(model, granted);
    expect(state.authorityVersion).toBe(2);
    expect(state.trains.A).toEqual({
      version: 2,
      routes: [
        { route: 'S1-S2', setting: 1 },
        { route: 'S2-J6', setting: 1 },
      ],
      steps: ['T1', 'T2', 'T3', 'T4', 'T5'].map((section) => ({ section, direction: 'up' })),
      end: { joint: 'J6' },
      replaced: null,
    });
  });

  it('keeps the longest authority the train may hold through a second shortening', () => {
    const once = fold(model, [
      ...granted,
      { type: 'authorityShortened', train: 'A', version: 3, end: { signal: 'S2' } },
    ]);
    expect(once.trains.A).toMatchObject({
      version: 3,
      routes: [{ route: 'S1-S2', setting: 1 }],
      steps: ['T1', 'T2', 'T3', 'T4'].map((section) => ({ section, direction: 'up' })),
      end: { signal: 'S2' },
      replaced: { version: 2, end: { joint: 'J6' } },
    });
    const twice = fold(
      model,
      [{ type: 'authorityShortened', train: 'A', version: 4, end: { signal: 'S1' } }],
      once,
    );
    expect(twice.trains.A).toMatchObject({
      version: 4,
      routes: [],
      steps: [{ section: 'T1', direction: 'up' }],
      replaced: { version: 2, end: { joint: 'J6' } },
    });
    // Refused: what it replaced is current again, under a new version.
    const refused = fold(model, [{ type: 'shorteningRefused', train: 'A', version: 4 }], twice);
    expect(refused.trains.A).toMatchObject({ version: 5, end: { joint: 'J6' }, replaced: null });
    expect(refused.authorityVersion).toBe(5);
  });

  it('ignores events for an unknown train, a version that is over, or an end it cannot cut to', () => {
    const state = fold(model, granted);
    const ignored: InterlockingEvent[] = [
      { type: 'trainRegistered', train: 'B', berth: 'S99' },
      { type: 'authorityGranted', train: 'B', version: 9, routes: [], end: { signal: 'S2' } },
      { type: 'authorityShortened', train: 'A', version: 9, end: { joint: 'J6' } },
      { type: 'authorityShortened', train: 'A', version: 9, end: { signal: 'S8' } },
      { type: 'authorityShortened', train: 'B', version: 9, end: { signal: 'S1' } },
      { type: 'shorteningRefused', train: 'A', version: 2 },
      { type: 'shorteningRefused', train: 'A', version: 1 },
      { type: 'authorityAcknowledged', train: 'A', version: 1 },
      { type: 'authorityLapsed', train: 'A', version: 1 },
      { type: 'trainStopped', train: 'A', route: 'S1-S2', setting: 1 },
    ];
    for (const event of ignored) expect(fold(model, [event], state), event.type).toBe(state);
    expect(
      fold(model, [{ type: 'authorityLapsed', train: 'A', version: 2 }], state).trains,
    ).toEqual({});
  });

  it('trims the track the train has passed as its routes release behind it', () => {
    const state = fold(model, [
      ...granted,
      { type: 'sectionReleased', route: 'S1-S2', setting: 1, section: 'T2' },
      { type: 'sectionReleased', route: 'S1-S2', setting: 1, section: 'T3' },
    ]);
    expect(state.trains.A?.steps.map((s) => s.section)).toEqual(['T4', 'T5']);
    // A release for a setting the authority isn't over trims nothing.
    const other = fold(
      model,
      [{ type: 'sectionReleased', route: 'S1-S2', setting: 2, section: 'T4' }],
      state,
    );
    expect(other.trains).toBe(state.trains);
  });
});

describe('ends and answers', () => {
  it("ends at a route's exit signal, the end of the track, or the boundary into the next area", () => {
    expect(endOf(model, route(model, 'S1-S2'))).toEqual({ signal: 'S2' });
    expect(endOf(model, route(model, 'S2-J6'))).toEqual({ joint: 'J6' });
    const west = areaModel(twoAreas(), 'west');
    const boundary = [...west.boundary.keys()][0] ?? '';
    expect(endOf(west, route(west, boundary))).toEqual({ boundary: 'E_S1', next: 'east' });
    expect(endSignal({ boundary: 'E_S1', next: 'east' })).toBe('E_S1');
    expect(endSignal({ joint: 'J6' })).toBeNull();
    // A boundary signal's berth is in the track behind it, which the neighbour reads as its fringe.
    expect(areaModel(twoAreas(), 'east').berths.get('E_S1')).toEqual({
      section: 'W3',
      direction: 'up',
    });
  });

  it("sends the track from the train's head, or all of it if the head isn't on it", () => {
    const train = fold(model, granted).trains.A;
    if (train === undefined) throw new Error('No train A');
    const sections = (head: Parameters<typeof authorityDownlink>[3]) => {
      const answer = authorityDownlink(model, train, 1, head, 60_000);
      return answer.type === 'authority' ? answer.steps.map((s) => s.section) : [];
    };
    expect(sections({ section: 'T3', offset: 10, direction: 'up' })).toEqual(['T3', 'T4', 'T5']);
    expect(sections({ section: 'T9', offset: 10, direction: 'up' })).toHaveLength(5);
    expect(sections(null)).toHaveLength(5);
  });

  it('finds a signal two trains end at, and lets no train that never moved leave', () => {
    const state = fold(model, [
      { type: 'trainRegistered', train: 'A', berth: 'S1' },
      { type: 'trainRegistered', train: 'B', berth: 'S1' },
      { type: 'indicated', values: [{ kind: 'section', id: 'T1', occupied: false }] },
    ]);
    expect(sharedEnds(state)).toEqual(['S1']);
    // Their berth is clear, but neither was granted a route: a flicker, not a departure.
    expect(leftEvents(state)).toEqual([]);
  });
});
