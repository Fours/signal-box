// The demo network with a timetable, in one process on the test kit: the plant, the areas, the
// trains' computers and the dispatcher on the kit's system and scheduler, with one in-memory
// journal.
import { readFileSync } from 'node:fs';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import {
  dispatcherStreamId,
  onDispatcherEvent,
  INITIAL_DISPATCHER_STATE,
  type DispatcherEvent,
  type DispatcherStatus,
} from '../../src/dispatcher/index.js';
import { loadLayout, type Layout } from '../../src/layout/index.js';
import type { PlantRecord } from '../../src/plant/index.js';
import { createSim, type SimOptions } from '../../src/sim/index.js';
import {
  loadTimetable,
  signalBerth,
  type TimetablePlan,
  type WorkingPlan,
} from '../../src/timetable/index.js';
import { plants } from '../interlocking/helpers.js';
import { builtIn } from '../plant/helpers.js';

/** A timetable file: one in timetables/, or a fixture in test/fixtures/timetables/. */
export function timetableJson(name: string): unknown {
  const builtInFile = new URL(`../../timetables/${name}.json`, import.meta.url);
  const fixture = new URL(`../fixtures/timetables/${name}.json`, import.meta.url);
  try {
    return JSON.parse(readFileSync(builtInFile, 'utf8'));
  } catch {
    return JSON.parse(readFileSync(fixture, 'utf8'));
  }
}

/** The demo network as if it listed no single lines, so the dispatcher claims none. */
export function networkWithoutSingleLines(): Layout {
  const file = new URL('../../layouts/network.json', import.meta.url);
  const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  delete json['singleLines'];
  return loadLayout(json);
}

export function timetable(name: string, layout: Layout = builtIn('network')): TimetablePlan {
  return loadTimetable(timetableJson(name), layout);
}

export type DispatchSetupOptions = Partial<
  Omit<SimOptions, 'layout' | 'system' | 'scheduler' | 'timetable'>
>;

/** The network running a timetable, with ways to watch it. */
export function dispatchSetup(
  kit: TestKit,
  plan: TimetablePlan,
  options: DispatchSetupOptions = {},
) {
  const persistence =
    options.persistence ?? inMemoryPersistence({ clock: () => kit.scheduler.now() });
  const sim = createSim({
    layout: plan.layout,
    system: kit.system,
    scheduler: kit.scheduler,
    random: seededRandom(1),
    ...options,
    persistence,
    timetable: plan,
  });
  plants.push(sim.plant);
  const { plant } = sim;

  /** The dispatcher's journal, in order. */
  const journal = async (): Promise<DispatcherEvent[]> =>
    (await persistence.journal.read(dispatcherStreamId(plan), 1, 1_000_000)).map(
      (e) => e.event as DispatcherEvent,
    );

  /** Every working ended in the dispatcher's journal, and every train gone from the plant. */
  const finished = async (): Promise<boolean> => {
    const ended = new Set(
      (await journal()).flatMap((e) => (e.type === 'workingEnded' ? [e.working] : [])),
    );
    return (
      [...plan.workings.keys()].every((h) => ended.has(h)) &&
      Object.keys(plant.snapshot().trains).length === 0
    );
  };

  /**
   * Advances `stepMs` at a time until the timetable has finished, and returns when the last
   * working ended, from its journal stamp.
   * @throws Error if it hasn't finished within `maxMs`.
   */
  const runToEnd = async (maxMs = 5_400_000, stepMs = 10_000) => {
    while (!(await finished())) {
      const now = kit.scheduler.now();
      if (now >= maxMs) throw new Error(`The timetable hadn't finished at ${String(now)} ms`);
      await kit.advance(stepMs);
    }
    const stored = await persistence.journal.read(dispatcherStreamId(plan), 1, 1_000_000);
    return Math.max(
      ...stored
        .filter((e) => (e.event as DispatcherEvent).type === 'workingEnded')
        .map((e) => e.timestamp),
    );
  };

  return {
    sim,
    plant,
    persistence,
    journal,
    finished,
    runToEnd,
    /** Moves virtual time to `ms`, running every tick, timer and message on the way. */
    async to(ms: number): Promise<void> {
      await kit.advance(ms - kit.scheduler.now());
    },
    async status(): Promise<DispatcherStatus> {
      const ref = sim.dispatcher;
      if (ref === null) throw new Error('No dispatcher');
      const reply = ref.ask<DispatcherStatus>((replyTo) => ({ type: 'status', replyTo }));
      await kit.settle();
      return reply;
    },
    /** The plant's record entries of one type. */
    entries: <T extends PlantRecord['type']>(type: T) =>
      plant.record.filter((r): r is Extract<PlantRecord, { type: T }> => r.type === type),
  };
}

