// The live run: the network, its timetable and the dispatcher on virtual time, paced from real
// time (decision 0016). It names no worker globals: the worker's shell hands it how to post to the
// page, how to read real time and how to wait a turn, so it runs under Vitest as in the browser.
import { silentLogger, type Logger } from '@kylewillett/troupe';
import { inMemoryPersistence, type Persistence } from '@kylewillett/troupe/persistence';
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { DISPATCHER_LOG } from '../dispatcher/index.js';
import type { Refusal, RouteReply } from '../interlocking/index.js';
import {
  createNetwork,
  manualLoop,
  type ClusterTimings,
  type Loop,
  type Network,
  PLANT_MEMBER,
} from '../sim/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import type { Command, FromWorker, LogEntry, NodeView, ScriptEntry, ToWorker } from './protocol.js';
import { DAY_STARTS_AT, DEFAULT_SPEED, MAX_GAP_MS, SPEEDS, speedProblem } from './speeds.js';
import { createHistory, HISTORY_MS, SAMPLE_MS, type History } from './history.js';
import { plantPicture, recordReader, type RecordParts, type RecordReader } from './record.js';
import { buildView } from './view.js';
import { backstageBridge, type Inspectable } from './backstage.js';
import { closeUpOf } from './close-up.js';
import { areaLine, type Line } from './lines.js';
import { createTeller, type Teller } from './teller.js';
import { railwayWorks, type Works } from './works.js';

/** How much railway time a run goes on for before a fresh one starts, unless told otherwise. */
export const FRESH_AFTER_MS = 100 * 3_600_000;

/** The seed of the fresh run that follows a run on `seed`: drawn from it, so runs repeat. */
export const freshSeed = (seed: number): number => streamSeed(seed, 'fresh');

/** The real time the rate is measured over, in ms. */
const RATE_WINDOW_MS = 1_000;
/** The real time one pace may spend moving the railway, in ms, unless the options say otherwise. */
export const DEFAULT_BUDGET_MS = 12;
/** How far a pace moves virtual time between looks at its budget, in ms. */
const SLICE_MS = 1_000;
/**
 * How long a dispatcher's line must have gone unsaid to be told again, in ms of virtual time. It
 * says the same refusal on every poll, every second, while it keeps asking.
 */
export const REPEAT_MS = 5_000;

/**
 * Why the last node running isn't killed. Alone, the plant's member is a side of one, which never
 * keeps the cluster (Troupe's 0042): it downs itself, and takes the field, the cabs and the radios
 * with it, which the railway never gets back.
 */
export const LAST_NODE = (node: string): string =>
  `${node} is the last node running. Alone, the plant's member would down itself, and the field with it`;

export interface LiveRunOptions {
  /** The timetable to run, on its layout. */
  readonly plan: TimetablePlan;
  /** Sends a message to the page. */
  readonly post: (message: FromWorker) => void;
  /** Reads real time, in ms. In the worker, `performance.now()`. */
  readonly now: () => number;
  /**
   * Waits one real turn of the event loop, so promises settle between steps. In the worker, a
   * `MessageChannel` round trip, since browsers clamp nested `setTimeout(0)` (Troupe's 0022).
   */
  readonly turn: () => Promise<void>;
  /** Where every system logs. Default silent. */
  readonly logger?: Logger;
  /** Membership and lease timings. Default Troupe's. */
  readonly cluster?: ClusterTimings;
  /**
   * The real time one pace may spend moving the railway, in ms. A pace that runs out stops where
   * it got to, and the rest of its virtual time is dropped, so a worker that falls behind runs the
   * railway slower than asked, never in jumps, and still hears the page. Default 12, inside a
   * frame.
   */
  readonly budgetMs?: number;
  /**
   * Whether to read the record and post views. Default true. Off, the run posts only its log, so
   * a test can show that building views changes nothing in the railway.
   */
  readonly views?: boolean;
  /**
   * How much of the run the timeline keeps, in ms of virtual time. Default `HISTORY_MS`, an hour.
   * Nothing is kept with `views` off.
   */
  readonly historyMs?: number;
  /**
   * How much railway time a run goes on for before the worker starts a fresh one, on a seed drawn
   * from its own, at the same speed, and says so. Default `FRESH_AFTER_MS`, 100 hours. The plant's
   * record and the journals grow about 1.2 MB an hour, so this keeps a tab well under 200 MB
   * (the milestone 3 spec's open question 5).
   */
  readonly freshAfterMs?: number;
}

