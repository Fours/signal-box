// Where things go on the drawing: a layout's coordinates are grid units, drawn as they are, with
// y growing downwards.
import type {
  AuthorityEnd,
  Direction,
  JointId,
  Layout,
  Section,
  SectionId,
  Signal,
} from 'signal-box';

export type Point = readonly [number, number];

/** The drawing's bounds, with a margin, as an SVG viewBox. */
export function viewBox(layout: Layout, margin = 1): string {
  const points: Point[] = [
    ...layout.joints.map((j) => j.at),
    ...layout.sections.flatMap((s) => s.path),
  ];
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const minX = Math.min(...xs) - margin;
  const minY = Math.min(...ys) - margin;
  return `${String(minX)} ${String(minY)} ${String(Math.max(...xs) + margin - minX)} ${String(Math.max(...ys) + margin - minY)}`;
}

/** A section's path, starting at `joint`, which must be one of its ends. */
export function pathFrom(section: Section, joint: JointId): readonly Point[] {
  return section.ends[0] === joint ? section.path : [...section.path].reverse();
}

/** The point `distance` along from `a` towards `b`, or `b` if it's nearer. */
export function towards(a: Point, b: Point, distance: number): Point {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (length <= distance || length === 0) return b;
  return [a[0] + (dx / length) * distance, a[1] + (dy / length) * distance];
}

/**
 * The way from the track to a signal's side of it, as a unit vector: to the left of the track as a
 * train approaching the signal sees it.
 */
export function signalSide(layout: Layout, signal: Signal): Point {
  const section = layout.sections.find((s) => s.id === signal.section);
  if (section === undefined) return [0, -1];
  const [end, next] = pathFrom(section, signal.end);
  if (end === undefined || next === undefined) return [0, -1];
  const dx = next[0] - end[0];
  const dy = next[1] - end[1];
  const length = Math.hypot(dx, dy) || 1;
  // Facing the signal, a train comes from `next` towards `end`; its left is this side.
  return [-dy / length, dx / length];
}

/**
 * Where to draw a signal: just short of the joint it stands at, to the left of the track as a
 * train approaching it sees it, `apart` grid units from the track.
 */
export function signalAt(layout: Layout, signal: Signal, apart = 0.35): Point {
  const section = layout.sections.find((s) => s.id === signal.section);
  if (section === undefined) return [0, 0];
  const [end, next] = pathFrom(section, signal.end);
  if (end === undefined || next === undefined) return [0, 0];
  const back = towards(end, next, 0.45);
  const [sx, sy] = signalSide(layout, signal);
  return [back[0] + sx * apart, back[1] + sy * apart];
}

/** The point `fraction` of the way along a path, by length. */
export function along(path: readonly Point[], fraction: number): Point {
  const lengths = path.slice(1).map((p, i) => {
    const q = path[i] ?? p;
    return Math.hypot(p[0] - q[0], p[1] - q[1]);
  });
  let left = Math.min(Math.max(fraction, 0), 1) * lengths.reduce((a, b) => a + b, 0);
  for (const [i, length] of lengths.entries()) {
    const a = path[i];
    const b = path[i + 1];
    if (a === undefined || b === undefined) break;
    if (left <= length || i === lengths.length - 1) return towards(a, b, left);
    left -= length;
  }
  return path[0] ?? [0, 0];
}

/** Where a train's head is on the drawing, from the plant's truth, or null if it's off it. */
export function headAt(
  layout: Layout,
  head: { readonly section: SectionId; readonly direction: Direction } | undefined,
  offset: number,
): Point | null {
  const section = layout.sections.find((s) => s.id === head?.section);
  if (head === undefined || section === undefined) return null;
  // The offset runs in the train's direction: up from the section's first end, down from its last.
  const from = head.direction === 'up' ? section.ends[0] : section.ends[1];
  return along(pathFrom(section, from), offset / section.length);
}

/** The joint an end of authority is at: its signal's, or the one at the edge. */
function endJoint(layout: Layout, end: AuthorityEnd): JointId | null {
  const id = 'signal' in end ? end.signal : 'boundary' in end ? end.boundary : null;
  if (id === null) return 'joint' in end ? end.joint : null;
  return layout.signals.find((s) => s.id === id)?.end ?? null;
}

/** Where an end of authority is on the drawing: at its signal, or at the joint at the edge. */
export function endAt(layout: Layout, end: AuthorityEnd): Point | null {
  const joint = endJoint(layout, end);
  return layout.joints.find((j) => j.id === joint)?.at ?? null;
}