/** A time a train stood still with its head on one section, from the plant's truth. */
export interface Stand {
  readonly train: string;
  readonly section: string;
  readonly from: number;
  /** When it moved again, or the last tick it was seen standing. */
  readonly to: number;
}

/**
 * Watches the plant every tick: when each train stood still, and on which section, and any tick
 * where trains on one single-line stretch faced both ways.
 */
export function watchPlant(plan: TimetablePlan, plant: ReturnType<typeof createSim>['plant']) {
  const stands: Stand[] = [];
  const open = new Map<string, { section: string; from: number; to: number }>();
  const bothWays: { at: number; stretch: string; trains: string[] }[] = [];
  const lines = plan.singleLines.map((l) => ({ id: l.id, sections: new Set(l.sections) }));
  const close = (train: string) => {
    const stand = open.get(train);
    if (stand !== undefined) stands.push({ train, ...stand });
    open.delete(train);
  };
  const stop = plant.field.onTick((at) => {
    const { trains } = plant.snapshot();
    for (const id of [...open.keys()]) if (trains[id] === undefined) close(id);
    for (const train of Object.values(trains)) {
      const head = train.steps.at(-1)?.section ?? '';
      const stand = open.get(train.id);
      if (train.speed === 0 && stand?.section === head) stand.to = at;
      else {
        close(train.id);
        if (train.speed === 0) open.set(train.id, { section: head, from: at, to: at });
      }
    }
    for (const line of lines) {
      const facing = new Map<string, string>();
      for (const train of Object.values(trains)) {
        for (const step of train.steps) {
          if (line.sections.has(step.section)) facing.set(train.id, step.direction);
        }
      }
      if (new Set(facing.values()).size > 1) {
        bothWays.push({ at, stretch: line.id, trains: [...facing.keys()] });
      }
    }
  });
  return {
    stands,
    bothWays,
    /** Stops watching, and closes every stand still open. */
    done() {
      stop();
      for (const train of [...open.keys()]) close(train);
    },
  };
}

/**
 * Every claim in the journal, checked after every event: none takes a stretch or a place another
 * train holds. Returns what it found wrong.
 */
export function doubleClaims(events: readonly DispatcherEvent[]): string[] {
  const wrong: string[] = [];
  let state = INITIAL_DISPATCHER_STATE;
  for (const [i, event] of events.entries()) {
    if (event.type === 'claimed') {
      const stretch = event.stretch === null ? undefined : state.stretches[event.stretch];
      if (stretch !== undefined && stretch.train !== event.train) {
        wrong.push(`event ${String(i)}: ${String(event.stretch)} is ${stretch.train}'s`);
      }
      const place = state.places[event.place];
      if (place !== undefined && place.train !== event.train) {
        wrong.push(`event ${String(i)}: ${event.place} is ${place.train}'s`);
      }
    }
    state = onDispatcherEvent(state, event);
  }
  return wrong;
}

/** One plant tick, the most a stand's length is off by. */
const TICK_MS = 100;

/**
 * What the plant says of each call and each start that waits for its time: the train stood on the
 * signal's berth section for at least the dwell, and left no earlier than it should, with the
 * timetable's time 0 at `startsAt` on the plant's clock. Each problem found, by working.
 */
export function callsKept(
  plan: TimetablePlan,
  stands: readonly Stand[],
  startsAt = 0,
  /** The workings to check, of any cycle. Default cycle 1's. */
  workings: Iterable<WorkingPlan> = plan.workings.values(),
): string[] {
  const wrong: string[] = [];
  for (const w of workings) {
    const waits = [...w.calls.values()].map((c) => ({
      signal: c.signal,
      dwellMs: c.dwell * 1000,
      notBefore: (c.notBefore ?? 0) * 1000,
    }));
    if ('standsAt' in w.working.starts) {
      waits.push({ signal: w.working.starts.standsAt, dwellMs: 0, notBefore: w.dueMs });
    }
    for (const { signal, dwellMs, notBefore } of waits) {
      const section = signalBerth(plan.layout, signal)?.section;
      const kept = stands.some(
        (s) =>
          s.train === w.train &&
          s.section === section &&
          s.to - s.from >= dwellMs - TICK_MS &&
          s.to >= startsAt + notBefore,
      );
      if (!kept) wrong.push(`${w.headcode} at ${signal}`);
    }
  }
  return wrong;
}
