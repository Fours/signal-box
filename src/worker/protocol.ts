// What crosses between the page and the live run in its worker. Every message is a JSON value, so
// it crosses the worker's boundary as it is, and a run's script can be kept and played again.
import type { JsonValue } from '@kylewillett/troupe';
import type { BackstageRequest, BackstageResponse, Frame } from '@kylewillett/troupe/backstage';
import type { Aspect, CabAuthority, Detection, TrainId } from '../field/index.js';
import type {
  AreaStatus,
  ClearedWhy,
  EmergencyCause,
  Occupancy,
  Refusal,
  RouteReply,
  SuspectWhy,
} from '../interlocking/index.js';
import type {
  AreaId,
  Direction,
  Layout,
  PointsId,
  PointsPosition,
  RouteId,
  SceneTrack,
  SectionId,
  SignalId,
} from '../layout/index.js';
import type { Incident } from '../plant/index.js';

export type { BackstageRequest, BackstageResponse, Frame };

/** A railway the site has a page for, by its layout's id (milestone 6, T8). */
export type RailwayName = 'network' | 'little-railway';

/** Page to worker. */
export type ToWorker =
  /**
   * Starts a run on a seed, replacing any run already going. `railway` is the page's: the worker's
   * shell opens it on the first start, and keeps to it. Default the network.
   */
  | {
      readonly type: 'start';
      readonly seed: number;
      readonly speed: number;
      readonly railway?: RailwayName;
    }
  /** Sets the speed, as a multiple of real time. 0 pauses. */
  | { readonly type: 'speed'; readonly speed: number }
  | { readonly type: 'command'; readonly command: Command }
  /**
   * Asks for the view at a moment of the run's history, at railway time, for the timeline, held to
   * the span the worker keeps. The worker answers `past` with the same `ask`. It pauses the run,
   * if it isn't already, until `live`.
   */
  | { readonly type: 'viewAt'; readonly at: number; readonly ask: number }
  /** Back to live: the run moves again at the speed it had before the timeline paused it. */
  | { readonly type: 'live' }
  /** Backstage, for the system the page is inspecting. Never in the script: it only watches. */
  | { readonly type: 'backstage'; readonly request: BackstageWorkerRequest }
  /**
   * Replays a Rehearsal run from its line, as the hunt prints it, in place of the live run, which
   * stands still until the next `start` (decision 0020). The worker answers `replaying` as it
   * goes, then `replayed`, then serves the run's moments through `viewAt` and `past`, at railway
   * time.
   */
  | { readonly type: 'replay'; readonly line: string }
  /** Plays a recorded run, fetched from `url`, as `replay` plays a line. */
  | { readonly type: 'recorded'; readonly url: string };

/**
 * What the page's Backstage asks the worker. Each connection follows its system by name, across
 * the node dying and starting again, and across fresh runs.
 */
export type BackstageWorkerRequest =
  /**
   * Connects to a system by name, a node or the plant's member, under a number the page picks.
   * The worker answers with its `hello`, or `dead` if it isn't running.
   */
  | { readonly type: 'connect'; readonly connection: number; readonly system: string }
  /** Ends a connection. With none left on its system, the worker detaches from it. */
  | { readonly type: 'disconnect'; readonly connection: number }
  /** A Backstage request for a system, answered under `id`. */
  | {
      readonly type: 'request';
      readonly id: number;
      readonly system: string;
      readonly request: BackstageRequest;
    };

/** What the worker's Backstage sends the page. */
export type BackstageWorkerFrame =
  /** A connection's frames since the last, in order: a `hello` first, and again for a new system. */
  | { readonly type: 'frames'; readonly connection: number; readonly frames: readonly Frame[] }
  /** The connection's system isn't running: its node was killed. A new `hello` follows its start. */
  | { readonly type: 'dead'; readonly connection: number; readonly system: string }
  /** The answer to a request. */
  | { readonly type: 'answer'; readonly id: number; readonly response: BackstageResponse };

