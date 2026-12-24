// Hand-written run histories, for the invariants' tests: a run entry, the plant's record as the
// world notes it, and the journal, with each append timed by a `db` entry, as Rehearsal writes them.
import type { History, HistoryEntry, JournalEvent } from '@kylewillett/troupe/rehearsal';
import type { CabAuthority } from '../../src/field/index.js';
import type { DispatcherEvent } from '../../src/dispatcher/index.js';
import type { InterlockingEvent } from '../../src/interlocking/index.js';
import type { Direction, PointsPosition, SectionId } from '../../src/layout/index.js';
import type { Incident, PlantRecord, RailwayFault } from '../../src/plant/index.js';
import { PLANT_NOTE } from '../../src/rehearsal/index.js';

/** The run entry every history starts with: no faults. */
export const RUN: HistoryEntry = {
  kind: 'run',
  time: 0,
  seed: 1,
  mode: 'contract',
  nodes: ['node-1'],
  spares: [],
  clients: [],
  durationMs: 600_000,
  quietFrom: 0,
  leases: { ttlMs: 10_000, renewMs: 3_000, marginMs: 1_000 },
  plan: [],
};

/** An append to a stream, at a time: the events it stored. */
export interface Append {
  readonly time: number;
  readonly stream: string;
  readonly events: readonly (InterlockingEvent | DispatcherEvent)[];
}

export interface HistoryParts {
  readonly records?: readonly PlantRecord[];
  readonly appends?: readonly Append[];
  /** Whether each append is timed by a `db` entry. Default true. */
  readonly timed?: boolean;
  /** Entries to put after the run entry, as entries the invariants don't use. */
  readonly extra?: readonly HistoryEntry[];
  /** Whether it ends with a journal. Default true. */
  readonly journal?: boolean;
}

/** A history: the run, the plant's notes, the appends' `db` entries, in time order, then the journal. */
export function history(parts: HistoryParts): History {
  const { records = [], appends = [], timed = true, extra = [], journal = true } = parts;
  const timedEntries: HistoryEntry[] = records.map((r) => ({
    kind: 'worldNote',
    time: r.at,
    name: PLANT_NOTE,
    data: r as never,
  }));
  const events: JournalEvent[] = [];
  const seqs = new Map<string, number>();
  for (const append of appends) {
    const after = seqs.get(append.stream) ?? 0;
    seqs.set(append.stream, after + append.events.length);
    append.events.forEach((event, i) => {
      events.push({ persistenceId: append.stream, seq: after + i + 1, event: event as never });
    });
    if (!timed) continue;
    timedEntries.push({
      kind: 'db',
      time: append.time,
      node: 'node-1',
      op: 'journal.append',
      target: `${append.stream}@${String(after)}+${String(append.events.length)}`,
      applied: true,
      ok: true,
      reply: 'delivered',
    });
  }
  // Stable, so a tick's notes keep the plant's order.
  timedEntries.sort((a, b) => a.time - b.time);
  const end = Math.max(0, ...timedEntries.map((e) => e.time));
  return [
    RUN,
    ...extra,
    ...timedEntries,
    ...(journal ? [{ kind: 'journal' as const, time: end, events }] : []),
  ];
}

/** A history with entries put in at their times, as Rehearsal writes them, before its journal. */
export function withEntries(h: History, entries: readonly HistoryEntry[]): History {
  const [run, ...rest] = h;
  const journal = rest.filter((e) => e.kind === 'journal');
  const timed = [...rest.filter((e) => e.kind !== 'journal'), ...entries];
  timed.sort((a, b) => a.time - b.time);
  return [run as HistoryEntry, ...timed, ...journal];
}

// The plant's record, entry by entry.

export const placed = (
  at: number,
  train: string,
  sections: readonly SectionId[],
  direction: Direction,
): PlantRecord => ({
  at,
  type: 'trainPlaced',
  train,
  headcode: `1${train}00`,
  sections,
  direction,
});

export const entered = (
  at: number,
  train: string,
  section: SectionId,
  direction: Direction,
): PlantRecord => ({ at, type: 'trainEntered', train, section, direction });

