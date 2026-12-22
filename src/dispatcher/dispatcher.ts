// The dispatcher: one persistent actor that runs a timetable (decision 0014). Every `pollMs` it asks
// each area for its status, and from that and its journal decides which routes to ask for, which
// single-line stretches to claim, which trains to turn round, and which routes left releasing by a
// train that ran through while its area was down to cancel. Paused, it polls nothing and so does
// nothing, until it's told to resume. It never commands the plant, and has
// no power a signaller lacks: a `setRoute`, a `cancelRoute`, or a train's `changeEnds`.
import type { ActorDef, ActorRef } from '@kylewillett/troupe';
import {
  persistentActor,
  type Effect,
  type Persistence,
  type PersistentContext,
  type PersistentState,
} from '@kylewillett/troupe/persistence';
import type { AreaStatus, InterlockingMsg, RouteReply } from '../interlocking/index.js';
import type { AreaId, RouteId, SignalId } from '../layout/index.js';
import {
  workingAt,
  type Headcode,
  type TimetablePlan,
  type TimetableTrainId,
  type WorkingPlan,
} from '../timetable/index.js';
import { decide, viewOf } from './decide.js';
import { INITIAL_DISPATCHER_STATE, onDispatcherEvent } from './fold.js';
import type { DispatcherInternals } from './planted.js';
import type {
  ChangeEnds,
  DispatcherEvent,
  DispatcherMsg,
  DispatcherState,
  DispatcherStatus,
} from './protocol.js';

export interface DispatcherOptions {
  /** The timetable, laid out on its layout, as `loadTimetable` gives it. */
  readonly plan: TimetablePlan;
  /** Where the dispatcher's journal is kept. */
  readonly persistence: Persistence;
  /** Each area of the layout: in a cluster, its entity ref. */
  readonly areas: Readonly<Record<AreaId, ActorRef<InterlockingMsg>>>;
  /**
   * Reaches the computer of any train of the timetable, of any cycle: in a cluster, its entity
   * ref. Called as the dispatcher needs one, so a repeating timetable's trains needn't be listed.
   */
  readonly trains: (train: TimetableTrainId) => ActorRef<ChangeEnds>;
  /** The name of the node the dispatcher runs on, for its status. Default none. */
  readonly node?: string;
  /** How often it polls the areas, in ms. Default 1,000. */
  readonly pollMs?: number;
  /** How long it waits for an area's status, in ms. Default `pollMs`. */
  readonly statusTimeoutMs?: number;
  /** How long it waits for an area to answer `setRoute`, in ms. Default 5,000. */
  readonly routeTimeoutMs?: number;
  /** When the timetable's time 0 is, on the dispatcher's clock, in ms. Default 0. */
  readonly startsAt?: number;
}

export const DEFAULT_POLL_MS = 1_000;
export const DEFAULT_ROUTE_TIMEOUT_MS = 5_000;

/**
 * What the dispatcher logs that a signaller wants to hear, as a contract: the demo's log tells
 * them (milestone 3, T5). `refused` comes with `{ working, route, reply }`, the reply null if none
 * came in time, on every poll the route is refused; `cancelling` with `{ route, area }`, on every
 * poll it's left with nothing to do.
 */
export const DISPATCHER_LOG = {
  refused: 'A route was not set',
  cancelling: 'Cancelling a route left with nothing to do',
} as const;

/** What one run of the dispatcher knows that its journal doesn't: what it's waiting for. */
interface Run {
  /** The poll waiting for the areas' answers, or null between polls. */
  polling: number | null;
  /** How many polls this run has made. */
  polls: number;
  /** The answers to the current poll so far, by area. */
  readonly answers: Map<AreaId, AreaStatus | null>;
  /** Routes asked for and not yet answered. */
  readonly pending: Set<RouteId>;
  /**
   * Routes refused for a conflict and still wanted, the longest waiting first, so one that laps
   * gives way. A restart forgets them, which costs a train its turn at most once.
   */
  waiting: readonly RouteId[];
}

/** The journal stream of a timetable's dispatcher: `dispatcher-<timetable id>`. */
export function dispatcherStreamId(plan: TimetablePlan): string {
  return `dispatcher-${plan.timetable.id}`;
}

