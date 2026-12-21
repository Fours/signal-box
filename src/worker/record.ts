// What the railway recorded, read for the panel's view (decision 0017): the plant's state, as a
// picture of what the view draws, each area's and the dispatcher's journal, folded with their own
// pure folds, and the shard store's leases and the entities each shard remembers. Reading changes
// nothing in the run: no entity is asked anything, so the run's script still says everything that
// happened. The history folds the same journals, and replays the plant's record, to any moment.
import type { ShardStore } from '@kylewillett/troupe/cluster';
import type { Persistence } from '@kylewillett/troupe/persistence';
import {
  dispatcherStreamId,
  INITIAL_DISPATCHER_STATE,
  onDispatcherEvent,
  type DispatcherState,
} from '../dispatcher/index.js';
import type { Aspect, CabAuthority, TrainId } from '../field/index.js';
import {
  areaModel,
  areaStreamId,
  statusOf,
  type AreaModel,
  type AreaState,
  type AreaStatus,
  type InterlockingEvent,
} from '../interlocking/index.js';
import type {
  AreaId,
  Layout,
  PointsId,
  PointsPosition,
  SectionId,
  SignalId,
  Step,
} from '../layout/index.js';
import type { PlantRecord, PlantState, RailwayFault } from '../plant/index.js';
import type { TimetablePlan } from '../timetable/index.js';

/** What an area's interlocking knows and decided, as `statusOf` draws it from its state. */
export type AreaRecord = Omit<AreaStatus, 'node' | 'reports'>;

/** Which node runs each entity, from the shard store: null for none running. */
export interface Holders {
  readonly areas: Readonly<Record<AreaId, string | null>>;
  readonly trains: Readonly<Record<TrainId, string | null>>;
  readonly dispatcher: string | null;
}

/** A train as the view draws it: where it is, how fast, and what its cab displays. */
export interface TrainPicture {
  readonly id: TrainId;
  readonly headcode: string;
  /** Its length, in metres. */
  readonly length: number;
  /** The sections under it, from tail to head, with the way it runs along each. */
  readonly steps: readonly Step[];
  readonly offset: number;
  readonly speed: number;
  /** The end of authority its cab displays, or null for none, or a train driven by sight. */
  readonly authority: CabAuthority;
}

/**
 * The railway faults the panel draws (milestone 5): the lies, an axle counter losing its count,
 * and something on the line. The rest are drawn by what they do, or not at all.
 */
export const SHOWN_FAULTS = [
  'trackCircuitClear',
  'axleCounterClear',
  'axleCounterDisturbed',
  'detectionStuck',
  'detectionBypassed',
  'obstruction',
] as const;

export type ShownFaultKind = (typeof SHOWN_FAULTS)[number];

/** A railway fault the panel draws. */
export type ShownFault = Extract<RailwayFault, { readonly kind: ShownFaultKind }>;

/** Whether the panel draws a fault. */
export function isShown(fault: RailwayFault): fault is ShownFault {
  return (SHOWN_FAULTS as readonly string[]).includes(fault.kind);
}

/** A fault the panel draws, under way: its id, and for a lie, whether it hides something now. */
export interface FaultPicture {
  readonly id: number;
  readonly fault: ShownFault;
  readonly hiding: boolean;
}

/** What an axle counter has counted, as the plant has it. */
export interface CounterPicture {
  readonly count: number;
  readonly disturbed: boolean;
}

/** What the plant records discretely: every change to these is an entry in its record. */
export interface PlantDiscrete {
  /** Whether anything is really on each section. */
  readonly sections: Readonly<Record<SectionId, boolean>>;
  readonly points: Readonly<Record<PointsId, PointsPosition | 'moving'>>;
  readonly signals: Readonly<Record<SignalId, Aspect>>;
  /** In id order, as the plant keeps them. */
  readonly cutRadios: readonly TrainId[];
  readonly failedTrackCircuits: readonly SectionId[];
  /** Each counted section's axle counter. */
  readonly axleCounters: Readonly<Record<SectionId, CounterPicture>>;
  /** The faults the panel draws that are under way, in the order they began. */
  readonly faults: readonly FaultPicture[];
}

/** The plant as the view draws it: its discrete state, and its trains, in the plant's order. */
export interface PlantPicture extends PlantDiscrete {
  readonly trains: readonly TrainPicture[];
}

/** The trains of the plant's state, as the view draws them. */
export function trainsPicture(plant: PlantState): TrainPicture[] {
  return Object.values(plant.trains).map((t) => ({
    id: t.id,
    headcode: t.headcode,
    length: t.length,
    steps: t.steps,
    offset: t.offset,
    speed: t.speed,
    authority: t.driver.kind === 'cab' ? t.driver.display : null,
  }));
}

