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
import type { FieldCommand, FieldControl, FieldReport } from '../field/index.js';
import type { AreaId, Layout, RouteId } from '../layout/index.js';
import {
  areaModel,
  changedCommands,
  changedIndications,
  commandsOf,
  outputsOf,
  refusalToCancel,
  refusalToSet,
  routesToClear,
  staleObjects,
  statusOf,
  type AreaModel,
} from './fold.js';
import { answerEvents, answerWanted, fringeWanted, sameWanted } from './fringe.js';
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
}

export const DEFAULT_AREA_CYCLE_MS = 500;
export const DEFAULT_APPROACH_RELEASE_MS = 120_000;
export const DEFAULT_OVERLAP_RELEASE_MS = 30_000;
export const DEFAULT_STALE_AFTER_MS = 2_000;
export const DEFAULT_SNAPSHOT_EVERY = 500;
export const DEFAULT_FRINGE_TIMEOUT_MS = 2_000;

/** The version of `AreaState`'s shape in snapshots. Bump it whenever that shape changes. */
export const AREA_SNAPSHOT_VERSION = 2;

const STARTED: InterlockingEvent = { type: 'started' };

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
}

/** A whole number above 0, or a RangeError naming the option. */
function positive(name: string, value: number, unit = ' of ms'): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive whole number${unit}, got ${String(value)}`);
  }
  return value;
}
const positiveMs = (name: string, value: number) => positive(name, value);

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
 * @throws RangeError at once if the layout has no such area, `neighbours` lacks one it meets, or
 * any ms option or `snapshotEvery` isn't a positive whole number.
 */
export function interlocking(
  options: InterlockingOptions,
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
  const model = areaModel(layout, area);
  const neighbours = neighboursOf(model, options.neighbours ?? {});
  const node = options.node ?? null;
  const status = (state: AreaState): AreaStatus => ({ ...statusOf(model, state), node });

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
    (before: AreaState, ctx: Ctx) =>
    (state: AreaState): void => {
      send(changedCommands(outputsOf(model, before), outputsOf(model, state)));
      if (!sameWanted(fringeWanted(model, before), fringeWanted(model, state))) want(state);
      for (const { key, msg } of newTimers(model, before, state)) {
        ctx.timers.startSingle(key, msg, delays[msg.type]);
      }
      for (const [route, setting] of routesToClear(model, state)) {
        ctx.self.tell({ type: 'clearSignal', route, setting });
      }
    };

  /** Persists the events, if there are any, then does what follows a persist. */
  const decide = (state: AreaState, events: InterlockingEvent[], ctx: Ctx): AreaEffect =>
    events.length === 0 ? ctx.none() : ctx.persist(...events).thenRun(afterPersist(state, ctx));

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
    for (const value of report.values) run.heard.set(value.id, now);
    if (report.full) run.reported = true;
    const values = changedIndications(state, report.values);
    if (values.length === 0) return ctx.none();
    const indicated: InterlockingEvent = { type: 'indicated', values };
    const releases = releasesOf(model, state, model.onEvent(state, indicated));
    return decide(state, [indicated, ...releases], ctx);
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

  /** A boundary route whose neighbour hasn't answered: `neighbourUnavailable`, if still waiting. */
  const timedOut = (cmd: Msg<'fringeTimedOut'>, run: Run, ctx: Ctx): AreaEffect => {
    const waiting = run.waiting.get(cmd.route);
    if (waiting?.setting === cmd.setting) {
      run.waiting.delete(cmd.route);
      waiting.replyTo.tell({ ok: false, refusal: { reason: 'neighbourUnavailable' } });
    }
    return ctx.none();
  };

  const cancelRoute = (state: AreaState, cmd: Msg<'cancelRoute'>, ctx: Ctx): AreaEffect => {
    const refusal = refusalToCancel(model, state, cmd.route);
    if (refusal !== null) return answer(ctx, cmd.replyTo, { ok: false, refusal });
    return ok(decide(state, cancelEvents(model, state, cmd.route), ctx), cmd.replyTo);
  };

  /** Each cycle: journals what has gone stale, then sends every output. */
  const cycle = (state: AreaState, run: Run, ctx: Ctx): AreaEffect => {
    const ids = staleObjects(model, state, run.heard, ctx.now(), staleAfterMs);
    const lost: InterlockingEvent[] = ids.length === 0 ? [] : [{ type: 'indicationsLost', ids }];
    return decide(state, lost, ctx).thenRun((s) => {
      send(commandsOf(outputsOf(model, s)));
      want(s);
    });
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
        return ctx.reply(cmd.replyTo, status(model.onEvent(state, STARTED)));
      default:
        // Indications for the run before, and its timers and `clearSignal`s: what they'd act on
        // is forgotten, and whatever is still due follows from state again. A neighbour's wants
        // and answers come again within a cycle.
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
          return cancelRoute(state, cmd, ctx);
        case 'status':
          return ctx.reply(cmd.replyTo, status(state));
        case 'indications':
          return indications(state, cmd, ctx);
        case 'cycle':
          return cycle(state, run, ctx);
        case 'clearSignal': {
          const { route, setting } = cmd;
          // Ignored for a setting that's over, a route that has cleared, or one no longer clear.
          const may = routesToClear(model, state).some(([r, n]) => r === route && n === setting);
          if (!may) return ctx.none();
          return ctx
            .persist({ type: 'signalCleared', route, setting })
            .thenRun(afterPersist(state, ctx));
        }
        // Each is ignored for a setting that's over, or a route that has moved on.
        case 'approachTimedOut':
          return decide(state, approachTimedOutEvents(state, cmd.route, cmd.setting), ctx);
        case 'overlapTimedOut':
          return decide(state, overlapTimedOutEvents(model, state, cmd.route, cmd.setting), ctx);
        case 'fringeWanted':
          return wanted(state, cmd, ctx);
        case 'fringeAnswer':
          return answered(state, cmd, run, ctx);
        case 'fringeTimedOut':
          return timedOut(cmd, run, ctx);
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
      });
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
