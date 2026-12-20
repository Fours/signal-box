// Milestone 4, T7: recorded runs. A trimmed history draws the same run as the whole one, at every
// sampled second, and finds the same violations; every bug the hunt found with a planted bug has
// its run recorded, which plays as the line it was recorded from, beside the bugs it found itself
// (T8); and anything else isn't taken for a recorded run. Milestone 5's planted bugs (T7) have theirs
// in 0022's folder. Some of those are in the area's fold, so the worker reads a recorded run's
// journals with the rules its areas kept, its bug's, and finds its violation with them, where the
// sound rules would read back what a sound area believed and miss it (milestone 5's open question
// 12, T9). A name that isn't a bug's is read with the sound rules.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
import { replayOf, rulesOf, violationsOf } from '../../src/worker/replay.js';
import { timetable } from '../dispatcher/helpers.js';
import { FOUND } from '../rehearsal/found.js';
import { PLANTED_RUNS } from '../rehearsal/planted.js';

const rush = timetable('network-rush');
const RUNS = new URL('../../docs/decisions/data/0021-runs-2026-12-15/', import.meta.url);
const PLANTED_5 = new URL('../../docs/decisions/data/0022-planted/', import.meta.url);
const found = PLANTED_RUNS.flatMap((r) => ('line' in r ? [r] : []));
/** The folder a found bug's run is recorded in: milestone 5's, or milestone 4's. */
const folderOf = (bug: string): URL =>
  existsSync(new URL(`${bug}.json`, PLANTED_5)) ? PLANTED_5 : RUNS;
const indexOf = (folder: URL): unknown[] =>
  JSON.parse(readFileSync(new URL('index.json', folder), 'utf8')) as unknown[];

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
  const index = indexOf(RUNS);
  const fifth = found.filter((b) => folderOf(b.bug) === PLANTED_5).map((b) => `${b.bug}.json`);

  it('are every bug the hunt found planted, and bugs it found itself, each listed, and nothing else', () => {
    const files = readdirSync(RUNS).filter((f) => f !== 'index.json');
    const planted = found.map((b) => `${b.bug}.json`).filter((f) => !fifth.includes(f));
    // T8's own finds, recorded before their fixes: found.test.ts checks each of them.
    const own = FOUND.map((b) => `${b.name}.json`).filter((f) => files.includes(f));
    expect(files.sort()).toEqual([...planted, ...own].sort());
    expect(index).toHaveLength(files.length);
  });

  it('are, for milestone 5’s planted bugs, every one found, each listed, and nothing else', () => {
    const files = readdirSync(PLANTED_5).filter((f) => f.endsWith('.json') && f !== 'index.json');
    expect(files.sort()).toEqual([...fifth].sort());
    expect(fifth.length).toBeGreaterThan(0);
    expect(indexOf(PLANTED_5)).toHaveLength(files.length);
  });

  for (const bug of found) {
    it(`${bug.bug} plays the line it was recorded from, to its violation`, () => {
      const folder = folderOf(bug.bug);
      const index = indexOf(folder);
      const run = recordedRunOf(
        JSON.parse(readFileSync(new URL(`${bug.bug}.json`, folder), 'utf8')),
      );
      expect(run.name).toBe(bug.bug);
      expect(run.line).toBe(bug.line);
      expect(run.bug).toBe(bug.bug);
      expect(run.reproduced).toBe(true);
      expect(index).toContainEqual(recordedEntry(run));
      const rules = rulesOf(run.bug);
      expect(rules).toBe(bug.bug);
      const replay = replayOf(run.history, rush, rules);
      const violations = violationsOf(run.history, rush, 'site', rules);
      const v = violations.find((x) => x.invariant === bug.invariant && x.message === bug.message);
      expect(v, bug.bug).toBeDefined();
      expect(replay.viewAt(replay.timeAt(v?.at ?? 0))).not.toBeNull();
    });
  }
});

describe('a recorded run read with the rules its areas kept', () => {
  it('finds a bug in the area’s fold that the sound rules miss, and draws what it believed', () => {
    const run = recordedRunOf(
      JSON.parse(readFileSync(new URL('forgets-suspicion.json', PLANTED_5), 'utf8')),
    );
    const row = found.find((b) => b.bug === 'forgets-suspicion');
    const own = (v: { invariant: string; message: string }) =>
      v.invariant === row?.invariant && v.message === row.message;
    const kept = violationsOf(run.history, rush, 'site', rulesOf(run.bug)).find(own);
    expect(kept).toBeDefined();
    // Read with the sound rules, the journal says the junction still suspected J_T1 once it
    // restarted, as a sound area would have: the lie counts as noticed, and the violation goes.
    expect(violationsOf(run.history, rush).some(own)).toBe(false);
    const bugged = replayOf(run.history, rush, rulesOf(run.bug));
    const sound = replayOf(run.history, rush);
    const at = kept?.at ?? 0;
    expect(bugged.viewAt(bugged.timeAt(at))?.sections['J_T1']?.suspect).toBeUndefined();
    expect(sound.viewAt(sound.timeAt(at))?.sections['J_T1']?.suspect).toBeDefined();
  });

  it('reads a run with no bug, or a name that isn’t one, with the sound rules', () => {
    expect(rulesOf(null)).toBeUndefined();
    expect(rulesOf('nope')).toBeUndefined();
    expect(rulesOf('forgets-suspicion')).toBe('forgets-suspicion');
  });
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
