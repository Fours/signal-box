// The railway as processes (milestone 7, T3), on Postgres at real time: it forms, and a train runs
// from one area into the next; what a node killed with `kill -9` held comes back on the others, and
// the node takes shards back once started again; and a node stopped with SIGTERM hands over what it
// holds without leaving a signal at danger. One railway through all of it, since a train takes a
// minute to cross an area, then judged as a rehearsed run is.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { areaStreamId, type PlantRecord, type SignalId } from 'signal-box';
import { readRailway } from '../../cluster/railway.ts';
import { TestRailway, type Entity, type Proc } from './harness.ts';

const { layout } = readRailway('network-hour');
const areaOf = new Map(layout.sections.map((s) => [s.id, s.area]));
/** How long what a killed node held may take to be back, in ms. */
const BACK_WITHIN_MS = 15_000;
/** How long a signal a leaving node's area held at proceed may be at danger, in ms. */
const DANGER_WITHIN_MS = 5_000;

let railway: TestRailway;
beforeAll(async () => {
  railway = await TestRailway.create();
});
afterAll(async () => {
  await railway.close();
});

/** The first train the record has going from a section in one area into one in another. */
function crossing(record: readonly PlantRecord[]) {
  const at = new Map<string, string | undefined>();
  for (const r of record) {
    if (r.type === 'trainPlaced') at.set(r.train, areaOf.get(r.sections.at(-1) ?? ''));
    if (r.type !== 'trainEntered') continue;
    const from = at.get(r.train);
    const to = areaOf.get(r.section);
    if (from !== to) return { train: r.train, from, to, at: r.at };
    at.set(r.train, to);
  }
  return undefined;
}

/** Each signal's lamp after every entry of the record up to `until`. */
function lampsAt(record: readonly PlantRecord[], until: number): Map<SignalId, string> {
  const lamps = new Map<SignalId, string>();
  for (const r of record) if (r.type === 'lamp' && r.at <= until) lamps.set(r.signal, r.lamp);
  return lamps;
}

/** Everything a node holds now. */
const heldBy = (node: Proc): Entity[] =>
  [...railway.held()].filter(([, on]) => on === node).map(([entity]) => entity);

const kindOf = (entity: Entity): string => entity.split('/')[0] ?? '';

/** Waits until every entity in `entities` has started on another node than `gone` since line `since`. */
async function backElsewhere(entities: readonly Entity[], gone: Proc, since: number, ms: number) {
  const backAt = (entity: Entity): number | undefined =>
    railway.said('entityStarted', since).find((l) => l['entity'] === entity && l.from !== gone.name)
      ?.at;
  await railway.waitFor(
    `${entities.join(', ')} to be back on another node than ${gone.name}`,
    () => entities.every((e) => backAt(e) !== undefined),
    ms,
  );
  return new Map(entities.map((e) => [e, backAt(e) as number]));
}

/** Waits until an area, whatever node it's on, has journaled that it started again after `from`. */
async function areaStarted(area: string, from: number): Promise<number> {
  const stream = areaStreamId(layout, area);
  for (;;) {
    const events = await railway.areaEvents(stream);
    const started = events.find((e) => e.at > from && e.event.type === 'started');
    if (started !== undefined) return started.at;
    if (Date.now() > from + 30_000) throw new Error(`Area ${area} never journaled it was back`);
    await new Promise((done) => setTimeout(done, 200));
  }
}

