// The scene block's checks (milestone 6, "The 3D track as data"): each refuses a board that breaks
// it, naming the section or joint, and a board that passes is sampled for the page.
//
// The base layout's board, at 5 m a unit, so each of its 100 m sections is 20 units:
//
//   J1 ──L1── J2 ──L2── J3 ──L4── J5 ──L5── J6      west and east edges
//              ╲
//               L3, curving south to J4 on the south edge
//
// Its crossing X1 is taken out, since L3 and L4 don't cross on this board; a case puts it back.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_CLEARANCE,
  checkScene,
  loadLayout,
  MAX_GRADIENT,
  SAMPLE_STEP,
  sceneTrack,
  type BoardTrack,
  type Layout,
} from '../../src/layout/index.js';
import { baseLayout, problemsOf, type LayoutJson } from './base.js';

type Corner = [number, number, number] | [number, number, number, number];
interface SceneJson {
  metresPerUnit: number;
  areas: Record<
    string,
    {
      board: number[];
      seed: number;
      joints: Record<string, { at: number[]; heading: number }>;
      sections?: Record<string, { via: Corner[] }>;
    }
  >;
}
type WithScene = LayoutJson & { scene: SceneJson };

/** The base layout with a board for each of its areas, which passes every check. */
function withScene(): WithScene {
  const layout = baseLayout() as WithScene;
  layout.crossings = [];
  const r = 40 / Math.PI;
  layout.scene = {
    metresPerUnit: 5,
    areas: {
      a: {
        board: [80, 2 * r],
        seed: 3,
        joints: {
          J1: { at: [-40, 0], heading: 90 },
          J2: { at: [-20, 0], heading: 90 },
          J3: { at: [0, 0], heading: 90 },
          J4: { at: [-20 + r, r], heading: 0 },
          J5: { at: [20, 0], heading: 90 },
          J6: { at: [40, 0], heading: 90 },
        },
        sections: { L3: { via: [[-20 + r, 0, r]] } },
      },
      b: { board: [10, 10], seed: 4, joints: {} },
    },
  };
  return layout;
}

const boardA = (l: WithScene) => {
  const a = l.scene.areas.a;
  if (a === undefined) throw new Error('No board a');
  return a;
};

type Case = [rule: string, breakIt: (layout: WithScene) => void, object: string, message: string];

