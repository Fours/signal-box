// The built-in layouts and timetables, loaded and checked as the app loads them (decision 0005). A
// layout whose only problems are its scene's loads without its scene block here, which is kept
// as a draft for the scene plan to draw and list the problems of, while it's being laid out.
import {
  loadLayout,
  loadTimetable,
  type Layout,
  type SceneSpec,
  type TimetablePlan,
} from 'signal-box';

const files = import.meta.glob<unknown>(['../layouts/*.json', '!../layouts/layout.schema.json'], {
  eager: true,
  import: 'default',
});

const scenes = new Map<string, SceneSpec>();

/** A layout, loaded, or loaded without its scene block if that's all that's wrong with it. */
function load(json: unknown): Layout {
  try {
    return loadLayout(json);
  } catch (error) {
    const { scene, ...rest } = json as { scene?: SceneSpec };
    if (scene === undefined) throw error;
    const layout = loadLayout(rest);
    scenes.set(layout.id, scene);
    return layout;
  }
}

export const layouts: readonly Layout[] = Object.values(files).map(load);

/** The scene blocks the layouts failed their scene's checks with, by layout. */
export const drafts: ReadonlyMap<string, SceneSpec> = scenes;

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
