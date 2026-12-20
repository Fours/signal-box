// The timeline's history: the last hour of the run, kept so the panel can draw any moment in it
// (milestone 3, "The timeline", and decision 0017). It keeps each train as sampled every second,
// a checkpoint every minute of the plant's discrete state and of every journal's fold, and the
// shard store's holders and the nodes whenever they change. A view at a moment is the plant's
// record replayed from the checkpoint before it, the trains as last sampled, each journal folded
// on from the checkpoint with its own fold, and the holders then, drawn by the live view's own
// `buildView`, so the two can't drift.
import type { Incident, Plant } from '../plant/index.js';
import type { Layout } from '../layout/index.js';
import type { NodeView, PanelView } from './protocol.js';
import {
  initialDiscrete,
  replayPlant,
  trainsPicture,
  type Folds,
  type Holders,
  type PlantDiscrete,
  type RecordParts,
  type RecordReader,
  type TrainPicture,
} from './record.js';
import { buildView } from './view.js';

/** How much of the run the history keeps, in ms of virtual time, unless told otherwise: an hour. */
export const HISTORY_MS = 3_600_000;
/** How often the trains are sampled, in ms of virtual time. */
export const SAMPLE_MS = 1_000;
/** How often the history checkpoints the plant and the journals, in ms of virtual time. */
export const CHECKPOINT_MS = 60_000;

/** The trains as they were at a moment. */
interface Sample {
  readonly at: number;
  readonly trains: readonly TrainPicture[];
}

/** Everything the history folds on from. */
interface Checkpoint {
  readonly at: number;
  readonly plant: PlantDiscrete;
  /** How many entries of the plant's record `plant` includes. */
  readonly index: number;
  readonly folds: Folds;
}

/** Who ran what, and which nodes were alive, from a moment on. */
interface Placing {
  readonly at: number;
  readonly holders: Holders;
  readonly nodes: readonly NodeView[];
}

export interface HistoryOptions {
  readonly layout: Layout;
  readonly plant: Plant;
  /** The run's reader, whose folds the history checkpoints and folds on from. */
  readonly reader: RecordReader;
  /** The nodes, all alive, as the run starts. */
  readonly nodes: readonly string[];
  /** How much to keep, in ms of virtual time. Default `HISTORY_MS`. */
  readonly keepMs?: number;
}

/** What a view from history says beside the record: its railway time, and the incidents then. */
export interface PastContext {
  /** Railway time at a time on the run's clock. */
  readonly railwayAt: (at: number) => number;
  /** Every incident so far, at railway time. */
  readonly incidents: readonly (Incident & { readonly at: number })[];
}

export interface History {
  /** Samples the trains, at a time on the run's clock. */
  sample(at: number): void;
  /**
   * Keeps what a live view was just built from, at a time on the run's clock: the holders and
   * nodes if they changed, and a checkpoint if one is due.
   */
  keep(at: number, parts: RecordParts, nodes: readonly NodeView[]): void;
  /**
   * Keeps a node killed or started, at the moment it was, before the next live view reads the
   * holders: whatever ran on a dead node runs nowhere from then.
   */
  nodes(at: number, nodes: readonly NodeView[]): void;
  /** The span kept, on the run's clock: the first and last samples, or null before the first. */
  span(): { readonly from: number; readonly to: number } | null;
  /**
   * The view at `at` on the run's clock, held to the span kept, or null before the first sample.
   * Reads the journals and changes nothing in the run.
   */
  viewAt(at: number, context: PastContext): Promise<PanelView | null>;
  /** How much is kept, for measuring. */
  size(): { readonly samples: number; readonly checkpoints: number; readonly placings: number };
}

/** The index of the last item at or before `at` in a list in time order, or -1 for none. */
function lastAtOrBefore(list: readonly { readonly at: number }[], at: number): number {
  let lo = 0;
  let hi = list.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as { at: number }).at <= at) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Drops what's before `cutoff`, but keeps the last item at or before it, to fold on from. */
