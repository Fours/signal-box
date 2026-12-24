// A node of the railway: it hosts the areas, the trains' computers and the dispatcher, on TCP and
// Postgres, configured by its environment (env.ts), set up by the code the hunt rehearses (decisions
// 0018 and 0031). SIGTERM hands over what it holds first. `kill -9` doesn't, and the other nodes
// take it once its leases run out. A node that's downed exits 1, for Compose to start again.
import { setTimeout as sleep } from 'node:timers/promises';
import { nodeSetup } from 'signal-box';
import { clusterScheduler, keepClock } from './clock.ts';
import { openDatabase, type Database, type Run } from './database.ts';
import { nodeEnv } from './env.ts';
import { processLog, runMain, stopOnSignals, type Log } from './log.ts';
import { joinAs } from './member.ts';
import { configOf, readRailway } from './railway.ts';
import { tellJournal } from './tell.ts';

/** How often it looks for what the plant writes in the run's row, in ms. */
const LOOK_MS = 250;

/** The run's row, once the plant has written it: a node hosts nothing before. */
async function waitForRun(database: Database, log: Log): Promise<Run> {
  for (let looked = 0; ; looked += 1) {
    const run = await database.readRun();
    if (run !== null) return run;
    if (looked === 0) log.emit('waitingForRun');
    await sleep(LOOK_MS);
  }
}

runMain(async () => {
  const env = nodeEnv(process.env);
  const scheduler = clusterScheduler();
  const log = processLog(scheduler);
  const database = openDatabase(env, scheduler, log);
  await database.setup();
  const stopClock = await keepClock({
    scheduler,
    readDatabase: database.readClock,
    warn: (msg) => {
      log.logger.warn(msg);
    },
  });
  const run = await waitForRun(database, log);

  // Time 0 is in the row already for a node that comes back, which it must be, since a remembered
  // dispatcher starts without being woken. For one there from the start, it comes later.
  let { startsAt } = run;
  const watchForStart = async (): Promise<void> => {
    while (startsAt === null) {
      await sleep(LOOK_MS);
      try {
        startsAt = (await database.readRun())?.startsAt ?? null;
      } catch (error) {
        log.logger.warn("couldn't read the run's row", { error });
      }
    }
  };
  void watchForStart();

  const { cluster, end } = joinAs({
    env,
    scheduler,
    database,
    log,
    onDowned: () => {
      void end().finally(() => process.exit(1));
    },
  });
  nodeSetup({
    cluster,
    node: env.name,
    persistence: tellJournal(database.persistence, log),
    startsAt: () => startsAt,
    config: configOf(readRailway(run.timetable), run.holdMs),
  });
  stopOnSignals(log, async () => {
    stopClock();
    // Leaves the cluster first, handing every shard over.
    await end();
    await database.close();
  });
  await cluster.whenUp;
  log.emit('up', { name: env.name, address: cluster.self.address, uid: cluster.self.uid });
});
