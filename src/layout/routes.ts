// Routes, overlaps, approaches and the conflict table, derived from the track graph when a layout
// loads (decision 0005), with routes listed by hand where derivation can't decide.
//
// A route stays inside its entrance signal's area. Its approach may run back into a neighbour, and
// its overlap on into one, but an overlap that does may hold no points (decision 0013).
//
// A train in a section moves toward one of its ends. At a plain joint it runs on into the one
// other section there, if any. At points it runs from the toe onto either leg (facing), or from a
// leg onto the toe (trailing), which needs the points lying toward the leg it came from.
import { signalAreas } from './areas.js';
import { routeName, type LayoutProblem } from './checks.js';
import type {
  Layout,
  AreaId,
  Crossing,
  Direction,
  JointId,
  LayoutSpec,
  ListedOverlap,
  ListedRoute,
  Overlap,
  Points,
  PointsId,
  PointsPosition,
  Route,
  RouteId,
  Section,
  SectionId,
  Signal,
  Step,
} from './types.js';

/** The layout's track, indexed for walking. Built from a layout that passed its checks. */
interface Graph {
  readonly spec: LayoutSpec;
  readonly sections: ReadonlyMap<SectionId, Section>;
  readonly signals: ReadonlyMap<string, Signal>;
  readonly byJoint: ReadonlyMap<JointId, readonly Section[]>;
  readonly pointsAt: ReadonlyMap<JointId, Points>;
  /** Signals by where they stand, as `<section>@<joint>`. */
  readonly signalAt: ReadonlyMap<string, Signal>;
  /** The area each signal belongs to, the one it faces into. */
  readonly signalArea: Readonly<Record<string, AreaId>>;
}

/** A way on into the next section, and the points it runs through, if any. */
interface Move {
  readonly section: Section;
  readonly points?: { readonly id: PointsId; readonly position: PointsPosition };
  readonly facing: boolean;
}

/** A route's path before it has its id, overlap and approach. */
interface Path {
  readonly entrance: Signal;
  readonly exit: Signal | null;
  readonly end: JointId;
  readonly steps: readonly Step[];
  readonly points: Readonly<Record<PointsId, PointsPosition>>;
  /** The route's facing points and their positions in order, such as `P1N`. */
  readonly facing: readonly string[];
  readonly listed?: ListedRoute;
}

type Report = (object: string, message: string) => void;

/** Every route of a layout that passed its checks, in id order, or the problems that stop it. */
export function deriveRoutes(spec: LayoutSpec): { routes: Route[]; problems: LayoutProblem[] } {
  const problems: LayoutProblem[] = [];
  const report: Report = (object, message) => {
    if (!problems.some((p) => p.object === object && p.message === message)) {
      problems.push({ object, message });
    }
  };
  const graph = indexGraph(spec);
  const paths = new Map<string, Path>();
  for (const signal of spec.signals) {
    for (const path of derivePaths(graph, signal, report)) paths.set(identity(path), path);
  }
  for (const listed of spec.routes) {
    const path = listedPath(graph, listed, report);
    if (path !== undefined) paths.set(identity(path), path);
  }
  const ids = routeIds([...paths.values()]);
  const routes = [...paths.values()].map((path) => {
    const id = ids.get(path) ?? baseId(path);
    return {
      id,
      entrance: path.entrance.id,
      exit: path.exit?.id ?? null,
      end: path.end,
      steps: path.steps,
      points: path.points,
      overlap: overlapOf(graph, id, path, report),
      approach: path.listed?.approach?.sections ?? deriveApproach(graph, path.entrance),
      listed: path.listed !== undefined,
    };
  });
  routes.sort((a, b) => compareIds(a.id, b.id));
  return { routes, problems };
}

/**
 * For each route, the routes it conflicts with. Two routes conflict if they lock a section in
 * opposite directions, or in the same direction where neither lock is an overlap; if they run
 * over the two sides of one crossing; or if they need a set of points in different positions.
 */
