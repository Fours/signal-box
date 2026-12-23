// Milestone 4, T3: every plant any test makes, in milestones 1 to 3's tests and since, is judged by
// the safety invariants once the test ends, if its record has no incident. Its record becomes a
// history as a run with no faults has it, the plant's notes and the journal from every in-memory
// persistence the test made, and every invariant must pass it (decision 0019). So a test that
// shows the railway working is also a near miss the invariants mustn't flag.
//
// createPlant and inMemoryPersistence are wrapped, not replaced: each does what it did, and is
// remembered for the check. A test that sets up something unsafe on purpose, which no incident
// records, says so with `unsafeOnPurpose`, and why.
import type { History, HistoryEntry, JournalEvent } from '@kylewillett/troupe/rehearsal';
import type { Persistence } from '@kylewillett/troupe/persistence';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { areaStreamId } from '../../src/interlocking/index.js';
import type { Plant } from '../../src/plant/index.js';
import { PLANT_NOTE, safetyInvariants, type RailwayViolation } from '../../src/rehearsal/index.js';

const made = vi.hoisted(() => ({
  plants: [] as Plant[],
  persistences: [] as Persistence[],
  /** Plants a test made unsafe on purpose, with why. */
  exempt: new Map<Plant, string>(),
}));

vi.mock('../../src/plant/plant.js', async (original) => {
  const actual = await original<typeof import('../../src/plant/plant.js')>();
  return {
    ...actual,
    createPlant: (...args: Parameters<typeof actual.createPlant>) => {
      const plant = actual.createPlant(...args);
      made.plants.push(plant);
      return plant;
    },
  };
});

vi.mock('@kylewillett/troupe/persistence', async (original) => {
  const actual = await original<typeof import('@kylewillett/troupe/persistence')>();
  return {
    ...actual,
    inMemoryPersistence: (...args: Parameters<typeof actual.inMemoryPersistence>) => {
      const persistence = actual.inMemoryPersistence(...args);
      made.persistences.push(persistence);
      return persistence;
    },
  };
});

/** Every event of the plant's layout's areas in one persistence. */
async function areaEvents(plant: Plant, persistence: Persistence): Promise<JournalEvent[]> {
  const events: JournalEvent[] = [];
  for (const area of plant.layout.areas) {
    const stream = areaStreamId(plant.layout, area.id);
    for (const e of await persistence.journal.read(stream, 1, Number.MAX_SAFE_INTEGER)) {
      events.push({ persistenceId: stream, seq: e.seq, event: e.event as never });
    }
  }
  return events;
}

/** The plant's record as a history with no faults, ending with one persistence's journal. */
function historyOf(plant: Plant, events: readonly JournalEvent[]): History {
  const notes: HistoryEntry[] = plant.record.map((r) => ({
    kind: 'worldNote',
    time: r.at,
    name: PLANT_NOTE,
    data: r as never,
  }));
  const end = plant.record.at(-1)?.at ?? 0;
  return [...notes, { kind: 'journal', time: end, events }];
}

/**
 * What the safety invariants find on a plant's record, alone and with the area journals of each
 * persistence given. A record with an incident isn't judged: its test is about the incident.
 */
export async function judge(
  plant: Plant,
  persistences: readonly Persistence[],
): Promise<RailwayViolation[]> {
  if (plant.record.some((r) => r.type === 'incident')) return [];
  return judgeAll(plant, persistences);
}

/** The same, on a record with incidents too, for a test about whether anything goes wrong. */
export async function judgeAll(
  plant: Plant,
  persistences: readonly Persistence[],
): Promise<RailwayViolation[]> {
  const invariants = safetyInvariants(plant.layout);
  const journals = await Promise.all(persistences.map((p) => areaEvents(plant, p)));
  const histories = [historyOf(plant, []), ...journals.map((j) => historyOf(plant, j))];
  return histories.flatMap((h) => invariants.flatMap((i) => i.check(h)));
}

/** Leaves a plant the current test made unsafe on purpose out of the check, saying why. */
export function unsafeOnPurpose(plant: Plant, why: string): void {
  if (why.trim() === '') throw new RangeError('Say why the plant is unsafe on purpose');
  made.exempt.set(plant, why);
}

/** The plants and persistences the current test has made so far. */
export const madeSoFar = (): {
  plants: readonly Plant[];
  persistences: readonly Persistence[];
} => ({
  plants: [...made.plants],
  persistences: [...made.persistences],
});

beforeEach(() => {
  made.plants.length = 0;
  made.persistences.length = 0;
  made.exempt.clear();
});

afterEach(async () => {
  for (const plant of made.plants) {
    if (made.exempt.has(plant)) continue;
    const found = await judge(plant, made.persistences);
    expect(found, `the safety invariants on ${plant.layout.id}'s record`).toEqual([]);
  }
});
