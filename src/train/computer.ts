// The on-board computer: one per train, part of the control system (decisions 0001 and 0012). It
// learns where its train is from the cab's odometry, asks the areas for movement authority over the
// radio, and drives the cab on a braking curve that would stop the train within its authority, and
// before its deadline, if the computer died (decision 0011). It keeps nothing it couldn't learn
// again: the areas know what the train may do, and the plant where it is.
import { actor, type ActorContext, type ActorDef, type ActorRef } from '@kylewillett/troupe';
import type {
  AuthorityEnd,
  CabCommand,
  CabReport,
  RadioCommand,
  RadioDownlink,
  RadioUplink,
  TrainHead,
  TrainId,
} from '../field/index.js';
import type { AreaId, Layout, SignalId } from '../layout/index.js';
import {
  areaOf,
  berthAreaOf,
  berthStep,
  displayOf,
  roomOf,
  runOf,
  stoppingDistance,
  targetSpeed,
  trackModel,
  unprotectedBraking,
  type Held,
} from './curve.js';
import type { TrainComputerInternals } from './planted.js';

export interface TrainComputerOptions {
  readonly layout: Layout;
  readonly train: TrainId;
  /** The train's cab. Captured here, since refs aren't plain values and can't go in state. */
  readonly cab: ActorRef<CabCommand>;
  /** The train's radio, the only way to the areas. */
  readonly radio: ActorRef<RadioCommand>;
  /** Each area of the layout, as the radio reaches it: in a cluster, its entity ref. */
  readonly areas: Readonly<Record<AreaId, ActorRef<RadioUplink>>>;
  /**
   * How the cab and the radio reach this computer: in a cluster, its entity ref, which reaches it
   * on whichever node it lives. Default: the actor's own ref.
   */
  readonly ref?: ActorRef<TrainMsg>;
  /** The name of the node the computer runs on, for its status. Default none. */
  readonly node?: string;
  /** How often it drives the cab, in ms. Default 500. */
  readonly cycleMs?: number;
  /** How often it reports to each area, renewing its authority, in ms. Default 5,000. */
  readonly renewMs?: number;
  /**
   * How much earlier than the area's the train's deadline is, in ms, for the two clocks drifting
   * apart. Default 5,000.
   */
  readonly marginMs?: number;
  /**
   * How long the cab may run on after the computer's last `drive` before it brakes, in ms: the
   * cab's `cabHoldMs`, plus two of the plant's ticks for the drive to take effect and the hold to
   * be noticed. Default 2,200.
   */
  readonly holdMs?: number;
}

export const DEFAULT_TRAIN_CYCLE_MS = 500;
export const DEFAULT_RENEW_MS = 5_000;
export const DEFAULT_MARGIN_MS = 5_000;
export const DEFAULT_TRAIN_HOLD_MS = 2_200;

/** How many reports' send times the computer keeps, to time the answers to them. */
const SENT_KEPT = 64;

/** What the computer takes. */
export type TrainMsg =
  /** From the cab: where the train is, or that it has gone. */
  | CabReport
  /** From an area, over the radio. */
  | RadioDownlink
  /**
   * Turn the train round, to stand at `berth`'s signal, from the dispatcher. Done only on a train
   * standing still with no authority beyond the section it stands in. A train already standing at
   * `berth` has done it, so a repeat does nothing.
   */
  | { readonly type: 'changeEnds'; readonly berth: SignalId }
  | { readonly type: 'status'; readonly replyTo: ActorRef<TrainStatus> }
  /**
   * Does nothing. In a cluster, its first message starts the computer as an entity, and the sim
   * sends it again now and then in case one is lost.
   */
  | { readonly type: 'wake' }
  // Internal, from the computer's own timers. Exported so the type is complete.
  | { readonly type: 'cycle' }
  | { readonly type: 'renew' };

type Odometry = Extract<CabReport, { type: 'odometry' }>;

