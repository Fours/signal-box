// Milestone 4, T6: each invariant is shown to catch what it's there for. Every planted bug was
// found from random seeds by `npm run hunt -- --planted <bug>`, by an invariant on its row, and
// shrunk: its line replays here with the bug, and finds the same violation, and without it, as the
// site would replay it, runs clean. A bug the hunt couldn't find names the test that shows why.
// And nothing the site runs can plant one. Milestone 5, T7: the narrowness check, that the run
// with the bug marks nothing `expected` the run without it doesn't (decision 0022).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { replay, type Run } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import * as app from '../../src/index.js';
import {
  LIMITS_ON_THE_AREA,
  PLANTED,
  PLANTED_BUGS,
  plantedOf,
  plantedRow,
  railwayInvariants,
  railwayScenario,
  type PlantedBug,
} from '../../src/rehearsal/index.js';
import { plantedVersion } from '../../src/rehearsal/scenario.js';
import { excusedBy, scenarioOfLine, type Limit } from '../../scripts/hunt-args.ts';
import { plantedAreaModel } from '../../src/rehearsal/areas.js';
import { timetable } from '../dispatcher/helpers.js';
import { madeSoFar, unsafeOnPurpose } from '../setup/every-plant.js';
import { PLANTED_RUNS, type FoundPlanted } from './planted.js';

const rush = timetable('network-rush');
const root = fileURLToPath(new URL('../../', import.meta.url));

const scenarioOf = (mode: FoundPlanted['mode'], planted?: PlantedBug) =>
  railwayScenario({
    layout: rush.layout,
    timetable: rush,
    mode,
    // As the hunt's --replay builds it, with every kind of fault, the lies among them.
    mix: 'heavy',
    ...(planted === undefined ? {} : { planted }),
  });

const found = PLANTED_RUNS.filter((r): r is FoundPlanted => 'line' in r);

/** A run's marks of `expected`, as the hunt counts them. */
const marksOf = (run: Run | undefined): Limit[] =>
  (run?.expected ?? []).map((v) => {
    const { limit } = v as { limit?: string };
    return {
      invariant: v.invariant,
      message: v.message,
      time: v.time,
      why: v.expected ?? '',
      ...(limit === undefined ? {} : { limit }),
    };
  });

describe('the planted bugs', () => {
  it('are listed once each, in the spec’s order, each caught by invariants a run is checked on', () => {
    expect(PLANTED.map((r) => r.name)).toEqual([...PLANTED_BUGS]);
    expect(PLANTED_RUNS.map((r) => r.bug)).toEqual([...PLANTED_BUGS]);
    const names = railwayInvariants(rush).map((i) => i.name);
    for (const row of PLANTED) {
      expect(row.caughtBy.length).toBeGreaterThan(0);
      for (const name of row.caughtBy) expect(names).toContain(name);
    }
    expect(() => plantedRow('nope')).toThrow(RangeError);
  });

  it.each(found)(
    '$bug: its line reproduces $invariant with the bug, and runs clean without it',
    async (row) => {
      expect(plantedRow(row.bug).caughtBy).toContain(row.invariant);
      const before = madeSoFar().plants.length;
      const replayed = await replay(scenarioOf(row.mode, row.bug), row.line);
      // The plants of the run with the bug are unsafe on purpose. The one without is judged too.
      for (const plant of madeSoFar().plants.slice(before)) {
        unsafeOnPurpose(plant, `${row.bug} is planted, and its line breaks ${row.invariant}`);
      }
      expect(replayed.message).toMatch(/^reproduced: /);
      expect(replayed.reproduced).toBe(true);
      expect(replayed.found?.invariant).toBe(row.invariant);
      expect(replayed.run?.plan.length).toBe(row.shrunkTo);
      // Small enough to read: forgets-suspicion's seed 89 needs seven (milestone 5, T8), three of
      // them early, which time the rush so b1 stands under the lie as its area restarts.
      expect(row.shrunkTo).toBeLessThanOrEqual(7);
      // The line names its bug, so the hunt's --replay plants it again.
      expect(plantedOf(scenarioOfLine(row.line).scenarioVersion)).toBe(row.bug);

      // As the site would replay it: with no bug planted.
      const without = await scenarioOf(row.mode).run({ replay: row.line });
      expect(without.violations).toEqual([]);
      // The narrowness check: no limit excused what the bug did.
      expect(
        excusedBy(
          marksOf(replayed.run),
          marksOf(without),
          plantedRow(row.bug).caughtBy,
          LIMITS_ON_THE_AREA,
        ),
      ).toEqual([]);
    },
    180_000,
  );

  it('has the run of each one found recorded for the site, from its own line', () => {
    // Milestone 4's in 0021's runs, milestone 5's in 0022's (T7).
    const folders = ['0021-runs-2026-12-15', '0022-planted'].map((f) =>
      join(root, 'docs/decisions/data', f),
    );
    for (const row of found) {
      const file = folders.map((f) => join(f, `${row.bug}.json`)).find((f) => existsSync(f));
      expect(file, row.bug).toBeDefined();
      const run = JSON.parse(readFileSync(file ?? '', 'utf8')) as {
        line: string;
        bug: string | null;
        reproduced: boolean;
      };
      expect(run).toMatchObject({ line: row.line, bug: row.bug, reproduced: true });
    }
  });

  it('names the test that shows why for each one the hunt did not find', () => {
    for (const row of PLANTED_RUNS) {
      if ('line' in row) continue;
      expect(row.why.length).toBeGreaterThan(0);
      expect(existsSync(join(root, row.test))).toBe(true);
    }
  });
});

