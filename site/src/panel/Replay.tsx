// Replay on the panel (milestone 4, T7, and decision 0020): a line, pasted or in the link's
// fragment, or a recorded run, played read only from its start at the chosen speed, stopping at
// its first violation, which is drawn where it happened. The worker runs the line and serves each
// moment; this file says what to ask for, and what the log and the timeline say of it.
import { useEffect, useRef, useState } from 'react';
import type { Replayed, ViolationAbout } from 'signal-box';
import type { PageLogEntry } from './text.ts';
import type { Mark } from './Timeline.tsx';

/** What a link asks to play: a line, or a recorded run by name. */
export type ReplayAsk =
  | { readonly kind: 'line'; readonly line: string }
  | { readonly kind: 'recorded'; readonly name: string };

/**
 * What a link's fragment asks to play: `#replay=<line>` or `#recorded=<name>`, or null. A fragment
 * never reaches the server, so a line stays out of its logs.
 */
export function replayFromHash(hash: string): ReplayAsk | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const line = params.get('replay');
  if (line !== null && line.trim() !== '') return { kind: 'line', line: line.trim() };
  const name = params.get('recorded');
  if (name !== null && /^[a-z0-9][a-z0-9-]*$/.test(name)) return { kind: 'recorded', name };
  return null;
}

/** The fragment that asks to play `ask`. */
export const hashOf = (ask: ReplayAsk): string =>
  ask.kind === 'line' ? `#replay=${ask.line}` : `#recorded=${ask.name}`;

/** How long a violation that doesn't say when it ended stays drawn, in ms of railway time. */
const DRAWN_MS = 30_000;

/** What the violations under way at `at` are about, together, or undefined for none. */
export function violationAt(replayed: Replayed, at: number): ViolationAbout | undefined {
  const under = replayed.violations.filter((v) => v.at <= at && at <= (v.until ?? v.at + DRAWN_MS));
  if (under.length === 0) return undefined;
  const all = (key: keyof ViolationAbout): string[] => [
    ...new Set(under.flatMap((v): readonly string[] => v.about[key] ?? [])),
  ];
  return {
    sections: all('sections'),
    points: all('points'),
    signals: all('signals'),
    trains: all('trains'),
    areas: all('areas'),
  };
}

/** The timeline's marks for a replayed run: its plan's faults, and each violation. */
export function replayMarks(replayed: Replayed): Mark[] {
  return replayed.marks.map((m) => ({ at: m.at, kind: m.kind, text: m.text }));
}

/** The log of a replayed run up to `at`: what's notable about the line, then each mark. */
export function replayLog(replayed: Replayed, at: number): PageLogEntry[] {
  const notes: PageLogEntry[] = [];
  const note = (when: number, text: string) => notes.push({ at: when, kind: 'note', text });
  note(
    replayed.from,
    replayed.recorded === null
      ? `Replaying seed ${String(replayed.seed)} in ${replayed.mode} mode, with ${String(replayed.plan.length)} faults.`
      : `Playing the recorded run ${replayed.recorded}, seed ${String(replayed.seed)}, as it was recorded.`,
  );
  if (replayed.otherCode !== null) {
    note(
      replayed.from,
      `This line was printed by commit ${replayed.otherCode}, not the one this site runs, so it may not play out the same.`,
    );
  }
  for (const m of replayed.marks) {
    if (m.at <= at) note(m.at, m.kind === 'violation' ? `Violation: ${m.text}` : m.text);
  }
  // A recorded run's own violation, which the site's invariants expect: a bug's they've since come
  // to expect, or a stated limit's, recorded to show it (milestone 5, T9).
  for (const v of replayed.violations) {
    if (v.expected !== undefined && v.at <= at) {
      note(v.at, `The site's invariants expect this one: ${v.expected}`);
    }
  }
  const wanted = replayed.recordedViolation;
  if (wanted !== null && !replayed.reproduced && at >= replayed.to) {
    note(
      replayed.to,
      `The line's violation didn't happen here: ${wanted.invariant}: ${wanted.message}`,
    );
  }
  return notes.sort((a, b) => a.at - b.at);
}

export interface PlaybackOptions {
  readonly replayed: Replayed | null;
  /** The speed, as a multiple of real time. 0 pauses. */
  readonly speed: number;
  readonly onSpeed: (speed: number) => void;
}

/**
 * Plays a replayed run from its start at `speed`, a frame at a time, and stops at its first
 * violation and at its end. A scrub moves the moment drawn, and past the first violation, the run
 * plays on to its end.
 */
export function usePlayback({ replayed, speed, onSpeed }: PlaybackOptions) {
  const [at, setAt] = useState(0);
  const stopped = useRef(false);
  const atRef = useRef(0);
  const move = (to: number) => {
    atRef.current = to;
    setAt(to);
  };
  useEffect(() => {
    stopped.current = false;
    move(replayed?.from ?? 0);
  }, [replayed]);
  useEffect(() => {
    if (replayed === null || speed === 0) return undefined;
    const first = replayed.violations[0]?.at ?? null;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const from = atRef.current;
      let to = Math.min(from + (now - last) * speed, replayed.to);
      last = now;
      let stop = to >= replayed.to;
      if (first !== null && !stopped.current && from < first && to >= first) {
        to = first;
        stopped.current = true;
        stop = true;
      }
      move(to);
      if (stop) onSpeed(0);
      else frame = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [replayed, speed]);
  return {
    at,
    /** Draws `to`. A scrub past the first violation plays on past it. */
    scrub: (to: number): void => {
      if (replayed === null) return;
      const held = Math.min(Math.max(to, replayed.from), replayed.to);
      const first = replayed.violations[0]?.at;
      if (first !== undefined && held >= first) stopped.current = true;
      move(held);
    },
  };
}

export interface ReplayFormProps {
  readonly onPlay: (line: string) => void;
  readonly onCancel: () => void;
}

/** Where a visitor pastes a line, as the hunt prints it. */
export function ReplayForm({ onPlay, onCancel }: ReplayFormProps) {
  const [line, setLine] = useState('');
  return (
    <form
      className="replay-form"
      aria-label="Replay a line"
      onSubmit={(e) => {
        e.preventDefault();
        if (line.trim() !== '') onPlay(line.trim());
      }}
    >
      <label>
        A replay line, as <code>npm run hunt</code> prints it
        <textarea
          value={line}
          rows={3}
          spellCheck={false}
          onChange={(e) => {
            setLine(e.target.value);
          }}
        />
      </label>
      <button type="submit" disabled={line.trim() === ''}>
        Play
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

export interface ReplayingProps {
  readonly doneMs: number;
  readonly untilMs: number;
}

/** A line running in the worker: how far it has got. */
export function Replaying({ doneMs, untilMs }: ReplayingProps) {
  const share = untilMs === 0 ? 0 : Math.min(1, doneMs / untilMs);
  return (
    <p className="replaying" role="status">
      Running the line in the worker… <progress aria-label="Replay run" max={1} value={share} />{' '}
      {String(Math.round(share * 100))}%
    </p>
  );
}
