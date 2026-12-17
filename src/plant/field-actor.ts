// The field actor: the plant's side of the field, and the only way the control system reaches it
// (decisions 0001 and 0010). It works the plant's controls when commanded, and tells each area's
// subscriber its indications: in full when it subscribes, then what changed on each tick that
// changed something, and in full again every cycleMs.
import { actor, type ActorContext, type ActorDef, type ActorRef } from '@kylewillett/troupe';
import type { FieldControl, FieldMsg, FieldReport, Indication } from '../field/index.js';
import type { AreaId } from '../layout/index.js';
import { forwarding } from './forwarding.js';
import type { Plant } from './types.js';

export interface FieldActorOptions {
  /** How often each subscriber gets a full report, in ms of the plant's time. Default 500. */
  cycleMs?: number;
  /**
   * The one area this field actor serves, as each area's `field` entity in a cluster does. A
   * subscription to any other is logged and dropped. Default: every area of the plant.
   */
  area?: AreaId;
}

export const DEFAULT_CYCLE_MS = 500;

/** One area's subscriber, as the field actor keeps it. Plain data: the ref lives in a child. */
interface Subscription {
  /** The name of the child that forwards reports to the subscriber. */
  readonly forwarder: string;
  /** What the subscriber was last told, in the order the plant reads them. */
  readonly values: readonly Indication[];
  /** When it last had a full report, in ms. */
  readonly fullAt: number;
}

export interface FieldActorState {
  readonly subscriptions: Readonly<Record<AreaId, Subscription>>;
  /** How many forwarders have been spawned, so each gets a name of its own. */
  readonly forwarders: number;
}

/**
 * The field actor for a plant. Spawn it once per plant. A command naming points, a signal, an axle
 * counter or an area the plant doesn't have is logged and dropped, since a throw would stop the
 * field and leave every area to go stale. A restart forgets its subscribers, which then go stale
 * too, as they would if the field went quiet.
 * @throws RangeError at once if `cycleMs` isn't a positive number, or `area` isn't one of the
 * plant's.
 */
export function fieldActor(
  plant: Plant,
  options: FieldActorOptions = {},
): ActorDef<FieldMsg, FieldActorState> {
  const cycleMs = options.cycleMs ?? DEFAULT_CYCLE_MS;
  if (!Number.isFinite(cycleMs) || cycleMs <= 0) {
    throw new RangeError(`cycleMs must be a positive number of ms, got ${String(cycleMs)}`);
  }
  const areas = new Set(plant.layout.areas.map((a) => a.id));
  const only = options.area;
  if (only !== undefined && !areas.has(only)) {
    throw new RangeError(`Layout ${plant.layout.id} has no area ${only}`);
  }
  const points = new Set(plant.layout.points.map((p) => p.id));
  const signals = new Set(plant.layout.signals.map((s) => s.id));
  const counters = new Set(
    plant.layout.sections.filter((s) => s.axleCounter === true).map((s) => s.id),
  );
  // Each spawned field actor's way to stop hearing the plant's ticks, keyed by its ref, which a
  // restart keeps. A function can't go in state.
  const listening = new Map<ActorRef<FieldMsg>, () => void>();

  /** Works a control on the plant, or logs and drops one naming what the plant doesn't have. */
  const work = (control: FieldControl, ctx: ActorContext<FieldMsg>): void => {
    const dropped: [string, Record<string, string>] | null =
      control.type === 'throw'
        ? points.has(control.points)
          ? null
          : ['Dropped a throw of unknown points', { points: control.points }]
        : control.type === 'aspect'
          ? signals.has(control.signal)
            ? null
            : ['Dropped an aspect for an unknown signal', { signal: control.signal }]
          : counters.has(control.section)
            ? null
            : ['Dropped a reset for a section with no axle counter', { section: control.section }];
    if (dropped === null) plant.field.command(control);
    else ctx.log.warn(...dropped);
  };

  const report = (ctx: ActorContext<FieldMsg>, forwarder: string, message: FieldReport): void => {
    (ctx.child(forwarder) as ActorRef<FieldReport> | undefined)?.tell(message);
  };

  return actor<FieldMsg, FieldActorState>({
    initial(ctx) {
      listening.get(ctx.self)?.();
      listening.set(
        ctx.self,
        plant.field.onTick((at) => {
          ctx.self.tell({ type: 'tick', at });
        }),
      );
      return { subscriptions: {}, forwarders: 0 };
    },

    receive(state, msg, ctx) {
      switch (msg.type) {
        case 'subscribe': {
          const { area, replyTo } = msg;
          if (!areas.has(area)) {
            ctx.log.warn('Dropped a subscription to an unknown area', { area });
            return state;
          }
          if (only !== undefined && area !== only) {
            ctx.log.warn('Dropped a subscription to another area', { area, serves: only });
            return state;
          }
          const old = state.subscriptions[area];
          const oldRef = old === undefined ? undefined : ctx.child(old.forwarder);
          if (oldRef !== undefined) ctx.stop(oldRef);
          const forwarder = `subscriber-${String(state.forwarders + 1)}`;
          ctx.spawn(forwarding(replyTo), forwarder);
          const values = plant.field.read(area);
          report(ctx, forwarder, { type: 'indications', area, full: true, values });
          return {
            subscriptions: {
              ...state.subscriptions,
              [area]: { forwarder, values, fullAt: ctx.now() },
            },
            forwarders: state.forwarders + 1,
          };
        }
        case 'throw':
        case 'aspect':
        case 'resetAxleCounter':
          work(msg, ctx);
          return state;
        case 'tick': {
          const subscriptions: Record<AreaId, Subscription> = {};
          for (const [area, sub] of Object.entries(state.subscriptions)) {
            const values = plant.field.read(area);
            if (msg.at - sub.fullAt >= cycleMs) {
              report(ctx, sub.forwarder, { type: 'indications', area, full: true, values });
              subscriptions[area] = { ...sub, values, fullAt: msg.at };
              continue;
            }
            const changed = values.filter((v, i) => !same(v, sub.values[i]));
            if (changed.length > 0) {
              report(ctx, sub.forwarder, {
                type: 'indications',
                area,
                full: false,
                values: changed,
              });
            }
            subscriptions[area] = { ...sub, values };
          }
          return { ...state, subscriptions };
        }
      }
    },

    onSignal(state, signal, ctx) {
      if (signal.type === 'postStop') {
        listening.get(ctx.self)?.();
        listening.delete(ctx.self);
      }
      return state;
    },
  });
}

/** Whether two indications say the same about the same object. */
function same(a: Indication, b: Indication | undefined): boolean {
  if (b === undefined || a.kind !== b.kind || a.id !== b.id) return false;
  switch (a.kind) {
    case 'section':
      return b.kind === 'section' && a.occupied === b.occupied;
    case 'axleCounter':
      return b.kind === 'axleCounter' && a.occupied === b.occupied && a.disturbed === b.disturbed;
    case 'points':
      return b.kind === 'points' && a.detected === b.detected;
    case 'signal':
      return b.kind === 'signal' && a.lamp === b.lamp;
  }
}
