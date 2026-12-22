// Where a replayed run's trains are between its samples (milestone 6, T7, decision 0020). A history
// has the trains once a second, and everything else in the plant's record as it happened, so a
// train drawn where the last sample had it lags the record by up to a second, 20 m at line speed,
// and a run that ends soon after what went wrong has no sample of it at all. So a train is placed
// between the samples either side: on the sections the record has it on, as far along them as its
// share of the way. One stopped for good, by a collision or something on the line, stands from that
// tick where the next sample has it. Past the last sample it runs on at the speed it had, up to
// what stopped it.
import type { Layout, Step } from '../layout/index.js';
import { aheadOf, trackOf, type PlantRecord, type Track, type TrainId } from '../plant/index.js';
import type { TrainPicture } from './record.js';

/** The trains at one moment, as a history's sample has them. */
export interface TrainsAt {
  readonly time: number;
  readonly trains: readonly TrainPicture[];
}

/** What the plant's record says of one train between two moments. */
interface Told {
  /** Each section its head entered and its tail left, in order. */
  readonly moves: readonly Extract<PlantRecord, { type: 'trainEntered' | 'trainLeft' }>[];
  readonly gone: boolean;
  /** Whether it changed ends: it stands as it does. */
  readonly turned: boolean;
}

/** What stopped a train for good, and when. */
type Stop = Extract<
  PlantRecord,
  { kind: 'collision' | 'obstructionStruck' | 'runThrough' | 'derailment' }
>;

const stops = (r: PlantRecord, id: TrainId): r is Stop => {
  if (r.type !== 'incident') return false;
  if (r.kind === 'collision') return r.trains.includes(id);
  return (
    (r.kind === 'obstructionStruck' || r.kind === 'runThrough' || r.kind === 'derailment') &&
    r.train === id
  );
};

function toldOf(records: readonly PlantRecord[], id: TrainId): Told {
  const moves: Told['moves'][number][] = [];
  let gone = false;
  let turned = false;
  for (const r of records) {
    if (r.type === 'trainEntered' || r.type === 'trainLeft') {
      if (r.train === id) moves.push(r);
    } else if (r.type === 'trainGone') gone ||= r.train === id;
    else if (r.type === 'endsChanged') turned ||= r.train === id;
  }
  return { moves, gone, turned };
}

/**
 * The trains at a moment, from the last sample at or before it and the next after it, if there is
 * one.
 */
export type Between = (
  before: TrainsAt,
  after: TrainsAt | undefined,
  time: number,
) => readonly TrainPicture[];

/** Places trains between the samples of a run on `layout`, from the plant's whole record. */
export function between(layout: Layout, record: readonly PlantRecord[]): Between {
  const track = trackOf(layout);
  // Where each obstruction lies, by its fault's id.
  const lying = new Map<number, number>();
  for (const r of record) {
    if (r.type === 'fault' && r.fault.kind === 'obstruction') lying.set(r.id, r.fault.offset);
  }
  const place = (
    was: TrainPicture,
    then: TrainPicture | undefined,
    window: Window,
    time: number,
  ): TrainPicture | null => {
    const { from, to, records } = window;
    const { moves, gone, turned } = toldOf(
      records.filter((r) => r.at <= time),
      was.id,
    );
    if (gone) return null;
    if (turned) return then ?? was;
    const stop = records.find((r): r is Stop => stops(r, was.id));
    if (stop !== undefined && stop.at <= time) {
      if (then !== undefined) return then;
      const stood = along(track, was, moves, (was.speed * (stop.at - from)) / 1_000);
      return { ...halted(track, stood, stop, lying), speed: 0 };
    }
    // It moves until the next sample, or until it's stopped for good.
    const until = stop?.at ?? to ?? time;
    const share = (time - from) / (until - from);
    const whole = distance(track, was, then, records) ?? (was.speed * (until - from)) / 1_000;
    const speed = stop === undefined ? (then?.speed ?? was.speed) : was.speed;
    return {
      ...along(track, was, moves, whole * share),
      speed: was.speed + (speed - was.speed) * share,
    };
  };
  return (before, after, time) => {
    if (time <= before.time) return before.trains;
    const end = after?.time ?? time;
    const window: Window = {
      from: before.time,
      to: after?.time ?? null,
      records: record.slice(firstAfter(record, before.time), firstAfter(record, end)),
    };
    const next = new Map((after?.trains ?? []).map((t) => [t.id, t]));
    return before.trains.flatMap((was) => place(was, next.get(was.id), window, time) ?? []);
  };
}

/** The time between two samples, the second null for none, and what the plant recorded in it. */
interface Window {
  readonly from: number;
  readonly to: number | null;
  readonly records: readonly PlantRecord[];
}

/** The index of the first entry after `time` in a record, which is in time order. */
function firstAfter(record: readonly PlantRecord[], time: number): number {
  let lo = 0;
  let hi = record.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((record[mid] as PlantRecord).at <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const lengthOf = (track: Track, step: Step | undefined): number =>
  track.sections.get(step?.section ?? '')?.length ?? 0;

/**
 * How far a train's head ran from one sample to the next, or null with no next sample, or where the
 * record doesn't lead to it.
 */
function distance(
  track: Track,
  was: TrainPicture,
  then: TrainPicture | undefined,
  records: readonly PlantRecord[],
): number | null {
  if (then === undefined) return null;
  const { moves, turned } = toldOf(records, was.id);
  if (turned) return 0;
  const steps = [was.steps.at(-1), ...moves.filter((m) => m.type === 'trainEntered')];
  if (steps.at(-1)?.section !== then.steps.at(-1)?.section) return null;
  const passed = steps.slice(0, -1).reduce((sum, s) => sum + lengthOf(track, s), 0);
  return passed + then.offset - was.offset;
}

/** A train `metres` on from where it was, on the sections the record has it on by then. */
function along(
  track: Track,
  was: TrainPicture,
  moves: Told['moves'],
  metres: number,
): TrainPicture {
  const steps = [...was.steps];
  let offset = was.offset + metres;
  for (const m of moves) {
    if (m.type === 'trainEntered') {
      offset -= lengthOf(track, steps.at(-1));
      steps.push({ section: m.section, direction: m.direction });
    } else {
      const i = steps.findIndex((s) => s.section === m.section);
      if (i !== -1 && steps.length > 1) steps.splice(i, 1);
    }
  }
  const head = steps.at(-1);
  // Its share of the way may put it a little off the section the record has its head in. At the
  // layout's edge the head runs on, off the track.
  const most = head !== undefined && atEdge(track, head) ? Infinity : lengthOf(track, head);
  return { ...was, steps, offset: Math.min(Math.max(offset, 0), most) };
}

/** Whether the track ends beyond a step at the edge of the layout, not at buffers. */
function atEdge(track: Track, step: Step): boolean {
  const joint = aheadOf(track, step);
  return (track.sectionsAt.get(joint) ?? []).length === 1 && !track.buffers.has(joint);
}

/** A train where what stopped it for good has it: at the points' joint, or on what it struck. */
function halted(
  track: Track,
  train: TrainPicture,
  stop: Stop,
  lying: ReadonlyMap<number, number>,
): TrainPicture {
  const head = train.steps.at(-1);
  const length = lengthOf(track, head);
  if (stop.kind === 'runThrough' || stop.kind === 'derailment') return { ...train, offset: length };
  if (stop.kind !== 'obstructionStruck' || head?.section !== stop.section) return train;
  const offset = lying.get(stop.fault);
  if (offset === undefined) return train;
  const reached = head.direction === 'up' ? offset : length - offset;
  return { ...train, offset: Math.max(train.offset, reached) };
}
