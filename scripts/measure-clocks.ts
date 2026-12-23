// `npm run measure:clocks`: how far apart the cluster's clocks may be before something unsafe
// happens, for the milestone 7 spec's T2 (decision 0025). Each run is the rush on the in-process
// network, with one member's clock ahead of the rest or behind them, judged by the safety
// invariants. Two parts, which share nothing, so they can run side by side:
//
//   obstruction  Something falls on L_T5 ahead of u1, running up the single line at 20 m/s, always
//                beyond the 227 m it needs to stop. The nearer L_T5 begins, the likelier the area
//                takes it for u1's own head. For each distance apart, it finds the furthest L_T5
//                can begin with u1 still striking it, and whether a limit in beyond.ts excuses it.
//   rush         The rush to its end, with a node killed partway, on clocks 10 s and an hour apart,
//                which is past what test/sim/clocks.test.ts runs.
//
// It writes docs/decisions/data/0025-t2/<part>.json. Builds first.
//
//   npm run measure:clocks -- [obstruction | rush, default both]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { silentLogger } from '@kylewillett/troupe';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import type { History, HistoryEntry, JournalEvent } from '@kylewillett/troupe/rehearsal';
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import {
  areaStreamId,
  createNetwork,
  DEFAULT_NODES,
  dispatcherStreamId,
  loadLayout,
  loadTimetable,
  manualLoop,
  offsetScheduler,
  PLANT_MEMBER,
} from 'signal-box';
import { PLANT_NOTE, safetyInvariants, type RailwayViolation } from 'signal-box/rehearsal';

const PARTS = ['obstruction', 'rush'] as const;
const asked = process.argv[2];
if (asked !== undefined && !(PARTS as readonly string[]).includes(asked)) {
  throw new RangeError(`No part ${asked}: one of ${PARTS.join(', ')}`);
}

const read = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));
const layout = loadLayout(read('../layouts/network.json'));
const rush = loadTimetable(read('../timetables/network-rush.json'), layout);
const invariants = safetyInvariants(layout);
/** What the scheduler reads as a run starts: over an hour, so no clock behind it reads below 0. */
const START = 10_000_000;

/** A seed per stream name, so every member has its own and the run repeats. */
function streamSeed(stream: string): number {
  let hash = 17;
  for (const char of stream) hash = (hash * 31 + char.charCodeAt(0)) % 2_147_483_647;
  return hash;
}

/** The rush on the network, up and started, with `member`'s clock `aheadMs` ahead of the rest. */
async function start(member: string, aheadMs: number) {
  const scheduler = new ManualScheduler({ startTime: START });
  const loop = manualLoop(scheduler, {
    turn: () => new Promise((resolve) => setImmediate(resolve)),
  });
  const persistence = inMemoryPersistence({ clock: () => scheduler.now() });
  const net = createNetwork({
    layout,
    scheduler,
    clockOf: (name) => (name === member ? offsetScheduler(scheduler, aheadMs) : scheduler),
    random: (stream) => seededRandom(streamSeed(stream)),
    persistence,
    logger: silentLogger,
    timetable: rush,
    // A tenth of Troupe's defaults, as the network's tests run.
    cluster: {
      heartbeatMs: 200,
      unreachableAfterMs: 1_000,
      downAfterMs: 1_000,
      seedTimeoutMs: 500,
      leases: { ttlMs: 2_000, renewMs: 500, marginMs: 500 },
    },
  });
  await loop.until(net.whenUp, { maxMs: 30_000 });
  const startsAt = scheduler.now();
  return {
    net,
    loop,
    /** Moves on to `ms` after the timetable's time 0. */
    to: (ms: number) => loop.advanceTo(startsAt + ms),
    /** Whether every working has ended and every train has gone. */
    async finished(): Promise<boolean> {
      const events = await persistence.journal.read(dispatcherStreamId(rush), 1, 1_000_000);
      const ended = new Set(
        events.flatMap((e) => {
          const event = e.event as { type: string; working?: string };
          return event.type === 'workingEnded' ? [event.working] : [];
        }),
      );
      return (
        [...rush.workings.keys()].every((w) => ended.has(w)) &&
        Object.keys(net.plant.snapshot().trains).length === 0
      );
    },
    /** What the safety invariants find that no limit excuses, on the plant's record and journals. */
    async judge(): Promise<RailwayViolation[]> {
      const events: JournalEvent[] = [];
      for (const area of layout.areas) {
        const stream = areaStreamId(layout, area.id);
        for (const e of await persistence.journal.read(stream, 1, 1_000_000)) {
          events.push({ persistenceId: stream, seq: e.seq, event: e.event as never });
        }
      }
      const notes: HistoryEntry[] = net.plant.record.map((r) => ({
        kind: 'worldNote',
        time: r.at,
        name: PLANT_NOTE,
        data: r as never,
      }));
      const time = net.plant.record.at(-1)?.at ?? 0;
      const history: History = [...notes, { kind: 'journal', time, events }];
      return invariants.flatMap((i) => i.check(history)).filter((v) => v.expected === undefined);
    },
    shutdown: () => loop.until(net.shutdown(), { maxMs: 120_000 }),
  };
}

/** When u1's head comes into L_T5 with nothing in its way, in ms from the timetable's time 0. */
async function reachesLT5(): Promise<number> {
  const t = await start(PLANT_MEMBER, 0);
  const from = t.net.timetableStartsAt() ?? 0;
  await t.to(160_000);
  const entered = t.net.plant.record.find(
    (r) => r.type === 'trainEntered' && r.train === 'u1' && r.section === 'L_T5',
  );
  await t.shutdown();
  if (entered === undefined) throw new Error('u1 never came into L_T5');
  return entered.at - from;
}