export interface TrainComputerState {
  /** What the cab last said, or null before it has. */
  readonly odometry: Odometry | null;
  /** The authority held from each area, at most two. */
  readonly held: readonly Held[];
  /** The last report's sequence number. */
  readonly seq: number;
  /** When each recent report was sent, on the computer's clock. */
  readonly sent: readonly { readonly seq: number; readonly at: number }[];
  /** A shortened version from an area that the train couldn't accept, until it's answered. */
  readonly refused: Readonly<Record<AreaId, number>>;
  /**
   * Each area's emergency stop the train is under (decision 0025): its version, and the report it
   * answered. What the train held from the area is dropped with it, and the train stands until the
   * area gives it a newer authority, or says it has none.
   */
  readonly stopped: Readonly<Record<AreaId, { readonly version: number; readonly seq: number }>>;
  /** Whether to report as soon as the cab next says where the train is. */
  readonly reportNext: boolean;
  /**
   * Whether the last report said an old reading of the cab's, so the train reports again at the
   * first fresh one. A reading can wait in a buffer while the computer's node fails over or is
   * paused, and an area goes by no report that old for what's on a track circuit, so the area
   * would otherwise wait a whole renewal for word it can use (milestone 7, T8).
   */
  readonly reportAgain: boolean;
  /**
   * Whether an area has answered one of this run's reports. Until one has, the computer doesn't
   * drive, so a computer that starts while its train is running leaves the cab's display as it
   * was: the cab runs on the last drive it had, and brakes on its own if no other comes.
   */
  readonly heard: boolean;
  /**
   * When the computer last subscribed to its cab and its radio, or last heard the cab, on its own
   * clock. A cab and a radio forget their subscriber when the plant's member restarts, so once
   * the cab has been unheard for `holdMs` the computer subscribes again.
   */
  readonly cabHeardAt: number;
  /**
   * When the computer last subscribed to its radio, or last heard an answer over it, on its own
   * clock. A subscribe can be lost on its way to the plant's member, and the cab's can get
   * through, so once two renewals have gone unanswered the computer subscribes to its radio again
   * (T8's hunt).
   */
  readonly radioHeardAt: number;
  /** When the cab's last odometry came, on the computer's clock: how old what it says is. */
  readonly odometryAt: number;
}

/** The computer as `status` reports it, for tests, the dev view and milestone 3's panel. */
export interface TrainStatus {
  readonly train: TrainId;
  /** The node the computer runs on, as its options name it, or null if they don't. */
  readonly node: string | null;
  readonly head: TrainHead | null;
  readonly speed: number | null;
  /** The authority held from each area. */
  readonly held: readonly Held[];
  /** Where the run of authority from the head ends, or null if there's none. */
  readonly end: AuthorityEnd | null;
}

/** A whole number, at least `min`, or a RangeError naming the option. */
function wholeMs(name: string, value: number, min: number): number {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(
      `${name} must be a whole number of ms, at least ${String(min)}, got ${String(value)}`,
    );
  }
  return value;
}

/** The computer's timings, each its default if not given. */
export interface TrainTimings {
  readonly cycleMs: number;
  readonly renewMs: number;
  readonly marginMs: number;
  readonly holdMs: number;
}

/**
 * The computer's timings from its options, so a caller can check them before it builds anything.
 * @throws RangeError if `cycleMs` or `renewMs` isn't a positive whole number of ms, or `marginMs`
 * or `holdMs` isn't a whole number of ms, at least 0.
 */
export function trainTimings(
  options: Pick<TrainComputerOptions, 'cycleMs' | 'renewMs' | 'marginMs' | 'holdMs'>,
): TrainTimings {
  return {
    cycleMs: wholeMs('cycleMs', options.cycleMs ?? DEFAULT_TRAIN_CYCLE_MS, 1),
    renewMs: wholeMs('renewMs', options.renewMs ?? DEFAULT_RENEW_MS, 1),
    marginMs: wholeMs('marginMs', options.marginMs ?? DEFAULT_MARGIN_MS, 0),
    holdMs: wholeMs('holdMs', options.holdMs ?? DEFAULT_TRAIN_HOLD_MS, 0),
  };
}

