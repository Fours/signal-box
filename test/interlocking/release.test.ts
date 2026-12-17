// Release: sectional release behind a train, overlap release, cancelling with and without approach
// locking, and timers from a setting that's over. Every run ends with no incident in the plant.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  areaModel,
  cancelEvents,
  releasesOf,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import type { Indication } from '../../src/field/index.js';
import { builtIn, train } from '../plant/helpers.js';
import { plants, simSetup } from './helpers.js';

let kit: TestKit;

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
  plants.length = 0;
});

afterEach(async () => {
  for (const plant of plants) {
    expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
  }
  await kit.shutdown();
});

const APPROACH_MS = 120_000;
const OVERLAP_MS = 30_000;

/** Train A on T1, 300 m behind S1, facing up. */
const trainA = () => train('A', { section: 'T1', offset: 100, direction: 'up' });

/** Each section's occupancy as the journal has it after `upTo` events. */
function occupancyAfter(events: readonly InterlockingEvent[], upTo: number) {
  const occupied = new Map<string, boolean>();
  for (const event of events.slice(0, upTo)) {
    if (event.type !== 'indicated') continue;
    for (const v of event.values) if (v.kind === 'section') occupied.set(v.id, v.occupied);
  }
  return occupied;
}

describe('sectional release', () => {
  it('releases each section behind the train, in order, once the section ahead is occupied', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    expect(await t.set('S4-J15')).toEqual({ ok: true });
    await t.to(180_000);
    expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J15' }]);

    const events = await t.events();
    const releases = events.flatMap((e, i) =>
      e.type === 'sectionReleased' ? [[e, i] as const] : [],
    );
    expect(releases.map(([e]) => [e.route, e.section])).toEqual([
      ['S1-S4', 'T2'],
      ['S1-S4', 'T3'],
      ['S1-S4', 'T9'],
      ['S4-J15', 'T10'],
    ]);
    // Each released as it went clear, with the section ahead occupied: the next of the route, or
    // past S4, the overlap. S4-J15 runs to the edge of the layout, so T10 has nothing ahead.
    const ahead: Record<string, string | undefined> = { T2: 'T3', T3: 'T9', T9: 'T10' };
    for (const [release, i] of releases) {
      const occupied = occupancyAfter(events, i);
      expect(occupied.get(release.section)).toBe(false);
      const next = ahead[release.section];
      if (next !== undefined) expect(occupied.get(next)).toBe(true);
      // In the same append as the indication that made it clear.
      const previous = events.slice(0, i).findLast((e) => e.type === 'indicated');
      expect(previous?.type === 'indicated' && previous.values).toContainEqual({
        kind: 'section',
        id: release.section,
        occupied: false,
      });
    }

    const decisions = (await t.decisions()).filter((e) => e.type !== 'sectionReleased');
    expect(decisions).toEqual([
      { type: 'routeSet', route: 'S1-S4', setting: 1 },
      { type: 'routeSet', route: 'S4-J15', setting: 1 },
      { type: 'signalCleared', route: 'S4-J15', setting: 1 },
      { type: 'signalCleared', route: 'S1-S4', setting: 1 },
      { type: 'overlapReleased', route: 'S1-S4', setting: 1 },
      { type: 'routeReleased', route: 'S1-S4', setting: 1 },
      { type: 'routeReleased', route: 'S4-J15', setting: 1 },
    ]);
    const status = await t.status();
    expect(status.routes['S1-S4']).toEqual({ phase: 'unset', setting: 1 });
    expect(Object.values(status.sections).every((s) => s.lockedBy.length === 0)).toBe(true);
    expect(status.points.P1).toMatchObject({ lockedBy: [], wanted: null });
  });

  it('releases nothing for a flicker, nor for a section that was never occupied', async () => {
    const t = simSetup(kit);
    await t.to(200);
    await t.set('S1-S2');
    await t.to(1_000);
    expect(t.lamp('S1')).toBe('proceed');

    // T2 flickers with nothing ahead: S1 goes to danger for good, but T2 stays locked.
    t.plant.occupyByHand('T2', true);
    await t.to(1_200);
    t.plant.occupyByHand('T2', false);
    await t.to(1_400);
    // T3, ahead, is occupied while T2 is clear: T2 never went clear, so still nothing.
    t.plant.occupyByHand('T3', true);
    await t.to(1_600);
    expect((await t.decisions()).map((e) => e.type)).toEqual(['routeSet', 'signalCleared']);
    expect((await t.status()).sections.T2?.lockedBy).toEqual(['S1-S2']);

    // T2 is occupied, then T3 with it, and T2 goes clear while T3 is: that's a train moving on,
    // and T2 releases. T3 must go occupied while T2 is, as a train's does (decision 0023).
    t.plant.occupyByHand('T3', false);
    await t.to(1_800);
    t.plant.occupyByHand('T2', true);
    await t.to(2_000);
    t.plant.occupyByHand('T3', true);
    await t.to(2_200);
    t.plant.occupyByHand('T2', false);
    await t.to(2_400);
    expect((await t.decisions()).slice(2)).toEqual([
      { type: 'sectionReleased', route: 'S1-S2', setting: 1, section: 'T2' },
    ]);
    t.plant.occupyByHand('T3', false);
    await t.to(2_600);
    expect((await t.status()).sections.T2?.lockedBy).toEqual([]);
    expect((await t.status()).sections.T3?.lockedBy).toEqual(['S1-S2']);
  });

  it('releases a section that comes known clear, from unknown, behind a train already releasing the route (T8)', () => {
    // An area that restarts, or loses its indications, while a train leaves a section sees it go
    // from unknown to clear, never from occupied: T8's hunt found a route held for good behind a
    // train at the terminus that way, its points locked against the next train's route.
    const model = areaModel(builtIn('double-junction'), 'dj');
    const indicate = (values: Record<string, boolean>): InterlockingEvent => ({
      type: 'indicated',
      values: Object.entries(values).map(([id, occupied]) => ({
        kind: 'section' as const,
        id,
        occupied,
      })),
    });
    const fold = (...events: InterlockingEvent[]) => events.reduce(model.onEvent, model.initial);
    const clear = { T1: false, T2: false, T3: false, T4: false, T5: false };
    const entered: InterlockingEvent[] = [
      indicate(clear),
      { type: 'routeSet', route: 'S1-S2', setting: 1 },
      { type: 'signalCleared', route: 'S1-S2', setting: 1 },
      indicate({ T2: true }),
    ];
    const at = { route: 'S1-S2', setting: 1 };

    // Released behind the train as far as T2, then restarted with the train in T3.
    const restarted = fold(
      ...entered,
      indicate({ T3: true }),
      indicate({ T2: false }),
      { type: 'sectionReleased', ...at, section: 'T2' },
      { type: 'started' },
    );
    // The field's first report after the restart: the train has gone on into T4.
    const after = model.onEvent(restarted, indicate({ ...clear, T4: true }));
    expect(releasesOf(model, restarted, after)).toEqual([
      { type: 'sectionReleased', ...at, section: 'T3' },
    ]);
    // With nothing ahead occupied it's no sign of a train, and nothing releases.
    const quiet = model.onEvent(restarted, indicate(clear));
    expect(releasesOf(model, restarted, quiet)).toEqual([]);

    // Before any section has released, the route holds no proof a train has been in it: a section
    // ahead that reads occupied could be a failed track circuit, with the train still to come.
    const early = fold(...entered, { type: 'started' });
    const report = model.onEvent(early, indicate({ ...clear, T3: true }));
    expect(releasesOf(model, early, report)).toEqual([]);
  });

  it('releases the last section of a route to the edge only once its train has passed into it (T8)', () => {
    // Open question 9: S2-J6 locks T5 alone, to the edge of the layout, with no overlap. Its
    // track circuit failed to occupied before A got there, and, repaired, read clear: the area
    // took that for A leaving the layout, released the route ahead of A, and took its authority.
    const model = areaModel(builtIn('double-junction'), 'dj');
    const indicate = (values: Record<string, boolean>): InterlockingEvent => ({
      type: 'indicated',
      values: Object.entries(values).map(([id, occupied]) => ({
        kind: 'section' as const,
        id,
        occupied,
      })),
    });
    const fold = (events: InterlockingEvent[], from = model.initial) =>
      events.reduce(model.onEvent, from);
    const routes = [
      { route: 'S1-S2', setting: 1 },
      { route: 'S2-J6', setting: 1 },
    ];
    const granted = fold([
      indicate({ T1: true, T2: false, T3: false, T4: false, T5: false }),
      ...routes.flatMap((r): InterlockingEvent[] => [
        { type: 'routeSet', ...r },
        { type: 'signalCleared', ...r },
      ]),
      { type: 'trainRegistered', train: 'A', berth: 'S1' },
      { type: 'authorityGranted', train: 'A', version: 2, routes, end: { joint: 'J6' } },
    ]);
    const failed = model.onEvent(granted, indicate({ T5: true }));
    expect(failed.routes['S2-J6']).toMatchObject({ phase: 'releasing', locked: ['T5'] });
    const repaired = model.onEvent(failed, indicate({ T5: false }));
    // A still has T1 to T4 to run: T5 reading clear isn't A leaving.
    expect(releasesOf(model, failed, repaired)).toEqual([]);

    // Once A has passed into T5, and every section behind it reads clear, T5 going clear is A
    // leaving the layout.
    const at = { route: 'S1-S2', setting: 1 };
    const inT5 = fold(
      [
        indicate({ T2: true, T1: false }),
        indicate({ T3: true, T2: false }),
        { type: 'sectionReleased', ...at, section: 'T2' },
        indicate({ T4: true, T3: false }),
        { type: 'sectionReleased', ...at, section: 'T3' },
        indicate({ T5: true, T4: false }),
        { type: 'sectionReleased', ...at, section: 'T4' },
        { type: 'routeReleased', ...at },
      ],
      repaired,
    );
    const left = model.onEvent(inT5, indicate({ T5: false }));
    expect(releasesOf(model, inT5, left)).toEqual([
      { type: 'sectionReleased', route: 'S2-J6', setting: 1, section: 'T5' },
      { type: 'routeReleased', route: 'S2-J6', setting: 1 },
    ]);
  });

  it('releases no section ahead of its train for two failed track circuits, one repaired (T8)', () => {
    // T8's hunt: L_T8's track circuit had failed to occupied, and L_T9's, repaired, went from
    // occupied to clear, just as a train leaving L_T9 for L_T8 would look. The single line released
    // L_T9 ahead of u4, which still held authority through it, and once u4 ran into it, it stood
    // outside its own authority. Here T3 and T2 fail ahead of A, standing in T1, and T2 is repaired.
    const model = areaModel(builtIn('double-junction'), 'dj');
    const indicate = (values: Record<string, boolean>): InterlockingEvent => ({
      type: 'indicated',
      values: Object.entries(values).map(([id, occupied]) => ({
        kind: 'section' as const,
        id,
        occupied,
      })),
    });
    const fold = (events: InterlockingEvent[], from = model.initial) =>
      events.reduce(model.onEvent, from);
    const at = { route: 'S1-S2', setting: 1 };
    const failed = fold([
      indicate({ T1: true, T2: false, T3: false, T4: false, T5: false }),
      { type: 'routeSet', ...at },
      { type: 'signalCleared', ...at },
      { type: 'trainRegistered', train: 'A', berth: 'S1' },
      { type: 'authorityGranted', train: 'A', version: 2, routes: [at], end: { signal: 'S2' } },
      indicate({ T3: true }),
      indicate({ T2: true }),
    ]);
    const repaired = model.onEvent(failed, indicate({ T2: false }));
    // A still stands in T1, behind T2: T2 going clear isn't A leaving it.
    expect(releasesOf(model, failed, repaired)).toEqual([]);
    // Once A has run into T2 and out of T1, T2 going clear with T3 occupied is A leaving it.
    const inT2 = fold([indicate({ T2: true }), indicate({ T1: false })], repaired);
    const left = model.onEvent(inT2, indicate({ T2: false }));
    expect(releasesOf(model, inT2, left)).toEqual([
      { type: 'sectionReleased', ...at, section: 'T2' },
    ]);
  });

  it('releases no section ahead of a train handed on that is still in the neighbour’s track (T8)', () => {
    // T8's hunt, as above, on the single line: u4, accepted at L_S8 from the terminus, was still in
    // T_T16, behind the fringe section T_T15 that its authority here starts at, which read clear.
    const model = areaModel(builtIn('network'), 'single');
    // The single line's sections have axle counters (milestone 5, T1), which the field reports
    // beside their track circuits, reading the same here.
    const counted = new Set(model.layout.sections.filter((s) => s.axleCounter).map((s) => s.id));
    const indicate = (values: Record<string, boolean>): InterlockingEvent => ({
      type: 'indicated',
      values: Object.entries(values).flatMap(([id, occupied]): Indication[] => [
        { kind: 'section', id, occupied },
        ...(counted.has(id)
          ? [{ kind: 'axleCounter' as const, id, occupied, disturbed: false }]
          : []),
      ]),
    });
    const at = { route: 'L_S8-L_S2', setting: 1 };
    const events: InterlockingEvent[] = [
      indicate({ T_T15: false, L_T9: false, L_T8: false, L_T7: false }),
      { type: 'routeSet', ...at },
      { type: 'signalCleared', ...at },
      { type: 'trainAccepted', train: 'u4', at: 'L_S8', from: 'terminus' },
      { type: 'authorityGranted', train: 'u4', version: 1, routes: [at], end: { signal: 'L_S2' } },
      indicate({ L_T8: true }),
      indicate({ L_T9: true }),
    ];
    const failed = events.reduce(model.onEvent, model.initial);
    const repaired = model.onEvent(failed, indicate({ L_T9: false }));
    const head = (section: string) =>
      new Map([['u4', { section, offset: 10, direction: 'down' as const }]]);
    expect(releasesOf(model, failed, repaired, head('T_T16'))).toEqual([]);
    // With its head on its steps, or no report heard, the track circuits decide as before.
    const released = [{ type: 'sectionReleased', ...at, section: 'L_T9' }];
    expect(releasesOf(model, failed, repaired, head('L_T8'))).toEqual(released);
    expect(releasesOf(model, failed, repaired)).toEqual(released);
  });

  it('releases a front section known clear behind a train two sections on, once the route is entered (T8)', () => {
    // T8's hunt: failed track circuits held a route's front while the train ran on. Repaired, the
    // front read clear with the next section clear too, which is how a flicker looks, and the
    // route was held behind the train for good.
    const model = areaModel(builtIn('passing-loop'), 'pl');
    const indicate = (values: Record<string, boolean>): InterlockingEvent => ({
      type: 'indicated',
      values: Object.entries(values).map(([id, occupied]) => ({
        kind: 'section' as const,
        id,
        occupied,
      })),
    });
    const fold = (events: InterlockingEvent[], from = model.initial) =>
      events.reduce(model.onEvent, from);
    const at = { route: 'S3-J10', setting: 1 };
    const set = fold([
      indicate({ T5: true, T6: false, T7: false, T8: false, T9: false }),
      { type: 'routeSet', ...at },
      { type: 'signalCleared', ...at },
    ]);
    const entered = fold(
      [
        indicate({ T6: true, T5: false }),
        indicate({ T7: true, T6: false }),
        { type: 'sectionReleased', ...at, section: 'T6' },
      ],
      set,
    );
    // T7 failed to occupied as the train ran on into T9.
    const failed = fold([indicate({ T8: true }), indicate({ T9: true, T8: false })], entered);
    expect(failed.routes['S3-J10']).toMatchObject({ locked: ['T7', 'T8', 'T9'] });
    const repaired = model.onEvent(failed, indicate({ T7: false }));
    expect(releasesOf(model, failed, repaired)).toEqual([
      { type: 'sectionReleased', ...at, section: 'T7' },
      { type: 'sectionReleased', ...at, section: 'T8' },
    ]);

    // Before any section has released, the route holds no proof a train has been in it, and an
    // occupied section further on could be a failed track circuit, with the train still to come.
    const early = fold([indicate({ T8: true })], set);
    expect(releasesOf(model, set, early)).toEqual([]);
    // Nor past a section that isn't known clear.
    const unsure = fold([{ type: 'started' }, indicate({ T7: false, T9: true })], failed);
    expect(releasesOf(model, failed, unsure)).toEqual([]);
  });

  it('releases nothing in a route whose signal never cleared', () => {
    const model = areaModel(builtIn('double-junction'), 'dj');
    const indicate = (values: [string, boolean][]) => ({
      type: 'indicated' as const,
      values: values.map(([id, occupied]) => ({ kind: 'section' as const, id, occupied })),
    });
    const set = model.onEvent(
      model.onEvent(
        model.initial,
        indicate([
          ['T2', true],
          ['T3', true],
        ]),
      ),
      { type: 'routeSet', route: 'S1-S2', setting: 1 },
    );
    const after = model.onEvent(set, indicate([['T2', false]]));
    expect(releasesOf(model, set, after)).toEqual([]);
  });
});

