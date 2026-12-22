// Milestone 2's outcome as a narrated run: network-hour on the demo network, on three nodes of a
// Troupe cluster in one process, on virtual time. The log tells each route set and each the
// dispatcher is refused, each authority granted, extended or shortened, each handoff at a
// boundary, each crossing at the loop and each train turning round at the terminus. With `kill`,
// a node dies mid-run as `kill -9` would, and the log tells its shards moving, its areas
// recovering, its trains braking to a stand, and the timetable carrying on.
import { silentLogger, type ActorRef, type Logger } from '@kylewillett/troupe';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import {
  areaStreamId,
  createNetwork,
  DEFAULT_NODES,
  dispatcherStreamId,
  loadLayout,
  loadTimetable,
  manualLoop,
  onceThrough,
  workingAt,
  type AuthorityEnd,
  type ClusterTimings,
  type DispatcherEvent,
  type Incident,
  type InterlockingEvent,
  type PlantRecord,
  type Refusal,
  type RouteReply,
} from 'signal-box';

export interface NetworkRunOptions {
  /** The layout, as JSON: the demo network's file. */
  readonly layoutJson: unknown;
  /** The timetable, as JSON: network-hour's file. */
  readonly timetableJson: unknown;
  /**
   * A node to kill, and when, in ms from the timetable's time 0. It dies at the first moment from
   * then on that it holds an area, a train or the dispatcher. Default: none dies.
   */
  readonly kill?: { readonly node: string; readonly atMs: number };
  /** Where each line of the narration goes. */
  readonly log: (line: string) => void;
}

export interface NetworkRunResult {
  /** The incidents the plant recorded. None, if the control system did its job. */
  readonly incidents: readonly Incident[];
  /** How many workings the timetable has, and how many the dispatcher ended. */
  readonly workings: number;
  readonly ended: number;
  /** When the last working ended, in ms from the timetable's time 0. */
  readonly endedAt: number;
  /** How many of each thing the log told. */
  readonly counts: {
    readonly routesSet: number;
    readonly handoffs: number;
    readonly crossings: number;
    readonly turnarounds: number;
  };
  /**
   * The kill, if one was asked for and happened: when, what the node held, and where each thing
   * came back, or `gone` for a train that left the railway meanwhile.
   */
  readonly killed: {
    readonly node: string;
    readonly at: number;
    readonly held: readonly string[];
    readonly cameBack: Readonly<Record<string, string>>;
  } | null;
}

/**
 * Membership a tenth of Troupe's defaults, and leases of 45 s, as the kill tests run on (the
 * spec's T9): long enough for a killed node's trains to brake to a stand before their computers
 * come back, and short enough that they come back within the authority's 60 s.
 */
export const EXAMPLE_TIMINGS: ClusterTimings = {
  heartbeatMs: 200,
  unreachableAfterMs: 1_000,
  downAfterMs: 1_000,
  seedTimeoutMs: 500,
  leases: { ttlMs: 45_000, renewMs: 5_000, marginMs: 5_000 },
};

/** How far the narration moves virtual time between reports, in ms. */
const STEP_MS = 1_000;
/** How often it asks whether the node to kill holds anything yet, in ms. */
const WAIT_TO_KILL_MS = 10_000;
/** How long the timetable may take before the run gives up, in ms from its time 0. */
const LIMIT_MS = 2 * 3_600_000;
/** The passing loop's two lines, where trains cross: the main line and the loop line. */
const LOOP_LINES: readonly (readonly string[])[] = [
  ['L_T4', 'L_T5', 'L_T6'],
  ['L_T10', 'L_T11', 'L_T12'],
];

/** A seed per stream name, so every system has its own and the run repeats. */
function streamSeed(stream: string): number {
  let hash = 17;
  for (const char of stream) hash = (hash * 31 + char.charCodeAt(0)) % 2_147_483_647;
  return hash;
}

interface Line {
  readonly at: number;
  readonly who: string;
  readonly text: string;
}

/**
 * Runs the timetable to its end and narrates it.
 * @throws RangeError for a node to kill that the network doesn't have.
 * @throws Error if the timetable hasn't ended two hours after its time 0.
 */
