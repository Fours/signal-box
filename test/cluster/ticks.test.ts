// How the plant's process tells whether it keeps its ticks, and how often the panel asks Postgres who
// runs what (milestone 7, T5).
import type { ShardStore } from '@kylewillett/troupe/cluster';
import type { Scheduler } from '@kylewillett/troupe';
import type { Plant } from 'signal-box';
import { describe, expect, it } from 'vitest';
import { RECENT_MS, recentStore } from '../../cluster/recent.ts';
import { watchTicks } from '../../cluster/ticks.ts';
import type { Log } from '../../cluster/log.ts';

describe('the ticks', () => {
  function watched() {
    const told: unknown[] = [];
    let tick: (at: number) => void = () => undefined;
    const plant = {
      field: {
        onTick(listener: (at: number) => void) {
          tick = listener;
          return () => {
            tick = () => undefined;
          };
        },
      },
    } as unknown as Plant;
    const log = { emit: (ev: string, fields: object) => told.push({ ev, ...fields }) };
    return {
      told,
      tick: (at: number) => {
        tick(at);
      },
      stop: watchTicks(plant, log as unknown as Log),
    };
  }

  it('are counted each minute, with those over 200 ms late', () => {
    const { told, tick, stop } = watched();
    let at = 1_000;
    tick(at);
    // 300 ms apart is 200 late, which is as late as one may be, and 301 is more.
    for (const gap of [100, 300, 301, 100, 1_100]) tick((at += gap));
    expect(told).toEqual([]);
    at = 61_000;
    tick(at);
    const worstMs = 61_000 - 2_901 - 100;
    expect(told).toEqual([{ ev: 'ticks', count: 6, late: 3, worstMs }]);
    tick(at + 100);
    stop();
    expect(told.at(-1)).toEqual({ ev: 'ticks', count: 1, late: 0, worstMs: 0 });
    tick(at + 200);
    expect(told).toHaveLength(2);
  });
});

describe('the store as the panel reads it', () => {
  it('is asked again only once what it said is old, and at once if it failed', async () => {
    let now = 0;
    let fails = false;
    const asked: string[] = [];
    const answer = <T>(what: string, value: T): Promise<T> => {
      asked.push(what);
      return fails ? Promise.reject(new Error('gone')) : Promise.resolve(value);
    };
    const store = recentStore(
      {
        holders: (prefix: string) =>
          answer(`holders ${prefix}`, [{ lease: 'area/1', holder: 'a#1' }]),
        remembered: (shard: string) => answer(`remembered ${shard}`, ['J']),
      } as unknown as ShardStore,
      { now: () => now } as unknown as Scheduler,
    );
    const read = async () => {
      await store.holders('');
      return store.remembered('area/1');
    };
    expect(await read()).toEqual(['J']);
    now = RECENT_MS - 1;
    await read();
    expect(asked).toEqual(['holders ', 'remembered area/1']);
    now = RECENT_MS;
    await read();
    expect(asked).toHaveLength(4);

    now = 2 * RECENT_MS;
    fails = true;
    await expect(read()).rejects.toThrow('gone');
    fails = false;
    expect(await read()).toEqual(['J']);
  });
});