describe('overlap release', () => {
  it('releases the overlap 30 s after the train occupies the route’s last section', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S4');
    await t.to(150_000);
    // The lineside driver stopped at S4, at danger, in T9.
    expect(t.plant.snapshot().trains.A).toMatchObject({ speed: 0 });

    const stamped = await t.stamped();
    const occupiedT9 = stamped.find(
      ({ event }) =>
        event.type === 'indicated' &&
        event.values.some((v) => v.kind === 'section' && v.id === 'T9' && v.occupied),
    );
    const released = stamped.find(({ event }) => event.type === 'overlapReleased');
    expect(released?.event).toEqual({ type: 'overlapReleased', route: 'S1-S4', setting: 1 });
    expect(released?.at).toBe((occupiedT9?.at ?? 0) + OVERLAP_MS);

    // The train is standing in T9, so the route holds it still, and its conflicts wait.
    const status = await t.status();
    expect(status.routes['S1-S4']).toEqual({ phase: 'releasing', setting: 1 });
    expect(status.sections.T9?.lockedBy).toEqual(['S1-S4']);
    expect(status.sections.T10?.lockedBy).toEqual([]);
    expect(await t.set('S3-S6')).toEqual({
      ok: false,
      refusal: { reason: 'conflict', with: 'S1-S4' },
    });
  });

  it('releases the overlap as soon as the train enters the next route, before its timer', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S4');
    while (!t.entries('trainEntered').some((r) => r.section === 'T9')) {
      await t.to(kit.scheduler.now() + 500);
    }
    const enteredT9 = kit.scheduler.now();
    expect(await t.set('S4-J15')).toEqual({ ok: true });
    await t.to(enteredT9 + OVERLAP_MS + 5_000);

    const stamped = await t.stamped();
    const i = stamped.findIndex(({ event }) => event.type === 'overlapReleased');
    expect(stamped[i]?.event).toEqual({ type: 'overlapReleased', route: 'S1-S4', setting: 1 });
    expect(stamped[i]?.at).toBeLessThan(enteredT9 + OVERLAP_MS);
    // In the same append as T10, S4-J15's first section, going occupied.
    const cause = stamped[i - 1];
    expect(cause?.at).toBe(stamped[i]?.at);
    expect(cause?.event.type === 'indicated' && cause.event.values).toContainEqual({
      kind: 'section',
      id: 'T10',
      occupied: true,
    });
    // The overlap's timer from that setting, when it runs out, finds nothing to do.
    expect(
      (await t.decisions()).filter((e) => e.type === 'overlapReleased' && e.route === 'S1-S4'),
    ).toHaveLength(1);
  });
});

