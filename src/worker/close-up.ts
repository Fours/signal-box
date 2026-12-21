// What the page's 3D close-up draws the railway's track from (milestone 6, "Repo shape"): each area's
// board with its track sampled, since the page imports only types from signal-box and can't run the
// curve math that lays it, and the platforms the timetable calls at, for its stations. Built once
// for a layout and its timetable, a plain value, and sent in `ready`.
import { sceneTrack } from '../layout/index.js';
import type { SectionId } from '../layout/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import type { CloseUp } from './protocol.js';

/** The close-up for a timetable on its layout, or null if the layout has no scene block. */
export function closeUpOf(plan: TimetablePlan): CloseUp | null {
  const track = sceneTrack(plan.layout);
  if (track === null) return null;
  const sectionOf = new Map(plan.layout.signals.map((s) => [s.id, s.section]));
  const called = new Set<SectionId>();
  for (const working of plan.timetable.workings) {
    for (const call of working.calls) {
      const section = sectionOf.get(call.signal);
      if (section !== undefined) called.add(section);
    }
  }
  const platforms = plan.layout.sections.filter((s) => called.has(s.id)).map((s) => s.id);
  return { track, platforms };
}
