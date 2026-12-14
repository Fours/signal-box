// The railway's own faults, as Rehearsal draws them beside its own (milestone 4, "Faults of the
// railway's own"): each a kind that lands on the run's world, drawn from the plan stream, and
// carried out by the plant as an input, so each beginning and end is in its notes (decision 0018).
// Every one fails to the safe side, or is the train's own fault, which no interlocking prevents.
import type { Chance, OwnFaultOptions, WorldFault } from '@kylewillett/troupe/rehearsal';
import type { Layout } from '../layout/index.js';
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
 * The trains a train fault's number is drawn from: the number is taken modulo how many are on the
 * railway as the fault begins, so this only needs to be at least the most there ever are.
 */
const TRAIN_NUMBERS = 10;

/** The length of the layout's shortest overlap, in metres, whole sections summed. */
export function shortestOverlap(layout: Layout): number {
  const lengths = new Map(layout.sections.map((s) => [s.id, s.length]));
  let shortest = Infinity;
  for (const route of layout.routeTable) {
    if (route.overlap === null) continue;
    const length = route.overlap.steps.reduce((sum, s) => sum + (lengths.get(s.section) ?? 0), 0);
    shortest = Math.min(shortest, length);
  }
  return shortest;
}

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
 * The plant's fault for one of Rehearsal's on the world: its kind, from the fault's name, and the
 * rest from its data. The plant checks what's in it.
 * @throws TypeError for a kind that isn't the railway's, or data that isn't an object.
 */
export function railwayFaultOf(fault: WorldFault): RailwayFault {
  if (!(RAILWAY_FAULT_KINDS as readonly string[]).includes(fault.world)) {
    throw new TypeError(`${fault.world} isn't one of the railway's faults`);
  }
  const { data } = fault;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new TypeError(`A ${fault.world} fault needs an object for its data`);
  }
  return { ...(data as Record<string, unknown>), kind: fault.world } as unknown as RailwayFault;
}