export function conflictTable(
  crossings: readonly Crossing[],
  routes: readonly Route[],
): Record<RouteId, RouteId[]> {
  const table: Record<RouteId, RouteId[]> = {};
  for (const a of routes) {
    table[a.id] = routes.filter((b) => b !== a && routesConflict(crossings, a, b)).map((b) => b.id);
  }
  return table;
}

/** Whether two routes conflict, by the rules of `conflictTable`. */
export function routesConflict(crossings: readonly Crossing[], a: Route, b: Route): boolean {
  const locksA = locksOf(a);
  const locksB = locksOf(b);
  return (
    locksClash(locksA, locksB) || crossingClash(crossings, locksA, locksB) || pointsClash(a, b)
  );
}

/** A section locked both ways, or the same way where neither lock is an overlap. */
function locksClash(locksA: readonly Lock[], locksB: readonly Lock[]): boolean {
  return locksA.some((la) =>
    locksB.some(
      (lb) =>
        la.section === lb.section &&
        (la.direction !== lb.direction || (!la.overlap && !lb.overlap)),
    ),
  );
}

/** The two sides of one crossing, one in each route. */
function crossingClash(
  crossings: readonly Crossing[],
  locksA: readonly Lock[],
  locksB: readonly Lock[],
): boolean {
  const usesA = new Set(locksA.map((l) => l.section));
  const usesB = new Set(locksB.map((l) => l.section));
  return crossings.some(
    ({ sections: [x, y] }) => (usesA.has(x) && usesB.has(y)) || (usesA.has(y) && usesB.has(x)),
  );
}

/** A set of points each route needs in a different position. */
function pointsClash(a: Route, b: Route): boolean {
  const pointsB: Readonly<Record<PointsId, PointsPosition>> = { ...b.points, ...b.overlap?.points };
  return Object.entries({ ...a.points, ...a.overlap?.points }).some(([id, position]) => {
    const other = pointsB[id];
    return other !== undefined && other !== position;
  });
}

interface Lock extends Step {
  readonly overlap: boolean;
}

function locksOf(route: Route): Lock[] {
  return [
    ...route.steps.map((step) => ({ ...step, overlap: false })),
    ...(route.overlap?.steps ?? []).map((step) => ({ ...step, overlap: true })),
  ];
}

function indexGraph(spec: LayoutSpec): Graph {
  const byJoint = new Map<JointId, Section[]>();
  for (const section of spec.sections) {
    for (const end of section.ends) byJoint.set(end, [...(byJoint.get(end) ?? []), section]);
  }
  return {
    spec,
    sections: new Map(spec.sections.map((s) => [s.id, s])),
    signals: new Map(spec.signals.map((s) => [s.id, s])),
    byJoint,
    pointsAt: new Map(spec.points.map((p) => [p.joint, p])),
    signalAt: new Map(spec.signals.map((s) => [`${s.section}@${s.end}`, s])),
    signalArea: signalAreas(spec),
  };
}

/** The ways on from a section through one of its ends. */
function movesFrom(graph: Graph, from: Section, joint: JointId): Move[] {
  const points = graph.pointsAt.get(joint);
  const section = (id: SectionId) => graph.sections.get(id);
  if (points === undefined) {
    return (graph.byJoint.get(joint) ?? [])
      .filter((s) => s.id !== from.id)
      .map((s) => ({ section: s, facing: false }));
  }
  const legs: [SectionId, PointsPosition][] = [
    [points.normal, 'normal'],
    [points.reverse, 'reverse'],
  ];
  const moves: Move[] = [];
  for (const [leg, position] of legs) {
    const onto =
      from.id === points.toe ? section(leg) : from.id === leg ? section(points.toe) : undefined;
    if (onto !== undefined) {
      moves.push({
        section: onto,
        points: { id: points.id, position },
        facing: from.id === points.toe,
      });
    }
  }
  return moves;
}

