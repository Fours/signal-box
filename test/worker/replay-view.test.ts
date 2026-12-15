// Milestone 4, T7: a Rehearsal run drawn from its history is the run as it was (decision 0020). An
// observer in the run's world keeps the live objects at every sampled second: the plant's state,
// each journal append as its caller heard it was stored, each node's own word on the shards it
// holds and the entities it starts, and which nodes are up. A view built from those by the live
// view's `buildView` equals `viewAt` from the history, at every sampled time, with no faults and
// with every node killed in turn.
import type { JsonValue } from '@kylewillett/troupe';
import type { Persistence } from '@kylewillett/troupe/persistence';
import {
  scenario,
  type FaultPlan,
  type History,
  type SetupContext,
} from '@kylewillett/troupe/rehearsal';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  dispatcherStreamId,
  INITIAL_DISPATCHER_STATE,
  onDispatcherEvent,
  type DispatcherState,
} from '../../src/dispatcher/index.js';
import { areaModel, areaStreamId, statusOf, type AreaState } from '../../src/interlocking/index.js';
import {
  railwayScenarioOptions,
  SAMPLE_EVERY_MS,
  type RailwayWorld,
} from '../../src/rehearsal/index.js';
import { DEFAULT_NODES } from '../../src/sim/index.js';
import {
  buildView,
  plantPicture,
  type Holders,
  type PanelView,
  type PlantPicture,
} from '../../src/worker/index.js';
import { replayOf, violationsOf, viewAt } from '../../src/worker/replay.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');
const { layout } = rush;

/** A journal append its caller heard the end of, at simulation time. */
interface Heard {
  readonly time: number;
  readonly stream: string;
  readonly seqs: readonly number[];
}

/** What a node said of its shards and entities, at simulation time. */
type Said =
  | {
      readonly time: number;
      readonly node: string;
      readonly kind: 'acquired';
      readonly lease: string;
    }
  | {
      readonly time: number;
      readonly node: string;
      readonly kind: 'released';
      readonly lease: string;
    }
  | {
      readonly time: number;
      readonly node: string;
      readonly kind: 'spawned';
      readonly path: string;
    }
  | { readonly time: number; readonly node: string; readonly kind: 'up' }
  | { readonly time: number; readonly node: string; readonly kind: 'down' };

/** The run's live objects, as an observer in its world kept them. */
interface Observed {
  readonly plant: Map<number, PlantPicture>;
  readonly heard: Heard[];
  readonly said: Said[];
  startsAt: number | null;
}

/** A persistence that tells `hear` of each append once its caller has its answer. */
function heard(base: Persistence, now: () => number, hear: (h: Heard) => void): Persistence {
  return {
    ...base,
    journal: {
      ...base.journal,
      append(stream, expectedSeq, events) {
        const seqs = events.map((_, i) => expectedSeq + i + 1);
        const done = () => {
          hear({ time: now(), stream, seqs });
        };
        return base.journal.append(stream, expectedSeq, events).then(
          (v) => {
            done();
            return v;
          },
          (error: unknown) => {
            done();
            throw error;
          },
        );
      },
    },
  };
}

/** The railway's scenario, with samples on and an observer in the world and on every node. */
function observedScenario() {
  const opts = railwayScenarioOptions({ layout, timetable: rush, samples: true });
  const build = opts.world;
  const setup = opts.setup;
  if (build === undefined) throw new Error('The scenario has no world');
  let observed: Observed = { plant: new Map(), heard: [], said: [], startsAt: null };
  const watched = scenario({
    ...opts,
    world: (ctx) => {
      const world = build(ctx);
      observed = { plant: new Map(), heard: [], said: [], startsAt: null };
      world.world.plant.field.onTick((at) => {
        if (at % SAMPLE_EVERY_MS !== 0) return;
        observed.plant.set(at, plantPicture(world.world.plant.snapshot()));
        observed.startsAt = world.world.timetableStartsAt();
      });
      return world;
    },
    setup: (ctx: SetupContext<RailwayWorld>) => {
      if (ctx.client) return setup(ctx);
      const now = ctx.world.now;
      const node = ctx.node;
      const said = (s: Said) => observed.said.push(s);
      said({ time: now(), node, kind: 'up' });
      ctx.onEnd(() => {
        said({ time: now(), node, kind: 'down' });
      });
      ctx.system.events.subscribe((event) => {
        const e = event as unknown as Record<string, JsonValue>;
        if (e.type === 'spawned' && typeof e.path === 'string') {
          said({ time: now(), node, kind: 'spawned', path: e.path });
        } else if (e.type === 'shardAcquired' || e.type === 'shardReleased') {
          const lease = `${JSON.stringify(e.entityType)}/${JSON.stringify(e.shard)}`.replace(
            /"/g,
            '',
          );
          said({
            time: now(),
            node,
            kind: e.type === 'shardAcquired' ? 'acquired' : 'released',
            lease,
          });
        }
      });
      const persistence = heard(ctx.db.persistence(), now, (h) => observed.heard.push(h));
      const wrapped = Object.create(ctx, {
        db: { value: { persistence: () => persistence } },
      }) as SetupContext<RailwayWorld>;
      return setup(wrapped);
    },
  });
  return { scenario: watched, observed: () => observed };
}

