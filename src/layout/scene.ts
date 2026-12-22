// The 3D close-up's track, from a layout's `scene` block (decision 0028). Each area is a board of its
// own, and each section's track runs on it from its first joint to its second, through its corners,
// each rounded with a tangent arc, as Little Railway's are. A section with no corners is a straight,
// or one curve where its joints' headings differ.
//
// The checks here refuse a board a train couldn't be drawn on: one that leaves a section or a joint
// out, or places what isn't the area's; track that kinks at a joint, points whose legs don't run
// as a turnout's do, a section much longer or shorter than its metres at the board's scale, a bridge
// too steep or too low over the track it crosses, track off the board or crowding other track, and the ends of the track anywhere but square to the
// board's edge, where a portal stands. The page never runs this: the worker samples the track and
// sends it in `ready`, a plain value (milestone 6, "Repo shape").
import type { LayoutProblem } from './checks.js';
import type {
  AreaId,
  BoardPoint,
  CrossingId,
  JointId,
  Layout,
  LayoutSpec,
  PointsId,
  SceneArea,
  SceneCorner,
  SceneJoint,
  Section,
  SectionId,
  SignalId,
} from './types.js';

/** How far, in degrees, a section may leave a joint off the joint's heading. */
export const HEADING_TOLERANCE = 1;
/** How far, in degrees, a turnout's reverse leg may leave its joint off the joint's heading. */
export const TURNOUT_ANGLE = 12;
/** How far the normal leg runs straight from a turnout's joint, in the scene's units. */
export const TURNOUT_LENGTH = 5;
/** How far a section's track on its board may be from its metres at the board's scale. */
export const LENGTH_TOLERANCE = 0.15;
/** How close two tracks may come, centre to centre, in the scene's units: their sleepers, 1.72, and a gap. */
export const TRACK_WIDTH = 2;
/**
 * How much higher one track must be than another to pass over it, in the scene's units: a train,
 * 1.92 of them tall, and a bridge's deck.
 */
export const BRIDGE_CLEARANCE = 3;
/** The steepest a section's track may climb: a toy's gradient, a little over Little Railway's. */
export const MAX_GRADIENT = 0.4;
/** How far apart a section's track is sampled, at most, in the scene's units. */
export const SAMPLE_STEP = 0.5;
/** How far a signal stands back from its joint, and out to the driver's side, in units. */
export const SIGNAL_PLACE = { back: 0.8, out: 1.7 } as const;

/** How far from the edge of the board the end of the track may sit, in units. */
const EDGE_TOLERANCE = 0.01;
/**
 * How far along each other two sections may run closer than a track's width from where they meet,
 * at a joint or a crossing, before they're too close: room for a turnout's legs to part.
 */
const CONTACT = 25;
const DEG = Math.PI / 180;
/** How far a corner's arc may overrun its room, in units, since corners are given to three places. */
const ROOM_TOLERANCE = 0.01;

/** The end of the track on a board: a portal where it leaves the board, or a buffer stop. */
export interface TrackEnd {
  readonly kind: 'portal' | 'buffers';
  /** The bearing, in degrees, from the track out through its end. */
  readonly facing: number;
  /** For a portal, the area whose board the track runs on to, or null where it leaves the railway. */
  readonly leadsTo: AreaId | null;
}

/** A joint on a board. */
export interface JointTrack {
  readonly id: JointId;
  readonly at: BoardPoint;
  /** Its heading, in degrees, as the layout gives it. */
  readonly heading: number;
  readonly end: TrackEnd | null;
}

/** A section's track on its board, sampled from `ends[0]` to `ends[1]`. */
export interface SectionTrack {
  readonly id: SectionId;
  readonly ends: readonly [JointId, JointId];
  /** Its length in metres, as the plant has it. */
  readonly metres: number;
  /** Its length on the board, in the scene's units. */
  readonly length: number;
  /** Points along it, evenly spaced by distance, the first at `ends[0]` and the last at `ends[1]`. */
  readonly samples: readonly BoardPoint[];
  /**
   * How high the track is over the board at each sample, in the scene's units, for a section with
   * a bridge. Absent, it's on the board all the way.
   */
  readonly heights?: readonly number[];
}

/** A set of points on a board. */
export interface PointsTrack {
  readonly id: PointsId;
  readonly joint: JointId;
  readonly at: BoardPoint;
  readonly toe: SectionId;
  readonly normal: SectionId;
  readonly reverse: SectionId;
  /** The bearing, in degrees, its legs leave the joint along: the normal leg's. */
  readonly legs: number;
  /** Which side of the normal leg the reverse leg leaves on, looking from the toe. */
  readonly side: 'left' | 'right';
}

/** A crossing on a board: where its two sections' tracks cross, and at what angle. */
export interface CrossingTrack {
  readonly id: CrossingId;
  readonly sections: readonly [SectionId, SectionId];
  readonly at: BoardPoint;
  /** The angle between the two tracks, in degrees, from 0 to 90. */
  readonly angle: number;
}

