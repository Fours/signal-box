// The train fold and authority's pure functions, on states built by hand: what the actor's tests
// don't reach, such as events for a version that's over, a second shortening, and boundary ends.
import { describe, expect, it } from 'vitest';
import {
  acceptEvents,
  areaModel,
  authorityDownlink,
  endOf,
  endSignal,
  expectedTrains,
  leftEvents,
  releasesOf,
  reportEvents,
  resumeOf,
  settingKey,
  sharedEnds,
  type AreaModel,
  type AreaState,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import { stepsAhead } from '../../src/interlocking/emergency.js';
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

describe('a train that laps (milestone 6, T8)', () => {
  const loops = areaModel(builtIn('little-railway'), 'loops');
  const lap = (setting: number): InterlockingEvent[] => [
    { type: 'routeSet', route: 'S3-S4', setting },
    { type: 'routeSet', route: 'S4-S3', setting },
  ];
  const at = { route: 'S3-S4', setting: 1 } as const;
  const next = { route: 'S4-S3', setting: 1 } as const;
  const run = fold(loops, [
    ...lap(1),
    { type: 'trainRegistered', train: 'b1', berth: 'S3' },
    {
      type: 'authorityGranted',
      train: 'b1',
      version: 2,
      routes: [at, next],
      end: { signal: 'S3' },
    },
    { type: 'sectionReleased', ...at, section: 'BT1' },
  ]);

  it('holds a route until it is wholly past it, then holds it no more', () => {
    expect(run.trains.b1?.steps.map((s) => s.section)).toEqual(['BT2', 'BT3', 'BT4', 'BT5', 'BT6']);
    expect(run.trains.b1?.routes).toEqual([at, next]);
    // The diamond's track circuit failed, so S3-S4 released no further, but S4-S3 did.
    const past = fold(loops, [{ type: 'sectionReleased', ...next, section: 'BT5' }], run);
    expect(past.trains.b1?.steps.map((s) => s.section)).toEqual(['BT6']);
    expect(past.trains.b1?.routes).toEqual([next]);
    // Its name is kept, so a report from it is known to be old: b1 is in BT6 now, and the way on is
    // counted from there, as `behind-its-steps` needs on the network.
    expect(past.trains.b1?.behind).toEqual(['S3-S4']);
    const head = { section: 'BT4', offset: 10, direction: 'up' } as const;
    const b1 = past.trains.b1;
    if (b1 === undefined) throw new Error('b1 is known');
    expect(stepsAhead(loops, b1, head)).toEqual([
      { step: { section: 'BT6', direction: 'up' }, from: 0, own: true },
    ]);
    expect(past.routes['S3-S4']?.locked).toEqual(['BT2', 'BT3', 'BT4']);
    // At the end of its authority it still holds the route it's in.
    const end = fold(loops, [{ type: 'sectionReleased', ...next, section: 'BT6' }], past);
    expect(end.trains.b1).toMatchObject({ steps: [], routes: [next] });
  });

  it('holds no more routes on its tenth lap than on its first', () => {
    let state = run;
    for (let setting = 2; setting <= 10; setting += 1) {
      const was = setting - 1;
      const released = (route: string, sections: readonly string[]): InterlockingEvent[] =>
        sections.map((section) => ({ type: 'sectionReleased', route, setting: was, section }));
      state = fold(
        loops,
        [
          ...released('S3-S4', was === 1 ? ['BT2', 'BT3', 'BT4'] : ['BT1', 'BT2', 'BT3', 'BT4']),
          ...released('S4-S3', ['BT5']),
          ...lap(setting),
          {
            type: 'authorityGranted',
            train: 'b1',
            version: setting + 1,
            routes: [
              { route: 'S3-S4', setting },
              { route: 'S4-S3', setting },
            ],
            end: { signal: 'S3' },
          },
        ],
        state,
      );
      expect(state.trains.b1?.routes.length).toBeLessThanOrEqual(3);
      expect(state.trains.b1?.behind?.length ?? 0).toBeLessThanOrEqual(2);
    }
    // Cancelled, the route it's held short of is this lap's, not its first.
    const cut = fold(
      loops,
      [{ type: 'authorityShortened', train: 'b1', version: 20, end: { signal: 'S3' } }],
      state,
    );
    expect(cut.trains.b1?.routes).toEqual([{ route: 'S4-S3', setting: 9 }]);
    expect(cut.trains.b1?.steps.map((s) => s.section)).toEqual(['BT6']);
    // An authority cut back, and an emergency stop lifted, forget none of what is behind it.
    expect(cut.trains.b1?.behind).toEqual(['S3-S4', 'S4-S3']);
    const lifted = fold(
      loops,
      [
        {
          type: 'emergencyStopped',
          train: 'b1',
          version: 21,
          at: { section: 'BT6', direction: 'up' },
          cause: { section: 'BT1', why: 'occupied' },
        },
        { type: 'emergencyLifted', train: 'b1', version: 22 },
      ],
      cut,
    );
    expect(lifted.trains.b1?.behind).toEqual(['S3-S4', 'S4-S3']);
  });

  it('frees a route behind it whose approach locking ran out while it held it', () => {
    const cancelled: InterlockingEvent = { type: 'routeCancelled', ...at, approachLocked: true };
    const indicated: InterlockingEvent = {
      type: 'indicated',
      values: loops.sections.map((id) => ({ kind: 'section', id, occupied: id === 'BT6' })),
    };
    const report = {
      type: 'report',
      train: 'b1',
      seq: 9,
      sentAt: 0,
      head: { section: 'BT6', offset: 100, direction: 'up' },
      speed: 10,
      length: 120,
      holds: 2,
    } as Parameters<typeof reportEvents>[2];
    const live = new Set(['b1']);
    const overdue = new Set([settingKey('S3-S4', 1)]);
    // Still through it, by its authority, it frees nothing.
    const through = fold(loops, [cancelled], run);
    expect(
      reportEvents(loops, through, report, live, overdue).filter((e) => e.type === 'routeReleased'),
    ).toEqual([]);
    const past = fold(
      loops,
      [indicated, { type: 'sectionReleased', ...next, section: 'BT5' }],
      through,
    );
    expect(reportEvents(loops, past, report, live, overdue)).toContainEqual({
      type: 'routeReleased',
      ...at,
    });
    // One whose timer hasn't run out waits for it.
    expect(reportEvents(loops, past, report, live, new Set())).toEqual([]);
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
    const state = fold(model, granted);
    const train = state.trains.A;
    if (train === undefined) throw new Error('No train A');
    const sections = (head: Parameters<typeof authorityDownlink>[4]) => {
      const answer = authorityDownlink(model, state, train, 1, head, 60_000);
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

describe('releasing behind a train on its own report (T8)', () => {
  // T8's hunt: an area restarted on the tick a train's tail left its route's first section, before
  // any of the route had released. Started again, it saw that section go from unknown to clear,
  // which isn't a train leaving it, and the route was held behind the train for good.
  const indicate = (values: Record<string, boolean>): InterlockingEvent => ({
    type: 'indicated',
    values: Object.entries(values).map(([id, occupied]) => ({
      kind: 'section' as const,
      id,
      occupied,
    })),
  });
  const report = (section: string, direction: 'up' | 'down' = 'up') =>
    ({
      type: 'report',
      train: 'A',
      seq: 9,
      sentAt: 0,
      head: { section, offset: 10, direction },
      speed: 20,
      length: 50,
      holds: 2,
      replyTo: null,
    }) as unknown as Parameters<typeof reportEvents>[2];
  const none = new Set<string>();
  const live = new Set(['A']);
  const at = { route: 'S1-S2', setting: 1 };
  const restarted = fold(model, [
    indicate({ T1: true, T2: false, T3: false, T4: false, T5: false }),
    ...granted,
    { type: 'signalCleared', ...at },
    { type: 'signalCleared', route: 'S2-J6', setting: 1 },
    indicate({ T2: true }),
    indicate({ T1: false }),
    { type: 'started' },
    indicate({ T1: false, T2: false, T3: true, T4: false, T5: false }),
  ]);

  it('releases the sections behind its head, known clear, from the front', () => {
    expect(restarted.routes['S1-S2']).toMatchObject({ locked: ['T2', 'T3', 'T4'] });
    expect(releasesOf(model, restarted, restarted)).toEqual([]);
    const events = reportEvents(model, restarted, report('T3'), live, none);
    expect(events).toEqual([{ type: 'sectionReleased', ...at, section: 'T2' }]);
    expect(fold(model, events, restarted).trains.A?.steps[0]).toEqual({
      section: 'T3',
      direction: 'up',
    });
  });

  it('releases a route wholly behind its head, then its overlap and the route', () => {
    const on = fold(model, [indicate({ T3: false, T4: false, T5: true })], restarted);
    expect(reportEvents(model, on, report('T5'), live, none)).toEqual([
      { type: 'sectionReleased', ...at, section: 'T2' },
      { type: 'sectionReleased', ...at, section: 'T3' },
      { type: 'sectionReleased', ...at, section: 'T4' },
      { type: 'overlapReleased', ...at },
      { type: 'routeReleased', ...at },
    ]);
  });

  it('releases nothing behind a head it can’t place, or past a section not known clear', () => {
    // Facing the other way, outside its authority, or in a section that doesn't read occupied.
    expect(reportEvents(model, restarted, report('T3', 'down'), live, none)).toEqual([]);
    expect(reportEvents(model, restarted, report('T6'), live, none)).toEqual([]);
    const quiet = fold(model, [indicate({ T3: false })], restarted);
    expect(reportEvents(model, quiet, report('T3'), live, none)).toEqual([]);
    // Its tail still in T2.
    const long = fold(model, [indicate({ T2: true })], restarted);
    expect(reportEvents(model, long, report('T3'), live, none)).toEqual([]);
  });
});

describe('a train standing at the end of the track (T8)', () => {
  // T8's hunt: failed track circuits held a route into a platform at buffers until its train had
  // turned round there and registered again, facing out. Its new authority held nothing of the
  // route, which held the platform for good. At buffers, standing lets the route go (the next
  // describe); off the edge of the railway, it doesn't.
  const indicate = (values: Record<string, boolean>): InterlockingEvent => ({
    type: 'indicated',
    values: Object.entries(values).map(([id, occupied]) => ({
      kind: 'section' as const,
      id,
      occupied,
    })),
  });
  const report = (direction: 'up' | 'down', train = 'A') =>
    ({
      type: 'report',
      train,
      seq: 9,
      sentAt: 0,
      head: { section: 'T5', offset: 10, direction },
      speed: 0,
      length: 50,
      holds: 0,
      replyTo: null,
    }) as unknown as Parameters<typeof reportEvents>[2];
  const none = new Set<string>();
  const at = { route: 'S2-J6', setting: 1 };
  const inT5 = fold(model, [
    indicate({ T1: true, T2: false, T3: false, T4: false, T5: false }),
    ...granted,
    { type: 'signalCleared', route: 'S1-S2', setting: 1 },
    { type: 'signalCleared', ...at },
    indicate({ T2: true, T1: false }),
    indicate({ T3: true, T2: false }),
    indicate({ T4: true, T3: false }),
    indicate({ T5: true, T4: false }),
    { type: 'authorityLapsed', train: 'A', version: 2 },
  ]);

  it('keeps a route off the edge of the railway, which a train standing in it hasn’t left (T8)', () => {
    // T8's hunt: b1's computer stopped it short in J_T10, on J_S4-J_J15 off the edge of the
    // railway, under a long radio loss. Standing there let the route go, so once its authority
    // lapsed nothing could take it up again, and it stood for good. J6 here isn't buffers either.
    expect(inT5.routes['S2-J6']).toMatchObject({ phase: 'releasing', locked: ['T5'] });
    for (const direction of ['down', 'up'] as const) {
      expect(
        reportEvents(model, inT5, report(direction), none, none).filter(
          (e) => e.type === 'routeReleased',
        ),
      ).toEqual([]);
    }
    // Standing facing the way the route runs, it's taken up again, to the edge.
    expect(resumeOf(model, inT5, report('up'))).toEqual({
      ...at,
      section: 'T5',
      end: { joint: 'J6' },
    });
  });
});

describe('a train turned round past a failed track circuit (T8)', () => {
  // T8's hunt: u1 ran into a platform at buffers on a route whose first section's track circuit
  // had failed. Nothing released behind it, and once the track circuit was repaired u1 stood in
  // the route's last section, with every section before it clear. Its authority lapsed under a
  // radio cut, and it registered again facing out: the route held the platform for good.
  const terminus = areaModel(builtIn('terminus'), 'tm');
  const indicate = (values: Record<string, boolean>): InterlockingEvent => ({
    type: 'indicated',
    values: Object.entries(values).map(([id, occupied]) => ({
      kind: 'section' as const,
      id,
      occupied,
    })),
  });
  const report = (direction: 'up' | 'down', train = 'A') =>
    ({
      type: 'report',
      train,
      seq: 9,
      sentAt: 0,
      head: { section: 'T5', offset: 10, direction },
      speed: 0,
      length: 50,
      holds: 0,
      replyTo: null,
    }) as unknown as Parameters<typeof reportEvents>[2];
  const none = new Set<string>();
  const at = { route: 'S2-J6', setting: 1 };
  const ran = fold(terminus, [
    indicate({ T2: true, T3: false, T4: false, T5: false }),
    { type: 'routeSet', ...at },
    { type: 'trainRegistered', train: 'A', berth: 'S2' },
    { type: 'signalCleared', ...at },
    {
      type: 'authorityGranted',
      train: 'A',
      version: 2,
      routes: [at],
      end: { joint: 'J6' },
    },
    indicate({ T3: true }),
    indicate({ T2: false }),
    indicate({ T4: true }),
    indicate({ T5: true }),
    indicate({ T4: false }),
    { type: 'authorityLapsed', train: 'A', version: 2 },
  ]);
  const repaired = fold(terminus, [indicate({ T3: false })], ran);

  it('lets the route go once every section before the one the train stands in reads clear', () => {
    expect(repaired.routes['S2-J6']).toMatchObject({
      phase: 'releasing',
      locked: ['T3', 'T4', 'T5'],
    });
    for (const direction of ['down', 'up'] as const) {
      expect(reportEvents(terminus, repaired, report(direction), none, none)).toContainEqual({
        type: 'routeReleased',
        ...at,
      });
    }
    // Not while a section behind it reads occupied, as T3 did before its repair.
    const released = (state: typeof ran, train = 'A') =>
      reportEvents(terminus, state, report('down', train), none, none).filter(
        (e) => e.type === 'routeReleased',
      );
    expect(released(ran)).toEqual([]);
    // Nor while the section it stands in reads clear.
    expect(released(fold(terminus, [indicate({ T5: false })], repaired))).toEqual([]);
    // Nor while another train holds authority through the route.
    const other = fold(
      terminus,
      [
        {
          type: 'trainResumed',
          train: 'B',
          route: 'S2-J6',
          setting: 1,
          section: 'T5',
          end: { joint: 'J6' },
        },
      ],
      repaired,
    );
    expect(released(other)).toEqual([]);
  });
});

describe('taking a train up again inside a route (T8)', () => {
  // T8's hunt: a train whose authority lapsed under a long radio cut stood where its computer
  // stopped it, inside a route, where no berth or approach could register it, and held the route
  // for good. Here A's lapsed as it stood in T3, in S1-S2.
  const indicate = (values: Record<string, boolean>): InterlockingEvent => ({
    type: 'indicated',
    values: Object.entries(values).map(([id, occupied]) => ({
      kind: 'section' as const,
      id,
      occupied,
    })),
  });
  const stood = fold(model, [
    ...granted,
    { type: 'signalCleared', route: 'S1-S2', setting: 1 },
    indicate({ T1: true, T2: false, T3: false, T4: false, T5: false }),
    indicate({ T2: true, T1: false }),
    indicate({ T3: true, T2: false }),
    { type: 'authorityLapsed', train: 'A', version: 2 },
  ]);
  const report = (section: string, speed = 0, direction: 'up' | 'down' = 'up') =>
    ({
      type: 'report',
      train: 'A',
      seq: 9,
      sentAt: 0,
      head: { section, offset: 10, direction },
      speed,
      length: 50,
      holds: 0,
      replyTo: null,
    }) as unknown as Parameters<typeof reportEvents>[2];
  const none = new Set<string>();
  const resumed: InterlockingEvent = {
    type: 'trainResumed',
    train: 'A',
    route: 'S1-S2',
    setting: 1,
    section: 'T3',
    end: { signal: 'S2' },
  };

  it('gives a train standing in the route the rest of it, to the route’s end', () => {
    expect(stood.trains.A).toBeUndefined();
    expect(stood.routes['S1-S2']).toMatchObject({ phase: 'releasing' });
    expect(reportEvents(model, stood, report('T3'), none, none)[0]).toEqual(resumed);
    expect(fold(model, [resumed], stood).trains.A).toEqual({
      version: 3,
      routes: [{ route: 'S1-S2', setting: 1 }],
      steps: ['T3', 'T4'].map((section) => ({ section, direction: 'up' })),
      end: { signal: 'S2' },
      replaced: null,
    });
    // Once: a train the area knows keeps what it has.
    const once = fold(model, [resumed], stood);
    expect(fold(model, [resumed], once)).toBe(once);
  });

  it('takes up none while the train moves, faces the other way, or meets anything ahead', () => {
    expect(reportEvents(model, stood, report('T3', 2), none, none)).toEqual([]);
    expect(resumeOf(model, stood, report('T3', 0, 'down'))).toBeNull();
    expect(resumeOf(model, fold(model, [indicate({ T4: true })], stood), report('T3'))).toBeNull();
    // Nor in a route it hasn't entered, or one another train holds.
    expect(resumeOf(model, fold(model, granted), report('T2'))).toBeNull();
    const other = fold(model, [{ ...resumed, train: 'B' }], stood);
    expect(resumeOf(model, other, report('T3'))).toBeNull();
    // At the exit signal's berth it registers there instead.
    const atExit = fold(model, [indicate({ T4: true, T3: false })], stood);
    expect(resumeOf(model, atExit, report('T4'))).toBeNull();
  });

  it('takes up a train that ran on into a route approach locked behind it (T8)', () => {
    // T8's hunt: u1's authority lapsed under a radio cut as it ran toward T_S7, and the terminus
    // cancelled T_S7-T_J6 under approach locking. Braking late, u1 ran on into the route on the
    // authority its cab still showed, and stood in T_T15, where nothing took it up. Here A ran on
    // past S1 into T2.
    const cancelled = fold(model, [
      ...granted,
      { type: 'signalCleared', route: 'S1-S2', setting: 1 },
      indicate({ T1: true, T2: false, T3: false, T4: false, T5: false }),
      { type: 'authorityLapsed', train: 'A', version: 2 },
      { type: 'routeCancelled', route: 'S1-S2', setting: 1, approachLocked: true },
      indicate({ T2: true, T1: false }),
    ]);
    expect(cancelled.trains.A).toBeUndefined();
    expect(cancelled.routes['S1-S2']).toMatchObject({ phase: 'approachLocked' });
    const fromT2: InterlockingEvent = { ...resumed, section: 'T2' };
    expect(reportEvents(model, cancelled, report('T2'), none, none)[0]).toEqual(fromT2);
    // Taken up, it's in the route, which releases behind it from then on.
    const taken = fold(model, [fromT2], cancelled);
    expect(taken.trains.A).toMatchObject({
      routes: [{ route: 'S1-S2', setting: 1 }],
      steps: ['T2', 'T3', 'T4'].map((section) => ({ section, direction: 'up' })),
    });
    expect(taken.routes['S1-S2']).toMatchObject({ phase: 'releasing' });
    // Not while it moves, nor with anything ahead.
    expect(resumeOf(model, cancelled, report('T2', 2))).toBeNull();
    expect(
      resumeOf(model, fold(model, [indicate({ T3: true })], cancelled), report('T2')),
    ).toBeNull();
  });

  it('takes up a train it knows only as due at the route’s entrance, standing inside it (T8)', () => {
    // T8's hunt: u1's authority lapsed in the terminus under two radio cuts, with its head past
    // T_S7 in T_S7-T_J6. The single line, still holding its tail, asked the terminus to expect it
    // at T_S7, so the terminus knew it only as due at a signal behind it, and it stood for good.
    const due = fold(model, [{ type: 'trainRegistered', train: 'A', berth: 'S1' }], stood);
    expect(due.trains.A).toMatchObject({ end: { signal: 'S1' }, routes: [] });
    const events = reportEvents(model, due, report('T3'), new Set(['A']), none);
    expect(events[0]).toEqual(resumed);
    expect(fold(model, [resumed], due).trains.A).toMatchObject({
      routes: [{ route: 'S1-S2', setting: 1 }],
      steps: ['T3', 'T4'].map((section) => ({ section, direction: 'up' })),
      end: { signal: 'S2' },
    });
    // And one due at another signal: it may have run on through more than one route before it
    // stopped, and only the train that entered a route stands in it (T8's last round: seed 2336
    // of chaos `heavy`, u1 due at L_S7 for good while it stood in L_S1-L_S3).
    const elsewhere = fold(model, [{ type: 'trainRegistered', train: 'A', berth: 'S2' }], stood);
    expect(reportEvents(model, elsewhere, report('T3'), new Set(['A']), none)[0]).toEqual(resumed);
  });

  it('registers a train it knows only as due behind it, standing at a berth further on (T8)', () => {
    // T8's hunt: the single line let u1's authority lapse under a radio cut as it stood at L_S1,
    // at the end of L_S7-L_S1, and the junction, still holding u1, asked it to expect u1 at L_S7
    // again. Known only as due at a signal behind it, u1 couldn't register at L_S1, and stood for
    // good. Here A stands at S2's berth, in T4, known only as due at S1.
    const atS2 = fold(model, [indicate({ T4: true, T3: false })], stood);
    const due = fold(model, [{ type: 'trainRegistered', train: 'A', berth: 'S1' }], atS2);
    const events = reportEvents(model, due, report('T4'), new Set(['A']), none);
    expect(events[0]).toEqual({ type: 'trainRegistered', train: 'A', berth: 'S2' });
    expect(fold(model, [events[0] as InterlockingEvent], due).trains.A).toMatchObject({
      end: { signal: 'S2' },
      routes: [],
    });
    // Not while it moves.
    expect(
      reportEvents(model, due, report('T4', 2), new Set(['A']), none).filter(
        (e) => e.type === 'trainRegistered',
      ),
    ).toEqual([]);
  });

  it('registers a train handed on behind it, given a route it isn’t in, at a berth further on (T8)', () => {
    // T8's hunt: the single line let u1's authority lapse under a radio cut as it stood at L_S3.
    // The junction, which a failed track circuit had kept from seeing u1 leave, asked it to expect
    // u1 at L_S7 again, and the single line gave u1 L_S7-L_S1, behind it. Holding a route it would
    // never run, u1 stood for good.
    const single = areaModel(builtIn('network'), 'single');
    const at = { route: 'L_S7-L_S1', setting: 2 };
    const handed = fold(single, [
      indicate({ L_T13: false, L_T15: false, L_T1: false, L_T2: false, L_T5: true }),
      { type: 'trainAccepted', train: 'u1', at: 'L_S7', from: 'junction' },
      { type: 'routeSet', ...at },
      { type: 'signalCleared', ...at },
      { type: 'authorityGranted', train: 'u1', version: 1, routes: [at], end: { signal: 'L_S1' } },
    ]);
    const u1 = (section: string, speed = 0) => ({ ...report(section, speed), train: 'u1' });
    const live = new Set(['u1']);
    const registered = { type: 'trainRegistered', train: 'u1', berth: 'L_S3' };
    expect(reportEvents(single, handed, u1('L_T5'), live, none)[0]).toEqual(registered);
    // Not while it moves, nor from the neighbour's track it was handed on from, where it's due.
    const registers = (r: ReturnType<typeof u1>) =>
      reportEvents(single, handed, r, live, none).filter((e) => e.type === 'trainRegistered');
    expect(registers(u1('L_T5', 2))).toEqual([]);
    expect(registers(u1('J_T5'))).toEqual([]);
    // Nor once it has entered the route it was given, its steps trimmed to where it is.
    const entered = fold(single, [indicate({ L_T13: true })], handed);
    expect(
      reportEvents(single, entered, u1('L_T13'), live, none).filter(
        (e) => e.type === 'trainRegistered',
      ),
    ).toEqual([]);
  });
});

describe('handoff', () => {
  const west = areaModel(twoAreas(), 'west');
  const east = areaModel(twoAreas(), 'east');
  const handed = { train: 'A', at: 'E_S1', from: 'west' };

  /** West: A registered at W_S3 and granted the boundary route, to E_S1. */
  const bound = fold(west, [
    { type: 'routeSet', route: 'W_S3-E_S1', setting: 1 },
    { type: 'trainRegistered', train: 'A', berth: 'W_S3' },
    {
      type: 'authorityGranted',
      train: 'A',
      version: 2,
      routes: [{ route: 'W_S3-E_S1', setting: 1 }],
      end: { boundary: 'E_S1', next: 'east' },
    },
  ]);

  it('hands on each train whose authority ends at a boundary, and says when it is accepted', () => {
    expect(expectedTrains(bound)).toEqual([{ train: 'A', at: 'E_S1', next: 'east' }]);
    expect(
      expectedTrains(fold(west, [{ type: 'trainRegistered', train: 'B', berth: 'W_S1' }])),
    ).toEqual([]);
    const train = bound.trains.A;
    if (train === undefined) throw new Error('No train A');
    expect(authorityDownlink(west, bound, train, 1, null, 60_000, true)).toMatchObject({
      accepted: true,
    });
    expect(authorityDownlink(west, bound, train, 1, null, 60_000)).not.toHaveProperty('accepted');
    // Only an authority that ends at a boundary says so.
    const registered = fold(west, [{ type: 'trainRegistered', train: 'B', berth: 'W_S1' }]);
    const atSignal = registered.trains.B;
    if (atSignal === undefined) throw new Error('No train B');
    expect(authorityDownlink(west, registered, atSignal, 1, null, 60_000, true)).not.toHaveProperty(
      'accepted',
    );
  });

  it('accepts a train handed on as a registration at the boundary signal, once', () => {
    const events = acceptEvents(east, east.initial, handed);
    expect(events).toEqual([{ type: 'trainAccepted', ...handed }]);
    const state = fold(east, events ?? []);
    expect(state.trains.A).toEqual({
      version: 1,
      routes: [],
      steps: [{ section: 'W3', direction: 'up' }],
      end: { signal: 'E_S1' },
      replaced: null,
    });
    // Asked again, it answers without persisting anything, and a second event changes nothing.
    expect(acceptEvents(east, state, handed)).toEqual([]);
    expect(fold(east, [{ type: 'trainAccepted', ...handed }], state)).toBe(state);
    // Extended since, from E_S1 on, it's still the train accepted there: asked again, as by a west
    // that restarted, it answers, so west says so to the train again (T8).
    const extended = fold(
      east,
      [
        { type: 'routeSet', route: 'E_S1-E_S3', setting: 1 },
        {
          type: 'authorityGranted',
          train: 'A',
          version: 2,
          routes: [{ route: 'E_S1-E_S3', setting: 1 }],
          end: { signal: 'E_S3' },
        },
      ],
      state,
    );
    expect(acceptEvents(east, extended, handed)).toEqual([]);
    // A train it knows bound for another signal isn't accepted here.
    expect(acceptEvents(east, state, { ...handed, at: 'E_S3' })).toBeNull();
  });

  it("refuses a signal that isn't a boundary into it, or one another train is bound for", () => {
    // E_S3's berth is east's own track; S9 isn't a signal; W_S3 is west's.
    for (const at of ['E_S3', 'S9', 'W_S3']) {
      expect(acceptEvents(east, east.initial, { ...handed, at }), at).toBeNull();
    }
    const other = fold(east, [{ type: 'trainAccepted', train: 'B', at: 'E_S1', from: 'west' }]);
    expect(acceptEvents(east, other, handed)).toBeNull();
    // B has run on from E_S1, but its authority still covers the berth behind it.
    const covering = fold(
      east,
      [
        { type: 'routeSet', route: 'E_S1-E_S3', setting: 1 },
        {
          type: 'authorityGranted',
          train: 'B',
          version: 2,
          routes: [{ route: 'E_S1-E_S3', setting: 1 }],
          end: { signal: 'E_S3' },
        },
      ],
      other,
    );
    expect(acceptEvents(east, covering, handed)).toBeNull();
  });

  it("lets a train go once its routes' sections have released, though an overlap still waits", () => {
    const passed = fold(
      west,
      [
        { type: 'indicated', values: [{ kind: 'section', id: 'W2', occupied: false }] },
        { type: 'indicated', values: [{ kind: 'section', id: 'W3', occupied: false }] },
      ],
      bound,
    );
    expect(leftEvents(passed)).toEqual([]);
    const released = fold(
      west,
      [{ type: 'sectionReleased', route: 'W_S3-E_S1', setting: 1, section: 'W3' }],
      passed,
    );
    expect(released.routes['W_S3-E_S1']).toMatchObject({ locked: [], overlapLocked: true });
    expect(leftEvents(released)).toEqual([{ type: 'trainLeft', train: 'A' }]);
  });

  it('lets a boundary route go for a train it no longer knows, standing in its last section (T8)', () => {
    // A ran to E_S1 with its radio cut: its authority lapsed here as it stood in W3, and it
    // registered again in east, at E_S1. West heard it only as a train it didn't know, and held
    // the route's last section for good: T8's hunt found the single line's L_S6-J_S10 held so.
    const indicate = (id: string, occupied: boolean): InterlockingEvent => ({
      type: 'indicated',
      values: [{ kind: 'section', id, occupied }],
    });
    const standing = fold(
      west,
      [
        { type: 'signalCleared', route: 'W_S3-E_S1', setting: 1 },
        indicate('W2', true),
        indicate('W3', true),
        indicate('W2', false),
        { type: 'sectionReleased', route: 'W_S3-E_S1', setting: 1, section: 'W2' },
        { type: 'overlapReleased', route: 'W_S3-E_S1', setting: 1 },
        { type: 'authorityLapsed', train: 'A', version: 2 },
      ],
      bound,
    );
    expect(standing.trains.A).toBeUndefined();
    expect(standing.routes['W_S3-E_S1']).toMatchObject({ phase: 'releasing', locked: ['W3'] });
    const report = (speed: number) =>
      ({
        type: 'report',
        train: 'A',
        seq: 9,
        sentAt: 0,
        head: { section: 'W3', offset: 150, direction: 'up' },
        speed,
        length: 100,
        holds: 0,
        replyTo: null,
      }) as unknown as Parameters<typeof reportEvents>[2];
    const none = new Set<string>();
    expect(reportEvents(west, standing, report(0), none, none)).toEqual([
      { type: 'trainStopped', train: 'A', route: 'W_S3-E_S1', setting: 1 },
      { type: 'routeReleased', route: 'W_S3-E_S1', setting: 1 },
    ]);
    // Not while it moves.
    expect(reportEvents(west, standing, report(3), none, none)).toEqual([]);
  });

  it('lets a train go that reports itself past its boundary, its steps known clear (T8)', () => {
    // West restarted as A ran through: it saw W2 and W3 come known clear, never occupied, so no
    // section released. A's own report puts its head in east's track, past E_S1. T8's hunt found
    // a terminus that held such a route, and renewed the train's authority, for good.
    const passed = fold(
      west,
      [
        {
          type: 'indicated',
          values: ['W2', 'W3'].map((id) => ({ kind: 'section' as const, id, occupied: false })),
        },
      ],
      bound,
    );
    expect(leftEvents(passed)).toEqual([]);
    const report = (section: string, direction: 'up' | 'down' = 'up') =>
      ({
        type: 'report',
        train: 'A',
        seq: 9,
        sentAt: 0,
        head: { section, offset: 10, direction },
        speed: 15,
        length: 100,
        holds: 2,
        replyTo: null,
      }) as unknown as Parameters<typeof reportEvents>[2];
    const none = new Set<string>();
    expect(reportEvents(west, passed, report('E1'), none, none)).toEqual([
      { type: 'trainLeft', train: 'A' },
    ]);
    // Not while a step is unknown or occupied, and not with its head still in west's own track.
    expect(reportEvents(west, bound, report('E1'), none, none)).toEqual([]);
    expect(reportEvents(west, passed, report('W3'), none, none)).toEqual([]);
  });
});
