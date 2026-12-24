// The watched run draws a railway it doesn't pace (milestone 7, T5, decision 0032). Beside a live
// run on the same in-process network, it draws the same view at every moment, but for the rate and
// the speed. What only it does is told by the members alone: a killed node is unreachable, then
// dead, while its areas go and come back. And it works the railway, or says why it can't.
import { describe, expect, it } from 'vitest';
import type { ShardStore } from '@kylewillett/troupe/cluster';
import {
  createWatchedRun,
  type FromWorker,
  type LogEntry,
  type PanelView,
  type ToWorker,
  type WatchedRunOptions,
} from '../../src/worker/index.js';
import { liveSetup, plan } from './helpers.js';

const CAN = {
  nodes: { kill: 'npm run cluster:kill --', start: 'npm run cluster:start --' },
  backstage: { plant: 7081 },
} as const;

/** A live run on seed 5, and a watched run of its network. */
function both(options: Partial<WatchedRunOptions> = {}) {
  const live = liveSetup();
  live.run.start({ seed: 5, speed: 1 });
  const { network, persistence } = live.current();
  const posted: FromWorker[] = [];
  const watched = createWatchedRun({
    plan,
    seed: 5,
    plant: network.plant,
    persistence,
    store: network.store,
    nodes: network.names.map((name) => ({ name, address: name })),
    members: () => network.members(),
    areas: () => network.areas,
    dispatcher: () => network.dispatcher,
    startsAt: () => network.timetableStartsAt(),
    can: CAN,
    post: (message) => posted.push(message),
    ...options,
  });
  const views = (): PanelView[] => posted.flatMap((m) => (m.type === 'view' ? [m.view] : []));
  const log = (): LogEntry[] => posted.flatMap((m) => (m.type === 'log' ? m.entries : []));
  return {
    live,
    network,
    watched,
    views,
    log,
    last(): PanelView {
      const view = views().at(-1);
      if (view === undefined) throw new Error('No view posted');
      return view;
    },
    lines: <K extends LogEntry['kind']>(kind: K) =>
      log().filter((e): e is Extract<LogEntry, { kind: K }> => e.kind === kind),
    /** Moves the railway on by `ms`, a tick at a time. */
    async on(ms: number, each: () => void | Promise<void> = () => undefined) {
      for (let done = 0; done < ms; done += 100) {
        await live.pace(100);
        await each();
      }
    },
    send(message: ToWorker) {
      watched.receive(message);
    },
  };
}

/** A view as both runs should have it. A live run says how fast it's paced, which nothing else is. */
const timeless = (view: PanelView) => ({ ...view, rate: 1, speed: 1 });
/** What a view says of the plant, which a tick's view has as it is at that tick. */
const ofPlant = (view: PanelView) => ({
  at: view.at,
  trains: view.trains.map((t) => ({ ...t, node: null, emergency: undefined })),
  occupied: Object.values(view.sections).map((s) => s.occupied),
  lying: Object.values(view.points).map((p) => p.lying),
  lamps: Object.values(view.signals).map((s) => s.lamp),
});