export async function runNetwork(options: NetworkRunOptions): Promise<NetworkRunResult> {
  const { log, kill } = options;
  if (kill !== undefined && !DEFAULT_NODES.includes(kill.node)) {
    throw new RangeError(`No node ${kill.node}: the nodes are ${DEFAULT_NODES.join(', ')}`);
  }
  const layout = loadLayout(options.layoutJson);
  // Once through: the hour ends when the railway is empty, which a repeating timetable never is.
  const plan = onceThrough(loadTimetable(options.timetableJson, layout));
  const scheduler = new ManualScheduler();
  const loop = manualLoop(scheduler, {
    turn: () => new Promise((resolve) => setImmediate(resolve)),
  });
  const persistence = inMemoryPersistence({ clock: () => scheduler.now() });

  // What the dispatcher logs of a route it asked for and wasn't given.
  const refused: { at: number; working: string; route: string; reply: RouteReply | null }[] = [];
  const logger: Logger = {
    ...silentLogger,
    debug(msg, fields) {
      if (msg !== 'A route was not set' || fields === undefined) return;
      refused.push({
        at: scheduler.now(),
        working: String(fields['working']),
        route: String(fields['route']),
        reply: (fields['reply'] ?? null) as RouteReply | null,
      });
    },
  };

  const net = createNetwork({
    layout,
    scheduler,
    random: (stream) => seededRandom(streamSeed(stream)),
    persistence,
    logger,
    cluster: EXAMPLE_TIMINGS,
    timetable: plan,
  });
  const { plant } = net;

  let startsAt = 0;
  const clock = (at: number): string => {
    const s = (at - startsAt) / 1_000;
    const sign = s < 0 ? '-' : '';
    const abs = Math.abs(s);
    return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${(abs % 60).toFixed(1).padStart(4, '0')}`;
  };
  const say = (at: number, who: string, text: string): void => {
    log(`${clock(at).padStart(8)}  ${who.padEnd(10)}  ${text}`);
  };

  // Lines the plant's watcher finds between reports, merged in at the next.
  const pending: Line[] = [];
  const counts = { routesSet: 0, handoffs: 0, crossings: 0, turnarounds: 0 };

  // Crossings at the loop: two trains on its two lines at once, told once per meeting.
  const meeting = new Set<string>();
  const stopWatching = plant.field.onTick((at) => {
    const { trains } = plant.snapshot();
    const on = LOOP_LINES.map(
      (line) =>
        new Set(
          Object.values(trains)
            .filter((t) => t.steps.some((s) => line.includes(s.section)))
            .map((t) => t.id),
        ),
    );
    const [main = new Set<string>(), loopLine = new Set<string>()] = on;
    const now = new Set<string>();
    for (const a of main) {
      for (const b of loopLine) {
        if (a === b) continue;
        const key = [a, b].sort().join(' and ');
        now.add(key);
        if (meeting.has(key)) continue;
        counts.crossings += 1;
        pending.push({ at, who: 'plant', text: `trains ${key} cross at the passing loop` });
      }
    }
    meeting.clear();
    for (const key of now) meeting.add(key);
  });

  // The record, each area's journal and the dispatcher's, read on from where the last report ended.
  let recordAt = 0;
  /** Trains whose cabs braked on their own, and aren't yet driven again. */
  const braked = new Set<string>();
  const areaSeq = new Map(layout.areas.map((a) => [a.id, 1]));
  const areaStarts = new Map<string, number>();
  /** Which trains each area has given authority, so a grant to one that has some is an extension. */
  const holding = new Set<string>();
  let dispatcherSeq = 1;
  const ended = new Set<string>();
  let lastEnd = 0;
  /** The last refusal told for each route, so one asked for every poll is told once. */
  const toldRefusal = new Map<string, string>();
  let refusedAt = 0;

  const report = async (): Promise<void> => {
    const lines: Line[] = pending.splice(0);
    for (const r of plant.record.slice(recordAt)) {
      // A cab driven again is news only after it braked on its own, not as a computer first drives it.
      if (r.type === 'cabHeld') {
        if (r.held) braked.add(r.train);
        else if (!braked.delete(r.train)) continue;
      }
      const text = plantLine(r);
      if (r.type === 'endsChanged') counts.turnarounds += 1;
      if (text !== null) lines.push({ at: r.at, who: 'plant', text });
    }
    recordAt = plant.record.length;

    for (const area of layout.areas) {
      const from = areaSeq.get(area.id) ?? 1;
      for (const s of await persistence.journal.read(areaStreamId(layout, area.id), from, 1e6)) {
        const event = s.event as InterlockingEvent;
        if (event.type === 'started') areaStarts.set(area.id, (areaStarts.get(area.id) ?? 0) + 1);
        if (event.type === 'routeSet') {
          counts.routesSet += 1;
          toldRefusal.delete(event.route);
        }
        if (event.type === 'trainAccepted') counts.handoffs += 1;
        const text = areaLine(event, area.id, areaStarts.get(area.id) ?? 0, holding);
        if (text !== null) lines.push({ at: s.timestamp, who: area.id, text });
        areaSeq.set(area.id, s.seq + 1);
      }
    }

    const stream = dispatcherStreamId(plan);
    for (const s of await persistence.journal.read(stream, dispatcherSeq, 1e6)) {
      const event = s.event as DispatcherEvent;
      if (event.type === 'workingEnded') {
        ended.add(event.working);
        lastEnd = Math.max(lastEnd, s.timestamp);
      }
      const working = 'working' in event ? event.working : undefined;
      const train = working === undefined ? undefined : workingAt(plan, working)?.train;
      const text = dispatcherLine(event, train);
      if (text !== null) lines.push({ at: s.timestamp, who: 'dispatcher', text });
      dispatcherSeq = s.seq + 1;
    }

    for (const r of refused.slice(refusedAt)) {
      const why =
        r.reply === null ? 'no answer in time' : r.reply.ok ? null : refusalText(r.reply.refusal);
      if (why === null || toldRefusal.get(r.route) === why) continue;
      toldRefusal.set(r.route, why);
      lines.push({ at: r.at, who: 'dispatcher', text: `${r.working} wants ${r.route}: ${why}` });
    }
    refusedAt = refused.length;

    // Stable, so at one time the plant's change comes before what the areas made of it.
    lines.sort((a, b) => a.at - b.at);
    for (const line of lines) say(line.at, line.who, line.text);
  };

  /** Asks `ref` for its status, giving null if no answer comes within a second. */
  const statusOf = async (ref: ActorRef<never>): Promise<{ node: string | null } | null> => {
    try {
      const asking = (ref as unknown as ActorRef<unknown>).ask<{ node: string | null }>(
        (replyTo) => ({ type: 'status', replyTo }),
        { timeoutMs: 1_000 },
      );
      return await loop.until(asking);
    } catch {
      return null;
    }
  };

  /**
   * Which node holds each area, each train on the railway, and the dispatcher, as each says of
   * itself, or null for one that doesn't answer within a second.
   */
  const holders = async (): Promise<Map<string, string | null>> => {
    const asks: [string, ActorRef<never>][] = [
      ...layout.areas.map((a) => [`area ${a.id}`, net.areas.ref(a.id)] as [string, never]),
      // Only trains on the railway: a computer asked for one that has gone would start again.
      ...Object.keys(plant.snapshot().trains).map(
        (id) => [`train ${id}`, net.trains.ref(id)] as [string, never],
      ),
      ['dispatcher', net.dispatcher as ActorRef<never>],
    ];
    const answers = await Promise.all(
      asks.map(async ([what, ref]) => [what, (await statusOf(ref))?.node ?? null] as const),
    );
    return new Map(answers);
  };

  // The kill: waiting for the node to hold something, then failing over.
  interface Killed {
    readonly node: string;
    readonly at: number;
    readonly held: readonly string[];
    readonly cameBack: Record<string, string>;
    /** Its trains that were moving, and haven't yet been seen to stand. */
    readonly braking: Set<string>;
  }
  let killed: Killed | null = null as Killed | null;
  let nextLook = 0;
  let waitingTold = false;
  let failoverTold = false;

  const killStep = async (): Promise<void> => {
    if (kill === undefined) return;
    const now = scheduler.now();
    if (killed === null) {
      if (now - startsAt < kill.atMs || now < nextLook) return;
      nextLook = now + WAIT_TO_KILL_MS;
      const held = [...(await holders())].filter(([, h]) => h === kill.node).map(([w]) => w);
      await report();
      if (held.length === 0) {
        if (!waitingTold)
          say(scheduler.now(), 'sim', `${kill.node} holds nothing yet: waiting until it does`);
        waitingTold = true;
        return;
      }
      const braking = new Set(
        held.flatMap((w) => {
          const id = w.startsWith('train ') ? w.slice(6) : '';
          return (plant.snapshot().trains[id]?.speed ?? 0) > 0 ? [id] : [];
        }),
      );
      say(scheduler.now(), 'sim', `${kill.node} holds ${held.join(', ')}`);
      say(
        scheduler.now(),
        'sim',
        `${kill.node} dies, as kill -9 would: no goodbye, no journal, no shard store`,
      );
      net.killNode(kill.node);
      killed = { node: kill.node, at: scheduler.now(), held, cameBack: {}, braking };
      return;
    }
    if (failoverTold) return;
    // Its trains with no computer brake to a stand on their cabs.
    for (const id of [...killed.braking]) {
      const train = plant.snapshot().trains[id];
      if (train !== undefined && train.speed > 0) continue;
      killed.braking.delete(id);
      if (train !== undefined)
        say(now, 'plant', `train ${id} stands, its computer gone with ${killed.node}`);
    }
    const now2 = await holders();
    await report();
    for (const what of killed.held) {
      if (what in killed.cameBack) continue;
      const holder = now2.get(what);
      if (holder === undefined) {
        killed.cameBack[what] = 'gone';
        say(scheduler.now(), 'sim', `${what} has left the railway`);
      } else if (holder !== null && holder !== killed.node) {
        killed.cameBack[what] = holder;
        say(scheduler.now(), 'sim', `${what} is back, on ${holder}`);
      }
    }
    const { cameBack } = killed;
    if (killed.held.every((w) => w in cameBack)) {
      failoverTold = true;
      const s = ((scheduler.now() - killed.at) / 1_000).toFixed(0);
      say(
        scheduler.now(),
        'sim',
        `everything ${killed.node} held runs on the other two, ${s} s after it died`,
      );
    }
  };

  const finished = (): boolean =>
    ended.size === plan.workings.size && Object.keys(plant.snapshot().trains).length === 0;

  try {
    say(
      0,
      'sim',
      `${layout.name}: ${String(layout.sections.length)} sections in ${String(layout.areas.length)} areas, ${String(layout.routeTable.length)} routes`,
    );
    say(
      0,
      'sim',
      `timetable ${plan.timetable.id}: ${String(plan.workings.size)} workings by ${String(plan.trains.size)} trains`,
    );
    say(
      0,
      'sim',
      `the plant on a member of its own, the control system on ${DEFAULT_NODES.join(', ')}`,
    );
    await loop.until(net.whenUp, { maxMs: 30_000 });
    startsAt = net.timetableStartsAt() ?? scheduler.now();
    say(startsAt, 'sim', 'every member is up: the timetable starts');
    while (!finished()) {
      if (scheduler.now() - startsAt >= LIMIT_MS) {
        throw new Error(`The timetable hadn't ended at ${clock(scheduler.now())}`);
      }
      await loop.advance(STEP_MS);
      await report();
      await killStep();
    }
    await report();
    stopWatching();
    return {
      incidents: plant.record.filter((r): r is PlantRecord & Incident => r.type === 'incident'),
      workings: plan.workings.size,
      ended: ended.size,
      endedAt: lastEnd - startsAt,
      counts,
      killed:
        killed === null
          ? null
          : {
              node: killed.node,
              at: killed.at - startsAt,
              held: killed.held,
              cameBack: killed.cameBack,
            },
    };
  } finally {
    stopWatching();
    await loop.until(net.shutdown(), { maxMs: 120_000 });
  }
}

