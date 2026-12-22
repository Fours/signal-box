// A Rehearsal run drawn from its history (milestone 4, T7, and decision 0020): the parts the live
// view is built from, read from what the run recorded, and handed to the live view's own
// `buildView`, so a replay, the timeline and the live panel can't drift apart.
//
// - The plant from its notes, replayed to the moment drawn, and the trains from the `sample`s either
//   side of it, placed between them by what the plant recorded (between.ts). The run is drawn to its
//   end, past its last sample, so what went wrong there is drawn where it happened.
// - Each area's and the dispatcher's state from the history's `journal` entry, each event timed by
//   the `db` append that stored it, folded with their own `onEvent` and drawn with `statusOf`. A
//   recorded run found with a bug in the area's rules is folded with them, as its areas kept
//   them: what's drawn is what the bugged area believed (milestone 5's open question 12, 0020).
// - Which node holds each area and train from each node's own `shardAcquired` and `shardReleased`
//   events, each shard's entities from their `spawned` events, and `start` and `stop`, so a shard
//   whose holder has stopped draws as nothing running. The `db` entries for lease calls can't say
//   it: an acquire that finds the lease taken still answers, and renewals aren't recorded. So a
//   node cut off from the database draws as holding its shards until it says its lease ran out,
//   by its own clock, a margin before the store's (the spec's open question 12).
// - The nodes from `start` and `stop`, and the plan's faults from `fault` entries, for the
//   timeline's marks.
import type {
  EventEntry,
  Fault,
  History,
  RunEntry,
  Violation,
} from '@kylewillett/troupe/rehearsal';
import {
  dispatcherStreamId,
  INITIAL_DISPATCHER_STATE,
  onDispatcherEvent,
  type DispatcherEvent,
  type DispatcherState,
} from '../dispatcher/index.js';
import {
  areaStreamId,
  statusOf,
  type AreaModel,
  type AreaState,
  type InterlockingEvent,
} from '../interlocking/index.js';
import type { Layout } from '../layout/index.js';
import type { Incident, PlantRecord } from '../plant/index.js';
import {
  isPlantedBug,
  plantedAreaModel,
  plantRecords,
  railwayInvariants,
  SAMPLE_NOTE,
  streamEvents,
  type RailwayViolation,
  type Sample,
  type SampledTrain,
  type PlantedBug,
  type TimedEvent,
  type Timings,
} from '../rehearsal/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import type { NodeView, PanelView, ReplayMark, ReplayViolation } from './protocol.js';

export type { ReplayMark, ReplayViolation };
import { between, type TrainsAt } from './between.js';
import {
  initialDiscrete,
  replayPlant,
  type AreaRecord,
  type Holders,
  type PlantDiscrete,
  type RecordParts,
} from './record.js';
import { buildView } from './view.js';

/** A run's history, read once, to draw any moment of it. */
export interface Replay {
  /** The span sampled, in simulation time: the first and last samples, or null for none. */
  readonly span: { readonly from: number; readonly to: number } | null;
  /** When the timetable started, in simulation time, or null if it never did. */
  readonly startsAt: number | null;
  /** Railway time at a moment of simulation time. */
  railwayAt(time: number): number;
  /** Simulation time at a moment of railway time. */
  timeAt(railway: number): number;
  /**
   * The view at simulation time `time`, held to the first sample and the run's end, which may be up
   * to a second past the last. Null with no sample.
   */
  viewAt(time: number): PanelView | null;
  /** A mark for each fault of the plan as it began and ended, and each violation found. */
  readonly marks: readonly ReplayMark[];
}

/** How many events a fold goes between the checkpoints it keeps. */
const FOLD_EVERY = 64;

