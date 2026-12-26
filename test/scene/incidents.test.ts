// Milestone 6, T7: incidents in the scene, in Node. Every recorded run on /hunt/ that ends with a
// train striking something ends with the scene on that train's area, and the train standing at what
// it struck. No recorded run has two trains meeting or points moved under one, so those are from
// the real plant with trains driven by hand (test/worker/wrecks.ts), read back as a replay's
// history: the trains stand where the plant had them meet, buckled there with their lights
// flashing, and the car over the points is off its rails.
import type { History } from '@kylewillett/troupe/rehearsal';
import type { PanelView, Replayed, ViolationPlace } from 'signal-box';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_FEED,
  TIPPED_MS,
  boardOf,
  drawAt,
  feedOn,
  focusOn,
  indexOf,
  pickOn,
  sceneOf,
  type SceneValues,
  type TrainValue,
} from '../../site/src/scene/model/index.ts';
import { allRuns } from '../../site/recorded-runs.js';
import { closeUpOf } from '../../src/worker/close-up.js';
import type { FromWorker } from '../../src/worker/index.js';
import { railwayNamed, readLine } from '../../src/rehearsal/index.js';
import { createReplayRun } from '../../src/worker/replay-run.js';
import { replayOf } from '../../src/worker/replay.js';
import { whereOf } from '../../src/worker/where.js';
import { timetable } from '../dispatcher/helpers.js';
import { builtIn } from '../plant/helpers.js';
import { headOn, network, pointsUnder, rearEnd, runThrough } from '../worker/wrecks.js';

const rush = timetable('network-rush');
const onBoard = (plan: typeof rush) => {
  const closeUp = closeUpOf(plan);
  if (closeUp === null) throw new Error('No close-up');
  return { closeUp, track: indexOf(closeUp.track) };
};
const { closeUp, track } = onBoard(rush);
/** Little Railway, where the hunt found four of the runs below (milestone 7). */
const little = timetable('little-railway', builtIn('little-railway'));
const littleTrack = onBoard(little).track;

/** What the scene draws for a replay's view: the view at its own moment, as the page feeds it. */
function drawn(view: PanelView | null, on = track): SceneValues {
  if (view === null) throw new Error('No view');
  // After an earlier view, a tick before, as playing gives it.
  const feed = feedOn(feedOn(EMPTY_FEED, { ...view, at: view.at - 100 }, 0), view, 16);
  const at = drawAt(feed, 16);
  expect(at).toBe(view.at);
  return sceneOf(on, feed, view.at);
}
const trainIn = (values: SceneValues, id: string): TrainValue => {
  const t = values.trains.find((x) => x.id === id);
  if (t === undefined) throw new Error(`No train ${id}`);
  return t;
};
const apart = (a: readonly number[] = [], b: readonly number[] = []) =>
  Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));
/** A distance on the board, in metres of track. */
const metres = (units: number, on = track) => units * on.metresPerUnit;

// ---------- the recorded runs ----------

/** Each recorded run the page serves with a collision in it, of either kind, as its file has it. */
const collisions = [
  ...allRuns(new URL('../../docs/decisions/data/', import.meta.url).pathname).runs,
]
  .map(([name, text]) => {
    const { scenarioVersion } = readLine((JSON.parse(text) as { line: string }).line);
    return { name, text, railway: railwayNamed(scenarioVersion) };
  })
  .filter(({ text }) => /"kind":\s*"(obstructionStruck|collision)"/.test(text));

/**
 * Two of them stop at a lie the area missed, not at the strike, which is 25 s after it in one and
 * minutes before it in the other, with what it struck long gone.
 */
const STOP_AT_A_LIE = ['heard-a-lap-ago', 'moved-on-to-nothing'];
const ending = collisions.filter(({ name }) => !STOP_AT_A_LIE.includes(name));

