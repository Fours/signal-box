// The interlocking: one persistent actor per area (decisions 0002 and 0009). It sets routes,
// locks their sections and points, works the points, clears signals, and releases what a train
// has passed, learning everything from the field's indications and changing everything through
// the field's controls (0001).
import type { ActorDef, ActorRef } from '@kylewillett/troupe';
import {
  persistentActor,
  type Effect,
  type Persistence,
  type PersistentContext,
  type PersistentState,
} from '@kylewillett/troupe/persistence';
import type {
  FieldCommand,
  FieldControl,
  FieldReport,
  RadioDownlink,
  RadioUplink,
  TrainHead,
  TrainId,
} from '../field/index.js';
import type { AreaId, Layout, RouteId, SectionId } from '../layout/index.js';
import {
  acceptEvents,
  authorityDownlink,
  downlinkOf,
  expectedTrains,
  grantEvents,
  lapseEvents,
  leftEvents,
  reached,
  reportEvents,
  shortenEvents,
} from './authority.js';
import {
  areaModel,
  changedCommands,
  changedIndications,
  commandsOf,
  outputsOf,
  refusalToCancel,
  refusalToSet,
  routesToClear,
  reads,
  settingKey,
  staleObjects,
  statusOf,
  type AreaModel,
} from './fold.js';
import { answerEvents, answerWanted, fringeWanted, sameWanted } from './fringe.js';
import type { InterlockingInternals } from './planted.js';
import type {
  AreaState,
  AreaStatus,
  InterlockingEvent,
  InterlockingMsg,
  Refusal,
  RouteReply,
} from './protocol.js';
import {
  approachTimedOutEvents,
  cancelEvents,
  newTimers,
  overlapTimedOutEvents,
  releasesOf,
  timersOf,
} from './release.js';
import { emergencyEvents, liftEvents, emergencyReach, type Whereabouts } from './emergency.js';
import {
  clearingEvents,
  detectorsDisagree,
  occupiedUnder,
  reportedEvents,
  seenIn,
  resetsAgreed,
  stoodOn,
  type HeardReport,
} from './suspicion.js';

export interface InterlockingOptions {
  readonly layout: Layout;
  /** The area this actor controls. */
  readonly area: AreaId;
  /** The field actor. Captured here, since refs aren't plain values and can't go in state. */
  readonly field: ActorRef<FieldCommand>;
  /** Where the area's journal is kept. */
  readonly persistence: Persistence;
  /**
   * How the field reaches this area: in a cluster, its entity ref, which reaches it on whichever
   * node it lives. Default: the run's own ref.
   */
  readonly ref?: ActorRef<FieldReport>;
  /**
   * Each neighbour this area meets through an overlap, either way: how it reaches it to ask for
   * fringe locks and to answer. In a cluster, its entity ref. Captured here, as `field` is.
   * Default none, which only a layout of one area allows.
   */
  readonly neighbours?: Readonly<Record<AreaId, ActorRef<InterlockingMsg>>>;
  /** The name of the node the area runs on, for its status. Default none. */
  readonly node?: string;
  /** How often every output is sent again, in ms. Default 500. */
  readonly cycleMs?: number;
  /** How long a cancelled route stays approach locked, in ms. Default 120,000. */
  readonly approachReleaseMs?: number;
  /** How long an overlap stays locked once the train occupies the route's last section, in ms.
   * Default 30,000. */
  readonly overlapReleaseMs?: number;
  /** How long an object may go unheard before the area treats it as unknown, in ms. Default
   * 2,000, four of the field's cycles. */
  readonly staleAfterMs?: number;
  /** How many events between snapshots, when `persistence` has a snapshot store. Default 500. */
  readonly snapshotEvery?: number;
  /**
   * How long `setRoute` waits for a neighbour to lock a boundary route's overlap before it answers
   * `neighbourUnavailable`, in ms. Default 2,000.
   */
  readonly fringeTimeoutMs?: number;
  /**
   * How long an authority lasts from each time the area grants or renews it, in ms (decision
   * 0011). It must be longer than the slowest-braking train takes to stop from the layout's line
   * speed. Default 60,000.
   */
  readonly ttlMs?: number;
  /** The service braking rate of the slowest-braking train that will run, in m/s². Default 0.5. */
  readonly slowestBraking?: number;
  /**
   * The acceleration of the fastest-accelerating train that will run, in m/s² (decision 0025):
   * how far a train may have run since its last report, so an occupation that far ahead may be
   * the train itself and stops nothing. A train that accelerates faster is only stopped sooner
   * than it need be. Default 1.
   */
  readonly fastestAcceleration?: number;
}

export const DEFAULT_AREA_CYCLE_MS = 500;
export const DEFAULT_APPROACH_RELEASE_MS = 120_000;
export const DEFAULT_OVERLAP_RELEASE_MS = 30_000;
export const DEFAULT_STALE_AFTER_MS = 2_000;
export const DEFAULT_SNAPSHOT_EVERY = 500;
export const DEFAULT_FRINGE_TIMEOUT_MS = 2_000;
export const DEFAULT_TTL_MS = 60_000;
export const DEFAULT_SLOWEST_BRAKING = 0.5;
export const DEFAULT_FASTEST_ACCELERATION = 1;

/** The version of `AreaState`'s shape in snapshots. Bump it whenever that shape changes. */
export const AREA_SNAPSHOT_VERSION = 9;

const STARTED: InterlockingEvent = { type: 'started', correspondence: true };

/**
 * What one run of an area knows that its journal doesn't, and a restart forgets: whether it has
 * persisted `started` yet, whether it has had a full report since, and when it last heard about
 * each object. Not part of the state, since it isn't the fold of any event (the spec's open
 * question 3). It's reset on every `recoveryCompleted`.
 */
