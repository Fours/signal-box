// A sim on the test kit, for the interlocking's tests: the plant, the field and the areas on the
// kit's system and scheduler, with an in-memory journal.
import { readFileSync } from 'node:fs';
import type { ActorRef } from '@kylewillett/troupe';
import { inMemoryPersistence, type Persistence } from '@kylewillett/troupe/persistence';
import { seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import {
  areaStreamId,
  type AreaStatus,
  type InterlockingEvent,
  type InterlockingMsg,
  type RouteReply,
} from '../../src/interlocking/index.js';
import { loadLayout, type Layout } from '../../src/layout/index.js';
import type { Aspect } from '../../src/field/index.js';
import { createSim, type Sim, type SimOptions } from '../../src/sim/index.js';
import { builtIn } from '../plant/helpers.js';

export type SimSetupOptions = Partial<Omit<SimOptions, 'layout' | 'system' | 'scheduler'>>;

/** Every plant a test made, so the suite can check none recorded an incident. */
export const plants: Sim['plant'][] = [];

export function simSetup(
  kit: TestKit,
  layout: Layout = builtIn('double-junction'),
  options: SimSetupOptions = {},
) {
  // Stamped on virtual time, so a test can see when each event was persisted.
  const persistence =
    options.persistence ?? inMemoryPersistence({ clock: () => kit.scheduler.now() });
  const sim = createSim({
    layout,
    system: kit.system,
    scheduler: kit.scheduler,
    random: seededRandom(1),
    ...options,
    persistence,
  });
  plants.push(sim.plant);
  const areaId = layout.areas[0]?.id ?? '';
  /** The area's current run, which changes when it starts again. */
  const area = () => sim.areas[areaId] as ActorRef<InterlockingMsg>;
  return {
    sim,
    plant: sim.plant,
    persistence,
    get area() {
      return area();
    },
    /** Moves virtual time to `ms`, running every tick, timer and message on the way. */
    async to(ms: number): Promise<void> {
      await kit.advance(ms - kit.scheduler.now());
    },
    async set(route: string): Promise<RouteReply> {
      const reply = area().ask<RouteReply>((replyTo) => ({ type: 'setRoute', route, replyTo }));
      await kit.settle();
      return reply;
    },
    async cancel(route: string): Promise<RouteReply> {
      const reply = area().ask<RouteReply>((replyTo) => ({ type: 'cancelRoute', route, replyTo }));
      await kit.settle();
      return reply;
    },
    async status(): Promise<AreaStatus> {
      const reply = area().ask<AreaStatus>((replyTo) => ({ type: 'status', replyTo }));
      await kit.settle();
      return reply;
    },
    /** The area's journal, in order. */
    events: () => journalOf(persistence, layout, areaId),
    /** The area's journal, in order, each event with when it was persisted. */
    async stamped(): Promise<{ event: InterlockingEvent; at: number }[]> {
      const stored = await persistence.journal.read(areaStreamId(layout, areaId), 1, 100_000);
      return stored.map((e) => ({ event: e.event as InterlockingEvent, at: e.timestamp }));
    },
    /**
     * The area's decisions, in order: every event but what it learned or forgot, `indicated`,
     * `indicationsLost` and `started`.
     */
    async decisions(): Promise<InterlockingEvent[]> {
      return (await journalOf(persistence, layout, areaId)).filter(
        (e) => e.type !== 'indicated' && e.type !== 'indicationsLost' && e.type !== 'started',
      );
    },
    /** The lamp a signal shows in the plant. */
    lamp: (signal: string): Aspect => sim.plant.snapshot().signals[signal]?.lamp ?? 'danger',
    /** The plant's record of one signal's lamp changes. */
    lamps: (signal: string) =>
      sim.plant.record.filter(
        (r): r is Extract<typeof r, { type: 'lamp' }> => r.type === 'lamp' && r.signal === signal,
      ),
    /** The plant's record entries of one type. */
    entries: <T extends string>(type: T) =>
      sim.plant.record.filter((r): r is Extract<typeof r, { type: T }> => r.type === type),
  };
}

export async function journalOf(
  persistence: Persistence,
  layout: Layout,
  area: string,
): Promise<InterlockingEvent[]> {
  const stored = await persistence.journal.read(areaStreamId(layout, area), 1, 100_000);
  return stored.map((e) => e.event as InterlockingEvent);
}

/**
 * A short line whose route S1-S2 has an overlap ending in the section of points P1, without
 * reaching them, so the overlap holds P1 though the route doesn't set it:
 *
 *   J1 ──A1──S1▸ J2 ──A2──S2▸ J3 ──A3── J4 ──A4── J5
 *                                  P1 ╲
 *                                      A5── J6
 */
export function overlapOverPoints(): Layout {
  const at: Record<string, [number, number]> = {
    J1: [0, 0],
    J2: [1, 0],
    J3: [2, 0],
    J4: [3, 0],
    J5: [4, 0],
    J6: [4, 1],
  };
  const section = (id: string, from: string, to: string) => ({
    id,
    area: 'a',
    ends: [from, to],
    length: 100,
    path: [at[from], at[to]],
  });
  return loadLayout({
    id: 'overlap-over-points',
    name: 'Overlap over points',
    description: 'An overlap that ends in the section of a set of points, for pointsLocked.',
    lineSpeed: 20,
    areas: [{ id: 'a', name: 'A' }],
    joints: Object.entries(at).map(([id, xy]) => ({ id, at: xy })),
    sections: [
      section('A1', 'J1', 'J2'),
      section('A2', 'J2', 'J3'),
      section('A3', 'J3', 'J4'),
      section('A4', 'J4', 'J5'),
      section('A5', 'J4', 'J6'),
    ],
    points: [{ id: 'P1', joint: 'J4', section: 'A3', toe: 'A3', normal: 'A4', reverse: 'A5' }],
    crossings: [],
    signals: [
      { id: 'S1', section: 'A1', end: 'J2', label: '1' },
      { id: 'S2', section: 'A2', end: 'J3', label: '2' },
    ],
    routes: [],
    overlap: 100,
    approach: 200,
  });
}

/** The two-area test layout: west and east on one straight line, meeting at J4. */
export function twoAreas(): Layout {
  const file = new URL('../fixtures/layouts/two-areas.json', import.meta.url);
  return loadLayout(JSON.parse(readFileSync(file, 'utf8')));
}

/** The plain-line test layout: three plain sections between the signals each way. */
export function plainLine(): Layout {
  const file = new URL('../fixtures/layouts/plain-line.json', import.meta.url);
  return loadLayout(JSON.parse(readFileSync(file, 'utf8')));
}

/** A sim on the two-area layout, with a way to ask each area, and to wait for late replies. */
export function twoAreaSetup(kit: TestKit, options: SimSetupOptions = {}) {
  const t = simSetup(kit, twoAreas(), options);
  const area = (id: string) => t.sim.areas[id] as ActorRef<InterlockingMsg>;

  /** Moves time on 100 ms at a time until the promise settles, for up to `maxMs`. */
  async function waitFor<R>(promise: Promise<R>, maxMs = 10_000): Promise<R> {
    const state = { done: false };
    const settled = promise.finally(() => {
      state.done = true;
    });
    await kit.settle();
    const limit = kit.scheduler.now() + maxMs;
    while (!state.done) {
      if (kit.scheduler.now() >= limit) throw new Error(`No reply within ${String(maxMs)} ms`);
      await t.to(kit.scheduler.now() + 100);
    }
    return settled;
  }

  return {
    ...t,
    area,
    /** Sets a route in an area, and waits for the reply, which a boundary route may delay. */
    set: (id: string, route: string, maxMs?: number): Promise<RouteReply> =>
      waitFor(
        area(id).ask<RouteReply>((replyTo) => ({ type: 'setRoute', route, replyTo })),
        maxMs,
      ),
    async cancel(id: string, route: string): Promise<RouteReply> {
      const reply = area(id).ask<RouteReply>((replyTo) => ({
        type: 'cancelRoute',
        route,
        replyTo,
      }));
      await kit.settle();
      return reply;
    },
    async status(id: string): Promise<AreaStatus> {
      const reply = area(id).ask<AreaStatus>((replyTo) => ({ type: 'status', replyTo }));
      await kit.settle();
      return reply;
    },
    /** An area's journal, in order. */
    journal: (id: string) => journalOf(t.persistence, t.sim.layout, id),
    /**
     * Whether the two areas agree on every fringe lock: what each holds for the other is what the
     * other believes it holds.
     */
    async agree(): Promise<boolean> {
      const [west, east] = [await this.status('west'), await this.status('east')];
      return agreeing(west, east) && agreeing(east, west);
    },
    waitFor,
  };
}

/** Whether what `holder` holds for `wanter` is what `wanter` believes it holds. */
export function agreeing(holder: AreaStatus, wanter: AreaStatus): boolean {
  const held = Object.entries(holder.fringeLocks)
    .filter(([, lock]) => lock.by === wanter.area)
    .map(([route, lock]) => [route, lock.setting]);
  return (
    JSON.stringify(Object.fromEntries(held.sort())) ===
    JSON.stringify(Object.fromEntries(Object.entries(wanter.fringeHeld).sort()))
  );
}