/** A signal on a board, beside its section's track on the driver's side. */
export interface SignalTrack {
  readonly id: SignalId;
  readonly section: SectionId;
  readonly end: JointId;
  /** Where its mast stands. */
  readonly at: BoardPoint;
  /** The bearing, in degrees, its lamp faces: toward the trains it signals. */
  readonly facing: number;
}

/** One area's board, with its track sampled. */
export interface BoardTrack {
  readonly area: AreaId;
  readonly board: readonly [width: number, depth: number];
  readonly seed: number;
  /** The area's sections, in layout order. */
  readonly sections: readonly SectionTrack[];
  readonly joints: readonly JointTrack[];
  readonly points: readonly PointsTrack[];
  readonly crossings: readonly CrossingTrack[];
  /** The signals that stand in the area's sections. */
  readonly signals: readonly SignalTrack[];
}

/** The scene's track for a whole layout: a board per area, in layout order. */
export interface SceneTrack {
  readonly metresPerUnit: number;
  readonly boards: readonly BoardTrack[];
}

type Report = (object: string, message: string) => void;
type Vec = readonly [number, number];

/** A straight or an arc of a section's path. Bearings are in radians. */
type Piece =
  | { readonly kind: 'line'; readonly from: Vec; readonly bearing: number; readonly length: number }
  | {
      readonly kind: 'arc';
      readonly from: Vec;
      readonly bearing: number;
      readonly radius: number;
      /** Signed: positive turns right, clockwise seen from above. */
      readonly turn: number;
      readonly length: number;
    };

/** A section's path: its pieces end to end, and how long they are in all. */
interface Path {
  readonly pieces: readonly Piece[];
  readonly length: number;
  /** Where along it, in units, its height is given, in order: 0 at both ends. Empty if it's flat. */
  readonly rises: readonly Rise[];
}

interface Rise {
  readonly s: number;
  readonly height: number;
}

/** Every problem with a layout's scene block, if it has one. Empty when it passes. */
export function checkScene(spec: LayoutSpec): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  planScene(spec, (object, message) => {
    problems.push({ object, message });
  });
  return problems;
}

/**
 * The scene's track for a layout as far as it can be laid, with every problem found, for the dev
 * view to draw a board while it's being laid out. A board leaves out any section it can't lay.
 */
export function layScene(spec: LayoutSpec): {
  readonly track: SceneTrack | null;
  readonly problems: readonly LayoutProblem[];
} {
  const problems: LayoutProblem[] = [];
  const track = planScene(spec, (object, message) => {
    problems.push({ object, message });
  });
  return { track, problems };
}

/**
 * The scene's track for a loaded layout, or null if it has no scene block. A loaded layout has
 * passed its checks, so this throws only if it's handed one that hasn't.
 */
export function sceneTrack(layout: Layout): SceneTrack | null {
  const problems = checkScene(layout);
  const first = problems[0];
  if (first !== undefined) {
    throw new Error(`Layout ${layout.id}'s scene has problems: ${first.object}: ${first.message}`);
  }
  return planScene(layout, () => {});
}

function planScene(spec: LayoutSpec, report: Report): SceneTrack | null {
  const scene = spec.scene;
  if (scene === undefined) return null;
  const areaIds = new Set(spec.areas.map((a) => a.id));
  for (const id of Object.keys(scene.areas)) {
    if (!areaIds.has(id)) report(`area ${id}`, "has a board in the scene, but isn't an area");
  }
  const boards: BoardTrack[] = [];
  for (const area of spec.areas) {
    const board = scene.areas[area.id];
    if (board === undefined) {
      report(`area ${area.id}`, 'has no board in the scene, but every area needs one');
      continue;
    }
    boards.push(planBoard(spec, scene.metresPerUnit, area.id, board, report));
  }
  return { metresPerUnit: scene.metresPerUnit, boards };
}

/** What a board's checks and sampling share about one section's track. */
interface Laid {
  readonly section: Section;
  readonly path: Path;
  readonly samples: Vec[];
  /** The height at each sample. */
  readonly heights: number[];
}

function planBoard(
  spec: LayoutSpec,
  metresPerUnit: number,
  area: AreaId,
  board: SceneArea,
  report: Report,
): BoardTrack {
  const sections = spec.sections.filter((s) => s.area === area);
  checkPlaced(sections, area, board, report);
  const laid = laySections(sections, metresPerUnit, area, board, report);
  const joints = checkJoints(spec, area, board, sections, laid, report);
  const crossings = checkCrossings(spec, area, laid, report);
  checkClearance(area, laid, crossings, report);

  return {
    area,
    board: board.board,
    seed: board.seed,
    sections: [...laid.values()].map(({ section, path, samples, heights }) => ({
      id: section.id,
      ends: section.ends,
      metres: section.length,
      length: round(path.length),
      samples: samples.map(([x, y]) => [round(x), round(y)] as const),
      ...(path.rises.length === 0 ? {} : { heights: heights.map(round) }),
    })),
    joints,
    points: pointsOn(spec, laid, board),
    crossings,
    signals: signalsOn(spec, laid),
  };
}

