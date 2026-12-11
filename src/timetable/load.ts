// Loading a timetable: its shape first, then the checks against its layout. Either it loads, laid
// out on the layout, or it throws one TimetableError with every problem found.
import type { z } from 'zod';
import type { Layout } from '../layout/index.js';
import { checkTimetable, type TimetableProblem } from './checks.js';
import { planTimetable, type TimetablePlan } from './plan.js';
import { timetableSchema } from './schema.js';
import type { Timetable } from './types.js';

/** A timetable that failed its schema or its checks, with every problem found. */
export class TimetableError extends Error {
  override readonly name = 'TimetableError';
  readonly problems: readonly TimetableProblem[];

  constructor(timetable: string, problems: readonly TimetableProblem[]) {
    const count = problems.length === 1 ? '1 problem' : `${String(problems.length)} problems`;
    const lines = problems.map((p) => `\n  - ${p.object}: ${p.message}`).join('');
    super(`Timetable ${timetable} has ${count}:${lines}`);
    this.problems = problems;
  }
}

/**
 * Checks a parsed timetable file against its layout, and returns it laid out there, or throws a
 * TimetableError with every problem found. The checks run once its shape is valid.
 */
export function loadTimetable(json: unknown, layout: Layout): TimetablePlan {
  const parsed = timetableSchema.safeParse(json);
  if (!parsed.success) {
    throw new TimetableError(
      nameOf(json),
      parsed.error.issues.map((i) => fromIssue(json, i)),
    );
  }
  const timetable: Timetable = parsed.data;
  const problems = checkTimetable(timetable, layout);
  if (problems.length > 0) throw new TimetableError(timetable.id, problems);
  return planTimetable(timetable, layout);
}

/** Names the working or train a schema issue is about, where it can. */
function fromIssue(json: unknown, issue: z.core.$ZodIssue): TimetableProblem {
  const [list, position, ...rest] = issue.path;
  const item =
    typeof position === 'number' ? field(field(json, String(list)), position) : undefined;
  const id = list === 'workings' ? field(item, 'headcode') : field(item, 'id');
  if (typeof id === 'string' && (list === 'workings' || list === 'trains')) {
    const kind = list === 'workings' ? 'working' : 'train';
    return { object: `${kind} ${id}`, message: withPath(rest, issue.message) };
  }
  return { object: 'timetable', message: withPath(issue.path, issue.message) };
}

function withPath(path: readonly PropertyKey[], message: string): string {
  if (path.length === 0) return message;
  const where = path
    .map((key, i) =>
      typeof key === 'number' ? `[${String(key)}]` : `${i === 0 ? '' : '.'}${String(key)}`,
    )
    .join('');
  return `${where}: ${message}`;
}

function field(value: unknown, key: string | number): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  return (value as Record<string | number, unknown>)[key];
}

function nameOf(json: unknown): string {
  const id = field(json, 'id');
  return typeof id === 'string' ? id : '(no id)';
}
