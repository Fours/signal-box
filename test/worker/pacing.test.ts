// The live run paced from a fake real clock (decision 0016): the railway moves by real time times
// the speed, a long gap counts as 250 ms, and paused, nothing in the railway moves.
import { describe, expect, it } from 'vitest';
import { DAY_STARTS_AT, MAX_GAP_MS, SPEEDS } from '../../src/worker/index.js';
import { liveSetup } from './helpers.js';

describe('pacing', () => {
  it('moves the railway by real time times the speed', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 4 });
    expect(s.posted[0]).toMatchObject({
      type: 'ready',
      seed: 1,
      nodes: ['node-1', 'node-2', 'node-3'],
      speeds: SPEEDS,
      dayStartsAt: DAY_STARTS_AT,
    });
    await s.pace(100);
    expect(s.virtual()).toBe(400);
    await s.pace(16);
    expect(s.virtual()).toBe(464);
    s.run.receive({ type: 'speed', speed: 16 });
    await s.pace(50);
    expect(s.virtual()).toBe(1_264);
  });

  it('carries a fraction of a ms from one pace to the next', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 0.25 });
    await s.pace(10);
    expect(s.virtual()).toBe(2);
    await s.pace(10);
    expect(s.virtual()).toBe(5);
  });

  it('caps a long gap at 250 ms of real time', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 4 });
    await s.pace(60_000);
    expect(s.virtual()).toBe(MAX_GAP_MS * 4);
    // A clock that goes back counts as no time.
    await s.pace(-500);
    expect(s.virtual()).toBe(MAX_GAP_MS * 4);
  });

  it('moves nothing while paused, and moves on again at its speed', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 16 });
    await s.paceUntil(120_000, [250]);
    const plant = s.current().network.plant;
    expect(Object.keys(plant.snapshot().trains).length).toBeGreaterThan(0);
    s.run.receive({ type: 'speed', speed: 0 });
    await s.pace(16);
    const at = s.virtual();
    const records = plant.record.length;
    const snapshot = plant.snapshot();
    for (let i = 0; i < 20; i += 1) await s.pace(250);
    expect(s.virtual()).toBe(at);
    expect(plant.record.length).toBe(records);
    expect(plant.snapshot()).toEqual(snapshot);
    expect(s.lastView()).toMatchObject({ speed: 0, rate: 0 });
    s.run.receive({ type: 'speed', speed: 1 });
    await s.pace(100);
    expect(s.virtual()).toBe(at + 100);
  });

  it('views the railway from the timetable time 0, with the rate it achieved', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 16 });
    await s.paceUntil(60_000, [16]);
    const view = s.lastView();
    const startsAt = s.current().network.timetableStartsAt();
    expect(startsAt).not.toBeNull();
    expect(view.at).toBe(s.virtual() - (startsAt ?? 0));
    expect(view.rate).toBeCloseTo(16, 5);
    expect(view.live).toBe(true);
    expect(view.dispatcher).toEqual({ on: true, node: expect.any(String) as unknown });
    expect(view.nodes).toEqual([
      { name: 'node-1', alive: true },
      { name: 'node-2', alive: true },
      { name: 'node-3', alive: true },
    ]);
    expect(view.incidents).toEqual([]);
    const plant = s.current().network.plant.snapshot();
    expect(Object.keys(view.sections)).toEqual(Object.keys(plant.sections));
    expect(view.trains.map((t) => t.id).sort()).toEqual(Object.keys(plant.trains).sort());
    for (const train of view.trains) {
      expect(train.headcode).toBe(plant.trains[train.id]?.headcode);
      expect(train.speed).toBe(plant.trains[train.id]?.speed);
    }
  });

  it('posts a view only when something moved', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 0 });
    await s.pace(16);
    const views = s.views().length;
    for (let i = 0; i < 5; i += 1) await s.pace(16);
    expect(s.views().length).toBe(views);
  });

  it('applies a command at the start of the next pace, at the virtual time reached', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 4 });
    await s.paceUntil(30_000, [100]);
    const at = s.virtual();
    s.run.receive({ type: 'command', command: { type: 'dispatcher', on: false } });
    expect(s.current().script).toEqual([]);
    await s.pace(100);
    expect(s.current().script).toEqual([{ at, command: { type: 'dispatcher', on: false } }]);
    expect(s.lastView().dispatcher.on).toBe(false);
  });

  it('does nothing before a run starts, and one pace at a time', async () => {
    const s = liveSetup();
    await s.pace(16);
    expect(s.posted).toEqual([]);
    s.run.start({ seed: 1 });
    await Promise.all([s.pace(100), s.run.pace()]);
    expect(s.virtual()).toBe(400);
  });

  it('starts again on a new seed, replacing the run', async () => {
    const s = liveSetup();
    s.run.receive({ type: 'start', seed: 1, speed: 4 });
    await s.pace(100);
    const first = s.current().network;
    s.run.receive({ type: 'start', seed: 2, speed: 16 });
    expect(s.current()).toMatchObject({ seed: 2, speed: 16 });
    expect(s.current().network).not.toBe(first);
    await s.pace(100);
    expect(s.virtual()).toBe(1_600);
  });

  it('refuses a seed or speed it cannot use', async () => {
    const s = liveSetup();
    expect(() => {
      s.run.start({ seed: 1.5 });
    }).toThrow(RangeError);
    expect(() => {
      s.run.start({ seed: 1, speed: -1 });
    }).toThrow(RangeError);
    s.run.receive({ type: 'start', seed: 1, speed: Number.NaN });
    expect(s.posted).toEqual([
      { type: 'failed', message: expect.stringMatching(/speed/) as unknown },
    ]);
    s.run.start({ seed: 1, speed: 4 });
    s.run.receive({ type: 'speed', speed: 50_000 });
    await s.pace(100);
    expect(s.virtual()).toBe(400);
    expect(s.log()).toEqual([
      {
        at: 0,
        kind: 'ignored',
        asked: { type: 'speed', speed: 50_000 },
        why: expect.stringMatching(/speed/) as unknown,
      },
    ]);
  });

  it('fails the run, and says so, if a pace throws', async () => {
    let views = 0;
    const s = liveSetup({
      post: (message) => {
        if (message.type === 'view' && (views += 1) === 1) throw new Error('drawn badly');
        s.posted.push(message);
      },
    });
    s.run.start({ seed: 1 });
    await s.pace(16);
    expect(s.posted.at(-1)).toEqual({ type: 'failed', message: 'drawn badly' });
    expect(s.run.current()).toBeNull();
  });

  it('runs slower than asked, never in jumps, when a pace runs out of real time', async () => {
    // Every look at the real clock costs 5 ms, as if moving the railway were slow work.
    let real = 0;
    const s = liveSetup({
      now: () => (real += 5),
      budgetMs: 12,
    });
    s.run.start({ seed: 1, speed: 10_000 });
    await s.run.pace();
    // Asked for 10,000 × the gap, it went one slice at a time until its 12 ms were spent.
    expect(s.virtual()).toBeGreaterThan(0);
    expect(s.virtual()).toBeLessThanOrEqual(3_000);
    const after = s.virtual();
    await s.run.pace();
    // What it didn't reach was dropped, not carried into the next pace.
    expect(s.virtual() - after).toBeLessThanOrEqual(3_000);
    expect(s.lastView().rate).toBeLessThan(10_000);
  });

  it('checks what it is handed', () => {
    expect(() => liveSetup({ turn: 1 as never })).toThrow(TypeError);
    expect(() => liveSetup({ budgetMs: 0 })).toThrow(RangeError);
  });
});
