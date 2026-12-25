// What on the record could have caused an area's doubt (milestone 7, T7; decision 0034). A doubt
// that outlasts the faults, or a train an emergency stop left where it can't register again, makes
// a standstill `expected`, since only a signaller could end it. But only if a fault began it: an
// area that doubts for no reason has a bug, and nothing else on the railway would say so. So each
// is asked what the plant's record and the run's faults show at the moment it began.
import type { History } from '@kylewillett/troupe/rehearsal';
import {
  areaStreamId,
  DEFAULT_AREA_CYCLE_MS,
  DEFAULT_STALE_AFTER_MS,
  DEFAULT_TTL_MS,
  type EmergencyCause,
  type InterlockingEvent,
} from '../interlocking/index.js';
import type { AreaId, Layout, PointsId, SectionId } from '../layout/index.js';
import { trackOf, type RailwayFault, type TrainId } from '../plant/index.js';
import { valueAt, type AreaBeliefs, type Timeline } from './areas.js';
import { streamEvents } from './journal.js';
import { plantRecords, spansOf } from './notes.js';

/** What could have caused what an area doubted, from the record. */
export interface Causes {
  /** Whether a fault on the points could have put them out of correspondence at `at`. */
  readonly points: (area: AreaBeliefs, points: PointsId, at: number) => boolean;
  /**
   * Whether something could have made an area suspect a section at `at`, or any section it came to
   * suspect with it, since a train that vanished from one may be in any it could have reached.
   * Never one that began with a train vanishing from a section that didn't go clear just then.
   */
  readonly suspicion: (area: AreaBeliefs, section: SectionId, at: number) => boolean;
  /** Whether something but `train` could have made a section read occupied at `at`. */
  readonly occupied: (area: AreaBeliefs, section: SectionId, train: TrainId, at: number) => boolean;
  /**
   * Whether something could have left a train standing at `at`, short of anywhere it can register:
   * the first emergency stop or lapse it hasn't been sent on from since.
   */
  readonly stranded: (train: TrainId, at: number) => boolean;
}

/** A fault, from when it began until it ended, or null if it never did. */
interface Lasting {
  readonly from: number;
  readonly to: number | null;
}

/** A fault of the railway's own, on the train it landed on, if it was on one. */
interface OnRailway extends Lasting {
  readonly fault: RailwayFault;
  readonly train: TrainId | undefined;
}

/** What took a train's authority to move, by an area's journal. */
interface Halt {
  readonly area: AreaId;
  readonly time: number;
  /** Why it was stopped, or null if its authority lapsed. */
  readonly cause: EmergencyCause | null;
}

/** Whether a fault was under way at `at`, or had ended no more than `within` before. */
const recent = (f: Lasting, at: number, within: number): boolean =>
  f.from <= at && (f.to === null || at - f.to <= within);

/**
 * Whether what a fault did, or that it ended, could be news to an area at `at`: the field reports
 * it within the area's cycle, or within its cycle of coming back if it was away then (seeds 39 and
 * 146 of chaos `all`: a track circuit mended while the area's node was cut off, and its section
 * found clear for nothing 5 s after). One that came back knowing nothing of what the fault was on
 * hears of it when it next knows, however long the field took to answer (milestone 7, T8: seeds
 * 619 of `nodes` and 2068 of chaos `all`, heard 1.2 s and 0.6 s after the area was back).
 */
function shows(area: AreaBeliefs, f: OnRailway, at: number): boolean {
  let { to } = f;
  for (const a of area.away) {
    if (to !== null && a.from <= to + DEFAULT_AREA_CYCLE_MS && (a.to === null || a.to > to)) {
      to = a.to === null ? null : (knownFrom(area, f.fault, a.to) ?? a.to);
    }
  }
  return recent({ from: f.from, to }, at, DEFAULT_AREA_CYCLE_MS);
}

/** When an area that knew nothing of what a fault was on at `time` next knew, if it didn't then. */
function knownFrom(area: AreaBeliefs, fault: RailwayFault, time: number): number | undefined {
  const next = <T>(timeline: Timeline<T> | undefined): number | undefined =>
    timeline !== undefined && valueAt(timeline, time) === 'unknown'
      ? timeline.changes.find((c) => c.time > time)?.time
      : undefined;
  if ('section' in fault) return next(area.occupied.get(fault.section));
  return 'points' in fault ? next(area.detected.get(fault.points)) : undefined;
}

