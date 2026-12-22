// From a view to the scene (milestone 6, T4, decision 0029): a pure function from the boards' track,
// the last two views, and the railway time to draw at, to plain values for each train's cars and
// lights, each set of points' blades, each lamp, each obstruction and each incident. The scene
// draws the railway as the plant has it, never as the interlocking believes, so a lie shows what
// it hides. render/ applies these values, and keeps nothing about the railway of its own.
//
// The plant moves trains once a tick, so the scene draws each frame a tick behind the latest view,
// and places each train between where the two views either side of that time have it, by distance
// along its track. It never draws a train further on than the plant has had it. Views more than
// two ticks apart, or out of order, after a scrub or a jump in a replay, are drawn as they are. So
// is a view that isn't live, the timeline's or a replay's, since the page asked for that moment
// (T7).
import type {
  AreaId,
  Aspect,
  BoardPoint,
  Incident,
  PanelView,
  PointsId,
  PointsPosition,
  SceneTrack,
  SectionId,
  SignalId,
  TrainId,
  TrainView,
} from 'signal-box';
import {
  bearing,
  climb,
  onRoute,
  routeOf,
  sectionsOf,
  spotAt,
  unitsAt,
  type Route,
  type Sections,
  type Spot,
} from './route.ts';
import { CAR_M, carsOf } from './unit.ts';
import { wrecked } from './wreck.ts';

export { CAR_M };

/** The plant's tick, in ms of railway time: it moves trains once a tick (DEFAULT_TICK_MS). */
export const TICK_MS = 100;
/** Views further apart than this, in ms of railway time, are drawn as they are. */
export const MAX_STEP_MS = 2 * TICK_MS;
/**
 * How long the scene takes to throw points, in ms of railway time: the plant's slowest motor
 * (DEFAULT_THROW_MS), so blades are never drawn home before the plant has them there.
 */
export const THROW_MS = 5_000;
/** How far through a throw blades go while the view still says moving, short of the far side. */
export const HOLD = 0.9;
/** The gap between two cars, in the board's units. */
export const COUPLING = 0.15;
/**
 * At this speed and above, a multiple of real time, a train's wheels stop turning, since they'd
 * strobe: it crosses a section in a second or two (milestone 6, "Fast railways").
 */
export const SPIN_UNTIL = 16;

/** The track the scene places things on, from the close-up the worker sent. */
export interface TrackIndex {
  /** The scene's scale: metres of track to a unit of the board. */
  readonly metresPerUnit: number;
  readonly sections: Sections;
  readonly points: ReadonlyMap<PointsId, { readonly area: AreaId; readonly at: BoardPoint }>;
}

export function indexOf(track: SceneTrack): TrackIndex {
  return {
    metresPerUnit: track.metresPerUnit,
    sections: sectionsOf(track),
    points: new Map(
      track.boards.flatMap((b) => b.points.map((p) => [p.id, { area: b.area, at: p.at }])),
    ),
  };
}

/** A view, and when it arrived, in ms of the page's real time. */
interface Arrival {
  readonly view: PanelView;
  readonly real: number;
}

/** A set of points as the scene remembers them: where they last lay, and when it saw them moving. */
interface PointsMemory {
  readonly from: PointsPosition;
  /** The railway time it first saw them moving, or null while they lie. */
  readonly since: number | null;
}

/** The views the scene draws between, and what it remembers of the points. A plain value. */
export interface Feed {
  readonly previous: Arrival | null;
  readonly latest: Arrival | null;
  /** The points as of the latest view. */
  readonly points: Readonly<Record<PointsId, PointsMemory>>;
  /** The points as of the previous view, drawn until the latest view's time is reached. */
  readonly earlier: Readonly<Record<PointsId, PointsMemory>>;
  /**
   * How far each train's wheels have rolled, in metres, as of the latest view and the previous:
   * its speed over the railway time between views, counted only below SPIN_UNTIL. Nothing rolls
   * while the railway stands still, so a paused train's wheels are still.
   */
  readonly rolled: Readonly<Record<TrainId, number>>;
  readonly rolledBefore: Readonly<Record<TrainId, number>>;
}

export const EMPTY_FEED: Feed = {
  previous: null,
  latest: null,
  points: {},
  earlier: {},
  rolled: {},
  rolledBefore: {},
};

const opposite = (p: PointsPosition): PointsPosition => (p === 'normal' ? 'reverse' : 'normal');