function otherEnd(section: Section, joint: JointId): JointId {
  return section.ends[0] === joint ? section.ends[1] : section.ends[0];
}

function directionInto(section: Section, joint: JointId): Direction {
  return section.ends[0] === joint ? 'up' : 'down';
}

/** The signal facing a train that has run through a section toward this end, if any. */
function signalAhead(graph: Graph, section: Section, end: JointId): Signal | undefined {
  return graph.signalAt.get(`${section.id}@${end}`);
}

function sectionOf(graph: Graph, signal: Signal): Section {
  const section = graph.sections.get(signal.section);
  if (section === undefined) throw new Error(`Signal ${signal.id} has no section`);
  return section;
}

function areaOf(graph: Graph, signal: Signal): AreaId {
  return graph.signalArea[signal.id] ?? sectionOf(graph, signal).area;
}

/** A path so far, as a route is walked out from its entrance. */
interface Walk {
  readonly steps: readonly Step[];
  readonly points: Readonly<Record<PointsId, PointsPosition>>;
  readonly facing: readonly string[];
}

function extend(walk: Walk, move: Move, joint: JointId): Walk {
  const step = { section: move.section.id, direction: directionInto(move.section, joint) };
  const { points } = move;
  if (points === undefined) return { ...walk, steps: [...walk.steps, step] };
  const token = `${points.id}${points.position === 'normal' ? 'N' : 'R'}`;
  return {
    steps: [...walk.steps, step],
    points: { ...walk.points, [points.id]: points.position },
    facing: move.facing ? [...walk.facing, token] : walk.facing,
  };
}

/**
 * Every route from an entrance signal: each path forward to the next signal facing the same way,
 * trying both legs of facing points, or to the end of the track.
 */
function derivePaths(graph: Graph, entrance: Signal, report: Report): Path[] {
  const start = sectionOf(graph, entrance);
  const area = areaOf(graph, entrance);
  const paths: Path[] = [];
  const object = `signal ${entrance.id}`;
  const walkOn = (from: Section, joint: JointId, walk: Walk) => {
    const moves = movesFrom(graph, from, joint);
    if (moves.length === 0 && walk.steps.length > 0) {
      paths.push({ entrance, exit: null, end: joint, ...walk });
    }
    for (const move of moves) {
      const next = move.section;
      if (next.area !== area) {
        report(
          object,
          `has a route that leaves its area ${area} for area ${next.area}, over section ${next.id}, without reaching a signal`,
        );
      } else if (walk.steps.some((s) => s.section === next.id)) {
        report(
          object,
          `has a route that comes back to section ${next.id} without reaching a signal`,
        );
      } else {
        const far = otherEnd(next, joint);
        const exit = signalAhead(graph, next, far);
        const extended = extend(walk, move, joint);
        if (exit === undefined) walkOn(next, far, extended);
        else paths.push({ entrance, exit, end: far, ...extended });
      }
    }
  };
  walkOn(start, entrance.end, { steps: [], points: {}, facing: [] });
  return paths;
}

/** A route listed by hand as a path, if it's a real one. Reports why if it isn't. */
function listedPath(graph: Graph, listed: ListedRoute, report: Report): Path | undefined {
  const name = routeName(listed);
  const entrance = graph.signals.get(listed.entrance);
  const exit = graph.signals.get(listed.exit);
  if (entrance === undefined || exit === undefined) return undefined;
  const walked = walkListed(
    graph,
    name,
    'route',
    sectionOf(graph, entrance),
    entrance.end,
    listed.sections,
    listed.points,
    report,
  );
  if (walked === undefined) return undefined;
  const { walk, last, end, passed } = walked;
  let real = walked.real;
  const early = passed.slice(0, -1).find((s) => s !== undefined);
  if (early !== undefined) {
    report(name, `passes signal ${early.id} before its exit`);
    real = false;
  }
  if (signalAhead(graph, last, end)?.id !== exit.id) {
    report(name, `ends at the ${end} end of section ${last.id}, not at signal ${exit.id}`);
    real = false;
  }
  return real ? { entrance, exit, end, ...walk, listed } : undefined;
}

