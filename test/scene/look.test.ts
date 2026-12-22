// Milestone 6, T6: where the scene's camera looks, which train it follows, what the pointer is on,
// and what the overlay tints, in Node, on plain values and on views from a run of network-hour.
import type { BoardTrack, CloseUp, PanelView } from 'signal-box';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  EMPTY_FEED,
  NEAREST,
  TILTS,
  WHOLE,
  arrival,
  beliefOf,
  dragged,
  feedOn,
  followed,
  indexOf,
  keyed,
  nearest,
  pickOn,
  sceneOf,
  wholeDistance,
  zoomed,
  type CameraView,
  type Point3,
  type Ray,
  type SceneValues,
} from '../../site/src/scene/model/index.ts';
import { sectionLight } from '../../site/src/panel/words.ts';
import { liveSetup } from '../worker/helpers.js';

let views: readonly PanelView[];
let closeUp: CloseUp;

/** The first three minutes of seed 1, a view a tick: 1T01 runs from the junction to the single line. */
beforeAll(async () => {
  const s = liveSetup();
  s.run.start({ seed: 1, speed: 4 });
  await s.paceUntil(3 * 60_000, [25]);
  const ready = s.posted[0];
  if (ready?.type !== 'ready' || ready.closeUp === null) throw new Error('No close-up');
  views = s.views();
  closeUp = ready.closeUp;
}, 120_000);

const boardOf = (area: string): BoardTrack => {
  const board = closeUp.track.boards.find((b) => b.area === area);
  if (board === undefined) throw new Error(`No board for ${area}`);
  return board;
};
const valuesAt = (view: PanelView): SceneValues =>
  sceneOf(indexOf(closeUp.track), feedOn(EMPTY_FEED, view, 0), view.at);
const idOf = (headcode: string): string => {
  const train = views.flatMap((v) => v.trains).find((t) => t.headcode === headcode);
  if (train === undefined) throw new Error(`${headcode} never ran`);
  return train.id;
};

