// Where on the railway a violation happened (milestone 6, T7), for the close-up to open on: the
// points it's about, else where its train's head was, else its section or its signal, else only the
// area. Worked out here, from the view at that moment, so the page needs no run of its own.
import type { Layout } from '../layout/index.js';
import type { PanelView, ReplayViolation, ViolationPlace } from './protocol.js';

/** Where `violation` happened, on the view of its moment, or null for one about no place. */
export function whereOf(
  layout: Layout,
  { about }: ReplayViolation,
  view: PanelView | null,
): ViolationPlace | null {
  const on = (
    id: string | undefined,
    along: (length: number, ends: readonly string[]) => number,
  ) => {
    const s = layout.sections.find((x) => x.id === id);
    return s === undefined
      ? null
      : {
          area: s.area,
          section: s.id,
          offset: Math.min(Math.max(along(s.length, s.ends), 0), s.length),
        };
  };
  const joint = (at: string) => (length: number, ends: readonly string[]) =>
    ends[0] === at ? 0 : length;
  const points = layout.points.find((p) => p.id === about.points?.[0]);
  if (points !== undefined) return on(points.section, joint(points.joint));
  const train = about.trains
    ?.map((id) => view?.trains.find((t) => t.id === id))
    .find((t) => t !== undefined);
  if (train !== undefined) {
    return on(train.sections.at(-1), (length) =>
      train.direction === 'up' ? train.offset : length - train.offset,
    );
  }
  const section = on(about.sections?.[0], (length) => length / 2);
  if (section !== null) return section;
  const signal = layout.signals.find((s) => s.id === about.signals?.[0]);
  if (signal !== undefined) return on(signal.section, joint(signal.end));
  const area = about.areas?.[0];
  return area === undefined ? null : { area };
}
