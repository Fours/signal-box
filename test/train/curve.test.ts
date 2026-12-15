// The computer's arithmetic: the run of authority from the head, across two areas where they meet
// at a boundary; the room it leaves; and the speeds from which a train stops in time if its
// computer dies.
import { describe, expect, it } from 'vitest';
import type { TrainHead } from '../../src/field/index.js';
import type { Step } from '../../src/layout/index.js';
import {
  berthStep,
  displayOf,
  roomOf,
  runOf,
  speedForRoom,
  speedForTime,
  stoppingDistance,
  targetSpeed,
  trackModel,
  unprotectedBraking,
  type Held,
} from '../../src/train/index.js';
import { STAND_OFF } from '../../src/train/curve.js';
import { builtIn } from '../plant/helpers.js';

const up = (...sections: string[]): Step[] =>
  sections.map((section) => ({ section, direction: 'up' }));
const head = (section: string, offset: number): TrainHead => ({ section, offset, direction: 'up' });

const part = (overrides: Partial<Held>): Held => ({
  area: 'a',
  version: 1,
  steps: up('T1'),
  end: { signal: 'S1' },
  deadline: 60_000,
  seq: 1,
  accepted: false,
  overlap: true,
  ...overrides,
});

describe('runOf', () => {
  it('runs from the head on, along the part its head is on', () => {
    const held = [part({ steps: up('T1', 'T2', 'T3'), end: { signal: 'S2' } })];
    expect(runOf(held, head('T2', 10))).toEqual({
      steps: up('T2', 'T3'),
      end: { signal: 'S2' },
      deadline: 60_000,
      areas: ['a'],
      overlap: true,
    });
  });

  it('is null when the head is on no part, or faces the other way', () => {
    const held = [part({ steps: up('T1', 'T2') })];
    expect(runOf(held, head('T9', 10))).toBeNull();
    expect(runOf(held, { section: 'T1', offset: 10, direction: 'down' })).toBeNull();
    expect(runOf([], head('T1', 10))).toBeNull();
  });

  it("joins the next area's part where it starts at the berth behind the boundary signal", () => {
    const held = [
      part({
        area: 'a',
        steps: up('T1', 'T2'),
        end: { boundary: 'B1', next: 'b' },
        deadline: 50_000,
      }),
      part({
        area: 'b',
        steps: up('T2', 'T3', 'T4'),
        end: { signal: 'S9' },
        deadline: 70_000,
        overlap: false,
      }),
    ];
    // Where an overlap is held, the part it ends in says: none past S9.
    expect(runOf(held, head('T1', 0))).toEqual({
      steps: up('T1', 'T2', 'T3', 'T4'),
      end: { signal: 'S9' },
      deadline: 50_000,
      areas: ['a', 'b'],
      overlap: false,
    });
    // A next area's part that ends at the boundary signal itself keeps what lies past it.
    const accepted = [
      part({ steps: up('T1', 'T2'), end: { boundary: 'B1', next: 'b' } }),
      part({ area: 'b', steps: up('T2'), end: { signal: 'B1' }, overlap: false }),
    ];
    expect(runOf(accepted, head('T1', 0))).toMatchObject({ end: { signal: 'B1' }, overlap: true });
    // On the next area's part alone, once past the boundary.
    expect(runOf(held, head('T3', 0))).toMatchObject({ steps: up('T3', 'T4'), areas: ['b'] });
  });

  it("stops at the boundary when the next area's part doesn't start there, or isn't held", () => {
    const first = part({ steps: up('T1', 'T2'), end: { boundary: 'B1', next: 'b' } });
    const elsewhere = part({ area: 'b', steps: up('T7', 'T8'), end: { signal: 'S9' } });
    expect(runOf([first, elsewhere], head('T1', 0))).toMatchObject({
      end: { boundary: 'B1', next: 'b' },
      areas: ['a'],
    });
    expect(runOf([first], head('T1', 0))).toMatchObject({ areas: ['a'] });
    // Two parts that each say the other is next join once, not for ever.
    const back = part({ area: 'b', steps: up('T2', 'T1'), end: { boundary: 'B2', next: 'a' } });
    expect(runOf([first, back], head('T1', 0))).toMatchObject({ areas: ['a', 'b'] });
  });
});