/** A record without one key. */
function without<V>(record: Readonly<Record<string, V>>, key: string): Record<string, V> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

/**
 * How far a train may have run in `ms` since its odometry: at its speed then, accelerating all the
 * while.
 */
function ranSince(odometry: Odometry, ms: number): number {
  const s = ms / 1_000;
  return odometry.speed * s + (odometry.characteristics.acceleration * s * s) / 2;
}

/**
 * The computer for one train. On every start it subscribes to its cab and its radio, and again
 * whenever the cab has gone unheard for `holdMs`, since a restarted cab and radio know no
 * subscriber. It reports to
 * the area its head is in as soon as it knows where that is, and drives on whatever authority
 * comes back. Until an area answers it drives nothing, so a computer started while its train runs
 * doesn't blank the cab's display, and the cab brakes on its own if no answer comes. Holding no
 * authority, or only one past its deadline, it drives at 0 with nothing on the display once its
 * train stands, so the cab holds it there, and nothing while it runs, so the cab brakes on its own
 * under the display it shows. It drives every `cycleMs` and reports to each area it holds
 * authority from
 * every `renewMs`, and at once when it comes to a stand, when its head comes into another section,
 * when it takes up or refuses a new authority, when it has turned round, and once it has a fresh
 * reading after reporting an old one. Accepted by a next area it hasn't heard from, it reports
 * every cycle until it does (milestone 4, T8). An area whose authority ends at a boundary says when
 * the next area has accepted the train there, and from then on the train reports to that one as
 * well, so the next area's authority joins on before the train needs to brake for the boundary. It stops itself once its train has gone.
 * @throws RangeError at once if `areas` lacks an area of the layout, `cycleMs` or `renewMs` isn't a
 * positive whole number of ms, or `marginMs` or `holdMs` isn't a whole number of ms, at least 0.
 */
