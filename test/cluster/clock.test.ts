// The cluster's clock (milestone 7, T2; decisions 0003 and 0025): one epoch for every process, and a
// process whose clock is too far from the database's ends, saying why. The processes here are real
// ones, with a stand-in for the database's clock. T3 checks it against Postgres.
import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ManualScheduler } from '@kylewillett/troupe/testkit';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLOCK_APART_MS,
  CLOCK_CHECK_MS,
  clockProblem,
  clusterScheduler,
  keepClock,
  readClock,
} from '../../cluster/clock.js';

const PROCESS = fileURLToPath(new URL('./clock-process.ts', import.meta.url));
const children: ChildProcess[] = [];

/** A real process on the cluster's clock, with the database's `aheadMs` ahead of the wall clock. */
function start(aheadMs = 0): ChildProcess {
  const child = fork(PROCESS, [String(aheadMs)], { execArgv: [], silent: true });
  children.push(child);
  return child;
}

afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
});

interface Reading {
  readonly now: number;
  readonly sinceStart: number;
}

/** What a process's clocks read, less this one's, by the quickest of 20 round trips. */
async function readingsOf(child: ChildProcess): Promise<Reading> {
  const here = () => performance.timeOrigin + performance.now();
  let best = { took: Number.POSITIVE_INFINITY, now: 0, sinceStart: 0 };
  for (let i = 0; i < 20; i += 1) {
    const asked = here();
    const answer = once(child, 'message');
    child.send('now');
    const [read] = (await answer) as [Reading];
    const took = here() - asked;
    const at = asked + took / 2;
    if (took < best.took) best = { took, now: read.now - at, sinceStart: read.sinceStart - at };
  }
  return best;
}

describe('two processes started 5 s apart', () => {
  it('read clocks within 50 ms of each other, where their own are 5 s apart', async () => {
    const first = start();
    await once(first, 'message');
    await sleep(5_000);
    const second = start();
    await once(second, 'message');
    const [a, b] = [await readingsOf(first), await readingsOf(second)];
    expect(Math.abs(a.now - b.now)).toBeLessThan(50);
    expect(a.sinceStart - b.sinceStart).toBeGreaterThan(4_500);
  }, 30_000);
});

describe("a process whose clock is too far from the database's", () => {
  it.each([
    [2_000, 'behind'],
    [-2_000, 'ahead of'],
  ])(
    'exits 1 and says why, with the database %i ms ahead',
    async (aheadMs, way) => {
      const child = start(aheadMs);
      let said = '';
      child.stderr?.on('data', (chunk: Buffer) => {
        said += chunk.toString();
      });
      const [code] = (await once(child, 'close')) as [number];
      expect(code).toBe(1);
      expect(said).toMatch(new RegExp(`clock is (19|20)\\d\\d ms ${way} the database's`));
    },
    30_000,
  );
});

describe('clusterScheduler', () => {
  it('reads whole ms on the wall clock, and runs its tasks and timers', async () => {
    const scheduler = clusterScheduler();
    expect(Number.isSafeInteger(scheduler.now())).toBe(true);
    expect(Math.abs(scheduler.now() - Date.now())).toBeLessThan(1_000);
    const before = scheduler.now();
    await new Promise<void>((resolve) => {
      scheduler.runSoon(() => {
        scheduler.setTimer(resolve, 20);
      });
    });
    expect(scheduler.now()).toBeGreaterThanOrEqual(before + 19);
  });
});

describe('readClock', () => {
  /** A clock whose database answers after each of `trips` ms in turn, `aheadMs` behind it. */
  function slow(aheadMs: number, trips: number[]) {
    let now = 1_000_000;
    let asks = 0;
    return {
      now: () => now,
      asks: () => asks,
      read: () => {
        const trip = trips[asks] ?? 0;
        asks += 1;
        const theirs = now + trip / 2 - aheadMs;
        now += trip;
        return Promise.resolve(theirs);
      },
    };
  }

  it('takes the surest of its readings, and no more once one is sure', async () => {
    const t = slow(120, [400, 300, 40, 10]);
    expect(await readClock(t.now, t.read)).toEqual({ aheadMs: 120, withinMs: 20 });
    expect(t.asks()).toBe(3);
  });

  it('stops after five, however slow, and says how unsure it is', async () => {
    const t = slow(0, [400, 300, 200, 300, 400, 10]);
    expect(await readClock(t.now, t.read)).toEqual({ aheadMs: 0, withinMs: 100 });
    expect(t.asks()).toBe(5);
  });

  it("refuses a reading that isn't a time", async () => {
    await expect(
      readClock(
        () => 0,
        () => Promise.resolve(Number.NaN),
      ),
    ).rejects.toThrow(TypeError);
  });
});

describe('clockProblem', () => {
  it('finds one only past what the clock may be out by and what the reading may be', () => {
    for (const way of [1, -1]) {
      expect(clockProblem({ aheadMs: way * CLOCK_APART_MS, withinMs: 0 })).toBeNull();
      expect(clockProblem({ aheadMs: way * (CLOCK_APART_MS + 1), withinMs: 0 })).not.toBeNull();
      expect(clockProblem({ aheadMs: way * (CLOCK_APART_MS + 20), withinMs: 20 })).toBeNull();
    }
  });
});

describe('keepClock', () => {
  /** keepClock on a manual clock, with a database this test sets wrong or takes away. */
  function kept() {
    const scheduler = new ManualScheduler({ startTime: 1_000_000 });
    const database = { behindMs: 0, down: false };
    const exits: string[] = [];
    const warnings: string[] = [];
    const starting = keepClock({
      scheduler,
      readDatabase: () =>
        database.down
          ? Promise.reject(new Error('connection refused'))
          : Promise.resolve(scheduler.now() - database.behindMs),
      warn: (m) => warnings.push(m),
      exit: (m) => exits.push(m),
    });
    /** A minute on, and the check it brings made. */
    const minute = async () => {
      scheduler.advanceTo(scheduler.now() + CLOCK_CHECK_MS);
      await sleep(0);
    };
    return { database, exits, warnings, starting, minute };
  }

  it('checks again every minute, and ends the process once the clocks are apart', async () => {
    const t = kept();
    await t.starting;
    await t.minute();
    expect(t.exits).toEqual([]);
    t.database.behindMs = 300;
    await t.minute();
    expect(t.exits).toEqual([expect.stringContaining("300 ms ahead of the database's")]);
    await t.minute();
    expect(t.exits).toHaveLength(1);
  });

  it("warns when it can't reach the database, and checks again", async () => {
    const t = kept();
    await t.starting;
    t.database.down = true;
    await t.minute();
    expect(t.warnings).toEqual([expect.stringContaining('connection refused')]);
    expect(t.exits).toEqual([]);
    t.database.down = false;
    t.database.behindMs = -5_000;
    await t.minute();
    expect(t.exits).toHaveLength(1);
  });

  it('checks no more once stopped', async () => {
    const t = kept();
    const stop = await t.starting;
    stop();
    t.database.behindMs = 5_000;
    await t.minute();
    expect(t.exits).toEqual([]);
  });
});

it("a first check that can't reach the database fails, so the process never joins", async () => {
  await expect(
    keepClock({
      scheduler: new ManualScheduler(),
      readDatabase: () => Promise.reject(new Error('connection refused')),
      warn: () => undefined,
    }),
  ).rejects.toThrow('connection refused');
});