function dropBefore(list: { readonly at: number }[], cutoff: number): void {
  const keepFrom = lastAtOrBefore(list, cutoff);
  if (keepFrom > 0) list.splice(0, keepFrom);
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * A history of a run, from its start, with a first checkpoint of the railway as it starts.
 * @throws RangeError if `keepMs` isn't a positive number of ms.
 */
export function createHistory(options: HistoryOptions): History {
  const { layout, plant, reader } = options;
  const keepMs = options.keepMs ?? HISTORY_MS;
  if (!Number.isFinite(keepMs) || keepMs <= 0) {
    throw new RangeError(`keepMs must be a positive number of ms, got ${String(keepMs)}`);
  }
  const samples: Sample[] = [];
  const checkpoints: Checkpoint[] = [
    { at: 0, plant: initialDiscrete(layout), index: 0, folds: reader.folds() },
  ];
  const placings: Placing[] = [
    {
      at: 0,
      holders: {
        areas: Object.fromEntries(layout.areas.map((a) => [a.id, null])),
        trains: {},
        dispatcher: null,
      },
      nodes: options.nodes.map((name) => ({ name, alive: true })),
    },
  ];

  const drop = (latest: number): void => {
    const cutoff = latest - keepMs;
    const firstKept = samples.findIndex((s) => s.at >= cutoff);
    if (firstKept > 0) samples.splice(0, firstKept);
    dropBefore(checkpoints, cutoff);
    dropBefore(placings, cutoff);
  };

  return {
    sample(at) {
      samples.push({ at, trains: trainsPicture(plant.snapshot()) });
      drop(at);
    },
    keep(at, parts, nodes) {
      const last = placings.at(-1);
      if (
        last === undefined ||
        !sameJson(last.holders, parts.holders) ||
        !sameJson(last.nodes, nodes)
      ) {
        placings.push({ at, holders: parts.holders, nodes });
      }
      const checkpoint = checkpoints.at(-1);
      if (checkpoint === undefined || at - checkpoint.at >= CHECKPOINT_MS) {
        const { sections, points, signals, cutRadios, failedTrackCircuits } = parts.plant;
        const { axleCounters, faults } = parts.plant;
        checkpoints.push({
          at,
          plant: {
            sections,
            points,
            signals,
            cutRadios,
            failedTrackCircuits,
            axleCounters,
            faults,
          },
          index: plant.record.length,
          folds: reader.folds(),
        });
      }
    },
    nodes(at, nodes) {
      const last = placings.at(-1) as Placing;
      const dead = new Set(nodes.filter((n) => !n.alive).map((n) => n.name));
      const alive = (node: string | null) => (node !== null && dead.has(node) ? null : node);
      const of = (record: Readonly<Record<string, string | null>>) =>
        Object.fromEntries(Object.entries(record).map(([id, node]) => [id, alive(node)]));
      const { holders } = last;
      placings.push({
        at,
        holders: {
          areas: of(holders.areas),
          trains: of(holders.trains),
          dispatcher: alive(holders.dispatcher),
        },
        nodes,
      });
    },
    span() {
      const first = samples[0];
      const last = samples.at(-1);
      return first === undefined || last === undefined ? null : { from: first.at, to: last.at };
    },
    async viewAt(asked, { railwayAt, incidents }) {
      const first = samples[0];
      const last = samples.at(-1);
      if (first === undefined || last === undefined) return null;
      const at = Math.min(Math.max(asked, first.at), last.at);
      // Taken now, so a pace that drops some meanwhile doesn't change what this view is built from.
      const sample = samples[lastAtOrBefore(samples, at)] as Sample;
      const checkpoint = checkpoints[lastAtOrBefore(checkpoints, at)] as Checkpoint;
      const placing = placings[lastAtOrBefore(placings, at)] as Placing;
      const discrete = replayPlant(checkpoint.plant, plant.record, checkpoint.index, at);
      const journals = await reader.foldTo(checkpoint.folds, at);
      const railway = railwayAt(at);
      const parts: RecordParts = {
        plant: { ...discrete, trains: sample.trains },
        ...journals,
        holders: placing.holders,
      };
      return buildView(layout, parts, {
        at: railway,
        rate: 0,
        speed: 0,
        live: false,
        nodes: placing.nodes,
        incidents: incidents.filter((i) => i.at <= railway),
      });
    },
    size() {
      return {
        samples: samples.length,
        checkpoints: checkpoints.length,
        placings: placings.length,
      };
    },
  };
}
