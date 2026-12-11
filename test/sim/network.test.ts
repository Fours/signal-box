// Milestone 1's railway as a cluster in one process (T1 of milestone 2): the plant on a member of
// its own, hosting each area's field, and the area on one of three nodes. The outcome runs as it
// did on one system, every message between members is JSON plus refs, and killing the area's
// node drops its signals, stops the train short, and the area comes back on another node.
import { isJsonValue, jsonProblem } from '@kylewillett/troupe';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import { areaModel, areaStreamId, type AreaState } from '../../src/interlocking/index.js';
import { createNetwork } from '../../src/sim/index.js';
import { DEFAULT_HOLD_MS, type TrainState } from '../../src/plant/index.js';
import { builtIn, train } from '../plant/helpers.js';
import { FAST, networkSetup } from './network-helpers.js';

/** Train A, as the plant has it now. */
function trainOf(t: Awaited<ReturnType<typeof networkSetup>>): TrainState {
  const found = t.plant.snapshot().trains.A;
  if (found === undefined) throw new Error('No train A in the plant');
  return found;
}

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
const entityPath = (type: string) => new RegExp(`^/system/sharding/${type}/\\d+/[^/]+$`);

describe('the double junction on three nodes', () => {
  it('runs the outcome, with JSON plus refs between members and no incident', async () => {
    const t = await networkSetup();
    try {
      const seen = t.watch();
      const status = await t.status();
      expect(status.area).toBe('dj');
      expect(t.net.names).toContain(status.node);

      t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
      await t.to(t.scheduler.now() + 200);
      expect(await t.set('S1-S4')).toEqual({ ok: true });
      await t.to(t.scheduler.now() + 6_000);
      expect(t.lamp('S1')).toBe('proceed');
      expect(await t.set('S3-S6')).toEqual({
        ok: false,
        refusal: { reason: 'conflict', with: 'S1-S4' },
      });
      expect(await t.set('S4-J15')).toEqual({ ok: true });
      await t.to(t.scheduler.now() + 180_000);
      expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J15' }]);
      expect(await t.set('S3-S6')).toEqual({ ok: true });
      await t.to(t.scheduler.now() + 10_000);
      expect(t.lamp('S3')).toBe('proceed');
      expect(t.incidents()).toEqual([]);

      // No two conflicting routes are set at once, after any event of the journal.
      const model = areaModel(t.net.layout, 'dj');
      let state: AreaState = model.initial;
      for (const event of await t.events()) {
        state = model.onEvent(state, event);
        const set = Object.keys(state.routes);
        for (const route of set) {
          const conflicts = t.net.layout.conflicts[route] ?? [];
          expect(set.filter((other) => conflicts.includes(other))).toEqual([]);
        }
      }
      expect(Object.keys(state.routes)).toEqual(['S3-S6']);

      // The field lives on the plant's member and the area on a node, so every message between
      // them crossed between members. Each is a JSON value plus refs.
      const field = entityPath('field');
      const area = entityPath('area');
      const delivered = seen.flatMap(({ system, event }) =>
        event.type === 'delivered' && (field.test(event.path) || area.test(event.path))
          ? [{ system, to: field.test(event.path) ? 'field' : 'area', message: event.message }]
          : [],
      );
      const types = (to: string, system: string) =>
        [
          ...new Set(
            delivered
              .filter((d) => d.to === to && d.system === system)
              .map((d) => (d.message as { type: string }).type),
          ),
        ].sort();
      expect(types('field', 'plant')).toEqual(['aspect', 'subscribe', 'throw', 'tick']);
      expect(types('area', status.node ?? '')).toEqual(
        expect.arrayContaining(['indications', 'setRoute', 'status']),
      );
      expect(delivered.filter((d) => d.to === 'field' && d.system !== 'plant')).toEqual([]);
      expect(delivered.filter((d) => d.to === 'area' && d.system === 'plant')).toEqual([]);
      for (const { message } of delivered) {
        const plain = withoutRefs(message);
        expect(jsonProblem(plain)).toBeUndefined();
        expect(isJsonValue(plain)).toBe(true);
      }
    } finally {
      await t.shutdown();
    }
  }, 120_000);
});

