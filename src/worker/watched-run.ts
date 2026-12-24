// The watched run: the panel's protocol for a railway it doesn't pace (decision 0032). On a real
// cluster the plant's process has all a view is built from: the plant, the areas' journals, the
// shard store and the members. So it reads them as the live run does, with the same reader, view and
// log lines, and posts a view with each of the plant's ticks. It asks no entity anything, and works
// the railway only as the page commands. What the page can't do to real processes, `ready` says.
import type { ActorRef } from '@kylewillett/troupe';
import type { EntityType, Member, ShardStore } from '@kylewillett/troupe/cluster';
import type { Persistence } from '@kylewillett/troupe/persistence';
import type { DispatcherMsg } from '../dispatcher/index.js';
import type { InterlockingMsg } from '../interlocking/index.js';
import type { Plant } from '../plant/index.js';
import { PLANT_MEMBER } from '../sim/index.js';
import type { TimetablePlan } from '../timetable/index.js';
import { closeUpOf } from './close-up.js';
import { areaLine, type Line } from './lines.js';
import type { FromWorker, LogEntry, NodeView, PanelView, RunCan, ToWorker } from './protocol.js';
import { plantPicture, recordReader, type RecordParts } from './record.js';
import { DAY_STARTS_AT } from './speeds.js';
import { createTeller } from './teller.js';
import { buildView } from './view.js';
import { railwayWorks } from './works.js';

/** A node as the panel names it, and the address the cluster knows it by. */
export interface WatchedNode {
  readonly name: string;
  readonly address: string;
}

export interface WatchedRunOptions {
  /** The timetable the railway runs, on its layout. */
  readonly plan: TimetablePlan;
  /** What the plant draws its chance from, for the panel to show. */
  readonly seed: number;
  readonly plant: Plant;
  /** Where the areas and the dispatcher journal, and the shard store every member shares. */
  readonly persistence: Persistence;
  readonly store: ShardStore;
  readonly nodes: readonly WatchedNode[];
  /** The members, as the plant's member sees them now: none while it's joining again. */
  readonly members: () => readonly Member[];
  /** The areas and the dispatcher, as the plant's member reaches them now. */
  readonly areas: () => EntityType<InterlockingMsg>;
  readonly dispatcher: () => ActorRef<DispatcherMsg> | null;
  /** When the timetable's time 0 is on the plant's clock, in ms, or null before it's known. */
  readonly startsAt: () => number | null;
  /** The commands that kill and start a node, and the port each system serves Backstage on. */
  readonly can: {
    readonly nodes: Exclude<RunCan['nodes'], true>;
    readonly backstage: Exclude<RunCan['backstage'], true>;
  };
  /** Sends a message to every page. */
  readonly post: (message: Extract<FromWorker, { type: 'view' | 'log' }>) => void;
  /** Hears once that the record can't be read, until it can be again. Default nothing. */
  readonly warn?: (message: string, error: unknown) => void;
}

export interface WatchedRun {
  /** What a page is sent first. */
  readonly ready: Extract<FromWorker, { type: 'ready' }>;
  /** Takes a message from a page. Anything but a command it can do is logged as ignored. */
  receive(message: ToWorker): void;
  /**
   * Reads what's new in the journals and the store, then posts the view again. The ticks do this by
   * themselves, a read at a time, each view on the last read there is.
   */
  refresh(): Promise<void>;
  /** Stops watching. */
  stop(): void;
}

/** What the panel needs of a node to say it isn't there. */
const gone = (n: NodeView): boolean => !n.alive || n.unreachable === true;

const stateOf = (n: NodeView): Extract<LogEntry, { kind: 'member' }>['state'] => {
  if (!n.alive) return 'dead';
  return n.unreachable === true ? 'unreachable' : 'up';
};

