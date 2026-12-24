// How the page reaches its railway: the worker that runs one (worker-connection.ts), or the plant's
// process of a real cluster (site/cluster/server-connection.ts). Both speak the worker's protocol,
// so the app is the same on either, and shows what the run's `ready` says it can do.
import type { FromWorker, ToWorker } from 'signal-box';

/** What the page hears from its railway. */
export interface Heard {
  message(message: FromWorker): void;
  /** The railway can't be reached, or can again. What the page has stays as it was. */
  lost(lost: boolean): void;
  /** Something the page sent never got there. */
  unsent(): void;
}

export interface Connection {
  send(message: ToWorker): void;
  close(): void;
}

export type Connect = (heard: Heard) => Connection;
