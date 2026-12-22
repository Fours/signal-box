// Milestone 4, T7: the worker's replay run. A line runs on the railway's scenario with samples on,
// saying how far it has got as it goes, then serves the panel each moment it asks for; a recorded
// run is fetched and played the same way, its journals read with the rules its areas kept, its
// bug's, where a pasted line is read with the sound ones (milestone 5, T9); a line from another
// commit says so; and anything that can't be played says why, without touching what was playing.
import { readFileSync } from 'node:fs';
import { isJsonValue, jsonProblem } from '@kylewillett/troupe';
import { scenario } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import { railwayScenarioOptions } from '../../src/rehearsal/index.js';
import type { FromWorker, Replayed } from '../../src/worker/index.js';
import { createReplayRun, PROGRESS_EVERY_MS } from '../../src/worker/replay-run.js';
import { timetable } from '../dispatcher/helpers.js';
import { builtIn } from '../plant/helpers.js';

const rush = timetable('network-rush');
const little = timetable('little-railway', builtIn('little-railway'));
const RUNS = new URL('../../docs/decisions/data/0021-runs-2026-12-15/', import.meta.url);
const PLANTED_5 = new URL('../../docs/decisions/data/0022-planted/', import.meta.url);
const RUNS_5 = new URL('../../docs/decisions/data/0026-runs/', import.meta.url);

/** A line of a short run with a kill and a railway fault, from code at `version`. */
async function lineOf(version?: string, on = rush): Promise<string> {
  const s = scenario(
    railwayScenarioOptions({
      layout: on.layout,
      timetable: on,
      mix: 'railway',
      ...(version === undefined ? {} : { version }),
    }),
  );
  const run = await s.run({
    seed: 4,
    plan: [
      { at: 20_000, kill: 'node-2', restartAfterMs: 5_000 },
      { at: 30_000, world: 'radioCut', ms: 10_000, data: { train: 0 } },
    ],
    untilMs: 60_000,
  });
  return run.replay;
}

