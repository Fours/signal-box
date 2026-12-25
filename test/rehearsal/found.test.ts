// Milestone 4, T8, milestone 5, T8, and milestone 7, T1 and T8: every bug the hunt found stays fixed. Each was found from
// random seeds, or by hand from one, where its entry says so, shrunk, and its run recorded at the commit before its fix, for the site. Its line
// replays here on the code as it is now, with every invariant checked, and breaks none. A line printed before a fix
// names the commit it was printed at, so the recorded run, not the line, is what still shows the bug,
// and the panel draws it to its violation.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  railwayInvariants,
  railwayNamed,
  railwayScenario,
  railwayVersion,
  timingsOf,
  timingsVersion,
} from '../../src/rehearsal/index.js';
import { recordedRunOf } from '../../src/worker/recorded.js';
import { replayOf, violationsOf } from '../../src/worker/replay.js';
import { scenarioOfLine } from '../../scripts/hunt-args.ts';
import type { TimetablePlan } from '../../src/timetable/index.js';
import { builtIn } from '../plant/helpers.js';
import { timetable } from '../dispatcher/helpers.js';
import { FOUND, type FoundBug } from './found.js';

const rush = timetable('network-rush');
const little = timetable('little-railway', builtIn('little-railway'));
/** The railway a bug was found on, by its line, on the timetable the hunt runs it on. */
const planOf = (scenarioVersion: string | undefined): TimetablePlan =>
  railwayNamed(scenarioVersion) === 'little-railway' ? little : rush;
const root = fileURLToPath(new URL('../../', import.meta.url));
const data = join(root, 'docs/decisions/data');

/**
 * The recorded run of a found bug, from whichever folder holds it: milestone 4's 0021-runs-<date>,
 * milestone 5's 0026-runs, or milestone 7's 0026-little-railway and 0026-last-round-runs, which the
 * site doesn't serve yet.
 */
function recordedOf(bug: FoundBug): { file: string; index: unknown[] } | undefined {
  const folders = readdirSync(data).filter((f) =>
    /^0021-runs-\d{4}-\d{2}-\d{2}$|^0026-runs$|^0026-little-railway$|^0026-last-round-runs$/.test(
      f,
    ),
  );
  for (const folder of folders) {
    const file = join(data, folder, `${bug.name}.json`);
    if (existsSync(file)) {
      const index = JSON.parse(readFileSync(join(data, folder, 'index.json'), 'utf8')) as unknown[];
      return { file, index };
    }
  }
  return undefined;
}

describe('the bugs the hunt found', () => {
  it('are listed once each, each found by an invariant a run is checked on', () => {
    const names = FOUND.map((b) => b.name);
    expect(new Set(names).size).toBe(names.length);
    const invariants = railwayInvariants(rush).map((i) => i.name);
    for (const bug of FOUND) {
      expect(invariants).toContain(bug.invariant);
      expect(bug.shrunkTo).toBeLessThanOrEqual(bug.faults);
      expect(existsSync(join(root, bug.test)), bug.test).toBe(true);
    }
  });

  it.each(FOUND)(
    '$name: its line was printed before its fix, and its run recorded there',
    (bug) => {
      // The commit, and the timings it ran on, if not the site's (T8's round on tight timings).
      const { scenarioVersion } = scenarioOfLine(bug.line);
      const plan = planOf(scenarioVersion);
      expect(scenarioVersion).toBe(
        timingsVersion(railwayVersion(bug.code, plan.layout.id), timingsOf(scenarioVersion)),
      );
      const recorded = recordedOf(bug);
      expect(recorded, `a recorded run named ${bug.name}`).toBeDefined();
      const run = recordedRunOf(JSON.parse(readFileSync(recorded?.file ?? '', 'utf8')));
      expect(run).toMatchObject({ name: bug.name, line: bug.line, code: bug.code, bug: null });
      expect(run.reproduced).toBe(true);
      expect(recorded?.index).toContainEqual({
        name: bug.name,
        bug: null,
        invariant: bug.invariant,
        message: bug.message,
      });
      // And the panel draws it to the moment it went wrong.
      const v = violationsOf(run.history, plan, timingsOf(scenarioVersion)).find(
        (x) => x.invariant === bug.invariant && x.message === bug.message,
      );
      expect(v, bug.name).toBeDefined();
      const replay = replayOf(run.history, plan);
      expect(replay.viewAt(replay.timeAt(v?.at ?? 0))).not.toBeNull();
    },
  );

  it.each(FOUND)(
    '$name: its line replays on the fixed code with every invariant, and breaks none',
    async (bug) => {
      const { mode, scenarioVersion } = scenarioOfLine(bug.line);
      // As the hunt's --replay builds it, with every kind of fault, the lies among them, on the
      // line's timings. A replay runs the line's plan and draws nothing, so the mix changes
      // nothing else.
      const s = railwayScenario({
        layout: planOf(scenarioVersion).layout,
        timetable: planOf(scenarioVersion),
        mode,
        mix: 'heavy',
        timings: timingsOf(scenarioVersion),
      });
      const run = await s.run({ replay: bug.line });
      expect(run.violations).toEqual([]);
    },
    180_000,
  );
});
