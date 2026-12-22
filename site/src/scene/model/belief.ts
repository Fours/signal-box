// What the interlocking believes, for the overlay (milestone 6, T6, decision 0029). The scene draws
// the plant's truth, and never reads belief to do it. With the overlay on, each section's track bed
// is tinted as the panel lights it, by the panel's own function, so the two can't disagree. A train
// a lie hides then stands on track tinted as believed clear: white where a route has it locked, as
// it nearly always does ahead of a train, or the panel's track grey, and never red.
import type { SectionId } from 'signal-box';
import { sectionLight, type SectionLight } from '../../panel/words.ts';
import { shownView, type Feed } from './scene.ts';

/** A section's tint: how the panel lights it, or suspect, which the panel draws over that. */
export type Tint = SectionLight | 'suspect';

export interface Belief {
  readonly tint: Tint;
  /** Whether a lie on it hides something from its interlocking, by the plant's truth. */
  readonly hides: boolean;
}

/** Every section's belief at railway time `at`, from the view the scene draws then. */
export function beliefOf(feed: Feed, at: number): Readonly<Record<SectionId, Belief>> {
  const view = shownView(feed, at);
  return Object.fromEntries(
    Object.entries(view?.sections ?? {}).map(([id, s]) => [
      id,
      {
        tint: s.suspect === undefined ? sectionLight(s) : 'suspect',
        hides: s.hidden === true,
      } satisfies Belief,
    ]),
  );
}