interface Run {
  started: boolean;
  reported: boolean;
  readonly heard: Map<string, number>;
  /** Each `setRoute` of a boundary route waiting for its neighbour, by route. */
  readonly waiting: Map<RouteId, { setting: number; replyTo: ActorRef<RouteReply> }>;
  /**
   * When the area last granted or renewed each train's authority, on its own clock. Every train
   * it knows counts as renewed when the run starts, since it can't know when it last did.
   */
  readonly renewed: Map<TrainId, number>;
  /**
   * Each known train's last report: where it was, and its radio, to tell it of a new authority.
   * Forgotten once the area lets the train go, so a train that comes back long after is never
   * answered as if it had just sent that old report.
   */
  readonly reports: Map<
    TrainId,
    {
      seq: number;
      head: TrainHead;
      speed: number;
      length: number;
      /**
       * The version of the area's authority it held, so a train standing under its stop is seen
       * to (T8's hunt).
       */
      holds: number;
      replyTo: ActorRef<RadioDownlink>;
      /**
       * When it was sent, or when it came if that was sooner, on the area's clock: a report that
       * waited in a buffer through a failover is as old as its sending (decision 0025).
       */
      at: number;
      /**
       * The sections it put the train on that read occupied as the area heard it, so the next
       * report can tell whether the train stood on them (T8's hunt).
       */
      occupied: readonly SectionId[];
    }
  >;
  /** Trains the area forgot this run, and why, for the answer to their next report. */
  readonly gone: Map<TrainId, 'left' | 'lapsed'>;
  /**
   * Route settings whose approach locking ran out while a live authority reached them. Each is
   * released once no live authority does.
   */
  readonly overdue: Set<string>;
  /**
   * The last report of each train the area doesn't know, kept only to say where a section going
   * clear may still hold it: such a report never explains a section clear, which needs authority
   * the train holds, and never answers or stops a train. A report older than `ttlMs` is let go
   * (T8's last round: seed 1637 of chaos `heavy`, b1 standing unregistered on J_T1 at the edge, its
   * report 1.4 s old thrown away as a lie read J_T1 clear, and its next 3.7 s on).
   */
  readonly strangers: Map<
    TrainId,
    { head: TrainHead; speed: number; length: number; holds: number; at: number }
  >;
  /** Each train's length, by any report the area heard from it: it never changes (T8). */
  readonly lengths: Map<TrainId, number>;
  /**
   * The trains the next area has said it accepted, each at the boundary signal its authority
   * ends at, as `<train>@<signal>`. Asked for again every cycle until it says so, and again after
   * a restart, since this isn't journaled: the next area answers a train it knows at once.
   */
  readonly accepted: Set<string>;
  /**
   * When the area last subscribed to its field, or last had a report from it, on its own clock.
   * A field forgets its subscribers when the plant's member restarts, so once it has been quiet
   * for `staleAfterMs` the area subscribes again.
   */
  fieldHeardAt: number;
  /**
   * Since when each section with an axle counter has had its two detectors disagree, on the
   * area's clock, as the cycle last saw (decision 0023).
   */
  readonly disagreeing: Map<SectionId, number>;
  /**
   * Since when each disturbed axle counter has had its track circuit read clear, with its section
   * not suspect, and when the area last asked to reset it (decision 0024).
   */
  readonly resettable: Map<SectionId, number>;
  readonly resetAt: Map<SectionId, number>;
  /**
   * Each train's last report heard before the field's first full report this run, judged again
   * once that comes for what it says of the sections: until then every section is unknown, so it
   * could suspect nothing, and the train's next report may be 5 s away. The report that wakes an
   * area waits in its mailbox while the journal replays (T8's hunt).
   */
  readonly early: Map<TrainId, RadioUplink>;
  /**
   * When the area first saw each section read occupied this run, from clear or unknown, on its
   * own clock, until it reads clear again: no later than whatever occupied it got there, so a train
   * that couldn't have reached it by then isn't what occupies it (T8's hunt).
   */
  readonly occupiedAt: Map<SectionId, number>;
  /**
   * The sections in `occupiedAt` not seen going occupied from clear, as found when it started, or
   * suspected of a train already when they did.
   */
  readonly foundOccupied: Set<SectionId>;
}

const acceptedKey = (train: TrainId, at: string): string => `${train}@${at}`;

