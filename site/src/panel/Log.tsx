// The log beside the panel, newest first: each request and its reply in words, what the dispatcher
// refused and cancelled, the faults, and what the worker or the page couldn't do.
import { clock } from './clock.ts';
import { logRefused, logText, type PageLogEntry } from './text.ts';

/** How many lines the log keeps. */
export const LOG_LENGTH = 200;

export interface LogProps {
  /** Oldest first, as they happened. */
  readonly entries: readonly PageLogEntry[];
  /** The timetable's time 0 as a time of day, for each line's time. */
  readonly dayStartsAt: number;
}

export function Log({ entries, dayStartsAt }: LogProps) {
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
            <time>{clock(dayStartsAt + entry.at)}</time> {logText(entry)}
          </li>
        ))}
      </ol>
    </section>
  );
}