/** The part of a path beyond the point `fraction` of the way along it, that point first. */
function beyond(path: readonly Point[], fraction: number): Point[] {
  const lengths = path.slice(1).map((p, i) => {
    const q = path[i] ?? p;
    return Math.hypot(p[0] - q[0], p[1] - q[1]);
  });
  const until = Math.min(Math.max(fraction, 0), 1) * lengths.reduce((a, b) => a + b, 0);
  let run = 0;
  const corners = path.slice(1).filter((_, i) => {
    run += lengths[i] ?? 0;
    return run > until + 1e-6;
  });
  return [along(path, fraction), ...corners];
}

/**
 * The line from a train's head to its end of authority (milestone 6, T8). It follows the track, so
 * round a loop it goes the way the train will, as far as the first points: which way they'll lie
 * isn't the train's to know, so from there it goes straight to the end. Null for a head or an end
 * that isn't on the drawing.
 */
export function authorityPath(
  layout: Layout,
  head: { readonly section: SectionId; readonly direction: Direction },
  offset: number,
  end: AuthorityEnd,
): readonly Point[] | null {
  const to = endJoint(layout, end);
  const last = endAt(layout, end);
  let section = layout.sections.find((s) => s.id === head.section);
  if (section === undefined || last === null) return null;
  let from = head.direction === 'up' ? section.ends[0] : section.ends[1];
  const line = beyond(pathFrom(section, from), offset / section.length);
  // Each section once at most, so a loop with no such end on it still ends.
  for (let left = layout.sections.length; left > 0; left -= 1) {
    const joint: JointId = section.ends[0] === from ? section.ends[1] : section.ends[0];
    if (joint === to) return line;
    const here: Section = section;
    const next = layout.sections.filter((s) => s.id !== here.id && s.ends.includes(joint));
    const [only] = next;
    if (only === undefined || next.length > 1) break;
    section = only;
    from = joint;
    line.push(...pathFrom(only, joint).slice(1));
  }
  return [...line, last];
}

/** A place one section's line passes over another's on the drawing, with a bridge between them. */
export interface Overbridge {
  readonly over: SectionId;
  readonly under: SectionId;
  readonly at: Point;
  /** The way the line below runs, as a unit vector. */
  readonly way: Point;
}

/** Where two straight lines cross, inside both, or null. */
function meet([a, b]: readonly [Point, Point], [c, d]: readonly [Point, Point]): Point | null {
  const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
  const [vx, vy] = [d[0] - c[0], d[1] - c[1]];
  const by = ux * vy - uy * vx;
  if (by === 0) return null;
  const t = ((c[0] - a[0]) * vy - (c[1] - a[1]) * vx) / by;
  const u = ((c[0] - a[0]) * uy - (c[1] - a[1]) * ux) / by;
  const inside = (f: number) => f > 1e-6 && f < 1 - 1e-6;
  return inside(t) && inside(u) ? [a[0] + ux * t, a[1] + uy * t] : null;
}

/** A path's straight lines. */
const linesOf = ({ path }: Section): (readonly [Point, Point])[] =>
  path.slice(1).map((p, i) => [path[i] ?? p, p]);

/**
 * Where the panel draws a bridge: where a section the scene raises crosses another's line, and the
 * layout has no crossing of the two.
 */
export function overbridges(layout: Layout): Overbridge[] {
  const raised = layout.sections.filter((s) =>
    layout.scene?.areas[s.area]?.sections?.[s.id]?.via.some((corner) => (corner[3] ?? 0) > 0),
  );
  const flat = (a: SectionId, b: SectionId) =>
    layout.crossings.some((c) => c.sections.includes(a) && c.sections.includes(b));
  return raised.flatMap((over) =>
    layout.sections
      .filter((under) => under.id !== over.id && !flat(over.id, under.id))
      .flatMap((under) =>
        linesOf(under).flatMap((low) =>
          linesOf(over).flatMap((high): Overbridge[] => {
            const at = meet(low, high);
            if (at === null) return [];
            const [ax, ay] = low[0];
            const length = Math.hypot(low[1][0] - ax, low[1][1] - ay);
            const way: Point = [(low[1][0] - ax) / length, (low[1][1] - ay) / length];
            return [{ over: over.id, under: under.id, at, way }];
          }),
        ),
      ),
  );
}