/** Every joint an area's sections meet is placed on its board, and nothing else is. */
function checkPlaced(
  sections: readonly Section[],
  area: AreaId,
  board: SceneArea,
  report: Report,
): void {
  const where = `on ${area}'s board`;
  const own = new Set(sections.map((s) => s.id));
  const jointIds = new Set(sections.flatMap((s) => s.ends));
  for (const id of jointIds) {
    if (board.joints[id] === undefined) {
      report(`joint ${id}`, `isn't placed ${where}, but area ${area}'s sections meet it`);
    }
  }
  for (const id of Object.keys(board.joints)) {
    if (!jointIds.has(id)) {
      report(`joint ${id}`, `is placed ${where}, but none of area ${area}'s sections meet it`);
    }
  }
  for (const id of Object.keys(board.sections ?? {})) {
    if (!own.has(id)) report(`section ${id}`, `has corners ${where}, but isn't in area ${area}`);
  }
}

/**
 * Each section whose joints are placed, laid and sampled, with a problem for any too long or too
 * short for its metres, or off the board. A section that can't be laid is left out.
 */
function laySections(
  sections: readonly Section[],
  metresPerUnit: number,
  area: AreaId,
  board: SceneArea,
  report: Report,
): Map<SectionId, Laid> {
  const where = `on ${area}'s board`;
  const jointAt = (id: JointId): SceneJoint => board.joints[id] as SceneJoint;
  const [w, d] = board.board;
  const laid = new Map<SectionId, Laid>();
  for (const section of sections) {
    if (section.ends.some((end) => board.joints[end] === undefined)) continue;
    const path = pathOf(section, jointAt, board.sections?.[section.id]?.via ?? [], where, report);
    if (path === null) continue;
    const samples = sample(path);
    const heights = samples.map((_, i) =>
      heightAt(path, (path.length * i) / Math.max(1, samples.length - 1)),
    );
    laid.set(section.id, { section, path, samples, heights });
    const steep = steepest(path);
    if (steep > MAX_GRADIENT) {
      report(
        `section ${section.id}`,
        `climbs at ${pct(steep)} ${where}, steeper than ${pct(MAX_GRADIENT)}`,
      );
    }
    const off = path.length / (section.length / metresPerUnit) - 1;
    if (Math.abs(off) > LENGTH_TOLERANCE) {
      report(
        `section ${section.id}`,
        `is ${fixed(path.length)} units long ${where}, ${pct(off)} ${off > 0 ? 'longer' : 'shorter'} than its ${String(section.length)} m at ${String(metresPerUnit)} m a unit, more than ${pct(LENGTH_TOLERANCE)}`,
      );
    }
    const out = samples.find(([x, y]) => Math.abs(x) > w / 2 + 1e-6 || Math.abs(y) > d / 2 + 1e-6);
    if (out !== undefined) {
      report(`section ${section.id}`, `runs off ${area}'s board at ${point(out)}`);
    }
  }
  return laid;
}

/** A section's path from its joints and corners, or null, with what's wrong, if it can't be laid. */
function pathOf(
  section: Section,
  jointAt: (id: JointId) => SceneJoint,
  via: readonly SceneCorner[],
  where: string,
  report: Report,
): Path | null {
  const name = `section ${section.id}`;
  const [a, b] = section.ends.map(jointAt) as [SceneJoint, SceneJoint];
  const corners: Vec[] = [a.at, ...via.map(([x, y]) => [x, y] as const), b.at];
  const same = corners.find((c, i) => i > 0 && distance(corners[i - 1] as Vec, c) < 1e-6);
  if (same !== undefined) {
    report(name, `has two points in the same place ${where}, at ${point(same)}`);
    return null;
  }
  if (via.length === 0) return single(a, b);
  const turns = turnsAt(corners, via);
  const pieces: Piece[] = [];
  let from: Vec = a.at;
  for (let i = 0; i <= turns.length; i++) {
    const next = turns[i];
    const prev = turns[i - 1];
    const end = next === undefined ? b.at : next.at;
    const start = prev === undefined ? a.at : prev.at;
    const room = distance(start, end) - (prev?.tangent ?? 0) - (next?.tangent ?? 0);
    if (room < -ROOM_TOLERANCE) {
      const corner = next ?? prev;
      report(
        name,
        `has a corner at ${point((corner as { at: Vec }).at)} ${where} whose arc doesn't fit between its neighbours: ${fixed(-room)} units short`,
      );
      return null;
    }
    const bearing = bearingOf(sub(end, start));
    if (room > 1e-9) {
      pieces.push({ kind: 'line', from, bearing, length: room });
      from = add(from, scale(unit(bearing), room));
    }
    if (next !== undefined && Math.abs(next.turn) > 1e-9) {
      const length = next.radius * Math.abs(next.turn);
      const arc: Piece = {
        kind: 'arc',
        from,
        bearing,
        radius: next.radius,
        turn: next.turn,
        length,
      };
      pieces.push(arc);
      from = pointOn(arc, length);
    }
  }
  const length = pieces.reduce((sum, p) => sum + p.length, 0);
  return { pieces, length, rises: risesOf(corners, turns, via, length) };
}

