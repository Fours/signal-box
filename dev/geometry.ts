// Where things go on the drawing: a layout's coordinates are grid units, drawn as they are, with
// y growing downwards.
import type { JointId, Layout, Section, Signal } from 'signal-box';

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
 * Where to draw a signal: just short of the joint it stands at, to the left of the track as a
 * train approaching it sees it.
 */
export function signalAt(layout: Layout, signal: Signal): Point {
  const section = layout.sections.find((s) => s.id === signal.section);
  if (section === undefined) return [0, 0];
  const [end, next] = pathFrom(section, signal.end);
  if (end === undefined || next === undefined) return [0, 0];
  const back = towards(end, next, 0.45);
  const dx = next[0] - end[0];
  const dy = next[1] - end[1];
  const length = Math.hypot(dx, dy) || 1;
  // Facing the signal, a train comes from `next` towards `end`; its left is this side.
  return [back[0] - (dy / length) * 0.35, back[1] + (dx / length) * 0.35];
}
