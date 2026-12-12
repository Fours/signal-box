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

/** Where an end of authority is on the drawing: at its signal, or at the joint at the edge. */
export function endAt(layout: Layout, end: AuthorityEnd): Point | null {
  const id = 'signal' in end ? end.signal : 'boundary' in end ? end.boundary : null;
  if (id === null) {
    const joint = 'joint' in end ? end.joint : '';
    return layout.joints.find((j) => j.id === joint)?.at ?? null;
  }
  const signal = layout.signals.find((s) => s.id === id);
  if (signal === undefined) return null;
  return layout.joints.find((j) => j.id === signal.end)?.at ?? null;
}
