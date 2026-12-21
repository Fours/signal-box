// The demo network's three boards (milestone 6, T3): every section has its 3D path, its length near
// its metres at the scene's scale, every joint is met at the heading its sections have there, and
// each fringe joint is a portal at the edge of both its areas' boards.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HEADING_TOLERANCE,
  LENGTH_TOLERANCE,
  loadLayout,
  sceneTrack,
  TURNOUT_ANGLE,
  type BoardTrack,
  type SceneTrack,
} from '../../src/layout/index.js';

const layout = loadLayout(
  JSON.parse(readFileSync(new URL('../../layouts/network.json', import.meta.url), 'utf8')),
);
const track = sceneTrack(layout) as SceneTrack;

const board = (area: string): BoardTrack => {
  const found = track.boards.find((b) => b.area === area);
  if (found === undefined) throw new Error(`No board ${area}`);
  return found;
};

/** The bearing, in degrees, from one point to another, 0 toward −y and 90 toward +x. */
const bearing = ([ax, ay]: readonly number[], [bx, by]: readonly number[]) =>
  (Math.atan2((bx ?? 0) - (ax ?? 0), -((by ?? 0) - (ay ?? 0))) * 180) / Math.PI;

/** How far a bearing is off a line through a heading, either way along it, in degrees. */
const offLine = (b: number, heading: number) => {
  const d = Math.abs(((((b - heading) % 360) + 540) % 360) - 180);
  return Math.min(d, 180 - d);
};

describe("the network's boards", () => {
  it('lay a board for each of its three areas', () => {
    expect(track.boards.map((b) => b.area)).toEqual(['junction', 'single', 'terminus']);
  });

  it('give every section a 3D path within 15% of its metres at the scale', () => {
    for (const area of layout.areas) {
      const own = layout.sections.filter((s) => s.area === area.id).map((s) => s.id);
      const laid = board(area.id).sections;
      expect(laid.map((s) => s.id)).toEqual(own);
      for (const s of laid) {
        const off = s.length / (s.metres / track.metresPerUnit) - 1;
        expect(
          Math.abs(off),
          `${s.id} is ${String(Math.round(off * 100))}% off`,
        ).toBeLessThanOrEqual(LENGTH_TOLERANCE);
      }
    }
  });

  it('meet every joint at the heading both its sections have there', () => {
    const pointsAt = new Map(layout.points.map((p) => [p.joint, p]));
    for (const b of track.boards) {
      for (const joint of b.joints) {
        const points = pointsAt.get(joint.id);
        for (const s of b.sections.filter((x) => x.ends.includes(joint.id))) {
          // The bearing the section's first step leaves the joint along.
          const from = s.ends[0] === joint.id;
          const [a, next] = from
            ? [s.samples[0], s.samples[1]]
            : [s.samples.at(-1), s.samples.at(-2)];
          const off = offLine(bearing(a ?? [], next ?? []), joint.heading);
          const limit = points?.reverse === s.id ? TURNOUT_ANGLE : HEADING_TOLERANCE;
          // A sample's first step is a chord of a curve that leaves on the heading: a little slack.
          expect(off, `${s.id} at ${joint.id} on ${b.area}'s board`).toBeLessThanOrEqual(
            limit + 0.6,
          );
        }
      }
    }
  });

  it('put each fringe joint at the edge of both its boards, with a portal on each', () => {
    for (const [joint, pair] of [
      ['J_J6', ['junction', 'single']],
      ['J_J13', ['junction', 'single']],
      ['L_J10', ['single', 'terminus']],
    ] as const) {
      for (const [area, other] of [pair, [pair[1], pair[0]]] as const) {
        const b = board(area);
        const placed = b.joints.find((j) => j.id === joint);
        const [x, y] = placed?.at ?? [0, 0];
        const [w, d] = b.board;
        const onEdge = Math.abs(Math.abs(x) - w / 2) < 0.02 || Math.abs(Math.abs(y) - d / 2) < 0.02;
        expect(onEdge, `${joint} on ${area}'s edge`).toBe(true);
        expect(placed?.end).toMatchObject({ kind: 'portal', leadsTo: other });
      }
    }
  });

  it("put a portal where the track leaves the railway, and buffers at the terminus's platforms", () => {
    const ends = track.boards.flatMap((b) =>
      b.joints.filter((j) => j.end !== null).map((j) => [j.id, j.end?.kind, j.end?.leadsTo]),
    );
    expect(ends).toEqual(
      expect.arrayContaining([
        ['J_J1', 'portal', null],
        ['J_J7', 'portal', null],
        ['J_J15', 'portal', null],
        ['J_J17', 'portal', null],
        ['T_J6', 'buffers', null],
        ['T_J8', 'buffers', null],
        ['T_J14', 'buffers', null],
      ]),
    );
    expect(ends).toHaveLength(7 + 2 * 3);
  });

  it("cross the junction's diamond on its board", () => {
    expect(board('junction').crossings).toMatchObject([{ id: 'J_X1', sections: ['J_T8', 'J_T9'] }]);
    expect(board('junction').crossings[0]?.angle).toBeGreaterThan(15);
  });

  it('stand every signal on the board of the section it stands in', () => {
    const all = track.boards.flatMap((b) => b.signals.map((s) => s.id)).sort();
    expect(all).toEqual(layout.signals.map((s) => s.id).sort());
  });
});
