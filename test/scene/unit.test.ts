// Milestone 6, T5: the trains on the board as modern multiple units. A train's unit, its cars and
// their details, comes from its id and its length, so it's the same in every view, in every area,
// live and replayed, and mirrored, so it looks the same turned round (its triangle budget is
// site/src/scene/render/trains.test.ts's). And its wheels turn only as far as it has rolled: paused, every train stands still, its
// wheels too, and at 16× and above they stop turning, as they'd strobe.
import { scenario } from '@kylewillett/troupe/rehearsal';
import type { FromWorker, PanelView, Replayed } from '../../src/worker/index.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { railwayScenarioOptions } from '../../src/rehearsal/index.js';
import { createReplayRun } from '../../src/worker/replay-run.js';
import {
  CAR_M,
  EMPTY_FEED,
  SPIN_UNTIL,
  carsOf,
  drawAt,
  feedOn,
  indexOf,
  sceneOf,
  signatureOf,
  unitOf,
  type Feed,
  type SceneValues,
  type TrackIndex,
} from '../../site/src/scene/model/index.ts';
import { timetable } from '../dispatcher/helpers.js';
import { liveSetup } from '../worker/helpers.js';

/** The most units e2e/scene.spec.ts counts on a board against Little Railway's triangles. */
const MOST_UNITS = 8;

const ids = Array.from({ length: 60 }, (_, i) => `1A${String(i).padStart(2, '0')}`);

describe("a train's unit", () => {
  it('has a car for each 23 m of the train, as the adapter draws, with a driving car at each end', () => {
    expect(carsOf(120)).toBe(5);
    expect(carsOf(160)).toBe(7);
    expect(carsOf(10)).toBe(1);
    expect(CAR_M).toBe(23);
    for (const length of [23, 46, 69, 120, 160, 230]) {
      const { cars } = unitOf('T1', length);
      expect(cars).toHaveLength(carsOf(length));
      expect(cars[0]?.kind).toBe('driving');
      expect(cars.at(-1)?.kind).toBe('driving');
      expect(cars.slice(1, -1).every((c) => c.kind === 'plain')).toBe(true);
    }
  });

  it('is mirrored, so a unit that turns round in a platform looks just as it did', () => {
    for (const id of ids) {
      for (const length of [69, 120, 160]) {
        const { cars } = unitOf(id, length);
        expect(cars).toEqual([...cars].reverse());
      }
    }
  });

  it('is the same for the same train every time, and differs from train to train', () => {
    for (const id of ids) expect(unitOf(id, 160)).toEqual(unitOf(id, 160));
    const looks = new Set(ids.map((id) => signatureOf(unitOf(id, 160)).replace(/^[^:]*:/, '')));
    expect(looks.size).toBeGreaterThan(ids.length / 2);
    expect(new Set(ids.map((id) => unitOf(id, 160).nose)).size).toBe(2);
  });
});

const FRAME_MS = 1000 / 60;

/** What a page drawing at 60 fps from `views`, at `speed`, draws over `ms` of real time after. */
function framesOver(
  track: TrackIndex,
  feed: Feed,
  from: number,
  ms: number,
): { readonly feed: Feed; readonly values: SceneValues[] } {
  const values: SceneValues[] = [];
  for (let real = from; real <= from + ms; real += FRAME_MS) {
    const at = drawAt(feed, real);
    if (at !== null) values.push(sceneOf(track, feed, at));
  }
  return { feed, values };
}