/** The index of the last item at or before `time` in a list in time order, or -1 for none. */
function lastAtOrBefore<T>(list: readonly T[], time: number, of: (item: T) => number): number {
  let lo = 0;
  let hi = list.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (of(list[mid] as T) <= time) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** A stream's events, folded to any moment from checkpoints kept every `FOLD_EVERY` events. */
function folding<S, E>(
  events: readonly TimedEvent<E>[],
  initial: S,
  onEvent: (state: S, event: E) => S,
): (time: number) => S {
  const checkpoints: S[] = [initial];
  let state = initial;
  for (const [i, { event }] of events.entries()) {
    state = onEvent(state, event);
    if ((i + 1) % FOLD_EVERY === 0) checkpoints.push(state);
  }
  return (time) => {
    const last = lastAtOrBefore(events, time, (e) => e.time);
    const from = Math.floor((last + 1) / FOLD_EVERY);
    let folded = checkpoints[from] as S;
    for (let i = from * FOLD_EVERY; i <= last; i += 1) {
      folded = onEvent(folded, (events[i] as TimedEvent<E>).event);
    }
    return folded;
  };
}

/** Who ran what, and which nodes were alive, from a moment on. */
interface Placing {
  readonly time: number;
  readonly holders: Holders;
  readonly nodes: readonly NodeView[];
}

/** The entity types whose holders the view shows, as their leases are named. */
const TYPES = ['area', 'train', 'dispatcher'] as const;

/** Every change to who runs what, from the nodes' word on their shards, spawns, starts and stops. */
function placingsOf(history: History, layout: Layout, run: RunEntry): Placing[] {
  const clients = new Set(run.clients);
  const names = run.nodes.filter((n) => !clients.has(n));
  // Each node's live incarnation.
  const live = new Map<string, number>();
  // Each lease's node, while a live incarnation says it holds it, and the entities each shard
  // has run.
  const held = new Map<string, string | null>();
  const entities = new Map<string, Set<string>>();
  const placings: Placing[] = [];
  const holders = (): Holders => {
    const of: Record<(typeof TYPES)[number], Record<string, string | null>> = {
      area: {},
      train: {},
      dispatcher: {},
    };
    for (const [lease, node] of held) {
      const type = TYPES.find((t) => lease.startsWith(`${t}/`));
      if (type === undefined) continue;
      for (const id of entities.get(lease) ?? []) of[type][id] = node;
    }
    return {
      areas: Object.fromEntries(layout.areas.map((a) => [a.id, of.area[a.id] ?? null])),
      trains: of.train,
      dispatcher: Object.values(of.dispatcher)[0] ?? null,
    };
  };
  const nodes = (): NodeView[] => names.map((name) => ({ name, alive: live.has(name) }));
  let last = '';
  const place = (time: number): void => {
    const next = { time, holders: holders(), nodes: nodes() };
    const key = JSON.stringify([next.holders, next.nodes]);
    if (key === last) return;
    last = key;
    if (placings.at(-1)?.time === time) placings.pop();
    placings.push(next);
  };
  place(0);
  for (const e of history) {
    if (e.kind === 'start') {
      live.set(e.node, e.inc);
      place(e.time);
    } else if (e.kind === 'stop') {
      if (live.get(e.node) === e.inc) live.delete(e.node);
      // A dead holder's lease runs on in the store, but nothing runs on it.
      for (const [lease, node] of held) if (node === e.node) held.set(lease, null);
      place(e.time);
    } else if (e.kind === 'event' && live.get(e.node) === e.inc) {
      if (shard(e.event, e.node, held, entities)) place(e.time);
    }
  }
  return placings;
}

/**
 * Moves the leases and the shards' entities on by a node's event: a shard acquired or released,
 * or an entity spawned. Says whether anything changed.
 */
function shard(
  event: EventEntry['event'],
  node: string,
  held: Map<string, string | null>,
  entities: Map<string, Set<string>>,
): boolean {
  const { entityType, shard: number } = event;
  const lease = `${typeof entityType === 'string' ? entityType : ''}/${typeof number === 'number' ? String(number) : ''}`;
  if (event.type === 'shardAcquired') {
    if (held.get(lease) === node) return false;
    held.set(lease, node);
    return true;
  }
  if (event.type === 'shardReleased') {
    if (held.get(lease) !== node) return false;
    return held.delete(lease);
  }
  if (event.type !== 'spawned' || typeof event.path !== 'string') return false;
  const place = entityPlace(event.path);
  if (place === undefined) return false;
  const key = `${place.type}/${String(place.shard)}`;
  const ids = entities.get(key) ?? new Set<string>();
  if (ids.has(place.id)) return false;
  ids.add(place.id);
  entities.set(key, ids);
  return true;
}

/**
 * An entity's place from its actor's path, `/system/sharding/<type>/<shard>/<id>`, or undefined
 * for any other actor, as Troupe's `entityOf` reads it, which its Rehearsal entry doesn't export.
 */
export function entityPlace(path: string): { type: string; shard: number; id: string } | undefined {
  const parts = path.split('/');
  if (parts.length !== 6 || parts[0] !== '' || parts[1] !== 'system' || parts[2] !== 'sharding') {
    return undefined;
  }
  const [, , , type, shard, id] = parts as [string, string, string, string, string, string];
  const n = Number(shard);
  if (!/^\d+$/.test(shard) || !Number.isSafeInteger(n) || id === '') return undefined;
  return { type, shard: n, id };
}

/** A fault of the plan in words, for its mark on the timeline. */
export function faultText(fault: Fault): string {
  return nodeFaultText(fault) ?? messageFaultText(fault);
}

const seconds = (ms: number): string => `${(ms / 1_000).toFixed(1)} s`;

/** A fault to a node, its clock or its connections, in words, or null for another kind. */
function nodeFaultText(fault: Fault): string | null {
  const s = seconds;
  if ('kill' in fault) return `${fault.kill} killed, to restart after ${s(fault.restartAfterMs)}`;
  if ('pause' in fault) return `${fault.pause} paused for ${s(fault.ms)}`;
  if ('leave' in fault) return `${fault.leave} leaves, to rejoin after ${s(fault.rejoinAfterMs)}`;
  if ('join' in fault) return `${fault.join} joins`;
  if ('partition' in fault) {
    const [a, b] = fault.partition;
    const way = fault.oneWay === true ? 'one way' : 'both ways';
    return `Partition ${way} between ${a.join(', ')} and ${b.join(', ')} for ${s(fault.ms)}`;
  }
  if ('reset' in fault) return `Connection between ${fault.reset.join(' and ')} reset`;
  if ('cut' in fault) return `${fault.cut} cut off for ${s(fault.ms)}`;
  if ('jump' in fault) return `The database's clock jumps ${s(fault.jump)}`;
  if ('drift' in fault) {
    return `${fault.drift}'s clock drifts ${String(fault.ppm)} ppm for ${s(fault.ms)}`;
  }
  return null;
}

/** A fault to messages, the database, the world or a node's own, in words. */
function messageFaultText(fault: Fault): string {
  const s = seconds;
  const peer = (f: { peer?: string }) => (f.peer === undefined ? '' : ` to ${f.peer}`);
  const messages = (from: string, f: { peer?: string; ms: number }, what: string) =>
    `Messages from ${from}${peer(f)} ${what} for ${s(f.ms)}`;
  if ('delay' in fault) return messages(fault.delay, fault, 'delayed');
  if ('reorder' in fault) return messages(fault.reorder, fault, 'reordered');
  if ('lose' in fault) return messages(fault.lose, fault, 'lost');
  if ('duplicate' in fault) return messages(fault.duplicate, fault, 'duplicated');
  if ('disk' in fault) {
    const on = fault.node === undefined ? 'the database' : `${fault.node}'s database calls`;
    return `Disk ${fault.disk} on ${on} for ${s(fault.ms)}`;
  }
  if ('world' in fault) {
    const data = fault.data === undefined ? '' : ` ${JSON.stringify(fault.data)}`;
    return `Railway fault ${fault.world}${data} for ${s(fault.ms)}`;
  }
  if ('own' in fault) return `${fault.own} on ${fault.node} for ${s(fault.ms)}`;
  return 'A fault';
}

/**
 * The history's samples of the trains, in time order. A run recorded before milestone 6 has no
 * train's length in its samples, so it's the timetable's, which is the train the run placed.
 */
function samplesOf(
  history: History,
  plan: TimetablePlan,
): (TrainsAt & { readonly startsAt: number | null })[] {
  return history.flatMap((e) => {
    if (e.kind !== 'worldNote' || e.name !== SAMPLE_NOTE || e.data === undefined) return [];
    const { startsAt, trains } = e.data as unknown as RecordedSample;
    return [
      {
        time: e.time,
        startsAt,
        trains: trains.map((t) => ({
          ...t,
          length: t.length ?? plan.trains.get(t.id)?.length ?? 0,
        })),
      },
    ];
  });
}

/** A sample as a run kept it: from before milestone 6, with no train's length. */
type RecordedSample = Omit<Sample, 'trains'> & {
  readonly trains: readonly (Omit<SampledTrain, 'length'> & { readonly length?: number })[];
};

/** A mark for each fault of the run's plan as it began and ended, at railway time. */
function faultMarks(history: History, railwayAt: (time: number) => number): ReplayMark[] {
  return history.flatMap((e) => {
    if (e.kind !== 'fault') return [];
    const text = faultText(e.fault);
    const begun = e.phase === 'begin';
    return [
      {
        at: railwayAt(e.time),
        kind: begun ? 'fault' : 'cleared',
        text: begun ? text : `Over: ${text}`,
      },
    ];
  });
}

/**
 * The run in `history`, on `plan`'s layout, read once so any moment of it can be drawn, each
 * area's journal folded with the `rules` it kept: the sound ones unless `rulesOf` says otherwise.
 * @throws TypeError for a history with no `run` entry first.
 */
export function replayOf(history: History, plan: TimetablePlan, rules?: RulesKept): Replay {
  const { layout } = plan;
  const run = history[0];
  if (run?.kind !== 'run') throw new TypeError('A history starts with its run entry');
  const records: PlantRecord[] = plantRecords(history);
  const samples = samplesOf(history, plan);
  const trainsAt = between(layout, records);
  const end = history.at(-1)?.time ?? 0;
  const startsAt = samples.find((s) => s.startsAt !== null)?.startsAt ?? null;
  const railwayAt = (time: number): number =>
    startsAt === null ? 0 : Math.max(0, time - startsAt);

  // The plant's discrete state, checkpointed every `FOLD_EVERY` entries of its record.
  const discrete: { index: number; state: PlantDiscrete }[] = [
    { index: 0, state: initialDiscrete(layout) },
  ];
  for (let i = FOLD_EVERY; i <= records.length; i += FOLD_EVERY) {
    const last = discrete.at(-1) as { index: number; state: PlantDiscrete };
    const until = (records[i - 1] as PlantRecord).at;
    discrete.push({
      index: i,
      state: replayPlant(last.state, records.slice(0, i), last.index, until),
    });
  }
  const plantAt = (time: number): PlantDiscrete => {
    const reached = lastAtOrBefore(records, time, (r) => r.at) + 1;
    const from = discrete[Math.floor(reached / FOLD_EVERY)] as (typeof discrete)[number];
    return replayPlant(from.state, records, from.index, time);
  };

  const streams = layout.areas.map((a) => ({
    id: a.id,
    events: streamEvents<InterlockingEvent>(history, areaStreamId(layout, a.id)),
  }));
  const areaLayout = countedIn(streams.flatMap((s) => s.events)) ? layout : uncounted(layout);
  const areas = streams.map(({ id, events }) => {
    const model: AreaModel = plantedAreaModel(areaLayout, id, rules);
    const fold = folding<AreaState, InterlockingEvent>(events, model.initial, model.onEvent);
    return { id, at: (time: number): AreaRecord => statusOf(model, fold(time)) };
  });
  const dispatcherAt = folding<DispatcherState, DispatcherEvent>(
    streamEvents<DispatcherEvent>(history, dispatcherStreamId(plan)),
    INITIAL_DISPATCHER_STATE,
    onDispatcherEvent,
  );
  const placings = placingsOf(history, layout, run);
  const incidents = records.flatMap((r) => {
    if (r.type !== 'incident') return [];
    const { at, ...rest } = r;
    const incident: Incident = rest;
    return [{ time: at, incident: { ...incident, at: railwayAt(at) } }];
  });

  const first = samples[0];
  const last = samples.at(-1);
  const span =
    first === undefined || last === undefined ? null : { from: first.time, to: last.time };

  const marks = faultMarks(history, railwayAt);

  return {
    span,
    startsAt,
    railwayAt,
    timeAt: (railway) => (startsAt === null ? railway : railway + startsAt),
    marks,
    viewAt(asked) {
      if (span === null) return null;
      const time = Math.min(Math.max(asked, span.from), Math.max(span.to, end));
      const i = lastAtOrBefore(samples, time, (s) => s.time);
      const placing = placings[lastAtOrBefore(placings, time, (p) => p.time)] as Placing;
      const trains = trainsAt(samples[i] as TrainsAt, samples[i + 1], time);
      const parts: RecordParts = {
        plant: { ...plantAt(time), trains },
        areas: Object.fromEntries(areas.map((a) => [a.id, a.at(time)])),
        dispatcher: dispatcherAt(time),
        holders: placing.holders,
      };
      return buildView(layout, parts, {
        at: railwayAt(time),
        rate: 0,
        speed: 0,
        live: false,
        nodes: placing.nodes,
        incidents: incidents.filter((i) => i.time <= time).map((i) => i.incident),
      });
    },
  };
}

/** Whether any area heard an axle counter in the run: none did before milestone 5. */
function countedIn(events: readonly TimedEvent<InterlockingEvent>[]): boolean {
  return events.some(
    ({ event }) => event.type === 'indicated' && event.values.some((v) => v.kind === 'axleCounter'),
  );
}

/**
 * The layout as it was before its sections had axle counters (milestone 5, T1). A run recorded
 * then heard only track circuits, so its areas are folded as they were then: on today's layout
 * every section with a counter would stay unknown, waiting for a reading that never comes.
 */
function uncounted(layout: Layout): Layout {
  if (!layout.sections.some((s) => s.axleCounter === true)) return layout;
  return {
    ...layout,
    sections: layout.sections.map(({ id, area, ends, length, path }) => ({
      id,
      area,
      ends,
      length,
      path,
    })),
  };
}

/** The view of the run in `history` at simulation time `time`. Reads the whole history each call. */
export function viewAt(history: History, plan: TimetablePlan, time: number): PanelView | null {
  return replayOf(history, plan).viewAt(time);
}

/**
 * The rules a recorded run's areas kept: the bug it was recorded with, if it's one there is, or
 * the sound ones (milestone 5's open question 12). Only a recorded run's file names one, and it
 * changes only how its journals are read back: nothing the site runs has a bug in it, a live run
 * and a pasted line have none, and a name that isn't a bug's is read with the sound rules.
 */
export function rulesOf(bug: string | null): RulesKept {
  return bug !== null && isPlantedBug(bug) ? bug : undefined;
}

/** The rules a run's areas kept: a bug's, by name, or undefined for the sound ones. */
export type RulesKept = PlantedBug | undefined;

/**
 * Every violation the railway's invariants find in `history`, oldest first, each with the objects
 * it's about: none for Troupe's `oneLiveInstance` and `recovers`. They're pure, so this is cheap
 * beside the run. A run on tight timings is judged on them, as the hunt judged it, the worker
 * passing the timings its line names. Each area's journal is read with the `rules` it kept, as
 * `replayOf`'s are.
 */
export function violationsOf(
  history: History,
  plan: TimetablePlan,
  timings: Timings = 'site',
  rules?: RulesKept,
): ReplayViolation[] {
  const replay = replayOf(history, plan, rules);
  const found: (Violation | RailwayViolation)[] = railwayInvariants(plan, {
    timings,
    ...(rules === undefined ? {} : { planted: rules }),
  }).flatMap((inv) => [...inv.check(history)]);
  return found
    .sort((a, b) => a.time - b.time)
    .map((v) => ({
      invariant: v.invariant,
      message: v.message,
      at: replay.railwayAt(v.time),
      ...(v.until === undefined || !Number.isFinite(v.until)
        ? {}
        : { until: replay.railwayAt(v.until) }),
      about: 'about' in v ? v.about : {},
      ...(v.expected === undefined ? {} : { expected: v.expected }),
    }));
}
