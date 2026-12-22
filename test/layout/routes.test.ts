// Routes, overlaps, approaches and conflicts, derived from each layout's track and checked against
// lists written by hand from the drawings, in test/fixtures/.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  loadLayout,
  routesConflict,
  type Layout,
  type Route,
  type Step,
} from '../../src/layout/index.js';
import { baseLayout, nth, problemsOf, type LayoutJson } from './base.js';

const LAYOUTS = ['double-junction', 'passing-loop', 'terminus', 'network', 'little-railway'];

/** The routes each layout lists by hand. */
const LISTED: Readonly<Record<string, readonly string[]>> = {
  network: ['L_S7-L_S1', 'L_S8-L_S2'],
};

function twoAreas(): Layout {
  return loadLayout(readJson('../fixtures/layouts/two-areas.json'));
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
}

function builtIn(name: string): Layout {
  return loadLayout(readJson(`../../layouts/${name}.json`));
}

function route(layout: Layout, id: string): Route {
  const found = layout.routeTable.find((r) => r.id === id);
  if (found === undefined) throw new Error(`No route ${id} in ${layout.id}`);
  return found;
}

/** A route as the fixtures write it, with each step as `<section> <direction>`. */
function written(r: Route) {
  const steps = (list: readonly Step[]) => list.map((s) => `${s.section} ${s.direction}`);
  return {
    id: r.id,
    exit: r.exit,
    end: r.end,
    sections: steps(r.steps),
    points: r.points,
    overlap: r.overlap && { sections: steps(r.overlap.steps), points: r.overlap.points },
    approach: r.approach,
  };
}

/** Each conflicting pair once, as `a | b` with the ids in order. */
function pairsOf(conflicts: Readonly<Record<string, readonly string[]>>): string[] {
  const pairs = new Set<string>();
  for (const [a, others] of Object.entries(conflicts)) {
    for (const b of others) pairs.add([a, b].sort().join(' | '));
  }
  return [...pairs].sort();
}

describe('derived routes', () => {
  it.each(LAYOUTS)("%s's routes are exactly the hand-written list", (name) => {
    const layout = builtIn(name);
    expect(layout.routeTable.map(written)).toEqual(readJson(`../fixtures/routes/${name}.json`));
    for (const r of layout.routeTable) {
      expect(r.entrance).toBe(r.id.split('-')[0]);
      expect(r.listed).toBe((LISTED[name] ?? []).includes(r.id));
    }
  });

  it('give a route per leg of facing points', () => {
    const dj = builtIn('double-junction');
    expect(route(dj, 'S1-S2').points).toEqual({ P3: 'normal', P1: 'normal' });
    expect(route(dj, 'S1-S4').points).toEqual({ P3: 'normal', P1: 'reverse' });
    const base = loadLayout(baseLayout());
    expect(base.routeTable.map((r) => r.id)).toEqual(['S1-J4', 'S1-S2', 'S2-S3', 'S3-J6']);
    expect(route(base, 'S1-J4').points).toEqual({ P1: 'reverse' });
  });

  it('set trailing points to the leg the route comes from', () => {
    const dj = builtIn('double-junction');
    expect(route(dj, 'S3-S6').points).toEqual({ P2: 'reverse' });
    expect(route(dj, 'S5-S6').points).toEqual({ P2: 'normal' });
    expect(route(dj, 'S7-S8').points).toEqual({ P4: 'normal' });
  });

  it('add the facing points to the ids of routes between the same signals', () => {
    const terminus = builtIn('terminus');
    const ids = terminus.routeTable.map((r) => r.id).filter((id) => id.startsWith('S5-S6'));
    expect(ids).toEqual(['S5-S6/P5N', 'S5-S6/P5R/P1R']);
  });

  it('run to the end of the track with no overlap, named after the joint they end at', () => {
    const end = route(builtIn('double-junction'), 'S2-J6');
    expect([end.exit, end.end, end.overlap]).toEqual([null, 'J6', null]);
  });

  it('reach back along every branch behind the entrance for their approach', () => {
    // Behind S8 the down main and the crossover both lead in, and the crossover from the up main.
    expect(route(builtIn('double-junction'), 'S8-J7').approach).toEqual([
      'T15',
      'T13',
      'T14',
      'T2',
      'T3',
    ]);
  });
});

