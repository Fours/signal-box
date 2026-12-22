// The layout format: what a file in layouts/ holds (decision 0005). The Zod schema in schema.ts
// checks a file's shape against these types, and checks.ts checks what a shape can't say.
//
// Units are metres, seconds and metres per second. Coordinates are for drawing only, on a
// schematic grid.

export type LayoutId = string;
export type AreaId = string;
export type JointId = string;
export type SectionId = string;
export type PointsId = string;
export type CrossingId = string;
export type SignalId = string;
export type SingleLineId = string;

/** A point on the schematic grid, for drawing. */
export type Coordinate = readonly [x: number, y: number];

/** Which way a set of points lies. */
export type PointsPosition = 'normal' | 'reverse';

/** A part of the railway controlled by one interlocking. */
export interface Area {
  readonly id: AreaId;
  readonly name: string;
}

/** Where sections meet. A plain joint joins at most two sections, a points joint exactly three. */
export interface Joint {
  readonly id: JointId;
  readonly at: Coordinate;
  /**
   * A buffer stop at the end of the track. Only on a joint with one section. Any other end of the
   * track is the edge of the layout, where trains run off.
   */
  readonly buffers?: true;
}

/**
 * A length of track between two joints, with its own track circuit. Its direction `up` runs from
 * `ends[0]` to `ends[1]`, and `down` the other way.
 */
export interface Section {
  readonly id: SectionId;
  readonly area: AreaId;
  readonly ends: readonly [JointId, JointId];
  /** In metres, at least 50. */
  readonly length: number;
  /** How to draw it, from `ends[0]`'s coordinates to `ends[1]`'s. */
  readonly path: readonly Coordinate[];
  /**
   * An axle counter beside its track circuit, counting trains in and out at its joints (decision
   * 0024). Not on a crossing's sections, which share one track circuit.
   */
  readonly axleCounter?: true;
}

/**
 * A set of points at a joint, joining a toe section to a normal and a reverse leg. It sits in one
 * of those three sections, usually a short one of its own, and is locked whenever that section is
 * occupied or a route holds it.
 */
export interface Points {
  readonly id: PointsId;
  readonly joint: JointId;
  readonly section: SectionId;
  readonly toe: SectionId;
  readonly normal: SectionId;
  readonly reverse: SectionId;
}

/**
 * Two sections that cross on the flat, as at a diamond. They share one track circuit, so a train
 * on either occupies both, and a route through either locks both.
 */
export interface Crossing {
  readonly id: CrossingId;
  readonly sections: readonly [SectionId, SectionId];
  readonly at: Coordinate;
}

/**
 * A signal at one end of a section, facing trains that move toward that end. It protects the
 * track beyond it, and belongs to the area that track is in, which commands it (decision 0013).
 * A boundary signal stands at the end of one area's section, facing into the next area.
 */
export interface Signal {
  readonly id: SignalId;
  readonly section: SectionId;
  readonly end: JointId;
  /** What the panel shows beside it. */
  readonly label: string;
}

/** The position each set of points must lie in, by id. */
export type PointsPositions = Readonly<Record<PointsId, PointsPosition>>;

/** An overlap listed by hand: the sections past the exit signal, and the points they need. */
export interface ListedOverlap {
  readonly sections: readonly SectionId[];
  readonly points?: PointsPositions;
}

/** An approach listed by hand: the sections behind the entrance signal. */
export interface ListedApproach {
  readonly sections: readonly SectionId[];
}

/**
 * A route listed by hand, for where derivation can't decide. It's given in full, and replaces
 * any derived route with the same id.
 */
export interface ListedRoute {
  readonly entrance: SignalId;
  readonly exit: SignalId;
  /** The route's sections in order, from the entrance signal to the exit. */
  readonly sections: readonly SectionId[];
  readonly points: PointsPositions;
  readonly overlap?: ListedOverlap;
  readonly approach?: ListedApproach;
}

/**
 * A run of track that trains use in both directions with nowhere to pass, such as the single
 * line between two loops. The dispatcher claims one for a train before routing it on. Listed by
 * hand, since derivation can't tell a single line from a siding. It may cross a boundary.
 */
export interface SingleLine {
  readonly id: SingleLineId;
  /** Its sections in order, each following on from the one before. */
  readonly sections: readonly SectionId[];
}

/** A layout file, as written. */
export interface LayoutSpec {
  /** Where editors find the JSON Schema, usually `./layout.schema.json`. */
  readonly $schema?: string;
  readonly id: LayoutId;
  readonly name: string;
  /** What the layout is for. */
  readonly description: string;
  /** The highest speed anywhere on the layout, in metres per second. */
  readonly lineSpeed: number;
  readonly areas: readonly Area[];
  readonly joints: readonly Joint[];
  readonly sections: readonly Section[];
  readonly points: readonly Points[];
  readonly crossings: readonly Crossing[];
  readonly signals: readonly Signal[];
  /** Routes listed by hand. Empty when derivation does everything. */
  readonly routes: readonly ListedRoute[];
  /** The single-line stretches, if the layout has any. */
  readonly singleLines?: readonly SingleLine[];
  /** The default length of an overlap, in metres. */
  readonly overlap: number;
  /** The default length of approach locking, in metres. */
  readonly approach: number;
  /** How the 3D close-up lays out each area's track, if it has one (decision 0028). */
  readonly scene?: SceneSpec;
}