/** The holders and nodes at `time`, from what the nodes said. */
function placedAt(
  said: readonly Said[],
  time: number,
): { holders: Holders; nodes: PanelView['nodes'] } {
  const up = new Set<string>();
  const held = new Map<string, string | null>();
  const entities = new Map<string, Set<string>>();
  for (const s of said) {
    if (s.time > time) break;
    if (s.kind === 'up') up.add(s.node);
    else if (s.kind === 'down') {
      up.delete(s.node);
      for (const [lease, node] of held) if (node === s.node) held.set(lease, null);
    } else if (s.kind === 'acquired' || s.kind === 'released') {
      if (s.kind === 'acquired' && up.has(s.node)) held.set(s.lease, s.node);
      else if (held.get(s.lease) === s.node) held.delete(s.lease);
    } else {
      const [, , , type, shard, id] = s.path.split('/');
      if (s.path.split('/').length !== 6 || type === undefined || shard === undefined) continue;
      if (id === undefined) continue;
      const key = `${type}/${shard}`;
      entities.set(key, new Set([...(entities.get(key) ?? []), id]));
    }
  }
  const of = (type: string): Record<string, string | null> => {
    const out: Record<string, string | null> = {};
    for (const [lease, node] of held) {
      if (!lease.startsWith(`${type}/`)) continue;
      for (const id of entities.get(lease) ?? []) out[id] = node;
    }
    return out;
  };
  const areas = of('area');
  return {
    holders: {
      areas: Object.fromEntries(layout.areas.map((a) => [a.id, areas[a.id] ?? null])),
      trains: of('train'),
      dispatcher: Object.values(of('dispatcher'))[0] ?? null,
    },
    nodes: DEFAULT_NODES.map((name) => ({ name, alive: up.has(name) })),
  };
}

/** The view at `time` from the observer's live objects, and the journal as the run ended. */
function liveViewAt(observed: Observed, history: History, time: number): PanelView {
  const journal = history.at(-1);
  if (journal?.kind !== 'journal') throw new Error('The history ends with no journal');
  const stored = new Map(
    journal.events.map((e) => [`${e.persistenceId}@${String(e.seq)}`, e.event]),
  );
  const known = new Map<string, unknown[]>();
  for (const h of observed.heard) {
    if (h.time > time) break;
    for (const seq of h.seqs) {
      const event = stored.get(`${h.stream}@${String(seq)}`);
      if (event === undefined) continue;
      const list = known.get(h.stream) ?? [];
      list[seq - 1] = event;
      known.set(h.stream, list);
    }
  }
  const areas = Object.fromEntries(
    layout.areas.map((a) => {
      const model = areaModel(layout, a.id);
      const events = known.get(areaStreamId(layout, a.id)) ?? [];
      const state = events.reduce<AreaState>(
        (s, e) => (e === undefined ? s : model.onEvent(s, e as never)),
        model.initial,
      );
      return [a.id, statusOf(model, state)];
    }),
  );
  const dispatcher = (known.get(dispatcherStreamId(rush)) ?? []).reduce<DispatcherState>(
    (s, e) => (e === undefined ? s : onDispatcherEvent(s, e as never)),
    INITIAL_DISPATCHER_STATE,
  );
  const plant = observed.plant.get(time);
  if (plant === undefined) throw new Error(`No plant observed at ${String(time)}`);
  const { holders, nodes } = placedAt(observed.said, time);
  const railway = observed.startsAt === null ? 0 : Math.max(0, time - observed.startsAt);
  return buildView(
    layout,
    { plant, areas, dispatcher, holders },
    {
      at: railway,
      rate: 0,
      speed: 0,
      live: false,
      nodes,
      // Incidents are compared on their own: a clean run has none.
      incidents: [],
    },
  );
}

