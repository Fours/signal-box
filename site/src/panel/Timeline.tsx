// The timeline below the panel: the span of the run the worker keeps, a slider to scrub through
// it, a mark for each fault and its clearing, each node killed or started, each route refused, and
// any incident, which a click scrubs to, and back to live. Scrubbing asks the worker for a view
// from its history, which pauses the run until back to live (milestone 3, "The timeline").
import type { Layout } from 'signal-box';
import { clock } from './clock.ts';
import { logRefused, logText, type PageLogEntry } from './text.ts';

/** What a mark on the timeline is of, for its look. */
export type MarkKind = 'fault' | 'cleared' | 'node' | 'refused' | 'incident';

export interface Mark {
  /** Railway time. */
  readonly at: number;
  readonly kind: MarkKind;
  /** What happened, in the log's words. */
  readonly text: string;
}

/** The kind of mark a line of the log makes, or null for a line the timeline doesn't mark. */
function markKind(entry: PageLogEntry): MarkKind | null {
  switch (entry.kind) {
    case 'trackCircuit':
      return entry.failed ? 'fault' : 'cleared';
    case 'radio':
      return entry.cut ? 'fault' : 'cleared';
    case 'node':
      return 'node';
    case 'incident':
      return 'incident';
    case 'route':
    case 'dispatcherRefused':
      return logRefused(entry) ? 'refused' : null;
    default:
      return null;
  }
}

/** The marks the log makes from `from` on, in railway time, oldest first. */
export function marksOf(log: readonly PageLogEntry[], from: number, layout?: Layout): Mark[] {
  return log.flatMap((entry) => {
    const kind = markKind(entry);
    if (kind === null || entry.at < from) return [];
    return [{ at: entry.at, kind, text: logText(entry, layout) }];
  });
}

export interface TimelineProps {
  /** The span kept, in railway time: from the oldest moment kept to now. */
  readonly from: number;
  readonly to: number;
  /** The moment drawn from the past, or null when the panel is live. */
  readonly at: number | null;
  readonly marks: readonly Mark[];
  /** The timetable's time 0 as a time of day, for the times shown. */
  readonly dayStartsAt: number;
  /** Asks for the view at a moment, in railway time. */
  readonly onScrub: (at: number) => void;
  readonly onLive: () => void;
}

export function Timeline({ from, to, at, marks, dayStartsAt, onScrub, onLive }: TimelineProps) {
  const span = Math.max(to - from, 1);
  const shown = (time: number) => clock(dayStartsAt + time);
  const share = (time: number) => `${String(((time - from) / span) * 100)}%`;
  const live = at === null;
  return (
    <section className={`timeline${live ? '' : ' past'}`} aria-label="Timeline">
      <div className="timeline-head">
        <h2>Timeline</h2>
        <output aria-label="Timeline time">
          {live ? 'Live' : `Past: ${shown(at)}. The railway is paused.`}
        </output>
        <button type="button" disabled={live} onClick={onLive}>
          Back to live
        </button>
      </div>
      <div className="track">
        <input
          type="range"
          aria-label="Scrub through the last hour"
          aria-valuetext={live ? `Live, ${shown(to)}` : shown(at)}
          min={from}
          max={to}
          step={1_000}
          value={at ?? to}
          onChange={(e) => {
            onScrub(Number(e.target.value));
          }}
        />
        <ol className="marks">
          {marks.map((mark, i) => (
            <li key={`${String(mark.at)} ${String(i)}`} style={{ left: share(mark.at) }}>
              <button
                type="button"
                className={`mark ${mark.kind}`}
                data-mark={mark.kind}
                data-at={mark.at}
                aria-label={`${shown(mark.at)} ${mark.text}`}
                title={`${shown(mark.at)} ${mark.text}`}
                onClick={() => {
                  onScrub(mark.at);
                }}
              />
            </li>
          ))}
        </ol>
        <div className="ends">
          <span>{shown(from)}</span>
          <span>{shown(to)}</span>
        </div>
      </div>
    </section>
  );
}
