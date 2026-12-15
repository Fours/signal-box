// The cab actor: the plant's side of one train's cab, and the only way its computer reaches it
// (decisions 0001 and 0010). It works the cab's controls when commanded, and tells its subscriber
// the train's odometry: at once when it subscribes, then on each tick that changed it, and again
// every cycleMs.
import { actor, type ActorContext, type ActorDef, type ActorRef } from '@kylewillett/troupe';
import type { CabMsg, CabReport, TrainId } from '../field/index.js';
import { DEFAULT_CYCLE_MS } from './field-actor.js';
import { forwarding } from './forwarding.js';
import type { Plant } from './types.js';

export interface CabActorOptions {
  /** How often the subscriber gets a report, changed or not, in ms of the plant's time. Default 500. */
  cycleMs?: number;
}

/** The cab's subscriber, as the cab actor keeps it. Plain data: the ref lives in a child. */
interface Subscription {
  /** The name of the child that forwards reports to the subscriber. */
  readonly forwarder: string;
  /** What the subscriber was last told. */
  readonly last: CabReport;
  /** When it was last told, in ms. */
  readonly sentAt: number;
}

/** Whether two reports say the same, whenever each was taken. */
function sameReading(a: CabReport, b: CabReport): boolean {
  const untimed = (r: CabReport) => (r.type === 'odometry' ? { ...r, at: 0 } : r);
  return JSON.stringify(untimed(a)) === JSON.stringify(untimed(b));
}

export interface CabActorState {
  readonly subscription: Subscription | null;
  /** How many forwarders have been spawned, so each gets a name of its own. */
  readonly forwarders: number;
}

/**
 * The cab actor for one train of a plant. The train needn't be on the railway yet: until it is,
 * and once it has gone, its odometry says `gone`, and controls for it are dropped. A command for
 * another train, or one the plant refuses, is logged and dropped. A restart forgets the
 * subscriber, which then stops hearing, and the cab falls to safe if its computer does too.
 * @throws RangeError at once if `cycleMs` isn't a positive number.
 */
export function cabActor(
  plant: Plant,
  train: TrainId,
  options: CabActorOptions = {},
): ActorDef<CabMsg, CabActorState> {
  const cycleMs = options.cycleMs ?? DEFAULT_CYCLE_MS;
  if (!Number.isFinite(cycleMs) || cycleMs <= 0) {
    throw new RangeError(`cycleMs must be a positive number of ms, got ${String(cycleMs)}`);
  }
  // Each spawned cab actor's way to stop hearing the plant's ticks, keyed by its ref, which a
  // restart keeps. A function can't go in state.
  const listening = new Map<ActorRef<CabMsg>, () => void>();

  const report = (ctx: ActorContext<CabMsg>, sub: Subscription, message: CabReport): void => {
    (ctx.child(sub.forwarder) as ActorRef<CabReport> | undefined)?.tell(message);
  };

  return actor<CabMsg, CabActorState>({
    initial(ctx) {
      listening.get(ctx.self)?.();
      listening.set(
        ctx.self,
        plant.field.onTick((at) => {
          ctx.self.tell({ type: 'tick', at });
        }),
      );
      return { subscription: null, forwarders: 0 };
    },

    receive(state, msg, ctx) {
      if (msg.type !== 'tick' && msg.train !== train) {
        ctx.log.warn('Dropped a command for another train', { train: msg.train, serves: train });
        return state;
      }
      switch (msg.type) {
        case 'subscribe': {
          const old = state.subscription;
          const oldRef = old === null ? undefined : ctx.child(old.forwarder);
          if (oldRef !== undefined) ctx.stop(oldRef);
          const forwarder = `subscriber-${String(state.forwarders + 1)}`;
          ctx.spawn(forwarding(msg.replyTo), forwarder);
          const subscription = { forwarder, last: plant.cab.read(train), sentAt: ctx.now() };
          report(ctx, subscription, subscription.last);
          return { subscription, forwarders: state.forwarders + 1 };
        }
        case 'drive':
        case 'changeEnds':
          // A computer may drive a moment after its train has gone, and that's no fault.
          if (plant.cab.read(train).type === 'gone') return state;
          try {
            plant.cab.command(msg);
          } catch (e) {
            if (!(e instanceof RangeError)) throw e;
            ctx.log.warn('Dropped a control the cab refused', { why: e.message });
          }
          return state;
        case 'tick': {
          const sub = state.subscription;
          if (sub === null) return state;
          const now = plant.cab.read(train);
          if (msg.at - sub.sentAt < cycleMs && sameReading(now, sub.last)) {
            return state;
          }
          report(ctx, sub, now);
          return { ...state, subscription: { ...sub, last: now, sentAt: msg.at } };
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