/** The feed with `view` arrived at `real`, ms of the page's real time. */
export function feedOn(feed: Feed, view: PanelView, real: number): Feed {
  const latest = feed.latest?.view;
  const jump = latest === undefined || view.at < latest.at || view.at - latest.at > MAX_STEP_MS;
  const points: Record<PointsId, PointsMemory> = {};
  for (const [id, p] of Object.entries(view.points)) {
    const known = feed.points[id];
    if (p.lying !== 'moving') points[id] = { from: p.lying, since: null };
    else if (jump) {
      // Seen moving out of nowhere: drawn halfway, from where the routes don't want them.
      const from = p.wanted === null ? (known?.from ?? 'normal') : opposite(p.wanted);
      points[id] = { from, since: view.at - THROW_MS / 2 };
    } else {
      points[id] = { from: known?.from ?? 'normal', since: known?.since ?? view.at };
    }
  }
  // Wheels roll on from where they were, whatever the jump, so a train's never spin back.
  const rolled: Record<TrainId, number> = {};
  const before = new Map((latest?.trains ?? []).map((t) => [t.id, t]));
  const spin = !jump && view.speed < SPIN_UNTIL;
  const dt = view.at - (latest?.at ?? view.at);
  for (const t of view.trains) {
    const known = feed.rolled[t.id] ?? 0;
    const was = before.get(t.id);
    const step = spin && was !== undefined ? (((was.speed + t.speed) / 2) * dt) / 1000 : 0;
    rolled[t.id] = known + step;
  }
  return {
    previous: jump ? null : feed.latest,
    latest: { view, real },
    points,
    earlier: jump ? {} : feed.points,
    rolled,
    rolledBefore: jump ? rolled : feed.rolled,
  };
}

/**
 * The railway time to draw at, at `real` ms of the page's real time: a tick behind the latest
 * view, moving on at the view's speed, held between the two views. A view that isn't live, from
 * the timeline or a replay, is the moment the page asked for, so it's drawn at its own time, and the
 * scene stops where the panel does. Null before the first view.
 */
export function drawAt(feed: Feed, real: number): number | null {
  const { previous, latest } = feed;
  if (latest === null) return null;
  if (previous === null || !latest.view.live) return latest.view.at;
  const t = latest.view.at - TICK_MS + (real - latest.real) * latest.view.speed;
  return Math.min(Math.max(t, previous.view.at), latest.view.at);
}

/** A car: where its middle is, the way it points, toward the train's head, and how long it is. */
export interface CarValue extends Spot {
  readonly length: number;
  /** Which car of the train it is, from 0 at the tail: cars through a portal aren't drawn. */
  readonly index: number;
  /** How far it's tipped over, in degrees, to the right of the way it points: 0 on its rails. */
  readonly lean: number;
}

/** A train as the scene draws it. */
export interface TrainValue {
  readonly id: TrainId;
  readonly headcode: string;
  /** Its length, in metres, which its unit's cars are drawn from. */
  readonly length: number;
  /** How far its wheels have rolled, in the board's units: they turn by it, and only by it. */
  readonly wheels: number;
  /** Its cars on the boards, from tail to head. A car through a portal is off them, not here. */
  readonly cars: readonly CarValue[];
  /** Where its headlights are, facing the way it runs, or null if its head is off the railway. */
  readonly head: Spot | null;
  /** Where its tail lights are, facing back, or null if its tail is off the railway. */
  readonly tail: Spot | null;
  /** How far its head is drawn, in metres, along the view's sections from the start of the first. */
  readonly along: number;
  /** How far the latest view has its head, the same way. The scene never draws it further. */
  readonly viewAlong: number;
  readonly speed: number;
  /** Under an emergency stop. */
  readonly emergency: boolean;
  /** Whether its lights flash: it has met another train. */
  readonly flashing: boolean;
}

/** Something on the line: where it lies, and which way the track runs there. */
export type ObstructionValue = Spot;

/** An incident, where it happened, at the railway time the plant recorded it. */
export interface IncidentValue {
  readonly kind: Incident['kind'];
  readonly time: number;
  readonly area: AreaId;
  readonly at: BoardPoint;
}

/** Everything the scene draws, at one moment. */
export interface SceneValues {
  /** The railway time drawn. */
  readonly at: number;
  readonly trains: readonly TrainValue[];
  /** Each set of points' blades, from 0 lying normal to 1 lying reverse. */
  readonly blades: Readonly<Record<PointsId, number>>;
  readonly lamps: Readonly<Record<SignalId, Aspect>>;
  readonly obstructions: readonly ObstructionValue[];
  readonly incidents: readonly IncidentValue[];
}

/** The metres to the start of each of a route's sections, by id. */
function startsOf(route: Route): Map<SectionId, number> {
  return new Map(route.legs.map((l) => [l.placed.track.id, l.startM]));
}

