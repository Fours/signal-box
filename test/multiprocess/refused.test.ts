// What a process of the railway won't start on (milestone 7, T3): the plant, a database with a run in
// it, since that run's railway went with its process; and any process, a clock too far from
// Postgres's, which T2 tested on a stand-in for it.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { TestRailway } from './harness.ts';
import { withPostgres } from './postgres.ts';

let railway: TestRailway;
beforeEach(async () => {
  railway = await TestRailway.create();
});
afterEach(async () => {
  await railway.close();
});

const SHIFT = pathToFileURL(resolve(import.meta.dirname, 'shifted-clock.ts')).href;
const shifted = (ms: number) => ({ NODE_OPTIONS: `--import=${SHIFT}`, SHIFT_MS: String(ms) });

const runs = async (): Promise<number> =>
  withPostgres(async (pool) => {
    const { rows } = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM "${railway.schema}".run`,
    );
    return Number(rows[0]?.n);
  });

it('refuses to start the plant on a database that has a run in it, and says what to do', async () => {
  const { plant } = railway;
  plant.start();
  const run = await railway.waitFor('the run to start', () => railway.said('run')[0]);
  await plant.kill();
  const kept = readFileSync(railway.recordFile, 'utf8');

  plant.start();
  expect(await plant.exited()).toBe(1);
  expect(plant.stderr).toContain(`run ${String(run['id'])}, on network-hour, in it already`);
  expect(plant.stderr).toContain('npm run cluster:down');
  // The run that's there is left as it was, its record too.
  expect(railway.said('run')).toHaveLength(1);
  expect(await runs()).toBe(1);
  expect(readFileSync(railway.recordFile, 'utf8')).toBe(kept);
}, 30_000);

it.each([
  [400, 'ahead of'],
  [-400, 'behind'],
])(
  "exits, saying why, with a clock %i ms from Postgres's",
  async (ms, way) => {
    const [node] = railway.nodes;
    if (node === undefined) throw new Error('The railway has no nodes');
    for (const proc of [railway.plant, node]) {
      proc.start(shifted(ms));
      expect(await proc.exited()).toBe(1);
      expect(proc.stderr).toMatch(
        new RegExp(
          `This process's clock is \\d+ ms ${way} the database's, and may be no more than 250`,
        ),
      );
    }
    expect(railway.plant.stderr).toContain('The run is over');
    // It left no run behind, so the plant can be started again once its clock is right.
    expect(await runs()).toBe(0);
  },
  30_000,
);

it('starts on a clock 100 ms out', async () => {
  railway.plant.start(shifted(100));
  await railway.waitFor('the run to start', () => railway.said('run')[0]);
}, 30_000);