/** The nearest an obstruction falls ahead of u1, past the 227 m it needs to stop. */
const AHEAD_M = 235;
/** L_T5 begins this far ahead of u1 or nearer: always struck, and at any clock (0025's limits). */
const NEAREST_M = 30;
/** And no further than this, in 5 m steps: u1 runs at line speed over it all. */
const FURTHEST_M = 300;
const STEP_M = 5;

/** What becomes of u1 when something falls on L_T5 as that begins `metres` ahead of it. */
async function falls(member: string, aheadMs: number, metres: number, entersAt: number) {
  const t = await start(member, aheadMs);
  await t.to(entersAt - (metres / 20) * 1_000);
  const offset = Math.max(AHEAD_M, metres + 20) - metres;
  t.net.plant.beginFault({ kind: 'obstruction', section: 'L_T5', offset });
  await t.to(entersAt + 25_000);
  const struck = t.net.plant.record.some((r) => r.type === 'incident');
  const unexcused = (await t.judge()).length > 0;
  await t.shutdown();
  return { struck, unexcused };
}

interface Blind {
  /** The furthest L_T5 can begin with u1 still striking what falls there, to 5 m. */
  readonly blindM: number;
  /** Whether that strike is one no limit excuses, so a violation. */
  readonly violation: boolean;
}

/** How far ahead the area is blind, found by halving: further is never likelier to be the train. */
async function blindTo(member: string, aheadMs: number, entersAt: number): Promise<Blind> {
  let low = NEAREST_M / STEP_M;
  let high = FURTHEST_M / STEP_M + 1;
  let violation = false;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    const { struck, unexcused } = await falls(member, aheadMs, middle * STEP_M, entersAt);
    if (struck) {
      low = middle;
      violation = unexcused;
    } else high = middle;
  }
  return { blindM: low * STEP_M, violation };
}

/** Each way the area's clock can be ahead of what a report says: whose clock is out, and the way. */
const WAYS = [
  { member: 'node-2', what: "the area's node ahead", way: 1 },
  { member: 'node-3', what: "the train's node behind", way: -1 },
  { member: PLANT_MEMBER, what: 'the plant behind', way: -1 },
] as const;

async function obstruction() {
  const entersAt = await reachesLT5();
  const rows: (Blind & { apartMs: number; what: string; member: string })[] = [];
  const row = async (apartMs: number, what: string, member: string, aheadMs: number) => {
    const blind = await blindTo(member, aheadMs, entersAt);
    rows.push({ apartMs, what, member, ...blind });
    const how = blind.violation ? 'a violation' : 'excused';
    console.log(`${String(apartMs)} ms, ${what}: ${String(blind.blindM)} m, ${how}`);
  };
  const [area, ...others] = WAYS;
  for (const apartMs of [0, 250, 500, 750, 1_000, 2_000, 3_000, 5_000, 10_000]) {
    await row(apartMs, area.what, area.member, apartMs);
  }
  // Whichever clock is out, it's the difference that counts: the other two ways, at 1 s.
  for (const { member, what, way } of others) await row(1_000, what, member, way * 1_000);
  // And the other way about, with what the reports say ahead of the area's clock.
  await row(10_000, "the area's node behind", area.member, -10_000);
  return { aheadM: AHEAD_M, stepM: STEP_M, furthestM: FURTHEST_M, rows };
}

async function rushApart() {
  const rows = [];
  for (const apartMs of [10_000, 3_600_000]) {
    for (const member of [...DEFAULT_NODES, PLANT_MEMBER]) {
      for (const aheadMs of [apartMs, -apartMs]) {
        const t = await start(member, aheadMs);
        const after = DEFAULT_NODES.indexOf(member) + 1;
        const killed = DEFAULT_NODES[after % DEFAULT_NODES.length] ?? '';
        await t.to(90_000);
        t.net.killNode(killed);
        await t.to(150_000);
        await t.loop.until(t.net.startNode(killed));
        let now = 150_000;
        while (now < 1_200_000 && !(await t.finished())) await t.to((now += 10_000));
        const violations = (await t.judge()).map((v) => v.message);
        const finishedByMs = (await t.finished()) ? now : null;
        await t.shutdown();
        rows.push({ member, aheadMs, killed, finishedByMs, violations });
        console.log(
          `${member} ${String(aheadMs)} ms: ` +
            (finishedByMs === null ? 'not finished in 20 min' : `finished by ${String(now)} ms`) +
            `, ${String(violations.length)} violations`,
        );
      }
    }
  }
  return { rows };
}

const out = fileURLToPath(new URL('../docs/decisions/data/0025-t2/', import.meta.url));
mkdirSync(out, { recursive: true });
for (const part of PARTS) {
  if (asked !== undefined && asked !== part) continue;
  const began = performance.now();
  const measured = part === 'obstruction' ? await obstruction() : await rushApart();
  const seconds = Math.round((performance.now() - began) / 1_000);
  const command = `npm run measure:clocks -- ${part}`;
  writeFileSync(
    `${out}${part}.json`,
    `${JSON.stringify({ command, node: process.version, ...measured }, null, 2)}\n`,
  );
  console.log(`${part}: ${String(seconds)} s`);
}
