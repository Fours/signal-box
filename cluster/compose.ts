// Reading `docker compose logs -f -t --no-color`, whose lines look like
// `node-1-1  | 2026-12-24T01:50:41.444169553Z {"ev":"up",...}`, and
// `node-2-1 exited with code 137` when a container dies while it's followed. Compose merges its
// containers' logs as they reach it, so a line can come after one written later on another. Told in
// that order, an effect could come before its cause, so they're put back in the order written.

/** One line of a service's output, or that its container exited. */
export interface ComposeLine {
  /** The service, without the container's index: `node-1`, not `node-1-1`. */
  readonly service: string;
  /** When it was written, in ms since the Unix epoch, or null for an exit, which has no time. */
  readonly at: number | null;
  readonly text: string;
  /** The code its container exited with, if that's what the line says. */
  readonly exited?: number;
}

/** A line with its place in time: its own, or for an exit, about when it was heard of. */
export type TimedLine = ComposeLine & { readonly at: number };

const LINE = /^(\S+?)-\d+\s+\|\s(\d{4}-\d\d-\d\dT[\d:.]+Z)\s?(.*)$/;
// Compose clears the line first, even with --no-color.
// eslint-disable-next-line no-control-regex
const EXIT = /^\r?(?:\u001b\[K)?(\S+?)-\d+ exited with code (\d+)/;

/** Reads one line, or `undefined` for anything else, such as Compose's own messages. */
export function parseComposeLine(raw: string): ComposeLine | undefined {
  const exit = EXIT.exec(raw);
  if (exit !== null) {
    const [, service = '', code] = exit;
    return { service, at: null, text: '', exited: Number(code) };
  }
  const match = LINE.exec(raw);
  if (match === null) return undefined;
  const [, service = '', time = '', text = ''] = match;
  const at = Date.parse(time);
  return Number.isNaN(at) ? undefined : { service, at, text };
}

/** How long a line waits for one written before it that hasn't arrived yet, in ms. */
export const HOLD_MS = 500;

/** Puts lines back in the order they were written. Pure: it's told when each arrives. */
export class InOrder {
  readonly #held: { readonly line: TimedLine; readonly arrived: number }[] = [];
  /** The latest line with a time, and when it arrived. */
  #latest: { readonly at: number; readonly arrived: number } | undefined;

  /** Takes a line that arrived at `now`, in ms on any clock. */
  push(line: ComposeLine, now: number): void {
    // An exit comes with no time, so it's put as long after the latest line as it arrived after it.
    const { at: latest, arrived } = this.#latest ?? { at: 0, arrived: now };
    const at = line.at ?? latest + Math.round(now - arrived);
    if (line.at !== null && line.at >= latest) this.#latest = { at: line.at, arrived: now };
    // After every line held that was written before it, or at the same moment.
    const i = this.#held.findLastIndex((h) => h.line.at <= at);
    this.#held.splice(i + 1, 0, { line: { ...line, at }, arrived: now });
  }

  /** The lines that have waited long enough by `now`, in order, with any written before them. */
  take(now: number): TimedLine[] {
    const last = this.#held.findLastIndex((h) => now - h.arrived >= HOLD_MS);
    return this.#held.splice(0, last + 1).map((h) => h.line);
  }

  /** Every line still held, in order, once no more will come. */
  rest(): TimedLine[] {
    return this.#held.splice(0).map((h) => h.line);
  }
}