/** What a visitor can do to the railway. Each lands at a virtual time and goes in the script. */
export type Command =
  | { readonly type: 'setRoute' | 'cancelRoute'; readonly route: RouteId }
  | { readonly type: 'dispatcher'; readonly on: boolean }
  | { readonly type: 'killNode' | 'startNode'; readonly node: string }
  | { readonly type: 'cutRadio'; readonly train: TrainId; readonly cut: boolean }
  | { readonly type: 'failTrackCircuit'; readonly section: SectionId; readonly failed: boolean }
  /** A fault the panel makes on a section or a set of points (milestone 5), begun or ended. */
  | { readonly type: 'fault'; readonly fault: PanelFault; readonly on: boolean };

/**
 * The faults a visitor can make, beside a track circuit's failure and a cut radio: each lie, an
 * axle counter losing its count, and something dropped on the line. The worker says where on the
 * section an obstruction lies, and sticks detection where the points lie.
 */
export type PanelFault =
  | {
      readonly kind:
        'trackCircuitClear' | 'axleCounterClear' | 'axleCounterDisturbed' | 'obstruction';
      readonly section: SectionId;
    }
  | { readonly kind: 'detectionStuck' | 'detectionBypassed'; readonly points: PointsId };

export type PanelFaultKind = PanelFault['kind'];

/**
 * The 3D close-up's track: each area's board, sampled, and the sections the timetable calls at,
 * which have platforms (milestone 6).
 */
export interface CloseUp {
  readonly track: SceneTrack;
  readonly platforms: readonly SectionId[];
}

/**
 * What the page may ask of a run, so it shows only that. The live run can do all of it. A real
 * cluster's processes can't be paused, sped up or wound back, and nothing the page reaches can kill
 * one (decision 0032).
 */
export interface RunCan {
  /** Take a speed, a pause among them. */
  readonly speed: boolean;
  /** Answer `viewAt` from its history. */
  readonly timeline: boolean;
  /** Play a Rehearsal run in its place. */
  readonly replay: boolean;
  /** Kill and start nodes, or the commands that do, each to have the node's name put after it. */
  readonly nodes: true | { readonly kill: string; readonly start: string };
  /** Answer Backstage, or the port each of `systems` serves its own on, for those that do. */
  readonly backstage: true | Readonly<Record<string, number>>;
}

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
      /** The systems Backstage can inspect: the nodes, then the plant's member. */
      readonly systems: readonly string[];
      /** The speeds the page offers. */
      readonly speeds: readonly number[];
      /** The timetable's time 0 as a time of day, in ms after midnight, for the clock. */
      readonly dayStartsAt: number;
      /** How much of the run the timeline keeps, in ms of railway time. */
      readonly keeps: number;
      /** What the 3D close-up draws its boards from, or null if the layout has no scene block. */
      readonly closeUp: CloseUp | null;
      /** What the page may ask of the run. */
      readonly can: RunCan;
    }
  /** After every pace that moved anything. */
  | { readonly type: 'view'; readonly view: PanelView }
  /** What happened since the last. */
  | { readonly type: 'log'; readonly entries: readonly LogEntry[] }
  /** The view `viewAt` asked for, marked as not live. */
  | { readonly type: 'past'; readonly ask: number; readonly view: PanelView }
  | { readonly type: 'backstage'; readonly frame: BackstageWorkerFrame }
  /** The run threw, and has stopped: the page says so and offers a new seed. */
  | { readonly type: 'failed'; readonly message: string }
  /** How far a replay has run, in ms of simulation time, of `untilMs`. */
  | { readonly type: 'replaying'; readonly doneMs: number; readonly untilMs: number }
  /** A replay has run, or a recorded run is read: what the panel plays it with. */
  | ({ readonly type: 'replayed' } & Replayed)
  /** A line or a recorded run couldn't be played, and why. The live run is as it was. */
  | { readonly type: 'replayFailed'; readonly message: string };

/** A fault of the run's plan, or a violation, as the timeline marks it, at railway time. */
export interface ReplayMark {
  readonly at: number;
  readonly kind: 'fault' | 'cleared' | 'violation';
  readonly text: string;
}

