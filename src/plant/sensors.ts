// What the field's sensors read, given the truth and the faults under way (milestone 5, T2): the
// one place that says how each fault changes a reading, for the field's reports and for the step's
// judgement of what each lie hides. A lie reports what it says, whatever else is wrong with the
// sensor, and of two lies on one set of points, the one that began first is the one reported.
import type { Detection } from '../field/index.js';
import type { PointsId, SectionId } from '../layout/index.js';
import type { ActiveFault, PlantState, PointsState } from './types.js';

/** The faults under way, indexed for reading the sensors. */
export interface Faulted {
  /** The sections whose track circuits have failed to occupied, by hand or by a fault. */
  readonly failed: ReadonlySet<SectionId>;
  /** The points that read detected in neither position. */
  readonly undetected: ReadonlySet<PointsId>;
  /** The lie each lying track circuit reports under, the first begun, by section. */
  readonly trackCircuitClear: ReadonlyMap<SectionId, ActiveFault>;
  /** The lie each lying axle counter reports under, the first begun, by section. */
  readonly axleCounterClear: ReadonlyMap<SectionId, ActiveFault>;
  /** The lie each set of lying points reports under, the first begun, by points. */
  readonly detection: ReadonlyMap<PointsId, ActiveFault>;
}

/**
 * The faults under way as the sensors read them. A `trackCircuitClear` on a crossing's section
 * lies for its partner too, since the two share one track circuit.
 */
export function faulted(
  state: Pick<PlantState, 'failedTrackCircuits' | 'faults'>,
  partner: ReadonlyMap<SectionId, SectionId>,
): Faulted {
  const failed = new Set(state.failedTrackCircuits);
  const undetected = new Set<PointsId>();
  const trackCircuitClear = new Map<SectionId, ActiveFault>();
  const axleCounterClear = new Map<SectionId, ActiveFault>();
  const detection = new Map<PointsId, ActiveFault>();
  const first = <K>(map: Map<K, ActiveFault>, key: K, active: ActiveFault): void => {
    if (!map.has(key)) map.set(key, active);
  };
  for (const active of state.faults) {
    const { fault } = active;
    switch (fault.kind) {
      case 'trackCircuitFailed':
        failed.add(fault.section);
        break;
      case 'pointsUndetected':
        undetected.add(fault.points);
        break;
      case 'trackCircuitClear': {
        first(trackCircuitClear, fault.section, active);
        const other = partner.get(fault.section);
        if (other !== undefined) first(trackCircuitClear, other, active);
        break;
      }
      case 'axleCounterClear':
        first(axleCounterClear, fault.section, active);
        break;
      case 'detectionStuck':
      case 'detectionBypassed':
        first(detection, fault.points, active);
        break;
      default:
        break;
    }
  }
  return { failed, undetected, trackCircuitClear, axleCounterClear, detection };
}

/** Whether a section's track circuit reads occupied. Unknown sections read occupied. */
export function trackCircuitReads(state: PlantState, f: Faulted, id: SectionId): boolean {
  if (f.trackCircuitClear.has(id)) return false;
  return f.failed.has(id) || (state.sections[id]?.occupied ?? true);
}

/** What a section's axle counter reads, or null for a section with none. */
export function axleCounterReads(
  state: PlantState,
  f: Faulted,
  id: SectionId,
): { readonly occupied: boolean; readonly disturbed: boolean } | null {
  const counter = state.axleCounters[id];
  if (counter === undefined) return null;
  if (f.axleCounterClear.has(id)) return { occupied: false, disturbed: false };
  const { count, disturbed } = counter;
  return { occupied: count > 0 || disturbed, disturbed };
}

/** Where the field reports a set of points detected. */
export function detectionReads(state: PlantState, f: Faulted, id: PointsId): Detection {
  const lie = f.detection.get(id);
  if (lie !== undefined) {
    if (lie.fault.kind === 'detectionStuck') return lie.fault.position;
    return detectionOf(lie.bypass);
  }
  if (f.undetected.has(id)) return 'none';
  return detectionOf(state.points[id]);
}

const detectionOf = (points: PointsState | undefined): Detection =>
  points === undefined || points.lying === 'moving' ? 'none' : points.lying;