describe('cancelling', () => {
  it('releases a route whose signal never cleared at once', async () => {
    const t = simSetup(kit);
    t.plant.occupyByHand('T10', true); // S1-S4's overlap, so S1 can't clear
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S4');
    await t.to(6_000);
    expect(await t.cancel('S1-S4')).toEqual({ ok: true });
    expect((await t.decisions()).slice(1)).toEqual([
      { type: 'routeCancelled', route: 'S1-S4', setting: 1, approachLocked: false },
      { type: 'routeReleased', route: 'S1-S4', setting: 1 },
    ]);
    expect((await t.status()).routes['S1-S4']).toEqual({ phase: 'unset', setting: 1 });
    expect(await t.set('S1-S2')).toEqual({ ok: true });
  });

  it('releases a cleared route at once if its approach and its sections are clear', async () => {
    const t = simSetup(kit);
    await t.to(200);
    await t.set('S1-S2');
    await t.to(1_000);
    expect(t.lamp('S1')).toBe('proceed');
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    await t.to(1_200);
    expect((await t.decisions()).slice(2)).toEqual([
      { type: 'routeCancelled', route: 'S1-S2', setting: 1, approachLocked: false },
      { type: 'routeReleased', route: 'S1-S2', setting: 1 },
    ]);
    expect(t.lamp('S1')).toBe('danger');
  });

  it('approach locks a cleared route with a train approaching, and releases it after approachReleaseMs', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S2');
    await t.to(5_000);
    expect(t.lamp('S1')).toBe('proceed');

    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    const cancelledAt = kit.scheduler.now();
    // Cancelling again changes nothing.
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    await t.to(cancelledAt + 1_000);
    expect((await t.decisions()).slice(2)).toEqual([
      { type: 'routeCancelled', route: 'S1-S2', setting: 1, approachLocked: true },
    ]);
    expect(t.lamp('S1')).toBe('danger');
    expect(await t.set('S1-S4')).toEqual({
      ok: false,
      refusal: { reason: 'conflict', with: 'S1-S2' },
    });

    await t.to(cancelledAt + APPROACH_MS - 1_000);
    expect((await t.status()).routes['S1-S2']).toEqual({ phase: 'approachLocked', setting: 1 });
    // The train stopped at S1, at danger, and never entered the route.
    expect(t.plant.snapshot().trains.A).toMatchObject({ speed: 0 });
    expect(t.entries('trainEntered').some((r) => r.section === 'T2')).toBe(false);

    await t.to(cancelledAt + APPROACH_MS + 1_000);
    const stamped = await t.stamped();
    expect(stamped.at(-1)).toEqual({
      event: { type: 'routeReleased', route: 'S1-S2', setting: 1 },
      at: cancelledAt + APPROACH_MS,
    });
    expect(await t.set('S1-S4')).toEqual({ ok: true });
  });

  it('approach locks a route with the train in it, which then releases behind the train', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S4');
    await t.set('S4-J15');
    while (!t.entries('trainEntered').some((r) => r.section === 'T3')) {
      await t.to(kit.scheduler.now() + 500);
    }
    // The approach is clear, but the train is in the route: its sections ahead stay locked.
    expect(await t.cancel('S1-S4')).toEqual({ ok: true });
    await t.to(kit.scheduler.now() + 60_000);
    const decisions = (await t.decisions()).filter((e) => 'route' in e && e.route === 'S1-S4');
    expect(decisions.map((e) => e.type)).toEqual([
      'routeSet',
      'signalCleared',
      'routeCancelled', // with the train's head in T3 and its tail still in T2
      'sectionReleased',
      'sectionReleased',
      'overlapReleased',
      'sectionReleased',
      'routeReleased',
    ]);
    expect(decisions[2]).toMatchObject({ approachLocked: true });
  });
});