function setup(version?: string, folder = RUNS, plan = rush) {
  const posted: FromWorker[] = [];
  const fetched: string[] = [];
  const run = createReplayRun({
    plan,
    post: (m) => posted.push(m),
    fetchJson: (url) => {
      fetched.push(url);
      return Promise.resolve(JSON.parse(readFileSync(new URL(url, folder), 'utf8')) as unknown);
    },
    ...(version === undefined ? {} : { version }),
  });
  const until = async (type: FromWorker['type']): Promise<FromWorker> => {
    for (let i = 0; i < 2_000; i += 1) {
      const found = posted.find((m) => m.type === type);
      if (found !== undefined) return found;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Nothing posted of type ${type}`);
  };
  return { run, posted, fetched, until };
}

describe('replaying a line', () => {
  it('says how far it has run, then plays it, to every moment asked for', async () => {
    const line = await lineOf('abc1234');
    const s = setup('abc1234');
    s.run.receive({ type: 'replay', line });
    expect(s.run.playing()).toBe(true);
    const replayed = (await s.until('replayed')) as Replayed & { type: 'replayed' };
    const progress = s.posted.filter((m) => m.type === 'replaying');
    expect(progress[0]).toEqual({ type: 'replaying', doneMs: 0, untilMs: 60_000 });
    expect(progress.length).toBe(60_000 / PROGRESS_EVERY_MS + 1);
    expect(replayed).toMatchObject({
      line,
      recorded: null,
      seed: 4,
      mode: 'contract',
      reproduced: true,
      otherCode: null,
      recordedViolation: null,
    });
    expect(replayed.plan).toHaveLength(2);
    // A mark as each fault began and ended.
    expect(replayed.marks.filter((m) => m.kind === 'fault')).toHaveLength(2);
    expect(replayed.marks.filter((m) => m.kind === 'cleared')).toHaveLength(2);
    expect(replayed.to).toBeGreaterThan(replayed.from);
    s.run.receive({ type: 'viewAt', at: 25_000, ask: 3 });
    const past = s.posted.at(-1);
    expect(past?.type).toBe('past');
    if (past?.type !== 'past') return;
    expect(past.ask).toBe(3);
    expect(past.view.at).toBe(25_000);
    expect(past.view.live).toBe(false);
    for (const m of s.posted) expect(jsonProblem(m), m.type).toBeUndefined();
    expect(s.posted.every((m) => isJsonValue(m))).toBe(true);
  }, 60_000);

  it('says a line from another commit may not reproduce here', async () => {
    const s = setup('def5678');
    s.run.receive({ type: 'replay', line: await lineOf('abc1234+changes') });
    const replayed = (await s.until('replayed')) as Replayed;
    expect(replayed.otherCode).toBe('abc1234');
  }, 60_000);

  it('drops a replay asked for before the last, and one that ends after end()', async () => {
    const line = await lineOf();
    const s = setup();
    s.run.receive({ type: 'replay', line: 'nonsense' });
    s.run.receive({ type: 'replay', line });
    await s.until('replayed');
    expect(s.posted.filter((m) => m.type === 'replayFailed')).toEqual([]);
    const later = setup();
    later.run.receive({ type: 'replay', line });
    later.run.end();
    expect(later.run.playing()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(later.posted.filter((m) => m.type === 'replayed')).toEqual([]);
    later.run.receive({ type: 'viewAt', at: 1_000, ask: 1 });
    expect(later.posted.filter((m) => m.type === 'past')).toEqual([]);
  }, 60_000);
});

describe('a line from another railway (milestone 6, T8)', () => {
  const failure = async (s: ReturnType<typeof setup>) => {
    const failed = await s.until('replayFailed');
    return failed.type === 'replayFailed' ? failed.message : '';
  };

  it('plays on its own page', async () => {
    const line = await lineOf('abc1234', little);
    const s = setup('abc1234', RUNS, little);
    s.run.receive({ type: 'replay', line });
    const replayed = (await s.until('replayed')) as Replayed;
    expect(replayed).toMatchObject({ line, reproduced: true, otherCode: null });
    s.run.receive({ type: 'viewAt', at: 40_000, ask: 1 });
    const past = s.posted.at(-1);
    expect(past?.type === 'past' && past.view.trains.map((t) => t.headcode).sort()).toEqual([
      '1A01',
      '2B01',
    ]);
  }, 60_000);

  it('is refused on the other’s, which says where it plays', async () => {
    const here = setup();
    here.run.receive({ type: 'replay', line: await lineOf('abc1234', little) });
    expect(await failure(here)).toBe(
      "It's from Little Railway, so it plays at /little-railway/, not here.",
    );
    expect(here.run.playing()).toBe(false);
    const there = setup(undefined, RUNS, little);
    there.run.receive({ type: 'recorded', url: 'no-conflict-check.json' });
    expect(await failure(there)).toBe("It's from the demo network, so it plays at /, not here.");
  }, 60_000);

  it('is refused on both if the site has no such railway', async () => {
    const railway = { ...little, layout: { ...little.layout, id: 'branch-line' } };
    const s = setup();
    s.run.receive({ type: 'replay', line: await lineOf('abc1234', railway) });
    expect(await failure(s)).toBe("It's from branch-line, a railway this site doesn't have.");
  }, 60_000);
});

describe('playing a recorded run', () => {
  it('fetches it and plays it to its violation, drawn where it is', async () => {
    const s = setup();
    s.run.receive({ type: 'recorded', url: 'no-conflict-check.json' });
    const replayed = (await s.until('replayed')) as Replayed;
    expect(s.fetched).toEqual(['no-conflict-check.json']);
    expect(replayed.recorded).toBe('no-conflict-check');
    expect(replayed.reproduced).toBe(true);
    const first = replayed.violations[0];
    expect(first?.invariant).toBe('noConflictingRoutes');
    expect(first?.about.areas).toEqual(['single']);
    expect(replayed.marks.some((m) => m.kind === 'violation' && m.at === first?.at)).toBe(true);
  });

  it('runs on to a violation that falls after its last sample, and draws it there', async () => {
    // blank-cab's shrunk run ends 200 ms after its violation, before the next sample.
    const s = setup();
    s.run.receive({ type: 'recorded', url: 'blank-cab.json' });
    const replayed = (await s.until('replayed')) as Replayed;
    const at = replayed.violations[0]?.at ?? 0;
    expect(replayed.to).toBe(at);
    s.run.receive({ type: 'viewAt', at, ask: 1 });
    const past = s.posted.find((m) => m.type === 'past');
    expect(past?.type === 'past' && past.view.at).toBe(at);
  });

  it('keeps its own violation one, though the invariants have since come to expect it', async () => {
    // overran-in-route was recorded before noRoutesLeftLocked expected a route left under a train
    // that overran (decision 0021), and the site's invariants mark it expected now.
    const s = setup();
    s.run.receive({ type: 'recorded', url: 'overran-in-route.json' });
    const replayed = (await s.until('replayed')) as Replayed;
    const message =
      'When the run ended, area single held L_S6-J_S10 releasing, for no working still running';
    expect(replayed.violations.map((v) => [v.invariant, v.message])).toEqual([
      ['noRoutesLeftLocked', message],
    ]);
    expect(replayed.violations[0]?.expected).toMatch(/until a signaller sends it on/);
    expect(replayed.marks.filter((m) => m.kind === 'violation')).toHaveLength(1);
    // Its other stated limits stay expected: u2 braking late as it overran J_S10.
    expect(replayed.expected.map((v) => v.invariant)).toEqual(['noOverrun']);
  });
});

describe('a recorded run with a bug in its area’s fold', () => {
  it('is read with the rules its areas kept, and a pasted line with the sound ones', async () => {
    const text = readFileSync(new URL('forgets-suspicion.json', PLANTED_5), 'utf8');
    const file = JSON.parse(text) as { line: string; message: string };
    const s = setup(undefined, PLANTED_5);
    s.run.receive({ type: 'recorded', url: 'forgets-suspicion.json' });
    const replayed = (await s.until('replayed')) as Replayed;
    expect(replayed.violations.map((v) => v.invariant)).toContain('liesNoticed');
    expect(replayed.violations.find((v) => v.invariant === 'liesNoticed')?.message).toMatch(
      /J_T1's track circuit read clear over b1/,
    );
    // Its line, pasted, replays with no bug at all: the area suspects J_T1 again, and nothing is
    // left unnoticed.
    const pasted = setup();
    pasted.run.receive({ type: 'replay', line: file.line });
    const again = (await pasted.until('replayed')) as Replayed;
    expect(again.violations.filter((v) => v.invariant === 'liesNoticed')).toEqual([]);
  }, 120_000);
});

describe('a recorded run found on tight timings', () => {
  it('is judged on them, as the hunt judged it', async () => {
    // stood-still was found on tight timings, where a lie must be noticed within 9 s; on the
    // site's it would have 3 s, and the junction's miss would fall on another moment.
    const s = setup(undefined, RUNS_5);
    s.run.receive({ type: 'recorded', url: 'stood-still.json' });
    const replayed = (await s.until('replayed')) as Replayed;
    expect(replayed.violations.map((v) => [v.invariant, v.message])).toContainEqual([
      'liesNoticed',
      "Area junction didn't notice, 9.0 s on, that J_T1's track circuit read clear over b1",
    ]);
    expect(replayed.marks.some((m) => m.kind === 'violation')).toBe(true);
  }, 120_000);
});

describe('what can’t be played', () => {
  it.each([
    ['a line that isn’t one', { type: 'replay', line: 'not a line' } as const, /decode/],
    ['a recorded run that isn’t one', { type: 'recorded', url: 'index.json' } as const, /recorded/],
  ])('%s says why', async (_name, message, why) => {
    const s = setup();
    s.run.receive(message);
    const failed = await s.until('replayFailed');
    expect(failed.type === 'replayFailed' && failed.message).toMatch(why);
    expect(s.run.playing()).toBe(false);
  });

  it('ignores the live run’s messages, and needs its functions', () => {
    const s = setup();
    s.run.receive({ type: 'speed', speed: 4 });
    s.run.receive({ type: 'viewAt', at: 0, ask: 1 });
    expect(s.posted).toEqual([]);
    expect(() =>
      createReplayRun({ plan: rush, post: 3 as never, fetchJson: () => Promise.resolve(null) }),
    ).toThrow(TypeError);
  });
});