describe('the railway as processes', () => {
  it('forms a cluster, starts the timetable, and runs a train from one area into the next', async () => {
    await railway.start();
    const up = railway.said('up').map((l) => l.from);
    expect(up.sort()).toEqual(['node-1', 'node-2', 'node-3', 'plant']);
    const crossed = await railway.waitFor(
      'a train to cross from one area into the next',
      () => crossing(railway.record()),
      120_000,
    );
    const startsAt = Number(railway.said('timetable')[0]?.['startsAt']);
    console.log(
      `${crossed.train} went from ${String(crossed.from)} to ${String(crossed.to)} ${String((crossed.at - startsAt) / 1_000)} s in`,
    );
    const kinds = new Set([...railway.held().keys()].map(kindOf));
    expect([...kinds].sort()).toEqual(['area', 'dispatcher', 'train']);
  }, 180_000);

  it("has a killed node's areas, trains and dispatcher back within 15 s, and gives it shards again", async () => {
    // Where shards land depends on the ports, so nodes are killed one after another, each started
    // again before the next, until one of each kind has been lost.
    const wanted = new Set(['area', 'train', 'dispatcher']);
    while (wanted.size > 0) {
      const kindsOn = (node: Proc): number =>
        new Set(
          heldBy(node)
            .map(kindOf)
            .filter((k) => wanted.has(k)),
        ).size;
      const node = [...railway.nodes].sort((a, b) => kindsOn(b) - kindsOn(a))[0] as Proc;
      const lost = heldBy(node);
      expect(kindsOn(node)).toBeGreaterThan(0);

      const since = railway.lines.length;
      const killedAt = Date.now();
      await node.kill();
      const back = await backElsewhere(lost, node, since, 30_000);
      for (const entity of lost) {
        // An area is back once it answers for itself, which it journals.
        const [kind, id] = entity.split('/') as [string, string];
        if (kind === 'area') back.set(entity, await areaStarted(id, killedAt));
        wanted.delete(kind);
      }
      const took = [...back].map(([e, at]) => `${e} ${String((at - killedAt) / 1_000)} s`);
      console.log(`${node.name} killed, and back: ${took.join(', ')}`);
      for (const [entity, at] of back) {
        expect(at - killedAt, `${entity} back`).toBeLessThanOrEqual(BACK_WITHIN_MS);
      }

      const restarted = railway.lines.length;
      node.start();
      await railway.waitFor(
        `${node.name} to take shards back`,
        () => railway.said('shardAcquired', restarted, node).length > 0,
        60_000,
      );
      await settled();
    }
  }, 300_000);

  it('hands over what a stopped node holds, with no signal of its at danger for more than 5 s', async () => {
    const stopping = await railway.waitFor(
      "a node's area to hold a signal at proceed",
      () => {
        const lamps = lampsAt(railway.record(), Infinity);
        const held = railway.held();
        for (const signal of layout.signals) {
          const node = held.get(`area/${String(layout.signalAreas[signal.id])}`);
          if (lamps.get(signal.id) === 'proceed' && node !== undefined) return node;
        }
        return undefined;
      },
      180_000,
    );
    const held = heldBy(stopping);
    const areas = new Set(held.filter((e) => kindOf(e) === 'area').map((e) => e.split('/')[1]));
    const since = railway.lines.length;
    const stoppedAt = Date.now();
    const before = lampsAt(railway.record(), stoppedAt);
    expect(await stopping.stop(), stopping.stderr).toBe(0);
    const goneAt = Date.now();
    const back = await backElsewhere(held, stopping, since, 30_000);
    const longest = Math.max(...[...back.values()].map((at) => at - stoppedAt));

    // Long enough for a signal that went to danger as the node left to have come back, or not.
    await railway.waitFor(
      'the railway to run on for 10 s',
      () => Date.now() > goneAt + 10_000,
      15_000,
    );
    const record = railway.record();
    const told: string[] = [];
    const watched = layout.signals.filter(
      (s) => areas.has(layout.signalAreas[s.id] ?? '') && before.get(s.id) === 'proceed',
    );
    expect(watched.length).toBeGreaterThan(0);
    for (const { id } of watched) {
      const lamps = record.filter(
        (r): r is Extract<PlantRecord, { type: 'lamp' }> =>
          r.type === 'lamp' && r.signal === id && r.at > stoppedAt,
      );
      const i = lamps.findIndex((r) => r.lamp === 'danger');
      const danger = lamps[i];
      if (danger === undefined || danger.at > goneAt + 5_000) {
        told.push(`${id} never at danger`);
        continue;
      }
      // A train that has passed its signal puts it to danger, as it should.
      const beyond = new Set(
        layout.routeTable.filter((r) => r.entrance === id).map((r) => r.steps[0]?.section),
      );
      const passed = record.some(
        (r) =>
          r.type === 'trainEntered' &&
          beyond.has(r.section) &&
          r.at > stoppedAt - 1_000 &&
          r.at <= danger.at,
      );
      if (passed) {
        told.push(`${id} passed by a train`);
        continue;
      }
      // The next in the record, not the next tick: an area that starts again puts its signals to
      // danger until it has read its journal, which can be there and back within one.
      const again = lamps.slice(i + 1).find((r) => r.lamp !== 'danger');
      expect(
        again,
        `${id}, at danger from ${String(danger.at - stoppedAt)} ms, cleared again`,
      ).toBeDefined();
      const ms = (again?.at ?? Infinity) - danger.at;
      told.push(`${id} at danger for ${String(ms / 1_000)} s`);
      expect(ms, `${id} at danger`).toBeLessThanOrEqual(DANGER_WITHIN_MS);
    }
    console.log(
      `${stopping.name} left in ${String((goneAt - stoppedAt) / 1_000)} s, all it held elsewhere within ${String(longest / 1_000)} s; ${told.join(', ')}`,
    );
  }, 260_000);

  it('is a run the judge passes, and fails with two trains put in one section', async () => {
    const passed = await railway.judge();
    expect(passed.text).toContain('is safe');
    expect(passed.code).toBe(0);
    expect(railway.record().filter((r) => r.type === 'incident')).toEqual([]);

    // A train put into the section another has just entered.
    const record = [...railway.record()];
    const i = record.findLastIndex((r) => r.type === 'trainEntered');
    const entered = record[i] as Extract<PlantRecord, { type: 'trainEntered' }>;
    const other = record.find((r) => r.type === 'trainPlaced' && r.train !== entered.train);
    if (other?.type !== 'trainPlaced') throw new Error('Only one train ran');
    record.splice(i + 1, 0, { ...entered, train: other.train });
    const failed = await railway.judge(record);
    expect(failed.text).toContain('noCollision');
    expect(failed.code).toBe(1);
  }, 60_000);

  it('logs no actor that failed, and no two of one area writing at once', () => {
    expect(railway.said('failed')).toEqual([]);
    expect(railway.lines.filter((l) => JSON.stringify(l).includes('JournalConflict'))).toEqual([]);
  });
});

/** Waits until nothing has moved between nodes for 5 s: the shards are where they'll stay. */
async function settled(): Promise<void> {
  const moves = () => railway.said('shardAcquired').length + railway.said('shardReleased').length;
  let seen = moves();
  let quietFrom = Date.now();
  await railway.waitFor(
    'the shards to settle',
    () => {
      if (moves() !== seen) {
        seen = moves();
        quietFrom = Date.now();
      }
      return Date.now() - quietFrom > 5_000;
    },
    60_000,
  );
}
