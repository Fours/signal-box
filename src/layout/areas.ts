// Where areas meet (decision 0013): which area each signal belongs to, and each area's fringe.
//
// A signal belongs to the area of the track it faces into, since that's the track it protects
// and that area commands its lamp. A boundary signal stands at the end of one area's section,
// facing into the next, so it belongs to the next. Routes stay inside their entrance signal's
// area, while approaches and overlaps may run into a neighbour: those sections are its fringe.
import type { AreaId, JointId, LayoutSpec, Route, SectionId, Signal, SignalId } from './types.js';

/**
 * The sections a train runs on into from a section through one of its ends: at points, from the
 * toe onto either leg or from a leg onto the toe, and at a plain joint, the other section there.
 */
export function sectionsBeyond(spec: LayoutSpec, from: SectionId, joint: JointId): SectionId[] {
  const points = spec.points.find((p) => p.joint === joint);
  if (points !== undefined) {
    if (from === points.toe) return [points.normal, points.reverse];
    return from === points.normal || from === points.reverse ? [points.toe] : [];
  }
  return spec.sections.filter((s) => s.id !== from && s.ends.includes(joint)).map((s) => s.id);
}

/**
 * The area a signal belongs to: the area of the track beyond it, or of its own section at the
 * end of the track. Undefined if its section isn't there. Where the track beyond is in two areas,
 * which only points across a boundary allow and the checks forbid, the first.
 */
export function areaOfSignal(spec: LayoutSpec, signal: Signal): AreaId | undefined {
  const areaOf = (id: SectionId) => spec.sections.find((s) => s.id === id)?.area;
  const own = areaOf(signal.section);
  if (own === undefined) return undefined;
  const [beyond] = sectionsBeyond(spec, signal.section, signal.end).flatMap((id) => {
    const area = areaOf(id);
    return area === undefined ? [] : [area];
  });
  return beyond ?? own;
}

/** The area each signal belongs to, for a layout whose references all resolve. */
export function signalAreas(spec: LayoutSpec): Record<SignalId, AreaId> {
  return Object.fromEntries(
    spec.signals.flatMap((signal) => {
      const area = areaOfSignal(spec, signal);
      return area === undefined ? [] : [[signal.id, area]];
    }),
  );
}

/**
 * Each area's fringe: the sections in other areas that its routes' approaches and overlaps run
 * over, in layout order. Every area has an entry, empty if it meets no other.
 */
export function fringes(
  spec: LayoutSpec,
  areas: Readonly<Record<SignalId, AreaId>>,
  routes: readonly Route[],
): Record<AreaId, SectionId[]> {
  const areaOf = new Map(spec.sections.map((s) => [s.id, s.area]));
  const reads = new Map<AreaId, Set<SectionId>>(spec.areas.map((a) => [a.id, new Set()]));
  for (const route of routes) {
    const area = areas[route.entrance];
    const fringe = area === undefined ? undefined : reads.get(area);
    if (fringe === undefined) continue;
    const sections = [...route.approach, ...(route.overlap?.steps ?? []).map((s) => s.section)];
    for (const id of sections) if (areaOf.get(id) !== area) fringe.add(id);
  }
  return Object.fromEntries(
    [...reads].map(([area, fringe]) => [
      area,
      spec.sections.filter((s) => fringe.has(s.id)).map((s) => s.id),
    ]),
  );
}