describe('the watched run', { timeout: 60_000 }, () => {
  it('draws what a live run of the same railway does, but for the rate and the speed', async () => {
    const s = both();
    let compared = 0;
    // A node isn't up to the cluster until it's in it. The live run, which made it, says it's alive.
    await s.live.pace(100);
    while (s.network.members().filter((m) => m.status === 'up').length < 4) await s.live.pace(100);
    expect(s.live.virtual()).toBeLessThan(6_000);
    await s.on(150_000, async () => {
      const drawn = s.live.lastView();
      // The tick's own view, which waits for no journal, has the plant as it is.
      if (s.views().length > 0) expect(ofPlant(s.last())).toEqual(ofPlant(drawn));
      await s.watched.refresh();
      expect(timeless(s.last())).toEqual(timeless(drawn));
      expect(s.last()).toMatchObject({ rate: 1, speed: 1 });
      compared += 1;
    });
    expect(compared).toBe(1_500);
    // And there was something to draw: trains running, routes set, signals cleared.
    const views = s.views();
    expect(views.some((v) => v.trains.some((t) => t.speed > 0))).toBe(true);
    expect(views.some((v) => Object.values(v.signals).some((x) => x.lamp === 'proceed'))).toBe(
      true,
    );
    expect(s.last().dispatcher.on).toBe(true);
  });

  it('posts a view with every tick, once it has read the journals', async () => {
    const s = both();
    await s.on(5_000);
    const { length } = s.views();
    await s.on(5_000);
    expect(s.views().length - length).toBe(50);
    s.watched.stop();
    await s.on(1_000);
    expect(s.views().length - length).toBe(50);
  });

  it('shows a killed node unreachable, then dead, and its areas gone and back on another', async () => {
    const s = both();
    await s.on(30_000);
    const victim = s.last().areas['single']?.node as string;
    expect(victim).toMatch(/^node-\d$/);
    expect(s.lines('member')).toEqual([]);
    s.network.killNode(victim);

    const states: string[] = [];
    const homes: (string | null)[] = [];
    await s.on(40_000, () => {
      const view = s.last();
      const node = view.nodes.find((n) => n.name === victim);
      const state = node?.alive !== true ? 'dead' : node.unreachable ? 'unreachable' : 'up';
      if (states.at(-1) !== state) states.push(state);
      const home = view.areas['single']?.node ?? null;
      if (homes.at(-1) !== home) homes.push(home);
    });
    expect(states).toEqual(['up', 'unreachable', 'dead']);
    // Its own until the cluster gives it up, then no one's, then another's.
    expect(homes[0]).toBe(victim);
    expect(homes.at(-1)).toMatch(/^node-\d$/);
    expect(homes.at(-1)).not.toBe(victim);
    expect(s.lines('member').map((l) => [l.node, l.state])).toEqual([
      [victim, 'unreachable'],
      [victim, 'dead'],
    ]);
    expect(
      s
        .lines('failover')
        .filter((l) => l.id === 'single')
        .at(-1),
    ).toMatchObject({
      to: homes.at(-1),
    });

    await Promise.all([s.network.startNode(victim), s.on(20_000)]);
    expect(s.lines('member').at(-1)).toMatchObject({ node: victim, state: 'up' });
    expect(s.last().nodes).toContainEqual({ name: victim, alive: true });
  });

  it('works the railway as the page commands, and says what it cannot do', async () => {
    const s = both();
    await s.on(10_000);
    s.send({ type: 'command', command: { type: 'dispatcher', on: false } });
    s.send({ type: 'command', command: { type: 'setRoute', route: 'L_S1-L_S3' } });
    s.send({
      type: 'command',
      command: { type: 'failTrackCircuit', section: 'L_T8', failed: true },
    });
    await s.on(3_000);
    expect(s.lines('dispatcher')).toMatchObject([{ on: false }]);
    expect(s.lines('route')).toMatchObject([{ route: 'L_S1-L_S3', reply: { ok: true } }]);
    expect(s.lines('trackCircuit')).toMatchObject([{ section: 'L_T8', failed: true }]);
    expect(s.last().dispatcher.on).toBe(false);
    expect(s.last().sections['L_T8']?.failed).toBe(true);
    expect(s.last().routes['L_S1-L_S3']?.phase).not.toBe('unset');

    s.send({ type: 'command', command: { type: 'killNode', node: 'node-2' } });
    s.send({ type: 'speed', speed: 4 });
    // Nothing a page sends, which must not end the plant's process.
    s.send({ type: 'command', command: { type: 'cutRadio', train: 'constructor', cut: true } });
    s.send({ type: 'command', command: { type: 'nonsense' } as never });
    await s.on(200);
    const why = s.lines('ignored').map((l) => l.why);
    expect(why).toHaveLength(4);
    expect(why[0]).toBe(
      "The panel can't kill or start a process. Run npm run cluster:kill -- node-2",
    );
    expect(why[1]).toBe("A real cluster can't do that");
    expect(s.network.node('node-2').alive).toBe(true);
  });

  it('says in ready only what a real run can do', () => {
    const { watched } = both();
    expect(watched.ready).toMatchObject({
      seed: 5,
      nodes: ['node-1', 'node-2', 'node-3'],
      systems: ['node-1', 'node-2', 'node-3', 'plant'],
      speeds: [],
      keeps: 0,
      can: { speed: false, timeline: false, replay: false, ...CAN },
    });
    expect(watched.ready.closeUp).not.toBeNull();
  });

  it('goes on drawing the plant while the journals cannot be read, and warns once', async () => {
    let broken = false;
    const warnings: string[] = [];
    const s = both({ warn: (message) => warnings.push(message) });
    s.watched.stop();
    const { store } = s.network;
    const failing: ShardStore = {
      ...store,
      holders: (prefix) =>
        broken ? Promise.reject(new Error('no database')) : store.holders(prefix),
    };
    const posted: FromWorker[] = [];
    const again = createWatchedRun({
      plan,
      seed: 5,
      plant: s.network.plant,
      persistence: s.live.current().persistence,
      store: failing,
      nodes: [{ name: 'node-1', address: 'node-1' }],
      members: () => s.network.members(),
      areas: () => s.network.areas,
      dispatcher: () => s.network.dispatcher,
      startsAt: () => s.network.timetableStartsAt(),
      can: CAN,
      post: (message) => posted.push(message),
      warn: (message) => warnings.push(message),
    });
    await s.on(5_000);
    broken = true;
    const { length } = posted;
    await s.on(5_000);
    expect(posted.length - length).toBeGreaterThanOrEqual(50);
    expect(warnings).toEqual(["couldn't read the journals for the panel"]);
    broken = false;
    await s.on(1_000);
    broken = true;
    await s.on(1_000);
    expect(warnings).toHaveLength(2);
    again.stop();
  });
});
