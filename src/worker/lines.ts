// The log's lines for what the railway recorded: the plant's record, and the areas' journals. The
// live run and a watched one tell them alike.
import { DEFAULT_APPROACH_RELEASE_MS, type InterlockingEvent } from '../interlocking/index.js';
import type { PlantRecord } from '../plant/index.js';
import type { LogEntry } from './protocol.js';
import { isShown } from './record.js';

/** A log entry before it's given its time. */
export type Line = LogEntry extends infer E ? (E extends LogEntry ? Omit<E, 'at'> : never) : never;

/**
 * The log's line for an entry of the plant's record, if it has one: a radio cut or restored, a
 * track circuit failed or repaired, and a fault the panel draws begun or ended. An incident is
 * told apart, since it also stops the run.
 */
export function recordLine(entry: PlantRecord, headcode: (train: string) => string): Line | null {
  switch (entry.type) {
    case 'radioCut':
      return { kind: 'radio', train: entry.train, headcode: headcode(entry.train), cut: entry.cut };
    case 'trackCircuit':
      return { kind: 'trackCircuit', section: entry.section, failed: entry.failed };
    case 'fault': {
      const { fault: f } = entry;
      if (entry.ignored !== undefined || !isShown(f)) return null;
      const on = 'section' in f ? f.section : f.points;
      return { kind: 'fault', fault: f.kind, on, began: entry.phase === 'begin' };
    }
    default:
      return null;
  }
}

/**
 * The log's line for an area's event, if it has one: a cancelled route approach locked, a section
 * suspected or explained (decision 0023), and an emergency stop given or lifted (0025).
 */
export function areaLine(
  area: string,
  event: InterlockingEvent,
  headcode: (train: string) => string,
): Line | null {
  switch (event.type) {
    case 'routeCancelled':
      return event.approachLocked
        ? { kind: 'approachLocked', route: event.route, ms: DEFAULT_APPROACH_RELEASE_MS }
        : null;
    case 'sectionSuspect': {
      const { section, why, train } = event;
      return {
        kind: 'suspect',
        area,
        section,
        why,
        ...(train === undefined ? {} : { train: headcode(train) }),
      };
    }
    case 'suspicionCleared':
      return { kind: 'suspicionCleared', area, section: event.section, why: event.why };
    case 'emergencyStopped':
      return { kind: 'emergency', area, train: headcode(event.train), cause: event.cause };
    case 'emergencyLifted':
      return { kind: 'emergency', area, train: headcode(event.train), cause: null };
    default:
      return null;
  }
}
