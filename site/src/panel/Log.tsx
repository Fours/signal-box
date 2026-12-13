// The log beside the panel, newest first: each request and its reply in words, what the dispatcher
// refused and cancelled, the faults, nodes killed and started and what failed over, and what the worker or the page couldn't do.
import type { Layout } from 'signal-box';
import { clock } from './clock.ts';
import { logRefused, logText, type PageLogEntry } from './text.ts';

/** How many lines the log keeps. */
export const LOG_LENGTH = 200;

export interface LogProps {
  /** Oldest first, as they happened. */
  readonly entries: readonly PageLogEntry[];
  /** The timetable's time 0 as a time of day, for each line's time. */
  readonly dayStartsAt: number;
  /** The layout, to name areas by. Without it, they're named by id. */
  readonly layout?: Layout;
}

export function Log({ entries, dayStartsAt, layout }: LogProps) {
  const shown = entries.slice(-LOG_LENGTH).reverse();
  return (
    <section className="log" aria-label="Log">
      <h2>Log</h2>
      {shown.length === 0 ? <p className="empty">Nothing yet.</p> : null}
      <ol>
        {shown.map((entry, i) => (
          <li
            key={entries.length - i}
            data-kind={entry.kind}
            className={logRefused(entry) ? 'refused' : undefined}
          >
            <time>{clock(dayStartsAt + entry.at)}</time> {logText(entry, layout)}
          </li>
        ))}
      </ol>
    </section>
  );
}
