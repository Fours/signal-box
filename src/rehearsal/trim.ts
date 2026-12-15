// A history trimmed for keeping (T7): without the message events, which are nearly all of it and
// which neither the panel nor any of the railway's invariants reads (the spec's open question 2).
// What's left draws the same run on the panel and finds the same violations, which
// test/worker/recorded.test.ts checks.
import type { History } from '@kylewillett/troupe/rehearsal';

/** The event types a trimmed history drops: a message delivered, or processed. */
const MESSAGE_EVENTS = new Set(['delivered', 'processed']);

/** `history` without its message events. */
export function trimHistory(history: History): History {
  return history.filter((e) => e.kind !== 'event' || !MESSAGE_EVENTS.has(e.event.type));
}