function endText(end: AuthorityEnd): string {
  if ('signal' in end) return `signal ${end.signal}`;
  if ('joint' in end) return `the edge at ${end.joint}`;
  return `boundary signal ${end.boundary}, into ${end.next}`;
}

function plantLine(r: PlantRecord): string | null {
  switch (r.type) {
    case 'lamp':
      return r.cause === 'holdExpired'
        ? `signal ${r.signal} drops to ${r.lamp} on its own: nothing refreshed it`
        : null;
    case 'trainPlaced':
      return `train ${r.train} (${r.headcode}) enters the railway on ${r.sections.join(', ')}`;
    case 'trainGone':
      return `train ${r.train} leaves the railway at ${r.joint}`;
    case 'cabHeld':
      return r.held
        ? `train ${r.train}'s cab brakes on its own: nothing drove it`
        : `train ${r.train}'s cab is driven again`;
    case 'endsChanged':
      return `train ${r.train} turns round, its head now on ${r.head}`;
    case 'incident':
      return `INCIDENT: ${JSON.stringify(r)}`;
    default:
      // Occupancy, points, lamps the areas command and cab displays: the areas' lines say it better.
      return null;
  }
}

function areaLine(
  event: InterlockingEvent,
  area: string,
  starts: number,
  holding: Set<string>,
): string | null {
  const key = (train: string) => `${area}/${train}`;
  switch (event.type) {
    case 'started':
      return starts === 1
        ? null
        : 'starts again from its journal: every signal at danger until the field reports';
    case 'routeSet':
      return `sets route ${event.route}`;
    case 'routeCancelled':
      return `cancels route ${event.route}`;
    case 'fringeRefused':
      return `route ${event.route}'s overlap refused: it conflicts with ${event.with}`;
    case 'trainRegistered':
      return event.sections === undefined
        ? `registers train ${event.train} at signal ${event.berth}`
        : `registers train ${event.train} on signal ${event.berth}'s approach, locking ${event.sections.join(', ')}`;
    case 'trainAccepted':
      return `handoff: accepts train ${event.train} from ${event.from} at signal ${event.at}`;
    case 'authorityGranted': {
      const had = holding.has(key(event.train));
      holding.add(key(event.train));
      const over = event.routes.map((r) => r.route).join(', ');
      return had
        ? `extends train ${event.train}'s authority to ${endText(event.end)}, over ${over}`
        : `grants train ${event.train} authority to ${endText(event.end)}, over ${over}`;
    }
    case 'authorityShortened':
      return `shortens train ${event.train}'s authority to ${endText(event.end)}`;
    case 'shorteningRefused':
      return `train ${event.train} can't stop short: its authority stands`;
    case 'trainLeft':
      holding.delete(key(event.train));
      return `train ${event.train} has left the area`;
    case 'authorityLapsed':
      holding.delete(key(event.train));
      return `train ${event.train}'s authority lapses unrenewed`;
    case 'emergencyStopped': {
      const { cause } = event;
      const what = 'section' in cause ? cause.section : `points ${cause.points}`;
      return `stops train ${event.train} at once: ${what} ${cause.why} ahead of it`;
    }
    case 'emergencyLifted':
      return `lifts train ${event.train}'s emergency stop: its authority is clear again`;
    default:
      return null;
  }
}