/** Checks every sampled moment of a run draws from its history as the observer saw it live. */
async function expectDrawnAsLive(plan: FaultPlan, untilMs: number): Promise<number> {
  const watched = observedScenario();
  const run = await watched.scenario.run({ seed: 1, plan, untilMs });
  const observed = watched.observed();
  const replay = replayOf(run.history, rush);
  const times = [...observed.plant.keys()];
  expect(times.length).toBeGreaterThan(untilMs / SAMPLE_EVERY_MS - 2);
  let compared = 0;
  const seen = {
    held: 0,
    set: 0,
    trains: 0,
    dead: new Set<string>(),
    heard: observed.heard.length,
  };
  for (const time of times) {
    const drawn = replay.viewAt(time);
    expect(drawn, `at ${String(time)}`).not.toBeNull();
    expect({ ...drawn, incidents: [] }, `at ${String(time)}`).toEqual(
      liveViewAt(observed, run.history, time),
    );
    compared += 1;
    if (drawn === null) continue;
    if (Object.values(drawn.areas).every((a) => a.node !== null)) seen.held += 1;
    if (Object.values(drawn.routes).some((r) => r.phase !== 'unset')) seen.set += 1;
    if (drawn.trains.length > 0 && drawn.trains.every((t) => t.node !== null)) seen.trains += 1;
    for (const n of drawn.nodes) if (!n.alive) seen.dead.add(n.name);
  }
  // Not a comparison of nothing: the areas run, set routes, and drive trains, and the nodes die.
  expect(seen.heard).toBeGreaterThan(100);
  expect(seen.held).toBeGreaterThan(compared / 2);
  expect(seen.set).toBeGreaterThan(compared / 2);
  expect(seen.trains).toBeGreaterThan(compared / 2);
  expect([...seen.dead].sort()).toEqual(plan.flatMap((f) => ('kill' in f ? [f.kill] : [])).sort());
  return compared;
}

describe('a run drawn from its history', () => {
  it('is the run as it was, at every sampled second, with no faults', async () => {
    expect(await expectDrawnAsLive([], 480_000)).toBeGreaterThan(470);
  }, 120_000);

  it('is the run as it was with every node killed in turn', async () => {
    const plan: FaultPlan = DEFAULT_NODES.map((node, i) => ({
      at: 60_000 + i * 120_000,
      kill: node,
      restartAfterMs: 10_000,
    }));
    expect(await expectDrawnAsLive(plan, 480_000)).toBeGreaterThan(470);
  }, 120_000);
});

describe('viewAt', () => {
  let history: History;
  beforeAll(async () => {
    const s = scenario(railwayScenarioOptions({ layout, timetable: rush, samples: true }));
    history = (await s.run({ seed: 2, untilMs: 30_000 })).history;
  }, 60_000);

  it('holds a moment to the span sampled, and is null with no samples', async () => {
    const replay = replayOf(history, rush);
    expect(replay.span).toEqual({ from: 1_000, to: 30_000 });
    expect(viewAt(history, rush, -5)).toEqual(replay.viewAt(1_000));
    expect(viewAt(history, rush, 99_000)).toEqual(replay.viewAt(30_000));
    const unsampled = (
      await scenario(railwayScenarioOptions({ layout, timetable: rush })).run({
        seed: 2,
        untilMs: 5_000,
      })
    ).history;
    expect(viewAt(unsampled, rush, 3_000)).toBeNull();
    expect(replayOf(unsampled, rush).startsAt).toBeNull();
  }, 60_000);

  it('counts railway time from the timetable starting', () => {
    const replay = replayOf(history, rush);
    const startsAt = replay.startsAt as number;
    expect(startsAt).toBeGreaterThan(0);
    expect(replay.railwayAt(startsAt + 2_500)).toBe(2_500);
    expect(replay.railwayAt(0)).toBe(0);
    expect(replay.timeAt(2_500)).toBe(startsAt + 2_500);
    expect(replay.viewAt(30_000)?.at).toBe(30_000 - startsAt);
  });

  it('refuses a history with no run entry', () => {
    expect(() => replayOf(history.slice(1), rush)).toThrow(TypeError);
  });

  it('finds no violation in a clean run', () => {
    expect(violationsOf(history, rush).filter((v) => v.expected === undefined)).toEqual([]);
  });
});
