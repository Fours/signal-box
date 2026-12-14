// Backstage over the worker's boundary, in Node: the page's client, over the protocol, gives the
// frames of a source attached to the same system at the same moment, coalesced a pace at a time
// as Troupe's 0058 has it, and the same answers. It follows
// its system by name, so a killed node says it's dead and one started again, or a fresh run, sends
// a new hello. It finds each entity's actor, for the panel to select. And Backstage only watches:
// a run inspected and asked about all the way gives the same plant record as one that isn't.
import { backstage, coalesceFrames, type Frame } from '@kylewillett/troupe/backstage';
import type { FromWorker, PanelView, ScriptEntry } from 'signal-box';
import { describe, expect, it } from 'vitest';
import { liveSetup, plan } from '../../../test/worker/helpers.ts';
import { entityOf, workerBackstage, type WorkerBackstage } from './backstage-client.ts';

/** A live run whose Backstage messages go to a page's clients, and whose views are kept. */
function setup() {
  const posted: FromWorker[] = [];
  const views: PanelView[] = [];
  const kinds: string[] = [];
  // Made below, once the run can be handed the requests.
  const page: { hub: WorkerBackstage | null } = { hub: null };
  const s = liveSetup({
    post: (message: FromWorker) => {
      posted.push(message);
      if (message.type === 'view') views.push(message.view);
      if (message.type === 'backstage') {
        kinds.push(message.frame.type);
        page.hub?.receive(message.frame);
      }
    },
  });
  const hub = workerBackstage((request) => {
    s.run.receive({ type: 'backstage', request });
  });
  page.hub = hub;
  const command = (c: Extract<Parameters<typeof s.run.receive>[0], { type: 'command' }>) => {
    s.run.receive(c);
  };
  const log = () => posted.flatMap((m) => (m.type === 'log' ? m.entries : []));
  return { ...s, hub, views, kinds, command, log };
}

const round = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const areas = plan.layout.areas.map((a) => a.id);

