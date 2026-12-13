// The panel's faults through the live run (milestone 3, T6): a node killed, its areas and the
// dispatcher going down with it and failing over, with the log saying where, from the shard
// store's holders, and handed back once it's started again; two nodes killed, and everything on the third; the last node never killed; and
// a train's radio cut at a berth and between berths, which stops it until it's restored. After
// each, the railway runs on, and the plant records no incident.
import { describe, expect, it } from 'vitest';
import { LAST_NODE } from '../../src/worker/index.js';
import type { Command, LogEntry, TrainView } from '../../src/worker/index.js';
import { liveSetup } from './helpers.js';

type Setup = ReturnType<typeof liveSetup>;

const send = (s: Setup, command: Command): void => {
  s.run.receive({ type: 'command', command });
};

const lines = <K extends LogEntry['kind']>(s: Setup, kind: K) =>
  s.log().filter((e): e is Extract<LogEntry, { kind: K }> => e.kind === kind);

/** Paces until `done` holds, or fails after `ms` of virtual time. */
async function until(s: Setup, done: () => boolean, ms: number, what: string): Promise<void> {
  const by = s.virtual() + ms;
  while (!done()) {
    if (s.virtual() > by) throw new Error(`Never ${what}`);
    await s.pace(16);
  }
}

/** The railway runs on: trains still move, and the plant has recorded no incident. */
async function runsOn(s: Setup): Promise<void> {
  const from = s.lastView().at;
  await until(
    s,
    () => s.lastView().at > from + 60_000 && s.lastView().trains.some((t) => t.speed > 0),
    5 * 60_000,
    'ran on',
  );
  expect(s.lastView().incidents).toEqual([]);
}

const train = (s: Setup, headcode: string): TrainView | undefined =>
  s
    .views()
    .at(-1)
    ?.trains.find((t) => t.headcode === headcode);