describe('roomOf', () => {
  const track = trackModel(builtIn('terminus'));

  it('runs to STAND_OFF short of a signal', () => {
    // T1 is 400 m and T2 200 m: from 100 m along T1 to S2 at the end of T2.
    const run = runOf([part({ steps: up('T1', 'T2'), end: { signal: 'S2' } })], head('T1', 100));
    expect(run).not.toBeNull();
    if (run !== null) expect(roomOf(track, run, head('T1', 100))).toBe(300 + 200 - STAND_OFF);
  });

  it('runs to STAND_OFF short of buffers, and without limit to the edge of the layout', () => {
    // T5 runs to J6, buffers. T1 runs back to J1, the edge.
    const buffers = runOf([part({ steps: up('T5'), end: { joint: 'J6' } })], head('T5', 100));
    if (buffers !== null) expect(roomOf(track, buffers, head('T5', 100))).toBe(300 - STAND_OFF);
    const edge = { section: 'T1', offset: 10, direction: 'down' } as const;
    const off = runOf([part({ steps: [edge], end: { joint: 'J1' } })], edge);
    if (off !== null) expect(roomOf(track, off, edge)).toBe(Infinity);
    expect(buffers).not.toBeNull();
    expect(off).not.toBeNull();
  });

  it("finds a signal's berth, and nothing for one the layout lacks", () => {
    expect(berthStep(track, 'S1')).toEqual({ section: 'T1', direction: 'up' });
    expect(berthStep(track, 'S3')).toEqual({ section: 'T5', direction: 'down' });
    expect(berthStep(track, 'S99')).toBeUndefined();
  });
});

describe('displayOf', () => {
  it('shows a signal, a boundary as its signal, and a joint', () => {
    expect(displayOf({ signal: 'S1' })).toEqual({ end: { signal: 'S1' } });
    expect(displayOf({ boundary: 'B1', next: 'b' })).toEqual({ end: { signal: 'B1' } });
    expect(displayOf({ joint: 'J1' })).toEqual({ end: { joint: 'J1' } });
  });
});

describe('the braking curve', () => {
  it('gives the speed from which a train stops within the room, after the hold', () => {
    for (const room of [1, 20, 100, 1_000]) {
      const v = speedForRoom(room, 0.7, 2_200);
      expect(stoppingDistance(v, 0.7, 2_200)).toBeCloseTo(room, 6);
    }
    expect(speedForRoom(0.4, 1, 2_000)).toBe(0);
    expect(speedForRoom(Infinity, 1, 2_000)).toBe(Infinity);
  });

  it('gives the speed from which a train stands by the deadline, after the hold', () => {
    // 10 s left, 2 s of it the hold: 8 s of braking at 1 m/s² stops it from 8 m/s.
    expect(speedForTime(10_000, 1, 2_000)).toBe(8);
    expect(speedForTime(1_000, 1, 2_000)).toBe(0);
  });

  it('takes the lowest of line speed, the maximum, and both curves', () => {
    const curve = {
      lineSpeed: 20,
      maxSpeed: 25,
      braking: 1,
      holdMs: 2_000,
      room: Infinity,
      leftMs: 60_000,
    };
    expect(targetSpeed(curve)).toBe(20);
    expect(targetSpeed({ ...curve, maxSpeed: 10 })).toBe(10);
    expect(targetSpeed({ ...curve, room: 30 })).toBe(speedForRoom(30, 1, 2_000));
    expect(targetSpeed({ ...curve, leftMs: 7_000 })).toBe(5);
  });

  it('plans toward an end with no overlap as if braking late by the shortest overlap (T8)', () => {
    // u2 on the demo network: 0.7 m/s², line speed 25 m/s, overlaps of 200 m at the least.
    const rate = unprotectedBraking(0.7, 25, 200);
    const extra = (v: number) => (v * v) / (2 * rate) - (v * v) / (2 * 0.7);
    // From line speed it needs the whole overlap more to stop, and less the slower it goes.
    expect(extra(25)).toBeCloseTo(200, 6);
    expect(extra(12.5)).toBeCloseTo(50, 6);
    // A train braking late by up to that, planning at this rate, stops within the room.
    const v = speedForRoom(240, rate, 2_200);
    for (const late of [rate, 0.6, 0.7]) {
      expect(stoppingDistance(v, late, 2_200)).toBeLessThanOrEqual(240 + 1e-9);
    }
    expect(trackModel(builtIn('network')).overlap).toBe(200);
    expect(unprotectedBraking(0.7, 25, Infinity)).toBe(0.7);
  });
});
