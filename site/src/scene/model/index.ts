// What the scene draws, as plain values, with no Three.js: from T4, the adapter from a view to the
// scene (decision 0029). For now, which board to draw: an area's, laid out as data in the layout's
// scene block and sent laid and sampled in the worker's `ready` (milestone 6, T3).
import type { AreaId, BoardTrack, CloseUp, SectionId } from 'signal-box';

/** A board to build: its seed, its width and depth, and the track on it, if it has any. */
export interface BoardSpec {
  readonly seed: number;
  /** Its width and depth, in units. */
  readonly size: readonly [number, number];
  readonly track?: BoardTrack;
  /** The sections on it with platforms, the ones the timetable calls at. */
  readonly platforms?: readonly SectionId[];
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
  };
}

/** The board the close-up opens on: its first area's, the junction's on the demo network. */
export function firstBoard(closeUp: CloseUp): BoardSpec | null {
  const first = closeUp.track.boards[0];
  return first === undefined ? null : boardOf(closeUp, first.area);
}