describe('faults on the panel', { timeout: 60_000 }, () => {
  it('fails a killed node’s area and the dispatcher over, and logs where', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 64 });
    await s.paceUntil(5 * 60_000, [16]);
    const { areas, dispatcher } = s.lastView();
    // Seed 1 runs the single line and the dispatcher on node-2 by now, and nothing else.
    expect(areas['single']?.node).toBe('node-2');
    expect(dispatcher.node).toBe('node-2');
    expect(lines(s, 'failover')).toEqual([]);

    send(s, { type: 'killNode', node: 'node-2' });
    await s.pace(16);
    expect(s.lastView().areas['single']?.node).toBeNull();
    expect(lines(s, 'node')).toEqual([
      expect.objectContaining({ node: 'node-2', alive: false, left: ['node-1', 'node-3'] }),
    ]);
    await until(
      s,
      () => s.lastView().areas['single']?.node != null && s.lastView().dispatcher.node !== null,
      30_000,
      'failed over',
    );
    const single = s.lastView().areas['single']?.node ?? '';
    const moved = s.lastView().dispatcher.node ?? '';
    expect(['node-1', 'node-3']).toContain(single);
    expect(['node-1', 'node-3']).toContain(moved);
    const failovers = lines(s, 'failover').map(({ entity, id, from, to }) => ({
      entity,
      id,
      from,
      to,
    }));
    expect(failovers).toEqual(
      expect.arrayContaining([
        { entity: 'area', id: 'single', from: 'node-2', to: null },
        { entity: 'area', id: 'single', from: null, to: single },
        { entity: 'dispatcher', id: 'dispatcher', from: 'node-2', to: null },
        { entity: 'dispatcher', id: 'dispatcher', from: null, to: moved },
      ]),
    );
    expect(failovers).toHaveLength(4);

    // Started again, it joins, and the cluster hands what it ran back to it: told as a move.
    send(s, { type: 'startNode', node: 'node-2' });
    await runsOn(s);
    expect(lines(s, 'node').at(-1)).toEqual(
      expect.objectContaining({ node: 'node-2', alive: true }),
    );
    const back = lines(s, 'failover').slice(4);
    expect(back.length).toBeGreaterThan(0);
    for (const line of back) {
      expect(line.from).not.toBeNull();
      expect(line.to).toBe('node-2');
    }
  });

  it('runs everything on the third node with two killed, and never kills the last', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 64 });
    await s.paceUntil(5 * 60_000, [16]);
    send(s, { type: 'killNode', node: 'node-1' });
    send(s, { type: 'killNode', node: 'node-2' });
    await s.pace(16);
    expect(lines(s, 'node').at(-1)).toEqual(
      expect.objectContaining({ node: 'node-2', alive: false, left: ['node-3'] }),
    );
    // The plant's member and node-3 are half the cluster, and the plant's member its first seed.
    await until(
      s,
      () => {
        const view = s.lastView();
        return [...Object.values(view.areas).map((a) => a.node), view.dispatcher.node].every(
          (n) => n === 'node-3',
        );
      },
      30_000,
      'ran everything on node-3',
    );
    for (const area of ['junction', 'single', 'terminus']) {
      expect(lines(s, 'failover')).toContainEqual(
        expect.objectContaining({ entity: 'area', id: area, from: null, to: 'node-3' }),
      );
    }

    send(s, { type: 'killNode', node: 'node-3' });
    await s.pace(16);
    expect(s.current().network.node('node-3').alive).toBe(true);
    expect(lines(s, 'ignored').at(-1)).toEqual(
      expect.objectContaining({ why: LAST_NODE('node-3') }),
    );
    await runsOn(s);
    expect(
      s
        .current()
        .network.members()
        .find((m) => m.address === 'plant')?.status,
    ).toBe('up');
  });

  it('holds a train at a berth while its radio is cut, and starts it once restored', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 16 });
    send(s, { type: 'dispatcher', on: false });
    // With the dispatcher off, 1T01 waits at its first signal, J1, on its berth.
    await until(
      s,
      () => {
        const t = train(s, '1T01');
        return t?.speed === 0 && t.sections.join() === 'J_T1';
      },
      60_000,
      'waited at J1',
    );
    const id = train(s, '1T01')?.id ?? '';
    send(s, { type: 'cutRadio', train: id, cut: true });
    send(s, { type: 'setRoute', route: 'J_S1-J_S2' });
    await until(s, () => s.lastView().signals['J_S1']?.lamp === 'proceed', 30_000, 'cleared J1');
    const cutAt = s.lastView().at;
    await until(s, () => s.lastView().at > cutAt + 90_000, 120_000, 'waited');
    expect(train(s, '1T01')?.speed).toBe(0);
    expect(train(s, '1T01')?.sections).toEqual(['J_T1']);
    expect(lines(s, 'radio')).toEqual([
      expect.objectContaining({ train: id, headcode: '1T01', cut: true }),
    ]);

    send(s, { type: 'cutRadio', train: id, cut: false });
    await until(s, () => (train(s, '1T01')?.speed ?? 0) > 0, 60_000, 'started 1T01');
    send(s, { type: 'dispatcher', on: true });
    await runsOn(s);
  });

  it('stops a running train whose radio is cut, between berths, and starts it once restored', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 16 });
    await until(s, () => (train(s, '1T01')?.speed ?? 0) > 10, 120_000, 'ran 1T01');
    const id = train(s, '1T01')?.id ?? '';
    const end = train(s, '1T01')?.authority?.end;
    send(s, { type: 'cutRadio', train: id, cut: true });
    // It brakes to a stand before its authority runs out, with nothing to drive it: short of the
    // end of authority it had, which is several signals on.
    await until(s, () => train(s, '1T01')?.authority === null, 120_000, 'stopped 1T01');
    const stood = train(s, '1T01');
    expect(stood?.speed).toBe(0);
    expect(end).toEqual({ signal: 'L_S3' });
    expect(stood?.sections.at(-1)).toMatch(/^J_/);

    send(s, { type: 'cutRadio', train: id, cut: false });
    // Restored, it registers on the approach it stands on, and carries on.
    await until(s, () => (train(s, '1T01')?.speed ?? 0) > 0, 60_000, 'started 1T01');
    expect(train(s, '1T01')?.authority).not.toBeNull();
    await runsOn(s);
  });
});
