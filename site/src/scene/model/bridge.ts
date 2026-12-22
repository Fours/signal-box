// Where a board's bridges are (milestone 6, T8): each place a raised section passes over another's
// track with no crossing between them, worked out from the sampled track, so nothing in the layout
// says "bridge" but the height of a corner. The renderer builds the bridge there, and banks earth
// under the rest of the raised track.
import type { BoardTrack, SectionId } from 'signal-box';

/** Half a bridge's deck, in units along its track: Little Railway's. */
export const BRIDGE_HALF = 4.4;
/** How near two tracks' samples come, in plan, to be one passing over the other, in units. */
const OVER = 0.6;
/** How much higher the one above is, at least, in units: well clear of a crossing on the flat. */
const HIGHER = 1;

/** A bridge: the section it carries, the one it's over, and the samples of its deck. */
export interface Bridge {
  readonly section: SectionId;
  readonly over: SectionId;
  /** The sample over the track below, and the first and last of the deck. */
  readonly middle: number;
  readonly from: number;
  readonly to: number;
}

/** Every bridge on a board, by the section it carries. */
export function bridgesOf(track: BoardTrack): Bridge[] {
  return track.sections.flatMap((s) => {
    const { heights } = s;
    if (heights === undefined) return [];
    const step = s.length / Math.max(1, s.samples.length - 1);
    return track.sections.flatMap((under): Bridge[] => {
      if (under.id === s.id) return [];
      let middle = -1;
      let near = OVER;
      s.samples.forEach(([x, y], i) => {
        under.samples.forEach(([ux, uy], j) => {
          const d = Math.hypot(ux - x, uy - y);
          if (d >= near || (heights[i] ?? 0) - (under.heights?.[j] ?? 0) < HIGHER) return;
          near = d;
          middle = i;
        });
      });
      if (middle === -1) return [];
      const reach = Math.round(BRIDGE_HALF / step);
      return [
        {
          section: s.id,
          over: under.id,
          middle,
          from: Math.max(0, middle - reach),
          to: Math.min(s.samples.length - 1, middle + reach),
        },
      ];
    });
  });
}