/** How far a train's head is along a route, in metres from its start. */
function headOn(route: Route, train: TrainView): number | null {
  const start = startsOf(route).get(train.sections.at(-1) ?? '');
  return start === undefined ? null : start + train.offset;
}

/**
 * The sections of a train across two views: the earlier's, then what the later one has beyond
 * them. Null if the earlier's aren't where the later's start, as when it turned round.
 */
function across(before: TrainView, after: TrainView): readonly SectionId[] | null {
  const k = before.sections.indexOf(after.sections[0] ?? '');
  if (k === -1) return null;
  const joined = [...before.sections.slice(0, k), ...after.sections];
  return before.sections.every((s, i) => joined[i] === s) ? joined : null;
}

/** Where a train is drawn: its track, and how far its head is along it, in metres. */
function placing(
  sections: Sections,
  before: TrainView | undefined,
  train: TrainView,
  f: number,
): { readonly route: Route; readonly headM: number; readonly nowM: number } | null {
  const own = routeOf(sections, train.sections, train.direction);
  if (own === null) return null;
  const nowM = headOn(own, train) as number;
  if (before === undefined || f >= 1 || before.direction !== train.direction) {
    return { route: own, headM: nowM, nowM };
  }
  const joined = across(before, train);
  const route = joined === null ? null : routeOf(sections, joined, train.direction);
  const from = route === null ? null : headOn(route, before);
  const to = route === null ? null : headOn(route, train);
  if (route === null || from === null || to === null || to < from) {
    return { route: own, headM: nowM, nowM };
  }
  return { route, headM: from + (to - from) * Math.max(0, f), nowM: to };
}

function trainValue(
  sections: Sections,
  before: TrainView | undefined,
  train: TrainView,
  f: number,
  wheels: number,
): TrainValue | null {
  const placed = placing(sections, before, train, f);
  if (placed === null) return null;
  const { route, headM, nowM } = placed;
  const uHead = unitsAt(route, headM);
  const uTail = unitsAt(route, headM - train.length);
  const n = carsOf(train.length);
  const span = uHead - uTail;
  const gap = Math.min(COUPLING, span / (4 * n));
  const car = (span - (n - 1) * gap) / n;
  const cars: CarValue[] = [];
  for (let i = 0; i < n; i++) {
    const rear = uTail + i * (car + gap);
    const middle = rear + car / 2;
    if (!onRoute(route, middle)) continue;
    const mid = spotAt(route, middle);
    const back = spotAt(route, rear);
    const front = spotAt(route, rear + car);
    // Across a curve, the car is the chord between its ends, as a real one lies over its bogies.
    const chord = back.area === front.area && back.area === mid.area;
    cars.push({
      ...mid,
      at: chord ? [(back.at[0] + front.at[0]) / 2, (back.at[1] + front.at[1]) / 2] : mid.at,
      heading: chord ? bearing(back.at, front.at) : mid.heading,
      up: chord ? (back.up + front.up) / 2 : mid.up,
      pitch: chord
        ? climb(front.up - back.up, Math.hypot(front.at[0] - back.at[0], front.at[1] - back.at[1]))
        : mid.pitch,
      length: chord ? Math.hypot(car, front.up - back.up) : car,
      index: i,
      lean: 0,
    });
  }
  const start = startsOf(route).get(train.sections[0] ?? '') ?? 0;
  const tail = onRoute(route, uTail) ? spotAt(route, uTail) : null;
  return {
    id: train.id,
    headcode: train.headcode,
    length: train.length,
    wheels,
    cars,
    head: onRoute(route, uHead) ? spotAt(route, uHead) : null,
    // Facing back, so what climbs the way the train runs falls away the way they face.
    tail:
      tail === null
        ? null
        : {
            ...tail,
            heading: (tail.heading + 180) % 360,
            pitch: tail.pitch === 0 ? 0 : -tail.pitch,
          },
    along: headM - start,
    viewAlong: nowM - start,
    speed: train.speed,
    emergency: train.emergency !== undefined,
    flashing: false,
  };
}

/** Where `offset` metres along a section, from its first end, is, or null for one on no board. */
export function spotOn(track: TrackIndex, id: SectionId, offset: number): Spot | null {
  const route = routeOf(track.sections, [id], 'up');
  return route === null ? null : spotAt(route, unitsAt(route, offset));
}