/** Where a path's corners give it a height: at the middle of each one's arc, and 0 at both ends. */
function risesOf(
  corners: readonly Vec[],
  turns: ReturnType<typeof turnsAt>,
  via: readonly SceneCorner[],
  length: number,
): Rise[] {
  if (via.every((corner) => corner[3] === undefined)) return [];
  const rises: Rise[] = [{ s: 0, height: 0 }];
  let run = 0;
  for (const [i, turn] of turns.entries()) {
    const before = distance(corners[i] as Vec, turn.at);
    run += before - (turns[i - 1]?.tangent ?? 0) - turn.tangent;
    const arc = turn.radius * Math.abs(turn.turn);
    const height = via[i]?.[3];
    if (height !== undefined) rises.push({ s: run + arc / 2, height });
    run += arc;
  }
  return [...rises, { s: length, height: 0 }];
}

/** The rises either side of a distance along a path that has any. */
function between(path: Path, s: number): [Rise, Rise] | null {
  for (let i = 1; i < path.rises.length; i++) {
    const [a, b] = [path.rises[i - 1] as Rise, path.rises[i] as Rise];
    if (s <= b.s || i === path.rises.length - 1) return [a, b];
  }
  return null;
}

/** How high a path is over the board, eased between the heights given, as Little Railway's ramps. */
function heightAt(path: Path, s: number): number {
  const rises = between(path, s);
  if (rises === null) return 0;
  const [a, b] = rises;
  const k = b.s > a.s ? Math.min(Math.max((s - a.s) / (b.s - a.s), 0), 1) : 1;
  return a.height + ((b.height - a.height) * (1 - Math.cos(Math.PI * k))) / 2;
}

/** The steepest a path climbs or falls: halfway between two heights, where the easing is. */
function steepest(path: Path): number {
  let steep = 0;
  for (const [i, b] of path.rises.entries()) {
    const a = path.rises[i - 1];
    if (a === undefined || a.height === b.height) continue;
    steep = Math.max(steep, (Math.PI * Math.abs(b.height - a.height)) / (2 * (b.s - a.s)));
  }
  return steep;
}

/** The turn at each corner, and how far back along each straight its arc begins. */
function turnsAt(corners: readonly Vec[], via: readonly SceneCorner[]) {
  return via.map(([x, y, radius], i) => {
    const before = bearingOf(sub([x, y], corners[i] as Vec));
    const after = bearingOf(sub(corners[i + 2] as Vec, [x, y]));
    const turn = wrap(after - before);
    return { at: [x, y] as Vec, radius, turn, tangent: radius * Math.tan(Math.abs(turn) / 2) };
  });
}

/**
 * A section with no corners: a straight where its joints' headings agree, else one arc between
 * them, turning by their difference.
 */
function single(a: SceneJoint, b: SceneJoint): Path {
  const chord = sub(b.at, a.at);
  const along = bearingOf(chord);
  const leave = nearestWay(a.heading * DEG, along);
  const arrive = nearestWay(b.heading * DEG, along);
  const turn = wrap(arrive - leave);
  const length = Math.hypot(...chord);
  if (Math.abs(turn) <= HEADING_TOLERANCE * DEG) {
    return { pieces: [{ kind: 'line', from: a.at, bearing: along, length }], length, rises: [] };
  }
  const radius = length / (2 * Math.sin(Math.abs(turn) / 2));
  const arc: Piece = {
    kind: 'arc',
    from: a.at,
    bearing: along - turn / 2,
    radius,
    turn,
    length: radius * Math.abs(turn),
  };
  return { pieces: [arc], length: arc.length, rises: [] };
}

/** `heading`, or the opposite way, whichever is nearer `bearing`. */
function nearestWay(heading: number, bearing: number): number {
  return Math.abs(wrap(heading - bearing)) <= Math.PI / 2 ? heading : heading + Math.PI;
}

/** How a section leaves one of its joints: the bearing, in radians, from the joint into it. */
function leaving(laid: Laid, joint: JointId): number {
  const { path, section } = laid;
  if (section.ends[0] === joint) return tangentAt(path, 0);
  return tangentAt(path, path.length) + Math.PI;
}

/** What every joint's checks on a board share. */
interface JointContext {
  readonly area: AreaId;
  readonly where: string;
  readonly board: SceneArea;
  readonly report: Report;
}