/** A whole number above 0, or a RangeError naming the option. */
function positive(name: string, value: number, unit = ' of ms'): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive whole number${unit}, got ${String(value)}`);
  }
  return value;
}
const positiveMs = (name: string, value: number) => positive(name, value);

/**
 * `ttlMs`, or a RangeError if it isn't a positive whole number of ms, or is no longer than the
 * slowest-braking train takes to stop from the layout's line speed.
 */
function ttlOf(layout: Layout, options: InterlockingOptions): number {
  const braking = options.slowestBraking ?? DEFAULT_SLOWEST_BRAKING;
  if (!Number.isFinite(braking) || braking <= 0) {
    throw new RangeError(
      `slowestBraking must be a positive number of m/s², got ${String(braking)}`,
    );
  }
  const ttlMs = positiveMs('ttlMs', options.ttlMs ?? DEFAULT_TTL_MS);
  const stoppingMs = (layout.lineSpeed / braking) * 1000;
  if (ttlMs <= stoppingMs) {
    throw new RangeError(
      `ttlMs must be longer than a train braking at ${String(braking)} m/s² takes to stop from ` +
        `line speed, ${String(layout.lineSpeed)} m/s: ${String(stoppingMs)} ms, got ${String(ttlMs)}`,
    );
  }
  return ttlMs;
}

/** The neighbours' refs, or a RangeError naming the first the area meets and has no ref for. */
function neighboursOf(
  model: AreaModel,
  given: Readonly<Record<AreaId, ActorRef<InterlockingMsg>>>,
): ReadonlyMap<AreaId, ActorRef<InterlockingMsg>> {
  const missing = model.neighbours.find((n) => given[n] === undefined);
  if (missing !== undefined) {
    throw new RangeError(`Area ${model.area} meets ${missing}, but neighbours has no ref for it`);
  }
  return new Map(model.neighbours.map((n) => [n, given[n] as ActorRef<InterlockingMsg>]));
}

/** The journal stream of an area: `area-<layout id>-<area id>`. */
export function areaStreamId(layout: Layout, area: AreaId): string {
  return `area-${layout.id}-${area}`;
}

type Ctx = PersistentContext<InterlockingMsg, InterlockingEvent, AreaState>;
type AreaEffect = Effect<InterlockingEvent, AreaState>;

/**
 * The persistent actor for one area of a layout. On every start, once it has replayed its journal,
 * it persists `started`, so it treats every section as occupied and every set of points as
 * undetected; commands every signal to danger; restarts its release timers in full; and subscribes
 * to the field. It refuses to set a route until the field's first full report, and sends every
 * output again every `cycleMs`. An object it hasn't heard about for `staleAfterMs` becomes
 * unknown. Every cycle, and whenever it changes, it tells each neighbour the overlaps it wants
 * locked there, and answers each neighbour's own wants (decision 0013).
 *
 * Trains report to it over the radio. It registers each at a berth, extends its authority through
 * every route that clears ahead of it, shortens it when such a route is cancelled, renews it on
 * every report, and forgets it when its deadline passes unrenewed. A route a live authority may
 * reach into is never released (decision 0011).
 *
 * A train whose authority it extends to a boundary signal is handed on: it tells the next area to
 * expect it, every cycle until that area says it has accepted it, and then tells the train so, so
 * it reports there too. It accepts trains its neighbours hand on in the same way, at its own
 * boundary signals. It forgets a train once the train's tail has left it.
 * @throws RangeError at once if the layout has no such area, `neighbours` lacks one it meets, any
 * ms option or `snapshotEvery` isn't a positive whole number, `slowestBraking` isn't positive, or
 * `ttlMs` is no longer than a train takes to stop from line speed.
 */
export function interlocking(
  options: InterlockingOptions,
  internals: InterlockingInternals = {},
): ActorDef<InterlockingMsg, PersistentState<AreaState>> {
  const { layout, area, field, persistence } = options;
  const cycleMs = positiveMs('cycleMs', options.cycleMs ?? DEFAULT_AREA_CYCLE_MS);
  const delays = {
    approachTimedOut: positiveMs(
      'approachReleaseMs',
      options.approachReleaseMs ?? DEFAULT_APPROACH_RELEASE_MS,
    ),
    overlapTimedOut: positiveMs(
      'overlapReleaseMs',
      options.overlapReleaseMs ?? DEFAULT_OVERLAP_RELEASE_MS,
    ),
  };
  const staleAfterMs = positiveMs('staleAfterMs', options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS);
  const snapshotEvery = positive(
    'snapshotEvery',
    options.snapshotEvery ?? DEFAULT_SNAPSHOT_EVERY,
    ' of events',
  );
  const fringeTimeoutMs = positiveMs(
    'fringeTimeoutMs',
    options.fringeTimeoutMs ?? DEFAULT_FRINGE_TIMEOUT_MS,
  );
  const ttlMs = ttlOf(layout, options);
  const acceleration = options.fastestAcceleration ?? DEFAULT_FASTEST_ACCELERATION;
  if (!Number.isFinite(acceleration) || acceleration <= 0) {
    throw new RangeError(
      `fastestAcceleration must be a positive number of m/s², got ${String(acceleration)}`,
    );
  }
  const model = areaModel(layout, area, internals.planted ?? null);
  const neighbours = neighboursOf(model, options.neighbours ?? {});
  const node = options.node ?? null;
  const status = (state: AreaState, run: Run): AreaStatus => ({
    ...statusOf(model, state),
    node,
    reports: Object.fromEntries(
      [...run.reports].map(([train, { seq, head, speed }]) => [train, { head, speed, seq }]),
    ),
  });

  // Each run, by the actor's path. Set on `recoveryCompleted`, before any command runs.
  const runs = new Map<string, Run>();
  const runOf = (ctx: Ctx): Run => {
    const run = runs.get(ctx.self.path);
    if (run === undefined) throw new Error(`${ctx.self.path} has no run: recovery didn't complete`);
    return run;
  };

  const send = (commands: readonly FieldControl[]): void => {
    for (const command of commands) field.tell(command);
  };

  /** Tells each neighbour what this area wants it to lock. */
  const want = (state: AreaState): void => {
    for (const [to, routes] of fringeWanted(model, state)) {
      neighbours.get(to)?.tell({ type: 'fringeWanted', from: area, routes });
    }
  };

  /**
   * Tells each next area to expect each train whose authority ends at a boundary into it, which it
   * hasn't accepted yet: all of them, or only those not in `before`.
   */
  const expect = (state: AreaState, run: Run, before: AreaState | null = null): void => {
    const asked =
      before === null
        ? new Set<string>()
        : new Set(expectedTrains(before).map((e) => acceptedKey(e.train, e.at)));
    const expected = expectedTrains(state);
    const now = new Set(expected.map((e) => acceptedKey(e.train, e.at)));
    for (const key of run.accepted) if (!now.has(key)) run.accepted.delete(key);
    for (const { train, at, next } of expected) {
      const key = acceptedKey(train, at);
      if (run.accepted.has(key) || asked.has(key)) continue;
      neighbours.get(next)?.tell({ type: 'expectTrain', train, at, from: area });
    }
  };

  /** Whether the next area has accepted the train at the boundary its authority ends at. */
  const isAccepted = (state: AreaState, run: Run, train: TrainId): boolean => {
    const end = state.trains[train]?.end;
    return (
      end !== undefined && 'boundary' in end && run.accepted.has(acceptedKey(train, end.boundary))
    );
  };

  /** Answers each waiting `setRoute` that the state now settles: held, or released. */
  const settle = (state: AreaState, run: Run, refusals: ReadonlyMap<RouteId, RouteId>): void => {
    for (const [route, { setting, replyTo }] of run.waiting) {
      let reply: RouteReply | null = null;
      if (state.fringeHeld[route] === setting) reply = { ok: true };
      else if (state.routes[route]?.setting !== setting) {
        const by = refusals.get(route);
        reply = {
          ok: false,
          refusal:
            by === undefined
              ? { reason: 'neighbourUnavailable' }
              : { reason: 'fringeConflict', with: by },
        };
      }
      if (reply !== null) {
        run.waiting.delete(route);
        replyTo.tell(reply);
      }
    }
  };

  /**
   * After a persist: sends the outputs that changed, starts each release timer the state now
   * calls for, and asks to clear each signal that now may. Clearing is a command of its own, so
   * `signalCleared` is journaled before `proceed` is sent.
   */
  const afterPersist =
    (before: AreaState, ctx: Ctx, quiet: TrainId | null = null) =>
    (state: AreaState): void => {
      const run = runOf(ctx);
      send(changedCommands(outputsOf(model, before), outputsOf(model, state)));
      tellAuthorities(before, state, run, quiet);
      expect(state, run, before);
      if (!sameWanted(fringeWanted(model, before), fringeWanted(model, state))) want(state);
      for (const { key, msg } of newTimers(model, before, state)) {
        ctx.timers.startSingle(key, msg, delays[msg.type]);
      }
      for (const [route, setting] of routesToClear(model, state)) {
        ctx.self.tell({ type: 'clearSignal', route, setting });
      }
    };

  /**
   * Tells each train an emergency stop among `events` stops, at once, before the events are
   * persisted: a stop is safe whether or not its write lands, and a write whose answer is lost holds
   * the area for its journal's timeout, 10 s, as the train runs on (T8's hunt). Nothing that lets a
   * train move goes before its write. Told again once persisted, as any change of authority is.
   */
  const tellStops = (events: readonly InterlockingEvent[], run: Run): void => {
    for (const event of events) {
      if (event.type !== 'emergencyStopped') continue;
      const last = run.reports.get(event.train);
      last?.replyTo.tell({
        type: 'emergencyStop',
        area: model.area,
        inReplyTo: last.seq,
        version: event.version,
        at: event.at,
      });
    }
  };

  /**
   * Tells each train whose authority changed its new one, over the radio it last reported from,
   * except `quiet`, which is about to be answered. Its next report renews it.
   */
  const tellAuthorities = (
    before: AreaState,
    after: AreaState,
    run: Run,
    quiet: TrainId | null,
  ): void => {
    for (const [id, train] of Object.entries(after.trains)) {
      const last = run.reports.get(id);
      if (id === quiet || last === undefined || before.trains[id]?.version === train.version) {
        continue;
      }
      last.replyTo.tell(
        authorityDownlink(
          model,
          after,
          train,
          last.seq,
          last.head,
          ttlMs,
          isAccepted(after, run, id),
        ),
      );
    }
  };

  /**
   * The events with what they bring about: the extensions they allow, then the trains that have
   * left, in the same append.
   */
  const withConsequences = (state: AreaState, events: InterlockingEvent[]) => {
    const after = events.reduce(model.onEvent, state);
    const grants = grantEvents(model, after);
    return [...events, ...grants, ...leftEvents(grants.reduce(model.onEvent, after))];
  };

  /** Persists the events, if there are any, then does what follows a persist. */
  const decide = (
    state: AreaState,
    events: InterlockingEvent[],
    ctx: Ctx,
    quiet: TrainId | null = null,
  ): AreaEffect => {
    if (events.length === 0) return ctx.none();
    const all = withConsequences(state, events);
    const run = runOf(ctx);
    tellStops(all, run);
    return ctx.persist(...all).thenRun((s) => {
      for (const event of all) {
        if (event.type === 'trainLeft') run.gone.set(event.train, 'left');
        if (event.type === 'authorityLapsed') run.gone.set(event.train, 'lapsed');
        if (event.type === 'trainLeft' || event.type === 'authorityLapsed') {
          run.reports.delete(event.train);
        }
      }
      afterPersist(state, ctx, quiet)(s);
    });
  };

  /** When a report was sent, by its own reading, or when it came if that was sooner. */
  const sentAt = (msg: RadioUplink, now: number): number => Math.min(now, msg.sentAt);

  /** The trains whose authority is live on the area's clock now. */
  const live = (state: AreaState, run: Run, now: number): Set<TrainId> =>
    new Set(Object.keys(state.trains).filter((t) => (run.renewed.get(t) ?? now) + ttlMs > now));

  /** How far a train may have run past its head in `ms` since a report at `speed`. */
  const reachOf = (speed: number, ms: number): number =>
    emergencyReach(speed, ms, acceleration, layout.lineSpeed);

  /**
   * The emergency stops due on `state` (decision 0025), by each train's last report, `heard`
   * overriding: where its head was, and how far it may have run since it was sent, with
   * `staleAfterMs` more for the clocks; and how far it may have run by when the area first saw
   * each section ahead occupied (T8's hunt).
   */
  const emergencies = (
    state: AreaState,
    run: Run,
    now: number,
    heard: RadioUplink | null = null,
  ): InterlockingEvent[] => {
    const where = new Map<TrainId, Whereabouts>();
    const of = (speed: number, at: number) =>
      emergencyReach(speed, now - at + staleAfterMs, acceleration, layout.lineSpeed);
    const whereabouts = (head: TrainHead, speed: number, at: number): Whereabouts => ({
      head,
      reach: of(speed, at),
      // By the area's clock: the train's may run `staleAfterMs` ahead of it.
      reachBy: (t) => reachOf(speed, Math.max(0, t + staleAfterMs - at)),
    });
    for (const [train, r] of run.reports) where.set(train, whereabouts(r.head, r.speed, r.at));
    if (heard !== null) {
      where.set(heard.train, whereabouts(heard.head, heard.speed, sentAt(heard, now)));
    }
    return emergencyEvents(model, state, where, run.reported, run.occupiedAt);
  };

  /** Renews a train's authority: its deadline is `ttlMs` from now. */
  const renew = (train: TrainId, run: Run, ctx: Ctx): void => {
    run.renewed.set(train, ctx.now());
    run.gone.delete(train);
    ctx.timers.startSingle(`deadline:${train}`, { type: 'deadlinePassed', train }, ttlMs);
  };

  /**
   * A train's report: what it decides persisted first, then the answer, which renews the
   * authority it carries. A train whose deadline has passed has its authority lapse first, and
   * isn't renewed.
   */
  const report = (state: AreaState, msg: RadioUplink, run: Run, ctx: Ctx): AreaEffect => {
    const now = ctx.now();
    if (!run.reported) run.early.set(msg.train, msg);
    const alive = live(state, run, now);
    const known = state.trains[msg.train] !== undefined;
    const lapsing = known && !alive.has(msg.train);
    // What the report says of where the train is comes first, so what it releases sees it.
    run.lengths.set(msg.train, msg.length);
    const ageMs = now - sentAt(msg, now);
    const heardNow = { ...msg, ageMs, reach: reachOf(msg.speed, ageMs) };
    const reported = lapsing ? [] : reportedEvents(model, state, msg.train, heardNow, staleAfterMs);
    const last = run.reports.get(msg.train);
    const stood = lapsing
      ? []
      : stoodOn(model, reported.reduce(model.onEvent, state), msg.train, heardNow, last);
    const at = run.occupiedAt.get(msg.head.section);
    const seen = seenIn(state, msg.train, heardNow, at === undefined ? undefined : now - at);
    const doubts = [...seen, ...reported, ...stood];
    // A section the report clears of suspicion comes known clear, and may release, as it would
    // have when its track circuit went clear.
    const believed = doubts.reduce(model.onEvent, state);
    const heads = new Map([...run.reports].map(([train, r]) => [train, r.head]));
    const freed = doubts.some((e) => e.type === 'suspicionCleared')
      ? releasesOf(model, state, believed, heads.set(msg.train, msg.head))
      : [];
    const heard = freed.reduce(model.onEvent, believed);
    const decided = [
      ...doubts,
      ...freed,
      ...(lapsing
        ? lapseEvents(model, state, msg.train, alive, run.overdue)
        : reportEvents(model, heard, msg, alive, run.overdue)),
    ];
    // Then the stop it lifts, or the stops due now the area knows where the train is.
    const after = decided.reduce(model.onEvent, state);
    const lifted = lapsing ? [] : liftEvents(model, after, msg);
    const stops = emergencies(lifted.reduce(model.onEvent, after), run, now, msg);
    const events = [...decided, ...lifted, ...stops];
    run.reports.set(msg.train, {
      seq: msg.seq,
      head: msg.head,
      speed: msg.speed,
      length: msg.length,
      holds: msg.holds,
      replyTo: msg.replyTo,
      at: sentAt(msg, now),
      occupied: occupiedUnder(model, state, msg),
    });
    const answer = (s: AreaState): void => {
      const reply = downlinkOf(
        model,
        s,
        msg,
        ttlMs,
        run.gone.get(msg.train),
        isAccepted(s, run, msg.train),
      );
      // A stop is renewed as an authority is, so it lasts while the area hears the train, and
      // can't lapse and hand the train on past what stopped it (decision 0025).
      if (reply.type === 'authority' || reply.type === 'emergencyStop') {
        renew(msg.train, run, ctx);
        run.strangers.delete(msg.train);
      } else {
        // A train the area doesn't know leaves no report behind, but where it said it was.
        run.reports.delete(msg.train);
        const { head, speed, length, holds } = msg;
        run.strangers.set(msg.train, { head, speed, length, holds, at: sentAt(msg, now) });
      }
      msg.replyTo.tell(reply);
    };
    if (events.length === 0) {
      answer(state);
      return ctx.none();
    }
    return decide(state, events, ctx, msg.train).thenRun(answer);
  };

  /** A train's deadline may have passed: its authority lapses, if it hasn't been renewed since. */
  const deadline = (state: AreaState, train: TrainId, run: Run, ctx: Ctx): AreaEffect => {
    const alive = live(state, run, ctx.now());
    if (state.trains[train] === undefined || alive.has(train)) return ctx.none();
    return decide(state, lapseEvents(model, state, train, alive, run.overdue), ctx);
  };

  /**
   * A cancelled route's approach locking has run out: it's released, unless a live authority may
   * still reach into it, when it's overdue, and released once none does.
   */
  const approachTimedOut = (
    state: AreaState,
    cmd: Msg<'approachTimedOut'>,
    run: Run,
    ctx: Ctx,
  ): AreaEffect => {
    const reaching = reached(state, live(state, run, ctx.now()));
    const events = approachTimedOutEvents(state, cmd.route, cmd.setting, reaching);
    const key = settingKey(cmd.route, cmd.setting);
    if (events.length === 0 && reaching.has(key)) run.overdue.add(key);
    return decide(state, events, ctx);
  };

  const answer = (ctx: Ctx, to: ActorRef<RouteReply> | undefined, reply: RouteReply) =>
    to === undefined ? ctx.none() : ctx.reply(to, reply);

  /**
   * Journals the indications that change what the area believes, and nothing else, with the
   * releases they bring about in the same append, right after them.
   */
  const indications = (state: AreaState, report: FieldReport, ctx: Ctx): AreaEffect => {
    if (report.area !== area) {
      ctx.log.warn('Ignored indications for another area', { area: report.area });
      return ctx.none();
    }
    const run = runOf(ctx);
    const now = ctx.now();
    run.fieldHeardAt = now;
    for (const value of report.values) run.heard.set(value.id, now);
    // How long each section read occupied up to this report, as the area saw it, those that went
    // occupied in it for none: a train runs no faster than the line allows, so one can only have
    // moved on, or run off the edge, if it had time to (T8's last round).
    // One found occupied, as the area started, has read occupied for longer than it knows.
    const occupiedFor = new Map(
      [...run.occupiedAt].filter(([s]) => !run.foundOccupied.has(s)).map(([s, t]) => [s, now - t]),
    );
    const occupiedSince = new Map([...run.occupiedAt].map(([s, t]) => [s, now - t]));
    for (const value of report.values) {
      if (value.kind !== 'section') continue;
      if (!value.occupied) {
        run.occupiedAt.delete(value.id);
        run.foundOccupied.delete(value.id);
      } else if (!run.occupiedAt.has(value.id)) {
        run.occupiedAt.set(value.id, now);
        // Nor one it suspected: a train may have been in it all along, under a lie that has ended
        // (milestone 7, T8: seed 2009 of chaos `heavy`, b1 in J_T10 for 13 s before it read so,
        // and suspected of vanishing as it ran off the edge, for good).
        if (reads(state, value.id) === false && state.suspect[value.id] === undefined) {
          occupiedFor.set(value.id, 0);
        } else {
          run.foundOccupied.add(value.id);
        }
      }
    }
    const first = report.full && !run.reported;
    if (report.full) run.reported = true;
    const early = first ? [...run.early.values()] : [];
    run.early.clear();
    const values = changedIndications(state, report.values);
    if (values.length === 0) return ctx.none();
    const indicated: InterlockingEvent = { type: 'indicated', values };
    const heads = new Map([...run.reports].map(([train, r]) => [train, r.head]));
    for (const [train, r] of run.strangers) if (now - r.at > ttlMs) run.strangers.delete(train);
    const heard = (r: { speed: number; at: number }) => ({
      ageMs: now - r.at,
      reach: reachOf(r.speed, now - r.at),
    });
    const reports = new Map<TrainId, HeardReport>([
      ...[...run.strangers].map(([train, r]): [TrainId, HeardReport] => [
        train,
        { ...r, ...heard(r) },
      ]),
      ...[...run.reports].map(([train, r]): [TrainId, HeardReport] => [
        train,
        { ...r, ...heard(r) },
      ]),
    ]);
    const after = model.onEvent(state, indicated);
    const cleared = clearingEvents(model, state, after, reports, staleAfterMs, {
      occupiedMs: occupiedFor,
      sinceMs: occupiedSince,
      lengths: run.lengths,
    });
    const doubts = [...cleared, ...heardEarly(cleared.reduce(model.onEvent, after), early, now)];
    const doubted = doubts.reduce(model.onEvent, after);
    const releases = releasesOf(model, state, doubted, heads);
    const stops = emergencies(releases.reduce(model.onEvent, doubted), run, now);
    return decide(state, [indicated, ...doubts, ...releases, ...stops], ctx);
  };

  /**
   * What the reports heard before the field's first full report say of the sections, now they're
   * known: each in turn, as it would have been heard with the sections known, so a section one
   * suspects is suspect for the next.
   */
  const heardEarly = (
    state: AreaState,
    early: readonly RadioUplink[],
    now: number,
  ): InterlockingEvent[] => {
    const events: InterlockingEvent[] = [];
    let s = state;
    for (const msg of early) {
      const ageMs = now - sentAt(msg, now);
      const heard = { ...msg, ageMs, reach: reachOf(msg.speed, ageMs) };
      const doubts = reportedEvents(model, s, msg.train, heard, staleAfterMs).filter(
        (e) => e.type === 'sectionSuspect',
      );
      events.push(...doubts);
      s = doubts.reduce(model.onEvent, s);
    }
    return events;
  };

  type Msg<T extends InterlockingMsg['type']> = Extract<InterlockingMsg, { type: T }>;

  /** Ok after the effect, if anyone asked. */
  const ok = (effect: AreaEffect, to: ActorRef<RouteReply> | undefined): AreaEffect =>
    to === undefined ? effect : effect.thenReply(to, (): RouteReply => ({ ok: true }));

  /**
   * Sets a route, or refuses with the first reason found. Refused until a full report. A boundary
   * route is answered once its neighbour locks its overlap, or refuses to, or `fringeTimeoutMs`
   * has passed.
   */
  const setRoute = (state: AreaState, cmd: Msg<'setRoute'>, run: Run, ctx: Ctx): AreaEffect => {
    const refusal: Refusal | null = run.reported
      ? refusalToSet(model, state, cmd.route)
      : { reason: 'recovering' };
    if (refusal !== null) return answer(ctx, cmd.replyTo, { ok: false, refusal });
    const { route } = cmd;
    const setting = (state.settings[route] ?? 0) + 1;
    const effect = ctx
      .persist({ type: 'routeSet', route, setting })
      .thenRun(afterPersist(state, ctx));
    if (!model.boundary.has(route)) return ok(effect, cmd.replyTo);
    const { replyTo } = cmd;
    return effect.thenRun(() => {
      if (replyTo !== undefined) run.waiting.set(route, { setting, replyTo });
      ctx.timers.startSingle(
        `fringe:${route}`,
        { type: 'fringeTimedOut', route, setting },
        fringeTimeoutMs,
      );
    });
  };

  /** A neighbour's wants: locks and releases persisted, then the answer. */
  const wanted = (state: AreaState, cmd: Msg<'fringeWanted'>, ctx: Ctx): AreaEffect => {
    const neighbour = neighbours.get(cmd.from);
    if (neighbour === undefined) {
      ctx.log.warn("Ignored fringe wants from an area this one doesn't meet", { from: cmd.from });
      return ctx.none();
    }
    const result = answerWanted(model, state, cmd.from, cmd.routes);
    if (result.ignored.length > 0) {
      ctx.log.warn("Ignored wants for routes that aren't boundary routes into this area", {
        from: cmd.from,
        routes: result.ignored,
      });
    }
    const reply = () => {
      neighbour.tell({
        type: 'fringeAnswer',
        from: area,
        locked: result.locked,
        refused: result.refused,
      });
    };
    if (result.events.length === 0) {
      reply();
      return ctx.none();
    }
    // Persisted before the answer, so the journal never lags what the neighbour believes.
    return decide(state, result.events, ctx).thenRun(reply);
  };

  /** A neighbour's answer: what it holds and what it refused, then each waiting reply. */
  const answered = (state: AreaState, cmd: Msg<'fringeAnswer'>, run: Run, ctx: Ctx): AreaEffect => {
    const events = answerEvents(model, state, cmd.from, cmd.locked, cmd.refused);
    const refusals = new Map(cmd.refused.map((r) => [r.route, r.with]));
    return decide(state, events, ctx).thenRun((s) => {
      settle(s, run, refusals);
    });
  };

  /**
   * A neighbour hands on a train: accepted at the signal, journaled before the answer, and counted
   * as renewed, so a train that never reports lapses. One refused isn't answered, and is asked for
   * again.
   */
  const expectTrain = (
    state: AreaState,
    cmd: Msg<'expectTrain'>,
    run: Run,
    ctx: Ctx,
  ): AreaEffect => {
    const neighbour = neighbours.get(cmd.from);
    if (neighbour === undefined) {
      ctx.log.warn("Ignored a train handed on by an area this one doesn't meet", {
        from: cmd.from,
      });
      return ctx.none();
    }
    const events = acceptEvents(model, state, cmd);
    if (events === null) {
      ctx.log.debug('Not yet accepting a train handed on', { train: cmd.train, at: cmd.at });
      return ctx.none();
    }
    const reply = () => {
      neighbour.tell({ type: 'trainExpected', train: cmd.train, at: cmd.at, from: area });
    };
    if (events.length === 0) {
      reply();
      return ctx.none();
    }
    return decide(state, events, ctx).thenRun(() => {
      renew(cmd.train, run, ctx);
      reply();
    });
  };

  /**
   * The next area accepted a train: its renewals say so from now on, and it's told at once, so it
   * reports there before it needs to brake. Ignored for a train no longer bound there.
   */
  const trainExpected = (
    state: AreaState,
    cmd: Msg<'trainExpected'>,
    run: Run,
    ctx: Ctx,
  ): AreaEffect => {
    const train = state.trains[cmd.train];
    const key = acceptedKey(cmd.train, cmd.at);
    const bound =
      train !== undefined &&
      'boundary' in train.end &&
      train.end.boundary === cmd.at &&
      train.end.next === cmd.from;
    if (!bound || run.accepted.has(key)) return ctx.none();
    run.accepted.add(key);
    const last = run.reports.get(cmd.train);
    last?.replyTo.tell(authorityDownlink(model, state, train, last.seq, last.head, ttlMs, true));
    return ctx.none();
  };

  /** A boundary route whose neighbour hasn't answered: `neighbourUnavailable`, if still waiting. */
  const timedOut = (cmd: Msg<'fringeTimedOut'>, run: Run, ctx: Ctx): AreaEffect => {
    const waiting = run.waiting.get(cmd.route);
    if (waiting?.setting === cmd.setting) {
      run.waiting.delete(cmd.route);
      waiting.replyTo.tell({ ok: false, refusal: { reason: 'neighbourUnavailable' } });
    }
    return ctx.none();
  };

  /** Cancels a route, shortening every authority through it to its entrance signal. */
  const cancelRoute = (
    state: AreaState,
    cmd: Msg<'cancelRoute'>,
    run: Run,
    ctx: Ctx,
  ): AreaEffect => {
    const refusal = refusalToCancel(model, state, cmd.route);
    if (refusal !== null) return answer(ctx, cmd.replyTo, { ok: false, refusal });
    const reaching = reached(state, live(state, run, ctx.now()));
    const cancelled = cancelEvents(model, state, cmd.route, reaching);
    const after = cancelled.reduce(model.onEvent, state);
    const events = [...cancelled, ...shortenEvents(model, after, cmd.route)];
    return ok(decide(state, events, ctx), cmd.replyTo);
  };

  /**
   * Each cycle: journals what has gone stale, then sends every output, and subscribes to the field
   * again if it has been quiet for `staleAfterMs`.
   */
  const cycle = (state: AreaState, run: Run, ctx: Ctx): AreaEffect => {
    const now = ctx.now();
    if (now - run.fieldHeardAt >= staleAfterMs) {
      run.fieldHeardAt = now;
      field.tell({ type: 'subscribe', area, replyTo: options.ref ?? ctx.self });
    }
    const ids = staleObjects(model, state, run.heard, now, staleAfterMs);
    const lost: InterlockingEvent[] = ids.length === 0 ? [] : [{ type: 'indicationsLost', ids }];
    const unsure = lost.reduce(model.onEvent, state);
    const doubts = disagreements(unsure, run, now);
    const stops = emergencies(doubts.reduce(model.onEvent, unsure), run, now);
    return decide(state, [...lost, ...doubts, ...stops], ctx).thenRun((s) => {
      resets(s, run, now);
      send(commandsOf(outputsOf(model, s)));
      want(s);
      expect(s, run);
    });
  };

  /**
   * The sections whose two detectors have disagreed for two cycles or more, made suspect, as the
   * cycle sees them (decision 0023): longer than a train takes to pass a joint.
   */
  const disagreements = (state: AreaState, run: Run, now: number): InterlockingEvent[] => {
    const found = new Set(detectorsDisagree(model, state));
    for (const section of run.disagreeing.keys()) {
      if (!found.has(section)) run.disagreeing.delete(section);
    }
    const events: InterlockingEvent[] = [];
    for (const section of found) {
      const since = run.disagreeing.get(section) ?? now;
      run.disagreeing.set(section, since);
      if (now - since >= 2 * cycleMs && state.suspect[section] === undefined) {
        events.push({ type: 'sectionSuspect', section, why: 'detectors' });
      }
    }
    return events;
  };

  /**
   * Asks the field to reset each disturbed axle counter whose track circuit has read clear for a
   * cycle, its section not suspect, at most once each `staleAfterMs` (decision 0024). A command,
   * like a throw, so not journaled: what's due follows from the state and the run.
   */
  const resets = (state: AreaState, run: Run, now: number): void => {
    const due = new Set(resetsAgreed(model, state));
    for (const section of run.resettable.keys()) {
      if (!due.has(section)) run.resettable.delete(section);
    }
    for (const section of due) {
      const since = run.resettable.get(section) ?? now;
      run.resettable.set(section, since);
      const asked = run.resetAt.get(section) ?? -Infinity;
      if (now - since < cycleMs || now - asked < staleAfterMs) continue;
      run.resetAt.set(section, now);
      field.tell({ type: 'resetAxleCounter', section });
    }
  };

  /**
   * Journals a signal cleared, with the extension of the authority it allows in the same append,
   * before any train hears of it. Ignored for a setting that's over, a route that has cleared, or
   * one no longer clear.
   */
  const clearSignal = (state: AreaState, cmd: Msg<'clearSignal'>, ctx: Ctx): AreaEffect => {
    const { route, setting } = cmd;
    const may = routesToClear(model, state).some(([r, n]) => r === route && n === setting);
    if (!may) return ctx.none();
    return decide(state, [{ type: 'signalCleared', route, setting }], ctx);
  };

  /** A release timer that has run out. */
  const releaseTimer = (
    state: AreaState,
    cmd: Msg<'approachTimedOut' | 'overlapTimedOut'>,
    run: Run,
    ctx: Ctx,
  ): AreaEffect =>
    cmd.type === 'approachTimedOut'
      ? approachTimedOut(state, cmd, run, ctx)
      : decide(state, overlapTimedOutEvents(model, state, cmd.route, cmd.setting), ctx);

  /**
   * A neighbour's wants or answer (decision 0013), a train handed on, or a train's report or
   * deadline (0011).
   */
  const neighbourOrTrain = (
    state: AreaState,
    cmd: Msg<
      | 'fringeWanted'
      | 'fringeAnswer'
      | 'fringeTimedOut'
      | 'expectTrain'
      | 'trainExpected'
      | 'report'
      | 'deadlinePassed'
    >,
    run: Run,
    ctx: Ctx,
  ): AreaEffect => {
    switch (cmd.type) {
      case 'fringeWanted':
        return wanted(state, cmd, ctx);
      case 'fringeAnswer':
        return answered(state, cmd, run, ctx);
      case 'fringeTimedOut':
        return timedOut(cmd, run, ctx);
      case 'expectTrain':
        return expectTrain(state, cmd, run, ctx);
      case 'trainExpected':
        return trainExpected(state, cmd, run, ctx);
      case 'report':
        return report(state, cmd, run, ctx);
      case 'deadlinePassed':
        return deadline(state, cmd.train, run, ctx);
    }
  };

  /**
   * What waited in the mailbox while the journal replayed, and then `start`. The state still holds
   * what the area knew before it stopped, so nothing here may act on it.
   */
  const beforeStart = (state: AreaState, cmd: InterlockingMsg, run: Run, ctx: Ctx): AreaEffect => {
    switch (cmd.type) {
      case 'start': {
        run.started = true;
        const fresh = model.onEvent(state, STARTED);
        return ctx.persist(STARTED).thenRun((s) => {
          afterPersist(fresh, ctx)(s);
          want(s);
        });
      }
      case 'setRoute':
        return answer(ctx, cmd.replyTo, { ok: false, refusal: { reason: 'recovering' } });
      case 'cancelRoute':
        // Always succeeds on a route that's set, so it waits until `started` is persisted.
        ctx.self.tell(cmd);
        return ctx.none();
      case 'status':
        return ctx.reply(cmd.replyTo, status(model.onEvent(state, STARTED), run));
      case 'report':
        // Unanswered, as before: the train reports again. But what it says of the sections is
        // heard once the field has reported them.
        run.early.set(cmd.train, cmd);
        return ctx.none();
      default:
        // Indications for the run before, and its timers and `clearSignal`s: what they'd act on
        // is forgotten, and whatever is still due follows from state again. A neighbour's wants
        // and answers, and trains it hands on and their answers, come again within a cycle.
        return ctx.none();
    }
  };

  return persistentActor<InterlockingMsg, InterlockingEvent, AreaState>({
    id: areaStreamId(layout, area),
    persistence,
    initial: model.initial,
    onEvent: model.onEvent,
    ...(persistence.snapshots === undefined
      ? {}
      : { snapshots: { every: snapshotEvery, version: AREA_SNAPSHOT_VERSION } }),

    onCommand(state, cmd, ctx): AreaEffect {
      const run = runOf(ctx);
      if (!run.started) return beforeStart(state, cmd, run, ctx);
      switch (cmd.type) {
        case 'start':
          return ctx.none();
        case 'setRoute':
          return setRoute(state, cmd, run, ctx);
        case 'cancelRoute':
          return cancelRoute(state, cmd, run, ctx);
        case 'status':
          return ctx.reply(cmd.replyTo, status(state, run));
        case 'indications':
          return indications(state, cmd, ctx);
        case 'cycle':
          return cycle(state, run, ctx);
        case 'clearSignal':
          return clearSignal(state, cmd, ctx);
        // Each is ignored for a setting that's over, or a route that has moved on.
        case 'approachTimedOut':
        case 'overlapTimedOut':
          return releaseTimer(state, cmd, run, ctx);
        default:
          return neighbourOrTrain(state, cmd, run, ctx);
      }
    },

    onSignal(state, signal, ctx) {
      if (signal.type === 'postStop') {
        runs.delete(ctx.self.path);
        return;
      }
      if (signal.type !== 'recoveryCompleted') return;
      runs.set(ctx.self.path, {
        started: false,
        reported: false,
        heard: new Map(),
        waiting: new Map(),
        // Every authority counts as granted now, as it can't know when it last renewed one.
        renewed: new Map(Object.keys(state.trains).map((t) => [t, ctx.now()])),
        reports: new Map(),
        strangers: new Map(),
        lengths: new Map(),
        gone: new Map(),
        overdue: new Set(),
        accepted: new Set(),
        fieldHeardAt: ctx.now(),
        disagreeing: new Map(),
        resettable: new Map(),
        resetAt: new Map(),
        early: new Map(),
        occupiedAt: new Map(),
        foundOccupied: new Set(),
      });
      for (const train of Object.keys(state.trains)) {
        ctx.timers.startSingle(`deadline:${train}`, { type: 'deadlinePassed', train }, ttlMs);
      }
      // Told first, so `started` is persisted before the field's first report arrives.
      ctx.self.tell({ type: 'start' });
      field.tell({ type: 'subscribe', area, replyTo: options.ref ?? ctx.self });
      ctx.timers.startPeriodic('cycle', { type: 'cycle' }, cycleMs);
      // As `started` will leave it: every signal at danger, and no points worked until their
      // section and detection are known again. Release timers start again in full.
      const fresh = model.onEvent(state, STARTED);
      for (const { key, msg } of timersOf(model, fresh)) {
        ctx.timers.startSingle(key, msg, delays[msg.type]);
      }
      send(commandsOf(outputsOf(model, fresh)));
    },
  });
}
