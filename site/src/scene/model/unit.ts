// A train as a modern multiple unit (milestone 6, "Trains: modern multiple units", decision 0030):
// a fixed set of 23 m cars, as many as fill the train's length, with a driving car at each end and
// plain cars between. Its details are picked from its id with a seed, so a train looks the same in
// every area, every time it's built, live and in a replay. A unit has no front: it turns round in
// a platform by its driver changing ends, and the view says only which way it runs, never which
// end led last. So each car's details mirror the car at the other end, and a unit that turns round
// looks just as it did, with nothing remembered. Plain values: render/ builds the meshes.
import type { TrainId } from 'signal-box';

/** A unit's car, in metres: a train is as many as fill its length. */
export const CAR_M = 23;
/** The most triangles a unit may draw, cars, bogies, wheels and displays together. */
export const UNIT_TRIANGLES = 50_000;

/** How many cars a train of `length` metres is drawn with. */
export function carsOf(length: number): number {
  return Math.max(1, Math.round(length / CAR_M));
}

/** The shape of a driving car's cab: a sloped nose, or a flatter one with a gangway door. */
export type Nose = 'sloped' | 'gangway';
/** What's on a car's roof: nothing much, a row of vents, or an exhaust and its silencer. */
export type Roof = 'plain' | 'vents' | 'exhaust';

export interface CarDesign {
  readonly kind: 'driving' | 'plain';
  /** How many bays of windows it has between its doors' ends. */
  readonly bays: number;
  /** Its doors along each side: two pairs, near the car's ends, or three. */
  readonly doors: 2 | 3;
  readonly roof: Roof;
}

/** A car as it's built: its design, its unit's nose, and whether it has a cab at its front or back. */
export interface CarBuild {
  readonly car: CarDesign;
  readonly nose: Nose;
  readonly front: boolean;
  readonly back: boolean;
}

const NOSES: readonly Nose[] = ['sloped', 'gangway'];
const DRIVING_BAYS = [2, 3] as const;
const PLAIN_BAYS = [3, 4] as const;
const PLAIN_DOORS: readonly (2 | 3)[] = [2, 2, 3];
const DRIVING_ROOFS: readonly Roof[] = ['exhaust', 'vents'];
const PLAIN_ROOFS: readonly Roof[] = ['plain', 'vents', 'exhaust'];

/** A unit's cars as they're built, from one end to the other, with a cab at each end. */
export function buildsOf(design: UnitDesign): CarBuild[] {
  const n = design.cars.length;
  return design.cars.map((car, i) => ({
    car,
    nose: design.nose,
    front: i === n - 1,
    back: i === 0,
  }));
}

export interface UnitDesign {
  readonly id: TrainId;
  readonly nose: Nose;
  /** The unit's number, on its cab fronts, from its id. */
  readonly number: string;
  /** Its cars from one end to the other, mirrored, so either end reads the same. */
  readonly cars: readonly CarDesign[];
}

/** FNV-1a over a string: an id's seed. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A seeded stream in [0, 1): Mulberry32, as render/'s. */
function stream(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A train's unit: its cars from its length, and its details from its id. */
export function unitOf(id: TrainId, length: number): UnitDesign {
  const r = stream(hash(id));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
  const nose = pick(NOSES);
  const number = String(150_000 + Math.floor(r() * 9_000) * 10 + Math.floor(r() * 10)).replace(
    /^(\d{3})(\d{3})$/,
    '$1 $2',
  );
  const n = carsOf(length);
  const half: CarDesign[] = [];
  for (let i = 0; i < Math.ceil(n / 2); i++) {
    const driving = i === 0;
    half.push({
      kind: driving ? 'driving' : 'plain',
      bays: driving ? pick(DRIVING_BAYS) : pick(PLAIN_BAYS),
      doors: driving ? 2 : pick(PLAIN_DOORS),
      roof: driving ? pick(DRIVING_ROOFS) : pick(PLAIN_ROOFS),
    });
  }
  const cars = [...half, ...half.slice(0, Math.floor(n / 2)).reverse()];
  return { id, nose, number, cars };
}

/** A unit's design as one string, equal for equal designs: what the probe reports. */
export function signatureOf(design: UnitDesign): string {
  const cars = design.cars.map(
    (c) => `${c.kind[0] ?? ''}${String(c.bays)}${String(c.doors)}${c.roof[0] ?? ''}`,
  );
  return `${design.id}:${design.nose}:${design.number}:${cars.join('-')}`;
}