/** Each joint's checks, and what each is on the board. */
function checkJoints(
  spec: LayoutSpec,
  area: AreaId,
  board: SceneArea,
  sections: readonly Section[],
  laid: ReadonlyMap<SectionId, Laid>,
  report: Report,
): JointTrack[] {
  const ctx: JointContext = { area, where: `on ${area}'s board`, board, report };
  const unlaid = new Set(sections.filter((s) => !laid.has(s.id)).flatMap((s) => s.ends));
  const pointsAt = new Map(spec.points.map((p) => [p.joint, p]));
  const meeting = new Map<JointId, Laid[]>();
  for (const l of laid.values()) {
    for (const end of l.section.ends) meeting.set(end, [...(meeting.get(end) ?? []), l]);
  }
  const elsewhere = new Map<JointId, AreaId>();
  for (const s of spec.sections) {
    if (s.area === area) continue;
    for (const end of s.ends) if (meeting.has(end)) elsewhere.set(end, s.area);
  }
  const buffers = new Set(spec.joints.filter((j) => j.buffers === true).map((j) => j.id));
  const joints: JointTrack[] = [];
  for (const [id, here] of meeting) {
    if (unlaid.has(id)) continue;
    const placed = board.joints[id] as SceneJoint;
    const points = pointsAt.get(id);
    if (points !== undefined) checkPoints(ctx, id, placed, points, laid);
    else checkPlain(ctx, id, placed, here);
    const only = here.length === 1 ? here[0] : undefined;
    let end: TrackEnd | null = null;
    if (only !== undefined) {
      const facing = round(deg(leaving(only, id) + Math.PI));
      if (buffers.has(id)) end = { kind: 'buffers', facing, leadsTo: null };
      else {
        end = { kind: 'portal', facing, leadsTo: elsewhere.get(id) ?? null };
        checkEdge(`joint ${id}`, area, board, placed, leaving(only, id), report);
      }
    }
    joints.push({ id, at: placed.at, heading: placed.heading, end });
  }
  return joints;
}

/** Whether a section leaves a joint along its heading, rather than the opposite way. */
function ahead(l: Laid, id: JointId, placed: SceneJoint): boolean {
  return Math.abs(wrap(leaving(l, id) - placed.heading * DEG)) <= Math.PI / 2;
}

/** Reports a section that leaves a joint more than `limit` degrees off its heading. */
function kinked(
  ctx: JointContext,
  id: JointId,
  placed: SceneJoint,
  l: Laid,
  limit: number,
  what: string,
): void {
  if (offLine(leaving(l, id), placed.heading * DEG) <= limit * DEG + 1e-9) return;
  ctx.report(
    `joint ${id}`,
    `${what} ${l.section.id} leaves it at ${String(deg(leaving(l, id)))}° ${ctx.where}, more than ${String(limit)}° off its heading of ${String(placed.heading)}°`,
  );
}

/** At points: the toe and the normal leg on the heading, the reverse leg within the turnout's. */
function checkPoints(
  ctx: JointContext,
  id: JointId,
  placed: SceneJoint,
  points: LayoutSpec['points'][number],
  laid: ReadonlyMap<SectionId, Laid>,
): void {
  const leg = (sid: SectionId) => laid.get(sid) as Laid;
  const [toe, normal, reverse] = [leg(points.toe), leg(points.normal), leg(points.reverse)];
  kinked(ctx, id, placed, toe, HEADING_TOLERANCE, 'Toe');
  kinked(ctx, id, placed, normal, HEADING_TOLERANCE, 'Normal leg');
  kinked(ctx, id, placed, reverse, TURNOUT_ANGLE, 'Reverse leg');
  const legsAhead = ahead(normal, id, placed);
  if (ahead(reverse, id, placed) !== legsAhead || ahead(toe, id, placed) === legsAhead) {
    ctx.report(
      `points ${points.id}`,
      `must have their toe ${points.toe} leave joint ${id} the opposite way to both legs ${ctx.where}`,
    );
  }
  if (straightFrom(normal, id) < TURNOUT_LENGTH - 1e-6) {
    ctx.report(
      `points ${points.id}`,
      `have their normal leg ${points.normal} curve within ${String(TURNOUT_LENGTH)} units of joint ${id} ${ctx.where}, where the turnout runs straight`,
    );
  }
}

/** At a plain joint: each section on the heading, and the two leaving it opposite ways. */
function checkPlain(ctx: JointContext, id: JointId, placed: SceneJoint, here: readonly Laid[]) {
  for (const l of here) kinked(ctx, id, placed, l, HEADING_TOLERANCE, 'Section');
  const [first, second] = here;
  if (
    first !== undefined &&
    second !== undefined &&
    ahead(first, id, placed) === ahead(second, id, placed)
  ) {
    ctx.report(
      `joint ${id}`,
      `has sections ${first.section.id} and ${second.section.id} both leave it the same way ${ctx.where}`,
    );
  }
}

/** A portal sits on the board's edge, with its track square to the edge, running onto the board. */
function checkEdge(
  name: string,
  area: AreaId,
  board: SceneArea,
  placed: SceneJoint,
  leave: number,
  report: Report,
): void {
  const [w, d] = board.board;
  const [x, y] = placed.at;
  const edges: [number, number][] = [
    [Math.abs(x + w / 2), 90],
    [Math.abs(x - w / 2), 270],
    [Math.abs(y + d / 2), 180],
    [Math.abs(y - d / 2), 0],
  ];
  const on = edges.find(([gap]) => gap <= EDGE_TOLERANCE);
  if (on === undefined) {
    report(
      name,
      `is where the track leaves area ${area}, so it must sit on the edge of its board, but it's at ${point(placed.at)}`,
    );
    return;
  }
  const inward = on[1] * DEG;
  if (Math.abs(wrap(leave - inward)) > HEADING_TOLERANCE * DEG + 1e-9) {
    report(
      name,
      `is a portal on ${area}'s board, so its track must run onto the board square to the edge, at ${String(on[1])}°, not ${String(deg(leave))}°`,
    );
  }
}