/** The objects on the railway a violation is about. A kind with none is left out. */
export interface ViolationAbout {
  readonly sections?: readonly SectionId[];
  readonly points?: readonly PointsId[];
  readonly signals?: readonly SignalId[];
  readonly trains?: readonly TrainId[];
  readonly areas?: readonly AreaId[];
}

/** A violation a replayed run found, with what it's about, at railway time. */
export interface ReplayViolation {
  readonly invariant: string;
  readonly message: string;
  readonly at: number;
  /** When it stopped being true, if it did. */
  readonly until?: number;
  /** The objects on the railway it's about: none for one of Troupe's own invariants. */
  readonly about: ViolationAbout;
  /** Why it's a stated limit rather than a bug, if its invariant said so. */
  readonly expected?: string;
}

/**
 * Where a violation happened, for the close-up to look at: its area, and, if it's about anything on
 * the track, how many metres along a section, from the section's first end.
 */
export interface ViolationPlace {
  readonly area: AreaId;
  readonly section?: SectionId;
  readonly offset?: number;
}

/** What a replayed or recorded run is, for the panel to play it. */
export interface Replayed {
  /** The line it was run from. */
  readonly line: string;
  /** For a recorded run, its name, as the site serves it; null for a line. */
  readonly recorded: string | null;
  readonly seed: number;
  readonly mode: 'contract' | 'chaos';
  /** Its plan, as the line has it: Rehearsal's faults and the railway's own. */
  readonly plan: readonly JsonValue[];
  /**
   * The span of railway time the panel can draw: the first sample, and the last or the last
   * violation, whichever is later. Past the last sample, the panel draws it.
   */
  readonly from: number;
  readonly to: number;
  /**
   * Every violation found that isn't a stated limit, oldest first, and for a recorded run, the one
   * it was recorded for, even if the site's invariants now mark it a stated limit (its `expected`
   * says why).
   */
  readonly violations: readonly ReplayViolation[];
  /** Where the first of `violations`, which it stops at, happened, or null for none or no place. */
  readonly where: ViolationPlace | null;
  /** The violations its invariants marked as stated limits. */
  readonly expected: readonly ReplayViolation[];
  /** A mark for each fault of the plan as it began and ended, and each violation. */
  readonly marks: readonly ReplayMark[];
  /** The violation the line recorded, if it recorded one. */
  readonly recordedViolation: { readonly invariant: string; readonly message: string } | null;
  /** Whether the run found the violation its line recorded, or passed if it recorded none. */
  readonly reproduced: boolean;
  /** What happened, in Rehearsal's words. */
  readonly message: string;
  /**
   * The code the line came from, if another commit than the site's: it may not reproduce here.
   * Null when it's the same commit, or for a recorded run, which plays as it was recorded.
   */
  readonly otherCode: string | null;
}

