// Where a train is on the boards (milestone 6, "Placing a train", decision 0029): its sections, in
// order from tail to head, each mapped onto its 3D path by fraction, so a point 100 m into a 400 m
// section is a quarter of the way along its path. A distance along the train's track, in metres or
// in the board's units, goes on past either end of it at the end section's scale, so a train
// running in through a portal, or out through one, has the part of it beyond the portal off the
// board, never squashed onto it.
import type {
  AreaId,
  BoardPoint,
  BoardTrack,
  Direction,
  JointId,
  SceneTrack,
  SectionId,
  SectionTrack,
} from 'signal-box';

/** A section's track, and the board it's on. */
export interface Placed {
  readonly area: AreaId;
  readonly track: SectionTrack;
}

/** Every section's track on the boards, by id. */
export type Sections = ReadonlyMap<SectionId, Placed>;

/** The sections of a whole scene, by id. */
export function sectionsOf(scene: SceneTrack): Sections {
  return new Map(
    scene.boards.flatMap((b: BoardTrack) =>
      b.sections.map((s) => [s.id, { area: b.area, track: s }]),
    ),
  );
}

/** A point on a board, and the bearing, in degrees, of the way the train runs there. */
export interface Spot {
  readonly area: AreaId;
  readonly section: SectionId;
  readonly at: BoardPoint;
  readonly heading: number;
}

/** A section of a train's track: where it starts, in metres and in units, and the way it's run. */
interface Leg {
  readonly placed: Placed;
  readonly from: JointId;
  readonly startM: number;
  readonly startU: number;
}

/** A train's track, its sections from tail to head, run the way the train runs. */
export interface Route {
  readonly legs: readonly Leg[];
  readonly metres: number;
  readonly units: number;
}

const other = (s: SectionTrack, joint: JointId): JointId =>
  s.ends[0] === joint ? s.ends[1] : s.ends[0];

/**
 * The track of a train on `sections`, from tail to head, with its head running `direction` along
 * the last: each section before it is run toward the joint it shares with the next. Null if a
 * section isn't on any board, or two in a row don't meet at a joint.
 */
export function routeOf(
  all: Sections,
  sections: readonly SectionId[],
  direction: Direction,
): Route | null {
  const placed = sections.map((id) => all.get(id));
  if (placed.length === 0 || placed.some((p) => p === undefined)) return null;
  const tracks = placed as Placed[];
  const froms: JointId[] = [];
  for (const [i, p] of tracks.entries()) {
    const next = tracks[i + 1];
    if (next === undefined) {
      froms.push(direction === 'up' ? p.track.ends[0] : p.track.ends[1]);
      break;
    }
    const exit = p.track.ends.find((j) => next.track.ends.includes(j));
    if (exit === undefined) return null;
    froms.push(other(p.track, exit));
  }
  const legs: Leg[] = [];
  let m = 0;
  let u = 0;
  for (const [i, p] of tracks.entries()) {
    legs.push({ placed: p, from: froms[i] as JointId, startM: m, startU: u });
    m += p.track.metres;
    u += p.track.length;
  }
  return { legs, metres: m, units: u };
}

/**
 * The leg a distance falls in, by `start` and `size`: the first or last for one beyond the ends.
 * A distance at a joint is in the section that runs up to it, so a head at the end of its section
 * is drawn in it, as the plant has it.
 */
function legAt(route: Route, d: number, start: (l: Leg) => number, size: (l: Leg) => number): Leg {
  const { legs } = route;
  for (const l of legs) if (d <= start(l) + size(l)) return l;
  return legs.at(-1) as Leg;
}

/** A distance along the route in metres, in units: section by section, at each one's scale. */
export function unitsAt(route: Route, metres: number): number {
  const l = legAt(
    route,
    metres,
    (x) => x.startM,
    (x) => x.placed.track.metres,
  );
  const t = l.placed.track;
  return l.startU + ((metres - l.startM) / t.metres) * t.length;
}

/** The point `along` the samples, by fraction of their length, from their first. */
function sampleAt(samples: readonly BoardPoint[], fraction: number): BoardPoint {
  const last = samples.length - 1;
  const f = Math.min(Math.max(fraction, 0), 1) * last;
  const i = Math.min(Math.floor(f), Math.max(0, last - 1));
  const a = samples[i] as BoardPoint;
  const b = samples[Math.min(i + 1, last)] as BoardPoint;
  const k = f - i;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/** The bearing, in degrees, from `a` to `b` on a board: 0 toward −y, 90 toward +x. */
export function bearing(a: BoardPoint, b: BoardPoint): number {
  const deg = (Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** How far along a sample index runs, in one sample's spacing, around a point. */
const TANGENT = 0.6;

/**
 * Where a distance along the route, in units, is on its board, and which way the train runs
 * there. A distance beyond either end goes on straight from it, along the end's heading.
 */
export function spotAt(route: Route, units: number): Spot {
  const l = legAt(
    route,
    units,
    (x) => x.startU,
    (x) => x.placed.track.length,
  );
  const t = l.placed.track;
  const forward = t.ends[0] === l.from;
  const local = units - l.startU;
  const within = Math.min(Math.max(local, 0), t.length);
  const toFraction = (u: number) => (forward ? u / t.length : 1 - u / t.length);
  const step = TANGENT * (t.length / Math.max(1, t.samples.length - 1));
  const p0 = sampleAt(t.samples, toFraction(Math.max(0, within - step)));
  const p1 = sampleAt(t.samples, toFraction(Math.min(t.length, within + step)));
  const heading = bearing(p0, p1);
  const here = sampleAt(t.samples, toFraction(within));
  const over = local - within;
  const r = (heading * Math.PI) / 180;
  const at: BoardPoint =
    over === 0 ? here : [here[0] + Math.sin(r) * over, here[1] - Math.cos(r) * over];
  return { area: l.placed.area, section: t.id, at, heading };
}

/** Whether a distance in units is on the route's track, not beyond either end. */
export function onRoute(route: Route, units: number): boolean {
  return units >= 0 && units <= route.units;
}

/** The point `offset` metres along a section from its first end. */
export function pointIn(placed: Placed, offset: number): BoardPoint {
  return sampleAt(placed.track.samples, offset / placed.track.metres);
}