export interface StartOptions {
  /** Any safe integer. Each system's random stream is drawn from it. */
  readonly seed: number;
  /** Default `DEFAULT_SPEED`. */
  readonly speed?: number;
  /** Commands to play, each at its time, as well as those the page sends. */
  readonly script?: readonly ScriptEntry[];
}

/** The run going now, for tests to read. */
export interface CurrentRun {
  readonly seed: number;
  readonly network: Network;
  /** Where the areas and the dispatcher journal. */
  readonly persistence: Persistence;
  readonly scheduler: ManualScheduler;
  /** Every command so far, with the virtual time it landed. */
  readonly script: readonly ScriptEntry[];
  readonly speed: number;
  /** What the last view posted was built from, or null before the first. */
  readonly recorded: RecordParts | null;
  /** What the timeline keeps, or null with views off. */
  readonly history: History | null;
}

export interface LiveRun {
  /** Takes a message from the page. Commands wait for the next pace. */
  receive(message: ToWorker): void;
  /**
   * Starts a run, replacing any going, and posts `ready`.
   * @throws RangeError if the seed isn't a safe integer or the speed isn't one the run takes.
   */
  start(options: StartOptions): void;
  /**
   * Moves the railway by the real time since the last pace, capped at `MAX_GAP_MS`, times the
   * speed, one due time at a time, after applying the commands that came in since, for as long as
   * `budgetMs` of real time allows. Then posts the
   * view if anything moved, and the log if anything happened. One pace at a time: a pace called
   * while one is going does nothing.
   */
  pace(): Promise<void>;
  /** The run going now, or null before the first start or after a run failed. */
  current(): CurrentRun | null;
}

interface Run {
  readonly seed: number;
  readonly network: Network;
  readonly persistence: Persistence;
  readonly scheduler: ManualScheduler;
  readonly loop: Loop;
  readonly reader: RecordReader;
  readonly history: History | null;
  /** When the trains are next sampled for the history, on the run's clock. */
  nextSample: number;
  /** The speed to go back to once the timeline has paused the run, or null if it hasn't. */
  resume: number | null;
  /** What the log tells from the plant's record and the nodes, and every incident so far. */
  readonly teller: Teller;
  /** The railway, as the page's commands work it. */
  readonly works: Works;
  readonly script: ScriptEntry[];
  readonly toPlay: ScriptEntry[];
  readonly pending: Command[];
  readonly log: LogEntry[];
  readonly samples: { readonly real: number; readonly virtual: number }[];
  speed: number;
  /** The fraction of a virtual ms carried from one pace to the next. */
  carry: number;
  recorded: RecordParts | null;
  /** Whether something changed that the last view doesn't show. */
  changed: boolean;
  lastRate: number;
  /**
   * Whether a node has been killed or started yet. Until then, the cluster is placing what it runs
   * as its nodes join, which isn't failover, and the log doesn't tell it.
   */
  faulted: boolean;
}

/** A seed per stream name, drawn from the run's seed, so every system has its own. */
export function streamSeed(seed: number, stream: string): number {
  let hash = (seed ^ 0x9e3779b9) >>> 0;
  for (const char of stream) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return hash;
}

const quietly = (promise: Promise<unknown>): void => {
  promise.catch(() => undefined);
};

/**
 * A logger that writes to `base`, and hears the dispatcher's refusals and cancels in what it logs
 * (`DISPATCHER_LOG`), each with a key that's the same when the line is.
 */