describe("the page's Backstage, over the worker", { timeout: 120_000 }, () => {
  it("gives the source's frames, coalesced a pace at a time, and the same answers", async () => {
    const s = setup();
    s.run.start({ seed: 2, speed: 64 });
    await s.paceUntil(30_000, [16]);

    const client = s.hub.client('node-2');
    const viaWorker: Frame[] = [];
    const end = client.connect((frame) => viaWorker.push(frame));
    const source = backstage(s.current().network.node('node-2').system);
    const direct: Frame[] = [];
    source.connect((frame) => direct.push(frame));
    expect(viaWorker.map((f) => f.type)).toEqual(['hello']);

    // Each pace's frames go at its end, thinned as one batch: the source's, coalesced the same.
    const coalesce = coalesceFrames();
    const expected = coalesce(direct.splice(0));
    while (s.virtual() < 120_000) {
      await s.pace(16);
      expected.push(...coalesce(direct.splice(0)));
    }
    expect(viaWorker.length).toBeGreaterThan(100);
    expect(viaWorker.some((f) => f.type === 'event' && f.event.type === 'delivered')).toBe(true);
    expect(viaWorker.some((f) => f.type === 'omitted')).toBe(true);
    expect(round(viaWorker)).toStrictEqual(round(expected));

    // Every kind of request, and one that fails, answered as the source answers it.
    const hello = viaWorker[0];
    if (hello?.type !== 'hello') throw new Error('No hello');
    const area = hello.actors.find((a) => entityOf(a.path)?.kind === 'area');
    if (area === undefined) throw new Error('node-2 runs no area');
    const requests = [
      { type: 'state', path: area.path },
      { type: 'timeline', path: area.path, fromSeq: 1, limit: 20 },
      { type: 'stateAt', path: area.path, seq: 3 },
      { type: 'state', path: '/user/nobody' },
    ] as const;
    for (const request of requests) {
      const [mine, theirs] = await Promise.all([client.request(request), source.request(request)]);
      expect(round(mine)).toStrictEqual(round(theirs));
      if (request.path === area.path) expect(mine.ok).toBe(true);
    }

    // Disconnected, nothing more crosses, and the worker detaches.
    end();
    const had = viaWorker.length;
    await s.paceUntil(130_000, [16]);
    expect(viaWorker).toHaveLength(had);
    const after = await client.request({ type: 'state', path: area.path });
    expect(after).toMatchObject({ ok: false, error: { name: 'ClosedError' } });
    end();
    source.close();
  });

  it('says a killed node is dead, and starts over when it starts again', async () => {
    const s = setup();
    s.run.start({ seed: 3, speed: 64 });
    await s.paceUntil(30_000, [16]);
    const client = s.hub.client('node-1');
    const frames: Frame[] = [];
    const changes: string[] = [];
    s.hub.subscribe(() => changes.push(client.dead() ? 'dead' : 'alive'));
    client.connect((frame) => frames.push(frame));
    expect(client.greeted()).toBe(true);
    expect(client.dead()).toBe(false);

    s.command({ type: 'command', command: { type: 'killNode', node: 'node-1' } });
    await s.pace(16);
    expect(client.dead()).toBe(true);
    expect(client.greeted()).toBe(false);
    expect(s.kinds).toContain('dead');
    const dead = await client.request({ type: 'state', path: '/system' });
    expect(dead).toEqual({
      ok: false,
      error: { name: 'ClosedError', message: 'node-1 is not running' },
    });
    // Dead, it stays dead, said once.
    await s.paceUntil(45_000, [16]);
    expect(s.kinds.filter((k) => k === 'dead')).toHaveLength(1);

    s.command({ type: 'command', command: { type: 'startNode', node: 'node-1' } });
    await s.pace(16);
    expect(client.dead()).toBe(false);
    const hellos = frames.filter((f) => f.type === 'hello');
    expect(hellos).toHaveLength(2);
    // The same name, a new start: a new uid in the cluster.
    expect(hellos[1]?.system).toBe('node-1');
    expect(hellos[1]?.cluster?.uid).not.toBe(hellos[0]?.cluster?.uid);
    expect(changes).toContain('dead');
    expect(changes.at(-1)).toBe('alive');

    // A fresh run: the same name, a new system, a new hello.
    s.run.receive({ type: 'start', seed: 4, speed: 64 });
    expect(frames.filter((f) => f.type === 'hello')).toHaveLength(3);
  });

  it("finds each entity's actor on the node that holds it", async () => {
    const s = setup();
    s.run.start({ seed: 1, speed: 64 });
    await s.paceUntil(120_000, [16]);
    const clients = ['node-1', 'node-2', 'node-3'].map((node) => {
      const client = s.hub.client(node);
      client.connect(() => undefined);
      return client;
    });
    await s.pace(16);
    const view = s.views.at(-1);
    if (view === undefined) throw new Error('No view');
    for (const area of areas) {
      const node = view.areas[area]?.node;
      for (const client of clients) {
        const path = client.entityPath('area', area);
        if (client.system === node) {
          expect(path).toMatch(new RegExp(`^/system/sharding/area/\\d+/${area}$`));
          expect(entityOf(path ?? '')).toEqual({ kind: 'area', id: area });
        } else {
          expect(path).toBeUndefined();
        }
      }
    }
    const train = view.trains.find((t) => t.node !== null);
    if (train === undefined) throw new Error('No train running');
    const holder = clients.find((c) => c.system === train.node);
    expect(holder?.entityPath('train', train.id)).toMatch(/^\/system\/sharding\/train\//);
  });

  it("refuses what it can't do, in the log", async () => {
    const s = setup();
    // No run yet: nothing to inspect.
    s.hub.client('node-1').connect(() => undefined);
    s.run.start({ seed: 1, speed: 64 });
    s.hub.client('node-9').connect(() => undefined);
    await s.pace(16);
    const ignored = s.log().flatMap((e) => (e.kind === 'ignored' ? [e.why] : []));
    expect(ignored).toEqual([
      'There is no system node-1 to inspect',
      'There is no system node-9 to inspect',
    ]);
  });
});

describe('entityOf', () => {
  it("reads an entity's kind and id from its actor's path", () => {
    expect(entityOf('/system/sharding/train/7/u1_2')).toEqual({ kind: 'train', id: 'u1_2' });
    expect(entityOf('/system/sharding/area')).toBeNull();
    expect(entityOf('/system/sharding/area/3')).toBeNull();
    expect(entityOf('/system/sharding/area/3/J/x')).toBeNull();
    expect(entityOf('/user/area/3/J')).toBeNull();
  });
});

describe('Backstage only watches', { timeout: 180_000 }, () => {
  const script: ScriptEntry[] = [
    { at: 200_000, command: { type: 'killNode', node: 'node-2' } },
    { at: 320_000, command: { type: 'startNode', node: 'node-2' } },
  ];

  /** The plant's record of a run, inspected throughout or not at all. */
  async function recordOf(inspect: boolean) {
    const s = setup();
    s.run.start({ seed: 6, speed: 64, script });
    let end = (): void => undefined;
    let paces = 0;
    const asked: Promise<unknown>[] = [];
    while (s.virtual() < 450_000) {
      if (inspect && paces % 100 === 0) {
        // Switch system every 100 paces, asking about everything on the way.
        end();
        const client = s.hub.client(
          ['node-1', 'node-2', 'node-3', 'plant'][(paces / 100) % 4] ?? '',
        );
        end = client.connect((frame) => {
          if (frame.type !== 'hello') return;
          for (const actor of frame.actors) {
            asked.push(client.request({ type: 'state', path: actor.path }));
            if (actor.persistenceId !== undefined) {
              asked.push(
                client.request({ type: 'timeline', path: actor.path, fromSeq: 1, limit: 50 }),
              );
            }
          }
        });
      }
      await s.pace(16);
      paces += 1;
    }
    await Promise.all(asked);
    if (inspect) expect(asked.length).toBeGreaterThan(20);
    return round(s.current().network.plant.record);
  }

  it('gives the same plant record with Backstage attached as without', async () => {
    const watched = await recordOf(true);
    const unwatched = await recordOf(false);
    expect(watched.length).toBeGreaterThan(100);
    expect(watched).toStrictEqual(unwatched);
  });
});
