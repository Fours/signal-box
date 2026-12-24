// The railway outlives every node (milestone 7, T3; decision 0031). With all three killed, the plant's
// member is a side of one, which never keeps the cluster, so it's downed and joins again on the same
// railway. Meanwhile every train comes to a stand inside the authority it held, and once the nodes
// are back, each runs on.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { TestRailway } from './harness.ts';

let railway: TestRailway;
beforeAll(async () => {
  railway = await TestRailway.create();
});
afterAll(async () => {
  await railway.close();
});

/** The trains moving now, by what the plant last said of each. */
function moving(): string[] {
  const trains = new Map<string, boolean>();
  for (const l of railway.lines) {
    if (l.ev === 'trainMoving') trains.set(String(l['train']), true);
    if (l.ev === 'trainStanding') trains.set(String(l['train']), false);
  }
  return [...trains].filter(([, moves]) => moves).map(([train]) => train);
}

it('brings every train to a stand with no node left, and runs each on once they are back', async () => {
  await railway.start();
  const { pid } = railway.plant;
  const uid = railway.said('up', 0, railway.plant)[0]?.['uid'];
  // Two trains are running from about 64 s into network-hour. The third isn't due until 10 min.
  const stopped = await railway.waitFor(
    'two trains to be running',
    () => (moving().length >= 2 ? moving() : undefined),
    150_000,
  );

  const since = railway.lines.length;
  const killedAt = Date.now();
  await Promise.all(railway.nodes.map((n) => n.kill()));
  await railway.waitFor('every train to stand', () => moving().length === 0, 90_000);
  const stoodAt = Date.now();
  // The plant's member has been downed, and is in the cluster again as another.
  const again = await railway.waitFor(
    "the plant's member to join again",
    () => railway.said('up', since, railway.plant)[0],
    60_000,
  );
  expect(railway.said('downed', since, railway.plant)).toHaveLength(1);
  expect(again['uid']).not.toBe(uid);
  expect(moving()).toEqual([]);
  expect(railway.record().filter((r) => r.type === 'incident')).toEqual([]);

  const restarted = railway.lines.length;
  const startedAt = Date.now();
  for (const node of railway.nodes) node.start();
  const movedAgain = () => new Set(railway.said('trainMoving', restarted).map((l) => l['train']));
  await railway.waitFor(
    `${stopped.join(' and ')} to run on`,
    () => stopped.every((train) => movedAgain().has(train)),
    180_000,
  );
  console.log(
    `every train stood ${String((stoodAt - killedAt) / 1_000)} s after the kill, the plant was back in ${String((again.at - killedAt) / 1_000)} s after it, and ${stopped.join(' and ')} ran on ${String((Date.now() - startedAt) / 1_000)} s after the nodes were started again`,
  );

  // The same railway throughout: one process, one run, one timetable.
  expect(railway.plant.pid).toBe(pid);
  expect(railway.said('run')).toHaveLength(1);
  expect(railway.said('timetable')).toHaveLength(1);

  const verdict = await railway.judge();
  expect(verdict.text).toContain('is safe');
  expect(verdict.code).toBe(0);
}, 540_000);
