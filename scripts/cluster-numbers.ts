// `npm run cluster:numbers`: what a failover costs the railway, measured on real processes (milestone
// 7, T6; decision 0033). One railway, the plant and three nodes from cluster/, on TCP and the test
// Postgres, on network-hour at real time with Troupe's default timings, and the panel served. It
// kills each node in turn with `kill -9`, starts it again 20 s later, and waits for the shards to
// settle before the next. Then it judges the whole run, and works out from the plant's record, the
// areas' journals and the processes' lines what each kill cost (failover-cost.ts).
//
//   npm run cluster:numbers -- [--kills 20] [--out numbers.json]
//
// It takes about a minute a kill, and needs Postgres: npm run postgres:up. 20 kills or more are
// written to docs/decisions/data/, fewer only to --out. It exits 1, having written them, if an area
// wasn't back within 15 s, a train's authority lapsed, there was an incident, or the judge failed it.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { silentLogger } from '@kylewillett/troupe';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { areaStreamId, createNetwork, manualLoop } from 'signal-box';
import { readRailway } from '../cluster/railway.ts';
import { TestRailway, type Line, type Proc } from '../test/multiprocess/harness.ts';
import { withPostgres } from '../test/multiprocess/postgres.ts';
import {
  BACK_WITHIN_MS,
  brokenBy,
  costOf,
  standsAt,
  summaryOf,
  type Kill,
  type Motion,
} from './failover-cost.ts';

/** How many kills make a measurement worth keeping. */
const FULL = 20;
/**
 * The plant's port, with the nodes on the next three and the panel after them. On these node-1 has
 * the junction, node-2 the single line and the dispatcher, and node-3 the terminus, as in Docker, and
 * each has some of the trains' computers. On another first port one node may have all three areas.
 */
const FIRST_PORT = 7480;
/** How long a killed node stays down, in ms: longer than an area takes to be back. */
const DOWN_MS = 20_000;
/** How often a node renews its leases, in ms, by Troupe's default. */
const RENEW_MS = 3_000;

const { values } = parseArgs({
  options: { kills: { type: 'string', default: String(FULL) }, out: { type: 'string' } },
});
const KILLS = Number(values.kills);
if (!Number.isSafeInteger(KILLS) || KILLS < 1) {
  throw new RangeError(`--kills must be a positive whole number, got ${values.kills}`);
}

const files = readRailway('network-hour');
const { layout } = files;

/** Where each train comes to a stand with no node killed: the hour run through on virtual time. */
async function timetabledStands(): Promise<Set<string>> {
  const scheduler = new ManualScheduler();
  const network = createNetwork({
    ...files,
    scheduler,
    random: (stream) => seededRandom(stream.length + stream.charCodeAt(stream.length - 1)),
    persistence: inMemoryPersistence({ clock: () => scheduler.now() }),
    logger: silentLogger,
  });
  const loop = manualLoop(scheduler, { turn: () => new Promise((done) => setImmediate(done)) });
  const stands = new Set<string>();
  const moving = new Set<string>();
  network.plant.field.onTick(() => {
    for (const { id, speed, steps } of Object.values(network.plant.snapshot().trains)) {
      if (speed > 0) moving.add(id);
      else if (moving.delete(id)) stands.add(standsAt(id, steps.at(-1)?.section ?? ''));
    }
  });
  await loop.until(network.whenUp);
  await loop.advance((files.timetable.repeatsMs ?? 0) + 60_000);
  await loop.until(network.shutdown());
  return stands;
}

const git = (...args: string[]): string =>
  spawnSync('git', args, {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
  }).stdout.trim();

const timetabled = await timetabledStands();
console.log(`With no node killed, trains stand at ${[...timetabled].sort().join(', ')}`);