/** A recorded run as the worker plays it for the page. */
async function played(text: string, plan: typeof rush) {
  const posted: FromWorker[] = [];
  const run = createReplayRun({
    plan,
    post: (m) => posted.push(m),
    fetchJson: () => Promise.resolve(JSON.parse(text) as unknown),
  });
  run.receive({ type: 'recorded', url: 'run.json' });
  while (posted.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  const replayed = posted.find((m) => m.type === 'replayed') as Replayed;
  const at = replayed.violations[0]?.at ?? Number.NaN;
  run.receive({ type: 'viewAt', at, ask: 1 });
  const past = posted.find((m) => m.type === 'past');
  if (past?.type !== 'past') throw new Error('No view');
  return { replayed, at, view: past.view };
}

describe('each recorded run that ends in a collision', () => {
  it('is one of the sixteen on the page where a train struck something', () => {
    expect(collisions).toHaveLength(16);
    expect(collisions.filter((c) => c.railway !== 'network')).toHaveLength(4);
    // None has two trains meeting: when one does, it's drawn, and this file should say so.
    for (const { text } of collisions) expect(text).not.toMatch(/"kind":\s*"collision"/);
  });

  it.each(STOP_AT_A_LIE)('stops at a lie instead, in %s', async (name) => {
    const { replayed } = await played(collisions.find((c) => c.name === name)?.text ?? '', little);
    expect(replayed.violations[0]?.invariant).toBe('liesNoticed');
  });

  it.each(ending)(
    'ends with the scene on its area, the train at what it struck: $name',
    async ({ text, railway }) => {
      const [plan, on] = railway === 'network' ? [rush, track] : [little, littleTrack];
      const { replayed, at, view } = await played(text, plan);
      // Stopped there, on both: the view is the violation's own moment.
      expect(view.at).toBe(at);
      const struck = view.incidents.find((i) => i.kind === 'obstructionStruck');
      if (struck?.kind !== 'obstructionStruck') throw new Error('Nothing struck by then');
      const values = drawn(view, on);
      const train = trainIn(values, struck.train);
      const lies = values.obstructions.find((o) => o.section === struck.section);
      const incident = values.incidents.find((i) => i.kind === 'obstructionStruck');
      expect(incident?.at).toEqual(lies?.at);
      expect(train.speed).toBe(0);
      expect(train.head?.section).toBe(struck.section);
      // It stands at it: its head there, or, where it came down on the train, under one of its cars.
      const nearest = Math.min(
        apart(train.head?.at, lies?.at),
        ...train.cars.map((c) => Math.max(0, apart(c.at, lies?.at) - c.length / 2)),
      );
      expect(metres(nearest, on)).toBeLessThan(5);
      expect(replayed.where).not.toBeNull();
      const focus = focusOn(on, replayed.where as ViolationPlace);
      expect(focus.area).toBe(lies?.area);
      expect(metres(apart(focus.look.at, train.head?.at), on)).toBeLessThan(5);
      expect(focus.look.zoom).toBeLessThan(0.5);
    },
  );
});

// ---------- the real plant, driven by hand ----------

const viewAt = (history: History, at: number) => replayOf(history, rush).viewAt(at);

describe('two trains that met', () => {
  it.each([
    ['head on', headOn, 'head'],
    ['one into the back of the other', rearEnd, 'tail'],
  ] as const)(
    'stand where they met, buckled there, with their lights flashing: %s',
    (_, make, hit) => {
      const { history, endsAt } = make();
      const view = viewAt(history, endsAt);
      const met = view?.incidents.find((i) => i.kind === 'collision');
      if (view === null || met === undefined) throw new Error('They never met');
      const values = drawn(view);
      const [a, b] = [trainIn(values, 'A'), trainIn(values, 'B')];
      const where = values.incidents.find((i) => i.kind === 'collision');
      const at = where?.at ?? [];
      expect(where?.area).toBe('junction');
      // A's head met B's head, or its tail, and neither is far from there.
      const other = hit === 'head' ? b.head : b.tail;
      expect(metres(apart(a.head?.at, at))).toBeLessThan(12);
      expect(metres(apart(other?.at, at))).toBeLessThan(12);
      expect([a.flashing, b.flashing]).toEqual([true, true]);
      // The car at the joint has swung off the line of its train, and leans, and the far end hasn't.
      const straight = drawn({ ...view, incidents: [] });
      for (const [t, end] of [
        [a, 'head'],
        [b, hit],
      ] as const) {
        const was = trainIn(straight, t.id);
        expect(was.flashing).toBe(false);
        const [near, far] = end === 'head' ? [t.cars.length - 1, 0] : [0, t.cars.length - 1];
        expect(t.cars[near]?.lean).not.toBe(0);
        expect(
          Math.abs((t.cars[near]?.heading ?? 0) - (was.cars[near]?.heading ?? 0)),
        ).toBeGreaterThan(10);
        if (t.cars.length > 2) expect(t.cars[far]).toEqual(was.cars[far]);
      }
      // Both toward the same side, so their ends stay together.
      const spread = apart(a.head?.at, other?.at);
      const before = apart(
        trainIn(straight, 'A').head?.at,
        hit === 'head' ? trainIn(straight, 'B').head?.at : trainIn(straight, 'B').tail?.at,
      );
      expect(metres(Math.abs(spread - before))).toBeLessThan(5);
    },
  );

  it('are as any other the tick before', () => {
    const { history } = headOn();
    const at = history.flatMap((e) => {
      const data = e.kind === 'worldNote' ? (e.data as { type?: string; at?: number }) : {};
      return data.type === 'incident' ? [data.at ?? 0] : [];
    })[0];
    const values = drawn(viewAt(history, (at ?? 0) - 100));
    expect(values.trains.map((t) => t.flashing)).toEqual([false, false]);
    expect(values.trains.flatMap((t) => t.cars.map((c) => c.lean)).every((l) => l === 0)).toBe(
      true,
    );
  });
});

describe('points moved under a train', () => {
  it('have its car on them off the rails, where the plant recorded it', () => {
    const { history, endsAt } = pointsUnder();
    const view = viewAt(history, endsAt);
    if (view === null) throw new Error('No view');
    expect(view.incidents).toMatchObject([
      { kind: 'pointsMovedUnderTrain', points: 'J_P1', section: 'J_T3' },
    ]);
    const values = drawn(view);
    const straight = drawn({ ...view, incidents: [] });
    const points = track.points.get('J_P1')?.at;
    expect(values.incidents[0]?.at).toEqual(points);
    const [t, was] = [trainIn(values, 'A'), trainIn(straight, 'A')];
    const off = t.cars.filter((c) => c.lean !== 0);
    expect(off).toHaveLength(1);
    const [car] = off;
    const nearest = [...was.cars].sort((x, y) => apart(x.at, points) - apart(y.at, points))[0];
    expect(car?.index).toBe(nearest?.index);
    // Off its track to the side, by about half the gauge.
    expect(apart(car?.at, nearest?.at)).toBeGreaterThan(0.4);
    expect(apart(car?.at, points)).toBeLessThan(car?.length ?? 0);
    // The rest stand on their rails.
    expect(t.cars.filter((c) => c.lean === 0)).toEqual(
      was.cars.filter((c) => c.index !== car?.index),
    );
  });

  it('don’t tip a train there long after, or anything with no train there', () => {
    const { history, endsAt } = pointsUnder();
    const view = viewAt(history, endsAt);
    if (view === null) throw new Error('No view');
    const later = drawn({ ...view, at: view.at + TIPPED_MS + 5_000 });
    expect(later.trains.flatMap((t) => t.cars.map((c) => c.lean)).every((l) => l === 0)).toBe(true);
    expect(later.incidents).toHaveLength(1);
    expect(drawn({ ...view, trains: [] }).trains).toEqual([]);
  });
});

describe('a train that ran through points set against it', () => {
  it('stands on them, its first car askew', () => {
    const { history, endsAt } = runThrough();
    const view = viewAt(history, endsAt);
    expect(view?.incidents.map((i) => i.kind)).toEqual(['runThrough']);
    const values = drawn(view);
    const t = trainIn(values, 'A');
    expect(metres(apart(t.head?.at, track.points.get('J_P1')?.at))).toBeLessThan(5);
    expect(t.cars.at(-1)?.lean).not.toBe(0);
    expect(t.cars.slice(0, -1).every((c) => c.lean === 0)).toBe(true);
    expect(t.flashing).toBe(false);
  });
});

// ---------- where a replay opens, and what lies on the line ----------

describe('where a violation is', () => {
  const view = viewAt(headOn().history, 8_300);
  const about = (a: Record<string, readonly string[]>) =>
    whereOf(network, { at: 0, invariant: 'x', message: 'x', about: a }, view);

  it('is its points, its train’s head, its section or its signal, else its area', () => {
    expect(about({ points: ['J_P1'], trains: ['A'] })).toEqual({
      area: 'junction',
      section: 'J_T3',
      offset: 100,
    });
    const head = view?.trains.find((t) => t.id === 'B');
    expect(about({ trains: ['gone', 'B'], sections: ['J_T1'] })).toEqual({
      area: 'junction',
      section: 'J_T6',
      offset: 400 - (head?.offset ?? 0),
    });
    expect(about({ trains: ['gone'], sections: ['J_T1'] })).toEqual({
      area: 'junction',
      section: 'J_T1',
      offset: 200,
    });
    expect(about({ signals: ['L_S1'] })?.area).toBe('single');
    expect(about({ areas: ['terminus'] })).toEqual({ area: 'terminus' });
    expect(about({})).toBeNull();
  });

  it('opens on the whole board for a violation about an area alone', () => {
    expect(focusOn(track, { area: 'terminus' })).toEqual({
      area: 'terminus',
      look: { at: [0, 0], zoom: 1 },
    });
  });
});

describe('something on the line', () => {
  it('is picked by a pointer over it, across the track', () => {
    const view = viewAt(pointsUnder().history, 5_000);
    if (view === null) throw new Error('No view');
    const section = view.sections['J_T15'] as PanelView['sections'][string];
    const values = drawn({
      ...view,
      sections: { ...view.sections, J_T15: { ...section, obstruction: 40 } },
    });
    const board = boardOf(closeUp, 'junction')?.track;
    const lies = values.obstructions[0];
    if (board === undefined || lies === undefined) throw new Error('Nothing lies there');
    const pick = (x: number, y: number) =>
      pickOn(board, values, { from: [x, 50, y], toward: [0, -1, 0], spread: 0.001 });
    const across = ((lies.heading + 90) * Math.PI) / 180;
    for (const off of [-1.8, 0, 1.8]) {
      expect(
        pick(lies.at[0] + Math.sin(across) * off, lies.at[1] - Math.cos(across) * off),
      ).toEqual({
        kind: 'obstruction',
        id: 'J_T15',
      });
    }
  });
});