export const left = (at: number, train: string, section: SectionId): PlantRecord => ({
  at,
  type: 'trainLeft',
  train,
  section,
});

export const gone = (at: number, train: string, joint: string): PlantRecord => ({
  at,
  type: 'trainGone',
  train,
  joint,
});

export const occupancy = (at: number, section: SectionId, occupied: boolean): PlantRecord => ({
  at,
  type: 'occupancy',
  section,
  occupied,
});

export const moving = (at: number, points: string, to: PointsPosition): PlantRecord => ({
  at,
  type: 'pointsMoving',
  points,
  to,
  throwMs: 4_000,
});

export const detected = (at: number, points: string, position: PointsPosition): PlantRecord => ({
  at,
  type: 'pointsDetected',
  points,
  position,
});

export const display = (at: number, train: string, shows: CabAuthority): PlantRecord => ({
  at,
  type: 'cabDisplay',
  train,
  display: shows,
});

export const toSignal = (signal: string): CabAuthority => ({ end: { signal } });

export const lamp = (at: number, signal: string, aspect: 'danger' | 'proceed'): PlantRecord => ({
  at,
  type: 'lamp',
  signal,
  lamp: aspect,
  cause: 'commanded',
});

/** A train braking late, `extraM` more from line speed, at `rate`: its beginning or its end. */
export const lateBraking = (
  at: number,
  phase: 'begin' | 'end',
  id: number,
  train: string,
  extraM: number,
  rate: number,
): PlantRecord => ({
  at,
  type: 'fault',
  id,
  phase,
  fault: { kind: 'lateBraking', train: 0, extraM },
  train,
  rate,
});

/** Any other fault of the railway's own beginning or ending, on the train it landed on, if any. */
export const railwayFault = (
  at: number,
  phase: 'begin' | 'end',
  id: number,
  fault: RailwayFault,
  train?: string,
): PlantRecord => ({
  at,
  type: 'fault',
  id,
  phase,
  fault,
  ...(train === undefined ? {} : { train }),
});

type IncidentBody = Incident extends infer I
  ? I extends Incident
    ? Omit<I, 'type'>
    : never
  : never;

export const incident = (at: number, body: IncidentBody): PlantRecord => ({
  at,
  type: 'incident',
  ...body,
});

/** Entries of every kind the plant's invariants don't use, with a plant record they skip. */
export const UNUSED: readonly HistoryEntry[] = [
  { kind: 'start', time: 0, node: 'node-1', inc: 0, uid: 1, driftPpm: 0 },
  {
    kind: 'event',
    time: 1,
    node: 'node-1',
    inc: 0,
    event: { type: 'delivered', at: 1, to: 'ref /sharding/area/0/dj' },
  },
  { kind: 'note', time: 2, node: 'node-1', inc: 0, name: PLANT_NOTE, data: { at: 2 } },
  { kind: 'worldNote', time: 3, name: 'sample', data: { train: 'A', speed: 1 } },
  { kind: 'worldNote', time: 4, name: PLANT_NOTE },
  {
    kind: 'db',
    time: 5,
    node: 'node-1',
    op: 'shards.acquire',
    target: 'area/0',
    applied: true,
    ok: true,
    reply: 'delivered',
  },
  {
    kind: 'db',
    time: 6,
    node: 'node-1',
    op: 'journal.append',
    target: 'area-double-junction-dj@0+1',
    applied: false,
    ok: false,
    reply: 'delivered',
  },
  { kind: 'invoke', time: 7, op: 0, client: 'c', name: 'x', entity: { type: 'area', id: 'dj' } },
  { kind: 'future', time: 8 } as unknown as HistoryEntry,
];

/**
 * A section with no axle counter going clear with nothing to explain it, so its area takes a train
 * to have vanished.
 */
export const vanishes = (section: string): InterlockingEvent[] => [
  { type: 'indicated', values: [{ kind: 'section', id: section, occupied: false }] },
  { type: 'sectionSuspect', section, why: 'vanished' },
];
