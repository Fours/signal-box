// The outcome of milestone 2 (its T9): network-hour on three nodes of a Troupe cluster, with the
// plant on a member of its own. The timetable runs to its end with the same calls as in one
// process, and every message between systems is a JSON value plus refs. Killing each node in turn
// drops its areas' signals to danger, stops its trains within their authority, and brings its
// entities back on the other two, and a node started again takes shards back. A train whose area's
// node dies runs on through the failover on the authority it holds. Every run ends with no
// incident in the plant's record (decisions 0011, 0012, 0014 and 0015).
import { isJsonValue, jsonProblem, type SystemEvent } from '@kylewillett/troupe';
import { createTestKit } from '@kylewillett/troupe/testkit';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DispatcherEvent } from '../src/dispatcher/index.js';
import { areaStreamId, type InterlockingEvent } from '../src/interlocking/index.js';
import { DEFAULT_HOLD_MS } from '../src/plant/index.js';
import {
  DEFAULT_TRAIN_HOLD_MS,
  roomOf,
  runOf,
  stoppingDistance,
  trackModel,
} from '../src/train/index.js';
import {
  callsKept,
  dispatchSetup,
  doubleClaims,
  timetable,
  watchPlant,
} from './dispatcher/helpers.js';
import { onceThrough } from '../src/timetable/index.js';
import { FAST, timetableSetup } from './sim/network-helpers.js';

const plan = onceThrough(timetable('network-hour'));
const track = trackModel(plan.layout);

/**
 * Leases long enough that a killed node's trains stand still before their computers come back,
 * about 39 s for the slowest to stop from its top speed, and short enough that they come back
 * within the authority's 60 s. A computer that came back later would find its area had let the
 * authority lapse and forgotten the train, and a train standing off a berth would have to register
 * again on its approach.
 */
const SLOW_LEASES = { ...FAST, leases: { ttlMs: 45_000, renewMs: 5_000, marginMs: 5_000 } };

/** Leases longer than a train's authority, so a killed node's computers come back too late. */
const LONG_LEASES = { ...FAST, leases: { ttlMs: 90_000, renewMs: 5_000, marginMs: 5_000 } };

/** The calls the dispatcher saw, as `<working>@<signal>`, sorted. */
const callsOf = (events: readonly DispatcherEvent[]): string[] =>
  events.flatMap((e) => (e.type === 'called' ? [`${e.working}@${e.signal}`] : [])).sort();

/** The message with every ref in it replaced by a plain marker, so what's left must be JSON. */
function withoutRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutRefs);
  if (value !== null && typeof value === 'object') {
    if (typeof (value as { tell?: unknown }).tell === 'function') return { $ref: 'ref' };
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutRefs(v)]));
  }
  return value;
}

/** An entity's own path, on whichever member it runs: `/system/sharding/<type>/<shard>/<id>`. */
const ENTITY = /^\/system\/sharding\/([a-z]+)\/\d+\/[^/]+$/;

type Setup = Awaited<ReturnType<typeof timetableSetup>>;

/** The calls network-hour makes in one process, on the test kit, to hold the cluster's runs to. */
let oneProcess: string[];

beforeAll(async () => {
  const kit = createTestKit({ seed: 1 });
  const t = dispatchSetup(kit, plan);
  await t.runToEnd();
  oneProcess = callsOf(await t.journal());
  expect(t.plant.record.filter((r) => r.type === 'incident')).toEqual([]);
  await kit.shutdown();
}, 120_000);

/**
 * Runs the timetable on to its end, and checks it ended as in one process: every call made and
 * kept, no claim doubled, no single line faced both ways, and no incident.
 */
async function expectEndsWell(t: Setup, watch: ReturnType<typeof watchPlant>): Promise<number> {
  const endedAt = await t.runToEnd();
  watch.done();
  const journal = (await t.stored()).map((e) => e.event);
  expect(callsOf(journal)).toEqual(oneProcess);
  expect(callsKept(plan, watch.stands, t.startsAt)).toEqual([]);
  expect(watch.bothWays).toEqual([]);
  expect(doubleClaims(journal)).toEqual([]);
  expect(t.incidents()).toEqual([]);
  return endedAt;
}

