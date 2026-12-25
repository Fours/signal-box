// The routes the dispatcher cancels, as a signaller would after a failure (decision 0014): one left
// releasing by a train that ran through while its area was down, and one left cleared for a train
// that has gone. Anything a train may still be in, or coming to, is left alone. T9 found both on
// three nodes; here each is read from an area's status by hand. And a working whose train no area
// knows, which has left only if its authority ran off the railway (T3).
import { describe, expect, it } from 'vitest';
import { decide, viewOf } from '../../src/dispatcher/decide.js';
import {
  INITIAL_DISPATCHER_STATE,
  onDispatcherEvent,
  type DispatcherEvent,
} from '../../src/dispatcher/index.js';
import type { AreaStatus, TrainAuthority } from '../../src/interlocking/index.js';
import { chainAt } from '../../src/timetable/index.js';
import { timetable } from './helpers.js';

const plan = timetable('network-hour');

type Phase = AreaStatus['routes'][string]['phase'];

/** The single line's status, with these routes set and these sections occupied and locked. */
function single(
  routes: Readonly<Record<string, Phase>>,
  sections: Readonly<Record<string, { occupied: boolean | 'unknown'; lockedBy: string[] }>>,
  trains: Readonly<Record<string, Partial<TrainAuthority>>> = {},
): AreaStatus {
  return {
    area: 'single',
    node: null,
    routes: Object.fromEntries(
      Object.entries(routes).map(([r, phase]) => [r, { phase, setting: 1 }]),
    ),
    sections,
    points: {},
    signals: {},
    fringe: {},
    fringeLocks: {},
    fringeHeld: {},
    trains: Object.fromEntries(
      Object.entries(trains).map(([id, t]) => [
        id,
        { version: 1, routes: [], steps: [], end: { signal: 'L_S1' }, replaced: null, ...t },
      ]),
    ),
    trainLocks: {},
    reports: {},
  };
}

const stranded = (status: AreaStatus) => viewOf(plan, [status]).stranded();