/** One line of the log, at railway time: ms from the timetable's time 0. */
export type LogEntry = { readonly at: number } & (
  | {
      readonly kind: 'route';
      readonly request: 'setRoute' | 'cancelRoute';
      readonly route: RouteId;
      /** The area's reply, or null if it didn't answer in time. */
      readonly reply: RouteReply | null;
    }
  /**
   * A cancelled route was approach locked, since a train may have seen its signal clear: it's
   * released after `ms`, or sooner behind the train. From the area's journal.
   */
  | { readonly kind: 'approachLocked'; readonly route: RouteId; readonly ms: number }
  | { readonly kind: 'dispatcher'; readonly on: boolean }
  /**
   * The dispatcher asked for a route for a working and was refused, or had no answer in time, with
   * the refusal null. Told once while it keeps asking.
   */
  | {
      readonly kind: 'dispatcherRefused';
      readonly working: string;
      readonly route: RouteId;
      readonly refusal: Refusal | null;
    }
  /** The dispatcher cancelled a route left with nothing to do: no train is coming to it. */
  | { readonly kind: 'dispatcherCancelled'; readonly route: RouteId }
  /** A node killed or started. A kill says which nodes are left alive. */
  | {
      readonly kind: 'node';
      readonly node: string;
      readonly alive: boolean;
      readonly left?: readonly string[];
    }
  /**
   * A node of a real cluster stopped answering, was given up for dead, or is in it, as the cluster
   * itself learned it. Not told for a node's first time in.
   */
  | {
      readonly kind: 'member';
      readonly node: string;
      readonly state: 'up' | 'unreachable' | 'dead';
    }
  /**
   * The node an area's interlocking, or the dispatcher, runs on changed, from the shard store's
   * holders: `to` null when its node went, `from` null when it came up again on another. Not told
   * for the first node each runs on.
   */
  | {
      readonly kind: 'failover';
      readonly entity: 'area' | 'dispatcher';
      /** The area's id, or `dispatcher`. */
      readonly id: string;
      readonly from: string | null;
      readonly to: string | null;
    }
  | {
      readonly kind: 'radio';
      readonly train: TrainId;
      /** The train's headcode, as the panel labels it. */
      readonly headcode: string;
      readonly cut: boolean;
    }
  | { readonly kind: 'trackCircuit'; readonly section: SectionId; readonly failed: boolean }
  /** A fault the panel draws began or ended, from the plant's record: on the section or points. */
  | {
      readonly kind: 'fault';
      readonly fault: PanelFaultKind;
      /** The section's or the points' id. */
      readonly on: string;
      readonly began: boolean;
    }
  /** An area came to suspect a section, and why, from its journal (decision 0023). */
  | {
      readonly kind: 'suspect';
      readonly area: AreaId;
      readonly section: SectionId;
      readonly why: SuspectWhy;
      /** The train it's about, by headcode, if the area knows one. */
      readonly train?: string;
    }
  /** What an area suspected of a section is explained, and how. */
  | {
      readonly kind: 'suspicionCleared';
      readonly area: AreaId;
      readonly section: SectionId;
      readonly why: ClearedWhy;
    }
  /** An area stopped a train with an emergency stop, and why, or lifted it (decision 0025). */
  | {
      readonly kind: 'emergency';
      readonly area: AreaId;
      /** The train, by headcode. */
      readonly train: string;
      /** Why it was stopped, or null where the stop was lifted. */
      readonly cause: EmergencyCause | null;
    }
  /**
   * The plant recorded an incident, which should never happen, and the run stopped there: it moves
   * again once the visitor picks a speed.
   */
  | {
      readonly kind: 'incident';
      readonly incident: Incident;
      /** Set on a real cluster, where nothing stops the railway. */
      readonly ranOn?: true;
    }
  /**
   * The run before this one went on for `after` ms of railway time, as much as a tab should hold,
   * so this one started fresh on `seed`, drawn from the last one's.
   */
  | {
      readonly kind: 'freshRun';
      readonly seed: number;
      readonly previous: number;
      readonly after: number;
    }
  /** Something the page asked for that the worker couldn't do, and why. */
  | { readonly kind: 'ignored'; readonly asked: unknown; readonly why: string }
);

/**
 * A section: what the interlocking believes of it, from its area's journal, and the plant's truth
 * beside it, so the panel can show the interlocking erring to the safe side.
 */
export interface SectionView {
  /** Whether anything is really on it, as the plant has it. */
  readonly occupied: boolean;
  /** What its area's interlocking believes: occupied, clear, or unknown, which counts as occupied. */
  readonly indication: Occupancy;
  /** The routes that hold it locked, as its area has them. */
  readonly lockedBy: readonly RouteId[];
  /** Whether its track circuit has failed, so the field reports it occupied whatever is on it. */
  readonly failed: boolean;
  /** Why its area suspects it, if it does: a suspect section counts as occupied (decision 0023). */
  readonly suspect?: SuspectWhy;
  /** On a section with an axle counter (decision 0024), what it has counted, as the plant has it. */
  readonly axleCounter?: { readonly count: number; readonly disturbed: boolean };
  /**
   * The faults on it the panel draws: its track circuit or axle counter lying clear, its axle
   * counter losing its count, something on the line. In the order they began.
   */
  readonly faults?: readonly ('trackCircuitClear' | 'axleCounterClear' | 'axleCounterDisturbed')[];
  /** Something on the line, at this many metres from the section's first end. */
  readonly obstruction?: number;
  /**
   * Set while a lie on it hides something, by the plant's truth: a train or an obstruction on it
   * that a detector reads clear. What the cross-checks are there to catch.
   */
  readonly hidden?: true;
}