/**
 * A point on an area's board, in the scene's units: `x` east and `y` south of the board's centre,
 * as the schematic's grid runs.
 */
export type BoardPoint = readonly [x: number, y: number];

/**
 * A corner a section's track turns at, rounded with a tangent arc of `radius`, in the scene's
 * units, as Little Railway's corners are. A corner may have a height too, over the board, for a
 * bridge: the track eases up to it and down again. A corner on a straight turns nothing, so it can
 * raise the track there.
 */
export type SceneCorner =
  | readonly [x: number, y: number, radius: number]
  | readonly [x: number, y: number, radius: number, height: number];

/** Where a joint sits on an area's board, and the track's heading through it. */
export interface SceneJoint {
  readonly at: BoardPoint;
  /**
   * A compass bearing in degrees, 0 toward the top of the board (−y) and 90 east (+x). It names a
   * line: a section may leave the joint along it or the opposite way.
   */
  readonly heading: number;
}

/** A section's corners between its joints, from `ends[0]` to `ends[1]`. */
export interface SceneSection {
  readonly via: readonly SceneCorner[];
}

/** One area's board: its size, its scenery's seed, and where its track runs. */
export interface SceneArea {
  /** Its width and depth, in the scene's units, centred on the origin. */
  readonly board: readonly [width: number, depth: number];
  /** For placing its scenery. */
  readonly seed: number;
  /** Every joint any of the area's sections meets. */
  readonly joints: Readonly<Record<JointId, SceneJoint>>;
  /**
   * The corners of each section that has any. A section with none is a straight, or one curve
   * where its joints' headings differ.
   */
  readonly sections?: Readonly<Record<SectionId, SceneSection>>;
}

/** How the 3D close-up lays out the railway: a board per area, its track placed by hand. */
export interface SceneSpec {
  /** The scene's scale: how many metres of track one unit of a board is. */
  readonly metresPerUnit: number;
  /** A board for every area. */
  readonly areas: Readonly<Record<AreaId, SceneArea>>;
}

/** A route's id: `<entrance>-<exit>`, such as `S1-S4`, or `S2-J6` for a route to the end of
 * the track, with the positions of its facing points added when two routes share that, such as
 * `S1-S4/P1N`. */
export type RouteId = string;

/** Which way a train moves along a section: `up` from `ends[0]` to `ends[1]`, `down` back. */
export type Direction = 'up' | 'down';

/** A section a route or overlap runs over, and the way it runs over it. */
export interface Step {
  readonly section: SectionId;
  readonly direction: Direction;
}

/** The track past a route's exit signal that must also be clear and locked. */
export interface Overlap {
  readonly steps: readonly Step[];
  /** The position each set of points in the overlap must lie in. */
  readonly points: PointsPositions;
}

/** A route from an entrance signal to the next signal ahead, or to the end of the track. */
export interface Route {
  readonly id: RouteId;
  readonly entrance: SignalId;
  /** The exit signal, or null for a route that runs to the end of the track. */
  readonly exit: SignalId | null;
  /** The joint the route ends at: the exit signal's, or the end of the track. */
  readonly end: JointId;
  /** The route's sections in order, from the entrance signal to the exit. */
  readonly steps: readonly Step[];
  /** The position each set of points on the route must lie in. */
  readonly points: PointsPositions;
  /** Null for a route to the end of the track. */
  readonly overlap: Overlap | null;
  /** The sections behind the entrance signal where a train may have seen it clear. */
  readonly approach: readonly SectionId[];
  /** Whether the route was listed by hand rather than derived. */
  readonly listed: boolean;
}

/** A layout that has passed its schema and its checks, with its routes and their conflicts. */
export interface Layout extends LayoutSpec {
  /** Every route, derived or listed, in id order. */
  readonly routeTable: readonly Route[];
  /** For each route, the routes it conflicts with, in id order. */
  readonly conflicts: Readonly<Record<RouteId, readonly RouteId[]>>;
  /**
   * The area each signal belongs to: the area of the track it faces into, or of its own section
   * at the end of the track. A route belongs to its entrance signal's area.
   */
  readonly signalAreas: Readonly<Record<SignalId, AreaId>>;
  /**
   * Each area's fringe: the sections of its neighbours that its routes' approaches and overlaps
   * run over, in layout order. The area reads them, and never commands anything in them.
   */
  readonly fringes: Readonly<Record<AreaId, readonly SectionId[]>>;
}