function dispatcherListener(base: Logger, hear: (key: string, line: Line) => void): Logger {
  const listen = (msg: string, fields: Record<string, unknown> = {}): void => {
    const { route, working, reply } = fields;
    if (typeof route !== 'string') return;
    if (msg === DISPATCHER_LOG.cancelling) {
      hear(`cancelled ${route}`, { kind: 'dispatcherCancelled', route });
      return;
    }
    if (msg !== DISPATCHER_LOG.refused || typeof working !== 'string') return;
    const answer = reply as RouteReply | null | undefined;
    if (answer?.ok === true) return;
    const refusal: Refusal | null = answer?.refusal ?? null;
    hear(`refused ${working} ${route} ${JSON.stringify(refusal)}`, {
      kind: 'dispatcherRefused',
      working,
      route,
      refusal,
    });
  };
  const level =
    (name: keyof Logger) =>
    (msg: string, fields?: Record<string, unknown>): void => {
      base[name](msg, fields);
      listen(msg, fields);
    };
  return { debug: level('debug'), info: level('info'), warn: level('warn'), error: level('error') };
}

/**
 * A live run of `plan`'s timetable, idle until started.
 * @throws TypeError if `post`, `now` or `turn` isn't a function.
 */
export function createLiveRun(options: LiveRunOptions): LiveRun {
  const { plan, post, now, turn } = options;
  for (const [name, f] of Object.entries({ post, now, turn })) {
    if (typeof f !== 'function') throw new TypeError(`${name} must be a function`);
  }
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new RangeError(`budgetMs must be a positive number of ms, got ${String(budgetMs)}`);
  }
  const { layout } = plan;
  const closeUp = closeUpOf(plan);
  const views = options.views ?? true;
  const historyMs = options.historyMs ?? HISTORY_MS;
  if (!Number.isFinite(historyMs) || historyMs <= 0) {
    throw new RangeError(`historyMs must be a positive number of ms, got ${String(historyMs)}`);
  }
  const freshAfterMs = options.freshAfterMs ?? FRESH_AFTER_MS;
  if (!Number.isFinite(freshAfterMs) || freshAfterMs <= 0) {
    throw new RangeError(
      `freshAfterMs must be a positive number of ms, got ${String(freshAfterMs)}`,
    );
  }
  let run: Run | null = null;
  let lastReal = now();
  let pacing = false;

  /** The system by that name in the run going now: a node's current start, or the plant's member. */
  const systemOf = (name: string): Inspectable | null => {
    if (run === null) return null;
    const { network } = run;
    if (name === PLANT_MEMBER) return { system: network.plantMember.system, alive: true };
    if (!network.names.includes(name)) return null;
    const { system, alive } = network.node(name);
    return { system, alive };
  };
  const bridge = backstageBridge({
    post: (frame) => {
      post({ type: 'backstage', frame });
    },
    systemOf,
  });

  /** Railway time at `at` on the run's clock: ms from the timetable's time 0, or 0 before it. */
  const railwayAtTime = (r: Run, at: number): number => {
    const startsAt = r.network.timetableStartsAt();
    return startsAt === null ? 0 : Math.max(0, at - startsAt);
  };
  /** Railway time now. */
  const railwayAt = (r: Run): number => railwayAtTime(r, r.scheduler.now());

  /** Logs a line with the railway time, or at once at 0 with no run to log it with. */
  const log = (r: Run | null, line: Line, at?: number): void => {
    if (r === null) {
      post({ type: 'log', entries: [{ at: 0, ...line }] });
      return;
    }
    r.log.push({ at: at ?? railwayAt(r), ...line });
    r.changed = true;
  };

  const nodesOf = (r: Run): NodeView[] =>
    r.network.names.map((name) => ({ name, alive: r.network.node(name).alive }));

  const ignore = (r: Run | null, asked: unknown, why: string): void => {
    log(r, { kind: 'ignored', asked, why });
  };

  const node = (r: Run, command: Extract<Command, { node: string }>): void => {
    const { network } = r;
    if (!network.names.includes(command.node)) {
      ignore(r, command, `The cluster has no node ${command.node}`);
      return;
    }
    const alive = network.node(command.node).alive;
    if (command.type === 'startNode') {
      if (alive) {
        ignore(r, command, `${command.node} is already running`);
        return;
      }
      quietly(network.startNode(command.node));
      r.faulted = true;
      log(r, { kind: 'node', node: command.node, alive: true });
      r.history?.nodes(r.scheduler.now(), nodesOf(r));
      return;
    }
    const living = () => network.names.filter((name) => network.node(name).alive);
    if (!alive) {
      ignore(r, command, `${command.node} is already dead`);
      return;
    }
    if (living().length === 1) {
      ignore(r, command, LAST_NODE(command.node));
      return;
    }
    network.killNode(command.node);
    r.faulted = true;
    log(r, { kind: 'node', node: command.node, alive: false, left: living() });
    r.history?.nodes(r.scheduler.now(), nodesOf(r));
  };

  const apply = (r: Run, command: Command): void => {
    r.script.push({ at: r.scheduler.now(), command });
    r.changed = true;
    switch (command.type) {
      case 'killNode':
      case 'startNode': {
        node(r, command);
        return;
      }
      default: {
        r.works.apply(command);
        return;
      }
    }
  };

  const start = ({ seed, speed = DEFAULT_SPEED, script = [] }: StartOptions): void => {
    if (!Number.isSafeInteger(seed)) {
      throw new RangeError(`A seed is a safe integer, got ${String(seed)}`);
    }
    const problem = speedProblem(speed);
    if (problem !== undefined) throw new RangeError(problem);
    run?.network.plant.stop();
    const scheduler = new ManualScheduler();
    const persistence = inMemoryPersistence({ clock: () => scheduler.now() });
    // The run, once it's made, for what the dispatcher says and the journals hold to be logged.
    let made: Run | null = null;
    const said = new Map<string, number>();
    const hear = (key: string, line: Line): void => {
      if (made === null || run !== made) return;
      const at = scheduler.now();
      const last = said.get(key);
      said.set(key, at);
      if (last === undefined || at - last >= REPEAT_MS) log(made, line);
    };
    const network = createNetwork({
      layout,
      scheduler,
      random: (stream) => seededRandom(streamSeed(seed, stream)),
      persistence,
      logger: dispatcherListener(options.logger ?? silentLogger, hear),
      timetable: plan,
      ...(options.cluster === undefined ? {} : { cluster: options.cluster }),
    });
    quietly(network.whenUp);
    /** The node a lease holder is the live start of, if any. */
    const nodeOf = (holder: string): string | null =>
      network.names.find((name) => {
        const n = network.node(name);
        return n.alive && holder === `${name}#${String(n.cluster.self.uid)}`;
      }) ?? null;
    const reader = recordReader({
      layout,
      plan,
      persistence,
      store: network.store,
      nodeOf,
      onAreaEvent: (area, event, at) => {
        if (made === null) return;
        const line = areaLine(area, event, (train) => {
          return network.plant.snapshot().trains[train]?.headcode ?? train;
        });
        if (line === null) return;
        const startsAt = network.timetableStartsAt() ?? at;
        log(made, line, Math.max(0, at - startsAt));
      },
    });
    const own = (): Run => made as Run;
    const teller = createTeller({
      layout,
      plant: network.plant,
      dispatcher: network.dispatcher !== null,
      railwayAt: (at) => railwayAtTime(own(), at),
      log: (line, at) => {
        log(own(), line, at);
      },
    });
    run = {
      seed,
      network,
      persistence,
      scheduler,
      loop: manualLoop(scheduler, { turn }),
      reader,
      history: views
        ? createHistory({
            layout,
            plant: network.plant,
            reader,
            nodes: network.names,
            keepMs: historyMs,
          })
        : null,
      nextSample: scheduler.now(),
      resume: null,
      teller,
      works: railwayWorks({
        layout,
        plant: network.plant,
        areas: () => network.areas,
        dispatcher: () => network.dispatcher,
        log: (line) => {
          log(own(), line);
        },
        named: (train, headcode) => {
          teller.name(train, headcode);
        },
      }),
      script: [],
      toPlay: [...script].sort((a, b) => a.at - b.at),
      pending: [],
      log: [],
      samples: [],
      speed,
      carry: 0,
      recorded: null,
      changed: true,
      lastRate: 0,
      faulted: false,
    };
    made = run;
    lastReal = now();
    post({
      type: 'ready',
      layout,
      seed,
      nodes: network.names,
      systems: [...network.names, PLANT_MEMBER],
      speeds: SPEEDS,
      dayStartsAt: DAY_STARTS_AT,
      keeps: historyMs,
      closeUp,
      can: { speed: true, timeline: true, replay: true, nodes: true, backstage: true },
    });
    // Backstage's connections move to the new run's systems, each with a new hello.
    bridge.follow();
  };

  /** The rate over the last second of real time. */
  const rate = (r: Run, real: number): number => {
    r.samples.push({ real, virtual: r.scheduler.now() });
    while (r.samples.length > 2 && (r.samples[1]?.real ?? real) <= real - RATE_WINDOW_MS) {
      r.samples.shift();
    }
    const first = r.samples[0];
    if (first === undefined || first.real >= real) return 0;
    return (r.scheduler.now() - first.virtual) / (real - first.real);
  };

  /** Stops the run where the plant recorded an incident, so the visitor sees it where it happened. */
  const stopForIncident = (r: Run): boolean => {
    if (!r.teller.readRecord()) return false;
    r.speed = 0;
    r.resume = null;
    r.carry = 0;
    return true;
  };

  /** Samples the trains for the history if a sample is due, and says when the next one is. */
  const sampled = (r: Run): number => {
    const at = r.scheduler.now();
    if (r.history === null) return at + SLICE_MS;
    if (at >= r.nextSample) {
      r.history.sample(at);
      r.nextSample = (Math.floor(at / SAMPLE_MS) + 1) * SAMPLE_MS;
    }
    return r.nextSample;
  };

  const report = async (r: Run, real: number, movedFrom: number): Promise<void> => {
    // A run replaced while this pace was going says nothing more.
    if (run !== r) return;
    const { plant } = r.network;
    r.teller.readRecord();
    const achieved = rate(r, real);
    const changedRate = Math.abs(achieved - r.lastRate) > 0.01;
    if (r.scheduler.now() === movedFrom && !r.changed && !changedRate) return;
    r.lastRate = achieved;
    r.changed = false;
    if (!views) {
      if (r.log.length > 0) post({ type: 'log', entries: r.log.splice(0) });
      return;
    }
    const parts: RecordParts = {
      plant: plantPicture(plant.snapshot()),
      ...(await r.reader.read()),
    };
    if (run !== r) return;
    r.recorded = parts;
    r.teller.failovers(parts.holders, r.faulted);
    const nodes = nodesOf(r);
    r.history?.keep(r.scheduler.now(), parts, nodes);
    const view = buildView(layout, parts, {
      at: railwayAt(r),
      rate: achieved,
      speed: r.speed,
      live: true,
      nodes,
      incidents: [...r.teller.incidents],
    });
    post({ type: 'view', view });
    if (r.log.length > 0) post({ type: 'log', entries: r.log.splice(0) });
  };

  /**
   * Moves virtual time to `target` a slice at a time, playing the script on the way, until it gets
   * there or the pace's real time runs out at `deadline`. Says whether it got there, or stopped
   * for an incident. With a history, the slices end on its samples' times, and each is sampled.
   */
  const advance = async (r: Run, target: number, deadline: number): Promise<boolean> => {
    for (;;) {
      const sliceEnd = Math.min(target, sampled(r));
      const next = r.toPlay[0];
      if (next !== undefined && next.at <= sliceEnd) {
        r.toPlay.shift();
        await r.loop.advanceTo(next.at);
        if (stopForIncident(r)) return true;
        apply(r, next.command);
        continue;
      }
      if (r.scheduler.now() >= target) return true;
      if (now() >= deadline) return false;
      await r.loop.advanceTo(sliceEnd);
      if (stopForIncident(r)) {
        sampled(r);
        return true;
      }
    }
  };

  /** Answers the timeline with the view at railway time `at`, pausing the run until `live`. */
  const past = (r: Run, message: Extract<ToWorker, { type: 'viewAt' }>): void => {
    const { history } = r;
    if (history === null || !Number.isFinite(message.at)) {
      ignore(r, message, history === null ? 'This run keeps no history' : 'Not a time');
      return;
    }
    if (r.resume === null) {
      r.resume = r.speed;
      r.speed = 0;
      r.changed = true;
    }
    const startsAt = r.network.timetableStartsAt() ?? 0;
    history
      .viewAt(startsAt + message.at, {
        railwayAt: (at) => railwayAtTime(r, at),
        incidents: [...r.teller.incidents],
      })
      .then(
        (view) => {
          if (run !== r) return;
          if (view === null) ignore(r, message, 'Nothing is kept yet');
          else post({ type: 'past', ask: message.ask, view });
        },
        (error: unknown) => {
          ignore(r, message, error instanceof Error ? error.message : String(error));
        },
      );
  };

  const step = async (r: Run, real: number, gap: number): Promise<void> => {
    const from = r.scheduler.now();
    for (const command of r.pending.splice(0)) apply(r, command);
    // A node killed or started: Backstage follows it.
    bridge.follow();
    const ms = gap * r.speed + r.carry;
    const whole = Math.floor(ms);
    r.carry = ms - whole;
    // Behind, the run drops what it didn't reach: slower than asked, never in jumps.
    if (!(await advance(r, from + whole, real + budgetMs))) r.carry = 0;
    // Paused, what the commands started still settles.
    if (r.scheduler.now() === from) await r.loop.drain();
    await report(r, real, from);
    // The script may have killed or started a node on the way.
    bridge.follow();
    bridge.flush();
    if (run === r && railwayAt(r) >= freshAfterMs) fresh(r);
  };

  /** Moves the run again at the speed it had before the timeline paused it, if it did. */
  const backToLive = (r: Run): void => {
    if (r.resume === null) return;
    r.speed = r.resume;
    r.resume = null;
    r.changed = true;
  };

  /** Starts a fresh run after this one, on a seed drawn from its own, at its speed, and says so. */
  const fresh = (r: Run): void => {
    const seed = freshSeed(r.seed);
    start({ seed, speed: r.speed });
    log(run, { kind: 'freshRun', seed, previous: r.seed, after: freshAfterMs });
  };

  /** The page's start: a run on its seed, or why not. */
  const begin = (asked: Extract<ToWorker, { type: 'start' }>): void => {
    const { railway, seed, speed } = asked;
    try {
      // The worker keeps to one railway, so a start that names another is a mistake.
      if (railway !== undefined && railway !== layout.id) {
        throw new RangeError(`The worker runs ${layout.id}, and can't start ${railway}`);
      }
      start({ seed, speed });
    } catch (error) {
      post({ type: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  };

  return {
    receive(message) {
      switch (message.type) {
        case 'start':
          begin(message);
          return;
        case 'speed': {
          const problem = speedProblem(message.speed);
          if (problem !== undefined) {
            ignore(run, message, problem);
            return;
          }
          if (run !== null) {
            run.speed = message.speed;
            run.resume = null;
            run.changed = true;
          }
          return;
        }
        case 'viewAt':
          if (run === null) {
            ignore(run, message, 'No run has started');
            return;
          }
          past(run, message);
          return;
        case 'live':
          if (run !== null) backToLive(run);
          return;
        case 'backstage': {
          const problem = bridge.receive(message.request);
          if (problem !== undefined) ignore(run, message, problem);
          return;
        }
        case 'command':
          if (run === null) {
            ignore(run, message, 'No run has started');
            return;
          }
          run.pending.push(message.command);
          return;
        default: {
          ignore(run, message, 'Not a message the worker knows');
          return;
        }
      }
    },
    start,
    async pace() {
      if (pacing) return;
      pacing = true;
      const real = now();
      const gap = Math.min(Math.max(real - lastReal, 0), MAX_GAP_MS);
      lastReal = real;
      const r = run;
      try {
        if (r !== null) await step(r, real, gap);
      } catch (error) {
        if (run === r) run = null;
        bridge.follow();
        post({ type: 'failed', message: error instanceof Error ? error.message : String(error) });
      } finally {
        pacing = false;
      }
    },
    current() {
      if (run === null) return null;
      const { seed, network, persistence, scheduler, script, speed, recorded, history } = run;
      return { seed, network, persistence, scheduler, script, speed, recorded, history };
    },
  };
}
