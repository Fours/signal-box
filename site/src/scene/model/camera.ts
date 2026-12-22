// Where the scene's camera looks from (milestone 6, T6), as plain values: how far round the board
// it has walked, how high it stands, how near it is, and the point of the board it looks at. The
// shell turns keys, drags and pinches into these, and render/ eases its camera to them. It never
// stands further off than the whole board needs, since the board is dark and should fill the frame
// (decision 0030), and moving in slides toward what's under the pointer.
import type { AreaId, BoardPoint, BoardTrack } from 'signal-box';

/** Where the camera looks from. */
export interface CameraView {
  /** How far round the board it stands, in radians: 0 looks north, from the board's south. */
  readonly round: number;
  /** Its height over the board, in radians from the ground. */
  readonly tilt: number;
  /** How far off it stands, as a share of what the whole board needs: 1 is the whole board. */
  readonly zoom: number;
  /** The point of the board it looks at. */
  readonly at: BoardPoint;
}

/** The heights the arrow keys step through, from low to high, as Little Railway's. */
export const TILTS = [0.42, 0.62, 0.9] as const;
/** The heights a drag is held to. */
const LOWEST = 0.3;
const HIGHEST = 1.25;
/** The nearest the camera comes, as a share of the whole board's distance. */
export const NEAREST = 0.12;
/** One press of + or −. */
export const ZOOM_STEP = 0.7;
/** How near a followed train is watched from, to begin with. */
export const FOLLOW_ZOOM = 0.3;
/** How near the camera begins as it comes in through a portal. */
const ARRIVE_ZOOM = 0.45;
/** Radians a drag of one pixel walks round, and tilts. */
const DRAG_ROUND = 0.006;
const DRAG_TILT = 0.004;

/** The whole board, from a corner, as the scene opens. */
export const WHOLE: CameraView = { round: Math.PI / 4, tilt: TILTS[1], zoom: 1, at: [0, 0] };

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** The point nearest `at` that the camera may look at: the middle for the whole board, and further
    out the nearer it stands. */
function within(at: BoardPoint, zoom: number, [w, d]: readonly [number, number]): BoardPoint {
  const reach = clamp(1 - zoom, 0, 1);
  return [
    clamp(at[0], (-w / 2) * reach, (w / 2) * reach),
    clamp(at[1], (-d / 2) * reach, (d / 2) * reach),
  ];
}

/** Dragged by `dx`, `dy` pixels: round the board, and up or down over it. */
export function dragged(view: CameraView, dx: number, dy: number): CameraView {
  return {
    ...view,
    round: view.round - dx * DRAG_ROUND,
    tilt: clamp(view.tilt + dy * DRAG_TILT, LOWEST, HIGHEST),
  };
}

/**
 * Nearer or further by `factor`, below 1 for nearer, toward `to` on the board, if it's given:
 * what's there stays where it is in the frame. At the whole board it looks at its middle again.
 */
export function zoomed(
  view: CameraView,
  factor: number,
  size: readonly [number, number],
  to: BoardPoint | null = null,
): CameraView {
  const zoom = clamp(view.zoom * factor, NEAREST, 1);
  const k = to === null ? 0 : 1 - zoom / view.zoom;
  const at: BoardPoint =
    to === null
      ? view.at
      : [view.at[0] + (to[0] - view.at[0]) * k, view.at[1] + (to[1] - view.at[1]) * k];
  return { ...view, zoom, at: within(at, zoom, size) };
}

/** The view after a key, or null for a key the camera has no use for. */
export function keyed(
  view: CameraView,
  key: string,
  size: readonly [number, number],
): CameraView | null {
  switch (key) {
    // A quarter of the way round at a time, as Little Railway's.
    case 'ArrowLeft':
      return { ...view, round: view.round - Math.PI / 2 };
    case 'ArrowRight':
      return { ...view, round: view.round + Math.PI / 2 };
    case 'ArrowUp':
      return { ...view, tilt: TILTS.find((t) => t > view.tilt + 1e-6) ?? view.tilt };
    case 'ArrowDown':
      return { ...view, tilt: TILTS.findLast((t) => t < view.tilt - 1e-6) ?? view.tilt };
    case '+':
    case '=':
      return zoomed(view, ZOOM_STEP, size);
    case '-':
    case '_':
      return zoomed(view, 1 / ZOOM_STEP, size);
    case '0':
      return { ...view, zoom: 1, at: [0, 0] };
    default:
      return null;
  }
}

/**
 * Where the camera comes from as it moves to `board` from another area's: in over the portal the
 * track between them runs through, or null where no track joins them.
 */
export function arrival(
  board: BoardTrack,
  from: AreaId | null,
): Pick<CameraView, 'at' | 'zoom'> | null {
  const portals = board.joints.filter((j) => j.end?.kind === 'portal' && j.end.leadsTo === from);
  if (from === null || portals.length === 0) return null;
  const mean = (i: 0 | 1) => portals.reduce((sum, j) => sum + j.at[i], 0) / portals.length;
  return { at: [mean(0), mean(1)], zoom: ARRIVE_ZOOM };
}

/** How far off the whole of a board `size` fits a frame, for a camera of `fov` radians. */
export function wholeDistance(
  [w, d]: readonly [number, number],
  fov: number,
  aspect: number,
): number {
  const t = Math.tan(fov / 2);
  // The view opens on a corner, which on a squarer board than the network's, Little Railway's,
  // comes well forward of the middle: the more so, the nearer it is to square (T8).
  const corner = Math.max(0, d - w / 2) * 0.75;
  return Math.max((w + 8) / (2 * t * aspect), (d * 0.9 + corner) / (2 * t));
}