/** The base layout with a section L0 behind L1, and S0 facing east at its end. */
function withS0(): LayoutJson {
  const layout = baseLayout();
  layout.joints.push({ id: 'J0', at: [-1, 0] });
  layout.sections.unshift({
    id: 'L0',
    area: 'a',
    ends: ['J0', 'J1'],
    length: 100,
    path: [
      [-1, 0],
      [0, 0],
    ],
  });
  layout.signals.push({ id: 'S0', section: 'L0', end: 'J1', label: '0' });
  return layout;
}

describe('overlaps', () => {
  it('through facing points stop derivation with an error naming the route', () => {
    // S0-S1's overlap runs on past S1 into P1, which it meets facing.
    expect(problemsOf(withS0())).toEqual([
      {
        object: 'route S0-S1',
        message: 'has an overlap through facing points P1, so it must be listed by hand',
      },
    ]);
  });

  it('through facing points can be listed by hand', () => {
    const layout = withS0();
    layout.routes.push({
      entrance: 'S0',
      exit: 'S1',
      sections: ['L1'],
      points: {},
      overlap: { sections: ['L2'], points: { P1: 'normal' } },
    });
    const s0 = route(loadLayout(layout), 'S0-S1');
    expect(s0.listed).toBe(true);
    expect(s0.overlap).toEqual({
      steps: [{ section: 'L2', direction: 'up' }],
      points: { P1: 'normal' },
    });
    // With no approach listed, it's derived.
    expect(s0.approach).toEqual(['L0']);
  });

  it('set trailing points', () => {
    expect(route(builtIn('double-junction'), 'S6-S7').overlap?.points).toEqual({ P4: 'normal' });
  });
});

describe('routes listed by hand', () => {
  it('replace the derived route with the same id', () => {
    const s1 = route(loadLayout(baseLayout()), 'S1-S2');
    expect(s1.listed).toBe(true);
    expect(s1.overlap?.steps).toEqual([{ section: 'L4', direction: 'up' }]);
    expect(s1.approach).toEqual(['L1']);
  });

  type Case = [what: string, change: (l: LayoutJson) => void, object: string, message: string];
  const cases: Case[] = [
    [
      "doesn't start at its entrance",
      (l) => {
        nth(l.routes, 0).sections = ['L4'];
      },
      'route S1-S2',
      "runs over section L4, which doesn't follow on from the J2 end of section L1",
    ],
    [
      'has a gap in it',
      (l) => {
        nth(l.routes, 0).exit = 'S3';
        nth(l.routes, 0).sections = ['L2', 'L5'];
      },
      'route S1-S3',
      "runs over section L5, which doesn't follow on from section L2",
    ],
    [
      'lists points in the wrong position',
      (l) => {
        nth(l.routes, 0).points = { P1: 'reverse' };
      },
      'route S1-S2',
      'needs points P1 normal, but lists them reverse',
    ],
    [
      "doesn't list points it passes",
      (l) => {
        nth(l.routes, 0).points = {};
      },
      'route S1-S2',
      "needs points P1 normal, but doesn't list them",
    ],
    [
      "lists points it doesn't pass",
      (l) => {
        l.routes.push({ entrance: 'S2', exit: 'S3', sections: ['L4'], points: { P1: 'normal' } });
      },
      'route S2-S3',
      "lists points P1, which it doesn't pass",
    ],
    [
      "doesn't end at its exit",
      (l) => {
        nth(l.routes, 0).exit = 'S3';
      },
      'route S1-S3',
      'ends at the J3 end of section L2, not at signal S3',
    ],
    [
      'runs past a signal before its exit',
      (l) => {
        nth(l.routes, 0).exit = 'S3';
        nth(l.routes, 0).sections = ['L2', 'L4'];
      },
      'route S1-S3',
      'passes signal S2 before its exit',
    ],
    [
      "has an overlap that doesn't follow on from its exit",
      (l) => {
        nth(l.routes, 0).overlap = { sections: ['L5'] };
      },
      'route S1-S2',
      "has in its overlap section L5, which doesn't follow on from the J3 end of section L2",
    ],
    [
      'has an overlap with points in the wrong position',
      (l) => {
        const layout = withS0();
        layout.routes.push({
          entrance: 'S0',
          exit: 'S1',
          sections: ['L1'],
          points: {},
          overlap: { sections: ['L2'], points: { P1: 'reverse' } },
        });
        Object.assign(l, layout);
      },
      'route S0-S1',
      'needs points P1 normal for its overlap, but lists them reverse',
    ],
  ];

  it.each(cases)('are rejected if one %s', (_what, change, object, message) => {
    const layout = baseLayout();
    change(layout);
    expect(problemsOf(layout)).toContainEqual({ object, message });
  });
});

