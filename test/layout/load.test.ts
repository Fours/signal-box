// Loading reports every problem at once, and names the object each is about.
import { describe, expect, it } from 'vitest';
import { loadLayout, LayoutError } from '../../src/layout/index.js';
import { baseLayout, nth, problemsOf } from './base.js';

describe('loadLayout', () => {
  it('returns a layout that passes', () => {
    const layout = loadLayout(baseLayout());
    expect(layout.id).toBe('base');
    expect(layout.sections.map((s) => s.id)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5']);
  });

  it('reports every problem in the checks, not just the first', () => {
    const layout = baseLayout();
    nth(layout.sections, 4).area = 'c';
    nth(layout.signals, 0).end = 'J3';
    nth(layout.crossings, 0).sections = ['L3', 'L3'];
    expect(() => loadLayout(layout)).toThrow(LayoutError);
    expect(problemsOf(layout)).toEqual([
      { object: 'section L5', message: "is in area c, which isn't there" },
      { object: 'crossing X1', message: 'crosses section L3 with itself' },
      { object: 'signal S1', message: "stands at joint J3, which isn't an end of section L1" },
    ]);
  });

  it('reports every problem in the shape, not just the first', () => {
    const layout = baseLayout();
    nth(layout.sections, 1).length = 10;
    nth(layout.signals, 2).id = 'S-3';
    expect(problemsOf(layout)).toEqual([
      { object: 'section L2', message: 'length: must be at least 50 m' },
      { object: 'signal S-3', message: 'id: must be letters, digits and underscores only' },
    ]);
  });

  it('lists every problem in its message', () => {
    const layout = baseLayout();
    nth(layout.sections, 4).area = 'c';
    nth(layout.signals, 0).end = 'J3';
    expect(() => loadLayout(layout)).toThrow(
      "Layout base has 2 problems:\n  - section L5: is in area c, which isn't there\n" +
        "  - signal S1: stands at joint J3, which isn't an end of section L1",
    );
    nth(layout.signals, 0).end = 'J2';
    expect(() => loadLayout(layout)).toThrow('Layout base has 1 problem:');
  });

  it.each([
    [
      'a field the format lacks',
      (l: Record<string, unknown>) => (l.gauge = 1435),
      'layout',
      'Unrecognized key',
    ],
    ['a missing field', (l: Record<string, unknown>) => delete l.overlap, 'layout', 'overlap:'],
    [
      'an unknown field on a section',
      (l: ReturnType<typeof baseLayout>) => Object.assign(nth(l.sections, 0), { colour: 'red' }),
      'section L1',
      'Unrecognized key',
    ],
    [
      'a bad coordinate in a path',
      (l: ReturnType<typeof baseLayout>) => (nth(l.sections, 0).path = [[0, 0], [1]]),
      'section L1',
      'path[1]:',
    ],
    [
      'a section with no id',
      (l: ReturnType<typeof baseLayout>) => delete nth(l.sections, 0).id,
      'sections[0]',
      'id:',
    ],
    [
      'a listed route with no sections',
      (l: ReturnType<typeof baseLayout>) => (nth(l.routes, 0).sections = []),
      'route S1-S2',
      'sections: must have at least one section',
    ],
    [
      'a listed route with no exit',
      (l: ReturnType<typeof baseLayout>) => Object.assign(nth(l.routes, 0), { exit: 1 }),
      'routes[0]',
      'exit:',
    ],
    [
      'a single-line stretch with no sections',
      (l: ReturnType<typeof baseLayout>) => (l.singleLines = [{ id: 'SL1', sections: [] }]),
      'single line SL1',
      'sections: must have at least one section',
    ],
  ] as const)('names the object for %s', (_what, breakIt, object, message) => {
    const layout = baseLayout();
    (breakIt as (l: ReturnType<typeof baseLayout>) => unknown)(layout);
    expect(problemsOf(layout)).toContainEqual({
      object,
      message: expect.stringContaining(message) as unknown,
    });
  });

  it('reports a file that is not a layout at all', () => {
    expect(() => loadLayout('double-junction')).toThrow('Layout (no id) has 1 problem');
    expect(problemsOf(null)).toEqual([
      { object: 'layout', message: expect.any(String) as unknown },
    ]);
  });
});