describe('timers from an earlier setting', () => {
  it('release nothing of a later setting', async () => {
    const t = simSetup(kit);
    t.plant.placeTrain(trainA());
    await t.to(200);
    await t.set('S1-S4');
    await t.set('S4-J15');
    while (!t.entries('trainEntered').some((r) => r.section === 'T3')) {
      await t.to(kit.scheduler.now() + 500);
    }
    // Setting 1 is approach locked with the train in it, and its overlap will wait on a timer
    // once the train occupies T9. The train releases it all first.
    await t.cancel('S1-S4');
    const cancelledAt = kit.scheduler.now();
    await t.to(cancelledAt + 60_000);
    expect((await t.status()).routes['S1-S4']).toEqual({ phase: 'unset', setting: 1 });

    // Setting 2 is set and clears before either timer of setting 1 runs out.
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(cancelledAt + APPROACH_MS + 10_000);
    expect((await t.status()).routes['S1-S4']).toEqual({ phase: 'cleared', setting: 2 });
    expect((await t.decisions()).slice(-2)).toEqual([
      { type: 'routeSet', route: 'S1-S4', setting: 2 },
      { type: 'signalCleared', route: 'S1-S4', setting: 2 },
    ]);

    // Told by hand, as a late or duplicated timer would be: nothing is persisted.
    const before = (await t.events()).length;
    t.area.tell({ type: 'approachTimedOut', route: 'S1-S4', setting: 1 });
    t.area.tell({ type: 'overlapTimedOut', route: 'S1-S4', setting: 1 });
    t.area.tell({ type: 'approachTimedOut', route: 'S1-S4', setting: 2 }); // not approach locked
    t.area.tell({ type: 'overlapTimedOut', route: 'S1-S4', setting: 2 }); // not waiting
    await kit.settle();
    expect(await t.events()).toHaveLength(before);
    expect(t.lamp('S1')).toBe('proceed');
  });

  it('cancelling persists nothing for a route that is not set', () => {
    const model = areaModel(builtIn('double-junction'), 'dj');
    expect(cancelEvents(model, model.initial, 'S1-S4')).toEqual([]);
    expect(cancelEvents(model, model.initial, 'nope')).toEqual([]);
  });
});