const railway = await TestRailway.create({ panel: true, firstPort: FIRST_PORT });
const chance = seededRandom(1);
const kills: Omit<Kill, 'until'>[] = [];
try {
  await railway.start();
  const startsAt = Number(railway.said('timetable')[0]?.['startsAt']);
  console.log(`The panel is at http://127.0.0.1:${String(railway.panelPort)}/`);
  await railway.waitFor('a train to run', () => railway.said('trainMoving')[0], 60_000);

  /** When what a node held was back on another, or undefined while something isn't. */
  const back = (lost: readonly string[], node: Proc, since: number) => {
    const elsewhere = (l: Line): boolean => l.from !== node.name;
    const gone = new Set(railway.said('trainGone').map((l) => `train/${String(l['train'])}`));
    const startedAt = new Map<string, number>();
    for (const l of railway.said('entityStarted', since).filter(elsewhere)) {
      const entity = String(l['entity']);
      if (!startedAt.has(entity)) startedAt.set(entity, l.at);
    }
    const answers = railway
      .said('journaled', since)
      .filter((l) => elsewhere(l) && (l['event'] as { type: string }).type === 'started')
      .map((l) => String(l['stream']));
    const all = lost.every((entity) => {
      const [kind, id = ''] = entity.split('/');
      if (kind === 'area') return answers.includes(areaStreamId(layout, id));
      return startedAt.has(entity) || gone.has(entity);
    });
    return all ? startedAt : undefined;
  };

  for (let i = 0; i < KILLS; i += 1) {
    const node = railway.nodes[i % railway.nodes.length] as Proc;
    await railway.settled();
    // How long a failover takes depends on how lately the node renewed its leases, so a kill always
    // as long after the shards settle could always find them as fresh. This lands it anywhere.
    await sleep(chance() * RENEW_MS);
    const held = [...railway.held()].filter(([, on]) => on === node).map(([entity]) => entity);
    if (!held.some((e) => e.startsWith('area/'))) throw new Error(`${node.name} holds no area`);
    const since = railway.lines.length;
    const at = Date.now();
    await node.kill();
    const startedAt = await railway.waitFor(
      `${held.join(', ')} to be back on another node than ${node.name}`,
      () => back(held, node, since),
      60_000,
    );
    kills.push({ node: node.name, at, held, startedAt });
    const took = [...startedAt].map(([e, when]) => `${e} ${((when - at) / 1_000).toFixed(1)} s`);
    console.log(
      `${String(i + 1)}: ${node.name} killed ${((at - startsAt) / 1_000).toFixed(0)} s in. Back: ${took.join(', ')}`,
    );
    await sleep(Math.max(0, at + DOWN_MS - Date.now()));
    const restarted = railway.lines.length;
    node.start();
    await railway.waitFor(
      `${node.name} to take shards back`,
      () => railway.said('shardAcquired', restarted, node).length > 0,
      60_000,
    );
  }
  // As long after the last kill as after the rest, for what it stopped to move again.
  await railway.settled();
  await sleep(DOWN_MS);

  const until = Date.now();
  const events = new Map<string, Awaited<ReturnType<TestRailway['areaEvents']>>>();
  for (const { id } of layout.areas) {
    events.set(id, await railway.areaEvents(areaStreamId(layout, id)));
  }
  const motions = railway.lines
    .filter((l) => l.ev === 'trainMoving' || l.ev === 'trainStanding')
    .map((l): Motion => ({
      at: l.at,
      train: String(l['train']),
      section: String(l['section']),
      moving: l.ev === 'trainMoving',
    }));
  const recorded = { layout, record: railway.record(), events, motions, timetabled };
  const costs = kills.map((kill, i) => ({
    atS: Math.round((kill.at - startsAt) / 1_000),
    ...costOf(recorded, { ...kill, until: kills[i + 1]?.at ?? until }),
  }));
  const verdict = await railway.judge();
  const problems = railway.problems();
  const ticks = railway.said('ticks');
  const { rows } = await withPostgres((pool) =>
    pool.query<{ server_version: string }>('SHOW server_version'),
  );
  const troupe = JSON.parse(
    readFileSync(
      new URL('../node_modules/@kylewillett/troupe/package.json', import.meta.url),
      'utf8',
    ),
  ) as { version: string };
  const result = {
    date: new Date().toISOString().slice(0, 10),
    machine: `${cpus()[0]?.model ?? 'unknown'}, ${String(cpus().length)} cores, ${String(Math.round(totalmem() / 2 ** 30))} GiB`,
    os: `${process.platform} ${release()}`,
    node: process.version,
    troupe: troupe.version,
    postgres: rows[0]?.server_version,
    // What ran is src/ and cluster/, so whether they were as committed is what matters.
    commit: `${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain', 'src', 'cluster', 'layouts', 'timetables') === '' ? '' : ', with changes'}`,
    command: `npm run cluster:numbers -- --kills ${String(KILLS)}`,
    timetable: 'network-hour',
    ranForS: Math.round((until - startsAt) / 1_000),
    summary: summaryOf(costs),
    judge: verdict.text.trim(),
    problems: problems.length,
    ticks: {
      count: ticks.reduce((n, l) => n + Number(l['count']), 0),
      late: ticks.reduce((n, l) => n + Number(l['late']), 0),
      worstMs: Math.round(Math.max(0, ...ticks.map((l) => Number(l['worstMs'])))),
    },
    timetabledStands: [...timetabled].sort(),
    kills: costs,
  };
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (values.out !== undefined) writeFileSync(values.out, text);
  if (KILLS >= FULL) {
    const file = `../docs/decisions/data/0033-failover-${result.date}.json`;
    writeFileSync(new URL(file, import.meta.url), text);
  }
  console.log(
    JSON.stringify({ ...result, kills: undefined, timetabledStands: undefined }, null, 2),
  );
  for (const l of problems) console.error(JSON.stringify(l));

  const broken = brokenBy(costs);
  if (verdict.code !== 0) broken.push('The judge failed the run');
  if (broken.length > 0) {
    console.error(broken.join('\n'));
    process.exitCode = 1;
  } else {
    console.log(`Every area was back within ${String(BACK_WITHIN_MS / 1_000)} s of every kill.`);
  }
} finally {
  await railway.close();
}