function positiveMs(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive whole number of ms, got ${String(value)}`);
  }
  return value;
}

type Ctx = PersistentContext<DispatcherMsg, DispatcherEvent, DispatcherState>;
type DispatcherEffect = Effect<DispatcherEvent, DispatcherState>;

/**
 * The persistent actor that runs a timetable. On every start it replays its journal, then polls
 * the areas every `pollMs`, one poll at a time, and acts on what they say. What it decides is
 * journaled before it asks for a route or tells a train, so a restarted dispatcher never gives one
 * stretch to two trains, and waits out no dwell twice. Where trains are it learns from the areas
 * again.
 * @throws RangeError at once if `areas` lacks an area of the layout, any ms option isn't a positive
 * whole number, or `startsAt` isn't a whole number.
 */
export function dispatcher(
  options: DispatcherOptions,
  internals: DispatcherInternals = {},
): ActorDef<DispatcherMsg, PersistentState<DispatcherState>> {
  const { plan, persistence, areas, trains } = options;
  const pollMs = positiveMs('pollMs', options.pollMs ?? DEFAULT_POLL_MS);
  const statusTimeoutMs = positiveMs('statusTimeoutMs', options.statusTimeoutMs ?? pollMs);
  const routeTimeoutMs = positiveMs(
    'routeTimeoutMs',
    options.routeTimeoutMs ?? DEFAULT_ROUTE_TIMEOUT_MS,
  );
  const startsAt = options.startsAt ?? 0;
  if (!Number.isSafeInteger(startsAt)) {
    throw new RangeError(`startsAt must be a whole number of ms, got ${String(startsAt)}`);
  }
  const areaIds = plan.layout.areas.map((a) => a.id);
  const missingArea = areaIds.find((a) => areas[a] === undefined);
  if (missingArea !== undefined) throw new RangeError(`areas has no ref for area ${missingArea}`);
  const node = options.node ?? null;

  const runs = new Map<string, Run>();
  const runOf = (ctx: Ctx): Run => {
    const run = runs.get(ctx.self.path);
    if (run === undefined) throw new Error(`${ctx.self.path} has no run: recovery didn't complete`);
    return run;
  };

  /**
   * Asks every area for its status, each piped on its own, so it stays on the scheduler, and each
   * giving null if it doesn't answer in time. One poll at a time.
   */
  const poll = (run: Run, ctx: Ctx): DispatcherEffect => {
    if (run.polling !== null) return ctx.none();
    run.polls += 1;
    const id = run.polls;
    run.polling = id;
    run.answers.clear();
    for (const area of areaIds) {
      const asked = (areas[area] as ActorRef<InterlockingMsg>).ask<AreaStatus>(
        (replyTo) => ({ type: 'status', replyTo }),
        { timeoutMs: statusTimeoutMs },
      );
      ctx.pipeToSelf(asked, (result) => ({
        type: 'statusAnswered',
        poll: id,
        area,
        status: result.ok ? result.value : null,
      }));
    }
    return ctx.none();
  };

  /** One area's answer to the current poll: once every area has answered, the poll is decided. */
  const statusAnswered = (
    state: DispatcherState,
    cmd: Extract<DispatcherMsg, { type: 'statusAnswered' }>,
    run: Run,
    ctx: Ctx,
  ): DispatcherEffect => {
    if (cmd.poll !== run.polling) return ctx.none();
    run.answers.set(cmd.area, cmd.status);
    if (run.answers.size < areaIds.length) return ctx.none();
    return polled(state, [...run.answers.values()], run, ctx);
  };

  /** Decides on what the areas said: persisted first, then the asks and the trains told. */
  const polled = (
    state: DispatcherState,
    statuses: readonly (AreaStatus | null)[],
    run: Run,
    ctx: Ctx,
  ): DispatcherEffect => {
    run.polling = null;
    const view = viewOf(plan, statuses);
    const { events, asks, cancels, changeEnds } = decide(
      plan,
      state,
      view,
      ctx.now() - startsAt,
      run.pending,
      internals.planted ?? null,
      run.waiting,
    );
    // A route its train no longer asks for has no turn to keep.
    const wanted = new Set([...run.pending, ...asks.map((a) => a.route)]);
    run.waiting = run.waiting.filter((r) => wanted.has(r));
    const act = (): void => {
      for (const { working, route, area } of asks) {
        run.pending.add(route);
        const reply = (areas[area] as ActorRef<InterlockingMsg>).ask<RouteReply>(
          (replyTo) => ({ type: 'setRoute', route, replyTo }),
          { timeoutMs: routeTimeoutMs },
        );
        ctx.pipeToSelf(reply, (result) => ({
          type: 'routeAnswered',
          working,
          route,
          reply: result.ok ? result.value : null,
        }));
      }
      for (const { route, area } of cancels) {
        ctx.log.info(DISPATCHER_LOG.cancelling, { route, area });
        (areas[area] as ActorRef<InterlockingMsg>).tell({ type: 'cancelRoute', route });
      }
      for (const { train, berth } of changeEnds) {
        trains(train).tell({ type: 'changeEnds', berth });
      }
    };
    if (events.length === 0) {
      act();
      return ctx.none();
    }
    return ctx.persist(...events).thenRun(act);
  };

  /** A route was set or refused: what a route set means for its working is journaled. */
  const answered = (
    state: DispatcherState,
    cmd: Extract<DispatcherMsg, { type: 'routeAnswered' }>,
    run: Run,
    ctx: Ctx,
  ): DispatcherEffect => {
    run.pending.delete(cmd.route);
    const conflict = cmd.reply !== null && !cmd.reply.ok && cmd.reply.refusal.reason === 'conflict';
    if (!conflict) run.waiting = run.waiting.filter((r) => r !== cmd.route);
    else if (!run.waiting.includes(cmd.route)) run.waiting = [...run.waiting, cmd.route];
    if (cmd.reply === null || !cmd.reply.ok) {
      ctx.log.debug(DISPATCHER_LOG.refused, {
        working: cmd.working,
        route: cmd.route,
        reply: cmd.reply,
      });
      return ctx.none();
    }
    const events = routeSetEvents(state, workingAt(plan, cmd.working), cmd.working, cmd.route);
    return events.length === 0 ? ctx.none() : ctx.persist(...events);
  };

  return persistentActor<DispatcherMsg, DispatcherEvent, DispatcherState>({
    id: dispatcherStreamId(plan),
    persistence,
    initial: INITIAL_DISPATCHER_STATE,
    onEvent: onDispatcherEvent,
    onCommand(state, cmd, ctx): DispatcherEffect {
      const run = runOf(ctx);
      switch (cmd.type) {
        case 'status':
          return ctx.reply<DispatcherStatus>(cmd.replyTo, { ...state, node });
        case 'wake':
          return ctx.none();
        case 'pause':
        case 'resume': {
          const paused = cmd.type === 'pause';
          if (state.paused === paused) return ctx.none();
          ctx.log.info(paused ? 'Paused' : 'Resumed');
          return ctx.persist({ type: paused ? 'paused' : 'resumed' });
        }
        case 'poll':
          return state.paused ? ctx.none() : poll(run, ctx);
        case 'statusAnswered':
          return statusAnswered(state, cmd, run, ctx);
        case 'routeAnswered':
          return answered(state, cmd, run, ctx);
      }
    },
    onSignal(_state, signal, ctx) {
      if (signal.type === 'postStop') {
        runs.delete(ctx.self.path);
        return;
      }
      if (signal.type !== 'recoveryCompleted') return;
      runs.set(ctx.self.path, {
        polling: null,
        polls: 0,
        answers: new Map(),
        pending: new Set(),
        waiting: [],
      });
      ctx.timers.startPeriodic('poll', { type: 'poll' }, pollMs);
    },
  });
}