interface Walked {
  readonly walk: Walk;
  readonly last: Section;
  readonly end: JointId;
  /** The signal facing the train at the far end of each section, if any. */
  readonly passed: readonly (Signal | undefined)[];
  readonly real: boolean;
}

/** How a problem with a listed route, or with its overlap, says what's wrong. */
const PHRASES = {
  route: { sections: 'runs over', points: '' },
  overlap: { sections: 'has in its overlap', points: ' for its overlap' },
} as const;

/**
 * Walks a listed run of sections from a section's end, checking each follows on from the one
 * before, and that the points it passes are exactly those listed, in the positions listed.
 */
function walkListed(
  graph: Graph,
  name: string,
  part: keyof typeof PHRASES,
  start: Section,
  startEnd: JointId,
  sections: readonly SectionId[],
  listedPoints: Readonly<Record<PointsId, PointsPosition>>,
  report: Report,
): Walked | undefined {
  let walk: Walk = { steps: [], points: {}, facing: [] };
  let [from, joint, real] = [start, startEnd, true];
  const passed: (Signal | undefined)[] = [];
  const phrases = PHRASES[part];
  for (const id of sections) {
    const move = movesFrom(graph, from, joint).find((m) => m.section.id === id);
    if (move === undefined) {
      const after =
        walk.steps.length === 0 ? `the ${joint} end of section ${from.id}` : `section ${from.id}`;
      report(name, `${phrases.sections} section ${id}, which doesn't follow on from ${after}`);
      return undefined;
    }
    const wanted = move.points === undefined ? undefined : listedPoints[move.points.id];
    if (move.points !== undefined && wanted !== move.points.position) {
      const lists = wanted === undefined ? "doesn't list them" : `lists them ${wanted}`;
      const needs = `needs points ${move.points.id} ${move.points.position}${phrases.points}`;
      report(name, `${needs}, but ${lists}`);
      real = false;
    }
    walk = extend(walk, move, joint);
    [from, joint] = [move.section, otherEnd(move.section, joint)];
    passed.push(signalAhead(graph, from, joint));
  }
  for (const id of Object.keys(listedPoints)) {
    if (!(id in walk.points)) {
      report(name, `lists points ${id}${phrases.points}, which it doesn't pass`);
      real = false;
    }
  }
  return { walk, last: from, end: joint, passed, real };
}

/** A route's overlap: listed by hand, or derived past its exit signal. None to the buffers. */
function overlapOf(graph: Graph, id: RouteId, path: Path, report: Report): Overlap | null {
  const exit = path.exit;
  if (exit === null) return null;
  const listed = path.listed?.overlap;
  const overlap =
    listed === undefined
      ? deriveOverlap(graph, id, sectionOf(graph, exit), path.end, report)
      : listedOverlap(graph, path, exit, listed, report);
  if (overlap === null) return null;
  return plainAcrossBoundary(graph, id, areaOf(graph, path.entrance), overlap, report);
}

/**
 * An overlap that runs into another area, as a boundary route's does, holds no points: the
 * neighbour locks it by consent, and boundaries go on plain line. Reports it and drops the
 * overlap if not.
 */
function plainAcrossBoundary(
  graph: Graph,
  id: RouteId,
  area: AreaId,
  overlap: Overlap,
  report: Report,
): Overlap | null {
  const into = overlap.steps
    .map((step) => graph.sections.get(step.section)?.area)
    .find((other) => other !== undefined && other !== area);
  const points = Object.keys(overlap.points);
  if (into === undefined || points.length === 0) return overlap;
  report(
    `route ${id}`,
    `has an overlap into area ${into} that holds points ${points.join(', ')}, but an overlap across a boundary must be on plain line`,
  );
  return null;
}

