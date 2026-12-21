// Loading a layout: its shape first, then the checks a shape can't express. Either it loads, or
// it throws one LayoutError with every problem found.
import type { z } from 'zod';
import { fringes, signalAreas } from './areas.js';
import { checkLayout, type LayoutProblem } from './checks.js';
import { conflictTable, deriveRoutes } from './routes.js';
import { checkScene } from './scene.js';
import { layoutSchema } from './schema.js';
import type { Layout, LayoutSpec } from './types.js';

/** A layout that failed its schema or its checks, with every problem found. */
export class LayoutError extends Error {
  override readonly name = 'LayoutError';
  readonly problems: readonly LayoutProblem[];

  constructor(layout: string, problems: readonly LayoutProblem[]) {
    const count = problems.length === 1 ? '1 problem' : `${String(problems.length)} problems`;
    const lines = problems.map((p) => `\n  - ${p.object}: ${p.message}`).join('');
    super(`Layout ${layout} has ${count}:${lines}`);
    this.problems = problems;
  }
}

/**
 * Checks a parsed layout file and returns it as a Layout, with its routes and their conflicts, or
 * throws a LayoutError with every problem found. The checks beyond the schema run once its shape
 * is valid, since they can't follow references through a malformed file. The scene's checks run
 * once those pass, since they lay track over the sections and joints the checks vouch for, and
 * routes are derived once every check passes.
 */
export function loadLayout(json: unknown): Layout {
  const parsed = layoutSchema.safeParse(json);
  if (!parsed.success) {
    throw new LayoutError(
      layoutName(json),
      parsed.error.issues.map((i) => fromIssue(json, i)),
    );
  }
  const spec: LayoutSpec = parsed.data;
  const problems = checkLayout(spec);
  if (problems.length > 0) throw new LayoutError(spec.id, problems);
  const sceneProblems = checkScene(spec);
  if (sceneProblems.length > 0) throw new LayoutError(spec.id, sceneProblems);
  const derived = deriveRoutes(spec);
  if (derived.problems.length > 0) throw new LayoutError(spec.id, derived.problems);
  const areas = signalAreas(spec);
  return {
    ...spec,
    routeTable: derived.routes,
    conflicts: conflictTable(spec.crossings, derived.routes),
    signalAreas: areas,
    fringes: fringes(spec, areas, derived.routes),
  };
}

/** What each list in a layout calls one of its items. */
const KINDS: Readonly<Record<string, string>> = {
  areas: 'area',
  joints: 'joint',
  sections: 'section',
  points: 'points',
  crossings: 'crossing',
  signals: 'signal',
  singleLines: 'single line',
};

/** Names the object a schema issue is about by its id where it has one, as the checks do. */
function fromIssue(json: unknown, issue: z.core.$ZodIssue): LayoutProblem {
  const [list, position, ...rest] = issue.path;
  const item: unknown =
    typeof list === 'string' && typeof position === 'number'
      ? field(field(json, list), position)
      : undefined;
  if (item === undefined || typeof list !== 'string' || typeof position !== 'number') {
    return { object: 'layout', message: withPath(issue.path, issue.message) };
  }
  const id = field(item, 'id');
  const [entrance, exit] = [field(item, 'entrance'), field(item, 'exit')];
  const kind = KINDS[list];
  let object = `${list}[${String(position)}]`;
  if (kind !== undefined && typeof id === 'string') object = `${kind} ${id}`;
  else if (list === 'routes' && typeof entrance === 'string' && typeof exit === 'string') {
    object = `route ${entrance}-${exit}`;
  }
  return { object, message: withPath(rest, issue.message) };
}

function withPath(path: readonly PropertyKey[], message: string): string {
  if (path.length === 0) return message;
  const where = path
    .map((key, i) =>
      typeof key === 'number' ? `[${String(key)}]` : `${i === 0 ? '' : '.'}${String(key)}`,
    )
    .join('');
  return `${where}: ${message}`;
}

function field(value: unknown, key: string | number): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  return (value as Record<string | number, unknown>)[key];
}

function layoutName(json: unknown): string {
  const id = field(json, 'id');
  return typeof id === 'string' ? id : '(no id)';
}
