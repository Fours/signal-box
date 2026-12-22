// What the pointer is on (milestone 6, T6), worked out from where the adapter put things rather
// than by testing a ray against the board's two million triangles. Everything that can be picked
// is a line with a thickness: a car lies along its track, something on the line lies across it, a
// signal stands at its mast, and a set of points is a short line across its joint. The ray picks the
// one it passes closest to, a train first, then something on the line, a signal, then points, with a few pixels to spare however far off the camera is.
import type { BoardTrack, PointsId, SectionId, SignalId, TrainId } from 'signal-box';
import type { SceneValues } from './scene.ts';

/** A point in the scene: across the board, up, and down the board. */
export type Point3 = readonly [x: number, up: number, y: number];

/** The pointer's ray, from the camera, and how far a few pixels spread by one unit along it. */
export interface Ray {
  readonly from: Point3;
  /** Of length 1. */
  readonly toward: Point3;
  readonly spread: number;
}

export type Picked =
  | { readonly kind: 'train'; readonly id: TrainId }
  /** Something on the line, by the section it's on. */
  | { readonly kind: 'obstruction'; readonly id: SectionId }
  | { readonly kind: 'signal'; readonly id: SignalId }
  | { readonly kind: 'points'; readonly id: PointsId };

/** A thing to pick: a line from `a` to `b`, `r` thick. */
interface Line {
  readonly picked: Picked;
  readonly a: Point3;
  readonly b: Point3;
  readonly r: number;
}

/** A car's middle height and half its width, a fallen tree's reach across the track, a signal's height, and
    a points' reach. */
const CAR = { up: 1.3, r: 0.95 } as const;
const FALLEN = { up: 0.8, half: 1.9, r: 0.7 } as const;
const SIGNAL = { top: 2.8, r: 0.3 } as const;
const POINTS = { up: 0.35, r: 1.3 } as const;

const sub = (a: Point3, b: Point3): Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point3, b: Point3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const on = (p: Point3, d: Point3, t: number): Point3 => [
  p[0] + d[0] * t,
  p[1] + d[1] * t,
  p[2] + d[2] * t,
];

/** How near a ray passes to a line from `a` to `b`, and how far along the ray that is. */
export function nearest(ray: Ray, a: Point3, b: Point3): { gap: number; along: number } {
  const u = sub(b, a);
  const w = sub(a, ray.from);
  const uu = dot(u, u);
  const uv = dot(u, ray.toward);
  const uw = dot(u, w);
  const vw = dot(ray.toward, w);
  const den = uu - uv * uv;
  // Held to the line's ends, then the ray's nearest point to that point of the line.
  const s = den < 1e-9 ? 0 : Math.min(1, Math.max(0, (uv * vw - uw) / den));
  const p = on(a, u, s);
  const along = Math.max(0, dot(sub(p, ray.from), ray.toward));
  const d = sub(p, on(ray.from, ray.toward, along));
  return { gap: Math.sqrt(dot(d, d)), along };
}

function linesOn(board: BoardTrack, values: SceneValues): Line[][] {
  const cars = values.trains.flatMap((t) =>
    t.cars
      .filter((c) => c.area === board.area)
      .map((c): Line => {
        const r = (c.heading * Math.PI) / 180;
        const half = Math.max(0, c.length / 2 - CAR.r / 2);
        const [dx, dy] = [Math.sin(r) * half, -Math.cos(r) * half];
        const [up, rise] = [CAR.up + c.up, Math.sin((c.pitch * Math.PI) / 180) * half];
        return {
          picked: { kind: 'train', id: t.id },
          a: [c.at[0] - dx, up - rise, c.at[1] - dy],
          b: [c.at[0] + dx, up + rise, c.at[1] + dy],
          r: CAR.r,
        };
      }),
  );
  const fallen = values.obstructions
    .filter((o) => o.area === board.area)
    .map((o): Line => {
      const r = ((o.heading + 90) * Math.PI) / 180;
      const [dx, dy] = [Math.sin(r) * FALLEN.half, -Math.cos(r) * FALLEN.half];
      return {
        picked: { kind: 'obstruction', id: o.section },
        a: [o.at[0] - dx, FALLEN.up + o.up, o.at[1] - dy],
        b: [o.at[0] + dx, FALLEN.up + o.up, o.at[1] + dy],
        r: FALLEN.r,
      };
    });
  const signals = board.signals.map((s): Line => ({
    picked: { kind: 'signal', id: s.id },
    a: [s.at[0], 0, s.at[1]],
    b: [s.at[0], SIGNAL.top, s.at[1]],
    r: SIGNAL.r,
  }));
  const points = board.points.map((p): Line => {
    const at: Point3 = [p.at[0], POINTS.up, p.at[1]];
    return { picked: { kind: 'points', id: p.id }, a: at, b: at, r: POINTS.r };
  });
  return [cars, fallen, signals, points];
}

/** What `ray` points at on a board, or null for nothing worth a word. */
export function pickOn(board: BoardTrack, values: SceneValues, ray: Ray): Picked | null {
  for (const lines of linesOn(board, values)) {
    let best: { readonly picked: Picked; readonly off: number; readonly along: number } | null =
      null;
    for (const line of lines) {
      const { gap, along } = nearest(ray, line.a, line.b);
      const off = Math.max(0, gap - line.r);
      if (off > ray.spread * along) continue;
      if (best === null || off < best.off || (off === best.off && along < best.along)) {
        best = { picked: line.picked, off, along };
      }
    }
    if (best !== null) return best.picked;
  }
  return null;
}