describe('units in a run of network-hour', { timeout: 300_000 }, () => {
  let live: PanelView[] = [];
  const replayed: PanelView[] = [];
  let rushLive: PanelView[] = [];
  let track: TrackIndex;

  beforeAll(async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 4 });
    await s.paceUntil(60 * 60_000, [25]);
    const ready = s.posted[0];
    if (ready?.type !== 'ready' || ready.closeUp === null) throw new Error('No close-up');
    track = indexOf(ready.closeUp.track);
    live = s.views();

    // network-rush, run once through by Rehearsal and replayed by the worker, a view a second,
    // and live, as network-hour is.
    const rush = timetable('network-rush');
    const live2 = liveSetup({ plan: rush });
    live2.run.start({ seed: 1, speed: 4 });
    await live2.paceUntil(10 * 60_000, [25]);
    rushLive = live2.views();
    const run = await scenario(
      railwayScenarioOptions({ layout: rush.layout, timetable: rush, mix: 'railway' }),
    ).run({ seed: 1, plan: [], untilMs: 10 * 60_000 });
    const posted: FromWorker[] = [];
    const replay = createReplayRun({
      plan: rush,
      post: (m) => posted.push(m),
      fetchJson: () => Promise.reject(new Error('No fetching here')),
    });
    replay.receive({ type: 'replay', line: run.replay });
    let done: (Replayed & { type: 'replayed' }) | undefined;
    for (let i = 0; i < 4_000 && done === undefined; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      done = posted.find((m): m is Replayed & { type: 'replayed' } => m.type === 'replayed');
    }
    if (done === undefined) throw new Error('The replay never finished');
    for (let at = done.from; at <= done.to; at += 1_000) {
      replay.receive({ type: 'viewAt', at, ask: at });
      const past = posted.at(-1);
      if (past?.type === 'past') replayed.push(past.view);
    }
  }, 300_000);

  it('gives each train the same unit in every view and every area, live and replayed', () => {
    const seen = new Map<string, string>();
    let areas = 0;
    for (const [views, name] of [
      [live, 'live'],
      [rushLive, 'network-rush live'],
      [replayed, 'network-rush replayed'],
    ] as const) {
      let feed = EMPTY_FEED;
      let n = 0;
      for (const view of views) {
        feed = feedOn(feed, view, view.at);
        const values = sceneOf(track, feed, view.at);
        for (const t of values.trains) {
          const look = signatureOf(unitOf(t.id, t.length));
          const known = seen.get(t.id);
          if (known !== undefined) expect(look, `${t.id}, ${name}`).toBe(known);
          seen.set(t.id, look);
          // Every car drawn is one of its unit's.
          for (const c of t.cars) expect(c.index).toBeLessThan(unitOf(t.id, t.length).cars.length);
          areas = Math.max(areas, new Set(t.cars.map((c) => c.area)).size);
          n++;
        }
      }
      expect(n, `trains drawn ${name}`).toBeGreaterThan(50);
    }
    // Some train was drawn across a fringe, on two boards at once, with the same unit.
    expect(areas).toBe(2);
    // And the replay drew trains the live run did.
    const replayedIds = new Set(replayed.flatMap((v) => v.trains.map((t) => t.id)));
    const liveIds = new Set(rushLive.flatMap((v) => v.trains.map((t) => t.id)));
    expect([...replayedIds].filter((id) => liveIds.has(id)).length).toBeGreaterThan(3);
  });

  it(`never has more than ${String(MOST_UNITS)} units on one board, as the triangle budget allows`, () => {
    let feed = EMPTY_FEED;
    let most = 0;
    for (const view of live) {
      feed = feedOn(feed, view, view.at);
      const values = sceneOf(track, feed, view.at);
      for (const area of new Set(values.trains.flatMap((t) => t.cars.map((c) => c.area)))) {
        const here = values.trains.filter((t) => t.cars.some((c) => c.area === area)).length;
        most = Math.max(most, here);
      }
    }
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(MOST_UNITS);
  });

  it("turns a train's wheels as it rolls, and never back", () => {
    let feed = EMPTY_FEED;
    const last = new Map<string, number>();
    let turned = 0;
    for (const view of live) {
      feed = feedOn(feed, { ...view, speed: 4 }, view.at / 4);
      const at = drawAt(feed, view.at / 4) ?? view.at;
      for (const t of sceneOf(track, feed, at).trains) {
        const before = last.get(t.id) ?? t.wheels;
        expect(t.wheels).toBeGreaterThanOrEqual(before);
        if (t.wheels > before) turned++;
        last.set(t.id, t.wheels);
      }
    }
    expect(turned).toBeGreaterThan(1_000);
    // A train that rolls a kilometre turns its wheels a kilometre at the board's scale.
    const fed = live
      .slice(0, 2_000)
      .reduce((f, v) => feedOn(f, { ...v, speed: 4 }, v.at), EMPTY_FEED);
    const rolled = Object.values(fed.rolled);
    expect(Math.max(...rolled)).toBeGreaterThan(500);
  });

  it(`stops turning wheels at ${String(SPIN_UNTIL)}× and above`, () => {
    let feed = EMPTY_FEED;
    for (const view of live.slice(0, 3_000)) feed = feedOn(feed, { ...view, speed: SPIN_UNTIL }, 0);
    expect(Object.values(feed.rolled).every((m) => m === 0)).toBe(true);
  });

  it('stands every train still while paused, its wheels too', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 4 });
    await s.paceUntil(12 * 60_000, [25]);
    s.run.receive({ type: 'speed', speed: 0 });
    const pausedAt = s.virtual();
    for (let i = 0; i < 40; i++) await s.pace(25);
    expect(s.virtual()).toBe(pausedAt);
    let feed = EMPTY_FEED;
    let real = 0;
    for (const view of s.views()) feed = feedOn(feed, view, (real += 25));
    const moving =
      s
        .views()
        .at(-2)
        ?.trains.filter((t) => t.speed > 0) ?? [];
    expect(moving.length, 'trains moving as it paused').toBeGreaterThan(0);
    // Ten seconds of frames, paused: every one the same as the first.
    const { values } = framesOver(track, feed, real, 10_000);
    expect(values.length).toBeGreaterThan(500);
    const first = values[0];
    expect(first?.trains.length).toBeGreaterThan(0);
    for (const v of values) expect(v).toEqual(first);
  });
});