/** Where an incident happened, on its board, or null if the scene can't place it. */
function incidentAt(
  track: TrackIndex,
  view: PanelView,
  trains: ReadonlyMap<TrainId, TrainValue>,
  incident: Incident,
): { readonly area: AreaId; readonly at: BoardPoint } | null {
  const ends = (id: TrainId): Spot[] => {
    const t = trains.get(id);
    return t === undefined ? [] : [t.head, t.tail].flatMap((s) => (s === null ? [] : [s]));
  };
  switch (incident.kind) {
    case 'pointsMovedUnderTrain':
    case 'runThrough':
    case 'derailment':
      return track.points.get(incident.points) ?? null;
    case 'collision': {
      // Where the two trains' nearest ends are: where they met.
      let best: { readonly area: AreaId; readonly at: BoardPoint } | null = null;
      let gap = Infinity;
      for (const a of ends(incident.trains[0])) {
        for (const b of ends(incident.trains[1])) {
          const d = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.up - b.up);
          if (a.area !== b.area || d >= gap) continue;
          gap = d;
          best = { area: a.area, at: [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2] };
        }
      }
      return best;
    }
    case 'obstructionStruck': {
      const offset = view.sections[incident.section]?.obstruction;
      const lies = offset === undefined ? null : spotOn(track, incident.section, offset);
      return lies ?? ends(incident.train)[0] ?? null;
    }
    case 'spad':
    case 'authorityOverrun':
      return ends(incident.train)[0] ?? null;
  }
}

/** A set of points' blades, from 0 at normal to 1 at reverse, at railway time `at`. */
function bladesAt(view: PanelView, memories: Feed['points'], id: PointsId, at: number): number {
  const lying = view.points[id]?.lying ?? 'normal';
  if (lying !== 'moving') return lying === 'normal' ? 0 : 1;
  const memory = memories[id];
  const since = memory?.since ?? at;
  const k = Math.min(Math.max((at - since) / THROW_MS, 0), HOLD);
  return (memory?.from ?? 'normal') === 'normal' ? k : 1 - k;
}

const EMPTY: Omit<SceneValues, 'at'> = {
  trains: [],
  blades: {},
  lamps: {},
  obstructions: [],
  incidents: [],
};

/** The view at or before railway time `at`: what everything but the trains is drawn from. */
export function shownView(feed: Feed, at: number): PanelView | undefined {
  const latest = feed.latest?.view;
  const before = feed.previous?.view;
  return latest !== undefined && before !== undefined && at < latest.at ? before : latest;
}

/**
 * What the scene draws at railway time `at`, from the feed's views. Trains are placed between the
 * two views, and everything else is as the view at or before `at` has it.
 */
export function sceneOf(track: TrackIndex, feed: Feed, at: number): SceneValues {
  const latest = feed.latest?.view;
  const shown = shownView(feed, at);
  if (latest === undefined || shown === undefined) return { at, ...EMPTY };
  const before = feed.previous?.view;
  const f =
    before === undefined || latest.at === before.at
      ? 1
      : (at - before.at) / (latest.at - before.at);
  const earlier = new Map((before?.trains ?? []).map((t) => [t.id, t]));
  const k = Math.min(Math.max(f, 0), 1);
  const trains = latest.trains.flatMap((t) => {
    const now = feed.rolled[t.id] ?? 0;
    const was = feed.rolledBefore[t.id] ?? now;
    const wheels = (was + (now - was) * k) / track.metresPerUnit;
    const value = trainValue(track.sections, earlier.get(t.id), t, f, wheels);
    return value === null ? [] : [value];
  });
  const byId = new Map(trains.map((t) => [t.id, t]));
  const blades: Record<PointsId, number> = {};
  const memories = shown === latest ? feed.points : feed.earlier;
  for (const id of track.points.keys()) blades[id] = bladesAt(shown, memories, id, at);
  const lamps: Record<SignalId, Aspect> = {};
  for (const [id, s] of Object.entries(shown.signals)) lamps[id] = s.lamp;
  const obstructions = Object.entries(shown.sections).flatMap(([id, s]) => {
    const spot = s.obstruction === undefined ? null : spotOn(track, id, s.obstruction);
    return spot === null ? [] : [spot];
  });
  const happened = shown.incidents.flatMap((incident) => {
    const where = incidentAt(track, shown, byId, incident);
    return where === null ? [] : [{ incident, ...where }];
  });
  return {
    at,
    trains: wrecked(
      trains,
      happened.map(({ incident, at: met }) => ({ incident, met })),
      { points: track.points, views: shown.trains, at },
    ),
    blades,
    lamps,
    obstructions,
    incidents: happened.map(({ incident, area, at: met }) => ({
      kind: incident.kind,
      time: incident.at,
      area,
      at: met,
    })),
  };
}