/** How far a section runs straight from one of its joints. */
function straightFrom(l: Laid, joint: JointId): number {
  const pieces = l.section.ends[0] === joint ? l.path.pieces : [...l.path.pieces].reverse();
  const first = pieces[0];
  return first?.kind === 'line' ? first.length : 0;
}

/** Each crossing's sections cross on the board: where, and at what angle. */
function checkCrossings(
  spec: LayoutSpec,
  area: AreaId,
  laid: ReadonlyMap<SectionId, Laid>,
  report: Report,
): CrossingTrack[] {
  const found: CrossingTrack[] = [];
  for (const crossing of spec.crossings) {
    const [a, b] = crossing.sections.map((id) => laid.get(id));
    if (a === undefined || b === undefined) continue;
    const name = `crossing ${crossing.id}`;
    const hit = intersect(a.samples, b.samples);
    if (hit === null) {
      report(
        name,
        `has sections ${crossing.sections.join(' and ')} that don't cross on ${area}'s board`,
      );
      continue;
    }
    const [up, over] = [a, b].map((l) => heightNear(l, hit.at)) as [number, number];
    if (Math.abs(up - over) > 0.01) {
      report(
        name,
        `has sections ${crossing.sections.join(' and ')} at different heights on ${area}'s board, ${fixed(up)} and ${fixed(over)} units, but it crosses on the flat`,
      );
    }
    const angle = offLine(hit.bearings[0], hit.bearings[1]);
    found.push({
      id: crossing.id,
      sections: crossing.sections,
      at: rounded(hit.at),
      angle: round(deg(angle)),
    });
  }
  return found;
}

/**
 * No two sections come closer than a track's width, except where they meet, at a joint or a
 * crossing, and only as far from there as their tracks take to part, or where one passes over the
 * other on a bridge.
 */
function checkClearance(
  area: AreaId,
  laid: ReadonlyMap<SectionId, Laid>,
  crossings: readonly CrossingTrack[],
  report: Report,
): void {
  const all = [...laid.values()];
  const grid = new Grid(TRACK_WIDTH);
  for (const [i, l] of all.entries()) {
    for (let k = 1; k < l.samples.length; k++)
      grid.add(l.samples[k - 1] as Vec, l.samples[k] as Vec, i);
  }
  const crossingOf = new Map<string, Vec>();
  for (const c of crossings) crossingOf.set(pairKey(...c.sections), c.at);
  const reported = new Set<string>();
  for (const [i, l] of all.entries()) {
    const near = new Map<number, number[]>();
    for (const [k, p] of l.samples.entries()) {
      for (const j of grid.near(p, TRACK_WIDTH)) {
        if (j === i) continue;
        near.set(j, [...(near.get(j) ?? []), k]);
      }
    }
    for (const [j, ks] of near) {
      const other = all[j] as Laid;
      const key = pairKey(l.section.id, other.section.id);
      if (reported.has(key)) continue;
      const anchors: Vec[] = l.section.ends
        .filter((e) => other.section.ends.includes(e))
        .map((e) => (l.section.ends[0] === e ? l.samples[0] : l.samples.at(-1)) as Vec);
      const crossingAt = crossingOf.get(key);
      if (crossingAt !== undefined) anchors.push(crossingAt);
      const exempt = contact(l, other, anchors);
      const close = ks.find((k) => !exempt.has(k) && gapOnLevel(l, k, other) < TRACK_WIDTH - 1e-6);
      if (close !== undefined) {
        reported.add(key);
        report(
          `section ${l.section.id}`,
          `comes within ${fixed(gap(l.samples[close] as Vec, other.samples))} units of section ${other.section.id} at ${point(l.samples[close] as Vec)} on ${area}'s board, closer than a track's width of ${String(TRACK_WIDTH)}${low(l, close, other)}`,
        );
      }
    }
  }
}

/**
 * The samples of `l` near where it meets `other`, from each anchor out while the two are closer
 * than a track's width, up to `CONTACT` units either way.
 */
function contact(l: Laid, other: Laid, anchors: readonly Vec[]): Set<number> {
  const exempt = new Set<number>();
  const step = l.path.length / Math.max(1, l.samples.length - 1);
  const reach = Math.ceil(CONTACT / step);
  for (const anchor of anchors) {
    let start = 0;
    for (const [k, p] of l.samples.entries()) {
      if (distance(p, anchor) < distance(l.samples[start] as Vec, anchor)) start = k;
    }
    for (const dir of [1, -1]) {
      for (let n = 0; n <= reach; n++) {
        const k = start + dir * n;
        const p = l.samples[k];
        if (p === undefined || (n > 0 && gap(p, other.samples) >= TRACK_WIDTH)) break;
        exempt.add(k);
      }
    }
  }
  return exempt;
}

