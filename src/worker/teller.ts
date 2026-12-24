// What a run's log tells from what the railway recorded, read on from where it was last read: the
// faults and incidents in the plant's record, and what moved from node to node. A live run and a
// watched one both keep one.
import type { Layout } from '../layout/index.js';
import type { Incident, Plant } from '../plant/index.js';
import { recordLine, type Line } from './lines.js';
import type { Holders } from './record.js';

export interface TellerOptions {
  readonly layout: Layout;
  readonly plant: Plant;
  /** Whether the railway has a dispatcher to tell of. */
  readonly dispatcher: boolean;
  /** Whether the railway runs on past an incident, as a real one does. Default false. */
  readonly runsOn?: boolean;
  /** Railway time at a time on the plant's clock. */
  readonly railwayAt: (at: number) => number;
  /** Logs a line, at a railway time, or now. */
  readonly log: (line: Line, at?: number) => void;
}

export interface Teller {
  /** Every incident read so far, at railway time. */
  readonly incidents: readonly (Incident & { readonly at: number })[];
  /** Gives a train its headcode, for the lines that name it. */
  name(train: string, headcode: string): void;
  /**
   * Reads the plant's record on, and logs the faults it started and cleared, at the moment it did,
   * and each incident, which should never happen. Says whether there were any new incidents.
   */
  readRecord(): boolean;
  /**
   * Notes the node each area and the dispatcher runs on, and logs each that changed, if `tell`.
   * Until a node has gone, the cluster is only placing what it runs as its nodes join, which isn't
   * failover, and the log doesn't tell it.
   */
  failovers(holders: Holders, tell: boolean): void;
}

export function createTeller(options: TellerOptions): Teller {
  const { layout, plant, railwayAt, log } = options;
  const headcodes = new Map<string, string>();
  const incidents: (Incident & { readonly at: number })[] = [];
  /** The node each area, by id, and the dispatcher last ran on, once each has run on one. */
  const held = new Map<string, string | null>();
  let read = 0;
  return {
    incidents,
    name(train, headcode) {
      headcodes.set(train, headcode);
    },
    readRecord() {
      const { record } = plant;
      let found = false;
      for (; read < record.length; read += 1) {
        const entry = record[read];
        if (entry === undefined) continue;
        const line = recordLine(entry, (train) => headcodes.get(train) ?? train);
        if (line !== null) {
          log(line, railwayAt(entry.at));
          continue;
        }
        if (entry.type !== 'incident') continue;
        const { at, ...rest } = entry;
        // The incident without its time on the plant's clock: the log and the view give railway time.
        const incident: Incident = rest;
        const railway = railwayAt(at);
        incidents.push({ ...incident, at: railway });
        log(
          { kind: 'incident', incident, ...(options.runsOn === true ? { ranOn: true } : {}) },
          railway,
        );
        found = true;
      }
      return found;
    },
    failovers(holders, tell) {
      const now: readonly (readonly ['area' | 'dispatcher', string, string | null])[] = [
        ...layout.areas.map((a) => ['area', a.id, holders.areas[a.id] ?? null] as const),
        ...(options.dispatcher ? [['dispatcher', 'dispatcher', holders.dispatcher] as const] : []),
      ];
      for (const [entity, id, to] of now) {
        const from = held.get(id);
        if (from === to || (from === undefined && to === null)) continue;
        held.set(id, to);
        if (from !== undefined && tell) log({ kind: 'failover', entity, id, from, to });
      }
    },
  };
}