describe('the camera', () => {
  const SIZE = [160, 60] as const;
  const press = (view: CameraView, ...keys: string[]) =>
    keys.reduce((v, key) => keyed(v, key, SIZE) ?? v, view);

  it('walks a quarter of the way round with left and right, and back to where it was', () => {
    expect(press(WHOLE, 'ArrowRight').round).toBeCloseTo(WHOLE.round + Math.PI / 2, 12);
    expect(press(WHOLE, 'ArrowRight', 'ArrowLeft')).toEqual(WHOLE);
    const round = press(WHOLE, 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft').round;
    expect(round).toBeCloseTo(WHOLE.round - 2 * Math.PI, 12);
  });

  it('steps through its heights with up and down, and stops at each end', () => {
    expect(press(WHOLE, 'ArrowUp').tilt).toBe(TILTS[2]);
    expect(press(WHOLE, 'ArrowUp', 'ArrowUp').tilt).toBe(TILTS[2]);
    expect(press(WHOLE, 'ArrowDown').tilt).toBe(TILTS[0]);
    expect(press(WHOLE, 'ArrowDown', 'ArrowDown').tilt).toBe(TILTS[0]);
    // From a height a drag left it at, to the next one up or down.
    expect(press({ ...WHOLE, tilt: 0.7 }, 'ArrowUp').tilt).toBe(TILTS[2]);
    expect(press({ ...WHOLE, tilt: 0.7 }, 'ArrowDown').tilt).toBe(TILTS[1]);
  });

  it('has no use for any other key', () => {
    for (const key of ['Tab', 'Enter', ' ', 'a', 'Escape']) {
      expect(keyed(WHOLE, key, SIZE)).toBeNull();
    }
  });

  it('drags round freely, and never under the board or right over it', () => {
    expect(dragged(WHOLE, 100, 0).round).toBeLessThan(WHOLE.round);
    expect(dragged(WHOLE, 0, 10_000).tilt).toBeLessThan(Math.PI / 2);
    expect(dragged(WHOLE, 0, -10_000).tilt).toBeGreaterThan(0.2);
  });

  it('comes no nearer than its nearest, and goes no further than the whole board', () => {
    const near = press(WHOLE, ...Array<string>(20).fill('+'));
    expect(near.zoom).toBe(NEAREST);
    expect(press(near, ...Array<string>(20).fill('-'))).toEqual(WHOLE);
    expect(zoomed(WHOLE, 4, SIZE)).toEqual(WHOLE);
    expect(press({ ...near, at: [10, 5] }, '0')).toEqual(WHOLE);
  });

  it('keeps the point it moves toward where it is in the frame', () => {
    const from: CameraView = { ...WHOLE, zoom: 0.5, at: [10, 5] };
    const to = [20, -5] as const;
    const next = zoomed(from, 0.5, SIZE, to);
    // How far a point is from the middle of the frame goes as its distance over the zoom.
    for (const i of [0, 1] as const) {
      expect((to[i] - next.at[i]) / next.zoom).toBeCloseTo((to[i] - from.at[i]) / from.zoom, 9);
    }
  });

  it('looks at the middle of the whole board, and never off the board', () => {
    const corner = zoomed(WHOLE, NEAREST, SIZE, [500, 500]);
    expect(corner.at[0]).toBeLessThanOrEqual(SIZE[0] / 2);
    expect(corner.at[1]).toBeLessThanOrEqual(SIZE[1] / 2);
    expect(zoomed(corner, 100, SIZE).at).toEqual([0, 0]);
  });

  it('comes in over the portal from the last area, and over none where no track joins them', () => {
    const single = boardOf('single');
    const from = arrival(single, 'junction');
    // Two tracks run between them, so it comes in between their portals.
    const portals = single.joints.filter((j) => j.end?.leadsTo === 'junction');
    expect(portals).toHaveLength(2);
    for (const i of [0, 1] as const) {
      expect(from?.at[i]).toBeCloseTo(portals.reduce((n, j) => n + j.at[i], 0) / 2, 9);
    }
    expect(from?.zoom).toBeLessThan(1);
    expect(arrival(single, null)).toBeNull();
    expect(arrival(boardOf('junction'), 'terminus')).toBeNull();
  });

  it('stands far enough off for the whole board, in a wide frame or a tall one', () => {
    const fov = (24 * Math.PI) / 180;
    const wide = wholeDistance(SIZE, fov, 2.8);
    const tall = wholeDistance(SIZE, fov, 0.6);
    expect(tall).toBeGreaterThan(wide);
    expect(2 * tall * Math.tan(fov / 2) * 0.6).toBeGreaterThanOrEqual(SIZE[0]);
    // The network's boards are long enough that their width decides it, as before Little Railway.
    expect(2 * wide * Math.tan(fov / 2) * 2.8).toBeCloseTo(SIZE[0] + 8, 9);
    // Little Railway's nearly square one stands on its corner, and needs more than its depth.
    expect(2 * wholeDistance([58, 45], fov, 2.8) * Math.tan(fov / 2)).toBeGreaterThan(45);
  });
});

describe('following a train', () => {
  it('is on the board its head is on, amid its cars, and goes to the next as its head does', () => {
    const id = idOf('1T01');
    const areas: string[] = [];
    for (const view of views) {
      const values = valuesAt(view);
      const train = values.trains.find((t) => t.id === id);
      const where = followed(values, id);
      if (train === undefined || where === null) continue;
      if (areas.at(-1) !== where.area) areas.push(where.area);
      if (train.head !== null) expect(where.area).toBe(train.head.area);
      const cars = train.cars.filter((c) => c.area === where.area);
      if (cars.length === 0) continue;
      for (const i of [0, 1] as const) {
        expect(where.at[i]).toBeGreaterThanOrEqual(Math.min(...cars.map((c) => c.at[i])) - 1e-9);
        expect(where.at[i]).toBeLessThanOrEqual(Math.max(...cars.map((c) => c.at[i])) + 1e-9);
      }
    }
    // From one board to the next, once, and never back and forth at the portal.
    expect(areas).toEqual(['junction', 'single']);
  });

  it('ends with a train that has left the railway', () => {
    const view = views.at(-1) as PanelView;
    expect(followed(valuesAt(view), 'gone')).toBeNull();
    expect(followed(valuesAt({ ...view, trains: [] }), idOf('1T01'))).toBeNull();
  });
});

/** A ray from high over the board's south, through `to`, a tenth of a unit wide at its far end. */
function rayTo(to: Point3, spread = 0.001): Ray {
  const from: Point3 = [to[0] + 10, 60, to[2] + 80];
  const d: Point3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const n = Math.hypot(...d);
  return { from, toward: [d[0] / n, d[1] / n, d[2] / n], spread };
}

describe('what the pointer is on', () => {
  it('measures how near a ray passes to a line, and to its ends', () => {
    const ray: Ray = { from: [0, 10, 0], toward: [0, -1, 0], spread: 0 };
    expect(nearest(ray, [3, 0, -5], [3, 0, 5])).toEqual({ gap: 3, along: 10 });
    expect(nearest(ray, [3, 0, 4], [3, 0, 9]).gap).toBeCloseTo(5, 9);
    // A point, and one behind the camera, which is as far as the camera is from it.
    expect(nearest(ray, [0, 2, 1], [0, 2, 1])).toEqual({ gap: 1, along: 8 });
    expect(nearest(ray, [0, 20, 0], [0, 20, 0])).toEqual({ gap: 10, along: 0 });
  });

  it('finds every signal and every set of points where it stands', () => {
    const nobody = valuesAt({ ...(views[0] as PanelView), trains: [] });
    for (const board of closeUp.track.boards) {
      for (const s of board.signals) {
        expect(pickOn(board, nobody, rayTo([s.at[0], 2.4, s.at[1]]))).toEqual({
          kind: 'signal',
          id: s.id,
        });
      }
      for (const p of board.points) {
        expect(pickOn(board, nobody, rayTo([p.at[0], 0.35, p.at[1]]))).toEqual({
          kind: 'points',
          id: p.id,
        });
      }
    }
  });

  it('finds a train by any of its cars, on its own board only, before what it stands at', () => {
    const id = idOf('1T01');
    const view = views.find((v) => {
      const cars = valuesAt(v).trains.find((t) => t.id === id)?.cars ?? [];
      return cars.length > 3 && cars.every((c) => c.area === 'junction');
    });
    if (view === undefined) throw new Error('1T01 was never wholly on the junction');
    const values = valuesAt(view);
    const cars = values.trains.find((t) => t.id === id)?.cars ?? [];
    for (const c of cars) {
      const ray = rayTo([c.at[0], 1.3, c.at[1]]);
      expect(pickOn(boardOf('junction'), values, ray)).toEqual({ kind: 'train', id });
      expect(pickOn(boardOf('terminus'), values, ray)?.kind).not.toBe('train');
    }
  });

  it('gives a few pixels to spare, however far off, and finds nothing in a field', () => {
    const board = boardOf('junction');
    const nobody = valuesAt({ ...(views[0] as PanelView), trains: [] });
    const s = board.signals[0];
    if (s === undefined) throw new Error('No signals');
    const beside: Point3 = [s.at[0] - 1.2, 2.4, s.at[1]];
    expect(pickOn(board, nobody, rayTo(beside, 0.0001))).toBeNull();
    expect(pickOn(board, nobody, rayTo(beside, 0.02))).toEqual({ kind: 'signal', id: s.id });
    const field: Point3 = [-board.board[0] / 2 + 2, 0, board.board[1] / 2 - 2];
    expect(pickOn(board, nobody, rayTo(field, 0.02))).toBeNull();
  });
});

describe('the overlay', () => {
  const change = (view: PanelView, id: string, over: Partial<PanelView['sections'][string]>) => ({
    ...view,
    sections: {
      ...view.sections,
      [id]: { ...(view.sections[id] as PanelView['sections'][string]), ...over },
    },
  });

  it('tints every section as the panel lights it, through a run', () => {
    const tints = new Set<string>();
    for (const view of views) {
      const belief = beliefOf(feedOn(EMPTY_FEED, view, 0), view.at);
      expect(Object.keys(belief)).toEqual(Object.keys(view.sections));
      for (const [id, s] of Object.entries(view.sections)) {
        expect(belief[id]?.tint).toBe(s.suspect === undefined ? sectionLight(s) : 'suspect');
        expect(belief[id]?.hides).toBe(false);
        tints.add(belief[id]?.tint ?? '');
      }
    }
    expect([...tints].sort()).toEqual(expect.arrayContaining(['clear', 'locked', 'occupied']));
  });

  it('tints a section a lie hides a train on as believed clear, white where locked, never red', () => {
    const view = views.at(-1) as PanelView;
    const on = view.trains[0]?.sections.at(-1) ?? '';
    const lied = (lockedBy: readonly string[]) =>
      change(view, on, { occupied: true, indication: false, hidden: true, lockedBy });
    const tintOf = (v: PanelView) => beliefOf(feedOn(EMPTY_FEED, v, 0), v.at)[on];
    expect(tintOf(lied(['R']))).toEqual({ tint: 'locked', hides: true });
    expect(tintOf(lied([]))).toEqual({ tint: 'clear', hides: true });
    expect(tintOf(change(lied(['R']), on, { suspect: 'report' }))).toEqual({
      tint: 'suspect',
      hides: true,
    });
    // The scene itself draws the train there all the same: it never reads what's believed.
    expect(valuesAt(lied(['R'])).trains).toEqual(valuesAt(view).trains);
  });

  it('is of the same view as the trains: the one before the latest until its time comes', () => {
    const [a, b] = [views.at(-2) as PanelView, views.at(-1) as PanelView];
    const id = Object.keys(b.sections)[0] ?? '';
    const later = change(b, id, { suspect: 'report' });
    const feed = feedOn(feedOn(EMPTY_FEED, a, 0), later, 25);
    expect(beliefOf(feed, a.at)[id]?.tint).not.toBe('suspect');
    expect(beliefOf(feed, b.at)[id]?.tint).toBe('suspect');
  });
});
