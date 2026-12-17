// A small layout that passes every check, for tests to break one rule at a time. Each call returns
// a fresh copy to mutate.
//
//   J1 ──L1──S1▸ J2 ──L2──S2▸ J3 ──L4──S3▸ J5 ──L5── J6
//                 ╲ P1
//                  L3── J4
//
// P1's toe is L1. Crossing X1 pairs L3 with L4; the checks don't look at where it's drawn. Every
// section is in area a, and area b is there for tests to move a section into. Route S1-S2 is
// listed by hand. Its other routes are derived: S1-J4 over P1 reverse, S2-S3, and S3-J6.
import { loadLayout, LayoutError, type LayoutProblem } from '../../src/layout/index.js';

/** A layout as plain JSON, mutable for tests. */
export type LayoutJson = Record<string, unknown> & {
  areas: { id: string; name: string }[];
  joints: { id: string; at: number[]; buffers?: true }[];
  sections: {
    id?: string;
    area: string;
    ends: string[];
    length: number;
    path: number[][];
    axleCounter?: true;
  }[];
  points: {
    id: string;
    joint: string;
    section: string;
    toe: string;
    normal: string;
    reverse: string;
  }[];
  crossings: { id: string; sections: string[]; at: number[] }[];
  signals: { id: string; section: string; end: string; label: string }[];
  routes: {
    entrance: string;
    exit: string;
    sections: string[];
    points: Record<string, string>;
    overlap?: { sections: string[]; points?: Record<string, string> };
    approach?: { sections: string[] };
  }[];
  singleLines?: { id: string; sections: string[] }[];
};

const at: Record<string, number[]> = {
  J1: [0, 0],
  J2: [1, 0],
  J3: [2, 0],
  J4: [2, 1],
  J5: [3, 0],
  J6: [4, 0],
};

const section = (id: string, from: string, to: string, area = 'a') => ({
  id,
  area,
  ends: [from, to],
  length: 100,
  path: [at[from] ?? [], at[to] ?? []],
});

export function baseLayout(): LayoutJson {
  return {
    $schema: './layout.schema.json',
    id: 'base',
    name: 'Base',
    description: 'A small layout that passes every check.',
    lineSpeed: 20,
    areas: [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ],
    joints: Object.entries(at).map(([id, xy]) => ({ id, at: xy })),
    sections: [
      section('L1', 'J1', 'J2'),
      section('L2', 'J2', 'J3'),
      section('L3', 'J2', 'J4'),
      section('L4', 'J3', 'J5'),
      section('L5', 'J5', 'J6'),
    ],
    points: [{ id: 'P1', joint: 'J2', section: 'L1', toe: 'L1', normal: 'L2', reverse: 'L3' }],
    crossings: [{ id: 'X1', sections: ['L3', 'L4'], at: [2.5, 0.5] }],
    signals: [
      { id: 'S1', section: 'L1', end: 'J2', label: '1' },
      { id: 'S2', section: 'L2', end: 'J3', label: '2' },
      { id: 'S3', section: 'L4', end: 'J5', label: '3' },
    ],
    routes: [
      {
        entrance: 'S1',
        exit: 'S2',
        sections: ['L2'],
        points: { P1: 'normal' },
        overlap: { sections: ['L4'] },
        approach: { sections: ['L1'] },
      },
    ],
    overlap: 100,
    approach: 200,
  };
}

/** The problems loading a layout reports, or none if it loads. */
export function problemsOf(json: unknown): readonly LayoutProblem[] {
  try {
    loadLayout(json);
    return [];
  } catch (error) {
    if (error instanceof LayoutError) return error.problems;
    throw error;
  }
}

/** An item of a list, which the test knows is there. */
export function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`No item ${String(index)}`);
  return item;
}