describe('areas', () => {
  it('put each signal in the area it faces into', () => {
    const net = builtIn('network');
    // Boundary signals stand in one area's section and face into the next.
    expect(net.signalAreas).toMatchObject({
      L_S7: 'single',
      J_S9: 'junction',
      J_S10: 'junction',
      T_S7: 'terminus',
      L_S8: 'single',
      J_S2: 'junction',
    });
    expect(net.signals.find((s) => s.id === 'L_S7')?.section).toBe('J_T5');
    // At the end of the track, a signal is in its own section's area.
    expect(builtIn('double-junction').signalAreas.S8).toBe('dj');
  });

  it("keep a route in its entrance signal's area, ending it at a boundary signal", () => {
    const net = builtIn('network');
    const sectionArea = new Map(net.sections.map((s) => [s.id, s.area]));
    for (const r of net.routeTable) {
      const area = net.signalAreas[r.entrance];
      for (const step of r.steps) expect(sectionArea.get(step.section)).toBe(area);
    }
    expect(route(net, 'J_S2-L_S7')).toMatchObject({ steps: [{ section: 'J_T5' }] });
  });

  it('stop a route that leaves its area without reaching a signal, naming it', () => {
    const layout = baseLayout();
    nth(layout.sections, 4).area = 'b';
    layout.signals.pop();
    expect(problemsOf(layout)).toEqual([
      {
        object: 'signal S2',
        message:
          'has a route that leaves its area a for area b, over section L5, without reaching a signal',
      },
    ]);
  });

  it('let an overlap run on into a neighbour, and an approach back into one', () => {
    const layout = baseLayout();
    nth(layout.sections, 4).area = 'b';
    // S3 faces into L5, so it's area b's, and so is S3-J6. S2-S3 stays area a's.
    const split = loadLayout(layout);
    expect(split.signalAreas).toEqual({ S1: 'a', S2: 'a', S3: 'b' });
    expect(route(split, 'S2-S3').overlap?.steps).toEqual([{ section: 'L5', direction: 'up' }]);
    expect(route(split, 'S3-J6').approach).toEqual(['L4', 'L2']);
    expect(split.fringes).toEqual({ a: ['L5'], b: ['L2', 'L4'] });
  });

  it('stop a derived overlap with points that crosses a boundary', () => {
    // Shortened, L_T13 no longer holds J_S2-L_S7's overlap, which runs on through L_P3.
    const json = readJson('../../layouts/network.json') as LayoutJson;
    const t13 = json.sections.find((s) => s.id === 'L_T13');
    if (t13 === undefined) throw new Error('No L_T13');
    t13.length = 100;
    // Its board was laid for its old length, which the scene's checks would refuse first.
    delete json.scene;
    expect(problemsOf(json)).toContainEqual({
      object: 'route J_S2-L_S7',
      message:
        'has an overlap into area single that holds points L_P3, but an overlap across a boundary must be on plain line',
    });
  });

  it('stop a listed overlap with points that crosses a boundary', () => {
    const json = readJson('../../layouts/network.json') as LayoutJson;
    json.routes.push({
      entrance: 'J_S2',
      exit: 'L_S7',
      sections: ['J_T5'],
      points: {},
      overlap: { sections: ['L_T13', 'L_T15'], points: { L_P3: 'reverse' } },
    });
    expect(problemsOf(json)).toEqual([
      {
        object: 'route J_S2-L_S7',
        message:
          'has an overlap into area single that holds points L_P3, but an overlap across a boundary must be on plain line',
      },
    ]);
  });
});