function listedOverlap(
  graph: Graph,
  path: Path,
  exit: Signal,
  listed: ListedOverlap,
  report: Report,
): Overlap | null {
  const name = routeName({ entrance: path.entrance.id, exit: exit.id });
  const points = listed.points ?? {};
  const walked = walkListed(
    graph,
    name,
    'overlap',
    sectionOf(graph, exit),
    path.end,
    listed.sections,
    points,
    report,
  );
  return walked === undefined ? null : { steps: walked.walk.steps, points: walked.walk.points };
}

/**
 * Whole sections past the exit signal until the layout's overlap length is reached, setting
 * trailing points. Facing points stop it with a problem, since it can't choose a leg.
 */
function deriveOverlap(
  graph: Graph,
  id: RouteId,
  exitSection: Section,
  end: JointId,
  report: Report,
): Overlap | null {
  let walk: Walk = { steps: [], points: {}, facing: [] };
  let [from, joint, length] = [exitSection, end, 0];
  while (length < graph.spec.overlap) {
    const moves = movesFrom(graph, from, joint);
    const [move] = moves;
    if (move === undefined) break;
    if (moves.length > 1) {
      const points = graph.pointsAt.get(joint)?.id ?? joint;
      report(
        `route ${id}`,
        `has an overlap through facing points ${points}, so it must be listed by hand`,
      );
      return null;
    }
    if (walk.steps.some((s) => s.section === move.section.id)) break;
    walk = extend(walk, move, joint);
    [from, joint, length] = [
      move.section,
      otherEnd(move.section, joint),
      length + move.section.length,
    ];
  }
  return { steps: walk.steps, points: walk.points };
}

/**
 * Whole sections back from the entrance signal, along every branch behind it, until each branch
 * reaches the layout's approach length. Nearest first, the normal leg before the reverse.
 */
function deriveApproach(graph: Graph, entrance: Signal): SectionId[] {
  const start = sectionOf(graph, entrance);
  const approach: SectionId[] = [];
  // Runs back across boundaries as it needs: a neighbour's sections are this area's fringe.
  const walkBack = (
    section: Section,
    back: JointId,
    length: number,
    seen: readonly SectionId[],
  ) => {
    if (!approach.includes(section.id)) approach.push(section.id);
    if (length >= graph.spec.approach) return;
    for (const { section: next } of movesFrom(graph, section, back)) {
      if (!seen.includes(next.id)) {
        walkBack(next, otherEnd(next, back), length + next.length, [...seen, next.id]);
      }
    }
  };
  walkBack(start, otherEnd(start, entrance.end), start.length, [start.id]);
  return approach;
}

/** What makes two paths the same route: their ends and their facing points. */
function identity(path: Path): string {
  return [baseId(path), ...path.facing].join('/');
}

function baseId(path: Path): RouteId {
  return `${path.entrance.id}-${path.exit?.id ?? path.end}`;
}

/** Each path's id: its base, with its facing points added where two paths share that base. */
function routeIds(paths: readonly Path[]): Map<Path, RouteId> {
  const count = new Map<RouteId, number>();
  for (const path of paths) count.set(baseId(path), (count.get(baseId(path)) ?? 0) + 1);
  return new Map(
    paths.map((path) => [path, (count.get(baseId(path)) ?? 0) > 1 ? identity(path) : baseId(path)]),
  );
}

/** Orders ids so `S2` comes before `S10`. */
function compareIds(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

/**
 * The length of the layout's shortest overlap, in metres, whole sections summed: how much further
 * than it should a train may need to stop, braking late, and still be protected wherever an overlap
 * is held (decision 0011). Infinite if no route has one.
 */
export function shortestOverlap(layout: Layout): number {
  const lengths = new Map(layout.sections.map((s) => [s.id, s.length]));
  let shortest = Infinity;
  for (const route of layout.routeTable) {
    if (route.overlap === null) continue;
    const length = route.overlap.steps.reduce((sum, s) => sum + (lengths.get(s.section) ?? 0), 0);
    shortest = Math.min(shortest, length);
  }
  return shortest;
}
