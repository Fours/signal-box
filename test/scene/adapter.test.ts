// Milestone 6, T4: from a view to the scene, in Node, on views from a run of network-hour. The run
// posts a view a tick apart, and each speed's frames are drawn from the views a page at 60 fps
// would have had at that speed: the latest by each frame, as the live run posts one a pace. At 16×
// and above, a view lands about every frame, two or three ticks on, and is drawn as it is.
import type { CloseUp, Layout, PanelView, TrainView } from 'signal-box';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_THROW_MS, DEFAULT_TICK_MS } from '../../src/plant/index.js';
import {
  EMPTY_FEED,
  HOLD,
  MAX_STEP_MS,
  THROW_MS,
  TICK_MS,
  drawAt,
  feedOn,
  indexOf,
  sceneOf,
  type Feed,
  type SceneValues,
  type TrackIndex,
  type TrainValue,
} from '../../site/src/scene/model/index.ts';
import { liveSetup } from '../worker/helpers.js';

const FRAME_MS = 1000 / 60;
const SPEEDS = [0.25, 1, 4, 16, 256] as const;
/** How much of the run each speed draws, in ms of railway time: all of it, or a frame budget. */
const MOST_FRAMES = 60_000;
const END = 25 * 60_000;

interface Run {
  readonly views: readonly PanelView[];
  readonly layout: Layout;
  readonly closeUp: CloseUp;
  readonly track: TrackIndex;
}

type Setup = ReturnType<typeof liveSetup>;

/** A live run of network-hour, a view a tick, until `until` of virtual time. */
async function tickRun(prepare?: (s: Setup) => void, until = END): Promise<Run> {
  const s = liveSetup();
  s.run.start({ seed: 1, speed: 4 });
  prepare?.(s);
  // At 4×, 25 ms of real time is a tick of railway time.
  await s.paceUntil(until, [25]);
  const ready = s.posted[0];
  if (ready?.type !== 'ready' || ready.closeUp === null) throw new Error('No close-up');
  return {
    views: s.views(),
    layout: ready.layout,
    closeUp: ready.closeUp,
    track: indexOf(ready.closeUp.track),
  };
}

interface Frame {
  readonly feed: Feed;
  readonly at: number;
  readonly values: SceneValues;
}

/** The frames a page at 60 fps draws at `speed`, from views a tick apart. */
function* framesAt(run: Run, speed: number, views = run.views): Generator<Frame> {
  const first = views[0];
  const last = views.at(-1);
  if (first === undefined || last === undefined) return;
  const until = Math.min(last.at, first.at + MOST_FRAMES * FRAME_MS * speed);
  let feed = EMPTY_FEED;
  let k = 0;
  for (let real = 0; first.at + real * speed <= until; real += FRAME_MS) {
    const railway = first.at + real * speed;
    let arrived: PanelView | undefined;
    while (k < views.length && (views[k] as PanelView).at <= railway) arrived = views[k++];
    // Only the latest lands: the live run posts one view a pace.
    if (arrived !== undefined) feed = feedOn(feed, { ...arrived, speed }, real);
    const at = drawAt(feed, real) as number;
    yield { feed, at, values: sceneOf(run.track, feed, at) };
  }
}

const trainIn = (view: PanelView | undefined, id: string): TrainView | undefined =>
  view?.trains.find((t) => t.id === id);

/** The joint two sections share, if they do. */
function shared(layout: Layout, a: string, b: string): string | undefined {
  const ends = (id: string): readonly string[] =>
    layout.sections.find((s) => s.id === id)?.ends ?? [];
  return ends(a).find((j) => ends(b).includes(j));
}

/** The joint a train's head runs toward. */
function exitOf(layout: Layout, train: TrainView): string {
  const s = layout.sections.find((x) => x.id === train.sections.at(-1));
  if (s === undefined) throw new Error(`No section ${String(train.sections.at(-1))}`);
  return train.direction === 'up' ? s.ends[1] : s.ends[0];
}

/** How far apart two bearings are, in degrees, from 0 to 180. */
const apart = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

const distance = (a: readonly number[], b: readonly number[]) =>
  Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));

let run: Run;

beforeAll(async () => {
  run = await tickRun();
}, 300_000);

describe('the constants the scene shares with the plant', () => {
  it('draws a tick as the plant ticks, and throws points as its slowest motor', () => {
    expect(TICK_MS).toBe(DEFAULT_TICK_MS);
    expect(THROW_MS).toBe(DEFAULT_THROW_MS[1]);
  });
});

