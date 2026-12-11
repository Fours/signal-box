// A child that passes each message on to one subscriber, so the subscriber's ref stays out of its
// parent's state, which must be a plain value.
import { actor, type ActorDef, type ActorRef } from '@kylewillett/troupe';

export function forwarding<M>(to: ActorRef<M>): ActorDef<M, null> {
  return actor<M, null>({
    initial: null,
    receive(state, message) {
      to.tell(message);
      return state;
    },
  });
}
