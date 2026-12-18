// The emergency stop on the whole railway (milestone 5, T6; decision 0025), on plans made by hand
// on seed 1 of the rush, the `lies` mix. u1 runs the single line up at line speed, 20 m/s: into
// L_T1 at 86.4 s, L_T2 at 106.4 s and L_T3 at 126.4 s, on authority to L_S3. At its emergency rate
// of 1.2 m/s², it needs 227 m to stop once the area could know, the 3 s of `noticeMs` included.
import type { FaultPlan, Run } from '@kylewillett/troupe/rehearsal';
import { beforeAll, describe, expect, it } from 'vitest';
import { areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import type { PlantRecord } from '../../src/plant/index.js';
import {
  plantRecords,
  railwayScenario,
  streamEvents,
  type RailwayViolation,
  type TimedEvent,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { madeSoFar, unsafeOnPurpose } from '../setup/every-plant.js';

const rush = timetable('network-rush');
const scenario = railwayScenario({ layout: rush.layout, timetable: rush, mix: 'lies' });

/** The single line's journal: each event, and when it was journaled. */
const single = (run: Run) =>
  streamEvents<InterlockingEvent>(run.history, areaStreamId(rush.layout, 'single'));

/** The single line's events of one type about u1. */
function aboutU1<T extends InterlockingEvent['type']>(
  run: Run,
  type: T,
): TimedEvent<Extract<InterlockingEvent, { type: T }>>[] {
  return single(run).filter(
    (e): e is TimedEvent<Extract<InterlockingEvent, { type: T }>> =>
      e.event.type === type && 'train' in e.event && e.event.train === 'u1',
  );
}

/** u1's records of one type. */
const u1 = <T extends PlantRecord['type']>(run: Run, type: T) =>
  plantRecords(run.history).filter(
    (r): r is Extract<PlantRecord, { type: T }> =>
      r.type === type && 'train' in r && r.train === 'u1',
  );

/** When u1 first entered a section, or undefined if it never did. */
const entered = (run: Run, section: string) =>
  u1(run, 'trainEntered').find((r) => r.section === section)?.at;

/** Something on L_T3, `offset` m in, from `at` for `ms`. */
const onLT3 = (at: number, offset: number, ms: number): FaultPlan => [
  { at, world: 'obstruction', ms, data: { section: 'L_T3', offset } },
];

describe('an obstruction further ahead than a train needs to stop', () => {
  // At 100 s, u1 is 272 m into L_T1: 578 m short of the obstruction, half way along L_T3. It
  // stays 30 s.
  let run: Run;
  beforeAll(async () => {
    run = await scenario.run({ seed: 1, plan: onLT3(100_000, 50, 30_000) });
  }, 120_000);

  it('stops the train short, at its emergency rate, with no incident', () => {
    const [stopped] = aboutU1(run, 'emergencyStopped');
    expect(stopped?.event).toMatchObject({
      at: { section: 'L_T1', direction: 'up' },
      cause: { section: 'L_T3', why: 'occupied' },
    });
    // Within a field report of the obstruction appearing, and the cab within a radio round trip.
    expect(stopped?.time).toBeLessThanOrEqual(100_000 + 1_000);
    const [braked] = u1(run, 'cabEmergency').filter((r) => r.emergency);
    expect(braked?.at).toBeLessThanOrEqual((stopped?.time ?? 0) + 1_000);
    // It stood in L_T1 or L_T2, short of L_T3, until the obstruction had gone.
    expect(entered(run, 'L_T3')).toBeGreaterThan(130_000);
    expect(plantRecords(run.history).filter((r) => r.type === 'incident')).toEqual([]);
  });

  it('runs on once the obstruction has gone, and timetableRecovers passes', () => {
    const [lifted] = aboutU1(run, 'emergencyLifted');
    expect(lifted?.time).toBeGreaterThanOrEqual(130_000);
    expect(lifted?.time).toBeLessThan(130_000 + 10_000);
    expect(u1(run, 'cabEmergency').map((r) => r.emergency)).toEqual([true, false]);
    expect(entered(run, 'L_T5')).toBeDefined();
    expect(run.violations).toEqual([]);
    expect(run.expected).toEqual([]);
  });
});

describe('an obstruction inside the distance a train needs to stop', () => {
  // At 120 s, u1 is 272 m into L_T2: 138 m short of the obstruction, 10 m into L_T3.
  let run: Run;
  beforeAll(async () => {
    run = await scenario.run({ seed: 1, plan: onLT3(120_000, 10, 60_000) });
    for (const plant of madeSoFar().plants) {
      unsafeOnPurpose(plant, 'an obstruction inside braking distance is beyond the interlocking');
    }
  }, 120_000);

  it('is struck, and marked insideBraking', () => {
    expect(run.violations).toEqual([]);
    const struck = (run.expected as RailwayViolation[]).find((v) => v.invariant === 'noCollision');
    expect(struck).toMatchObject({
      limit: 'insideBraking',
      message: 'The plant recorded train u1 striking the obstruction on L_T3',
    });
  });

  it('still brakes the train, and the area never takes the stop back while it runs', () => {
    const [stopped] = aboutU1(run, 'emergencyStopped');
    expect(stopped?.time).toBeLessThanOrEqual(120_000 + 1_000);
    const [braked] = u1(run, 'cabEmergency');
    expect(braked).toMatchObject({ emergency: true });
    const strike = plantRecords(run.history).find(
      (r) => r.type === 'incident' && r.kind === 'obstructionStruck',
    );
    expect(braked?.at).toBeLessThan(strike?.at ?? 0);
    // No shortening was refused and taken back, and nothing lifted the stop before the strike.
    expect(aboutU1(run, 'shorteningRefused')).toEqual([]);
    const lifts = aboutU1(run, 'emergencyLifted').filter((e) => e.time < (strike?.at ?? 0));
    expect(lifts).toEqual([]);
  });
});

describe("milestone 3's case: a track circuit failing ahead of a running train", () => {
  // L_T3's track circuit fails at 100 s, 578 m ahead of u1, for 30 s, with nothing on it.
  let run: Run;
  beforeAll(async () => {
    run = await scenario.run({
      seed: 1,
      plan: [{ at: 100_000, world: 'trackCircuitFailed', ms: 30_000, data: { section: 'L_T3' } }],
    });
  }, 120_000);

  it('now stops the train, which runs on once it is repaired', () => {
    const [stopped] = aboutU1(run, 'emergencyStopped');
    expect(stopped?.event.cause).toEqual({ section: 'L_T3', why: 'occupied' });
    expect(entered(run, 'L_T3')).toBeGreaterThan(130_000);
    expect(aboutU1(run, 'emergencyLifted')).toHaveLength(1);
    expect(run.violations).toEqual([]);
    expect(run.expected).toEqual([]);
  });
});

describe('a stop that lasts as long as its cause', () => {
  // L_T3's track circuit fails at 75 s, as u1 runs into L_T13 on its way to L_S1, for 5 minutes.
  let run: Run;
  beforeAll(async () => {
    run = await scenario.run({
      seed: 1,
      plan: [{ at: 75_000, world: 'trackCircuitFailed', ms: 300_000, data: { section: 'L_T3' } }],
    });
  }, 120_000);

  it('is renewed while the area hears the train, and lifted once the cause has gone', () => {
    const [stopped] = aboutU1(run, 'emergencyStopped');
    expect(stopped?.event.cause).toEqual({ section: 'L_T3', why: 'occupied' });
    // It never lapses, so the train is never handed on past the cause.
    expect(aboutU1(run, 'authorityLapsed')).toEqual([]);
    const [lifted] = aboutU1(run, 'emergencyLifted');
    expect(lifted?.time).toBeGreaterThan(375_000);
    expect(entered(run, 'L_T3')).toBeGreaterThan(lifted?.time ?? 0);
    expect(run.violations).toEqual([]);
  });
});

describe('a stop for the section the train has come to stand in', () => {
  // As u1 enters L_T3 at 126.4 s, something falls 150 m into L_T4, for a minute: 250 m ahead, more
  // than the 227 m u1 needs, but L_T4 begins 100 m ahead, so u1 stands in L_T4, short of it.
  let run: Run;
  beforeAll(async () => {
    run = await scenario.run({
      seed: 1,
      plan: [
        { at: 126_400, world: 'obstruction', ms: 60_000, data: { section: 'L_T4', offset: 150 } },
      ],
    });
  }, 120_000);

  it('is never lifted: the section reads occupied by the train, whatever else is in it', () => {
    const [stopped] = aboutU1(run, 'emergencyStopped');
    expect(stopped?.event.cause).toEqual({ section: 'L_T4', why: 'occupied' });
    expect(entered(run, 'L_T4')).toBeDefined();
    expect(entered(run, 'L_T5')).toBeUndefined();
    expect(aboutU1(run, 'emergencyLifted')).toEqual([]);
    expect(aboutU1(run, 'authorityLapsed')).toEqual([]);
    expect(plantRecords(run.history).filter((r) => r.type === 'incident')).toEqual([]);
  });

  it('leaves the railway standing, which only a signaller could end, and timetableRecovers says so', () => {
    expect(run.violations).toEqual([]);
    const still = (run.expected as RailwayViolation[]).find(
      (v) => v.invariant === 'timetableRecovers',
    );
    expect(still?.expected).toMatch(
      /^u1 \(L_T4, since 126\.\d s\) stood under an emergency stop from before the faults ended, for the section it stands in, which only a signaller examining the line could lift \(decision 0025\)$/,
    );
  });
});
