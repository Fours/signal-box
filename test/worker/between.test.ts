// Milestone 6, T7: a replay's trains between a run's samples, which are a second apart, and past
// the last, against the plant's own state at every tick: on the sections the plant had them on, as
// near along them as a second's change of speed allows, and exactly where an incident stopped them.
import { describe, expect, it } from 'vitest';
import { replayOf } from '../../src/worker/replay.js';
import { timetable } from '../dispatcher/helpers.js';
import { headOn, pointsUnder, rearEnd, runThrough, type Wreck } from './wrecks.js';

const rush = timetable('network-rush');

/** Every tick's trains from the replay, each beside the plant's own. */
function* compared({ history, truth }: Wreck) {
  const replay = replayOf(history, rush);
  for (const [at, trains] of truth) {
    if (at < (replay.span?.from ?? 0)) continue;
    const view = replay.viewAt(at);
    if (view === null) throw new Error('No view');
    expect(view.at).toBe(at);
    expect(view.trains.map((t) => t.id)).toEqual(Object.keys(trains));
    for (const drawn of view.trains) {
      const was = trains[drawn.id];
      if (was === undefined) throw new Error(`No train ${drawn.id}`);
      yield { at, drawn, was };
    }
  }
}

describe('a train between two samples', () => {
  it.each([
    ['two trains meeting', headOn],
    ['one running into the back of another', rearEnd],
    ['one with points moved under it', pointsUnder],
    ['one running through points', runThrough],
  ])('is where the plant had it at every tick: %s', (_, make) => {
    let between = 0;
    for (const { at, drawn, was } of compared(make())) {
      const where = `${drawn.id} at ${String(at)}`;
      expect(drawn.sections, where).toEqual(was.steps.map((s) => s.section));
      expect(Math.abs(drawn.offset - was.offset), where).toBeLessThan(1);
      if (was.stopped !== null) expect(drawn.speed, where).toBe(0);
      if (at % 1_000 !== 0 && was.speed > 0) between++;
    }
    if (make !== pointsUnder) expect(between).toBeGreaterThan(30);
  });

  it('stands from the tick it was stopped where the next sample has it', () => {
    const run = headOn(12_000);
    const met = [...run.truth].find(([, t]) => t.A?.stopped === 'collision')?.[0] ?? 0;
    expect(met % 1_000).not.toBe(0);
    const replay = replayOf(run.history, rush);
    expect(replay.viewAt(met)?.trains.map((t) => t.offset)).toEqual(
      replay.viewAt(12_000)?.trains.map((t) => t.offset),
    );
    expect(replay.viewAt(met)?.incidents.map((i) => i.kind)).toEqual(['collision']);
    expect(replay.viewAt(met - 100)?.incidents).toEqual([]);
  });
});

describe('a run that ends before its next sample', () => {
  it('is drawn to its end, with its incident', () => {
    const run = headOn();
    const replay = replayOf(run.history, rush);
    expect(run.endsAt).toBeGreaterThan(replay.span?.to ?? 0);
    const last = replay.viewAt(99_000);
    expect(last?.at).toBe(run.endsAt);
    expect(last?.incidents.map((i) => i.kind)).toEqual(['collision']);
    expect(last?.trains.map((t) => t.speed)).toEqual([0, 0]);
  });
});
