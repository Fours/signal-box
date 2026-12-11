// The dispatcher on the demo network in one process (the spec's "The dispatcher", decision 0014):
// it runs the whole timetable to its end, with every call kept for at least its dwell, judged on
// the plant; takes two trains whose routes conflict in timetable order, the second waiting at its
// signal; never claims a single-line stretch for two trains, nor lets trains face both ways on
// one; and runs a timetable through that would deadlock without claims. Every run ends with no
// incident in the plant's record, and no error logged.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { InterlockingEvent } from '../../src/interlocking/index.js';
import { loadTimetable, signalBerth, type TimetablePlan } from '../../src/timetable/index.js';
import { journalOf, plants } from '../interlocking/helpers.js';
import { builtIn } from '../plant/helpers.js';
import {
  dispatchSetup,
  doubleClaims,
  networkWithoutSingleLines,
  timetable,
  timetableJson,
  watchPlant,
  type Stand,
} from './helpers.js';

let kit: TestKit;

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
  plants.length = 0;
});

afterEach(async () => {
  expect(kit.logs.filter((l) => l.level === 'error')).toEqual([]);
  for (const plant of plants) {
    expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
  }
  await kit.shutdown();
});

/** One plant tick, the most a stand's length is off by. */
const TICK_MS = 100;

/**
 * What the plant says of each call and each start that waits for its time: the train stood on the
 * signal's berth section for at least the dwell, and left no earlier than it should. Each problem
 * found, by working.
 */
function callsKept(plan: TimetablePlan, stands: readonly Stand[]): string[] {
  const wrong: string[] = [];
  for (const w of plan.workings.values()) {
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
          s.to >= notBefore,
      );
      if (!kept) wrong.push(`${w.headcode} at ${signal}`);
    }
  }
  return wrong;
}

describe('the whole timetable', () => {
  it('runs network-hour to its end, keeping every call, with no incident', async () => {
    const plan = timetable('network-hour');
    const t = dispatchSetup(kit, plan);
    const watch = watchPlant(plan, t.plant);
    const endedAt = await t.runToEnd();
    watch.done();

    // About an hour: the last train leaves within an hour and a quarter.
    expect(endedAt).toBeGreaterThan(50 * 60_000);
    expect(endedAt).toBeLessThan(75 * 60_000);
    expect(callsKept(plan, watch.stands)).toEqual([]);
    // For instance: u1 stood in platform 1 for its two minutes, and u5 there until 38 minutes.
    const platform = (train: string) =>
      watch.stands.find((s) => s.train === train && s.section === 'T_T5');
    expect(platform('u1')?.to).toBeGreaterThanOrEqual((platform('u1')?.from ?? 0) + 120_000);
    expect(platform('u5')?.to).toBeGreaterThanOrEqual(2_280_000);
    expect(watch.bothWays).toEqual([]);
    const journal = await t.journal();
    expect(doubleClaims(journal)).toEqual([]);
    // Every working started and ended, and every train left at an edge, none at a buffer stop.
    const ended = journal.flatMap((e) => (e.type === 'workingEnded' ? [e.working] : []));
    expect(new Set(ended)).toEqual(new Set(plan.workings.keys()));
    expect(
      t
        .entries('trainGone')
        .map((g) => g.joint)
        .sort(),
    ).toEqual(['J_J15', ...Array<string>(7).fill('J_J7')]);
    // Trains turned round in each of the terminus's three platforms.
    expect(
      t
        .entries('endsChanged')
        .map((e) => e.train)
        .sort(),
    ).toEqual(['u1', 'u3', 'u5', 'u6']);
    // Trains crossed at the loop: at some moment one stood on each of its two lines.
    const onLoop = (section: string) => watch.stands.filter((s) => s.section === section);
    const crossed = onLoop('L_T5').some((a) =>
      onLoop('L_T11').some((b) => a.train !== b.train && a.from <= b.to && b.from <= a.to),
    );
    expect(crossed).toBe(true);
    expect(await t.status()).toMatchObject({ stretches: {}, places: {}, node: null });
  }, 120_000);
});