describe('routes left with nothing to do', () => {
  it('cancels a releasing route with nothing in it and no authority through it', () => {
    const status = single(
      { 'L_S5-T_S7': 'releasing', 'L_S4-J_S10': 'releasing' },
      {
        L_T8: { occupied: false, lockedBy: ['L_S5-T_S7'] },
        L_T9: { occupied: false, lockedBy: ['L_S5-T_S7'] },
        L_T1: { occupied: false, lockedBy: ['L_S4-J_S10'] },
      },
    );
    expect(stranded(status)).toEqual([
      { route: 'L_S4-J_S10', area: 'single' },
      { route: 'L_S5-T_S7', area: 'single' },
    ]);
    // The poll decides to cancel them, and journals nothing for it.
    const decision = decide(plan, INITIAL_DISPATCHER_STATE, viewOf(plan, [status]), 0, new Set());
    expect(decision.cancels).toEqual(stranded(status));
  });

  it('cancels none with keeps-leftover-routes planted (T6)', () => {
    const status = single(
      { 'L_S4-J_S10': 'releasing' },
      { L_T1: { occupied: false, lockedBy: ['L_S4-J_S10'] } },
    );
    const view = viewOf(plan, [status]);
    expect(view.stranded()).toEqual([{ route: 'L_S4-J_S10', area: 'single' }]);
    const decision = decide(
      plan,
      INITIAL_DISPATCHER_STATE,
      view,
      0,
      new Set(),
      'keeps-leftover-routes',
    );
    expect(decision.cancels).toEqual([]);
  });

  it('leaves a releasing route a train may be in, or has authority through', () => {
    const occupied = single(
      { 'L_S5-T_S7': 'releasing' },
      { L_T8: { occupied: true, lockedBy: ['L_S5-T_S7'] } },
    );
    const unknown = single(
      { 'L_S5-T_S7': 'releasing' },
      { L_T8: { occupied: 'unknown', lockedBy: ['L_S5-T_S7'] } },
    );
    const through = single(
      { 'L_S5-T_S7': 'releasing' },
      { L_T8: { occupied: false, lockedBy: ['L_S5-T_S7'] } },
      { u1: { routes: [{ route: 'L_S5-T_S7', setting: 1 }] } },
    );
    const replaced = single(
      { 'L_S5-T_S7': 'releasing' },
      { L_T8: { occupied: false, lockedBy: ['L_S5-T_S7'] } },
      {
        u1: {
          replaced: {
            version: 1,
            routes: [{ route: 'L_S5-T_S7', setting: 1 }],
            steps: [],
            end: { signal: 'T_S7' },
          },
        },
      },
    );
    for (const status of [occupied, unknown, through, replaced])
      expect(stranded(status)).toEqual([]);
  });

  it('leaves a releasing route that locks nothing here to its overlap timer', () => {
    // J_S2-L_S7 just crossed: its train has left the junction, and only its overlap, held in the
    // single line, is left, which the area releases by its timer.
    const crossed = {
      ...single({ 'J_S2-L_S7': 'releasing' }, { J_T5: { occupied: false, lockedBy: [] } }),
      area: 'junction',
      fringeHeld: { 'J_S2-L_S7': 1 },
    };
    expect(stranded(crossed)).toEqual([]);
  });

  it('cancels a cleared route nobody has authority to or through, and leaves one somebody has', () => {
    const route = plan.layout.routeTable.find((r) => r.id === 'L_S5-T_S7');
    expect(route?.entrance).toBe('L_S5');
    const orphan = single({ 'L_S5-T_S7': 'cleared', 'L_S4-J_S10': 'set' }, {});
    expect(stranded(orphan)).toEqual([{ route: 'L_S5-T_S7', area: 'single' }]);
    const waiting = single({ 'L_S5-T_S7': 'cleared' }, {}, { u1: { end: { signal: 'L_S5' } } });
    const atBoundary = single(
      { 'L_S5-T_S7': 'cleared' },
      {},
      { u1: { end: { boundary: 'L_S5', next: 'terminus' } } },
    );
    const through = single(
      { 'L_S5-T_S7': 'cleared' },
      {},
      {
        u1: {
          routes: [{ route: 'L_S5-T_S7', setting: 1 }],
          end: { boundary: 'T_S7', next: 'terminus' },
        },
      },
    );
    for (const status of [waiting, atBoundary, through]) expect(stranded(status)).toEqual([]);
  });

  it('cancels a set route nobody has authority to, once every area answers (T8)', () => {
    // T8's hunt: L_S8-L_S2 was set for u2, whose authority lapsed before its signal cleared. u2
    // registered again at L_S2 and ran into the route's sections, so it could neither clear nor
    // release, and it refused u2's next route, L_S2-L_S6, for good.
    const others = plan.layout.areas.filter((a) => a.id !== 'single').map((a) => a.id);
    const all = (s: AreaStatus, coming: Readonly<Record<string, Partial<TrainAuthority>>> = {}) => [
      s,
      ...others.map((area) => ({ ...single({}, {}, coming), area })),
    ];
    const set = single(
      { 'L_S8-L_S2': 'set' },
      { L_T8: { occupied: true, lockedBy: ['L_S8-L_S2'] } },
      {
        u2: { end: { signal: 'L_S2' } },
      },
    );
    expect(viewOf(plan, all(set)).stranded()).toEqual([{ route: 'L_S8-L_S2', area: 'single' }]);
    // Not while a train's authority ends at its entrance, in any area, or while an area is silent.
    const waiting = single({ 'L_S8-L_S2': 'set' }, {}, { u2: { end: { signal: 'L_S8' } } });
    expect(viewOf(plan, all(waiting)).stranded()).toEqual([]);
    const coming = all(single({ 'L_S8-L_S2': 'set' }, {}), {
      u2: { end: { boundary: 'L_S8', next: 'single' } },
    });
    expect(viewOf(plan, coming).stranded()).toEqual([]);
    expect(viewOf(plan, [set, ...others.map(() => null)]).stranded()).toEqual([]);
  });

  it('reads only the areas that answered', () => {
    expect(viewOf(plan, [null, null, null]).stranded()).toEqual([]);
  });
});

