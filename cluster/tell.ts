// What a process says beyond Troupe's own events, for the narrator (story.ts) and the process tests:
// what a node's entities journaled, and what people watching the plant would see.
import type { Persistence } from '@kylewillett/troupe/persistence';
import type { AreaId, Layout, Plant, PlantRecord, SignalId } from 'signal-box';
import type { Log } from './log.ts';

/** The journal, with a `journaled` line for each event once it's stored, and none for one that isn't. */
export function tellJournal(persistence: Persistence, log: Log): Persistence {
  const { journal } = persistence;
  return {
    ...persistence,
    journal: {
      async append(persistenceId, expectedSeq, events) {
        await journal.append(persistenceId, expectedSeq, events);
        for (const { event } of events) log.emit('journaled', { stream: persistenceId, event });
      },
      read: (persistenceId, fromSeq, limit) => journal.read(persistenceId, fromSeq, limit),
      readByTag: (tag, afterOffset, limit) => journal.readByTag(tag, afterOffset, limit),
    },
  };
}

/**
 * Says, a tick at a time, what someone beside the line would see: each train placed, moving off,
 * coming to a stand, passing a signal and leaving, each cab that brakes on its own, each lamp, and
 * any incident. Signals that dropped to danger for want of a command are one line for each area. The
 * record has all but the moving and standing: it says what a train passed, not how fast it went.
 */
export function tellPlant(plant: Plant, layout: Layout, log: Log): void {
  const areaOf = new Map(layout.sections.map((s) => [s.id, s.area]));
  /**
   * The signal a train passes from one section into another: each signal, by the section it stands
   * at the end of and the first beyond it. Both, since several signals' routes may begin with one.
   */
  const passing = new Map<string, SignalId>();
  const berths = new Map(layout.signals.map((s) => [s.id, s.section]));
  for (const { entrance, steps } of layout.routeTable) {
    passing.set(`${String(berths.get(entrance))} ${String(steps[0]?.section)}`, entrance);
  }
  /** The section each train's head is in. */
  const heads = new Map<string, string>();
  const headcodes = new Map<string, string>();
  const moving = new Map<string, boolean>();
  let told = 0;

  const tell = (entry: PlantRecord): void => {
    switch (entry.type) {
      case 'trainPlaced': {
        const { train, headcode, sections } = entry;
        const head = sections.at(-1) ?? '';
        headcodes.set(train, headcode);
        heads.set(train, head);
        log.emit('trainPlaced', { train, headcode, area: areaOf.get(head) });
        return;
      }
      case 'trainEntered': {
        const { train, section } = entry;
        const signal = passing.get(`${String(heads.get(train))} ${section}`);
        heads.set(train, section);
        if (signal === undefined) return;
        const area = layout.signalAreas[signal];
        log.emit('trainPassed', { train, headcode: headcodes.get(train), signal, area });
        return;
      }
      case 'endsChanged':
        heads.set(entry.train, entry.head);
        return;
      case 'trainGone':
        log.emit('trainGone', { train: entry.train, headcode: headcodes.get(entry.train) });
        return;
      case 'cabHeld': {
        const { train, held } = entry;
        log.emit('cabHeld', { train, headcode: headcodes.get(train), held });
        return;
      }
      case 'incident':
        log.emit('incident', { ...entry });
        return;
      default:
    }
  };

  const tellLamps = (entries: readonly PlantRecord[]): void => {
    const dropped = new Map<AreaId | undefined, SignalId[]>();
    for (const entry of entries) {
      if (entry.type !== 'lamp') continue;
      const { signal, lamp, cause } = entry;
      const area = layout.signalAreas[signal];
      if (cause === 'holdExpired') dropped.set(area, [...(dropped.get(area) ?? []), signal]);
      else log.emit('lamp', { signal, area, lamp });
    }
    for (const [area, signals] of dropped) log.emit('signalsDropped', { area, signals });
  };

  plant.field.onTick(() => {
    const { trains } = plant.snapshot();
    const entries = plant.record.slice(told);
    told = plant.record.length;
    for (const entry of entries) tell(entry);
    tellLamps(entries);
    for (const { id, headcode, speed, steps } of Object.values(trains)) {
      const now = speed > 0;
      if ((moving.get(id) ?? false) === now) continue;
      moving.set(id, now);
      const section = steps.at(-1)?.section;
      const area = areaOf.get(section ?? '');
      log.emit(now ? 'trainMoving' : 'trainStanding', { train: id, headcode, section, area });
    }
    for (const id of moving.keys()) if (!(id in trains)) moving.delete(id);
  });
}
