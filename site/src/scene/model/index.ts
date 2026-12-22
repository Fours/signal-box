// What the scene draws, as plain values, with no Three.js: which board to draw, an area's, laid out
// as data in the layout's scene block and sent laid and sampled in the worker's `ready` (milestone
// 6, T3), and the adapter from a view to the scene (T4, decision 0029), where
// the camera looks, what the pointer is on, and what the overlay tints (T6), and how a train stands
// after an incident, and where a replay opens (T7).
import type { AreaId, BoardTrack, CloseUp, SectionId } from 'signal-box';

export {
  COUPLING,
  CAR_M,
  EMPTY_FEED,
  HOLD,
  MAX_STEP_MS,
  SPIN_UNTIL,
  THROW_MS,
  TICK_MS,
  drawAt,
  feedOn,
  indexOf,
  sceneOf,
  shownView,
  type CarValue,
  type Feed,
  type IncidentValue,
  type ObstructionValue,
  type SceneValues,
  type TrackIndex,
  type TrainValue,
} from './scene.ts';
export type { Spot } from './route.ts';
export { beliefOf, type Belief, type Tint } from './belief.ts';
export {
  FOLLOW_ZOOM,
  NEAREST,
  TILTS,
  WHOLE,
  ZOOM_STEP,
  arrival,
  dragged,
  keyed,
  wholeDistance,
  zoomed,
  type CameraView,
} from './camera.ts';
export { BRIDGE_HALF, bridgesOf, type Bridge } from './bridge.ts';
export { focusOn, type Focus } from './focus.ts';
export { followed, type Followed } from './follow.ts';
export { nearest, pickOn, type Picked, type Point3, type Ray } from './pick.ts';
export {
  UNIT_TRIANGLES,
  buildsOf,
  carsOf,
  signatureOf,
  unitOf,
  type CarBuild,
  type CarDesign,
  type Nose,
  type Roof,
  type UnitDesign,
} from './unit.ts';
export { TIPPED_MS } from './wreck.ts';

/** A board to build: its seed, its width and depth, and the track on it, if it has any. */
export interface BoardSpec {
  readonly seed: number;
  /** Its width and depth, in units. */
  readonly size: readonly [number, number];
  readonly track?: BoardTrack;
  /** The sections on it with platforms, the ones the timetable calls at. */
  readonly platforms?: readonly SectionId[];
  /** The scene's scale, metres of track to a unit, which its units' cars are drawn at. */
  readonly metresPerUnit?: number;
}

/** An area's board in a close-up, with its track, or null if the close-up has no board for it. */
export function boardOf(closeUp: CloseUp, area: AreaId): BoardSpec | null {
  const track = closeUp.track.boards.find((b) => b.area === area);
  if (track === undefined) return null;
  const on = new Set(track.sections.map((s) => s.id));
  return {
    seed: track.seed,
    size: track.board,
    track,
    platforms: closeUp.platforms.filter((p) => on.has(p)),
    metresPerUnit: closeUp.track.metresPerUnit,
  };
}

/** The board the close-up opens on: its first area's, the junction's on the demo network. */
export function firstBoard(closeUp: CloseUp): BoardSpec | null {
  const first = closeUp.track.boards[0];
  return first === undefined ? null : boardOf(closeUp, first.area);
}
