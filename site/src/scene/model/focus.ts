// Where the camera opens on a replay (milestone 6, T7): what the run's first violation is about, as
// the worker placed it on the track, from near by. It's only where the camera begins: the visitor
// walks and zooms from there as ever.
import type { AreaId, ViolationPlace } from 'signal-box';
import type { CameraView } from './camera.ts';
import { spotOn, type TrackIndex } from './scene.ts';

/** How near the camera opens on a violation, as a share of the whole board's distance. */
const OPEN_ZOOM = 0.32;

/** The board a violation is on, and where the camera looks: the whole board for one of an area. */
export interface Focus {
  readonly area: AreaId;
  readonly look: Pick<CameraView, 'at' | 'zoom'>;
}

/** Where to open for a violation at `place`. */
export function focusOn(track: TrackIndex, place: ViolationPlace): Focus {
  const spot = place.section === undefined ? null : spotOn(track, place.section, place.offset ?? 0);
  return spot === null
    ? { area: place.area, look: { at: [0, 0], zoom: 1 } }
    : { area: spot.area, look: { at: spot.at, zoom: OPEN_ZOOM } };
}