describe('a working whose train no area knows', () => {
  // 2W02 leaves the railway at J_J7, with u4. Every area answers, and none knows u4.
  const statuses = plan.layout.areas.map((a) => ({ ...single({}, {}), area: a.id }));
  const after = (...events: DispatcherEvent[]) =>
    events.reduce(onDispatcherEvent, INITIAL_DISPATCHER_STATE);
  const ends = (state: ReturnType<typeof after>) =>
    decide(plan, state, viewOf(plan, statuses), 600_000, new Set()).events.filter(
      (e) => e.type === 'workingEnded' && e.working === '2W02',
    );

  it('hasn’t ended before it was leaving: its train’s authority has lapsed, and it’s still there', () => {
    expect(plan.workings.get('2W02')?.forms).toBeNull();
    expect(ends(after({ type: 'workingStarted', working: '2W02' }))).toEqual([]);
  });

  it('has ended once it was leaving: its train has left the railway', () => {
    const leaving = after(
      { type: 'workingStarted', working: '2W02' },
      { type: 'leaving', working: '2W02' },
    );
    expect(leaving.workings['2W02']?.phase).toBe('leaving');
    expect(ends(leaving)).toEqual([{ type: 'workingEnded', working: '2W02' }]);
  });

  it('is leaving again once an area knows its train again: its authority lapsed as it left (T8)', () => {
    // T8's hunt: b1's authority lapsed as it was leaving, its radio failing, so every area let it go,
    // and its working ended with b1 still there. Taken up again, it stood at its last signal for
    // good: no working of its asked for the route out.
    const w = plan.workings.get('2W02');
    const chain = chainAt(plan, 'u4') ?? [];
    expect(chain.at(-1)).toBe('2W02');
    const ended = after(
      ...chain.flatMap((h): DispatcherEvent[] => [
        { type: 'workingStarted', working: h },
        { type: 'workingEnded', working: h },
      ]),
    );
    const last = w?.signals.at(-2) as string;
    const route = w?.routes.at(-1)?.id as string;
    const known = statuses.map((s) =>
      s.area === plan.layout.signalAreas[last]
        ? {
            ...s,
            routes: { [route]: { phase: 'unset' as const, setting: 1 } },
            trains: { u4: trainAt(last) },
          }
        : s,
    );
    const of2W02 = (d: ReturnType<typeof decide>) => ({
      events: d.events.filter((e) => 'working' in e && e.working === '2W02'),
      asks: d.asks.filter((a) => a.working === '2W02'),
    });
    const decision = of2W02(decide(plan, ended, viewOf(plan, known), 600_000, new Set()));
    expect(decision.events).toEqual([{ type: 'leaving', working: '2W02' }]);
    expect(decision.asks).toEqual([
      { working: '2W02', route, area: plan.layout.signalAreas[last] },
    ]);
    // Not while no area knows it.
    expect(of2W02(decide(plan, ended, viewOf(plan, statuses), 600_000, new Set()))).toEqual({
      events: [],
      asks: [],
    });
  });
});

/** An authority to a signal, and nothing past it. */
const trainAt = (signal: string): TrainAuthority => ({
  version: 1,
  routes: [],
  steps: [],
  end: { signal },
  replaced: null,
});