/** The faults of the railway's own that landed on something, from the plant's record. */
function onRailway(history: History): OnRailway[] {
  const faults = new Map<number, OnRailway>();
  for (const r of plantRecords(history)) {
    if (r.type !== 'fault') continue;
    if (r.phase === 'begin') {
      if (r.ignored === undefined) {
        faults.set(r.id, { fault: r.fault, train: r.train, from: r.at, to: null });
      }
      continue;
    }
    const began = faults.get(r.id);
    if (began !== undefined) faults.set(r.id, { ...began, to: r.at });
  }
  return [...faults.values()];
}

/** The faults on the cluster, its nodes and its network, but not on the railway. */
function onCluster(history: History): Lasting[] {
  const faults = new Map<number, { from: number; to: number | null }>();
  for (const e of history) {
    if (e.kind !== 'fault' || 'world' in e.fault) continue;
    if (e.phase === 'begin') faults.set(e.index, { from: e.time, to: null });
    const began = faults.get(e.index);
    if (e.phase === 'end' && began !== undefined) began.to = e.time;
  }
  return [...faults.values()];
}

/** What sends a train on from a stop or a lapse, or makes it no longer the area's to hold. */
const SENT_ON: readonly InterlockingEvent['type'][] = [
  'emergencyLifted',
  'authorityGranted',
  'trainRegistered',
  'trainAccepted',
  'trainLeft',
];

/**
 * What holds a train by the areas' journals at `at`, the first to: each area's first stop or lapse
 * it hasn't sent the train on from since. A train that takes up an authority that lapsed under a
 * stop is still under it (decision 0025).
 */
function haltOf(layout: Layout, history: History, train: TrainId, at: number): Halt | undefined {
  const held: Halt[] = [];
  for (const { id: area } of layout.areas) {
    let halt: Halt | undefined;
    const events = streamEvents<InterlockingEvent>(history, areaStreamId(layout, area));
    for (const { time, event } of events) {
      if (time > at || !('train' in event) || event.train !== train) continue;
      if (event.type === 'emergencyStopped') halt ??= { area, time, cause: event.cause };
      if (event.type === 'authorityLapsed') halt ??= { area, time, cause: null };
      if (SENT_ON.includes(event.type)) halt = undefined;
    }
    if (halt !== undefined) held.push(halt);
  }
  return held.sort((a, b) => a.time - b.time)[0];
}

/** Each area's sections it took a train to have vanished from, by area and moment. */
function vanishedAt(layout: Layout, history: History): Map<string, SectionId[]> {
  const vanished = new Map<string, SectionId[]>();
  for (const { id: area } of layout.areas) {
    const events = streamEvents<InterlockingEvent>(history, areaStreamId(layout, area));
    for (const { time, event } of events) {
      if (event.type !== 'sectionSuspect' || event.why !== 'vanished') continue;
      const key = `${area}|${String(time)}`;
      vanished.set(key, [...(vanished.get(key) ?? []), event.section]);
    }
  }
  return vanished;
}

