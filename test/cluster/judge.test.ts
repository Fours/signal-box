// The judge of a real run (milestone 7, T3), on hand-written records and journals: it builds a
// history the invariants read as they read a rehearsed one, with every event at the time it was
// stored. test/multiprocess/ judges real runs.
import { describe, expect, it } from 'vitest';
import { areaStreamId, type PlantRecord } from '../../src/index.js';
import { streamEvents } from '../../src/rehearsal/index.js';
import type { StoredEvent } from '../../cluster/database.ts';
import { historyOf, judgeRun } from '../../cluster/judge.ts';
import { parseRecord } from '../../cluster/record.ts';
import { builtIn } from '../plant/helpers.js';

const layout = builtIn('double-junction');
const stream = areaStreamId(layout, 'dj');

const placed = (at: number, train: string, section: string): PlantRecord => ({
  at,
  type: 'trainPlaced',
  train,
  headcode: train,
  sections: [section],
  direction: 'up',
});
const set = (time: number, seq: number, route: string): StoredEvent => ({
  persistenceId: stream,
  seq,
  time,
  event: { type: 'routeSet', route, setting: seq },
});

describe('the judge', () => {
  it('times each event by when its node stored it, among the plant’s notes', () => {
    const record = [placed(1_000, 'A', 'T1'), placed(3_000, 'B', 'T3')];
    const history = historyOf(record, [set(2_000, 1, 'S1-S4'), set(3_000, 2, 'S3-S6')]);
    expect(history.map((e) => [e.kind, e.time])).toEqual([
      ['worldNote', 1_000],
      ['db', 2_000],
      ['worldNote', 3_000],
      ['db', 3_000],
      ['journal', 3_000],
    ]);
    expect(streamEvents(history, stream).map((e) => [e.seq, e.time])).toEqual([
      [1, 2_000],
      [2, 3_000],
    ]);
  });

  it('passes a run with nothing wrong, and an empty one', () => {
    expect(judgeRun(layout, [placed(0, 'A', 'T1'), placed(0, 'B', 'T3')], [])).toEqual([]);
    expect(judgeRun(layout, [], [])).toEqual([]);
  });

  it('fails one with two trains in one section', () => {
    const found = judgeRun(layout, [placed(0, 'A', 'T1'), placed(500, 'B', 'T1')], []);
    expect(found.map((v) => [v.invariant, v.time, v.expected])).toEqual([
      ['noCollision', 500, undefined],
    ]);
  });

  it('fails one whose journal has two conflicting routes set at once', () => {
    const found = judgeRun(layout, [], [set(2_000, 1, 'S1-S4'), set(4_000, 2, 'S3-S6')]);
    expect(found.map((v) => [v.invariant, v.time])).toEqual([['noConflictingRoutes', 4_000]]);
  });
});

describe('the record’s file', () => {
  const entries = [placed(0, 'A', 'T1'), placed(500, 'B', 'T3')];
  const text = [{ run: 'r1' }, ...entries].map((l) => `${JSON.stringify(l)}\n`).join('');

  it('reads back as it was written', () => {
    expect(parseRecord(text)).toEqual({ run: 'r1', entries });
  });

  it('leaves out a last line the plant hasn’t finished writing', () => {
    expect(parseRecord(text.slice(0, -5))).toEqual({ run: 'r1', entries: entries.slice(0, 1) });
  });

  it('refuses a file that names no run', () => {
    expect(() => parseRecord('')).toThrow(/names no run/);
    expect(() => parseRecord(`${JSON.stringify(entries[0])}\n`)).toThrow(/names no run/);
  });
});
