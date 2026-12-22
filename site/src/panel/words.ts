// What the panel shows, in words, for hovering: so a visitor needn't know the colours.
import type {
  CabAuthority,
  Layout,
  PanelView,
  PointsId,
  SectionId,
  SectionView,
  SignalId,
  TrainView,
} from 'signal-box';

/** How a section is lit: what its area's interlocking believes, most restrictive first. */
export type SectionLight = 'occupied' | 'unknown' | 'locked' | 'clear';

export function sectionLight(section: SectionView): SectionLight {
  if (section.indication === true) return 'occupied';
  if (section.indication === 'unknown') return 'unknown';
  if (section.lockedBy.length > 0) return 'locked';
  return 'clear';
}

/** Why a section is suspect, in words for its hover. */
const SUSPECT: Record<NonNullable<SectionView['suspect']>, string> = {
  vanished: 'it went clear with a train in it, and nothing explains it',
  reachable: 'a train that vanished could have run on to it',
  report: 'a train reports itself on it',
  detectors: 'its track circuit and axle counter disagree',
};

/** A fault on a section, in words for its hover. */
const SECTION_FAULT: Record<NonNullable<SectionView['faults']>[number], string> = {
  trackCircuitClear: 'Its track circuit lies: it reads clear, whatever is on it.',
  axleCounterClear: 'Its axle counter lies: it reads clear, whatever it has counted.',
  axleCounterDisturbed: 'Its axle counter is losing its count.',
};

const list = (items: readonly string[]): string =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;

export function sectionWords(layout: Layout, view: PanelView, id: SectionId): string {
  const section = view.sections[id];
  if (section === undefined) return id;
  const area = layout.sections.find((s) => s.id === id)?.area ?? '';
  const name = layout.areas.find((a) => a.id === area)?.name ?? area;
  const words = [`Section ${id}, in ${name}.`];
  switch (sectionLight(section)) {
    case 'occupied':
      words.push('The interlocking believes it occupied.');
      break;
    case 'unknown':
      words.push("The interlocking doesn't know whether it's clear, so treats it as occupied.");
      break;
    case 'locked':
      words.push(`Locked in route ${list(section.lockedBy)}.`);
      break;
    case 'clear':
      words.push('The interlocking believes it clear.');
      break;
  }
  if (section.failed) {
    words.push('Its track circuit has failed, so it reports occupied whatever is on it.');
  }
  if (section.suspect !== undefined) {
    words.push(
      `Its interlocking suspects it, so treats it as occupied: ${SUSPECT[section.suspect]}.`,
    );
  }
  for (const fault of section.faults ?? []) words.push(SECTION_FAULT[fault]);
  // An axle counter that has counted nothing in, and lost nothing, says nothing worth reading.
  if (section.axleCounter?.disturbed === true) {
    words.push('Its axle counter has lost its count, and reads occupied until it is reset.');
  } else if ((section.axleCounter?.count ?? 0) > 0) {
    words.push(`Its axle counter has counted ${String(section.axleCounter?.count)} in.`);
  }
  if (section.obstruction !== undefined) {
    words.push(`Something lies on the line, ${String(section.obstruction)} m along it.`);
  }
  if (section.hidden === true) {
    words.push('A lie hides what is on it from its interlocking.');
  }
  const believed = section.indication !== false;
  if (section.occupied && !believed) words.push('The plant has a train on it all the same.');
  if (!section.occupied && believed) words.push('The plant has nothing on it.');
  return words.join(' ');
}

/** What lies on a section, by the section it's on, or nothing once it's cleared away. */
export function obstructionWords(view: PanelView, id: SectionId): string | undefined {
  const metres = view.sections[id]?.obstruction;
  if (metres === undefined) return undefined;
  const where = `Something lies on the line, ${String(metres)} m along section ${id}.`;
  const struck = view.incidents.some((i) => i.kind === 'obstructionStruck' && i.section === id);
  return struck ? `${where} A train has struck it.` : where;
}

export function pointsWords(view: PanelView, id: PointsId): string {
  const points = view.points[id];
  if (points === undefined) return id;
  const words = [
    points.lying === 'moving' ? `Points ${id}, moving.` : `Points ${id}, lying ${points.lying}.`,
  ];
  if (points.lockedBy.length > 0) {
    words.push(
      `Locked by route ${list(points.lockedBy)}${points.wanted === null ? '' : `, set ${points.wanted}`}.`,
    );
  }
  if (points.detected === 'unknown') {
    words.push("The interlocking doesn't know where they lie.");
  } else if (points.outOfCorrespondence === true) {
    words.push(
      "Their detection didn't follow the last throw, so the interlocking counts them undetected until they're thrown again.",
    );
  } else if (points.detected === 'none') {
    words.push('The interlocking detects them in neither position.');
  }
  if (points.fault?.kind === 'detectionStuck') {
    words.push(`Their detection lies: it is stuck ${points.fault.position}, wherever they lie.`);
  } else if (points.fault?.kind === 'detectionBypassed') {
    words.push('Their detection is bypassed: it reports where working points would lie.');
  }
  if (points.hidden === true) words.push('The lie hides where they really lie.');
  return words.join(' ');
}

export function signalWords(layout: Layout, view: PanelView, id: SignalId): string {
  const signal = view.signals[id];
  const label = layout.signals.find((s) => s.id === id)?.label ?? id;
  if (signal === undefined) return label;
  const words = [`Signal ${label}, showing ${signal.lamp}.`];
  if (signal.aspect === 'proceed' && signal.lamp === 'danger') {
    words.push(
      'Its area commanded proceed, but the lamp has dropped to danger: the area went quiet.',
    );
  }
  const set = layout.routeTable.filter(
    (r) => r.entrance === id && (view.routes[r.id]?.phase ?? 'unset') !== 'unset',
  );
  for (const route of set) {
    words.push(`Route ${route.id} is ${phaseWords(view.routes[route.id]?.phase)} from it.`);
  }
  return words.join(' ');
}

/** A set route's phase, in words. */
function phaseWords(phase: PanelView['routes'][string]['phase'] | undefined): string {
  switch (phase) {
    case 'cleared':
      return 'set and cleared';
    case 'approachLocked':
      return 'cancelled but approach locked';
    case 'releasing':
      return 'releasing';
    default:
      return 'set';
  }
}

/** Where an end of authority is, in words. */
export function authorityWords(layout: Layout, authority: CabAuthority): string {
  if (authority === null) return 'no authority';
  const { end } = authority;
  const label = (id: string) => layout.signals.find((s) => s.id === id)?.label ?? id;
  if ('signal' in end) return `authority to signal ${label(end.signal)}`;
  return `authority to the edge at ${end.joint}`;
}

export function trainWords(layout: Layout, train: TrainView): string {
  const words = [
    `Train ${train.headcode}, at ${String(Math.round(train.speed * 3.6))} km/h, with ${authorityWords(layout, train.authority)}.`,
  ];
  if (train.radioCut) words.push('Its radio is cut.');
  if (train.emergency !== undefined) {
    words.push('It is under an emergency stop: something unexpected lies ahead of it.');
  }
  words.push(
    train.node === null ? 'No computer is running for it.' : `Its computer runs on ${train.node}.`,
  );
  return words.join(' ');
}

/** Whether a train stands with no authority: stopped, and waiting for the railway. */
export function standing(train: TrainView): boolean {
  return train.speed === 0 && train.authority === null;
}
