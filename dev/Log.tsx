// The plant's record, newest at the bottom, with incidents in red, and the view's own notes.
import { useEffect, useRef } from 'react';
import type { PlantRecord } from 'signal-box';
import { recordText } from '../site/src/panel/text.ts';

/** How much of the plant's record the log keeps. */
const LOG_LENGTH = 300;

export interface Note {
  readonly id: number;
  readonly at: number;
  readonly text: string;
}

export function Log(props: {
  readonly record: readonly PlantRecord[];
  /** How long the record was at the last refresh: the log shows that much. */
  readonly records: number;
  readonly seconds: (at: number) => string;
}) {
  const { record, records, seconds } = props;
  const list = useRef<HTMLOListElement>(null);
  // Keeps the newest entry in view, scrolling the log alone, not the page.
  useEffect(() => {
    if (list.current !== null) list.current.scrollTop = list.current.scrollHeight;
  }, [records]);
  const shown = record.slice(Math.max(0, records - LOG_LENGTH), records);
  return (
    <section className="log">
      <h2>The plant&apos;s record</h2>
      <ol ref={list}>
        {shown.map((r, i) => (
          <li key={records - shown.length + i} className={r.type === 'incident' ? 'incident' : ''}>
            <span className="at">{seconds(r.at)}</span> {recordText(r)}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Notes(props: {
  readonly title: string;
  readonly notes: readonly Note[];
  readonly seconds: (at: number) => string;
}) {
  return (
    <>
      <h2>{props.title}</h2>
      <ul className="notes">
        {props.notes.map((n) => (
          <li key={n.id}>
            <span className="at">{props.seconds(n.at)}</span> {n.text}
          </li>
        ))}
      </ul>
    </>
  );
}