describe('from a view to the scene', { timeout: 300_000 }, () => {
  it('draws a tick behind the latest view, a view a tick apart, through the run', () => {
    expect(run.views.length).toBeGreaterThan(5_000);
    const gaps = run.views.slice(1).map((v, i) => v.at - (run.views[i] as PanelView).at);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(MAX_STEP_MS);
  });

  it.each(SPEEDS)(
    'at %s×, puts every car on a section the views have its train on, never ahead',
    (speed) => {
      let frames = 0;
      let cars = 0;
      let last = new Map<string, number>();
      let latestAt = -1;
      for (const { feed, values } of framesAt(run, speed)) {
        frames++;
        const latest = feed.latest?.view;
        const before = feed.previous?.view;
        const now = new Map<string, number>();
        for (const t of values.trains) {
          const on = new Set([
            ...(trainIn(before, t.id)?.sections ?? []),
            ...(trainIn(latest, t.id)?.sections ?? []),
          ]);
          for (const car of t.cars) {
            cars++;
            if (!on.has(car.section)) {
              throw new Error(`${t.id}'s car on ${car.section} at ${String(values.at)}`);
            }
          }
          expect(t.along).toBeLessThanOrEqual(t.viewAlong + 1e-9);
          // Between views, a train only goes on: never back along its track.
          const was = last.get(t.id);
          if (latest?.at === latestAt && was !== undefined) {
            expect(t.along).toBeGreaterThanOrEqual(was - 1e-9);
          }
          now.set(t.id, t.along);
        }
        last = now;
        latestAt = latest?.at ?? -1;
      }
      expect(frames).toBeGreaterThan(300);
      expect(cars).toBeGreaterThan(frames);
    },
  );

  it("puts a train's headlights at its head and tail lights at its tail, and changes them round in a platform", () => {
    let turns = 0;
    for (const [i, after] of run.views.entries()) {
      const before = run.views[i - 1];
      if (before === undefined) continue;
      for (const t of after.trains) {
        const was = trainIn(before, t.id);
        if (was === undefined || was.direction === t.direction) continue;
        if (was.sections.at(-1) !== t.sections[0]) continue;
        // Turned round where it stands: what was its tail is its head.
        const a = sceneOf(run.track, feedOn(EMPTY_FEED, before, 0), before.at);
        const b = sceneOf(run.track, feedOn(EMPTY_FEED, after, 0), after.at);
        const x = a.trains.find((v) => v.id === t.id) as TrainValue;
        const y = b.trains.find((v) => v.id === t.id) as TrainValue;
        for (const v of [x, y]) {
          const first = v.cars[0];
          const last = v.cars.at(-1);
          if (v.head === null || v.tail === null || first === undefined || last === undefined) {
            throw new Error(`${t.id} isn't whole on the board`);
          }
          // The head is the far end of the last car, the tail the near end of the first.
          expect(distance(v.head.at, last.at)).toBeCloseTo(last.length / 2, 1);
          expect(distance(v.tail.at, first.at)).toBeCloseTo(first.length / 2, 1);
          // Headlights face the way it runs, tail lights back.
          expect(apart(v.head.heading, last.heading)).toBeLessThan(10);
          expect(apart(v.tail.heading, first.heading)).toBeGreaterThan(170);
        }
        expect(distance(y.head?.at ?? [], x.tail?.at ?? [])).toBeLessThan(0.2);
        expect(distance(y.tail?.at ?? [], x.head?.at ?? [])).toBeLessThan(0.2);
        turns++;
      }
    }
    expect(turns).toBeGreaterThan(0);
  });

  it.each(SPEEDS)(
    'at %s×, draws a train standing at a signal at danger short of its joint, every frame',
    (speed) => {
      const joints = new Map(
        run.closeUp.track.boards.flatMap((b) => b.joints.map((j) => [j.id, j.at] as const)),
      );
      const lengths = new Map(
        run.closeUp.track.boards.flatMap((b) => b.sections.map((s) => [s.id, s.length] as const)),
      );
      let held = 0;
      for (const { feed, values } of framesAt(run, speed)) {
        const latest = feed.latest?.view;
        for (const t of values.trains) {
          const now = trainIn(latest, t.id);
          const was = trainIn(feed.previous?.view, t.id) ?? now;
          if (now === undefined || now.speed !== 0 || was?.speed !== 0) continue;
          const exit = exitOf(run.layout, now);
          const signal = run.layout.signals.find(
            (s) => s.section === now.sections.at(-1) && s.end === exit,
          );
          if (signal === undefined || values.lamps[signal.id] !== 'danger') continue;
          held++;
          expect(t.head?.section).toBe(signal.section);
          const joint = joints.get(exit) ?? [];
          const metres = run.layout.sections.find((s) => s.id === signal.section)?.length ?? 0;
          expect(now.offset).toBeLessThan(metres);
          // Short of the joint on the board, by about its offset's share of the section.
          const short = distance(t.head?.at ?? [], joint);
          expect(short).toBeGreaterThan(0);
          expect(short).toBeCloseTo(
            ((metres - now.offset) / metres) * (lengths.get(signal.section) ?? 0),
            0,
          );
          expect(t.along).toBe(t.viewAlong);
        }
      }
      expect(held).toBeGreaterThan(0);
    },
  );

  it('moves a head on monotonically between two views a tick apart, through points and over a fringe', () => {
    const points = new Set(run.layout.points.map((p) => p.joint));
    const area = new Map(run.layout.sections.map((s) => [s.id, s.area]));
    let throughPoints = 0;
    let overFringe = 0;
    for (const [i, after] of run.views.entries()) {
      const before = run.views[i - 1];
      if (before === undefined || after.at - before.at > TICK_MS) continue;
      for (const t of after.trains) {
        const was = trainIn(before, t.id);
        const from = was?.sections.at(-1);
        const to = t.sections.at(-1);
        if (was === undefined || from === undefined || to === undefined || from === to) continue;
        const joint = shared(run.layout, from, to) ?? '';
        const fringe = area.get(from) !== area.get(to);
        if (!points.has(joint) && !fringe) continue;
        const feed = feedOn(feedOn(EMPTY_FEED, before, 0), after, 1);
        let along = -Infinity;
        const sections: string[] = [];
        const areas: string[] = [];
        for (let k = 0; k <= 20; k++) {
          const at = before.at + ((after.at - before.at) * k) / 20;
          const v = sceneOf(run.track, feed, at).trains.find((x) => x.id === t.id);
          if (v === undefined) throw new Error(`No ${t.id}`);
          expect(v.along).toBeGreaterThanOrEqual(along);
          along = v.along;
          if (v.head !== null) {
            sections.push(v.head.section);
            areas.push(v.head.area);
          }
        }
        expect(along).toBeCloseTo(
          sceneOf(run.track, feed, after.at).trains.find((x) => x.id === t.id)?.viewAlong ?? NaN,
          9,
        );
        // It passes from one section to the next on the way, not in a jump at the end.
        expect(sections[0]).toBe(from);
        expect(sections.at(-1)).toBe(to);
        if (fringe) {
          overFringe++;
          expect(new Set(areas).size).toBe(2);
        } else throughPoints++;
      }
    }
    expect(throughPoints).toBeGreaterThan(0);
    expect(overFringe).toBeGreaterThan(0);
  });

  it('draws points a route throws moving, then settled for the leg they lie for', () => {
    // The first throw of the run: lying, then moving, then lying the other way.
    const ids = run.layout.points.map((p) => p.id);
    let id = '';
    let start = -1;
    for (const [i, v] of run.views.entries()) {
      const prev = run.views[i - 1];
      id =
        ids.find((p) => prev?.points[p]?.lying === 'normal' && v.points[p]?.lying === 'moving') ??
        '';
      if (id !== '') {
        start = i;
        break;
      }
    }
    expect(id).not.toBe('');
    const end = run.views.findIndex((v, i) => i > start && v.points[id]?.lying === 'reverse');
    expect(end).toBeGreaterThan(start);
    const window = run.views.slice(Math.max(0, start - 5), end + 5);
    const blades: { at: number; blade: number; lying: string }[] = [];
    for (const { feed, values } of framesAt(run, 4, window)) {
      blades.push({
        at: values.at,
        blade: values.blades[id] ?? NaN,
        lying: feed.latest?.view.points[id]?.lying ?? '',
      });
    }
    const moving = (run.views[start] as PanelView).at;
    const lies = (run.views[end] as PanelView).at;
    for (const b of blades) {
      if (b.at < moving) expect(b.blade).toBe(0);
      else if (b.at < lies) {
        expect(b.blade).toBeGreaterThanOrEqual(0);
        expect(b.blade).toBeLessThan(1);
      } else expect(b.blade).toBe(1);
    }
    const during = blades.filter((b) => b.at > moving && b.at < lies).map((b) => b.blade);
    expect(during.some((b) => b > 0.3)).toBe(true);
    // Moving on, never back.
    expect(during).toEqual([...during].sort((a, b) => a - b));
  });

  it('holds blades still moving short of the far side until a view says where they lie', () => {
    const view = run.views.find((v) => Object.values(v.points).some((p) => p.lying === 'moving'));
    if (view === undefined) throw new Error('No points moved');
    const [id] = Object.entries(view.points).find(([, p]) => p.lying === 'moving') ?? [''];
    // The same view, again and again, a tick apart, for twice the motor's longest run.
    let feed = EMPTY_FEED;
    let blade = 0;
    for (let k = 0; k * TICK_MS <= 2 * THROW_MS; k++) {
      feed = feedOn(feed, { ...view, at: view.at + k * TICK_MS }, k * 25);
      blade = sceneOf(run.track, feed, view.at + k * TICK_MS).blades[id] ?? NaN;
      expect(Math.min(blade, 1 - blade)).toBeGreaterThanOrEqual(Math.min(HOLD, 1 - HOLD) - 1e-9);
    }
    expect(Math.max(blade, 1 - blade)).toBeCloseTo(HOLD, 9);
    const lies = feedOn(
      feed,
      {
        ...view,
        at: view.at + 2 * THROW_MS + TICK_MS,
        points: {
          ...view.points,
          [id]: { ...(view.points[id] as PanelView['points'][string]), lying: 'reverse' },
        },
      },
      0,
    );
    expect(sceneOf(run.track, lies, view.at + 2 * THROW_MS + TICK_MS).blades[id]).toBe(1);
  });

  it('draws points with a stuck motor where they lie, though a route wants them thrown', async () => {
    // The first points thrown in the run, stuck from the start.
    const first = run.views.find((v) => Object.values(v.points).some((p) => p.lying === 'moving'));
    const [id, was] =
      Object.entries(first?.points ?? {}).find(([, p]) => p.lying === 'moving') ?? [];
    if (id === undefined || was === undefined) throw new Error('No points moved');
    const stuck = await tickRun(
      (s) => s.current().network.plant.beginFault({ kind: 'pointsStuck', points: id }),
      (first?.at ?? 0) + 60_000,
    );
    const wanted = stuck.views.filter(
      (v) => v.points[id]?.wanted !== null && v.points[id]?.wanted !== v.points[id]?.lying,
    );
    expect(wanted.length).toBeGreaterThan(0);
    expect(stuck.views.every((v) => v.points[id]?.lying !== 'moving')).toBe(true);
    const lying = stuck.views.at(-1)?.points[id]?.lying;
    for (const { values } of framesAt(stuck, 4)) {
      expect(values.blades[id]).toBe(lying === 'reverse' ? 1 : 0);
    }
  }, 300_000);

  it('draws views a scrub apart as they are', () => {
    const picks = [9_000, 3_000, 3_001, 12_000, 6_000].map((i) => run.views[i] as PanelView);
    let feed = EMPTY_FEED;
    for (const [i, view] of picks.entries()) {
      feed = feedOn(feed, view, i * 1_000);
      const at = drawAt(feed, i * 1_000);
      const alone = feedOn(EMPTY_FEED, view, 0);
      if (i === 2) {
        // A tick on from the last, it's drawn between the two, a tick behind.
        expect(at).toBeLessThan(view.at);
        continue;
      }
      expect(at).toBe(view.at);
      expect(sceneOf(run.track, feed, at as number)).toEqual(sceneOf(run.track, alone, view.at));
      for (const t of sceneOf(run.track, feed, view.at).trains) {
        const own = trainIn(view, t.id) as TrainView;
        expect(t.along).toBe(t.viewAlong);
        for (const car of t.cars) expect(own.sections).toContain(car.section);
      }
    }
  });

  it('draws the train a lie hides where the plant has it', async () => {
    const lie = await tickRun((s) => {
      // A track circuit that reads clear on the single line, from the start.
      s.run.receive({
        type: 'command',
        command: { type: 'fault', fault: { kind: 'trackCircuitClear', section: 'L_T5' }, on: true },
      });
    }, 12 * 60_000);
    const hidden = lie.views.filter((v) => v.sections['L_T5']?.hidden === true);
    expect(hidden.length).toBeGreaterThan(0);
    let drawn = 0;
    for (const view of hidden) {
      const train = view.trains.find((t) => t.sections.includes('L_T5'));
      if (train === undefined) throw new Error('A lie hiding nothing');
      const values = sceneOf(lie.track, feedOn(EMPTY_FEED, view, 0), view.at);
      const t = values.trains.find((v) => v.id === train.id);
      expect(t?.cars.length).toBeGreaterThan(0);
      for (const car of t?.cars ?? []) expect(train.sections).toContain(car.section);
      if (t?.cars.some((c) => c.section === 'L_T5') === true) drawn++;
    }
    expect(drawn).toBeGreaterThan(0);
  }, 300_000);
});