describe('conflicting routes', () => {
  it.each([
    ['2B01', '1B01', { '1B01': 30.6, '2B01': 30.2 }],
    ['1B01', '2B01', { '1B01': 30.2, '2B01': 30.6 }],
  ])(
    'takes %s, due first, before %s, which waits at its signal',
    async (first, second, due) => {
      const json = structuredClone(timetableJson('diamond')) as {
        workings: { headcode: string; starts: { at: number } }[];
      };
      for (const w of json.workings) w.starts.at = due[w.headcode as keyof typeof due];
      const plan = loadTimetable(json, builtIn('network'));
      const t = dispatchSetup(kit, plan);
      const watch = watchPlant(plan, t.plant);
      const train = (h: string) => plan.workings.get(h)?.train ?? '';
      // Each tick, whether the second train stood at its berth while the first was on the diamond.
      const berth = signalBerth(plan.layout, plan.workings.get(second)?.signals[0] ?? '');
      let waited = 0;
      let moved = false;
      const stop = t.plant.field.onTick(() => {
        const { trains } = t.plant.snapshot();
        const onDiamond = trains[train(first)]?.steps.some(
          (s) => s.section === 'J_T8' || s.section === 'J_T9',
        );
        const waiting = trains[train(second)];
        if (onDiamond === true && waiting !== undefined) {
          if (waiting.speed === 0 && waiting.steps.at(-1)?.section === berth?.section) waited += 1;
          else moved = true;
        }
      });
      await t.runToEnd(1_200_000, 1_000);
      stop();
      watch.done();

      expect(waited).toBeGreaterThan(10);
      expect(moved).toBe(false);
      // In the junction's journal, the first's route over the diamond is set, then released, and
      // only then is the second's.
      const routes = (await journalOf(t.persistence, plan.layout, 'junction')).filter(
        (e): e is Extract<InterlockingEvent, { type: 'routeSet' | 'routeReleased' }> =>
          e.type === 'routeSet' || e.type === 'routeReleased',
      );
      const over = (h: string) => plan.workings.get(h)?.routes[0]?.id ?? '';
      const at = (type: string, route: string) =>
        routes.findIndex((e) => e.type === type && e.route === route);
      expect(at('routeSet', over(first))).toBe(0);
      expect(at('routeReleased', over(first))).toBeLessThan(at('routeSet', over(second)));
      expect(callsKept(plan, watch.stands)).toEqual([]);
    },
    60_000,
  );
});

describe('single-line stretches', () => {
  it('deadlocks at the loop without claims: each train waits for the other for ever', async () => {
    const plan = timetable('crossing', networkWithoutSingleLines());
    const t = dispatchSetup(kit, plan);
    const watch = watchPlant(plan, t.plant);
    await t.to(20 * 60_000);
    watch.done();
    expect(await t.finished()).toBe(false);
    // Face to face, either side of the loop's east points, standing for the last ten minutes.
    const { trains } = t.plant.snapshot();
    expect(trains['up']?.steps.at(-1)).toEqual({ section: 'L_T5', direction: 'up' });
    expect(trains['down']?.steps.at(-1)).toEqual({ section: 'L_T8', direction: 'down' });
    for (const id of ['up', 'down']) {
      const stand = watch.stands.find((s) => s.train === id && s.to === kit.scheduler.now());
      expect(stand?.from).toBeLessThan(10 * 60_000);
    }
    expect(await t.status()).toMatchObject({ stretches: {} });
  }, 60_000);

  it('runs the same timetable to its end with claims, holding one train until the other has passed', async () => {
    const plan = timetable('crossing');
    const t = dispatchSetup(kit, plan);
    const watch = watchPlant(plan, t.plant);
    await t.runToEnd(1_800_000);
    watch.done();
    expect(watch.bothWays).toEqual([]);
    const journal = await t.journal();
    expect(doubleClaims(journal)).toEqual([]);
    // The up train claimed the first stretch and the loop's main line, so the down train waited
    // in its platform, past its time, until the up train had both stretches behind it.
    const claims = journal.filter((e) => e.type === 'claimed' || e.type.endsWith('Released'));
    expect(claims.slice(0, 3)).toEqual([
      { type: 'claimed', train: 'down', working: '2D01', stretch: null, place: 'T_T7' },
      { type: 'claimed', train: 'up', working: '1U01', stretch: 'SL1', place: 'L_T5' },
      { type: 'stretchReleased', stretch: 'SL1' },
    ]);
    const downClaims = claims.findIndex(
      (e) => e.type === 'claimed' && e.stretch === 'SL2' && e.train === 'down',
    );
    const upPassed = claims.findIndex((e) => e.type === 'placeReleased' && e.place === 'L_T5');
    expect(upPassed).toBeGreaterThan(0);
    expect(downClaims).toBeGreaterThan(upPassed);
    const waited = watch.stands.find((s) => s.train === 'down' && s.section === 'T_T7');
    expect(waited?.to).toBeGreaterThan(5 * 60_000);
    expect(callsKept(plan, watch.stands)).toEqual([]);
  }, 60_000);
});