/** A set of points: where the plant has them lying, and what their area knows and holds. */
export interface PointsView {
  readonly lying: PointsPosition | 'moving';
  /** Where their area last had them detected, or unknown. */
  readonly detected: Detection | 'unknown';
  /** The routes holding them, through their section. */
  readonly lockedBy: readonly RouteId[];
  /** Where the routes holding them need them, or null if none does. */
  readonly wanted: PointsPosition | null;
  /** Set if their area holds them out of correspondence, so counts them undetected (0010). */
  readonly outOfCorrespondence?: true;
  /** A lie on their detection: stuck in a position, or bypassed. */
  readonly fault?:
    | { readonly kind: 'detectionStuck'; readonly position: PointsPosition }
    | { readonly kind: 'detectionBypassed' };
  /** Set while that lie hides where they really lie, by the plant's truth. */
  readonly hidden?: true;
}

/** A signal: the lamp the plant shows, and the aspect its area commands. */
export interface SignalView {
  readonly lamp: Aspect;
  /**
   * What the area commands. Proceed with the lamp at danger is a lamp that dropped, because its
   * area went quiet and the field stopped refreshing it (decision 0010).
   */
  readonly aspect: Aspect;
}

/** A route's phase, as the area its entrance signal is in has it. */
export interface RouteView {
  readonly phase: AreaStatus['routes'][RouteId]['phase'];
}

/** A train as the plant has it, and the node whose computer drives it. */
export interface TrainView {
  readonly id: TrainId;
  readonly headcode: string;
  /** Its length, in metres: the close-up draws its cars from it (milestone 6, T4). */
  readonly length: number;
  /** The sections under it, from tail to head. */
  readonly sections: readonly SectionId[];
  /** Which way its head moves along its head's section. */
  readonly direction: Direction;
  /** How far its head is along its head's section, in metres, in its direction. */
  readonly offset: number;
  /** Its speed, in m/s. */
  readonly speed: number;
  /** The end of authority its cab displays, or null for none, or a train driven by sight. */
  readonly authority: CabAuthority;
  readonly radioCut: boolean;
  /** The node whose computer drives it, from the shard store, or null if none is running. */
  readonly node: string | null;
  /** Why an area holds it under an emergency stop, if one does (decision 0025). */
  readonly emergency?: EmergencyCause;
}

/** An area: the node its interlocking runs on, or null if none is running for it. */
export interface AreaView {
  readonly node: string | null;
}

/** A node of the cluster. */
export interface NodeView {
  readonly name: string;
  readonly alive: boolean;
  /**
   * Set while the cluster hears nothing from it and hasn't yet given it up for dead, on a real
   * cluster: what it runs is its own until then. The live run knows at once, and never sets it.
   */
  readonly unreachable?: true;
}

/**
 * What the panel draws at one moment, built from what the railway recorded, never by asking the
 * control system (decision 0017). A plain value, so the history and milestone 4 build the same
 * shape.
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
  /** Every route of the layout, set or not. */
  readonly routes: Readonly<Record<RouteId, RouteView>>;
  readonly trains: readonly TrainView[];
  readonly areas: Readonly<Record<AreaId, AreaView>>;
  readonly nodes: readonly NodeView[];
  /** Whether the dispatcher is on, from its journal, and the node it runs on, or null for none. */
  readonly dispatcher: { readonly on: boolean; readonly node: string | null };
  /** Every incident the plant has recorded, which should be none, at railway time. */
  readonly incidents: readonly (Incident & { readonly at: number })[];
}
