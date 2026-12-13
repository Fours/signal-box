// What the railway recorded, read for the panel's view (decision 0017): each area's and the
// dispatcher's journal, folded with their own pure folds, and the shard store's leases and the
// entities each shard remembers. Reading changes nothing in the run: no entity is asked anything,
// so the run's script still says everything that happened.
import type { ShardStore } from '@kylewillett/troupe/cluster';
import type { Persistence } from '@kylewillett/troupe/persistence';
import {
  dispatcherStreamId,
  INITIAL_DISPATCHER_STATE,
  onDispatcherEvent,
  type DispatcherState,
} from '../dispatcher/index.js';
import type { TrainId } from '../field/index.js';
import {
  areaModel,
  areaStreamId,
  statusOf,
  type AreaModel,
  type AreaState,
  type AreaStatus,
  type InterlockingEvent,
} from '../interlocking/index.js';
import type { AreaId, Layout } from '../layout/index.js';
import type { PlantState } from '../plant/index.js';
import type { TimetablePlan } from '../timetable/index.js';

/** What an area's interlocking knows and decided, as `statusOf` draws it from its state. */
export type AreaRecord = Omit<AreaStatus, 'node' | 'reports'>;

/** Which node runs each entity, from the shard store: null for none running. */
export interface Holders {
  readonly areas: Readonly<Record<AreaId, string | null>>;
  readonly trains: Readonly<Record<TrainId, string | null>>;
  readonly dispatcher: string | null;
}

/** Everything a view is built from, at one moment. Plain values, so a history can keep them. */
export interface RecordParts {
  readonly plant: PlantState;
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

export interface RecordReader {
  /** Reads what's new in the journals, and the shard store as it is now. */
  read(): Promise<Omit<RecordParts, 'plant'>>;
}

/** How many events one read of a journal takes at a time. */
const READ_LIMIT = 1_000;

/** The entity types whose holders the view shows, by their lease names' prefix. */
const TYPES = { area: 'area/', train: 'train/', dispatcher: 'dispatcher/' } as const;

/** A journal stream folded so far: its state, and the last event read. */
interface Folded<S> {
  state: S;
  seq: number;
}

/** Folds a stream on from where it was read to, and says whether anything was new. */
async function readOn<S>(
  persistence: Persistence,
  stream: string,
  folded: Folded<S>,
  // The journal holds what the fold's own actor wrote, so its events are the fold's.
  onEvent: (state: S, event: never) => S,
  heard?: (event: never, at: number) => void,
): Promise<boolean> {
  let changed = false;
  for (;;) {
    const events = await persistence.journal.read(stream, folded.seq + 1, READ_LIMIT);
    for (const stored of events) {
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
    const folded: Folded<AreaState> = { state: model.initial, seq: 0 };
    return {
      id: a.id,
      stream: areaStreamId(layout, a.id),
      model,
      folded,
      record: statusOf(model, folded.state),
    };
  });
  const dispatcher: Folded<DispatcherState> = { state: INITIAL_DISPATCHER_STATE, seq: 0 };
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
  };
}
