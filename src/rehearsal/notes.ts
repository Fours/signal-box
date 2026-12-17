// The plant's record, read back from a run's history: the notes the world wrote as the plant wrote
// each entry (decision 0018), grouped by the tick they happened on, and replayed into what the
// invariants judge on. Only the truth: occupancy, the points as they lie, where each train is and
// what its cab shows. Never a sensor, never the control system (decisions 0001 and 0019).
import type { History } from '@kylewillett/troupe/rehearsal';
import type { CabAuthority } from '../field/index.js';
import type { Direction, Layout, PointsId, SectionId } from '../layout/index.js';
import type { PlantRecord, PointsState, TrainId } from '../plant/index.js';
import { PLANT_NOTE } from './world.js';

/** Every entry of the plant's record the history holds, in order. Other entries are skipped. */
export function plantRecords(history: History): PlantRecord[] {
  const records: PlantRecord[] = [];
  for (const entry of history) {
    if (entry.kind === 'worldNote' && entry.name === PLANT_NOTE && entry.data !== undefined) {
      records.push(entry.data as unknown as PlantRecord);
    }
  }
  return records;
}

/** A tick's entries of the plant's record, all with one time. */
export interface Tick {
  readonly at: number;
  readonly records: readonly PlantRecord[];
}

/**
 * The record, a tick at a time. The plant writes a tick's changes one train at a time, so the
 * truth is only whole once every entry of the tick is in: a train that leaves a section as another
 * enters it, on one tick, is on it for no moment at all.
 */
export function ticksOf(records: readonly PlantRecord[]): Tick[] {
  const ticks: { at: number; records: PlantRecord[] }[] = [];
  for (const record of records) {
    const last = ticks.at(-1);
    if (last?.at === record.at) last.records.push(record);
    else ticks.push({ at: record.at, records: [record] });
  }
  return ticks;
}

/** A train on the railway, as the record tells it. */
export interface TrainOnTrack {
  /** The sections under it, from tail to head. */
  readonly sections: SectionId[];
  /** Which way along its head's section it faces. */
  direction: Direction;
  /** What its cab's display shows. Null for a cab with nothing on it, or a train with no cab. */
  display: CabAuthority;
  /**
   * Whether its head has passed the end its cab shows, as the plant recorded an overrun of it, so
   * the authority lies behind it, until the cab shows another.
   */
  passed: boolean;
}

/** The truth about the railway, replayed from the record a tick at a time. */
export interface Railway {
  readonly occupied: Map<SectionId, boolean>;
  /** How each set of points lies, in the shape the plant's track walk reads. */
  readonly points: Record<PointsId, { lying: PointsState['lying'] }>;
  readonly trains: Map<TrainId, TrainOnTrack>;
  /** Moves the railway on by one entry of the record. Entries it doesn't use are skipped. */
  apply(record: PlantRecord): void;
}

/** The railway as the plant starts it: every section clear, points normal, no trains. */
export function railwayOf(layout: Layout): Railway {
  const occupied = new Map<SectionId, boolean>(layout.sections.map((s) => [s.id, false]));
  const points: Record<PointsId, { lying: PointsState['lying'] }> = Object.fromEntries(
    layout.points.map((p) => [p.id, { lying: 'normal' as const }]),
  );
  const trains = new Map<TrainId, TrainOnTrack>();
  return {
    occupied,
    points,
    trains,
    apply(record) {
      switch (record.type) {
        case 'occupancy':
          occupied.set(record.section, record.occupied);
          return;
        case 'pointsMoving':
          points[record.points] = { lying: 'moving' };
          return;
        case 'pointsDetected':
          points[record.points] = { lying: record.position };
          return;
        default:
          applyToTrains(trains, record);
      }
    },
  };
}

/** Moves the trains on by one entry of the record. */
function applyToTrains(trains: Map<TrainId, TrainOnTrack>, record: PlantRecord): void {
  switch (record.type) {
    case 'trainPlaced':
      trains.set(record.train, {
        sections: [...record.sections],
        direction: record.direction,
        display: null,
        passed: false,
      });
      return;
    case 'trainEntered': {
      const train = trains.get(record.train);
      if (train === undefined) return;
      train.sections.push(record.section);
      train.direction = record.direction;
      return;
    }
    case 'trainLeft': {
      const train = trains.get(record.train);
      const at = train?.sections.indexOf(record.section) ?? -1;
      if (at >= 0) train?.sections.splice(at, 1);
      return;
    }
    case 'trainGone':
      trains.delete(record.train);
      return;
    case 'endsChanged': {
      const train = trains.get(record.train);
      if (train === undefined) return;
      train.sections.reverse();
      train.direction = record.direction;
      // The cab at the other end shows nothing until the computer drives it.
      train.display = null;
      train.passed = false;
      return;
    }
    default:
      applyToCab(trains, record);
  }
}

/** Moves a train's cab on by one entry of the record: what it shows, and whether it's passed it. */
function applyToCab(trains: Map<TrainId, TrainOnTrack>, record: PlantRecord): void {
  if (record.type === 'cabDisplay') {
    const train = trains.get(record.train);
    if (train === undefined) return;
    train.display = record.display;
    train.passed = false;
    return;
  }
  if (record.type !== 'incident' || record.kind !== 'authorityOverrun') return;
  const train = trains.get(record.train);
  if (train !== undefined && record.display !== null) train.passed = true;
}

/** A span of time a train spent on a section, from its head entering it. */
export interface OnSection {
  readonly train: TrainId;
  readonly section: SectionId;
  readonly from: number;
  /** When it left, or null if it hadn't by the end of the record. */
  readonly to: number | null;
}

/** Every span a train spent on a section, in the order they began. */
export function spansOf(records: readonly PlantRecord[]): OnSection[] {
  const spans: { -readonly [K in keyof OnSection]: OnSection[K] }[] = [];
  const open = new Map<string, (typeof spans)[number]>();
  const enter = (train: TrainId, section: SectionId, at: number): void => {
    const span = { train, section, from: at, to: null };
    spans.push(span);
    open.set(`${train}|${section}`, span);
  };
  const leave = (key: string, at: number): void => {
    const span = open.get(key);
    if (span === undefined) return;
    span.to = at;
    open.delete(key);
  };
  for (const r of records) {
    if (r.type === 'trainPlaced') for (const s of r.sections) enter(r.train, s, r.at);
    if (r.type === 'trainEntered') enter(r.train, r.section, r.at);
    if (r.type === 'trainLeft') leave(`${r.train}|${r.section}`, r.at);
    if (r.type === 'trainGone') {
      for (const key of [...open.keys()].filter((k) => k.startsWith(`${r.train}|`))) {
        leave(key, r.at);
      }
    }
  }
  return spans;
}
