// Milestone 4, T7: recorded runs. A trimmed history draws the same run as the whole one, at every
// sampled second, and finds the same violations; every bug the hunt found with a planted bug has
// its run recorded, which plays as the line it was recorded from, beside the bugs it found itself
// (T8); and anything else isn't taken for a recorded run.
import { readdirSync, readFileSync } from 'node:fs';
import type { History } from '@kylewillett/troupe/rehearsal';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  plantedOf,
  railwayScenario,
  readLine,
  SAMPLE_NOTE,
  timingsOf,
  trimHistory,
} from '../../src/rehearsal/index.js';
import { recordedEntry, recordedRunOf, recordRun } from '../../src/worker/recorded.js';
import { replayOf, violationsOf } from '../../src/worker/replay.js';
import { timetable } from '../dispatcher/helpers.js';
import { FOUND } from '../rehearsal/found.js';
import { PLANTED_RUNS } from '../rehearsal/planted.js';

const rush = timetable('network-rush');
const RUNS = new URL('../../docs/decisions/data/0021-runs-2026-12-15/', import.meta.url);
const found = PLANTED_RUNS.flatMap((r) => ('line' in r ? [r] : []));

/** A found bug's line, replayed with its bug and samples on: the whole history. */
async function whole(bug: (typeof found)[number]): Promise<History> {
  const { mode, scenarioVersion } = readLine(bug.line);
  const planted = plantedOf(scenarioVersion);
  const s = railwayScenario({
    layout: rush.layout,
    timetable: rush,
    mix: 'railway',
    mode,
    samples: true,
    timings: timingsOf(scenarioVersion),
    ...(planted === undefined ? {} : { planted }),
  });
  const run = await s.run({ replay: bug.line });
  return run.history;
}

describe('a trimmed history', () => {
  const histories = new Map<string, History>();
  beforeAll(async () => {
    for (const bug of found.slice(0, 2)) histories.set(bug.bug, await whole(bug));
  }, 60_000);

  it('draws the same as the whole one, at every sampled second', () => {
    for (const [bug, history] of histories) {
      const trimmed = trimHistory(history);
      expect(trimmed.length, bug).toBeLessThan(history.length / 5);
      const a = replayOf(history, rush);
      const b = replayOf(trimmed, rush);
      expect(b.span, bug).toEqual(a.span);
      expect(b.marks, bug).toEqual(a.marks);
      const span = a.span ?? { from: 0, to: 0 };
      for (let t = span.from; t <= span.to; t += 1_000) {
        expect(b.viewAt(t), `${bug} at ${String(t)}`).toEqual(a.viewAt(t));
      }
    }
  });

  it('finds the same violations as the whole one, the line’s among them', () => {
    for (const bug of found.slice(0, 2)) {
      const history = histories.get(bug.bug) as History;
      const all = violationsOf(history, rush);
      expect(violationsOf(trimHistory(history), rush), bug.bug).toEqual(all);
      expect(all.some((v) => v.invariant === bug.invariant && v.message === bug.message)).toBe(
        true,
      );
    }
  });

  it('keeps no message events, and everything else', () => {
    const history = histories.get(found[0]?.bug ?? '') as History;
    const trimmed = trimHistory(history);
    expect(trimmed.some((e) => e.kind === 'event' && e.event.type === 'delivered')).toBe(false);
    const rest = history.filter((e) => e.kind !== 'event' || e.event.type !== 'delivered');
    expect(trimmed).toEqual(rest);
  });
});

describe('the recorded runs', () => {
  const index = JSON.parse(readFileSync(new URL('index.json', RUNS), 'utf8')) as unknown[];

  it('are every bug the hunt found planted, and bugs it found itself, each listed, and nothing else', () => {
    const files = readdirSync(RUNS).filter((f) => f !== 'index.json');
    const planted = found.map((b) => `${b.bug}.json`);
    // T8's own finds, recorded before their fixes: found.test.ts checks each of them.
    const own = FOUND.map((b) => `${b.name}.json`).filter((f) => files.includes(f));
    expect(files.sort()).toEqual([...planted, ...own].sort());
    expect(index).toHaveLength(files.length);
  });

  for (const bug of found) {
    it(`${bug.bug} plays the line it was recorded from, to its violation`, () => {
      const run = recordedRunOf(JSON.parse(readFileSync(new URL(`${bug.bug}.json`, RUNS), 'utf8')));
      expect(run.name).toBe(bug.bug);
      expect(run.line).toBe(bug.line);
      expect(run.bug).toBe(bug.bug);
      expect(run.reproduced).toBe(true);
      expect(index).toContainEqual(recordedEntry(run));
      const violations = violationsOf(run.history, rush);
      const v = violations.find((x) => x.invariant === bug.invariant && x.message === bug.message);
      expect(v, bug.bug).toBeDefined();
      const replay = replayOf(run.history, rush);
      expect(replay.viewAt(replay.timeAt(v?.at ?? 0))).not.toBeNull();
    });
  }
});

describe('recordedRunOf', () => {
  const good = {
    format: 1,
    name: 'a-run',
    line: found[0]?.line ?? '',
    code: 'abc1234',
    bug: null,
    reproduced: true,
    message: 'reproduced',
    history: [{ kind: 'run' }, { kind: 'worldNote', name: SAMPLE_NOTE }, { kind: 'journal' }],
  };

  it('takes a recorded run', () => {
    expect(recordedRunOf(good)).toBe(good);
  });

  it.each([
    ['not an object', 7],
    ['format', { ...good, format: 2 }],
    ['name', { ...good, name: 'A Run' }],
    ['no line', { ...good, line: 3 }],
    ['decode', { ...good, line: '!!!' }],
    ['commit', { ...good, code: null }],
    ['bug', { ...good, bug: 3 }],
    ['replay', { ...good, reproduced: 'yes' }],
    ['no history', { ...good, history: {} }],
    ['start with its run', { ...good, history: [{ kind: 'journal' }] }],
    ['end with its journal', { ...good, history: [{ kind: 'run' }] }],
    ['no samples', { ...good, history: [{ kind: 'run' }, { kind: 'journal' }] }],
  ])('refuses one with %s', (why, value) => {
    expect(() => recordedRunOf(value)).toThrow(new RegExp(`Not a recorded run: .*${why}`));
  });

  it('records a run trimmed, and refuses a name the site can’t serve', () => {
    const history = [
      ...good.history.slice(0, 2),
      { kind: 'event', event: { type: 'delivered' } },
      { kind: 'journal' },
    ] as unknown as History;
    const options = { ...good, history };
    expect(recordRun(options).history).toEqual(good.history);
    expect(() => recordRun({ ...options, name: '../x' })).toThrow(TypeError);
  });
});
