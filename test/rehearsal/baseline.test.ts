// Milestone 5, T3: the baseline, the lies hunted on milestone 4's interlocking before any
// cross-check. Every lie that can hide something on the demo network has a class of failure that
// no limit marks, or says why it can't; each class's line was printed at the baseline's commit and
// its run recorded, and the panel draws it to its violation. T4 and T5 add that each line now runs
// clean, or with only `expected` violations, each naming its limit.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LIE_KINDS, railwayScenario, type RailwayViolation } from '../../src/rehearsal/index.js';
import { recordedRunOf } from '../../src/worker/recorded.js';
import { replayOf, violationsOf } from '../../src/worker/replay.js';
import { scenarioOfLine } from '../../scripts/hunt-args.ts';
import { timetable } from '../dispatcher/helpers.js';
import { BASELINE, BASELINE_CODE, BASELINE_LIMITS, NOT_FOUND, RECORDED_AT } from './baseline.js';

const rush = timetable('network-rush');
const root = fileURLToPath(new URL('../../', import.meta.url));
const runs = join(root, 'docs/decisions/data/0022-baseline/runs');

/** The plan a line carries, as the hunt prints it. */
const planOf = (line: string): { world?: string }[] =>
  (
    JSON.parse(atob(line.replace(/-/g, '+').replace(/_/g, '/'))) as {
      plan: { world?: string }[];
    }
  ).plan;

describe('the baseline', () => {
  it('has a class for every lie that can hide something here, or says why it has none', () => {
    const found = new Set(BASELINE.map((b) => b.lie));
    for (const lie of LIE_KINDS) {
      const why = NOT_FOUND.find((n) => n.lie === lie);
      expect(found.has(lie) || why !== undefined, lie).toBe(true);
      expect(found.has(lie) && why !== undefined, `${lie} found and not found`).toBe(false);
      if (why !== undefined) expect(existsSync(join(root, why.test)), why.test).toBe(true);
    }
    expect(found.has('obstruction')).toBe(true);
    const names = BASELINE.map((b) => b.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(BASELINE)('$name: its shrunk line has its lie, printed at the baseline', (b) => {
    expect(scenarioOfLine(b.line)).toEqual({ mode: b.mode, scenarioVersion: BASELINE_CODE });
    expect(planOf(b.line).map((f) => f.world)).toContain(b.lie);
    expect(b.shrunkTo).toBeLessThanOrEqual(b.faults);
  });

  it.each(BASELINE)(
    '$name: its run is recorded, broke its invariant unmarked, and plays to it',
    (b) => {
      const file = join(runs, `${b.name}.json`);
      expect(existsSync(file), file).toBe(true);
      const run = recordedRunOf(JSON.parse(readFileSync(file, 'utf8')));
      expect(run).toMatchObject({ name: b.name, line: b.line, code: RECORDED_AT, bug: null });
      expect(run.reproduced).toBe(true);
      const index = JSON.parse(readFileSync(join(runs, 'index.json'), 'utf8')) as unknown[];
      expect(index).toContainEqual({
        name: b.name,
        bug: null,
        invariant: b.invariant,
        message: b.message,
      });
      const v = violationsOf(run.history, rush).find(
        (x) => x.invariant === b.invariant && x.message === b.message,
      );
      expect(v, b.name).toBeDefined();
      expect(v?.expected).toBeUndefined();
      const replay = replayOf(run.history, rush);
      expect(replay.viewAt(replay.timeAt(v?.at ?? 0))).not.toBeNull();
    },
  );

  it.each(BASELINE_LIMITS)(
    'seed $seed: an obstruction on moving points is marked $limit on the code now',
    async (l) => {
      const { mode } = scenarioOfLine(l.line);
      const s = railwayScenario({ layout: rush.layout, timetable: rush, mode, mix: 'heavy' });
      const run = await s.run({ replay: l.line });
      expect(run.violations.filter((v) => v.invariant === 'noPointsUnderTrain')).toEqual([]);
      const marked = run.expected.find((v) => v.message === l.message) as
        RailwayViolation | undefined;
      expect(marked?.limit).toBe(l.limit);
    },
    120_000,
  );
});