function dispatcherLine(event: DispatcherEvent, train: string | undefined): string | null {
  const who = (working: string) => `${working}${train === undefined ? '' : ` (train ${train})`}`;
  switch (event.type) {
    case 'workingStarted':
      return `${who(event.working)} starts`;
    case 'called':
      return `${who(event.working)} calls at ${event.signal}`;
    case 'departed':
      return `${who(event.working)} departs from ${event.signal}`;
    case 'callsRenewed':
      return null;
    case 'leaving':
      return `${who(event.working)} has authority off the railway`;
    case 'workingEnded':
      return `${who(event.working)} ends`;
    case 'claimed':
      return event.stretch === null
        ? `claims ${event.place} for ${who(event.working)}, which starts there`
        : `claims single line ${event.stretch} for ${who(event.working)}, to stand on ${event.place} beyond it`;
    case 'stretchReleased':
      return `single line ${event.stretch} is free again`;
    case 'placeReleased':
      return null;
    case 'paused':
      return 'paused: it sets no routes until resumed';
    case 'resumed':
      return 'resumed';
    case 'cycleEnded':
      return `cycle ${String(event.cycle)} of the timetable has ended`;
  }
}

function refusalText(r: Refusal): string {
  switch (r.reason) {
    case 'conflict':
    case 'fringeConflict':
      return `refused, it conflicts with ${r.with}`;
    case 'pointsLocked':
      return `refused, points ${r.points} are locked by ${r.by}`;
    case 'pointsOccupied':
      return `refused, points ${r.points} are occupied`;
    case 'pointsUnknown':
      return `refused, points ${r.points} aren't detected`;
    case 'heldByTrain':
      return `refused, ${r.section} is held for train ${r.train}`;
    default:
      return `refused, ${r.reason}`;
  }
}
