// The railway's own faults, as Rehearsal draws them beside its own (milestone 4, "Faults of the
// railway's own"): each a kind that lands on the run's world, drawn from the plan stream, and
// carried out by the plant as an input, so each beginning and end is in its notes (decision 0018).
// Milestone 4's all fail to the safe side, or are the train's own fault, which no interlocking
// prevents. Milestone 5's lies don't: each makes a sensor report what isn't so (T2).
import type { JsonValue } from '@kylewillett/troupe';
import type { Chance, OwnFaultOptions, WorldFault } from '@kylewillett/troupe/rehearsal';
import { shortestOverlap, type Layout } from '../layout/index.js';
import type { RailwayFault, RailwayFaultKind } from '../plant/index.js';

/** Every kind of the railway's own faults, in the order they're declared to Rehearsal. */
export const RAILWAY_FAULT_KINDS: readonly RailwayFaultKind[] = [
  'radioCut',
  'radioLoss',
  'radioDelay',
  'pointsStuck',
  'pointsUndetected',
  'trackCircuitFailed',
  'lateBraking',
];

/**
 * Milestone 5's lies, with the two right-side faults that come with them, an axle counter losing
 * its count and an obstruction on the line, in the order they're declared to Rehearsal. They're
 * drawn only in the `lies` and `heavy` mixes, so the other mixes rehearse what milestone 4's did.
 */
export const LIE_FAULT_KINDS: readonly RailwayFaultKind[] = [
  'trackCircuitClear',
  'axleCounterClear',
  'axleCounterDisturbed',
  'detectionStuck',
  'detectionBypassed',
  'obstruction',
];

/**
 * Each lie's weight against milestone 4's kinds, at 1: set by T2's measure of how often each lands
 * on something it can hide (`npm run measure:lies`), so each hides something a few hundred times
 * in 10,000 seeds of the `lies` mix.
 */
export const LIE_WEIGHTS: Readonly<Record<string, number>> = {
  trackCircuitClear: 1,
  axleCounterClear: 1,
  axleCounterDisturbed: 1,
  detectionStuck: 1,
  detectionBypassed: 1,
  obstruction: 1,
};

/**
 * The trains a train fault's number is drawn from: the number is taken modulo how many are on the
 * railway as the fault begins, so this only needs to be at least the most there ever are.
 */
const TRAIN_NUMBERS = 10;

const train = (chance: Chance): number => chance.int(0, TRAIN_NUMBERS - 1);

/**
 * The railway's own faults for a layout, as Rehearsal's `faults.own` takes them: each on the
 * world, with its own lengths, weight 1, and a `draw` that picks what it lands on, from the
 * layout or by a train's number, and how bad it is. Late braking is drawn so the extra distance it
 * needs from line speed fits inside the layout's shortest overlap, since that's what an overlap is
 * for. A kind with nothing in the layout to land on is left out.
 */
export function railwayFaults(layout: Layout): Record<string, OwnFaultOptions> {
  const points = layout.points.map((p) => p.id);
  const sections = layout.sections.map((s) => s.id);
  const overlap = Math.floor(shortestOverlap(layout));
  const kinds: Record<string, OwnFaultOptions> = {
    radioCut: {
      world: true,
      lastingMs: [5_000, 90_000],
      draw: (chance) => ({ train: train(chance) }),
    },
    radioLoss: {
      world: true,
      lastingMs: [10_000, 120_000],
      draw: (chance) => ({ train: train(chance), loss: chance.int(10, 90) / 100 }),
    },
    radioDelay: {
      world: true,
      lastingMs: [10_000, 120_000],
      draw: (chance) => ({ train: train(chance), maxMs: chance.int(500, 10_000) }),
    },
  };
  if (points.length > 0) {
    kinds['pointsStuck'] = {
      world: true,
      lastingMs: [10_000, 120_000],
      draw: (chance) => ({ points: chance.pick(points) }),
    };
    kinds['pointsUndetected'] = {
      world: true,
      lastingMs: [10_000, 120_000],
      draw: (chance) => ({ points: chance.pick(points) }),
    };
  }
  kinds['trackCircuitFailed'] = {
    world: true,
    lastingMs: [10_000, 120_000],
    draw: (chance) => ({ section: chance.pick(sections) }),
  };
  if (Number.isFinite(overlap) && overlap >= 1) {
    kinds['lateBraking'] = {
      world: true,
      lastingMs: [30_000, 120_000],
      draw: (chance) => ({ train: train(chance), extraM: chance.int(1, overlap) }),
    };
  }
  return kinds;
}

/**
 * Milestone 5's lies and obstructions for a layout, as Rehearsal's `faults.own` takes them, each on
 * the world, with the spec's lengths and the weight T2 measured. The axle counter's kinds land
 * only on sections with one, the detection lies only on points, and an obstruction anywhere on any
 * section, whole metres from either end. A kind with nothing in the layout to land on is left out.
 * `axleCounterDisturbed` lasts as drawn, and its counter stays disturbed after, until it's reset.
 */
export function lieFaults(layout: Layout): Record<string, OwnFaultOptions> {
  const points = layout.points.map((p) => p.id);
  const sections = layout.sections.map((s) => s.id);
  const counted = layout.sections.filter((s) => s.axleCounter === true).map((s) => s.id);
  const lengths = new Map(layout.sections.map((s) => [s.id, s.length]));
  const of = (
    kind: string,
    lastingMs: readonly [number, number],
    draw: (chance: Chance) => JsonValue,
  ): Record<string, OwnFaultOptions> => ({
    [kind]: { world: true, lastingMs, weight: LIE_WEIGHTS[kind] ?? 1, draw },
  });
  return {
    ...of('trackCircuitClear', [5_000, 120_000], (chance) => ({ section: chance.pick(sections) })),
    ...(counted.length === 0
      ? {}
      : {
          ...of('axleCounterClear', [5_000, 120_000], (chance) => ({
            section: chance.pick(counted),
          })),
          ...of('axleCounterDisturbed', [10_000, 120_000], (chance) => ({
            section: chance.pick(counted),
          })),
        }),
    ...(points.length === 0
      ? {}
      : {
          ...of('detectionStuck', [10_000, 120_000], (chance) => ({
            points: chance.pick(points),
            position: chance.pick(['normal', 'reverse'] as const),
          })),
          ...of('detectionBypassed', [10_000, 120_000], (chance) => ({
            points: chance.pick(points),
          })),
        }),
    ...of('obstruction', [10_000, 120_000], (chance) => {
      const section = chance.pick(sections);
      const length = Math.floor(lengths.get(section) ?? 0);
      return { section, offset: chance.int(Math.min(1, length), Math.max(0, length - 1)) };
    }),
  };
}

/**
 * The plant's fault for one of Rehearsal's on the world: its kind, from the fault's name, and the
 * rest from its data. The plant checks what's in it.
 * @throws TypeError for a kind that isn't the railway's, or data that isn't an object.
 */
export function railwayFaultOf(fault: WorldFault): RailwayFault {
  const kinds: readonly string[] = [...RAILWAY_FAULT_KINDS, ...LIE_FAULT_KINDS];
  if (!kinds.includes(fault.world)) {
    throw new TypeError(`${fault.world} isn't one of the railway's faults`);
  }
  const { data } = fault;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new TypeError(`A ${fault.world} fault needs an object for its data`);
  }
  return { ...(data as Record<string, unknown>), kind: fault.world } as unknown as RailwayFault;
}
