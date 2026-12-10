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
 * track beyond it.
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
  /** The default length of an overlap, in metres. */
  readonly overlap: number;
  /** The default length of approach locking, in metres. */
  readonly approach: number;
}

/**
 * A layout that has passed its schema and its checks. T2 adds the derived routes and the
 * conflict table to it.
 */
export type Layout = LayoutSpec;