describe('fringes', () => {
  it("match the network's hand-written list", () => {
    expect(builtIn('network').fringes).toEqual(readJson('../fixtures/fringes/network.json'));
  });

  it('are empty where an area meets no other', () => {
    expect(builtIn('terminus').fringes).toEqual({ tm: [] });
  });

  it("are the neighbour's sections each area's approaches and overlaps run over", () => {
    expect(twoAreas().fringes).toEqual({ west: ['E1', 'E2'], east: ['W2', 'W3'] });
  });
});

/**
 * A balloon loop: A, then B to points P at J2, whose legs C and D meet again at J3. A train
 * from S1 runs round the loop and back onto B without reaching a signal.
 */
function balloon(): unknown {
  const at: Record<string, [number, number]> = {
    J0: [0, 0],
    J1: [1, 0],
    J2: [2, 0],
    J3: [3, 0],
  };
  const section = (id: string, from: string, to: string, bend: [number, number][] = []) => ({
    id,
    area: 'a',
    ends: [from, to],
    length: 100,
    path: [at[from], ...bend, at[to]],
  });
  return {
    id: 'balloon',
    name: 'Balloon',
    description: 'A loop that turns trains round.',
    lineSpeed: 20,
    areas: [{ id: 'a', name: 'A' }],
    joints: Object.entries(at).map(([id, xy]) => ({ id, at: xy })),
    sections: [
      section('A', 'J0', 'J1'),
      section('B', 'J1', 'J2'),
      section('C', 'J2', 'J3', [[2.5, 1]]),
      section('D', 'J2', 'J3', [[2.5, -1]]),
    ],
    points: [{ id: 'P', joint: 'J2', section: 'B', toe: 'B', normal: 'C', reverse: 'D' }],
    crossings: [],
    signals: [
      { id: 'S1', section: 'A', end: 'J1', label: '1' },
      { id: 'S2', section: 'B', end: 'J1', label: '2' },
    ],
    routes: [],
    overlap: 100,
    approach: 1000,
  };
}

describe('loops', () => {
  it('stop a route that comes back on itself without reaching a signal', () => {
    expect(problemsOf(balloon())).toEqual([
      {
        object: 'signal S1',
        message: 'has a route that comes back to section B without reaching a signal',
      },
    ]);
  });

  it("don't send an approach round for ever", () => {
    const layout = balloon() as { signals: unknown[] };
    layout.signals.shift();
    expect(route(loadLayout(layout), 'S2-J0').approach).toEqual(['B', 'C', 'D']);
  });
});

