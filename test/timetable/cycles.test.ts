// A repeating timetable's cycles: cycle 1 is the file, and cycle k from 2 on has its trains as
// `<id>_<k>`, its workings keyed `<headcode>@<k>`, and every time in it k − 1 cycles later. The
// dispatcher's state keeps only the cycles still running.
import { describe, expect, it } from 'vitest';
import {
  currentWorking,
  INITIAL_DISPATCHER_STATE,
  onDispatcherEvent,
  type DispatcherState,
} from '../../src/dispatcher/index.js';
import {
  chainAt,
  cycleOfKey,
  cyclesBy,
  cycleStartsAt,
  firstWorkings,
  loadTimetable,
  onceThrough,
  trainAt,
  trainCycle,
  workingAt,
  workingCycle,
} from '../../src/timetable/index.js';
import { timetable, timetableJson } from '../dispatcher/helpers.js';
import { builtIn } from '../plant/helpers.js';

const plan = timetable('network-hour');
const once = timetable('one-trip');
const HOUR = 3_600_000;

describe('a cycle of a repeating timetable', () => {
  it('is the file as written in cycle 1', () => {
    expect(workingAt(plan, '1T01')).toBe(plan.workings.get('1T01'));
    expect(workingAt(plan, '1T01')?.cycle).toBe(1);
    expect(trainAt(plan, 'u1')).toEqual(plan.trains.get('u1'));
    expect(chainAt(plan, 'u1')).toEqual(['1T01', '2W01']);
  });

  it('keys trains and workings by the cycle from cycle 2 on, with every time later', () => {
    const base = plan.workings.get('1T05');
    const third = workingAt(plan, '1T05@3');
    expect(third).toMatchObject({
      headcode: '1T05@3',
      train: 'u5_3',
      cycle: 3,
      index: base?.index,
      dueMs: (base?.dueMs ?? 0) + 2 * HOUR,
      forms: '2W05@3',
      formedBy: null,
      routes: base?.routes,
      signals: base?.signals,
    });
    // The file's working, headcode and all, as the plant shows it.
    expect(third?.working.headcode).toBe('1T05');
    // A call's earliest departure moves with its cycle; one without stays without.
    expect(third?.calls.get('T_S3')).toEqual({
      signal: 'T_S3',
      dwell: 120,
      notBefore: 2280 + 7200,
    });
    expect(third?.calls.get('L_S5')).toEqual(base?.calls.get('L_S5'));
    expect(workingAt(plan, '2W05@3')?.formedBy).toBe('1T05@3');
    expect(workingAt(plan, '1T05@3')).toBe(third);
    expect(trainAt(plan, 'u5_3')).toEqual({ ...plan.trains.get('u5'), id: 'u5_3' });
    expect(chainAt(plan, 'u5_3')).toEqual(['1T05@3', '2W05@3']);
  });

  it('takes ids and keys apart, and knows none that are not the plan’s', () => {
    expect(trainCycle(plan, 'u1')).toEqual({ id: 'u1', cycle: 1 });
    expect(trainCycle(plan, 'b2_12')).toEqual({ id: 'b2', cycle: 12 });
    expect(workingCycle(plan, '2W07@4')).toEqual({ id: '2W07', cycle: 4 });
    for (const train of ['u9_2', 'u1_1', 'u1_0', 'u1_02', 'u1_', 'u1_x', 'zz']) {
      expect(trainCycle(plan, train), train).toBeUndefined();
      expect(trainAt(plan, train), train).toBeUndefined();
      expect(chainAt(plan, train), train).toBeUndefined();
    }
    for (const key of ['1T01@1', '1T01@', '9X99@2', '1T01@2.5']) {
      expect(workingCycle(plan, key), key).toBeUndefined();
      expect(workingAt(plan, key), key).toBeUndefined();
    }
    // One that runs once has only cycle 1.
    expect(trainCycle(once, 'u1_2')).toBeUndefined();
    expect(workingAt(once, '1T01@2')).toBeUndefined();
    expect(workingAt(onceThrough(plan), '1T01@2')).toBeUndefined();
    expect(cycleOfKey('1T01')).toBe(1);
    expect(cycleOfKey('1T01@7')).toBe(7);
  });

  it('counts the cycles begun, and when each begins', () => {
    expect(cyclesBy(plan, 0)).toBe(1);
    expect(cyclesBy(plan, HOUR - 1)).toBe(1);
    expect(cyclesBy(plan, HOUR)).toBe(2);
    expect(cyclesBy(plan, 5.5 * HOUR)).toBe(6);
    expect(cyclesBy(once, 10 * HOUR)).toBe(1);
    expect(cycleStartsAt(plan, 1)).toBe(0);
    expect(cycleStartsAt(plan, 3)).toBe(2 * HOUR);
    expect(firstWorkings(plan, 2).map((w) => w.headcode)).toEqual(
      firstWorkings(plan, 1).map((w) => `${w.headcode}@2`),
    );
  });

  it('builds each cycled working once, however many cycles are reached', () => {
    const a = workingAt(plan, '2W00@2');
    for (let cycle = 3; cycle < 100; cycle += 1) workingAt(plan, `2W00@${String(cycle)}`);
    expect(workingAt(plan, '2W00@99')?.dueMs).toBe(
      (plan.workings.get('2W00')?.dueMs ?? 0) + 98 * HOUR,
    );
    // The cache was cleared on the way, so a fresh one is built, equal to the first.
    expect(workingAt(plan, '2W00@2')).toEqual(a);
  });

  it('loads a timetable that repeats more often than it is long', () => {
    const json = structuredClone(timetableJson('one-trip')) as Record<string, unknown>;
    json['repeatsEvery'] = 60;
    const fast = loadTimetable(json, builtIn('network'));
    expect(workingAt(fast, '2W01@3')?.dueMs).toBe(120_000);
  });
});

describe("the dispatcher's state across cycles", () => {
  const ended = (state: DispatcherState, key: string): DispatcherState =>
    onDispatcherEvent(onDispatcherEvent(state, { type: 'workingStarted', working: key }), {
      type: 'workingEnded',
      working: key,
    });

  it('lets an ended cycle go, and counts its workings as ended', () => {
    let state = INITIAL_DISPATCHER_STATE;
    for (const h of plan.workings.keys()) state = ended(state, h);
    state = onDispatcherEvent(state, { type: 'workingStarted', working: '1T01@2' });
    state = onDispatcherEvent(state, { type: 'cycleEnded', cycle: 1 });
    expect(state.fromCycle).toBe(2);
    expect(Object.keys(state.workings)).toEqual(['1T01@2']);
    expect(currentWorking(plan, state, 'u1')).toBeUndefined();
    expect(currentWorking(plan, state, 'u1_2')).toBe('1T01@2');
    expect(currentWorking(plan, state, 'u2_2')).toBe('2W00@2');
    expect(currentWorking(plan, state, 'nobody')).toBeUndefined();
    // Said again, it changes nothing: a cycle never comes back.
    expect(onDispatcherEvent(state, { type: 'cycleEnded', cycle: 1 }).fromCycle).toBe(2);
  });
});