const cases: Case[] = [
  [
    'an area has no board',
    (l) => {
      delete l.scene.areas.b;
    },
    'area b',
    'has no board in the scene, but every area needs one',
  ],
  [
    "a board is for an area that isn't there",
    (l) => {
      l.scene.areas.c = { board: [10, 10], seed: 1, joints: {} };
    },
    'area c',
    "has a board in the scene, but isn't an area",
  ],
  [
    "one of an area's joints isn't placed",
    (l) => {
      delete boardA(l).joints.J6;
    },
    'joint J6',
    "isn't placed on a's board, but area a's sections meet it",
  ],
  [
    "a joint is placed that none of the area's sections meet",
    (l) => {
      boardA(l).joints.J9 = { at: [0, 5], heading: 0 };
    },
    'joint J9',
    "is placed on a's board, but none of area a's sections meet it",
  ],
  [
    "a section has corners on a board that isn't its area's",
    (l) => {
      const b = l.scene.areas.b;
      if (b !== undefined) b.sections = { L2: { via: [[0, 1, 1]] } };
    },
    'section L2',
    "has corners on b's board, but isn't in area b",
  ],
  [
    "a corner's arc doesn't fit",
    (l) => {
      boardA(l).sections = { L3: { via: [[-20 + 40 / Math.PI, 0, 100]] } };
    },
    'section L3',
    "has a corner at [-7.3, 0.0] on a's board whose arc doesn't fit between its neighbours: 87.3 units short",
  ],
  [
    'a corner is where its joint is',
    (l) => {
      boardA(l).sections = { L3: { via: [[-20, 0, 4]] } };
    },
    'section L3',
    "has two points in the same place on a's board, at [-20.0, 0.0]",
  ],
  [
    "a section is much longer than its metres at the board's scale",
    (l) => {
      boardA(l).sections = { L3: { via: [[-20 + 40 / Math.PI, 0, 2]] } };
    },
    'section L3',
    "is 24.6 units long on a's board, 23% longer than its 100 m at 5 m a unit, more than 15%",
  ],
  [
    'a section kinks at a plain joint',
    (l) => {
      boardA(l).sections = { ...boardA(l).sections, L4: { via: [[5, 0.5, 1]] } };
    },
    'joint J3',
    "Section L4 leaves it at 95.7° on a's board, more than 1° off its heading of 90°",
  ],
  [
    "points' toe kinks at their joint",
    (l) => {
      boardA(l).sections = { ...boardA(l).sections, L1: { via: [[-25, 0.5, 1]] } };
    },
    'joint J2',
    "Toe L1 leaves it at 264.3° on a's board, more than 1° off its heading of 90°",
  ],
  [
    "points' reverse leg leaves wider than a turnout's angle",
    (l) => {
      boardA(l).sections = { L3: { via: [[-13.16, 2.5, 3]] } };
    },
    'joint J2',
    "Reverse leg L3 leaves it at 110.1° on a's board, more than 12° off its heading of 90°",
  ],
  [
    "points' toe leaves the same way as a leg",
    (l) => {
      boardA(l).sections = {
        L3: {
          via: [
            [-34, 2, 2],
            [-34, 8, 2],
            [-7.27, 8, 2],
          ],
        },
      };
    },
    'points P1',
    "must have their toe L1 leave joint J2 the opposite way to both legs on a's board",
  ],
  [
    "points' normal leg curves inside the turnout",
    (l) => {
      const j3 = boardA(l).joints.J3;
      if (j3 !== undefined) j3.heading = 100;
    },
    'points P1',
    "have their normal leg L2 curve within 5 units of joint J2 on a's board, where the turnout runs straight",
  ],
  [
    'two sections leave a plain joint the same way',
    (l) => {
      boardA(l).sections = {
        L3: { via: [[-20 + 40 / Math.PI, 0, 40 / Math.PI]] },
        L4: {
          via: [
            [-4, -1, 1],
            [-4, -6, 1],
            [20, -6, 1],
          ],
        },
      };
    },
    'joint J3',
    "has sections L2 and L4 both leave it the same way on a's board",
  ],
  [
    'a section runs off the board',
    (l) => {
      boardA(l).board = [80, 20];
    },
    'section L3',
    "runs off a's board at [-7.5, 10.2]",
  ],
  [
    "the end of the track isn't on the board's edge",
    (l) => {
      const j6 = boardA(l).joints.J6;
      if (j6 !== undefined) j6.at = [38, 0];
    },
    'joint J6',
    "is where the track leaves area a, so it must sit on the edge of its board, but it's at [38.0, 0.0]",
  ],
  [
    "a portal's track isn't square to the board's edge",
    (l) => {
      const j1 = boardA(l).joints.J1;
      if (j1 !== undefined) {
        j1.at = [-40, 3];
        j1.heading = 81.47;
      }
    },
    'joint J1',
    "is a portal on a's board, so its track must run onto the board square to the edge, at 90°, not 77.2°",
  ],
  [
    'two sections come closer than a track allows',
    (l) => {
      boardA(l).joints.J4 = { at: [13, 40 / Math.PI], heading: 0 };
      boardA(l).sections = {
        L3: {
          via: [
            [-15, 1.5, 3],
            [13, 1.5, 3],
          ],
        },
      };
    },
    'section L3',
    "comes within 1.7 units of section L4 at [-0.9, 1.5] on a's board, closer than a track's width of 2",
  ],
  [
    "a crossing's sections don't cross on the board",
    (l) => {
      l.crossings = [{ id: 'X1', sections: ['L3', 'L4'], at: [2.5, 0.5] }];
    },
    'crossing X1',
    "has sections L3 and L4 that don't cross on a's board",
  ],
];