/** The plant's state, as the view draws it. */
export function plantPicture(plant: PlantState): PlantPicture {
  const map = <V, R>(record: Readonly<Record<string, V>>, f: (v: V) => R): Record<string, R> =>
    Object.fromEntries(Object.entries(record).map(([id, v]) => [id, f(v)]));
  return {
    sections: map(plant.sections, (s) => s.occupied),
    points: map(plant.points, (p) => p.lying),
    signals: map(plant.signals, (s) => s.lamp),
    cutRadios: plant.cutRadios,
    failedTrackCircuits: plant.failedTrackCircuits,
    axleCounters: map(plant.axleCounters, ({ count, disturbed }) => ({ count, disturbed })),
    faults: plant.faults.flatMap(({ id, fault, hiding = false }) =>
      isShown(fault) ? [{ id, fault, hiding }] : [],
    ),
    trains: trainsPicture(plant),
  };
}

/** The plant's discrete state as it starts: every section clear, points normal, signals at danger. */
export function initialDiscrete(layout: Layout): PlantDiscrete {
  return {
    sections: Object.fromEntries(layout.sections.map((s) => [s.id, false])),
    points: Object.fromEntries(layout.points.map((p) => [p.id, 'normal'])),
    signals: Object.fromEntries(layout.signals.map((s) => [s.id, 'danger'])),
    cutRadios: [],
    failedTrackCircuits: [],
    axleCounters: Object.fromEntries(
      layout.sections
        .filter((s) => s.axleCounter === true)
        .map((s) => [s.id, { count: 0, disturbed: false }]),
    ),
    faults: [],
  };
}

/** A sorted list with `id` in it or out of it, as the plant keeps its cut radios and failed circuits. */
function toggled<T extends string>(list: readonly T[], id: T, on: boolean): readonly T[] {
  if (list.includes(id) === on) return list;
  return on ? [...list, id].sort() : list.filter((x) => x !== id);
}

/**
 * The discrete state `from` was, moved on by the plant's record from entry `index`, up to and
 * including the entries at `until`. Pure: `from` isn't touched.
 */
export function replayPlant(
  from: PlantDiscrete,
  record: readonly PlantRecord[],
  index: number,
  until: number,
): PlantDiscrete {
  const sections = { ...from.sections };
  const points = { ...from.points };
  const signals = { ...from.signals };
  const axleCounters = { ...from.axleCounters };
  let { cutRadios, failedTrackCircuits, faults } = from;
  for (let i = index; i < record.length; i += 1) {
    const entry = record[i] as PlantRecord;
    if (entry.at > until) break;
    switch (entry.type) {
      case 'occupancy':
        sections[entry.section] = entry.occupied;
        break;
      case 'pointsMoving':
        points[entry.points] = 'moving';
        break;
      case 'pointsDetected':
        points[entry.points] = entry.position;
        break;
      case 'lamp':
        signals[entry.signal] = entry.lamp;
        break;
      case 'radioCut':
        cutRadios = toggled(cutRadios, entry.train, entry.cut);
        break;
      case 'trackCircuit':
        failedTrackCircuits = toggled(failedTrackCircuits, entry.section, entry.failed);
        break;
      case 'axleCount':
        axleCounters[entry.section] = { count: entry.count, disturbed: entry.disturbed };
        break;
      case 'fault':
        if (entry.phase === 'end') faults = faults.filter((f) => f.id !== entry.id);
        else if (entry.ignored === undefined && isShown(entry.fault)) {
          faults = [...faults, { id: entry.id, fault: entry.fault, hiding: false }];
        }
        break;
      case 'hiding':
        faults = faults.map((f) => (f.id === entry.fault ? { ...f, hiding: entry.hiding } : f));
        break;
      default:
        break;
    }
  }
  return { sections, points, signals, cutRadios, failedTrackCircuits, axleCounters, faults };
}

/** Everything a view is built from, at one moment. Plain values, so a history can keep them. */
export interface RecordParts {
  readonly plant: PlantPicture;
  readonly areas: Readonly<Record<AreaId, AreaRecord>>;
  readonly dispatcher: DispatcherState;
  readonly holders: Holders;
}

export interface RecordReaderOptions {
  readonly layout: Layout;
  /** The timetable, whose dispatcher's journal to read. */
  readonly plan: TimetablePlan;
  /** Where the areas and the dispatcher journal. */
  readonly persistence: Persistence;
  /** The shard store every member shares. */
  readonly store: ShardStore;
  /**
   * The node a lease holder, `<address>#<uid>`, is the live start of, or null if it's none: a
   * dead node, or an earlier start of one, whose lease hasn't run out yet.
   */
  readonly nodeOf: (holder: string) => string | null;
  /**
   * Hears each area's event as it's read, with the time it was journaled on the run's clock, so the
   * log can tell what only the journal says. Default none.
   */
  readonly onAreaEvent?: (area: AreaId, event: InterlockingEvent, at: number) => void;
}

/** A journal stream folded so far: its state, and the last event read. */
export interface Folded<S> {
  readonly state: S;
  readonly seq: number;
}

/** Every journal the view reads, folded so far: a checkpoint for the history to fold on from. */
export interface Folds {
  readonly areas: Readonly<Record<AreaId, Folded<AreaState>>>;
  readonly dispatcher: Folded<DispatcherState>;
}

