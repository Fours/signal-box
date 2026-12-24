// The shard store as the panel reads it: at most every so often. A view with each of the plant's
// ticks would ask Postgres for every lease, and for what each shard remembers, dozens of queries, ten
// times a second, to show what changes when a node goes.
import type { Scheduler } from '@kylewillett/troupe';
import type { ShardStore } from '@kylewillett/troupe/cluster';

/** How old what the panel says of who runs what may be, in ms. */
export const RECENT_MS = 500;

/** `store`, whose leases, and what their shards remember, are read again once `RECENT_MS` old. */
export function recentStore(store: ShardStore, scheduler: Scheduler): ShardStore {
  let readAt = Number.NEGATIVE_INFINITY;
  let answers = new Map<string, Promise<unknown>>();
  const recent = <T>(key: string, read: () => Promise<T>): Promise<T> => {
    const from = answers;
    const had = from.get(key) as Promise<T> | undefined;
    if (had !== undefined) return had;
    const asked = read();
    from.set(key, asked);
    // One that failed is asked again next time.
    asked.catch(() => from.delete(key));
    return asked;
  };
  return {
    ...store,
    holders(prefix) {
      const now = scheduler.now();
      if (now - readAt >= RECENT_MS) {
        readAt = now;
        answers = new Map();
      }
      return recent(`holders ${prefix}`, () => store.holders(prefix));
    },
    remembered: (shard) => recent(`remembered ${shard}`, () => store.remembered(shard)),
  };
}