describe('what else the scene places', () => {
  it('draws nothing before the first view, and points first seen moving halfway thrown', () => {
    expect(drawAt(EMPTY_FEED, 0)).toBeNull();
    expect(sceneOf(run.track, EMPTY_FEED, 0).trains).toEqual([]);
    const view = run.views.find((v) => Object.values(v.points).some((p) => p.lying === 'moving'));
    if (view === undefined) throw new Error('No points moved');
    const [id, p] = Object.entries(view.points).find(([, x]) => x.lying === 'moving') ?? [];
    if (id === undefined || p === undefined) throw new Error('No points moved');
    const blade = sceneOf(run.track, feedOn(EMPTY_FEED, view, 0), view.at).blades[id];
    expect(blade).toBeCloseTo(0.5, 9);
  });

  it('places an obstruction on its section, and each incident where it happened', () => {
    const view = run.views.find(
      (v) => v.trains.filter((t) => t.sections.every((s) => s.startsWith('J_'))).length >= 2,
    );
    if (view === undefined) throw new Error('Never two trains on the junction');
    const [a, b] = view.trains.filter((t) => t.sections.every((s) => s.startsWith('J_')));
    if (a === undefined || b === undefined) throw new Error('No trains');
    const at = view.at;
    const points = run.layout.points[0]?.id ?? '';
    const marked: PanelView = {
      ...view,
      sections: {
        ...view.sections,
        J_T15: { ...(view.sections['J_T15'] as PanelView['sections'][string]), obstruction: 40 },
      },
      incidents: [
        {
          type: 'incident',
          kind: 'collision',
          trains: [a.id, b.id],
          sections: [a.sections.at(-1) ?? '', b.sections.at(-1) ?? ''],
          at,
        },
        { type: 'incident', kind: 'pointsMovedUnderTrain', points, section: 'J_T5', at },
        {
          type: 'incident',
          kind: 'obstructionStruck',
          train: a.id,
          section: 'J_T15',
          fault: 1,
          at,
        },
        { type: 'incident', kind: 'spad', train: b.id, signal: 'J_S1', at },
      ],
    };
    const values = sceneOf(run.track, feedOn(EMPTY_FEED, marked, 0), at);
    const board = run.closeUp.track.boards.find((x) => x.area === 'junction');
    const j15 = board?.sections.find((s) => s.id === 'J_T15');
    expect(values.obstructions.map(({ section, area }) => ({ section, area }))).toEqual([
      { section: 'J_T15', area: 'junction' },
    ]);
    // 40 m from its first end, along its track.
    const first = j15?.samples[0] ?? [0, 0];
    const share = (40 / (j15?.metres ?? 1)) * (j15?.length ?? 0);
    expect(distance(values.obstructions[0]?.at ?? [], first)).toBeLessThanOrEqual(share + 1e-6);
    expect(values.incidents.map((i) => i.kind)).toEqual([
      'collision',
      'pointsMovedUnderTrain',
      'obstructionStruck',
      'spad',
    ]);
    const [collision, moved, struck, spad] = values.incidents;
    const ends = (id: string) => {
      const t = values.trains.find((x) => x.id === id);
      return [t?.head?.at, t?.tail?.at].flatMap((p) => (p === undefined ? [] : [p]));
    };
    // Between the nearest ends of the two trains.
    const gap = Math.min(...ends(a.id).flatMap((p) => ends(b.id).map((q) => distance(p, q))));
    expect(Math.min(...ends(a.id).map((p) => distance(p, collision?.at ?? [])))).toBeCloseTo(
      gap / 2,
      6,
    );
    const placed = run.closeUp.track.boards.flatMap((x) => x.points).find((x) => x.id === points);
    expect(moved?.at).toEqual(placed?.at);
    expect(struck?.at).toEqual(values.obstructions[0]?.at);
    expect(spad?.at).toEqual(values.trains.find((x) => x.id === b.id)?.head?.at);
  });
});