export interface RecordReader {
  /** Reads what's new in the journals, and the shard store as it is now. */
  read(): Promise<Omit<RecordParts, 'plant'>>;
  /** The journals as folded by the last read. */
  folds(): Folds;
  /**
   * The journals folded on from `from` to the events journaled at or before `until`, on the run's
   * clock, as `read` would have drawn them then. Reads the journals and changes nothing.
   */
  foldTo(from: Folds, until: number): Promise<Pick<RecordParts, 'areas' | 'dispatcher'>>;
}

/** How many events one read of a journal takes at a time. */
const READ_LIMIT = 1_000;

/** The entity types whose holders the view shows, by their lease names' prefix. */
const TYPES = { area: 'area/', train: 'train/', dispatcher: 'dispatcher/' } as const;

/** A stream folded so far, as a reader keeps it. */
interface Folding<S> {
  state: S;
  seq: number;
}

/**
 * Folds a stream on from where it was read to, up to the events journaled at `until`, and says
 * whether anything was new.
 */
async function readOn<S>(
  persistence: Persistence,
  stream: string,
  folded: Folding<S>,
  // The journal holds what the fold's own actor wrote, so its events are the fold's.
  onEvent: (state: S, event: never) => S,
  heard?: (event: never, at: number) => void,
  until = Number.POSITIVE_INFINITY,
): Promise<boolean> {
  let changed = false;
  for (;;) {
    const events = await persistence.journal.read(stream, folded.seq + 1, READ_LIMIT);
    for (const stored of events) {
      // The clock never goes back, so nothing after this one was journaled sooner.
      if (stored.timestamp > until) return changed;
      folded.state = onEvent(folded.state, stored.event as never);
      heard?.(stored.event as never, stored.timestamp);
      folded.seq = stored.seq;
      changed = true;
    }
    if (events.length < READ_LIMIT) return changed;
  }
}

/** A reader that folds each journal on from where it last read. */
export function recordReader(options: RecordReaderOptions): RecordReader {
  const { layout, plan, persistence, store, nodeOf, onAreaEvent } = options;
  const areas = layout.areas.map((a) => {
    const model: AreaModel = areaModel(layout, a.id);
    const folded: Folding<AreaState> = { state: model.initial, seq: 0 };
    return {
      id: a.id,
      stream: areaStreamId(layout, a.id),
      model,
      folded,
      record: statusOf(model, folded.state),
    };
  });
  const dispatcher: Folding<DispatcherState> = { state: INITIAL_DISPATCHER_STATE, seq: 0 };
  const dispatcherStream = dispatcherStreamId(plan);

  const holders = async (): Promise<Holders> => {
    const byType = {
      area: {} as Record<string, string | null>,
      train: {} as Record<string, string | null>,
      dispatcher: {} as Record<string, string | null>,
    };
    const leases = await store.holders('');
    await Promise.all(
      leases.map(async ({ lease, holder }) => {
        const type = (Object.keys(TYPES) as (keyof typeof TYPES)[]).find((t) =>
          lease.startsWith(TYPES[t]),
        );
        if (type === undefined) return;
        const node = nodeOf(holder);
        for (const id of await store.remembered(lease)) byType[type][id] = node;
      }),
    );
    const one = (record: Record<string, string | null>, id: string) => record[id] ?? null;
    return {
      areas: Object.fromEntries(layout.areas.map((a) => [a.id, one(byType.area, a.id)])),
      trains: byType.train,
      dispatcher: Object.values(byType.dispatcher)[0] ?? null,
    };
  };

  return {
    async read() {
      await Promise.all([
        ...areas.map(async (area) => {
          const heard =
            onAreaEvent === undefined
              ? undefined
              : (event: InterlockingEvent, at: number) => {
                  onAreaEvent(area.id, event, at);
                };
          const read = await readOn<AreaState>(
            persistence,
            area.stream,
            area.folded,
            area.model.onEvent,
            heard,
          );
          if (read) {
            area.record = statusOf(area.model, area.folded.state);
          }
        }),
        readOn<DispatcherState>(persistence, dispatcherStream, dispatcher, onDispatcherEvent),
      ]);
      return {
        areas: Object.fromEntries(areas.map((a) => [a.id, a.record])),
        dispatcher: dispatcher.state,
        holders: await holders(),
      };
    },
    folds() {
      return {
        areas: Object.fromEntries(
          areas.map((a) => [a.id, { state: a.folded.state, seq: a.folded.seq }]),
        ),
        dispatcher: { state: dispatcher.state, seq: dispatcher.seq },
      };
    },
    async foldTo(from, until) {
      const folded = await Promise.all(
        areas.map(async (area) => {
          const start = from.areas[area.id] ?? { state: area.model.initial, seq: 0 };
          const folding: Folding<AreaState> = { ...start };
          await readOn<AreaState>(
            persistence,
            area.stream,
            folding,
            area.model.onEvent,
            undefined,
            until,
          );
          return [area.id, statusOf(area.model, folding.state)] as const;
        }),
      );
      const d: Folding<DispatcherState> = { ...from.dispatcher };
      await readOn<DispatcherState>(
        persistence,
        dispatcherStream,
        d,
        onDispatcherEvent,
        undefined,
        until,
      );
      return { areas: Object.fromEntries(folded), dispatcher: d.state };
    },
  };
}
