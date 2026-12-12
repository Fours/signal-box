// What crosses between the page and the live run in its worker. Every message is a JSON value, so
// it crosses the worker's boundary as it is, and a run's script can be kept and played again.
import type { CabAuthority, TrainId } from '../field/index.js';
import type { RouteReply } from '../interlocking/index.js';
import type {
  Layout,
  PointsId,
  PointsPosition,
  RouteId,
  SectionId,
  SignalId,
} from '../layout/index.js';
import type { Incident } from '../plant/index.js';

/** Page to worker. */
export type ToWorker =
  /** Starts a run on a seed, replacing any run already going. */
  | { readonly type: 'start'; readonly seed: number; readonly speed: number }
  /** Sets the speed, as a multiple of real time. 0 pauses. */
  | { readonly type: 'speed'; readonly speed: number }
  | { readonly type: 'command'; readonly command: Command };

/** What a visitor can do to the railway. Each lands at a virtual time and goes in the script. */
export type Command =
  | { readonly type: 'setRoute' | 'cancelRoute'; readonly route: RouteId }
  | { readonly type: 'dispatcher'; readonly on: boolean }
  | { readonly type: 'killNode' | 'startNode'; readonly node: string }
  | { readonly type: 'cutRadio'; readonly train: TrainId; readonly cut: boolean }
  | { readonly type: 'failTrackCircuit'; readonly section: SectionId; readonly failed: boolean };

/** A command, with the time it landed: ms of the run's virtual time from its start. */
export interface ScriptEntry {
  readonly at: number;
  readonly command: Command;
}

/** Worker to page. */
export type FromWorker =
  | {
      readonly type: 'ready';
      readonly layout: Layout;
      readonly seed: number;
      readonly nodes: readonly string[];
      /** The speeds the page offers. */
      readonly speeds: readonly number[];
      /** The timetable's time 0 as a time of day, in ms after midnight, for the clock. */
      readonly dayStartsAt: number;
    }
  /** After every pace that moved anything. */
  | { readonly type: 'view'; readonly view: PanelView }
  /** What happened since the last. */
  | { readonly type: 'log'; readonly entries: readonly LogEntry[] }
  /** The run threw, and has stopped: the page says so and offers a new seed. */
  | { readonly type: 'failed'; readonly message: string };

/** One line of the log, at railway time: ms from the timetable's time 0. */
export type LogEntry = { readonly at: number } & (
  | {
      readonly kind: 'route';
      readonly request: 'setRoute' | 'cancelRoute';
      readonly route: RouteId;
      /** The area's reply, or null if it didn't answer in time. */
      readonly reply: RouteReply | null;
    }
  | { readonly kind: 'dispatcher'; readonly on: boolean }
  | { readonly kind: 'node'; readonly node: string; readonly alive: boolean }
  | { readonly kind: 'radio'; readonly train: TrainId; readonly cut: boolean }
  | { readonly kind: 'trackCircuit'; readonly section: SectionId; readonly failed: boolean }
  /** Something the page asked for that the worker couldn't do, and why. */
  | { readonly kind: 'ignored'; readonly asked: unknown; readonly why: string }
);

/** A section as the plant has it. T4 adds what the interlocking knows of it. */
export interface SectionView {
  /** Whether anything is really on it. */
  readonly occupied: boolean;
}

/** A set of points as the plant has it. */
export interface PointsView {
  readonly lying: PointsPosition | 'moving';
}

/** A signal as the plant has it. */
export interface SignalView {
  readonly lamp: 'danger' | 'proceed';
}

/** A train as the plant has it. */
export interface TrainView {
  readonly id: TrainId;
  readonly headcode: string;
  /** The sections under it, from tail to head. */
  readonly sections: readonly SectionId[];
  /** How far its head is along its head's section, in metres, in its direction. */
  readonly offset: number;
  /** Its speed, in m/s. */
  readonly speed: number;
  /** The end of authority its cab displays, or null for none, or a train driven by sight. */
  readonly authority: CabAuthority;
  readonly radioCut: boolean;
}

/** A node of the cluster. */
export interface NodeView {
  readonly name: string;
  readonly alive: boolean;
}

/**
 * What the panel draws at one moment. A plain value, so the history and milestone 4 build the same
 * shape. T1 builds the plant's part; T4 adds what the control system recorded.
 */
export interface PanelView {
  /** Railway time, ms from the timetable's time 0, or 0 before it starts. */
  readonly at: number;
  /** How fast the railway moved over the last second, as a multiple of real time. */
  readonly rate: number;
  /** The speed asked for. */
  readonly speed: number;
  /** Whether this is the run as it is now, not a moment from its history. */
  readonly live: boolean;
  readonly sections: Readonly<Record<SectionId, SectionView>>;
  readonly points: Readonly<Record<PointsId, PointsView>>;
  readonly signals: Readonly<Record<SignalId, SignalView>>;
  readonly trains: readonly TrainView[];
  readonly nodes: readonly NodeView[];
  readonly dispatcher: { readonly on: boolean };
  /** Every incident the plant has recorded, which should be none. */
  readonly incidents: readonly (Incident & { readonly at: number })[];
}