describe('killing nodes', () => {
  it('drops the area’s signals, stops the train short, and recovers the area elsewhere', async () => {
    // Long leases, so the area takes longer to fail over than the train takes to stop: the
    // lineside driver runs on towards a signal at danger until its braking curve says stop.
    const t = await networkSetup(builtIn('double-junction'), {
      cluster: { ...FAST, leases: { ttlMs: 60_000, renewMs: 20_000, marginMs: 5_000 } },
    });
    try {
      t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
      await t.to(t.scheduler.now() + 200);
      expect(await t.set('S1-S4')).toEqual({ ok: true });
      expect(await t.set('S4-J15')).toEqual({ ok: true });
      await t.loop.untilTrue(() => t.lamp('S1') === 'proceed');
      const holder = (await t.status()).node ?? '';
      expect(t.net.names).toContain(holder);
      // Killed with the train at speed, 200 m short of S1, which stands at the end of T1.
      await t.loop.untilTrue(() => trainOf(t).offset >= 200);
      const seen = t.watch();
      const killedAt = t.scheduler.now();
      t.net.killNode(holder);
      t.net.killNode(holder); // does nothing to a dead node
      expect(t.net.node(holder)).toMatchObject({ alive: false, starts: 1 });

      // S1 drops to danger within holdMs, and the train stops short of it.
      await t.loop.untilTrue(() => t.lamp('S1') === 'danger');
      const dropped = t
        .entries('lamp')
        .filter((r) => r.signal === 'S1')
        .at(-1);
      expect((dropped?.at ?? Infinity) - killedAt).toBeLessThanOrEqual(DEFAULT_HOLD_MS + 100);
      expect(trainOf(t).speed).toBeGreaterThan(0);
      await t.loop.untilTrue(() => trainOf(t).speed === 0);
      expect(t.lamp('S1')).toBe('danger');
      expect(trainOf(t).steps.at(-1)?.section).toBe('T1');
      expect(trainOf(t).offset).toBeLessThan(400);

      // The area comes back on another node, from its journal, and S1 clears again.
      await t.loop.untilTrue(() => t.lamp('S1') === 'proceed', { maxMs: 120_000 });
      const after = await t.status();
      expect(after.node).not.toBe(holder);
      expect(t.net.names).toContain(after.node);
      expect(after.routes['S1-S4']).toEqual({ phase: 'cleared', setting: 1 });
      const recovered = seen.filter(
        ({ system, event }) =>
          system === after.node &&
          event.type === 'recovered' &&
          entityPath('area').test(event.path),
      );
      expect(recovered).toHaveLength(1);
      expect((recovered[0]?.event as { lastSeq: number }).lastSeq).toBeGreaterThan(0);

      // And the train carries on, and away at J15, with no incident.
      await t.to(t.scheduler.now() + 180_000);
      expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J15' }]);
      expect(t.incidents()).toEqual([]);
    } finally {
      await t.shutdown();
    }
  }, 120_000);

  it('rejoins a killed node started again', async () => {
    const t = await networkSetup(builtIn('double-junction'));
    try {
      t.net.killNode('node-2');
      await t.loop.untilTrue(
        () => !t.net.members().some((m) => m.address === 'node-2' && m.status === 'up'),
      );
      await t.loop.until(t.net.startNode('node-2'));
      expect(t.net.node('node-2')).toMatchObject({ alive: true, starts: 2 });
      await t.loop.untilTrue(() =>
        ['plant', ...t.net.names].every((name) => {
          const members = name === 'plant' ? t.net.members() : t.net.node(name).cluster.members();
          return (
            members
              .filter((m) => m.status === 'up' && m.reachable)
              .map((m) => m.address)
              .join() === 'node-1,node-2,node-3,plant'
          );
        }),
      );
      expect((await t.status()).area).toBe('dj');
      await expect(t.net.startNode('node-2')).rejects.toThrow('Node node-2 is alive');
      expect(() => t.net.node('node-9')).toThrow(RangeError);
      expect(() => {
        t.net.killNode('node-9');
      }).toThrow(RangeError);
    } finally {
      await t.shutdown();
    }
  }, 120_000);
});

describe('createNetwork', () => {
  const base = () => {
    const scheduler = new ManualScheduler();
    return {
      layout: builtIn('double-junction'),
      scheduler,
      random: () => seededRandom(1),
      persistence: inMemoryPersistence(),
    };
  };

  it('throws for options it cannot use, before anything starts', () => {
    for (const nodes of [[], ['node-1', 'node-1'], ['plant', 'node-1']]) {
      expect(() => createNetwork({ ...base(), nodes })).toThrow(RangeError);
    }
    expect(() => createNetwork({ ...base(), plant: { tickMs: 0 } })).toThrow(RangeError);
    expect(() => createNetwork({ ...base(), field: { cycleMs: 0 } })).toThrow(RangeError);
    expect(() => createNetwork({ ...base(), interlocking: { cycleMs: 0 } })).toThrow(RangeError);
  });

  it('runs on the nodes it is given, and gives the area its snapshots through the gate', async () => {
    const t = await networkSetup(builtIn('double-junction'), {
      nodes: ['east', 'west'],
      interlocking: { snapshotEvery: 5 },
    });
    try {
      expect(t.net.members().map((m) => m.address)).toEqual(['east', 'plant', 'west']);
      expect(['east', 'west']).toContain((await t.status()).node);
      expect(await t.set('S1-S4')).toEqual({ ok: true });
      await t.to(t.scheduler.now() + 10_000);
      const snapshot = await t.persistence.snapshots.load(areaStreamId(t.net.layout, 'dj'));
      expect(snapshot?.seq).toBeGreaterThanOrEqual(5);
    } finally {
      await t.shutdown();
    }
  }, 60_000);
});