export function trainComputer(
  options: TrainComputerOptions,
  internals: TrainComputerInternals = {},
): ActorDef<TrainMsg, TrainComputerState> {
  const { layout, train, cab, radio, areas } = options;
  const { cycleMs, renewMs, marginMs, holdMs } = trainTimings(options);
  const missing = layout.areas.find((a) => areas[a.id] === undefined);
  if (missing !== undefined) {
    throw new RangeError(`areas has no ref for area ${missing.id} of layout ${layout.id}`);
  }
  const track = trackModel(layout);
  const node = options.node ?? null;
  type Ctx = ActorContext<TrainMsg>;
  const me = (ctx: Ctx): ActorRef<TrainMsg> => options.ref ?? ctx.self;

  /**
   * Sends a report to every area the train has authority from, the one its head is in, the one
   * whose signal its head stands at the berth of, which may register it there (T8's hunt), and
   * each that has accepted it at a boundary its authority ends at.
   */
  const report = (state: TrainComputerState, ctx: Ctx): TrainComputerState => {
    const { odometry } = state;
    if (odometry === null) return { ...state, reportNext: true };
    const at = ctx.now();
    // A clock reading, kept rising, so an answer to a report from an earlier run of the computer
    // matches none of this run's unless it was sent at the same reading.
    const seq = Math.max(state.seq + 1, Math.floor(at));
    const to = new Set([...state.held.map((h) => h.area), ...Object.keys(state.stopped)]);
    for (const h of state.held) if (h.accepted && 'boundary' in h.end) to.add(h.end.next);
    const here = areaOf(track, odometry.head.section);
    if (here !== undefined) to.add(here);
    const berth = berthAreaOf(track, odometry.head);
    if (berth !== undefined) to.add(berth);
    // As old as what it says: the cab's reading of the head, which may have waited in a buffer
    // while the computer's node failed over, on the plant's clock, which the train's agrees with
    // (T8's hunt: a computer started again reported its head of 4.6 s before as now, and the area
    // stopped it for its own head ahead).
    const sentAt = Math.min(at, odometry.at);
    for (const area of [...to].sort()) {
      const ref = areas[area];
      if (ref === undefined) continue;
      const refused = state.refused[area];
      const message: RadioUplink = {
        type: 'report',
        train,
        seq,
        sentAt,
        head: odometry.head,
        speed: odometry.speed,
        length: odometry.characteristics.length,
        holds:
          state.stopped[area]?.version ?? state.held.find((h) => h.area === area)?.version ?? 0,
        ...(refused === undefined ? {} : { refused }),
        replyTo: me(ctx),
      };
      radio.tell({ type: 'uplink', to: ref, message });
    }
    return {
      ...state,
      seq,
      sent: [...state.sent, { seq, at }].slice(-SENT_KEPT),
      reportNext: false,
      reportAgain: old(odometry, ctx),
    };
  };

  /** Whether a reading of the cab's is older than the cab, heard, would leave it: two cycles. */
  const old = (reading: Odometry, ctx: Ctx): boolean => ctx.now() - reading.at >= 2 * cycleMs;

  /** Subscribes to the cab's odometry and the radio's downlinks, replacing any subscription. */
  const subscribe = (ctx: Ctx): void => {
    cab.tell({ type: 'subscribe', train, replyTo: me(ctx) });
    radio.tell({ type: 'subscribe', train, replyTo: me(ctx) });
  };

  /** How far the head may run on the authority held, or 0 if it's on none. */
  const room = (held: readonly Held[], odometry: Odometry): number => {
    const run = runOf(held, odometry.head);
    return run === null ? 0 : roomOf(track, run, odometry.head);
  };

  /** Drives the cab toward the speed the curve allows, showing the end of the run of authority. */
  const drive = (state: TrainComputerState, ctx: Ctx): void => {
    if (!state.heard) return;
    const { odometry } = state;
    const run = odometry === null ? null : runOf(state.held, odometry.head);
    const now = ctx.now();
    if (odometry === null) return;
    const basedOn = odometry.at;
    // Under an emergency stop, from any area: brake at the emergency rate, and stand, showing
    // nothing, until the area gives the train a new authority (decision 0025).
    if (Object.keys(state.stopped).length > 0) {
      cab.tell({
        type: 'drive',
        train,
        targetSpeed: 0,
        authority: null,
        basedOn,
        emergency: true,
      });
      return;
    }
    if (run === null || run.deadline <= now) {
      // A train still running on no authority this computer holds is left undriven: its cab
      // holds and brakes on its own, under the display it shows, as the curve allows for, rather
      // than blanking the display of a train that may be on an area's authority it doesn't know
      // of, as after a restart (T8's hunt). A standing train is held at 0 with nothing shown.
      if (odometry.speed > 0) return;
      cab.tell({ type: 'drive', train, targetSpeed: 0, authority: null, basedOn });
      return;
    }
    // The train may have run on since the cab said where it was, at its speed and faster, as when
    // a partition stops the odometry but not the drives (T8's hunt). A drive from a reading too
    // old for that, the cab ignores.
    const age = now - state.odometryAt;
    const { characteristics } = odometry;
    // Toward a signal with no overlap held past it, it plans as if braking late, so a train that
    // is still stops short of it (T8's hunt).
    const braking = run.overlap
      ? characteristics.braking
      : unprotectedBraking(characteristics.braking, track.lineSpeed, track.overlap);
    const room = roomOf(track, run, odometry.head) - ranSince(odometry, age);
    // Short of a boundary it can't stop at, the train was running on the next area's authority,
    // as a computer started again near the boundary finds while that area is moving node (T8's
    // hunt). It's left undriven, to brake under the display it shows, which that area still
    // holds, rather than overrun the boundary braking for it.
    if ('boundary' in run.end && room < stoppingDistance(odometry.speed, braking, holdMs)) return;
    const target = targetSpeed({
      lineSpeed: track.lineSpeed,
      maxSpeed: characteristics.maxSpeed,
      braking,
      holdMs,
      room,
      leftMs: run.deadline - now,
    });
    cab.tell({
      type: 'drive',
      train,
      targetSpeed: target,
      authority: displayOf(run.end),
      basedOn,
    });
  };

  /**
   * Whether the train can take up `held` in place of what it holds: it reaches as far, or the
   * train can stop short of it. A standing train is short of whatever is ahead of it, even inside
   * the stand-off, where the room the curve counts is below 0 (T8's radio storm).
   */
  const takesUp = (state: TrainComputerState, held: readonly Held[]): boolean => {
    const { odometry } = state;
    return (
      odometry === null ||
      odometry.speed === 0 ||
      room(held, odometry) >= room(state.held, odometry) ||
      room(held, odometry) >=
        stoppingDistance(odometry.speed, odometry.characteristics.braking, holdMs)
    );
  };

  /**
   * Whether an authority may take the train on, as far as an emergency stop goes: with no stop in
   * place from its area, or one newer than the stop, since the area has lifted it. Or one older,
   * answering a later report than the stop did: the area that sent it never wrote the stop. An
   * area tells a stop before its write lands, and answers nothing until it does, so one whose write
   * failed, or an actor left over from before its area moved, whose write the journal refused, told
   * a stop the area never decided (T8's hunt: seed 160 of `all`, a terminus on a paused node told
   * u4 a stop as its area started elsewhere, and u4 stood under it for good). Its answer is the
   * area's word now, and the area derives its stops afresh.
   */
  const liftedBy = (
    state: TrainComputerState,
    msg: Extract<RadioDownlink, { type: 'authority' }>,
  ): boolean => {
    const stop = state.stopped[msg.area];
    return (
      stop === undefined ||
      msg.version > stop.version ||
      (msg.version < stop.version && msg.inReplyTo > stop.seq)
    );
  };

  /**
   * An authority from an area. An answer to a report the computer didn't send, or an older version
   * than it holds, is ignored. The same version renews the deadline, and if it newly says the next
   * area has accepted the train, the train reports there at once. A new one is taken up if it
   * reaches as far as before, or the train can stop short of it, and refused if not.
   */
  const authority = (
    state: TrainComputerState,
    msg: Extract<RadioDownlink, { type: 'authority' }>,
    ctx: Ctx,
  ): TrainComputerState => {
    const sent = state.sent.find((s) => s.seq === msg.inReplyTo);
    if (sent === undefined) return state;
    state = { ...state, heard: true };
    // Planted: deadline-from-answer measures the lease from the answer, not the report.
    const from = internals.planted === 'deadline-from-answer' ? ctx.now() : sent.at;
    const deadline = from + msg.ttlMs - marginMs;
    const before = state.held.find((h) => h.area === msg.area);
    if (before !== undefined && msg.version < before.version) return state;
    if (!liftedBy(state, msg)) return state;
    state = { ...state, stopped: without(state.stopped, msg.area) };
    const part: Held = {
      area: msg.area,
      version: msg.version,
      steps: msg.steps,
      end: msg.end,
      deadline: before?.version === msg.version ? Math.max(before.deadline, deadline) : deadline,
      seq: msg.inReplyTo,
      accepted: msg.accepted === true,
      overlap: msg.overlap === true || 'joint' in msg.end,
    };
    const held = [...state.held.filter((h) => h.area !== msg.area), part];
    if (before?.version === msg.version) {
      // Accepted by the next area: report there at once, before the train needs to brake.
      return part.accepted && !before.accepted
        ? report({ ...state, held }, ctx)
        : { ...state, held };
    }
    const takes = takesUp(state, held);
    const refused = without(state.refused, msg.area);
    if (takes) return report({ ...state, held, refused }, ctx);
    // Refused already, and said so: the next renewal says it again. Reporting at once would answer
    // an area that repeats the version with no wait between the two, for as long as it repeats it.
    if (state.refused[msg.area] === msg.version) return state;
    ctx.log.info("Refused a shortened authority the train can't stop short of", {
      area: msg.area,
      version: msg.version,
    });
    return report({ ...state, refused: { ...refused, [msg.area]: msg.version } }, ctx);
  };

  /**
   * An emergency stop from an area (decision 0025): answers to reports the computer didn't send,
   * and versions older than it holds from the area, are ignored. Otherwise it can't be refused:
   * what the train held from the area goes, it brakes at once at its emergency rate, and it
   * reports, so the area hears it has the stop.
   */
  const emergencyStop = (
    state: TrainComputerState,
    msg: Extract<RadioDownlink, { type: 'emergencyStop' }>,
    ctx: Ctx,
  ): TrainComputerState => {
    if (!state.sent.some((s) => s.seq === msg.inReplyTo)) return state;
    state = { ...state, heard: true };
    const before = state.held.find((h) => h.area === msg.area);
    const stop = state.stopped[msg.area];
    if (before !== undefined && msg.version < before.version) return state;
    if (stop !== undefined && msg.version <= stop.version) {
      return msg.version === stop.version && msg.inReplyTo > stop.seq
        ? { ...state, stopped: { ...state.stopped, [msg.area]: { ...stop, seq: msg.inReplyTo } } }
        : state;
    }
    // Planted: emergency-refusable refuses a stop the train can't stop short of at its service
    // rate, as it refuses a shortening, and runs on with what it held.
    if (internals.planted === 'emergency-refusable') {
      const rest = state.held.filter((h) => h.area !== msg.area);
      if (!takesUp(state, rest)) {
        if (state.refused[msg.area] === msg.version) return state;
        return report({ ...state, refused: { ...state.refused, [msg.area]: msg.version } }, ctx);
      }
    }
    ctx.log.warn('Emergency stop', { area: msg.area, version: msg.version });
    const next: TrainComputerState = {
      ...state,
      held: state.held.filter((h) => h.area !== msg.area),
      refused: without(state.refused, msg.area),
      stopped: { ...state.stopped, [msg.area]: { version: msg.version, seq: msg.inReplyTo } },
    };
    drive(next, ctx);
    return report(next, ctx);
  };

  /** Turns the train round, if it stands with nothing ahead of it, and registers it again. */
  const changeEnds = (state: TrainComputerState, berth: SignalId, ctx: Ctx): TrainComputerState => {
    const { odometry } = state;
    const step = berthStep(track, berth);
    if (step === undefined) {
      ctx.log.warn('Ignored changeEnds to a signal the layout lacks', { berth });
      return state;
    }
    if (odometry === null || odometry.speed !== 0) {
      ctx.log.warn('Ignored changeEnds while the train is moving, or not yet heard', { berth });
      return state;
    }
    const { head } = odometry;
    if (head.section === step.section && head.direction === step.direction) return state;
    const ahead = state.held.some((h) => h.steps.some((s) => s.section !== head.section));
    if (ahead) {
      ctx.log.warn('Ignored changeEnds while the train holds authority ahead of it', { berth });
      return state;
    }
    cab.tell({ type: 'changeEnds', train });
    return { ...state, held: [], refused: {}, reportNext: true };
  };

  /**
   * The cab's odometry: reported at once when the train has come to a stand, when its head has
   * come into another section, and when a report is waiting for it. After turning round, that
   * waits for odometry that shows the train turned. A report as the head comes into a section lets
   * the area check its track circuit against the train within a radio round trip (decision 0023).
   * And the first fresh odometry after a report that said an old one is reported too, once any
   * turn it waits for shows (milestone 7, T8: seed 725 of chaos `lies` on Little Railway, b1's
   * computer started again and reported a reading 4.7 s old, then nothing for 5 s more, as a lie
   * read the track clear under it).
   */
  const odometry = (state: TrainComputerState, msg: Odometry, ctx: Ctx): TrainComputerState => {
    const was = state.odometry;
    const stood = was !== null && was.speed > 0 && msg.speed === 0;
    const turned =
      was !== null &&
      (was.head.section !== msg.head.section || was.head.direction !== msg.head.direction);
    const entered = was !== null && was.head.section !== msg.head.section;
    const next = { ...state, odometry: msg };
    const due = state.reportNext && (was === null || turned);
    const again = state.reportAgain && !state.reportNext && !old(msg, ctx);
    return due || stood || entered || again ? report(next, ctx) : next;
  };

  /** An area has no authority for the train: what it held from there goes, unless it's newer. */
  const noAuthority = (
    state: TrainComputerState,
    msg: Extract<RadioDownlink, { type: 'noAuthority' }>,
  ): TrainComputerState => {
    if (!state.heard && state.sent.some((s) => s.seq === msg.inReplyTo)) {
      state = { ...state, heard: true };
    }
    // An area that has forgotten the train can't lift its stop, so the stop goes with it.
    const stop = state.stopped[msg.area];
    if (stop !== undefined && msg.inReplyTo >= stop.seq) {
      state = { ...state, stopped: without(state.stopped, msg.area) };
    }
    const before = state.held.find((h) => h.area === msg.area);
    if (before === undefined || msg.inReplyTo < before.seq) return state;
    return { ...state, held: state.held.filter((h) => h.area !== msg.area) };
  };

  /** Whether an area has said the next one accepted the train, and the next hasn't answered. */
  const awaitingNext = (state: TrainComputerState): boolean =>
    state.held.some((h) => {
      const { end } = h;
      return h.accepted && 'boundary' in end && !state.held.some((x) => x.area === end.next);
    });

  const statusOf = (state: TrainComputerState): TrainStatus => {
    const head = state.odometry?.head ?? null;
    const run = head === null ? null : runOf(state.held, head);
    return {
      train,
      node,
      head,
      speed: state.odometry?.speed ?? null,
      held: state.held,
      end: run?.end ?? null,
    };
  };

  const receive = (state: TrainComputerState, msg: TrainMsg, ctx: Ctx): TrainComputerState => {
    switch (msg.type) {
      case 'odometry':
        return odometry({ ...state, cabHeardAt: ctx.now(), odometryAt: ctx.now() }, msg, ctx);
      case 'gone':
        // Before the computer has seen its train, it isn't on the railway yet.
        if (state.odometry === null) return state;
        ctx.log.info('The train has gone, so its computer stops');
        ctx.stop();
        return state;
      case 'authority':
        return authority({ ...state, radioHeardAt: ctx.now() }, msg, ctx);
      case 'emergencyStop':
        return emergencyStop({ ...state, radioHeardAt: ctx.now() }, msg, ctx);
      case 'noAuthority':
        return noAuthority({ ...state, radioHeardAt: ctx.now() }, msg);
      case 'changeEnds':
        return changeEnds(state, msg.berth, ctx);
      case 'status':
        msg.replyTo.tell(statusOf(state));
        return state;
      case 'wake':
        return state;
      case 'cycle': {
        drive(state, ctx);
        // Accepted by a next area not yet heard from: report again, as a lost report there would
        // otherwise wait for the renewal, and the train must brake for the boundary meanwhile.
        const next = awaitingNext(state) ? report(state, ctx) : state;
        const now = ctx.now();
        if (now - next.cabHeardAt >= holdMs) {
          subscribe(ctx);
          return { ...next, cabHeardAt: now, radioHeardAt: now };
        }
        if (now - next.radioHeardAt < 2 * renewMs) return next;
        radio.tell({ type: 'subscribe', train, replyTo: me(ctx) });
        return { ...next, radioHeardAt: now };
      }
      case 'renew':
        return report(state, ctx);
    }
  };

  return actor<TrainMsg, TrainComputerState>({
    initial(ctx) {
      subscribe(ctx);
      ctx.timers.startPeriodic('cycle', { type: 'cycle' }, cycleMs);
      ctx.timers.startPeriodic('renew', { type: 'renew' }, renewMs);
      return {
        odometry: null,
        held: [],
        seq: 0,
        sent: [],
        refused: {},
        stopped: {},
        reportNext: true,
        reportAgain: false,
        heard: false,
        cabHeardAt: ctx.now(),
        radioHeardAt: ctx.now(),
        odometryAt: ctx.now(),
      };
    },
    receive,
  });
}
