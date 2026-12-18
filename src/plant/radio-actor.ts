// The radio actor: one train's radio link, the only way between its computer and the areas
// (decision 0001). It carries messages both ways after `latencyMs`, and drops them while the
// plant says the link is cut. Under the railway's faults, the plant says which to lose, and how much
// longer each takes, so they can arrive out of order. It reads nothing it carries: it only puts its own ref on each
// report's `replyTo`, so every answer comes back over the air, and a cut drops it too.
import { actor, type ActorDef, type ActorRef } from '@kylewillett/troupe';
import type { RadioDownlink, RadioMsg, TrainId } from '../field/index.js';
import { forwarding } from './forwarding.js';
import type { Plant } from './types.js';

export interface RadioActorOptions {
  /** How long a message takes over the air, either way, in ms. Default 100. */
  latencyMs?: number;
}

export const DEFAULT_RADIO_LATENCY_MS = 100;

export interface RadioActorState {
  /** The name of the child that forwards downlinks to the computer, or null before it subscribes. */
  readonly subscriber: string | null;
  /** How many forwarders have been spawned, so each gets a name of its own. */
  readonly forwarders: number;
  /** How many messages have gone on the air, so each one's timer gets a key of its own. */
  readonly sent: number;
}

/**
 * The radio actor for one train of a plant. A message is dropped if the link is cut when it's
 * sent or when it would arrive, as of the plant's last tick, or if a `radioLoss` loses it as it's
 * sent. A `radioDelay` adds to its latency as it's sent. A downlink that arrives before the
 * computer subscribes is dropped, and a subscribe for another train is logged and dropped. A
 * restart loses what was on the air, and forgets the subscriber.
 * @throws RangeError at once if `latencyMs` isn't a whole number of ms, at least 0.
 */
export function radioActor(
  plant: Plant,
  train: TrainId,
  options: RadioActorOptions = {},
): ActorDef<RadioMsg, RadioActorState> {
  const latencyMs = options.latencyMs ?? DEFAULT_RADIO_LATENCY_MS;
  if (!Number.isInteger(latencyMs) || latencyMs < 0) {
    throw new RangeError(
      `latencyMs must be a whole number of ms, at least 0, got ${String(latencyMs)}`,
    );
  }
  const cut = (): boolean => plant.radio.isCut(train);

  return actor<RadioMsg, RadioActorState>({
    initial: { subscriber: null, forwarders: 0, sent: 0 },

    receive(state, msg, ctx) {
      const onAir = (next: RadioMsg): RadioActorState => {
        const delay = plant.radio.carry(train);
        if (delay === null) return state;
        ctx.timers.startSingle(`message-${String(state.sent + 1)}`, next, latencyMs + delay);
        return { ...state, sent: state.sent + 1 };
      };
      switch (msg.type) {
        case 'subscribe': {
          if (msg.train !== train) {
            ctx.log.warn('Dropped a subscription for another train', {
              train: msg.train,
              serves: train,
            });
            return state;
          }
          const old = state.subscriber === null ? undefined : ctx.child(state.subscriber);
          if (old !== undefined) ctx.stop(old);
          const subscriber = `subscriber-${String(state.forwarders + 1)}`;
          ctx.spawn(forwarding(msg.replyTo), subscriber);
          return { ...state, subscriber, forwarders: state.forwarders + 1 };
        }
        case 'uplink': {
          const replyTo: ActorRef<RadioDownlink> = ctx.self;
          return onAir({ type: 'deliverUp', to: msg.to, message: { ...msg.message, replyTo } });
        }
        case 'authority':
        case 'emergencyStop':
        case 'noAuthority':
          return onAir({ type: 'deliverDown', message: msg });
        case 'deliverUp':
          if (!cut()) msg.to.tell(msg.message);
          return state;
        case 'deliverDown': {
          if (cut() || state.subscriber === null) return state;
          (ctx.child(state.subscriber) as ActorRef<RadioDownlink> | undefined)?.tell(msg.message);
          return state;
        }
      }
    },
  });
}
