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
import type { AreaId, Layout } from '../layout/index.js';
import {
  areaModel,
  changedCommands,
  changedIndications,
  commandsOf,
  outputsOf,
  refusalToCancel,
  refusalToSet,
  routesToClear,
  statusOf,
} from './fold.js';
import type { AreaState, InterlockingEvent, InterlockingMsg, RouteReply } from './protocol.js';
import {
  approachTimedOutEvents,
  cancelEvents,
  newTimers,
  overlapTimedOutEvents,
  releasesOf,
} from './release.js';

export interface InterlockingOptions {
  readonly layout: Layout;
  /** The area this actor controls. */
  readonly area: AreaId;
  /** The field actor. Captured here, since refs aren't plain values and can't go in state. */
  readonly field: ActorRef<FieldCommand>;
  /** Where the area's journal is kept. */
  readonly persistence: Persistence;
  /** How often every output is sent again, in ms. Default 500. */
  readonly cycleMs?: number;
  /** How long a cancelled route stays approach locked, in ms. Default 120,000. */
  readonly approachReleaseMs?: number;
  /** How long an overlap stays locked once the train occupies the route's last section, in ms.
   * Default 30,000. */
  readonly overlapReleaseMs?: number;
}

export const DEFAULT_AREA_CYCLE_MS = 500;
export const DEFAULT_APPROACH_RELEASE_MS = 120_000;
export const DEFAULT_OVERLAP_RELEASE_MS = 30_000;

/** A whole number of ms above 0, or a RangeError naming the option. */
function positiveMs(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive whole number of ms, got ${String(value)}`);
  }
  return value;
}

/** The journal stream of an area: `area-<layout id>-<area id>`. */
export function areaStreamId(layout: Layout, area: AreaId): string {
  return `area-${layout.id}-${area}`;
}

type Ctx = PersistentContext<InterlockingMsg, InterlockingEvent, AreaState>;
type AreaEffect = Effect<InterlockingEvent, AreaState>;

/**
 * The persistent actor for one area of a layout. On every start it subscribes to the field and
 * sends every output, then sends them all again every `cycleMs`.
 * @throws RangeError at once if the layout has no such area, or `cycleMs`, `approachReleaseMs`
 * or `overlapReleaseMs` isn't a positive whole number.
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
  const model = areaModel(layout, area);

  const send = (commands: readonly FieldControl[]): void => {
    for (const command of commands) field.tell(command);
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
    const values = changedIndications(state, report.values);
    if (values.length === 0) return ctx.none();
    const indicated: InterlockingEvent = { type: 'indicated', values };
    const releases = releasesOf(model, state, model.onEvent(state, indicated));
    return decide(state, [indicated, ...releases], ctx);
  };

  return persistentActor<InterlockingMsg, InterlockingEvent, AreaState>({
    id: areaStreamId(layout, area),
    persistence,
    initial: model.initial,
    onEvent: model.onEvent,

    onCommand(state, cmd, ctx): AreaEffect {
      switch (cmd.type) {
        case 'setRoute': {
          const refusal = refusalToSet(model, state, cmd.route);
          if (refusal !== null) return answer(ctx, cmd.replyTo, { ok: false, refusal });
          const setting = (state.settings[cmd.route] ?? 0) + 1;
          const effect = ctx
            .persist({ type: 'routeSet', route: cmd.route, setting })
            .thenRun(afterPersist(state, ctx));
          return cmd.replyTo === undefined
            ? effect
            : effect.thenReply(cmd.replyTo, (): RouteReply => ({ ok: true }));
        }
        case 'cancelRoute': {
          const refusal = refusalToCancel(model, state, cmd.route);
          if (refusal !== null) return answer(ctx, cmd.replyTo, { ok: false, refusal });
          const effect = decide(state, cancelEvents(model, state, cmd.route), ctx);
          return cmd.replyTo === undefined
            ? effect
            : effect.thenReply(cmd.replyTo, (): RouteReply => ({ ok: true }));
        }
        case 'status':
          return ctx.reply(cmd.replyTo, statusOf(model, state));
        case 'indications':
          return indications(state, cmd, ctx);
        case 'cycle':
          return ctx.none().thenRun((s) => {
            send(commandsOf(outputsOf(model, s)));
          });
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
      }
    },

    onSignal(state, signal, ctx) {
      if (signal.type !== 'recoveryCompleted') return;
      field.tell({ type: 'subscribe', area, replyTo: ctx.self });
      ctx.timers.startPeriodic('cycle', { type: 'cycle' }, cycleMs);
      send(commandsOf(outputsOf(model, state)));
    },
  });
}