describe('nothing the site runs can plant a bug', () => {
  /** Every file under `dir`, recursively. */
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });

  it('the site never names one, and the worker only to read a recorded run’s journals', () => {
    for (const file of files(join(root, 'site/src'))) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/planted|PLANTED/);
    }
    // replay.ts reads a recorded run's journals with the rules its areas kept, its bug's
    // (milestone 5's open question 12): test/worker/recorded.test.ts and replay-run.test.ts check
    // that only a recorded run's file names one. Nothing else in the worker does, and replay.ts
    // runs no scenario.
    for (const file of files(join(root, 'src/worker'))) {
      if (file.endsWith(join('src', 'worker', 'replay.ts'))) continue;
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/planted|PLANTED/);
    }
    const replay = readFileSync(join(root, 'src/worker/replay.ts'), 'utf8');
    expect(replay).not.toMatch(/PLANTED|plantedOf|railwayScenario|scenario\(/);
  });

  it('the app’s entry exports no bug, and createNetwork takes none', () => {
    const exported = Object.keys(app);
    for (const name of ['PLANTED', 'PLANTED_BUGS', 'isPlantedBug', 'INTERLOCKING_BUGS']) {
      expect(exported).not.toContain(name);
    }
    expect(exported).not.toContain('TRAIN_BUGS');
    expect(exported).not.toContain('DISPATCHER_BUGS');
    // createNetwork builds its members' config field by field, so an option it doesn't know is
    // dropped: none of it names a bug.
    expect(readFileSync(join(root, 'src/sim/network.ts'), 'utf8')).not.toMatch(/planted/);
  });

  it('a scenario plants only a bug there is, and its version names it', () => {
    expect(() =>
      railwayScenario({
        layout: rush.layout,
        timetable: rush,
        planted: 'nope' as PlantedBug,
      }),
    ).toThrow(/No planted bug is called nope/);
    const s = railwayScenario({
      layout: rush.layout,
      timetable: rush,
      version: 'abc1234',
      planted: 'points-unlocked',
    });
    expect(s.version).toBe('abc1234+planted=points-unlocked');
    expect(railwayScenario({ layout: rush.layout, timetable: rush }).version).toBeUndefined();
    expect(plantedOf(s.version)).toBe('points-unlocked');
    expect(plantedOf(plantedVersion(undefined, 'releases-at-head'))).toBe('releases-at-head');
    expect(plantedOf('abc1234+changes')).toBeUndefined();
    expect(plantedOf(undefined)).toBeUndefined();
    expect(() => plantedOf('abc1234+planted=nope')).toThrow(RangeError);
  });

  it("a run's journals are read back with the rules the area kept, its bug included", () => {
    // So an invariant reads what a bugged area believed, not what a sound one would have.
    expect(plantedAreaModel(rush.layout, 'single', 'forgets-suspicion').planted).toBe(
      'forgets-suspicion',
    );
    // A bug planted elsewhere leaves the area's rules as built.
    expect(plantedAreaModel(rush.layout, 'single', 'emergency-refusable').planted).toBeNull();
    expect(plantedAreaModel(rush.layout, 'single', undefined).planted).toBeNull();
  });
});