describe('network-hour on three nodes', () => {
  it('runs to its end with the same calls as in one process, JSON plus refs between systems', async () => {
    const t = await timetableSetup(plan);
    try {
      // Every message delivered to an entity, checked as it arrives: by type, which systems it
      // was delivered on, and any that isn't JSON plus refs.
      const delivered = new Map<string, Set<string>>();
      const notJson: unknown[] = [];
      const systems = [
        ['plant', t.net.plantMember.system] as const,
        ...t.net.names.map((name) => [name, t.net.node(name).system] as const),
      ];
      for (const [name, system] of systems) {
        system.events.subscribe(
          (event: SystemEvent) => {
            if (event.type !== 'delivered') return;
            const type = ENTITY.exec(event.path)?.[1];
            if (type === undefined) return;
            const on = delivered.get(type) ?? new Set();
            delivered.set(type, on.add(name === 'plant' ? 'plant' : 'node'));
            const plain = withoutRefs(event.message);
            if (jsonProblem(plain) !== undefined || !isJsonValue(plain))
              notJson.push(event.message);
          },
          { messages: true },
        );
      }
      // How long trains were on the railway, all told.
      let trainMs = 0;
      t.plant.field.onTick(() => {
        trainMs += 100 * Object.keys(t.plant.snapshot().trains).length;
      });

      const watch = watchPlant(plan, t.plant);
      const endedAt = await expectEndsWell(t, watch);
      expect(endedAt - t.startsAt).toBeGreaterThan(50 * 60_000);
      expect(endedAt - t.startsAt).toBeLessThan(75 * 60_000);

      // The plant's types live on its member, and the control system's on the nodes.
      expect(Object.fromEntries([...delivered].map(([type, on]) => [type, [...on]]))).toEqual({
        field: ['plant'],
        cab: ['plant'],
        radio: ['plant'],
        area: ['node'],
        train: ['node'],
        dispatcher: ['node'],
      });
      expect(notJson).toEqual([]);

      // Open question 7: events per area per train-hour, about 200 to 360 when T9 measured them, so
      // a snapshot every 500 events means replaying under two train-hours of an area's work.
      const trainHours = trainMs / 3_600_000;
      const perTrainHour: Record<string, number> = {};
      for (const area of plan.layout.areas) {
        const events = await t.persistence.journal.read(
          areaStreamId(plan.layout, area.id),
          1,
          1_000_000,
        );
        perTrainHour[area.id] = Math.round(events.length / trainHours);
      }
      for (const n of Object.values(perTrainHour)) expect(n).toBeLessThan(500);
    } finally {
      await t.shutdown();
    }
  }, 180_000);
});

/** Kills `node` and checks what it held fails over safely: its lamps, its trains, its entities. */
async function killAndCheck(t: Setup, node: string): Promise<void> {
  const before = await t.holders();
  const held = Object.entries(before)
    .filter(([, holder]) => holder === node)
    .map(([what]) => what);
  expect(held, `${node} held nothing to kill`).not.toEqual([]);
  const areas = new Set(held.flatMap((w) => (w.startsWith('area ') ? [w.slice(5)] : [])));
  const proceed = Object.entries(t.plant.snapshot().signals)
    .filter(([id, s]) => s.lamp !== 'danger' && areas.has(t.net.layout.signalAreas[id] ?? ''))
    .map(([id]) => id);
  const moving = held.flatMap((w) => {
    const id = w.startsWith('train ') ? w.slice(6) : '';
    return (t.plant.snapshot().trains[id]?.speed ?? 0) > 0 ? [id] : [];
  });

  const killedAt = t.scheduler.now();
  t.net.killNode(node);

  // Its areas' signals fall to danger within the plant's hold.
  await t.to(killedAt + DEFAULT_HOLD_MS + 200);
  for (const signal of proceed) expect(t.lamp(signal), signal).toBe('danger');

  // Its trains, running with no computer, brake to a stand.
  await t.loop.untilTrue(
    () =>
      moving.every((id) => {
        const train = t.plant.snapshot().trains[id];
        return train === undefined || train.speed === 0;
      }),
    { maxMs: 60_000 },
  );
  expect(t.entries('authorityOverrun')).toEqual([]);

  // Everything it held comes back on the other two, but for trains that have left meanwhile.
  await t.loop.untilTrue(
    async () => {
      const now = await t.holders();
      return held.every((what) => {
        if (!(what in now)) return true;
        const holder = now[what];
        return holder !== null && holder !== undefined && holder !== node;
      });
    },
    { maxMs: 180_000, stepMs: 1_000 },
  );
}