/** What could have caused each thing the areas doubted in a run. */
export function causesOf(
  layout: Layout,
  history: History,
  beliefs: ReadonlyMap<AreaId, AreaBeliefs>,
): Causes {
  const faults = onRailway(history);
  const cluster = onCluster(history);
  const spans = spansOf(plantRecords(history));
  const vanished = vanishedAt(layout, history);
  const track = trackOf(layout);

  /** A section, and the one it crosses, since they share a track circuit: on one is on both. */
  const crossed = (section: SectionId): SectionId[] => {
    const partner = track.partner.get(section);
    return partner === undefined ? [section] : [section, partner];
  };
  /** A section, any it crosses, and those that meet it at a joint. */
  const around = (section: SectionId): SectionId[] => {
    const ends = layout.sections.find((s) => s.id === section)?.ends ?? [];
    return [...crossed(section), ...ends.flatMap((j) => track.sectionsAt.get(j) ?? [])];
  };

  const onSection = (area: AreaBeliefs, section: SectionId, at: number): boolean =>
    faults.some(
      (f) =>
        'section' in f.fault && crossed(section).includes(f.fault.section) && shows(area, f, at),
    );
  const points = (area: AreaBeliefs, id: PointsId, at: number): boolean =>
    faults.some((f) => 'points' in f.fault && f.fault.points === id && shows(area, f, at));
  /**
   * Whether a train was out of touch at `at`, by its own radio or any fault on the cluster, or had
   * been within an authority's lifetime: for that long an area may go by what it last heard.
   */
  const outOfTouch = (train: TrainId, at: number): boolean =>
    cluster.some((f) => recent(f, at, DEFAULT_TTL_MS)) ||
    faults.some(
      (f) => f.train === train && f.fault.kind.startsWith('radio') && recent(f, at, DEFAULT_TTL_MS),
    );
  const trainsBy = (sections: readonly SectionId[], at: number): TrainId[] =>
    spans
      .filter((o) => sections.includes(o.section) && recent(o, at, DEFAULT_TTL_MS))
      .map((o) => o.train);

  /**
   * Whether every section the area took a train to have vanished from at `at` went clear then. One
   * that didn't lost no train, whatever fault was near: an area that takes it to have suspects its
   * whole track at the first report it hears.
   */
  const wentClear = (area: AreaBeliefs, at: number): boolean =>
    (vanished.get(`${area.area}|${String(at)}`) ?? []).every((s) =>
      area.occupied.get(s)?.changes.some((c) => c.time === at && c.value === false),
    );

  const suspicion = (area: AreaBeliefs, section: SectionId, at: number): boolean => {
    if (!wentClear(area, at)) return false;
    const together = [...area.suspect]
      .filter(([id, t]) => id === section || t.changes.some((c) => c.time === at && c.value))
      .map(([id]) => id);
    return together.some((s) => {
      const near = around(s);
      return (
        near.some((n) => onSection(area, n, at)) ||
        layout.points.some((p) => near.includes(p.section) && points(area, p.id, at)) ||
        trainsBy(near, at).some((train) => outOfTouch(train, at))
      );
    });
  };

  const occupied = (area: AreaBeliefs, section: SectionId, train: TrainId, at: number): boolean =>
    onSection(area, section, at) ||
    spans.some(
      (o) =>
        crossed(section).includes(o.section) &&
        o.train !== train &&
        recent(o, at, DEFAULT_AREA_CYCLE_MS),
    );

  /** Whether an area was away at `at`, or so lately back that it was still learning. */
  const away = (area: AreaBeliefs, at: number): boolean =>
    area.away.some((a) => recent(a, at, 2 * DEFAULT_AREA_CYCLE_MS));

  /**
   * Whether an area knew nothing at `at` of a section or points, having lost touch with the field
   * under a fault on the cluster, wherever it was: by the time it goes stale, the fault may have
   * just ended (milestone 7, T8: seed 3629 of `heavy`, node-1 cut off, and the single line, on
   * another node, hearing nothing for 2 s).
   */
  const lostTouch = (area: AreaBeliefs, cause: EmergencyCause, at: number): boolean => {
    const id = 'points' in cause ? cause.points : cause.section;
    const now = 'points' in cause ? area.detected.get(id) : area.occupied.get(id);
    if (now === undefined || valueAt<unknown>(now, at) !== 'unknown') return false;
    const lost = area.lost.get(id)?.findLast((t) => t <= at);
    const within = DEFAULT_STALE_AFTER_MS + DEFAULT_AREA_CYCLE_MS;
    return lost !== undefined && cluster.some((f) => recent(f, lost, within));
  };

  const halted = ({ area, time, cause }: Halt, train: TrainId): boolean => {
    if (cause === null) return outOfTouch(train, time);
    const b = beliefs.get(area);
    if (b === undefined) return false;
    if (away(b, time) || lostTouch(b, cause, time)) return true;
    if ('points' in cause) return points(b, cause.points, time);
    if (occupied(b, cause.section, train, time)) return true;
    const suspected = b.suspect.get(cause.section);
    if (suspected === undefined || !valueAt(suspected, time)) return false;
    const since = suspected.changes.findLast((c) => c.time <= time && c.value)?.time ?? 0;
    return suspicion(b, cause.section, since);
  };

  return {
    points,
    suspicion,
    occupied,
    stranded: (train, at) => {
      const halt = haltOf(layout, history, train, at);
      return halt !== undefined && halted(halt, train);
    },
  };
}