describe("the scene block's checks", () => {
  it('pass the base layout with its board', () => {
    expect(problemsOf(withScene())).toEqual([]);
  });

  it.each(cases)('refuse a board where %s', (_rule, breakIt, object, message) => {
    const layout = withScene();
    breakIt(layout);
    expect(problemsOf(layout)).toContainEqual({ object, message });
  });

  it('run only once the layout passes its own checks', () => {
    const layout = withScene();
    layout.sections.push({ id: 'L1', area: 'a', ends: ['J1', 'J2'], length: 100, path: [] });
    expect(problemsOf(layout).every((p) => !p.message.includes('board'))).toBe(true);
  });

  it('find nothing in a layout with no scene block', () => {
    expect(checkScene(loadLayout(baseLayout()))).toEqual([]);
  });
});

describe("the scene's track", () => {
  const layout: Layout = loadLayout(withScene());
  const track = sceneTrack(layout);
  const board = (area: string): BoardTrack => {
    const found = track?.boards.find((b) => b.area === area);
    if (found === undefined) throw new Error(`No board ${area}`);
    return found;
  };

  it('is null for a layout with no scene block, which loads as before', () => {
    const plain = loadLayout(baseLayout());
    expect(plain.scene).toBeUndefined();
    expect(sceneTrack(plain)).toBeNull();
  });

  it('has a board for every area, in layout order, with its size and seed', () => {
    expect(track?.metresPerUnit).toBe(5);
    expect(track?.boards.map((b) => [b.area, b.seed, b.board[0]])).toEqual([
      ['a', 3, 80],
      ['b', 4, 10],
    ]);
    expect(board('b').sections).toEqual([]);
  });

  it('samples each section from its first joint to its second, at most a step apart', () => {
    for (const s of board('a').sections) {
      const first = s.samples[0];
      const last = s.samples.at(-1);
      const joints = board('a').joints;
      expect(first).toEqual(joints.find((j) => j.id === s.ends[0])?.at);
      expect(last?.[0]).toBeCloseTo(joints.find((j) => j.id === s.ends[1])?.at[0] ?? NaN, 2);
      for (let i = 1; i < s.samples.length; i++) {
        const [ax, ay] = s.samples[i - 1] ?? [0, 0];
        const [bx, by] = s.samples[i] ?? [0, 0];
        expect(Math.hypot(bx - ax, by - ay)).toBeLessThanOrEqual(SAMPLE_STEP + 2e-3);
      }
    }
    const l3 = board('a').sections.find((s) => s.id === 'L3');
    expect(l3?.length).toBeCloseTo(20, 2);
    expect(l3?.metres).toBe(100);
  });

  it('puts a portal at each end of the track, facing off the board, and leading nowhere', () => {
    const ends = Object.fromEntries(board('a').joints.map((j) => [j.id, j.end]));
    expect(ends).toEqual({
      J1: { kind: 'portal', facing: 270, leadsTo: null },
      J2: null,
      J3: null,
      J4: { kind: 'portal', facing: 180, leadsTo: null },
      J5: null,
      J6: { kind: 'portal', facing: 90, leadsTo: null },
    });
  });

  it('draws buffer stops where the layout has them', () => {
    const json = withScene();
    const j4 = json.joints.find((j) => j.id === 'J4');
    if (j4 !== undefined) j4.buffers = true;
    const laid = sceneTrack(loadLayout(json));
    expect(laid?.boards[0]?.joints.find((j) => j.id === 'J4')?.end).toEqual({
      kind: 'buffers',
      facing: 180,
      leadsTo: null,
    });
  });

  it("says which side of the normal leg a turnout's reverse leg leaves on", () => {
    expect(board('a').points).toEqual([
      {
        id: 'P1',
        joint: 'J2',
        at: [-20, 0],
        toe: 'L1',
        normal: 'L2',
        reverse: 'L3',
        legs: 90,
        side: 'right',
      },
    ]);
  });

  it("stands each signal on the driver's side, facing the trains it signals", () => {
    const s1 = board('a').signals.find((s) => s.id === 'S1');
    // S1 faces trains running east along L1 toward J2: the driver's side is north, −y.
    expect(s1?.at[0]).toBeCloseTo(-20.8, 2);
    expect(s1?.at[1]).toBeCloseTo(-1.7, 2);
    expect(s1?.facing).toBe(270);
  });

  it('throws if handed a layout whose scene fails its checks', () => {
    const broken = { ...layout, scene: { ...layout.scene, metresPerUnit: 1 } } as Layout;
    expect(() => sceneTrack(broken)).toThrow(/Layout base's scene has problems: section L1/);
  });
});

// Little Railway's bridge (milestone 6, T8): loop B's BT3 rises over loop A's AT6 with no crossing.
describe('a bridge', () => {
  const file = new URL('../../layouts/little-railway.json', import.meta.url);
  const loops = () => {
    const json = JSON.parse(readFileSync(file, 'utf8')) as WithScene;
    const bt3 = json.scene.areas.loops?.sections?.BT3;
    if (bt3 === undefined) throw new Error('No BT3');
    return { json, bt3 };
  };

  it('has heights at each sample, on the board at both joints and highest at its corner', () => {
    const track = sceneTrack(loadLayout(loops().json));
    const sections = track?.boards[0]?.sections ?? [];
    expect(sections.filter((s) => s.heights !== undefined).map((s) => s.id)).toEqual(['BT3']);
    const { samples, heights = [] } = sections.find((s) => s.id === 'BT3') ?? { samples: [] };
    expect(heights).toHaveLength(samples.length);
    expect(heights[0]).toBe(0);
    expect(heights.at(-1)).toBe(0);
    const top = heights.indexOf(Math.max(...heights));
    expect(heights[top]).toBeCloseTo(3.6, 1);
    expect(samples[top]?.[0]).toBeCloseTo(0, 1);
    expect(samples[top]?.[1]).toBeCloseTo(-12, 0);
    // It rises all the way up and falls all the way down, never faster than the steepest allowed.
    for (let i = 1; i < heights.length; i++) {
      const rise = (heights[i] ?? 0) - (heights[i - 1] ?? 0);
      if (i <= top) expect(rise).toBeGreaterThanOrEqual(0);
      else expect(rise).toBeLessThanOrEqual(0);
      expect(Math.abs(rise)).toBeLessThanOrEqual(MAX_GRADIENT * SAMPLE_STEP + 2e-3);
    }
    expect(3.6).toBeGreaterThan(BRIDGE_CLEARANCE);
  });

  it('is refused too low over the track it crosses', () => {
    const { json, bt3 } = loops();
    bt3.via[0] = [0, -12, 5, 2];
    expect(problemsOf(json).map((p) => p.message)).toContainEqual(
      expect.stringMatching(
        /closer than a track's width of 2, and less than the 3 units of height a bridge needs$/,
      ),
    );
  });

  it('is refused with no height, as two tracks in one place', () => {
    const { json, bt3 } = loops();
    bt3.via[0] = [0, -12, 5];
    expect(problemsOf(json).map((p) => p.message)).toContainEqual(
      expect.stringMatching(/closer than a track's width of 2$/),
    );
  });

  it('is refused steeper than a train could climb', () => {
    const { json, bt3 } = loops();
    bt3.via[0] = [0, -12, 5, 9];
    expect(problemsOf(json)).toContainEqual({
      object: 'section BT3',
      message: expect.stringMatching(
        /^climbs at \d+% on loops's board, steeper than 40%$/,
      ) as string,
    });
  });

  it('is refused at a crossing, where both tracks must be at one height', () => {
    const { json } = loops();
    const loop = json.scene.areas.loops;
    if (loop?.sections !== undefined) loop.sections.AT2 = { via: [[0, 13, 1, 0.5]] };
    expect(problemsOf(json)).toContainEqual({
      object: 'crossing X1',
      message: expect.stringMatching(/^has sections AT2 and BT2 at different heights/) as string,
    });
  });
});