describe('a train stopped with its tail outside its platform (milestone 7, T8)', () => {
  // Seed 1723 of nodes: the terminus stopped u1 with its tail over T_P2, and lifted the stop, which
  // u1's radio lost. The dispatcher took it for standing at its call and turned it round, its head
  // then past the signal it was to start from, where nothing could register it, for good.
  const w = [...plan.workings.values()].find((x) => x.forms !== null);
  if (w === undefined) throw new Error('No working forms another');
  const berth = plan.workings.get(w.forms ?? '')?.signals[0] as string;
  const at = w.path.at(-1);
  const length = plan.trains.get(w.train)?.length ?? 0;
  const state = (
    [
      { type: 'workingStarted', working: w.headcode },
      { type: 'called', working: w.headcode, signal: berth, at: 0 },
    ] satisfies DispatcherEvent[]
  ).reduce(onDispatcherEvent, INITIAL_DISPATCHER_STATE);
  const turned = (offset: number | null) => {
    const statuses = plan.layout.areas.map((a): AreaStatus => {
      const base = { ...single({}, {}), area: a.id };
      if (a.id !== plan.layout.signalAreas[berth] || at === undefined) return base;
      const routes = [{ route: w.routes.at(-1)?.id ?? '', setting: 1 }];
      return {
        ...base,
        trains: { [w.train]: { ...trainAt(''), routes, end: { joint: w.end } } },
        reports:
          offset === null ? {} : { [w.train]: { head: { ...at, offset }, speed: 0, seq: 9 } },
      };
    });
    return decide(plan, state, viewOf(plan, statuses), 3_600_000, new Set()).changeEnds;
  };

  it('is turned round only once the whole of it is in', () => {
    expect(length).toBeGreaterThan(0);
    expect(turned(length)).toEqual([{ train: w.train, berth }]);
    expect(turned(length - 1)).toEqual([]);
    // Nor while no area says where it is.
    expect(turned(null)).toEqual([]);
  });
});

describe('a train given authority ahead that the area behind let lapse (T8)', () => {
  // T8's hunt: the junction let u1's authority lapse under a radio cut as it stood at J_S2, and
  // cancelled J_S2-L_S7. u1 registered again at J_S2, while the single line kept the authority it
  // had given u1 beyond L_S7, to L_S3. Going by the furthest end, the dispatcher never asked for
  // J_S2-L_S7 again, and u1 stood for good.
  const w = plan.workings.get('1T01');
  const k = w?.routes.findIndex((r) => r.id === 'J_S2-L_S7') ?? -1;
  const ahead = [
    { route: 'L_S7-L_S1', setting: 1 },
    { route: 'L_S1-L_S3', setting: 1 },
  ];
  const statuses = (speed: number): AreaStatus[] =>
    plan.layout.areas.map((a) => {
      const base = { ...single({}, {}), area: a.id };
      if (a.id === 'junction') {
        return {
          ...base,
          routes: { 'J_S2-L_S7': { phase: 'unset' as const, setting: 1 } },
          trains: { u1: trainAt('J_S2') },
          reports: {
            u1: { head: { section: 'J_T4', offset: 390, direction: 'up' }, speed, seq: 9 },
          },
        };
      }
      if (a.id === 'single') {
        return {
          ...single(
            { 'L_S7-L_S1': 'releasing', 'L_S1-L_S3': 'releasing' },
            {},
            { u1: { routes: ahead, end: { signal: 'L_S3' } } },
          ),
        };
      }
      return base;
    });
  const started = onDispatcherEvent(INITIAL_DISPATCHER_STATE, {
    type: 'workingStarted',
    working: '1T01',
  });
  const asked = (speed: number) =>
    decide(plan, started, viewOf(plan, statuses(speed)), 600_000, new Set()).asks.filter(
      (a) => a.working === '1T01',
    );

  it('asks again for the route from the signal it stands at', () => {
    expect(k).toBeGreaterThan(0);
    expect(plan.layout.signalAreas[w?.signals[k] as string]).toBe('junction');
    expect(asked(0)).toEqual([{ working: '1T01', route: 'J_S2-L_S7', area: 'junction' }]);
    // Not for a train still running up to the signal: it goes by the furthest end.
    expect(asked(5).some((a) => a.route === 'J_S2-L_S7')).toBe(false);
  });
});
