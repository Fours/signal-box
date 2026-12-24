// The safety invariants, on a real run (milestone 7, "Judging a real run"): the same ones the hunt
// judges by, on a history built from the plant's record and the areas' journals. Run it on a run
// that's going or one that's over:
//
//   RECORD_FILE=record.jsonl node cluster/judge.ts
//
// It exits 1 if the run broke one.
import type { History, HistoryEntry, JournalEvent } from '@kylewillett/troupe/rehearsal';
import type { Layout, PlantRecord } from 'signal-box';
import { PLANT_NOTE, safetyInvariants, type RailwayViolation } from 'signal-box/rehearsal';
import { clusterScheduler } from './clock.ts';
import { openDatabase, type StoredEvent } from './database.ts';
import { judgeEnv } from './env.ts';
import { processLog, runMain } from './log.ts';
import { readRailway } from './railway.ts';
import { readRecord } from './record.ts';

/**
 * The node each append is put down to. The journal doesn't say which it was, and the invariants ask
 * only so they can excuse an area for what the simulator did to its node, which nothing did here.
 */
const SOME_NODE = 'cluster';

/**
 * A real run as the invariants read one: each entry of the plant's record as the world's note, each
 * event's append at the time its node stored it, so what an area believed is timed, and the journal.
 */
export function historyOf(record: readonly PlantRecord[], events: readonly StoredEvent[]): History {
  const notes = record.map((entry): HistoryEntry => ({
    kind: 'worldNote',
    time: entry.at,
    name: PLANT_NOTE,
    data: entry as never,
  }));
  const appends = events.map(({ persistenceId, seq, time }): HistoryEntry => ({
    kind: 'db',
    time,
    node: SOME_NODE,
    op: 'journal.append',
    target: `${persistenceId}@${String(seq - 1)}+1`,
    applied: true,
    ok: true,
    reply: 'delivered',
  }));
  // Sorted stably, so the plant's entry goes before an append at the same moment, as it caused it.
  const entries = [...notes, ...appends].sort((a, b) => a.time - b.time);
  const journal = events.map(({ persistenceId, seq, event }): JournalEvent => ({
    persistenceId,
    seq,
    event: event as never,
  }));
  return [...entries, { kind: 'journal', time: entries.at(-1)?.time ?? 0, events: journal }];
}

/** Every violation of a safety invariant on a real run, those marked `expected` included. */
export function judgeRun(
  layout: Layout,
  record: readonly PlantRecord[],
  events: readonly StoredEvent[],
): RailwayViolation[] {
  const history = historyOf(record, events);
  return safetyInvariants(layout).flatMap((invariant) => [...invariant.check(history)]);
}

if (import.meta.main) {
  runMain(async () => {
    const env = judgeEnv(process.env);
    const scheduler = clusterScheduler();
    const database = openDatabase(env, scheduler, processLog(scheduler));
    const run = await database.readRun();
    if (run === null) throw new Error('The database has no run in it to judge');
    // The journal first: on a run that's still going, the record then holds all that led to it.
    const events = await database.readEvents();
    await database.close();
    const record = readRecord(env.recordFile);
    if (record.run !== run.id) {
      throw new Error(
        `The record in ${env.recordFile} is of run ${record.run}, and the database's is ${run.id}`,
      );
    }
    const found = judgeRun(readRailway(run.timetable).layout, record.entries, events);
    for (const { invariant, message, time, expected } of found) {
      const when =
        run.startsAt === null ? '' : ` at ${((time - run.startsAt) / 1_000).toFixed(1)} s`;
      const why = expected === undefined ? '' : ` (expected: ${expected})`;
      console.log(`${invariant}${when}: ${message}${why}`);
    }
    const broken = found.filter((v) => v.expected === undefined).length;
    const judged = `${String(record.entries.length)} entries of the plant's record and ${String(events.length)} events`;
    console.log(
      broken === 0
        ? `Run ${run.id} is safe: no invariant broken, on ${judged}.`
        : `FAILED: ${String(broken)} violations, on ${judged}.`,
    );
    process.exitCode = broken === 0 ? 0 : 1;
  });
}
