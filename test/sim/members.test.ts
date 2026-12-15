// Milestone 4, T1: each member of the railway's cluster is set up by code that takes the member's
// cluster and nothing of how the cluster was built, so createNetwork and Rehearsal's scenario can
// both call it (decision 0018). Here the plant's member and one node are joined by hand, as a
// scenario would, and each hosts only its own types.
import { createActorSystem, silentLogger, type SystemEvent } from '@kylewillett/troupe';
import { inMemoryNetwork, inMemoryShardStore, joinCluster } from '@kylewillett/troupe/cluster';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import {
  checkTrainParts,
  CONTROL_TYPES,
  createWorld,
  manualLoop,
  nodeSetup,
  PLANT_MEMBER,
  PLANT_TYPES,
  plantMemberSetup,
  type RailwayConfig,
} from '../../src/sim/index.js';
import { onceThrough } from '../../src/timetable/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { FAST, streamSeed } from './network-helpers.js';

const plan = onceThrough(timetable('network-hour'));

/** An entity's path: `/system/sharding/<type>/<shard>/<id>`. */
const ENTITY = /^\/system\/sharding\/([^/]+)\/\d+\/[^/]+$/;

/** The plant's member and one node, each on a cluster joined by hand, with the timetable started. */
async function handMade() {
  const scheduler = new ManualScheduler();
  const loop = manualLoop(scheduler, {
    turn: () => new Promise((resolve) => setImmediate(resolve)),
  });
  const random = (stream: string) => seededRandom(streamSeed(stream));
  const persistence = inMemoryPersistence({ clock: () => scheduler.now() });
  const network = inMemoryNetwork({ scheduler, latencyMs: 1 });
  const store = inMemoryShardStore({ clock: () => scheduler.now() });
  const world = createWorld({
    layout: plan.layout,
    scheduler,
    random: random('railway'),
    timetable: plan,
  });
  const config: RailwayConfig = {
    layout: plan.layout,
    timetable: plan,
    holdMs: checkTrainParts(world.plant, {}),
  };
  const member = (name: string) => {
    const system = createActorSystem({
      name,
      scheduler,
      random: random(name),
      logger: silentLogger,
    });
    const cluster = joinCluster(system, {
      ...FAST,
      name: 'signal-box',
      transport: network.transport(name),
      seeds: [PLANT_MEMBER, 'node-1'],
      shards: store,
    });
    // Which types each member is delivered messages for, from now on.
    const delivered = new Set<string>();
    system.events.subscribe(
      (event: SystemEvent) => {
        if (event.type !== 'delivered') return;
        const type = ENTITY.exec(event.path)?.[1];
        if (type !== undefined) delivered.add(type);
      },
      { messages: true },
    );
    return { system, cluster, delivered };
  };

  const plantSide = member(PLANT_MEMBER);
  const nodeSide = member('node-1');
  const plantMember = plantMemberSetup({ cluster: plantSide.cluster, world, config });
  const node = nodeSetup({
    cluster: nodeSide.cluster,
    node: 'node-1',
    persistence,
    startsAt: () => world.timetableStartsAt(),
    config,
  });
  await loop.until(Promise.all([plantSide.cluster.whenUp, nodeSide.cluster.whenUp]), {
    maxMs: 30_000,
  });
  world.startTimetable(Math.ceil(scheduler.now()));

  return {
    loop,
    world,
    plantSide,
    nodeSide,
    plantMember,
    node,
    async shutdown() {
      plantMember.stop();
      world.stopTimetable();
      await loop.until(Promise.all([plantSide.system.terminate(), nodeSide.system.terminate()]), {
        maxMs: 120_000,
      });
      world.stop();
    },
  };
}

