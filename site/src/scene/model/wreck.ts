// How a train stands after an incident (milestone 6, T7), as plain values: the cars of two trains
// that met, buckled at the joint, with their lights flashing; the car over points that moved under
// it, tipped off the rails; and a train that ran through points set against it, or was derailed by
// them, skewed on them. The plant has every train on its track, so this is only how the incident it
// recorded is drawn, where it recorded it. The plant doesn't say which train the points moved
// under, or stop it, so the car over them is tipped for as long as the panel draws the violation.
import type { AreaId, BoardPoint, Incident, PointsId, TrainId, TrainView } from 'signal-box';
import type { Spot } from './route.ts';
import type { CarValue, TrainValue } from './scene.ts';

/** How far the two cars nearest a collision swing off their line, in degrees: the end one most. */
const BUCKLE = { end: 20, next: -9, lean: 5 } as const;
/** A car tipped off the rails: how far over, how far round, and how far to the side, in units. */
const TIP = { lean: 24, swing: 7, aside: 0.55 } as const;
/** A car skewed on points it ran through. */
const SKEW = { lean: 7, swing: 6 } as const;
/** How long points moved under a train have its car tipped, in ms of railway time. */
export const TIPPED_MS = 30_000;

type End = 'head' | 'tail';

const along = (heading: number, by: number): BoardPoint => {
  const r = (heading * Math.PI) / 180;
  return [Math.sin(r) * by, -Math.cos(r) * by];
};
const add = (a: BoardPoint, b: BoardPoint): BoardPoint => [a[0] + b[0], a[1] + b[1]];
const apart = (a: BoardPoint, b: BoardPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The point of a car at its head or its tail end. */
const endOf = (car: CarValue, end: End): BoardPoint =>
  add(car.at, along(car.heading, (end === 'head' ? 0.5 : -0.5) * car.length));

/** A car swung `degrees` round its inner end, the one away from `outer`, and leant. */
function swung(car: CarValue, outer: End, degrees: number, lean: number): CarValue {
  const inner = endOf(car, outer === 'head' ? 'tail' : 'head');
  const heading = (car.heading + degrees + 360) % 360;
  const half = along(heading, (outer === 'head' ? 0.5 : -0.5) * car.length);
  return { ...car, heading, at: add(inner, half), lean };
}

/** A train with some of its cars moved, and the lights at its ends moved with them. */
function withCars(train: TrainValue, cars: readonly CarValue[]): TrainValue {
  const lights = (spot: Spot | null, end: End): Spot | null => {
    const i = end === 'head' ? cars.length - 1 : 0;
    const [was, now] = [train.cars[i], cars[i]];
    if (spot === null || was === undefined || now === undefined || was === now) return spot;
    // The end car may be through a portal, with the lights beyond this one.
    if (apart(endOf(was, end), spot.at) > was.length / 2) return spot;
    const heading = end === 'head' ? now.heading : (now.heading + 180) % 360;
    return { ...spot, at: endOf(now, end), heading };
  };
  return { ...train, cars, head: lights(train.head, 'head'), tail: lights(train.tail, 'tail') };
}

/** A train whose end nearest `met` buckled there, to the side `side` says, with its lights flashing. */
function buckled(train: TrainValue, met: BoardPoint, side: 1 | -1): TrainValue {
  const flashing = { ...train, flashing: true };
  const gap = (spot: Spot | null) => (spot === null ? Infinity : apart(spot.at, met));
  const end: End = gap(train.head) <= gap(train.tail) ? 'head' : 'tail';
  const order = end === 'head' ? train.cars.length - 1 : 0;
  const last = train.cars[order];
  // On a crossing the trains can meet side on, with neither end near the other's.
  if (last === undefined || apart(endOf(last, end), met) > last.length) return flashing;
  const inner = order + (end === 'head' ? -1 : 1);
  const next = train.cars[inner];
  const cars = [...train.cars];
  let from: BoardPoint = [0, 0];
  if (next !== undefined) {
    const bent = swung(next, end, side * BUCKLE.next, 0);
    const [was, now] = [endOf(next, end), endOf(bent, end)];
    from = [now[0] - was[0], now[1] - was[1]];
    cars[inner] = bent;
  }
  const lean = side * BUCKLE.lean;
  cars[order] = swung({ ...last, at: add(last.at, from) }, end, side * BUCKLE.end, lean);
  return withCars(flashing, cars);
}

/** A train with its car nearest `at` moved by `move`, if one is that near. */
function carAt(
  train: TrainValue,
  area: AreaId,
  at: BoardPoint,
  move: (car: CarValue) => CarValue,
): TrainValue {
  let best: CarValue | undefined;
  for (const c of train.cars) {
    if (c.area !== area || apart(c.at, at) > c.length) continue;
    if (best === undefined || apart(c.at, at) < apart(best.at, at)) best = c;
  }
  if (best === undefined) return train;
  const off = best;
  return withCars(
    train,
    train.cars.map((c) => (c === off ? move(c) : c)),
  );
}

const tipped = (car: CarValue): CarValue => ({
  ...car,
  at: add(car.at, along(car.heading + 90, TIP.aside)),
  heading: (car.heading + TIP.swing) % 360,
  lean: TIP.lean,
});
const skewed = (car: CarValue): CarValue => swung(car, 'head', SKEW.swing, SKEW.lean);

/** What placing a wreck needs: the points, the view's trains, and the railway time drawn. */
export interface WreckContext {
  readonly points: ReadonlyMap<PointsId, { readonly area: AreaId; readonly at: BoardPoint }>;
  readonly views: readonly TrainView[];
  readonly at: number;
}

/**
 * The trains as the incidents so far left them. `met` is where each collision was, in the order of
 * `incidents`, as the scene placed it.
 */
export function wrecked(
  trains: readonly TrainValue[],
  incidents: readonly {
    readonly incident: Incident & { readonly at: number };
    readonly met: BoardPoint;
  }[],
  { points, views, at }: WreckContext,
): readonly TrainValue[] {
  if (incidents.length === 0) return trains;
  const stand = new Map(trains.map((t) => [t.id, t]));
  const change = (id: TrainId, to: (t: TrainValue) => TrainValue) => {
    const t = stand.get(id);
    if (t !== undefined) stand.set(id, to(t));
  };
  for (const { incident, met } of incidents) {
    if (incident.kind === 'collision') {
      change(incident.trains[0], (t) => buckled(t, met, 1));
      change(incident.trains[1], (t) => buckled(t, met, -1));
    } else if (incident.kind === 'runThrough' || incident.kind === 'derailment') {
      const p = points.get(incident.points);
      if (p !== undefined) change(incident.train, (t) => carAt(t, p.area, p.at, skewed));
    } else if (incident.kind === 'pointsMovedUnderTrain' && at - incident.at <= TIPPED_MS) {
      const p = points.get(incident.points);
      const over = views.filter((v) => v.sections.includes(incident.section));
      if (p !== undefined)
        for (const v of over) change(v.id, (t) => carAt(t, p.area, p.at, tipped));
    }
  }
  return [...stand.values()];
}
