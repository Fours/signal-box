// The built-in layouts and timetables, loaded and checked as the app loads them (decision 0005).
import { loadLayout, loadTimetable, type Layout, type TimetablePlan } from 'signal-box';

const files = import.meta.glob<unknown>(['../layouts/*.json', '!../layouts/layout.schema.json'], {
  eager: true,
  import: 'default',
});

export const layouts: readonly Layout[] = Object.values(files).map((json) => loadLayout(json));

const timetableFiles = import.meta.glob<unknown>(
  ['../timetables/*.json', '!../timetables/timetable.schema.json'],
  { eager: true, import: 'default' },
);

/** Each timetable, on the layout it names. */
export const timetables: readonly TimetablePlan[] = Object.values(timetableFiles).map((json) => {
  const id = (json as { layout?: unknown }).layout;
  const layout = layouts.find((l) => l.id === id);
  if (layout === undefined)
    throw new Error(`A timetable runs on layout ${String(id)}, not built in`);
  return loadTimetable(json, layout);
});
