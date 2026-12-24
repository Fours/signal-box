// The railway a run is on, read from its timetable's file, and what every member is set up with.
import { readFileSync } from 'node:fs';
import {
  DEFAULT_WAKE_MS,
  loadLayout,
  loadTimetable,
  type Layout,
  type RailwayConfig,
  type TimetablePlan,
} from 'signal-box';

export interface RailwayFiles {
  readonly layout: Layout;
  readonly timetable: TimetablePlan;
}

const read = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`../${path}.json`, import.meta.url), 'utf8'));

/** A timetable by its file's name in `timetables/`, and the layout it runs on. */
export function readRailway(name: string): RailwayFiles {
  const timetable = read(`timetables/${name}`);
  const { layout: id } = timetable as { layout: string };
  const layout = loadLayout(read(`layouts/${id}`));
  return { layout, timetable: loadTimetable(timetable, layout) };
}

/** What every member is set up with, as `createNetwork` and the hunt have it: the defaults. */
export function configOf({ layout, timetable }: RailwayFiles, holdMs: number): RailwayConfig {
  return { layout, timetable, holdMs, wakeMs: DEFAULT_WAKE_MS };
}
