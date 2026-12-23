// A process on the cluster's clock, for clock.test.ts, run by Node as the cluster's own are. It
// checks its clock against a database's whose clock reads `argv[2]` ms ahead of the wall clock, then
// says it's up, and answers each message with what its clocks read.
import { clusterScheduler, keepClock } from '../../cluster/clock.ts';

const databaseAheadMs = Number(process.argv[2] ?? 0);
const scheduler = clusterScheduler();
await keepClock({
  scheduler,
  readDatabase: () => Promise.resolve(Date.now() + databaseAheadMs),
  warn: (message) => {
    console.warn(message);
  },
});
process.on('message', () => {
  process.send?.({ now: scheduler.now(), sinceStart: performance.now() });
});
process.send?.('up');