/** Whether a working that laps has left a call behind: any it has departed from but `signal`'s. */
function callBehind(
  state: DispatcherState,
  working: WorkingPlan | undefined,
  signal: SignalId | undefined,
): boolean {
  if (working?.laps !== true) return false;
  const calls = Object.entries(state.workings[working.headcode]?.calls ?? {});
  return calls.some(([s, call]) => call.departed && s !== signal);
}

/** Whether a route is the last of a working that leaves the railway: one that forms no other and doesn't lap. */
const leavesBy = (working: WorkingPlan | undefined, route: RouteId): boolean =>
  working?.forms === null && !working.laps && working.routes.at(-1)?.id === route;

/**
 * What a route set for a working means: a route out of a call the train was seen at is its
 * departure, and the last route of a working that leaves the railway makes it leaving. For one that
 * laps, a route from anywhere but the call it last left means that call is behind it, and to be
 * made again next time round.
 */
function routeSetEvents(
  state: DispatcherState,
  working: WorkingPlan | undefined,
  h: Headcode,
  route: RouteId,
): DispatcherEvent[] {
  const progress = state.workings[h];
  const signal = working?.routes.find((r) => r.id === route)?.entrance;
  const seen = signal === undefined ? undefined : progress?.calls[signal];
  const events: DispatcherEvent[] = [];
  if (callBehind(state, working, signal)) events.push({ type: 'callsRenewed', working: h });
  if (signal !== undefined && seen !== undefined && !seen.departed) {
    events.push({ type: 'departed', working: h, signal });
  }
  if (leavesBy(working, route) && progress?.phase === 'started')
    events.push({ type: 'leaving', working: h });
  return events;
}
