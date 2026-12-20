// The faults a visitor makes on the panel (milestone 5), as the plant's own faults: each lie, an
// axle counter losing its count, and something dropped on the line. The panel names only the
// kind and where; the worker says the rest from the railway as it is, so a run's script still
// says everything that happened.
import type { Layout } from '../layout/index.js';
import type { PlantState, RailwayFault } from '../plant/index.js';
import type { PanelFault } from './protocol.js';

/** The kinds of fault the panel makes on a section. */
const ON_SECTIONS: ReadonlySet<string> = new Set([
  'trackCircuitClear',
  'axleCounterClear',
  'axleCounterDisturbed',
  'obstruction',
]);

/** The kinds of fault the panel makes on a set of points. */
const ON_POINTS: ReadonlySet<string> = new Set(['detectionStuck', 'detectionBypassed']);

/**
 * Where the fault lands: the section's or the points' id, or undefined for none, as for a fault
 * the page sent that isn't one.
 */
export function faultTarget(fault: PanelFault): string | undefined {
  if (typeof fault !== 'object' || (fault as unknown) === null) return undefined;
  const f = fault as unknown as Record<string, unknown>;
  const id = ON_SECTIONS.has(String(f['kind'])) ? f['section'] : f['points'];
  return typeof id === 'string' ? id : undefined;
}

/**
 * The plant's fault for what the visitor asked, or why it can't be made. Something dropped on the
 * line lies halfway along the section, and detection sticks where the points lie, so points that
 * are moving can't have it stuck until they lie.
 */
export function railwayFaultOf(
  layout: Layout,
  plant: PlantState,
  fault: PanelFault,
): RailwayFault | string {
  const kind = String((fault as unknown as Record<string, unknown>)['kind']);
  const target = faultTarget(fault);
  if (ON_SECTIONS.has(kind)) {
    const section = layout.sections.find((s) => s.id === target);
    if (section === undefined) return `There is no section ${String(target)}`;
    if ((kind === 'axleCounterClear' || kind === 'axleCounterDisturbed') && !section.axleCounter) {
      return `${section.id} has no axle counter`;
    }
    if (kind === 'obstruction') {
      return { kind, section: section.id, offset: Math.round(section.length / 2) };
    }
    return { kind: kind as 'trackCircuitClear', section: section.id };
  }
  if (ON_POINTS.has(kind)) {
    const points = layout.points.find((p) => p.id === target);
    if (points === undefined) return `There are no points ${String(target)}`;
    if (kind === 'detectionBypassed') return { kind, points: points.id };
    const lying = plant.points[points.id]?.lying;
    if (lying === undefined || lying === 'moving') {
      return `${points.id} are moving: their detection sticks once they lie`;
    }
    return { kind: 'detectionStuck', points: points.id, position: lying };
  }
  return 'Not a fault the panel makes';
}