/** Watches a railway from its record, from now on. */
export function createWatchedRun(options: WatchedRunOptions): WatchedRun {
  const { plan, plant, persistence, store, post } = options;
  const { layout } = plan;
  const { nodes: nodeCommands } = options.can;

  const railwayAt = (at: number): number => {
    const startsAt = options.startsAt();
    return startsAt === null ? 0 : Math.max(0, at - startsAt);
  };
  const lines: LogEntry[] = [];
  const log = (line: Line, at?: number): void => {
    lines.push({ at: at ?? railwayAt(plant.snapshot().at), ...line });
  };
  const flush = (): void => {
    if (lines.length > 0) post({ type: 'log', entries: lines.splice(0) });
  };
  const teller = createTeller({
    layout,
    plant,
    dispatcher: options.dispatcher() !== null,
    runsOn: true,
    railwayAt,
    log,
  });
  const works = railwayWorks({
    layout,
    plant,
    areas: options.areas,
    dispatcher: options.dispatcher,
    log,
    named: (train, headcode) => {
      teller.name(train, headcode);
    },
  });

  // ----- the nodes, by what the cluster itself knows of them -----
  let nodes: readonly NodeView[] = options.nodes.map(({ name }) => ({ name, alive: false }));
  /** The nodes that have been in, so a node's first time in isn't told. */
  const seen = new Set<string>();
  /** Whether a node has gone yet: until then, what moves is only being placed. */
  let lost = false;
  const readNodes = (): void => {
    const members = options.members();
    // The plant's member is joining again, and knows of no one: the nodes are as last known.
    if (members.length === 0) return;
    const now = options.nodes.map(({ name, address }): NodeView => {
      const member = members.find((m) => m.address === address && m.status !== 'down');
      if (member === undefined) return { name, alive: false };
      return member.reachable ? { name, alive: true } : { name, alive: true, unreachable: true };
    });
    now.forEach((node, i) => {
      const was = nodes[i];
      if (was !== undefined && stateOf(was) !== stateOf(node) && seen.has(node.name)) {
        lost ||= gone(node);
        log({ kind: 'member', node: node.name, state: stateOf(node) });
      }
      if (!gone(node)) seen.add(node.name);
    });
    nodes = now;
  };
  /** The node a lease holder is the live start of, by the members, or null for none. */
  const nodeOf = (holder: string): string | null => {
    const member = options
      .members()
      .find((m) => m.status !== 'down' && holder === `${m.address}#${String(m.uid)}`);
    return options.nodes.find((n) => n.address === member?.address)?.name ?? null;
  };

  // ----- the journals and the store, read a read at a time -----
  const reader = recordReader({
    layout,
    plan,
    persistence,
    store,
    nodeOf,
    onAreaEvent: (area, event, at) => {
      const line = areaLine(area, event, (train) => {
        return plant.snapshot().trains[train]?.headcode ?? train;
      });
      if (line !== null) log(line, railwayAt(at));
    },
  });
  let parts: Omit<RecordParts, 'plant'> | null = null;
  let failing = false;
  let reading: Promise<void> | null = null;
  const read = (): Promise<void> =>
    (reading ??= reader
      .read()
      .then(
        (found) => {
          parts = found;
          failing = false;
          teller.failovers(found.holders, lost);
        },
        (error: unknown) => {
          // The plant goes on being drawn, with what the areas had last journaled.
          if (!failing) options.warn?.("couldn't read the journals for the panel", error);
          failing = true;
        },
      )
      .finally(() => {
        reading = null;
      }));

  const draw = (): void => {
    teller.readRecord();
    readNodes();
    if (parts !== null) {
      const state = plant.snapshot();
      const view: PanelView = buildView(
        layout,
        { plant: plantPicture(state), ...parts },
        {
          at: railwayAt(state.at),
          rate: 1,
          speed: 1,
          live: true,
          nodes,
          incidents: [...teller.incidents],
        },
      );
      post({ type: 'view', view });
    }
    flush();
  };
  const unhook = plant.field.onTick(() => {
    draw();
    void read();
  });

  const ignore = (asked: unknown, why: string): void => {
    log({ kind: 'ignored', asked, why });
  };
  const command = (message: Extract<ToWorker, { type: 'command' }>): void => {
    const asked = message.command;
    if (asked.type !== 'killNode' && asked.type !== 'startNode') {
      works.apply(asked);
      return;
    }
    const run = asked.type === 'killNode' ? nodeCommands.kill : nodeCommands.start;
    ignore(asked, `The panel can't kill or start a process. Run ${run} ${asked.node}`);
  };

  return {
    ready: {
      type: 'ready',
      layout,
      seed: options.seed,
      nodes: options.nodes.map((n) => n.name),
      systems: [...options.nodes.map((n) => n.name), PLANT_MEMBER],
      speeds: [],
      dayStartsAt: DAY_STARTS_AT,
      keeps: 0,
      closeUp: closeUpOf(plan),
      can: { speed: false, timeline: false, replay: false, ...options.can },
    },
    receive(message) {
      try {
        if (message.type === 'command') command(message);
        else ignore(message, "A real cluster can't do that");
      } catch (error) {
        // A message no page sends, such as one naming a train the plant never had.
        ignore(message, error instanceof Error ? error.message : String(error));
      }
    },
    async refresh() {
      // One under way may have begun before what's new was journaled.
      await reading;
      await read();
      draw();
    },
    stop: unhook,
  };
}