function pointsOn(
  spec: LayoutSpec,
  laid: ReadonlyMap<SectionId, Laid>,
  board: SceneArea,
): PointsTrack[] {
  return spec.points.flatMap((p) => {
    const normal = laid.get(p.normal);
    const reverse = laid.get(p.reverse);
    const placed = board.joints[p.joint];
    if (normal === undefined || reverse === undefined || placed === undefined) return [];
    const legs = leaving(normal, p.joint);
    const side: 'left' | 'right' =
      wrap(leaving(reverse, p.joint) - legs) > 0 ||
      (Math.abs(wrap(leaving(reverse, p.joint) - legs)) < 1e-9 && curvesRight(reverse, p.joint))
        ? 'right'
        : 'left';
    return [
      {
        id: p.id,
        joint: p.joint,
        at: placed.at,
        toe: p.toe,
        normal: p.normal,
        reverse: p.reverse,
        legs: round(deg(legs)),
        side,
      },
    ];
  });
}

/** Whether a reverse leg that leaves on its points' heading curves away to the right. */
function curvesRight(l: Laid, joint: JointId): boolean {
  const pieces = l.section.ends[0] === joint ? l.path.pieces : [...l.path.pieces].reverse();
  const arc = pieces.find((p) => p.kind === 'arc');
  if (arc === undefined) return false;
  return l.section.ends[0] === joint ? arc.turn > 0 : arc.turn < 0;
}

function signalsOn(spec: LayoutSpec, laid: ReadonlyMap<SectionId, Laid>): SignalTrack[] {
  return spec.signals.flatMap((signal) => {
    const l = laid.get(signal.section);
    if (l === undefined) return [];
    // A train coming to the signal runs toward its joint: the driver's side is its left.
    const atEnd = l.section.ends[1] === signal.end;
    const back = Math.min(SIGNAL_PLACE.back, l.path.length / 2);
    const s = atEnd ? l.path.length - back : back;
    const travel = tangentAt(l.path, s) + (atEnd ? 0 : Math.PI);
    const at = add(positionAt(l.path, s), scale(unit(travel - Math.PI / 2), SIGNAL_PLACE.out));
    return [
      {
        id: signal.id,
        section: signal.section,
        end: signal.end,
        at: rounded(at),
        facing: round(deg(travel + Math.PI)),
      },
    ];
  });
}

// ----- geometry, with bearings in radians: 0 toward −y, a quarter turn toward +x -----

const unit = (bearing: number): Vec => [Math.sin(bearing), -Math.cos(bearing)];
const bearingOf = ([x, y]: Vec): number => Math.atan2(x, -y);
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
const distance = (a: Vec, b: Vec): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** An angle in (−π, π]. */
function wrap(angle: number): number {
  const a = angle % (2 * Math.PI);
  if (a > Math.PI) return a - 2 * Math.PI;
  if (a <= -Math.PI) return a + 2 * Math.PI;
  return a;
}

/** How far a bearing is off a line through `heading`, either way along it: 0 to π/2. */
function offLine(bearing: number, heading: number): number {
  const off = Math.abs(wrap(bearing - heading));
  return Math.min(off, Math.PI - off);
}

function pointOn(piece: Piece, s: number): Vec {
  if (piece.kind === 'line') return add(piece.from, scale(unit(piece.bearing), s));
  const side = Math.sign(piece.turn);
  const centre = add(piece.from, scale(unit(piece.bearing + (side * Math.PI) / 2), piece.radius));
  const now = piece.bearing + (side * s) / piece.radius;
  return add(centre, scale(unit(now - (side * Math.PI) / 2), piece.radius));
}

function tangentOn(piece: Piece, s: number): number {
  return piece.kind === 'line'
    ? piece.bearing
    : piece.bearing + (Math.sign(piece.turn) * s) / piece.radius;
}

/** The piece `s` units along a path falls in, and how far into it. */
function locate(path: Path, s: number): [Piece, number] {
  let left = Math.max(0, Math.min(s, path.length));
  for (const piece of path.pieces) {
    if (left <= piece.length + 1e-9) return [piece, Math.min(left, piece.length)];
    left -= piece.length;
  }
  const last = path.pieces.at(-1) as Piece;
  return [last, last.length];
}

function positionAt(path: Path, s: number): Vec {
  const [piece, into] = locate(path, s);
  return pointOn(piece, into);
}

function tangentAt(path: Path, s: number): number {
  const [piece, into] = locate(path, s);
  return tangentOn(piece, into);
}

/** Points along a path, evenly spaced and no more than `SAMPLE_STEP` apart. */
function sample(path: Path): Vec[] {
  const n = Math.max(1, Math.ceil(path.length / SAMPLE_STEP));
  return Array.from({ length: n + 1 }, (_, i) => positionAt(path, (path.length * i) / n));
}

