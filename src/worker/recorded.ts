// A recorded run (milestone 4, "Runs drawn from their history"): a replay's history, trimmed to
// what the panel and the invariants read, with its line, so the site can play a run its own code
// can't make, such as one found before a fix. `npm run hunt -- --replay '<line>' --record <file>`
// writes one, the site's build checks each, and the worker plays them.
import type { History } from '@kylewillett/troupe/rehearsal';
import { readLine, SAMPLE_NOTE, trimHistory } from '../rehearsal/index.js';

/** The format a recorded run is written in. */
export const RECORDED_FORMAT = 1;

export interface RecordedRun {
  readonly format: typeof RECORDED_FORMAT;
  /** Its name, as the site serves it, `runs/<name>.json`. */
  readonly name: string;
  /** The line it was replayed from. */
  readonly line: string;
  /** The commit it was recorded at. */
  readonly code: string;
  /** The bug it was recorded with, by name, if the line names one: it's in no code the site runs. */
  readonly bug: string | null;
  /** Whether the replay found the violation its line recorded. */
  readonly reproduced: boolean;
  /** What the replay said, in Rehearsal's words. */
  readonly message: string;
  /** Its history, trimmed, with samples. */
  readonly history: History;
}

/** One entry of the list of recorded runs, `runs/index.json`. */
export interface RecordedEntry {
  readonly name: string;
  readonly bug: string | null;
  readonly invariant: string | null;
  readonly message: string | null;
}

export interface RecordOptions {
  readonly name: string;
  readonly line: string;
  readonly code: string;
  readonly bug: string | null;
  readonly reproduced: boolean;
  readonly message: string;
  /** The replay's whole history, run with samples on. */
  readonly history: History;
}

/**
 * A recorded run of a replay.
 * @throws TypeError for a name the site can't serve, a line that isn't one, or a history with no
 * samples.
 */
export function recordRun(options: RecordOptions): RecordedRun {
  const run: RecordedRun = {
    format: RECORDED_FORMAT,
    name: options.name,
    line: options.line,
    code: options.code,
    bug: options.bug,
    reproduced: options.reproduced,
    message: options.message,
    history: trimHistory(options.history),
  };
  return recordedRunOf(run);
}

/** The entry of the list for a recorded run. */
export function recordedEntry(run: RecordedRun): RecordedEntry {
  const { violation } = readLine(run.line);
  return {
    name: run.name,
    bug: run.bug,
    invariant: violation?.invariant ?? null,
    message: violation?.message ?? null,
  };
}

/** A name the site can serve a run under: lower case letters, digits and dashes. */
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * `value` as a recorded run.
 * @throws TypeError for anything that isn't one, saying what's wrong.
 */
export function recordedRunOf(value: unknown): RecordedRun {
  const why =
    typeof value !== 'object' || value === null
      ? 'not an object'
      : (fieldsProblem(value as Record<string, unknown>) ??
        historyProblem((value as Record<string, unknown>).history));
  if (why !== undefined) throw new TypeError(`Not a recorded run: ${why}`);
  return value as RecordedRun;
}

/** What's wrong with a recorded run's fields but its history, or undefined for nothing. */
function fieldsProblem(v: Record<string, unknown>): string | undefined {
  if (v.format !== RECORDED_FORMAT) {
    return `format ${String(v.format)}, not ${String(RECORDED_FORMAT)}`;
  }
  if (typeof v.name !== 'string' || !NAME.test(v.name)) {
    return 'its name must be lower case, digits and dashes';
  }
  if (typeof v.line !== 'string') return 'it has no line';
  try {
    readLine(v.line);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  if (typeof v.code !== 'string') return 'it has no commit';
  if (v.bug !== null && typeof v.bug !== 'string') return 'its bug must be a name or null';
  if (typeof v.reproduced !== 'boolean' || typeof v.message !== 'string') {
    return 'it says nothing of its replay';
  }
  return undefined;
}

/** What's wrong with a recorded run's history, or undefined for nothing. */
function historyProblem(history: unknown): string | undefined {
  if (!Array.isArray(history)) return 'it has no history';
  const entries = history as readonly { kind?: unknown; name?: unknown }[];
  if (entries[0]?.kind !== 'run') return 'its history must start with its run';
  if (entries.at(-1)?.kind !== 'journal') return 'its history must end with its journal';
  if (!entries.some((e) => e.kind === 'worldNote' && e.name === SAMPLE_NOTE)) {
    return 'its history has no samples';
  }
  return undefined;
}
