// The plant's process: the railway itself, stepping on this process's clock at real time, and the
// member that fronts it. The railway outlives its place in the cluster: a member that's downed ends,
// and joins again as a new one on the same railway (decision 0031). It doesn't outlive the process,
// so a plant that dies ends the run, and one started on a database with a run in it is refused. With a
// port for it, it serves the panel, drawn from the railway's record (decision 0032).
import { randomUUID } from 'node:crypto';
import { seededRandom } from '@kylewillett/troupe/testkit';
import { fileURLToPath } from 'node:url';
import type { Cluster } from '@kylewillett/troupe/cluster';
import {
  checkTrainParts,
  createWatchedRun,
  createWorld,
  incarnationView,
  plantMemberSetup,
  type PlantMember,
} from 'signal-box';
import { clusterScheduler, keepClock } from './clock.ts';
import { openDatabase } from './database.ts';
import { plantEnv } from './env.ts';
import { describeError, processLog, runMain, stopOnSignals } from './log.ts';
import { joinAs } from './member.ts';
import { configOf, readRailway } from './railway.ts';
import { recentStore } from './recent.ts';
import { keepRecord } from './record.ts';
import { servePanel, type PanelServer } from './server.ts';
import { tellPlant } from './tell.ts';
import { watchTicks } from './ticks.ts';

/** How often it looks whether every member is up, before the timetable starts, in ms. */
const LOOK_MS = 250;
/**
 * How long before the timetable's time 0 it's written to the run's row, in ms, so every node has
 * read it by the time the dispatcher is woken for it.
 */
const NOTICE_MS = 2_000;
/** The panel's page, as `npm run cluster:page` builds it. */
const PAGE = fileURLToPath(new URL('../site/cluster/dist', import.meta.url));
/** The connections the panel may have open to the database, apart from the member's own. */
const PANEL_CONNECTIONS = 4;

runMain(async () => {
  const env = plantEnv(process.env);
  const scheduler = clusterScheduler();
  const log = processLog(scheduler);
  const database = openDatabase(env, scheduler, log);
  await database.setup();
  // Before the run is written, so a plant whose clock is out leaves no run behind.
  const stopClock = await keepClock({
    scheduler,
    readDatabase: database.readClock,
    warn: (msg) => {
      log.logger.warn(msg);
    },
    exit: (why) => {
      log.emit('runOver', { why });
      console.error(`${why}. The run is over: the railway goes with the plant's process.`);
      process.exit(1);
    },
  });

  const files = readRailway(env.timetable);
  const world = createWorld({
    ...files,
    scheduler,
    random: seededRandom(env.seed),
  });
  const config = configOf(files, checkTrainParts(world.plant, {}));
  const id = randomUUID();
  const { seed, commit, timetable } = env;
  await database.createRun({ id, seed, commit, timetable, holdMs: config.holdMs });
  // Only once the run is this process's, so a plant that's refused leaves the last run's record be.
  const closeRecord = keepRecord(world.plant, id, env.recordFile);
  tellPlant(world.plant, files.layout, log);
  const stopTicks = watchTicks(world.plant, log);
  log.emit('run', { id, seed, commit, timetable, areas: files.layout.areas });

  /** This incarnation: its place in the cluster, what it reaches there, and its way out. */
  let member: {
    readonly cluster: Cluster;
    readonly setup: PlantMember;
    readonly end: () => Promise<void>;
  };
  let stopping = false;

  /** Joins as a new incarnation, on its own view of the railway, and again whenever it's downed. */
  const join = (): void => {
    const again = (): void => {
      if (stopping) return;
      // Its port has to be free before the next one listens on it.
      end().then(
        () => {
          // Told to stop meanwhile, it stays out.
          if (!stopping) join();
        },
        (error: unknown) => {
          log.emit('runOver', { why: "the plant's member couldn't leave" });
          console.error(describeError(error).message);
          process.exit(1);
        },
      );
    };
    const { cluster, end: leave } = joinAs({ env, scheduler, database, log, onDowned: again });
    const view = incarnationView(world, (run) => {
      scheduler.runSoon(run);
    });
    const setup = plantMemberSetup({ cluster, world: view.world, config });
    const end = (): Promise<void> => {
      setup.stop();
      view.end();
      return leave();
    };
    member = { cluster, setup, end };
    cluster.whenUp.then(
      () => {
        log.emit('up', { name: 'plant', address: cluster.self.address, uid: cluster.self.uid });
      },
      // Never in. If it was downed on the way, that's told already.
      () => undefined,
    );
  };
  join();

  // The timetable's time 0 is once every member is in, as createNetwork has it.
  const start = async (): Promise<void> => {
    const startsAt = scheduler.now() + NOTICE_MS;
    await database.startRun(startsAt);
    log.emit('timetable', { startsAt });
    scheduler.setTimer(
      () => {
        if (!stopping) world.startTimetable(startsAt);
      },
      Math.max(0, startsAt - scheduler.now()),
    );
  };
  const look = (): void => {
    if (stopping) return;
    const members = member.cluster.members();
    const up = new Set(members.filter((m) => m.status === 'up').map((m) => m.address));
    if (!env.seeds.every((seed) => up.has(seed))) {
      scheduler.setTimer(look, LOOK_MS);
      return;
    }
    start().catch((error: unknown) => {
      const why = `the timetable's start couldn't be written: ${describeError(error).message}`;
      log.emit('runOver', { why });
      console.error(`The run is over: ${why}`);
      process.exit(1);
    });
  };
  look();

  /** Serves the panel, and says where. The railway doesn't stop for want of it. */
  const startPanel = async (): Promise<() => Promise<void>> => {
    const { panel } = env;
    if (panel === undefined) return () => Promise.resolve();
    const warn = (msg: string, error: unknown): void => {
      log.logger.warn(msg, { error });
    };
    // On connections of its own, so reading for the panel never keeps a lease's renewal waiting.
    const own = openDatabase(env, scheduler, log, PANEL_CONNECTIONS);
    let server: PanelServer | undefined;
    const watched = createWatchedRun({
      plan: files.timetable,
      seed,
      plant: world.plant,
      persistence: own.persistence,
      store: recentStore(own.shards, scheduler),
      nodes: panel.nodes,
      members: () => member.cluster.members(),
      areas: () => member.setup.areas,
      dispatcher: () => member.setup.dispatcher,
      startsAt: () => world.timetableStartsAt(),
      can: {
        nodes: { kill: 'npm run cluster:kill --', start: 'npm run cluster:start --' },
        backstage: panel.backstage,
      },
      post: (message) => server?.post(message),
      warn,
    });
    const { port, host } = panel;
    try {
      server = await servePanel({ port, host, pageDir: PAGE, run: id, watched, warn });
      log.emit('panel', { url: server.url });
    } catch (error) {
      watched.stop();
      log.logger.error("couldn't serve the panel", { error });
    }
    return async () => {
      watched.stop();
      await server?.close();
      await own.close();
    };
  };
  const stopPanel = await startPanel();

  stopOnSignals(log, async () => {
    stopping = true;
    stopClock();
    stopTicks();
    await stopPanel();
    await member.end();
    world.stop();
    closeRecord();
    await database.close();
  });
});