/** Where two sampled tracks first cross, and the bearing of each there. */
function intersect(
  a: readonly Vec[],
  b: readonly Vec[],
): { at: Vec; bearings: [number, number] } | null {
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1] as Vec;
    const r = sub(a[i] as Vec, p);
    for (let j = 1; j < b.length; j++) {
      const q = b[j - 1] as Vec;
      const s = sub(b[j] as Vec, q);
      const denominator = r[0] * s[1] - r[1] * s[0];
      if (Math.abs(denominator) < 1e-12) continue;
      const qp = sub(q, p);
      const t = (qp[0] * s[1] - qp[1] * s[0]) / denominator;
      const u = (qp[0] * r[1] - qp[1] * r[0]) / denominator;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
        return { at: add(p, scale(r, t)), bearings: [bearingOf(r), bearingOf(s)] };
      }
    }
  }
  return null;
}

/** A section's height at the sample nearest a point. */
function heightNear(l: Laid, p: Vec): number {
  let best = 0;
  for (const [k, q] of l.samples.entries()) {
    if (distance(p, q) < distance(p, l.samples[best] as Vec)) best = k;
  }
  return l.heights[best] ?? 0;
}

/** The distance from a section's `k`th sample to the part of another's track it isn't clear over or under. */
function gapOnLevel(l: Laid, k: number, other: Laid): number {
  if (l.path.rises.length === 0 && other.path.rises.length === 0) {
    return gap(l.samples[k] as Vec, other.samples);
  }
  const height = l.heights[k] ?? 0;
  let best = Infinity;
  for (let i = 1; i < other.samples.length; i++) {
    const clear = [i - 1, i].every(
      (n) => Math.abs((other.heights[n] ?? 0) - height) >= BRIDGE_CLEARANCE,
    );
    if (clear) continue;
    const [a, b] = [other.samples[i - 1] as Vec, other.samples[i] as Vec];
    best = Math.min(best, toSegment(l.samples[k] as Vec, a, b));
  }
  return best;
}

/** What to say of two tracks too close where either is on a bridge: how far apart they'd need to be. */
const low = (l: Laid, k: number, other: Laid): string =>
  (l.heights[k] ?? 0) > 0 || heightNear(other, l.samples[k] as Vec) > 0
    ? `, and less than the ${String(BRIDGE_CLEARANCE)} units of height a bridge needs`
    : '';

/** The distance from a point to a sampled track. */
function gap(p: Vec, samples: readonly Vec[]): number {
  let best = Infinity;
  for (let k = 1; k < samples.length; k++) {
    best = Math.min(best, toSegment(p, samples[k - 1] as Vec, samples[k] as Vec));
  }
  return best;
}

function toSegment(p: Vec, a: Vec, b: Vec): number {
  const ab = sub(b, a);
  const length2 = ab[0] * ab[0] + ab[1] * ab[1];
  const t =
    length2 === 0
      ? 0
      : Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / length2));
  return distance(p, add(a, scale(ab, t)));
}

/** The segments of a board's tracks, bucketed so the clearance check looks only nearby. */
class Grid {
  private readonly cells = new Map<string, Set<number>>();
  constructor(private readonly size: number) {}

  add(a: Vec, b: Vec, owner: number): void {
    const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])].map((v) =>
      Math.floor(v / this.size),
    );
    const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])].map((v) =>
      Math.floor(v / this.size),
    );
    for (let x = x0 as number; x <= (x1 as number); x++) {
      for (let y = y0 as number; y <= (y1 as number); y++) {
        const key = `${String(x)},${String(y)}`;
        let cell = this.cells.get(key);
        if (cell === undefined) this.cells.set(key, (cell = new Set()));
        cell.add(owner);
      }
    }
  }

  near(p: Vec, r: number): Set<number> {
    const found = new Set<number>();
    const [cx0, cx1] = [Math.floor((p[0] - r) / this.size), Math.floor((p[0] + r) / this.size)];
    const [cy0, cy1] = [Math.floor((p[1] - r) / this.size), Math.floor((p[1] + r) / this.size)];
    for (let x = cx0; x <= cx1; x++) {
      for (let y = cy0; y <= cy1; y++) {
        for (const owner of this.cells.get(`${String(x)},${String(y)}`) ?? []) found.add(owner);
      }
    }
    return found;
  }
}

const pairKey = (a: SectionId, b: SectionId): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
const round = (v: number): number => Math.round(v * 1000) / 1000;
const rounded = ([x, y]: Vec): BoardPoint => [round(x), round(y)];
const fixed = (v: number): string => v.toFixed(1);
const pct = (v: number): string => `${String(Math.round(Math.abs(v) * 100))}%`;
const point = ([x, y]: Vec): string => `[${fixed(x)}, ${fixed(y)}]`;

/** A bearing in degrees, from 0 to 360, to a tenth. */
function deg(bearing: number): number {
  const d = (((bearing / DEG) % 360) + 360) % 360;
  return Math.round(d * 10) / 10;
}