describe('the conflict table', () => {
  it.each(LAYOUTS)("matches %s's hand-checked list, both ways", (name) => {
    const layout = builtIn(name);
    const expected = (readJson(`../fixtures/conflicts/${name}.json`) as [string, string][]).map(
      (pair) => [...pair].sort().join(' | '),
    );
    const derived = pairsOf(layout.conflicts);
    expect({
      missing: expected.filter((p) => !derived.includes(p)),
      extra: derived.filter((p) => !expected.includes(p)),
    }).toEqual({ missing: [], extra: [] });
    const ids = new Set(layout.routeTable.map((r) => r.id));
    for (const id of expected.flatMap((p) => p.split(' | '))) expect(ids).toContain(id);
  });

  it.each(LAYOUTS)('is symmetric in %s, and no route conflicts with itself', (name) => {
    const { conflicts } = builtIn(name);
    for (const [a, others] of Object.entries(conflicts)) {
      expect(others).not.toContain(a);
      for (const b of others) expect(conflicts[b]).toContain(a);
    }
  });

  describe('across a boundary', () => {
    it("counts a boundary route and a neighbour's route that meets its overlap head-on", () => {
      const net = builtIn('network');
      // J_S2-L_S7's overlap runs up L_T13, which L_S4-J_S10 runs down, wrong road.
      expect(route(net, 'J_S2-L_S7').overlap?.steps).toEqual([
        { section: 'L_T13', direction: 'up' },
      ]);
      expect(net.conflicts['J_S2-L_S7']).toContain('L_S4-J_S10');
      const two = twoAreas();
      expect(routesConflict([], route(two, 'W_S3-E_S1'), route(two, 'E_S4-W_S2'))).toBe(true);
    });

    it('counts two overlaps that meet head-on', () => {
      const two = twoAreas();
      // W_S3-E_S1's overlap runs up E1, and E_S2-E_S4's down it.
      expect(routesConflict([], route(two, 'W_S3-E_S1'), route(two, 'E_S2-E_S4'))).toBe(true);
    });

    it("doesn't count a boundary route's overlap and the neighbour's route on from its exit", () => {
      const two = twoAreas();
      expect(routesConflict([], route(two, 'W_S3-E_S1'), route(two, 'E_S1-E_S3'))).toBe(false);
      const net = builtIn('network');
      expect(net.conflicts['J_S2-L_S7']).not.toContain('L_S7-L_S1');
    });
  });

  it("doesn't count a route and an overlap the same way as a conflict", () => {
    const dj = builtIn('double-junction');
    // S1-S2's overlap is T5, the whole of S2-J6, both up.
    expect(routesConflict(dj.crossings, route(dj, 'S1-S2'), route(dj, 'S2-J6'))).toBe(false);
    // S6-S7's overlap runs over all of S7-S8 and S8-J7, all down.
    expect(routesConflict(dj.crossings, route(dj, 'S6-S7'), route(dj, 'S7-S8'))).toBe(false);
    expect(routesConflict(dj.crossings, route(dj, 'S6-S7'), route(dj, 'S8-J7'))).toBe(false);
  });

  it('counts the same section the other way as a conflict', () => {
    const loop = builtIn('passing-loop');
    // S1-S3 runs up over T5, and S2-S4 down over it.
    expect(routesConflict(loop.crossings, route(loop, 'S1-S3'), route(loop, 'S2-S4'))).toBe(true);
  });

  describe('between two routes over one section', () => {
    const lock = (direction: 'up' | 'down', overlap: boolean): Route => ({
      id: `${direction}-${String(overlap)}`,
      entrance: 'E',
      exit: 'X',
      end: 'J',
      steps: overlap ? [] : [{ section: 'T', direction }],
      points: {},
      overlap: overlap ? { steps: [{ section: 'T', direction }], points: {} } : null,
      approach: [],
      listed: false,
    });
    it.each([
      ['route', 'route', 'up', true],
      ['route', 'overlap', 'up', false],
      ['overlap', 'overlap', 'up', false],
      ['route', 'route', 'down', true],
      ['route', 'overlap', 'down', true],
      ['overlap', 'overlap', 'down', true],
    ] as const)('a %s up and a %s %s conflict: %s', (a, b, direction, conflict) => {
      const first = lock('up', a === 'overlap');
      const second = lock(direction, b === 'overlap');
      expect(routesConflict([], first, second)).toBe(conflict);
      expect(routesConflict([], second, first)).toBe(conflict);
    });
  });

  it('counts the two sides of a crossing as a conflict', () => {
    const dj = builtIn('double-junction');
    const branch = route(dj, 'S1-S4');
    const main = route(dj, 'S5-S6');
    // They share no section: T9 crosses T8 at X1.
    const sections = (r: Route) => r.steps.map((s) => s.section);
    expect(sections(branch).filter((s) => sections(main).includes(s))).toEqual([]);
    expect(routesConflict(dj.crossings, branch, main)).toBe(true);
    expect(routesConflict(dj.crossings, main, branch)).toBe(true);
    expect(routesConflict([], branch, main)).toBe(false);
  });

  it('counts points needed in different positions as a conflict', () => {
    const base = loadLayout(baseLayout());
    // S1-S2 and S1-J4 share no section, since P1 is in L1, behind S1.
    const [normal, reverse] = [route(base, 'S1-S2'), route(base, 'S1-J4')];
    expect(routesConflict([], normal, reverse)).toBe(true);
  });
});
