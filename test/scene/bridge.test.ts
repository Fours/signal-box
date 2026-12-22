// Milestone 6, T8: Little Railway's bridge, in Node. Where it is comes from the sampled track and
// the heights alone; a train going over it climbs, crosses and comes down with its cars along the
// deck, never sunk in it or over it; one passing under stays on the ground; and a pointer on the
// bridge picks the train up there, not the one below.
import type { BoardTrack, CloseUp, PanelView } from 'signal-box';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  BRIDGE_HALF,
  EMPTY_FEED,
  bridgesOf,
  feedOn,
  indexOf,
  pickOn,
  sceneOf,
  type Ray,
  type SceneValues,
  type TrackIndex,
  type TrainValue,
} from '../../site/src/scene/model/index.ts';
import { BRIDGE_CLEARANCE } from '../../src/layout/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { builtIn } from '../plant/helpers.js';
import { liveSetup } from '../worker/helpers.js';

let closeUp: CloseUp;
let board: BoardTrack;
let track: TrackIndex;
let views: readonly PanelView[];

beforeAll(async () => {
  const s = liveSetup({ plan: timetable('little-railway', builtIn('little-railway')) });
  s.run.start({ seed: 1, speed: 4 });
  // Two laps, a view a second of railway time or so.
  await s.paceUntil(200_000, [250]);
  const ready = s.posted[0];
  if (ready?.type !== 'ready' || ready.closeUp === null) throw new Error('No close-up');
  closeUp = ready.closeUp;
  track = indexOf(closeUp.track);
  board = closeUp.track.boards[0] as BoardTrack;
  views = s.views();
}, 60_000);

const valuesAt = (view: PanelView): SceneValues =>
  sceneOf(track, feedOn(EMPTY_FEED, view, 0), view.at);
const trainOf = (values: SceneValues, headcode: string): TrainValue | undefined =>
  values.trains.find((t) => t.headcode === headcode);
const sectionOf = (id: string) => {
  const found = board.sections.find((s) => s.id === id);
  if (found === undefined) throw new Error(`No section ${id}`);
  return found;
};

describe('where the bridge is', () => {
  it('is loop B over loop A at the back, and nowhere else', () => {
    const [bridge, ...rest] = bridgesOf(board);
    expect(rest).toEqual([]);
    expect(bridge).toMatchObject({ section: 'BT3', over: 'AT6' });
    const { samples, heights, length } = sectionOf('BT3');
    if (bridge === undefined || heights === undefined) throw new Error('No bridge');
    const [x, y] = samples[bridge.middle] as readonly [number, number];
    const under = sectionOf('AT6').samples.map(([ux, uy]) => Math.hypot(ux - x, uy - y));
    expect(Math.min(...under)).toBeLessThan(0.6);
    // A deck as long as Little Railway's, with room under it for a train.
    const step = length / (samples.length - 1);
    expect((bridge.to - bridge.from) * step).toBeCloseTo(2 * BRIDGE_HALF, 0);
    expect(heights[bridge.middle]).toBeGreaterThanOrEqual(BRIDGE_CLEARANCE);
  });

  it('is on no board of the demo network, whose diamond is on the flat', () => {
    const s = liveSetup();
    s.run.start({ seed: 1 });
    const ready = s.posted[0];
    if (ready?.type !== 'ready' || ready.closeUp === null) throw new Error('No close-up');
    expect(ready.closeUp.track.boards.flatMap(bridgesOf)).toEqual([]);
  });
});

describe('a train going over it', () => {
  it('has each car on the track, at its height, and as steep as the track there', () => {
    const { samples, heights = [] } = sectionOf('BT3');
    let highest = 0;
    let climbing = 0;
    let falling = 0;
    for (const view of views) {
      const over = trainOf(valuesAt(view), '2B01');
      for (const car of over?.cars ?? []) {
        if (car.section !== 'BT3') {
          expect(car.up).toBeLessThan(0.4);
          continue;
        }
        const near = samples
          .map(([x, y], i) => ({ d: Math.hypot(x - car.at[0], y - car.at[1]), i }))
          .reduce((a, b) => (b.d < a.d ? b : a));
        // A car's middle hangs between its ends, so over the crest it's a little under the rails.
        expect(Math.abs(car.up - (heights[near.i] ?? 0))).toBeLessThan(0.35);
        highest = Math.max(highest, car.up);
        climbing = Math.max(climbing, car.pitch);
        falling = Math.min(falling, car.pitch);
      }
    }
    expect(highest).toBeGreaterThan(BRIDGE_CLEARANCE);
    expect(climbing).toBeGreaterThan(5);
    expect(falling).toBeLessThan(-5);
  });

  it('leaves the train on the other loop on the ground, the bridge above it', () => {
    let under = 0;
    for (const view of views) {
      for (const car of trainOf(valuesAt(view), '1A01')?.cars ?? []) {
        expect([car.up, car.pitch]).toEqual([0, 0]);
        if (car.section === 'AT6') under += 1;
      }
    }
    expect(under).toBeGreaterThan(0);
  });
});

describe('a pointer on the bridge', () => {
  it('picks the train up there, and the one below from under the deck', () => {
    const bridge = bridgesOf(board)[0];
    const { samples, heights = [] } = sectionOf('BT3');
    if (bridge === undefined) throw new Error('No bridge');
    const [x, y] = samples[bridge.middle] as readonly [number, number];
    const top = heights[bridge.middle] ?? 0;
    // The two never cross there together in the timetable, so a's cars are put under b's.
    const over = views
      .map(valuesAt)
      .find((v) =>
        trainOf(v, '2B01')?.cars.some((c) => Math.hypot(c.at[0] - x, c.at[1] - y) < 1.2),
      );
    const train = over === undefined ? undefined : trainOf(over, '2B01');
    const other = over === undefined ? undefined : trainOf(over, '1A01');
    if (over === undefined || train === undefined || other === undefined) {
      throw new Error('2B01 never crossed the bridge');
    }
    const below: TrainValue = {
      ...other,
      cars: train.cars.map((c) => ({ ...c, up: 0, pitch: 0, heading: c.heading + 90 })),
    };
    const both: SceneValues = { ...over, trains: [below, train] };
    /** From the south, level with a car on the deck, or with one on the ground. */
    const level = (up: number): Ray => ({ from: [x, up, y + 40], toward: [0, 0, -1], spread: 0 });
    expect(pickOn(board, both, level(top + 1.3))).toEqual({ kind: 'train', id: train.id });
    expect(pickOn(board, both, level(1.3))).toEqual({ kind: 'train', id: other.id });
  });
});