describe('killing nodes', () => {
  it.each([
    [
      [
        ['node-3', 12],
        ['node-1', 27],
        ['node-2', 45],
      ],
    ],
    [
      [
        ['node-3', 6],
        ['node-1', 21],
        ['node-2', 33],
      ],
    ],
  ] as [(readonly [string, number])[]][])(
    'ends the timetable with each node killed in turn and started again: %j',
    async (kills) => {
      const t = await timetableSetup(plan, { cluster: SLOW_LEASES });
      try {
        const watch = watchPlant(plan, t.plant);
        for (const [node, minute] of kills) {
          await t.to(t.startsAt + minute * 60_000);
          // From that minute on, once the node holds something to kill.
          await t.loop.untilTrue(async () => Object.values(await t.holders()).includes(node), {
            maxMs: 600_000,
            stepMs: 10_000,
          });
          const killedAt = t.scheduler.now();
          await killAndCheck(t, node);

          // Started again five minutes after the kill, it takes shards back.
          await t.to(killedAt + 5 * 60_000);
          await t.loop.until(t.net.startNode(node), { maxMs: 60_000 });
          await t.loop.untilTrue(
            async () =>
              (await t.net.store.holders('')).some(
                (h) =>
                  h.holder.startsWith(`${node}#`) && /^(area|train|dispatcher)\//.test(h.lease),
              ),
            { maxMs: 120_000, stepMs: 1_000 },
          );
          expect(t.net.node(node)).toMatchObject({ alive: true, starts: 2 });
        }
        await expectEndsWell(t, watch);
      } finally {
        await t.shutdown();
      }
    },
    180_000,
  );

  it('ends the timetable with two nodes killed for two minutes and started again', async () => {
    const t = await timetableSetup(plan);
    try {
      const watch = watchPlant(plan, t.plant);
      await t.to(t.startsAt + 20 * 60_000);
      const killedAt = t.scheduler.now();
      t.net.killNode('node-1');
      t.net.killNode('node-2');
      // The plant's member and node-3 are half the cluster, and keep it by Troupe's tie rule, so
      // everything fails over to node-3 within seconds.
      await t.to(killedAt + 30_000);
      expect(new Set(Object.values(await t.holders()))).toEqual(new Set(['node-3']));
      await t.to(killedAt + 2 * 60_000);
      await t.loop.until(t.net.startNode('node-1'), { maxMs: 60_000 });
      await t.loop.until(t.net.startNode('node-2'), { maxMs: 60_000 });
      await expectEndsWell(t, watch);
    } finally {
      await t.shutdown();
    }
  }, 180_000);

  it('ends the timetable when computers come back after their authority has lapsed', async () => {
    // Leases longer than the authority's 60 s: a killed node's computers are away long enough
    // that an area on another node lets their trains' authority lapse, and forgets them. A train
    // that braked to a stand between berths registers again on the approach of the signal ahead.
    const t = await timetableSetup(plan, { cluster: LONG_LEASES });
    try {
      const watch = watchPlant(plan, t.plant);
      // A train running, whose computer is on another node than its area.
      let node: string | undefined;
      while (node === undefined) {
        expect(await t.finished()).toBe(false);
        await t.loop.advance(1_000);
        const holders = await t.holders();
        for (const train of Object.values(t.plant.snapshot().trains)) {
          if (train.speed < 10) continue;
          const area = track.sections.get(train.steps.at(-1)?.section ?? '')?.area ?? '';
          const computer = holders[`train ${train.id}`];
          if (computer === null || computer === undefined) continue;
          if (holders[`area ${area}`] === computer) continue;
          node = computer;
          break;
        }
      }
      const killedAt = t.scheduler.now();
      t.net.killNode(node);
      await t.to(killedAt + 5 * 60_000);
      await t.loop.until(t.net.startNode(node), { maxMs: 60_000 });
      await expectEndsWell(t, watch);

      const all = (
        await Promise.all(
          plan.layout.areas.map((area) =>
            t.persistence.journal.read(areaStreamId(plan.layout, area.id), 1, 1_000_000),
          ),
        )
      )
        .flat()
        .map((e) => e.event as InterlockingEvent);
      expect(all.filter((e) => e.type === 'authorityLapsed')).not.toEqual([]);
      expect(
        all.filter((e) => e.type === 'trainRegistered' && e.sections !== undefined),
      ).not.toEqual([]);
    } finally {
      await t.shutdown();
    }
  }, 180_000);

  it('lets a train run on through its area’s failover, on the authority it holds', async () => {
    const t = await timetableSetup(plan);
    try {
      const watch = watchPlant(plan, t.plant);
      // A train at speed, with room on its authority to run through a failover and still stop,
      // whose area is on a node its computer isn't.
      let found: { train: string; area: string; node: string } | undefined;
      while (found === undefined) {
        expect(await t.finished()).toBe(false);
        await t.loop.advance(1_000);
        for (const train of Object.values(t.plant.snapshot().trains)) {
          if (train.speed < 15) continue;
          const status = await t.trainStatus(train.id);
          const head = status?.head ?? null;
          const run = status === null || head === null ? null : runOf(status.held, head);
          if (status === null || head === null || run === null) continue;
          const room = roomOf(track, run, head);
          const needs =
            stoppingDistance(train.speed, train.braking, DEFAULT_TRAIN_HOLD_MS) + train.speed * 15;
          const area = track.sections.get(head.section)?.area ?? '';
          const holder = (await t.holders())[`area ${area}`];
          if (room < needs || holder === null || holder === undefined) continue;
          if (holder === status.node) continue;
          found = { train: train.id, area, node: holder };
          break;
        }
      }

      const { train, area, node } = found;
      t.net.killNode(node);
      let slowest = Infinity;
      const watching = t.plant.field.onTick(() => {
        slowest = Math.min(slowest, t.plant.snapshot().trains[train]?.speed ?? Infinity);
      });
      // Until the area answers from another node, and a few seconds more for the train to hear it.
      await t.loop.untilTrue(
        async () => {
          const holder = (await t.holders())[`area ${area}`];
          return holder !== null && holder !== undefined && holder !== node;
        },
        { maxMs: 60_000, stepMs: 500 },
      );
      await t.loop.advance(10_000);
      watching();
      expect(slowest).toBeGreaterThan(0);

      await expectEndsWell(t, watch);
    } finally {
      await t.shutdown();
    }
  }, 180_000);
});
