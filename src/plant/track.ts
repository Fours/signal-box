// The track as a train finds it: what lies beyond each joint, following the points as they lie.
import type {
  Direction,
  JointId,
  Layout,
  Points,
  PointsId,
  Section,
  SectionId,
  SignalId,
  Step,
} from '../layout/index.js';
import type { PointsState } from './types.js';

/** The layout indexed for walking along it, worked out once when the plant is created. */
export interface Track {
  readonly sections: ReadonlyMap<SectionId, Section>;
  /** The sections that meet at each joint. */
  readonly sectionsAt: ReadonlyMap<JointId, readonly SectionId[]>;
  readonly pointsAt: ReadonlyMap<JointId, Points>;
  /** The signal on each section facing each of its ends, keyed by `signalKey`. */
  readonly signals: ReadonlyMap<string, SignalId>;
  /** Joints with buffer stops. Every other end of the track is the edge of the layout. */
  readonly buffers: ReadonlySet<JointId>;
  /** Each crossed section's partner, which shares its track circuit. */
  readonly partner: ReadonlyMap<SectionId, SectionId>;
}

export function trackOf(layout: Layout): Track {
  const sectionsAt = new Map<JointId, SectionId[]>();
  for (const s of layout.sections) {
    for (const end of s.ends) sectionsAt.set(end, [...(sectionsAt.get(end) ?? []), s.id]);
  }
  const partner = new Map<SectionId, SectionId>();
  for (const {
    sections: [a, b],
  } of layout.crossings) {
    partner.set(a, b);
    partner.set(b, a);
  }
  return {
    sections: new Map(layout.sections.map((s) => [s.id, s])),
    sectionsAt,
    pointsAt: new Map(layout.points.map((p) => [p.joint, p])),
    signals: new Map(layout.signals.map((s) => [signalKey(s.section, s.end), s.id])),
    buffers: new Set(layout.joints.filter((j) => j.buffers === true).map((j) => j.id)),
    partner,
  };
}

export const signalKey = (section: SectionId, joint: JointId): string => `${section}@${joint}`;

export function sectionOf(track: Track, id: SectionId): Section {
  const section = track.sections.get(id);
  if (section === undefined) throw new RangeError(`No section ${id} in the plant`);
  return section;
}

export const lengthOf = (track: Track, id: SectionId): number => sectionOf(track, id).length;

/** The joint a train moving along a step is heading for. */
export function aheadOf(track: Track, step: Step): JointId {
  const [first, second] = sectionOf(track, step.section).ends;
  return step.direction === 'up' ? second : first;
}

/** The step the other way along the same section. */
export const reversed = (step: Step): Step => ({
  section: step.section,
  direction: step.direction === 'up' ? 'down' : 'up',
});

/** What a train finds as it passes a joint from a section. */
export type Beyond =
  | { readonly kind: 'step'; readonly step: Step }
  | { readonly kind: 'end'; readonly joint: JointId; readonly buffers: boolean }
  /** Facing points that are moving, so there's no telling which leg it takes. */
  | { readonly kind: 'moving'; readonly points: PointsId }
  /** Trailing points set against it, or moving. */
  | { readonly kind: 'against'; readonly points: PointsId };

/** What lies beyond `joint` for a train leaving `from` across it, as the points lie. */
export function beyond(
  track: Track,
  points: Readonly<Record<PointsId, { readonly lying: PointsState['lying'] }>>,
  from: SectionId,
  joint: JointId,
): Beyond {
  const p = track.pointsAt.get(joint);
  if (p !== undefined) {
    const lying = (points[p.id] as { readonly lying: PointsState['lying'] }).lying;
    if (from === p.toe) {
      if (lying === 'moving') return { kind: 'moving', points: p.id };
      return { kind: 'step', step: leaving(track, p[lying], joint) };
    }
    const leg = from === p.normal ? 'normal' : 'reverse';
    if (lying !== leg) return { kind: 'against', points: p.id };
    return { kind: 'step', step: leaving(track, p.toe, joint) };
  }
  const next = (track.sectionsAt.get(joint) ?? []).find((s) => s !== from);
  if (next === undefined) return { kind: 'end', joint, buffers: track.buffers.has(joint) };
  return { kind: 'step', step: leaving(track, next, joint) };
}

/** The step along `section` away from `joint`. */
function leaving(track: Track, section: SectionId, joint: JointId): Step {
  const direction: Direction = sectionOf(track, section).ends[0] === joint ? 'up' : 'down';
  return { section, direction };
}