describe('the members, set up on clusters joined by hand', () => {
  it('each says what it hosts, and sets up every type to reach the rest', async () => {
    const t = await handMade();
    try {
      expect(t.plantMember.hosted).toEqual(['field', 'cab', 'radio']);
      expect(t.node.hosted).toEqual(['area', 'train', 'dispatcher']);
      const all = [...PLANT_TYPES, ...CONTROL_TYPES];
      expect(t.plantMember.types.map((type) => type.type)).toEqual(all);
      expect(t.node.types.map((type) => type.type)).toEqual(all);
    } finally {
      await t.shutdown();
    }
  });

  it('runs the timetable, the plant types delivered on its member and the control types on the node', async () => {
    const t = await handMade();
    try {
      // Long enough for trains to be placed, routes set, and authority granted and run on.
      await t.loop.advance(5 * 60_000);

      const record = t.world.plant.record;
      expect(record.some((r) => r.type === 'trainPlaced')).toBe(true);
      expect(record.some((r) => r.type === 'trainEntered')).toBe(true);
      expect(record.filter((r) => r.type === 'incident')).toEqual([]);

      expect([...t.plantSide.delivered].sort()).toEqual([...PLANT_TYPES].sort());
      expect([...t.nodeSide.delivered].sort()).toEqual([...CONTROL_TYPES].sort());
    } finally {
      await t.shutdown();
    }
    // Five minutes of the railway: about 2 s alone, and more beside the rehearsed tests' runs.
  }, 30_000);

  it("a node without a timetable hosts no dispatcher, and the plant's member wakes none", () => {
    const scheduler = new ManualScheduler();
    const world = createWorld({ layout: plan.layout, scheduler, random: seededRandom(1) });
    const config: RailwayConfig = {
      layout: plan.layout,
      holdMs: checkTrainParts(world.plant, {}),
    };
    const network = inMemoryNetwork({ scheduler, latencyMs: 1 });
    const store = inMemoryShardStore({ clock: () => scheduler.now() });
    const join = (name: string) =>
      joinCluster(createActorSystem({ name, scheduler, logger: silentLogger }), {
        ...FAST,
        name: 'signal-box',
        transport: network.transport(name),
        seeds: [PLANT_MEMBER],
        shards: store,
      });
    const plantMember = plantMemberSetup({ cluster: join(PLANT_MEMBER), world, config });
    const node = nodeSetup({
      cluster: join('node-1'),
      node: 'node-1',
      persistence: inMemoryPersistence({ clock: () => scheduler.now() }),
      startsAt: () => null,
      config,
    });
    expect(plantMember.dispatcher).toBeNull();
    expect(node.dispatchers).toBeUndefined();
    expect(node.hosted).toEqual(['area', 'train']);
    expect(node.types.map((type) => type.type)).toEqual(['field', 'cab', 'radio', 'area', 'train']);
    // Starting a world without a timetable does nothing, once.
    world.startTimetable(0);
    expect(world.timetableStartsAt()).toBeNull();
    plantMember.stop();
    world.stop();
  });
});

describe('the world', () => {
  it('refuses a timetable on another layout', () => {
    const scheduler = new ManualScheduler();
    const other = createWorld({ layout: plan.layout, scheduler, random: seededRandom(1) });
    other.stop();
    expect(() =>
      createWorld({
        layout: { ...plan.layout, id: 'elsewhere' },
        scheduler,
        random: seededRandom(1),
        timetable: plan,
      }),
    ).toThrow(RangeError);
  });

  it('starts its timetable once, telling each listener, and a removed one no more', () => {
    const scheduler = new ManualScheduler();
    const world = createWorld({
      layout: plan.layout,
      scheduler,
      random: seededRandom(1),
      timetable: plan,
    });
    const started: number[] = [];
    const placed: string[] = [];
    const kept = world.onTimetableStarted((at) => started.push(at));
    world.onTimetableStarted((at) => started.push(at))();
    world.onTrainPlaced((train) => placed.push(train));
    world.startTimetable(1_000);
    expect(world.timetableStartsAt()).toBe(1_000);
    expect(started).toEqual([1_000]);
    // Trains that start standing at a signal are placed at once, and on the railway a tick later.
    expect(placed.length).toBeGreaterThan(0);
    scheduler.advanceTo(200);
    expect(placed.sort()).toEqual(Object.keys(world.plant.snapshot().trains).sort());
    expect(() => {
      world.startTimetable(2_000);
    }).toThrow('started already');
    kept();
    world.stop();
  });
});
