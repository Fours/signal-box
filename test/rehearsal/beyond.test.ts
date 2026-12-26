// Milestone 5, T3: the limits beyond the interlocking, on hand-written histories of the demo
// network. Each limit marks a violation `expected` with its name when the history shows its
// conditions, and each near miss isn't marked: the same lie with the train heard, with an axle
// counter on the section, with the area up throughout, and an obstruction further off than the
// train needs to stop. Late braking's own cases are in safety.test.ts, under noOverrun.
import { describe, expect, it } from 'vitest';
import type { Indication } from '../../src/field/index.js';
import { areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import type { Approaching, PlantRecord, RailwayFault } from '../../src/plant/index.js';
import {
  limitsOf,
  noticeMsOf,
  safetyInvariants,
  type RailwayViolation,
} from '../../src/rehearsal/index.js';
import { shortestOverlap } from '../../src/layout/index.js';
import { timetable } from '../dispatcher/helpers.js';
import type { HistoryEntry } from '@kylewillett/troupe/rehearsal';
import { entered, history, incident, lateBraking, left, placed, type Append } from './histories.js';

const { layout } = timetable('network-rush');
const noticeMs = noticeMsOf('site');
const junction = areaStreamId(layout, 'junction');

const begin = (
  at: number,
  id: number,
  fault: RailwayFault,
  more: { train?: string; approaching?: Approaching[] } = {},
): PlantRecord => ({ at, type: 'fault', id, phase: 'begin', fault, ...more });
const hiding = (at: number, fault: number, hides = true): PlantRecord => ({
  at,
  type: 'hiding',
  fault,
  hiding: hides,
});
const radioCut = (at: number, train: string, cut = true): PlantRecord => ({
  at,
  type: 'radioCut',
  train,
  cut,
});
const reset = (at: number, section: string): PlantRecord => ({
  at,
  type: 'axleCount',
  section,
  count: 0,
  disturbed: false,
  cause: 'reset',
});
const indicated = (time: number, ...values: Indication[]): Append => ({
  time,
  stream: junction,
  events: [{ type: 'indicated', values }],
});
const inJunction = (time: number, ...events: InterlockingEvent[]): Append => ({
  time,
  stream: junction,
  events,
});
/** The junction's actor starting, as the history records it. */
const spawnedAt = (time: number): HistoryEntry => ({
  kind: 'event',
  time,
  node: 'node-1',
  inc: 0,
  event: { type: 'spawned', at: time, path: '/system/sharding/area/5/junction', seq: 1 },
});
/**
 * A report from a train reaching the junction's actor, as the history records its delivery: sent
 * 0.1 s before, the train standing.
 */
const reportIn = (time: number, train: string): HistoryEntry => ({
  kind: 'event',
  time,
  node: 'node-1',
  inc: 0,
  event: {
    type: 'delivered',
    at: time,
    path: '/system/sharding/area/5/junction',
    id: time,
    message: { type: 'report', train, sentAt: time - 100, speed: 0 },
  },
});
const clearAt = (id: string): Indication => ({ kind: 'section', id, occupied: false });

/** J_T1 and every section beside it, its own and the fringe's, reading as `occupied` lists. */
const besideJ_T1 = (...occupied: string[]): Indication[] => {
  const ends: readonly string[] = layout.sections.find((s) => s.id === 'J_T1')?.ends ?? [];
  return layout.sections
    .filter((s) => s.ends.some((j) => ends.includes(j)))
    .flatMap((s): Indication[] => [
      { kind: 'section', id: s.id, occupied: occupied.includes(s.id) },
      ...(s.axleCounter === true
        ? [
            {
              kind: 'axleCounter',
              id: s.id,
              occupied: occupied.includes(s.id),
              disturbed: false,
            } as const,
          ]
        : []),
    ]);
};

/** A collision of u1 and u2 on a section at 20 s, as `noCollision` reports it. */
const collision = (section: string, time = 20_000): RailwayViolation => ({
  invariant: 'noCollision',
  message: `Trains u1 and u2 are on ${section} at once`,
  time,
  about: { trains: ['u1', 'u2'], sections: [section] },
});

const judge = (records: PlantRecord[], appends: Append[], v: RailwayViolation) =>
  limitsOf(layout, history({ records, appends }), { noticeMs })(v);

describe('unseenUnheard', () => {
  // u1 stands on J_T1, which has no axle counter, its radio cut. The junction restarts at 3 s and
  // the field reports J_T1 clear, its track circuit lying from 2 s.
  const lie: RailwayFault = { kind: 'trackCircuitClear', section: 'J_T1' };
  const records = (section = 'J_T1', heard = false): PlantRecord[] => [
    placed(1_000, 'u1', [section], 'up'),
    ...(heard ? [] : [radioCut(1_500, 'u1')]),
    begin(2_000, 1, { ...lie, section }),
    hiding(2_000, 1),
  ];
  const appends = (restarts = true): Append[] => [
    indicated(500, clearAt('J_T1'), clearAt('J_T2')),
    ...(restarts ? [inJunction(3_000, { type: 'started' })] : []),
    indicated(3_500, clearAt('J_T1'), clearAt('J_T2')),
  ];

  it('marks a lie under a train the area was away for and can not hear', () => {
    expect(judge(records(), appends(), collision('J_T1'))).toEqual({
      limit: 'unseenUnheard',
      why: "J_T1's track circuit read clear under u1, which has no axle counter; area junction was away as it arrived, and couldn't hear it",
    });
  });

  it('marks the violation through every safety invariant, with its limit', () => {
    const both = [
      ...records(),
      placed(1_000, 'u2', ['J_T14'], 'down'),
      { at: 15_000, type: 'trainEntered', train: 'u2', section: 'J_T1', direction: 'down' },
    ] as PlantRecord[];
    const found = safetyInvariants(layout).flatMap((i) =>
      i.check(history({ records: both, appends: appends() })),
    );
    expect(found.map((v) => [v.invariant, v.limit])).toEqual([['noCollision', 'unseenUnheard']]);
    expect(found[0]?.expected).toContain('which has no axle counter');
  });

  it('does not mark it with the train heard: its radio working', () => {
    expect(judge(records('J_T1', true), appends(), collision('J_T1'))).toBeUndefined();
  });

  it('does not mark it with the train heard: the area holding authority for it, its radio working', () => {
    const known = [
      ...appends(),
      inJunction(4_000, { type: 'trainRegistered', train: 'u1', berth: 'J_S1' }),
    ];
    expect(judge(records('J_T1', true), known, collision('J_T1'))).toBeUndefined();
    // Holding authority for a train is no hearing it: with its radio cut, it's whether a report
    // reached the area (T8's last round: seed 2777 of chaos `heavy`, the terminus started knowing
    // u2, whose radio had been cut 12 s).
    expect(judge(records(), known, collision('J_T1'))).toMatchObject({ limit: 'unseenUnheard' });
  });

  it('under a radio fault, counts the train heard only if a report reached the area in time (T8)', () => {
    // Contract lies seed 619: a radioDelay held u2's report of entering J_T15 past 3 s.
    const delayed = [
      ...records('J_T1', true),
      begin(1_500, 3, { kind: 'radioDelay', train: 0, maxMs: 8_000 }, { train: 'u1' }),
    ];
    const judgeWith = (extra: HistoryEntry[]) =>
      limitsOf(layout, history({ records: delayed, appends: appends(), extra }), { noticeMs })(
        collision('J_T1'),
      );
    expect(judgeWith([])).toMatchObject({ limit: 'unseenUnheard' });
    expect(judgeWith([reportIn(10_000, 'u1')])).toBeUndefined();
    // Another train's report, or one before the lie, is nothing to it.
    expect(judgeWith([reportIn(10_000, 'u2'), reportIn(1_000, 'u1')])).toMatchObject({
      limit: 'unseenUnheard',
    });
    // Nor one that reached it in time, sent before the train came onto the section: it can't
    // show the train there (T8's last round: seeds 2498 and 1971 of heavy).
    const sentBefore = reportIn(10_000, 'u1') as HistoryEntry & { event: { message: object } };
    const old = {
      ...sentBefore,
      event: { ...sentBefore.event, message: { ...sentBefore.event.message, sentAt: 900 } },
    } as HistoryEntry;
    expect(judgeWith([old])).toMatchObject({ limit: 'unseenUnheard' });
  });

  it('counts no report that reached the area as the time ran out, if the area acted on it', () => {
    // Milestone 7's T1, seed 582 of lies on Little Railway: b1's report of entering was lost to a
    // radio fault, and its next came in the millisecond the area's time ran out.
    const lossy = [
      ...records('J_T1', true),
      begin(1_500, 3, { kind: 'radioLoss', train: 0, loss: 0.59 }, { train: 'u1' }),
    ];
    const suspects = inJunction(10_007, {
      type: 'sectionSuspect',
      section: 'J_T1',
      why: 'report',
      train: 'u1',
    });
    const judgeWith = (extra: HistoryEntry[], more: Append[]) =>
      limitsOf(layout, history({ records: lossy, appends: [...appends(), ...more], extra }), {
        noticeMs,
      })(collision('J_T1', 10_000));
    expect(judgeWith([reportIn(10_000, 'u1')], [suspects])).toMatchObject({
      limit: 'unseenUnheard',
    });
    // Not acted on, or acted on too late to be that report's doing: a rule that missed it.
    expect(judgeWith([reportIn(10_000, 'u1')], [])).toBeUndefined();
    expect(judgeWith([reportIn(10_000, 'u1')], [{ ...suspects, time: 10_101 }])).toBeUndefined();
    // One that came sooner, in time to act on.
    expect(judgeWith([reportIn(9_899, 'u1')], [suspects])).toBeUndefined();
  });

  it('under the cluster losing frames or partitioned, counts the train heard only by a report (T8)', () => {
    // T8's last round: seed 3591 of chaos heavy, frames lost between the nodes as u2's reports
    // went to the terminus. Here a loss runs from 1.5 s for 30 s, u1's radio working.
    const lossy = (fault: Record<string, unknown>): HistoryEntry => ({
      kind: 'fault',
      time: 1_500,
      index: 0,
      phase: 'begin',
      fault: { at: 1_500, ...fault, ms: 30_000 } as never,
    });
    const judgeWith = (fault: Record<string, unknown>, extra: HistoryEntry[] = []) =>
      limitsOf(
        layout,
        history({
          records: records('J_T1', true),
          appends: appends(),
          extra: [lossy(fault), ...extra],
        }),
        { noticeMs },
      )(collision('J_T1'));
    for (const fault of [
      { lose: { between: ['plant', 'node-1'], rate: 0.5 } },
      { partition: [['plant'], ['node-1']] },
    ]) {
      expect(judgeWith(fault)).toMatchObject({ limit: 'unseenUnheard' });
      expect(judgeWith(fault, [reportIn(10_000, 'u1')])).toBeUndefined();
    }
    // A fault that loses nothing is no radio fault.
    expect(judgeWith({ jump: 200 })).toBeUndefined();
  });

  it('marks a train the area holds authority for, once restarted, until its next report (T8)', () => {
    // Heavy contract seed 747: the terminus restarted under a lie as u1's report went to its old
    // incarnation, and its next came 3.5 s on. Here the area knows u1 and its radio works.
    const known = [
      ...appends(),
      inJunction(1_200, { type: 'trainRegistered', train: 'u1', berth: 'J_S1' }),
    ];
    const at = (time: number, extra: HistoryEntry[] = []) =>
      limitsOf(layout, history({ records: records('J_T1', true), appends: known, extra }), {
        noticeMs,
      })(collision('J_T1', time));
    expect(at(6_000)).toMatchObject({ limit: 'unseenUnheard' });
    // A report since the start, or a violation more than a report's interval after it: heard.
    expect(at(6_000, [reportIn(4_000, 'u1')])).toBeUndefined();
    expect(at(8_001)).toBeUndefined();
    // Since its actor started, before the journal's started: a report that came as it replayed
    // reached it (seed 517 of lies, which the area dropped). Not one to the run before.
    expect(at(6_000, [spawnedAt(2_900), reportIn(2_950, 'u1')])).toBeUndefined();
    expect(at(6_000, [reportIn(2_950, 'u1')])).toMatchObject({ limit: 'unseenUnheard' });
    expect(at(6_000, [reportIn(2_800, 'u1'), spawnedAt(2_900)])).toMatchObject({
      limit: 'unseenUnheard',
    });
  });

  it('marks a train the sequence took as moved on, a track circuit beside it failed (T8)', () => {
    // Chaos heavy seed 569: T_T12 failed to occupied beside u4 standing in T_T13, then T_T13's
    // track circuit lay clear, and the terminus took it as u4's tail leaving.
    const fooled = (failsAt: number, heard = false): PlantRecord[] => [
      placed(1_000, 'u1', ['J_T1'], 'up'),
      ...(heard ? [] : [radioCut(1_200, 'u1')]),
      begin(failsAt, 2, { kind: 'trackCircuitFailed', section: 'J_T2' }),
      begin(2_000, 1, lie),
      hiding(2_000, 1),
    ];
    const seen = [
      indicated(1_100, { kind: 'section', id: 'J_T1', occupied: true }),
      indicated(2_000, clearAt('J_T1')),
    ];
    expect(judge(fooled(1_500), seen, collision('J_T1'))).toEqual({
      limit: 'unseenUnheard',
      why: "J_T1's track circuit read clear under u1, which has no axle counter; a track circuit next to it read occupied with no train come in, so area junction took it as having moved on, and couldn't hear it",
    });
    // Heard, or failed before the train came: not fooled.
    expect(judge(fooled(1_500, true), seen, collision('J_T1'))).toBeUndefined();
    expect(judge(fooled(500), seen, collision('J_T1'))).toBeUndefined();
    // Nor once the area suspected the section.
    const suspected = [
      ...seen,
      inJunction(2_500, { type: 'sectionSuspect', section: 'J_T1', why: 'vanished' }),
    ];
    expect(judge(fooled(1_500), suspected, collision('J_T1'))).toBeUndefined();
  });

  it('does not mark it on a section with an axle counter', () => {
    expect(judge(records('J_T2'), appends(), collision('J_T2'))).toBeUndefined();
  });

  it('does not mark it with the area up throughout', () => {
    expect(judge(records(), appends(false), collision('J_T1'))).toBeUndefined();
  });

  it('does not mark it once the area has seen the train arrive', () => {
    const seen = [indicated(1_200, { kind: 'section', id: 'J_T1', occupied: true }), ...appends()];
    expect(judge(records(), seen, collision('J_T1'))).toBeUndefined();
  });

  it('does not mark it once the area has suspected the section (T4)', () => {
    const suspected = [
      ...appends(),
      inJunction(4_000, { type: 'sectionSuspect', section: 'J_T1', why: 'vanished' }),
    ];
    expect(judge(records(), suspected, collision('J_T1'))).toBeUndefined();
  });

  it('does not mark a violation about another section, or long after the lie stopped hiding', () => {
    expect(judge(records(), appends(), collision('J_T14'))).toBeUndefined();
    const ended = [...records(), hiding(5_000, 1, false)];
    expect(judge(ended, appends(), collision('J_T1', 5_000 + 40_001))).toBeUndefined();
    expect(judge(ended, appends(), collision('J_T1', 5_000 + 40_000))).toMatchObject({
      limit: 'unseenUnheard',
    });
  });

  it('marks a track circuit lying over an obstruction, and only for what names no train', () => {
    const over: PlantRecord[] = [
      begin(1_000, 1, { kind: 'obstruction', section: 'J_T1', offset: 100 }, { approaching: [] }),
      begin(2_000, 2, lie),
      hiding(2_000, 2),
    ];
    const unnoticed: RailwayViolation = {
      invariant: 'liesNoticed',
      message: 'unnoticed',
      time: 5_000,
      about: { areas: ['junction'], sections: ['J_T1'] },
    };
    expect(judge(over, appends(false), unnoticed)).toMatchObject({ limit: 'unseenUnheard' });
    expect(judge(over, appends(false), collision('J_T1'))).toBeUndefined();
    // On a section with an axle counter too, which counts no obstruction (T8: heavy contract 297).
    const counted: PlantRecord[] = [
      begin(1_000, 1, { kind: 'obstruction', section: 'J_T2', offset: 50 }, { approaching: [] }),
      begin(2_000, 2, { ...lie, section: 'J_T2' }),
      hiding(2_000, 2),
    ];
    const onJ_T2 = { ...unnoticed, about: { areas: ['junction'], sections: ['J_T2'] } };
    expect(judge(counted, appends(false), onJ_T2)).toMatchObject({ limit: 'unseenUnheard' });
    // One the area saw occupied before the lie began, with nothing come in: its going clear
    // explains itself, as a failed track circuit's does (T8: seed 550 of lies, J_T12).
    const occupiedAt = (id: string): Indication => ({ kind: 'section', id, occupied: true });
    const seen = [...appends(false), indicated(1_500, occupiedAt('J_T1'))];
    expect(judge(over, seen, unnoticed)).toMatchObject({
      limit: 'unseenUnheard',
      why: expect.stringContaining('took for nothing come in') as unknown,
    });
    // And on J_T2, whose counter never counted it (T8: seed 298 of heavy in chaos mode, L_T3).
    const counter = (occupied: boolean): Indication => ({
      kind: 'axleCounter',
      id: 'J_T2',
      occupied,
      disturbed: false,
    });
    const seenOnJ_T2 = [
      indicated(500, clearAt('J_T1'), clearAt('J_T2'), counter(false)),
      indicated(1_500, occupiedAt('J_T2')),
      indicated(3_500, clearAt('J_T2')),
    ];
    expect(judge(counted, seenOnJ_T2, onJ_T2)).toMatchObject({ limit: 'unseenUnheard' });
    // Not one it found occupied, never having read it clear, which may hold a train it doesn't
    // know, and whose going clear it can suspect (T8: the planted no-sequence-check, seed 137 of
    // lies).
    const found = [
      indicated(500, clearAt('J_T2')),
      indicated(1_500, occupiedAt('J_T1')),
      indicated(3_500, clearAt('J_T1'), clearAt('J_T2')),
    ];
    expect(judge(over, found, unnoticed)).toBeUndefined();
    // Nor one it saw come into J_T2 counted, whose counter counts it out.
    const countedIn = [
      indicated(500, clearAt('J_T1'), clearAt('J_T2'), counter(false)),
      indicated(1_500, occupiedAt('J_T2'), counter(true)),
      indicated(3_500, clearAt('J_T2')),
    ];
    expect(judge(counted, countedIn, onJ_T2)).toBeUndefined();
  });

  it('marks a train that ran onto an obstruction a lie hid, and struck it, and the lie unnoticed (T8)', () => {
    // The hunt's seed 73 of heavy, in chaos mode: u2 ran onto L_T10, its track circuit lying over
    // an obstruction, and struck it.
    const onto = (at: number): PlantRecord[] => [
      begin(1_000, 1, { kind: 'obstruction', section: 'J_T1', offset: 100 }, { approaching: [] }),
      begin(2_000, 2, lie),
      hiding(2_000, 2),
      placed(500, 'u1', ['J_T2'], 'down'),
      { at, type: 'trainEntered', train: 'u1', section: 'J_T1', direction: 'down' },
    ];
    const struck: RailwayViolation = {
      invariant: 'noCollision',
      message: 'The plant recorded train u1 striking the obstruction on J_T1',
      time: 10_000,
      about: { trains: ['u1'], sections: ['J_T1'] },
    };
    expect(judge(onto(3_000), appends(false), struck)).toEqual({
      limit: 'unseenUnheard',
      why: "J_T1's track circuit read clear over an obstruction, which no train reports and no axle counter counts, and u1 ran onto it under the lie",
    });
    // The lie unnoticed, naming no train, though u1 came onto the section later.
    const unnoticed: RailwayViolation = {
      invariant: 'liesNoticed',
      message: 'unnoticed',
      time: 5_000,
      about: { areas: ['junction'], sections: ['J_T1'] },
    };
    expect(judge(onto(3_000), appends(false), unnoticed)).toMatchObject({
      limit: 'unseenUnheard',
    });
    // On the section before the lie began, the area saw it come: not unseenUnheard, though here
    // it came within noticeMs of the obstruction, alreadyOccupied.
    expect(judge(onto(1_500), appends(false), struck)?.limit).toBe('alreadyOccupied');
    // Another section, or another train.
    expect(
      judge(onto(3_000), appends(false), {
        ...struck,
        about: { ...struck.about, sections: ['J_T2'] },
      }),
    ).toBeUndefined();
    expect(
      judge(onto(3_000), appends(false), { ...struck, about: { ...struck.about, trains: ['u2'] } }),
    ).toBeUndefined();
  });

  it('says how a train struck an obstruction once the lie over it had ended (milestone 7, T8)', () => {
    // Seed 444 of chaos heavy on Little Railway: a1 ran onto AT5 0.7 s after.
    const onto = (at: number): PlantRecord[] => [
      placed(500, 'u1', ['J_T2'], 'down'),
      begin(1_000, 1, { kind: 'obstruction', section: 'J_T1', offset: 100 }, { approaching: [] }),
      begin(2_000, 2, lie),
      hiding(2_000, 2),
      hiding(20_000, 2, false),
      { at, type: 'trainEntered', train: 'u1', section: 'J_T1', direction: 'down' },
    ];
    const struck: RailwayViolation = {
      invariant: 'noCollision',
      message: 'The plant recorded train u1 striking the obstruction on J_T1',
      time: 30_000,
      about: { trains: ['u1'], sections: ['J_T1'] },
    };
    const why = (when: string) => ({
      limit: 'unseenUnheard',
      why: `J_T1's track circuit read clear over an obstruction, which no train reports and no axle counter counts, and u1 ran onto it ${when}, so once the lie had ended it read occupied by u1 itself`,
    });
    expect(judge(onto(20_700), appends(false), struck)).toEqual(
      why('0.7 s after the lie ended, before the area could know'),
    );
    expect(judge(onto(15_000), appends(false), struck)).toEqual(why('under the lie'));
  });

  it('marks one struck that the area saw come, and suspected of a train until its report', () => {
    // Milestone 7's T1, seed 18 of heavy on Little Railway: an obstruction ahead of a train with
    // authority over it, which the area saw, and stopped the train for. A lie read it clear, and
    // the area suspected the section of the train, until the train reported from elsewhere.
    const occupiedAt = (id: string, occupied = true): Indication => ({
      kind: 'section',
      id,
      occupied,
    });
    const on = (at: number): PlantRecord[] => [
      begin(3_000, 1, { kind: 'obstruction', section: 'J_T1', offset: 100 }, { approaching: [] }),
      begin(20_000, 2, lie),
      hiding(20_000, 2),
      placed(500, 'u1', ['J_T2'], 'down'),
      { at, type: 'trainEntered', train: 'u1', section: 'J_T1', direction: 'down' },
    ];
    const struck = (time: number): RailwayViolation => ({
      invariant: 'noCollision',
      message: 'The plant recorded train u1 striking the obstruction on J_T1',
      time,
      about: { trains: ['u1'], sections: ['J_T1'] },
    });
    const seen = [
      indicated(500, clearAt('J_T1'), occupiedAt('J_T2')),
      // Registered at J_S1, u1 has authority over its berth, J_T1, so the area doesn't take it for
      // nothing come in.
      inJunction(1_000, { type: 'trainRegistered', train: 'u1', berth: 'J_S1' }),
      indicated(3_000, occupiedAt('J_T1')),
    ];
    const suspected = inJunction(
      20_000,
      { type: 'indicated', values: [clearAt('J_T1')] },
      { type: 'sectionSuspect', section: 'J_T1', why: 'vanished', train: 'u1' },
    );
    const cleared = (time: number, why: 'report' | 'sequence' = 'report') =>
      inJunction(time, { type: 'suspicionCleared', section: 'J_T1', why });
    const unmarked = (appends: Append[], at = 40_000) =>
      judge(on(at), appends, struck(45_000))?.limit !== 'unseenUnheard';
    expect(judge(on(40_000), [...seen, suspected, cleared(22_000)], struck(45_000))).toMatchObject({
      limit: 'unseenUnheard',
      why: expect.stringContaining(
        'the train it suspected there reported itself elsewhere',
      ) as unknown,
    });
    // Never suspected: the evidence was there, and the area missed it (the planted
    // no-sequence-check).
    const missed = inJunction(20_000, { type: 'indicated', values: [clearAt('J_T1')] });
    expect(unmarked([...seen, missed])).toBe(true);
    // Believed clear again on anything but a report, as forgotten by a restart, or still suspect.
    expect(unmarked([...seen, suspected, cleared(22_000, 'sequence')])).toBe(true);
    expect(unmarked([...seen, suspected])).toBe(true);
    // Suspect again before the train ran onto it.
    const again = inJunction(30_000, {
      type: 'sectionSuspect',
      section: 'J_T1',
      why: 'report',
      train: 'u2',
    });
    expect(unmarked([...seen, suspected, cleared(22_000), again])).toBe(true);
    // Cleared only once the train was on it, or the train on it before the lie.
    expect(unmarked([...seen, suspected, cleared(41_000)])).toBe(true);
    expect(unmarked([...seen, suspected, cleared(22_000)], 10_000)).toBe(true);
  });

  describe('over an obstruction a train had left behind, or was past', () => {
    // Milestone 7's T1. Seeds 230, 596 and 911 of chaos heavy and 655 of heavy on Little Railway:
    // an obstruction fell under a train, which moved on. Seed 684 of chaos heavy: one fell behind
    // a train, which had said so. Here u1 leaves J_T1 for J_T2, and a lie at 20 s hides what's left.
    const occupiedAt = (id: string): Indication => ({ kind: 'section', id, occupied: true });
    const behind = (falls: number, leaves: number | null): PlantRecord[] => [
      placed(500, 'u1', ['J_T1'], 'up'),
      begin(falls, 1, { kind: 'obstruction', section: 'J_T1', offset: 100 }, { approaching: [] }),
      entered(5_000, 'u1', 'J_T2', 'up'),
      ...(leaves === null ? [] : [left(leaves, 'u1', 'J_T1')]),
      begin(20_000, 2, lie),
      hiding(20_000, 2),
    ];
    const unnoticed: RailwayViolation = {
      invariant: 'liesNoticed',
      message: 'unnoticed',
      time: 23_000,
      about: { areas: ['junction'], sections: ['J_T1'] },
    };
    const comes = [
      indicated(400, ...besideJ_T1(), { kind: 'points', id: 'J_P3', detected: 'normal' }),
      inJunction(450, { type: 'trainRegistered', train: 'u1', berth: 'J_S1' }),
      indicated(500, occupiedAt('J_T1')),
    ];
    // The lie's reading reaches the area a moment after it begins, as the field's do.
    const clears = indicated(20_010, clearAt('J_T1'));
    const judged = (records: PlantRecord[], appends: Append[], extra: HistoryEntry[] = []) =>
      limitsOf(layout, history({ records, appends, extra }), { noticeMs })(unnoticed);

    it('marks one the sequence saw the train move on from', () => {
      const route = inJunction(
        1_000,
        { type: 'routeSet', route: 'J_S1-J_S2', setting: 1 },
        {
          type: 'authorityGranted',
          train: 'u1',
          version: 2,
          routes: [{ route: 'J_S1-J_S2', setting: 1 }],
          end: { signal: 'J_S2' },
        },
      );
      const moved = [...comes, route, indicated(5_000, ...besideJ_T1('J_T1', 'J_T2')), clears];
      expect(judged(behind(3_000, 8_000), moved)).toMatchObject({
        limit: 'unseenUnheard',
        why: expect.stringContaining('it had seen u1 move on from it') as unknown,
      });
      // The train's tail there still, as it said, or never seen to move on.
      const says = [reportIn(20_500, 'u1')];
      expect(judged(behind(3_000, null), moved, says)).toBeUndefined();
      expect(judged(behind(3_000, 8_000), [...comes, clears])).toBeUndefined();
    });

    it('marks one the train had reported itself past since it came', () => {
      const seen = [...comes, clears];
      expect(judged(behind(3_000, 8_000), seen, [reportIn(10_000, 'u1')])).toMatchObject({
        limit: 'unseenUnheard',
        why: expect.stringContaining('u1 had reported itself past it since') as unknown,
      });
      // Reported only before it left, or before the obstruction came, or by another train, or late.
      expect(judged(behind(3_000, 8_000), seen, [reportIn(7_000, 'u1')])).toBeUndefined();
      expect(judged(behind(12_000, 8_000), seen, [reportIn(10_000, 'u1')])).toBeUndefined();
      expect(judged(behind(3_000, 8_000), seen, [reportIn(10_000, 'u2')])).toBeUndefined();
      expect(judged(behind(3_000, 8_000), seen, [reportIn(21_000, 'u1')])).toBeUndefined();
    });
  });

  it('marks a train that came in under the lie, with the area up, and can not be heard (T8)', () => {
    // The hunt's seed 68 of heavy: u2 ran onto L_T10 under its lie, its computer silent. Here u1
    // is placed onto J_T1 after its track circuit began to lie, its radio cut.
    const under = (at: number, heard = false): PlantRecord[] => [
      ...(heard ? [] : [radioCut(1_500, 'u1')]),
      begin(2_000, 1, lie),
      hiding(2_000, 1),
      placed(at, 'u1', ['J_T1'], 'up'),
    ];
    expect(judge(under(2_500), appends(false), collision('J_T1'))).toEqual({
      limit: 'unseenUnheard',
      why: "J_T1's track circuit read clear under u1, which has no axle counter; it came in under the lie, with nothing going clear behind it for area junction to see, and couldn't hear it",
    });
    // Heard, or there before the lie began with the area up throughout.
    expect(judge(under(2_500, true), appends(false), collision('J_T1'))).toBeUndefined();
    expect(judge(under(1_800), appends(false), collision('J_T1'))).toBeUndefined();
  });

  it('marks a train moving on, its tail under the lie, that no fresh report showed there (T8)', () => {
    // T8's last round: seed 3165 of lies, u1's tail 30 m from leaving L_T5, its report delayed
    // 6.5 s. Here u1's head runs on into J_T2 at 1.5 s, and J_T1's track circuit lies under its
    // tail from 2 s, the junction up throughout.
    const leaving: PlantRecord[] = [
      placed(1_000, 'u1', ['J_T1'], 'up'),
      entered(1_500, 'u1', 'J_T2', 'up'),
      begin(2_000, 1, lie),
      hiding(2_000, 1),
    ];
    const judged = (extra: HistoryEntry[], seen: Append[] = appends(false)) =>
      limitsOf(layout, history({ records: leaving, appends: seen, extra }), { noticeMs })(
        collision('J_T1'),
      );
    expect(judged([])).toEqual({
      limit: 'unseenUnheard',
      why: "J_T1's track circuit read clear under u1, which has no axle counter; it had moved on into the next section, so area junction took the lie for its tail leaving, and couldn't hear it",
    });
    // A fresh report putting it there: heard.
    expect(judged([reportIn(2_500, 'u1')])).toBeUndefined();
    // One delayed past the area's 2 s, stale as it came: not.
    const delayed = reportIn(2_500, 'u1') as HistoryEntry & { event: { message: object } };
    const stale = {
      ...delayed,
      event: { ...delayed.event, message: { ...delayed.event.message, sentAt: 400 } },
    } as HistoryEntry;
    expect(judged([stale])).toMatchObject({ limit: 'unseenUnheard' });
    // Nor once the area suspected the section.
    const suspected = [
      ...appends(false),
      inJunction(2_500, { type: 'sectionSuspect', section: 'J_T1', why: 'vanished' }),
    ];
    expect(judged([], suspected)).toBeUndefined();
  });

  it('counts only what the area could still have used to show a tail there', () => {
    // Milestone 7's T1: seeds 328, 952 of chaos heavy and 257, 774 of heavy, on Little Railway.
    const leaving: PlantRecord[] = [
      placed(1_000, 'u1', ['J_T1'], 'up'),
      entered(1_500, 'u1', 'J_T2', 'up'),
      begin(5_000, 1, lie),
      hiding(5_000, 1),
    ];
    const clears = (time: number): Append[] => [
      indicated(1_100, { kind: 'section', id: 'J_T1', occupied: true }),
      indicated(time, clearAt('J_T1')),
    ];
    const judged = (extra: HistoryEntry[], appends = clears(5_000)) =>
      limitsOf(layout, history({ records: leaving, appends, extra }), { noticeMs })(
        collision('J_T1'),
      )?.limit;
    const saying = (time: number, message: object): HistoryEntry => {
      const report = reportIn(time, 'u1') as HistoryEntry & { event: { message: object } };
      return {
        ...report,
        event: { ...report.event, message: { ...report.event.message, ...message } },
      } as HistoryEntry;
    };
    // Heard, then the area started again before it had the lie's reading: what it heard went with
    // it. Not if it started before the report, or after it had judged the reading.
    expect(judged([reportIn(4_500, 'u1'), spawnedAt(5_500)], clears(6_000))).toBe('unseenUnheard');
    expect(judged([spawnedAt(4_000), reportIn(4_500, 'u1')], clears(6_000))).toBeUndefined();
    expect(judged([reportIn(4_500, 'u1'), spawnedAt(5_500)])).toBeUndefined();
    // Standing with 9 m of its tail on J_T1, inside the 10 m margin, and heard once, or only
    // before the lie. Not with 11 m of it there, nor heard from the same place on both sides of the
    // lie, unless it moved between them, or the area started between them.
    const tail = (metres: number) => ({
      head: { section: 'J_T2', offset: 100 - metres, direction: 'up' },
      length: 100,
    });
    expect(judged([saying(5_500, tail(9))])).toBe('unseenUnheard');
    expect(judged([saying(5_500, tail(11))])).toBeUndefined();
    const before = saying(4_000, tail(9));
    expect(judged([saying(3_000, tail(9)), before])).toBe('unseenUnheard');
    expect(judged([before, saying(5_500, tail(9))])).toBeUndefined();
    expect(judged([before, saying(5_500, tail(8))])).toBe('unseenUnheard');
    expect(judged([before, spawnedAt(5_200), saying(5_500, tail(9))])).toBe('unseenUnheard');
    // Suspect before the lie, and believed as it began: no evidence. Suspect under it: evidence.
    const suspect = (from: number, to: number): Append[] => [
      indicated(1_100, { kind: 'section', id: 'J_T1', occupied: true }),
      inJunction(from, { type: 'sectionSuspect', section: 'J_T1', why: 'vanished' }),
      inJunction(
        to,
        { type: 'indicated', values: [clearAt('J_T1')] },
        { type: 'suspicionCleared', section: 'J_T1', why: 'sequence' },
      ),
    ];
    expect(judged([], suspect(4_500, 5_005))).toBe('unseenUnheard');
    expect(judged([], suspect(4_500, 5_500))).toBeUndefined();
  });

  it('marks a train past the end of its authority, that the area took for nothing come in', () => {
    // Milestone 7's T1: seeds 830 of chaos heavy and 930 of heavy on Little Railway, a1 past its
    // signal, unheard. Nothing the junction knows of could come onto J_T1 here.
    const past = (heard: boolean): PlantRecord[] => [
      ...(heard ? [] : [radioCut(900, 'u1')]),
      placed(1_000, 'u1', ['J_T1'], 'up'),
      begin(2_000, 1, lie),
      hiding(2_000, 1),
    ];
    const clear = indicated(500, ...besideJ_T1());
    const seen = [
      indicated(1_100, { kind: 'section', id: 'J_T1', occupied: true }),
      indicated(2_010, clearAt('J_T1')),
    ];
    expect(judge(past(false), [clear, ...seen], collision('J_T1'))).toMatchObject({
      limit: 'unseenUnheard',
      why: expect.stringContaining('it had run past the end of its authority') as unknown,
    });
    expect(judge(past(true), [clear, ...seen], collision('J_T1'))).toBeUndefined();
    // Nor one the area had come in: u1 registered at its berth.
    const known = inJunction(600, { type: 'trainRegistered', train: 'u1', berth: 'J_S1' });
    expect(judge(past(false), [clear, known, ...seen], collision('J_T1'))).toBeUndefined();
  });

  it('marks a train placed with no computer or no radio running, until both are (T8)', () => {
    // T8's last round: seed 2090 of lies, b1 placed 6.4 s before its computer; seed 1658 of heavy,
    // b2's radio 3 s after. Here u1's radio works, and the junction restarts at 3 s.
    const spawned = (kind: 'train' | 'radio', time: number): HistoryEntry => ({
      kind: 'event',
      time,
      node: 'node-1',
      inc: 0,
      event: { type: 'spawned', at: time, path: `/system/sharding/${kind}/0/u1`, seq: 1 },
    });
    const judged = (extra: HistoryEntry[]) =>
      limitsOf(layout, history({ records: records('J_T1', true), appends: appends(), extra }), {
        noticeMs,
      })(collision('J_T1'));
    // Both running a moment before it was placed, at 1 s: heard.
    expect(judged([spawned('train', 900), spawned('radio', 900)])).toBeUndefined();
    // Its computer, or its radio, not until 25 s: unheard.
    expect(judged([spawned('train', 25_000), spawned('radio', 900)])).toMatchObject({
      limit: 'unseenUnheard',
    });
    expect(judged([spawned('train', 900), spawned('radio', 25_000)])).toMatchObject({
      limit: 'unseenUnheard',
    });
    // Started at 5 s, and nothing reached the area since: a report must reach for it to be heard.
    expect(judged([spawned('train', 5_000), spawned('radio', 900)])).toMatchObject({
      limit: 'unseenUnheard',
    });
    expect(
      judged([spawned('train', 5_000), spawned('radio', 900), reportIn(6_000, 'u1')]),
    ).toBeUndefined();
  });

  it("counts a cab held as unheard from the cab's hold time before it held (T8)", () => {
    // The cab holds once it has heard nothing for its hold time, so its computer was silent from
    // then: here 2 s.
    const held = (at: number): PlantRecord[] => [
      begin(2_000, 1, lie),
      hiding(2_000, 1),
      placed(2_500, 'u1', ['J_T1'], 'up'),
      { at, type: 'cabHeld', train: 'u1', held: true },
    ];
    expect(judge(held(4_500), appends(false), collision('J_T1'))).toMatchObject({
      limit: 'unseenUnheard',
    });
    expect(judge(held(5_000), appends(false), collision('J_T1'))).toBeUndefined();
  });
});

describe('bothDetectors', () => {
  const records = (axleCounterToo: boolean): PlantRecord[] => [
    placed(1_000, 'u1', ['J_T2'], 'up'),
    begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T2' }),
    hiding(2_000, 1),
    ...(axleCounterToo
      ? [begin(3_000, 2, { kind: 'axleCounterClear', section: 'J_T2' }), hiding(3_000, 2)]
      : []),
  ];

  it("marks a section's track circuit and axle counter lying at once", () => {
    expect(judge(records(true), [], collision('J_T2'))).toMatchObject({
      limit: 'bothDetectors',
    });
  });

  it('does not mark one detector lying alone', () => {
    expect(judge(records(false), [], collision('J_T2'))).toBeUndefined();
  });
});

describe('resetOverTrain', () => {
  const records = (lying: boolean, resetAt = 3_000): PlantRecord[] => [
    placed(1_000, 'u1', ['J_T2'], 'up'),
    ...(lying
      ? [begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T2' }), hiding(2_000, 1)]
      : []),
    reset(resetAt, 'J_T2'),
  ];

  it('marks an axle counter reset with its track circuit lying clear over a train', () => {
    expect(judge(records(true), [], collision('J_T2'))).toEqual({
      limit: 'resetOverTrain',
      why: "J_T2's axle counter was reset at 3.0 s with u1 on it, its track circuit lying clear: two failures at once",
    });
  });

  it('does not mark a reset with the track circuit honest, or before the lie', () => {
    expect(judge(records(false), [], collision('J_T2'))).toBeUndefined();
    expect(judge(records(true, 1_500), [], collision('J_T2'))).toBeUndefined();
  });
});

describe('bypassedAndStuck', () => {
  const runThrough: RailwayViolation = {
    invariant: 'noRunThrough',
    message: 'Train u1 ran through trailing points J_P1',
    time: 20_000,
    about: { trains: ['u1'], points: ['J_P1'] },
  };
  const records = (stuck: boolean, lie: RailwayFault): PlantRecord[] => [
    ...(stuck ? [begin(1_000, 1, { kind: 'pointsStuck', points: 'J_P1' })] : []),
    begin(1_000, 2, lie),
    hiding(4_000, 2),
  ];

  it('marks detection bypassed on points whose motor has stuck', () => {
    const bypassed = records(true, { kind: 'detectionBypassed', points: 'J_P1' });
    expect(judge(bypassed, [], runThrough)).toMatchObject({ limit: 'bypassedAndStuck' });
  });

  it('does not mark bypassed detection on working points, or stuck detection on stuck ones', () => {
    expect(
      judge(records(false, { kind: 'detectionBypassed', points: 'J_P1' }), [], runThrough),
    ).toBeUndefined();
    const stuck = records(true, { kind: 'detectionStuck', points: 'J_P1', position: 'normal' });
    expect(judge(stuck, [], runThrough)).toBeUndefined();
  });

  // J_P1's motor sticks at 1 s and its detection is bypassed from 1 s, showing the drop-out of a
  // throw. The bypass ends, and detection sticks reverse, hiding from then (T8's hunt, seed 807).
  const handover = (stuckAt: number): PlantRecord[] => {
    const bypass: RailwayFault = { kind: 'detectionBypassed', points: 'J_P1' };
    const stuck: RailwayFault = { kind: 'detectionStuck', points: 'J_P1', position: 'reverse' };
    return [
      begin(1_000, 1, { kind: 'pointsStuck', points: 'J_P1' }),
      begin(1_000, 2, bypass),
      { at: 3_000, type: 'fault', id: 2, phase: 'end', fault: bypass },
      begin(stuckAt, 3, stuck),
      hiding(stuckAt, 3),
    ];
  };

  it('marks stuck detection taking over from a bypass on stuck points (T8)', () => {
    expect(judge(handover(3_000), [], runThrough)).toMatchObject({
      limit: 'bypassedAndStuck',
      why: expect.stringContaining('then stuck reverse as the bypass ended') as unknown,
    });
  });

  it('does not mark stuck detection that began once the bypass had ended', () => {
    expect(judge(handover(3_500), [], runThrough)).toBeUndefined();
  });

  it('marks a bypass whose motor was stuck as it began, though freed before it hid (T8)', () => {
    // T8's last round: seed 3273 of chaos heavy, L_P1's motor freed 0.3 s before the bypass
    // reported it reverse, mid-throw. Here J_P1's motor is stuck from 0.5 s to 3.7 s, the bypass
    // begins at 1 s, and hides from 4 s.
    const bypass: RailwayFault = { kind: 'detectionBypassed', points: 'J_P1' };
    const stuck: RailwayFault = { kind: 'pointsStuck', points: 'J_P1' };
    const freed = (from: number, to: number): PlantRecord[] => [
      begin(from, 1, stuck),
      { at: to, type: 'fault', id: 1, phase: 'end', fault: stuck },
      begin(1_000, 2, bypass),
      hiding(4_000, 2),
    ];
    expect(judge(freed(500, 3_700), [], runThrough)).toMatchObject({ limit: 'bypassedAndStuck' });
    // Freed before the bypass began, it reported working points.
    expect(judge(freed(200, 900), [], runThrough)).toBeUndefined();
  });
});

describe('stuckMidThrow', () => {
  // J_P1 is thrown reverse at 1 s on a 5 s throw; its detection sticks at 4 s, hiding until the
  // points lie reverse at 6 s, and u1 is given authority across them at 5 s.
  const authority: RailwayViolation = {
    invariant: 'noUnsafeAuthority',
    message: "Train u1's cab shows authority to signal J_S1 across points J_P1, which are moving",
    time: 5_000,
    about: { trains: ['u1'], points: ['J_P1'], signals: ['J_S1'] },
  };
  const moving = (at: number): PlantRecord => ({
    at,
    type: 'pointsMoving',
    points: 'J_P1',
    to: 'reverse',
    throwMs: 5_000,
  });
  const lay = (at: number, position: 'normal' | 'reverse' = 'reverse'): PlantRecord => ({
    at,
    type: 'pointsDetected',
    points: 'J_P1',
    position,
  });
  const stuckAt = (position: 'normal' | 'reverse'): RailwayFault => ({
    kind: 'detectionStuck',
    points: 'J_P1',
    position,
  });
  const records = (
    lie: RailwayFault,
    { began = 4_000, arrives = true }: { began?: number; arrives?: boolean } = {},
  ): PlantRecord[] => [
    ...(began < 1_000 ? [begin(began, 1, lie), hiding(began, 1)] : []),
    moving(1_000),
    ...(began >= 1_000 ? [begin(began, 1, lie), hiding(began, 1)] : []),
    ...(arrives ? [lay(6_000), hiding(6_000, 1, false)] : []),
  ];

  it('marks detection stuck where the points are going, begun while they go there', () => {
    expect(judge(records(stuckAt('reverse')), [], authority)).toEqual({
      limit: 'stuckMidThrow',
      why: "points J_P1' detection stuck reverse 3.0 s into their throw there, so it read as working points would, 2.0 s early",
    });
  });

  it('does not mark it stuck before the throw, stuck where they came from, or on points that never got there', () => {
    expect(judge(records(stuckAt('reverse'), { began: 500 }), [], authority)).toBeUndefined();
    const from = records(stuckAt('normal'));
    expect(judge(from, [], authority)).toBeUndefined();
    const never = records(stuckAt('reverse'), { arrives: false });
    expect(judge(never, [], authority)).toBeUndefined();
  });
});

describe('insideBraking', () => {
  // At 20 m/s, braking at its emergency rate of 1.2 m/s², u1 needs 60 m over the 3 s the area
  // takes to know, and 167 m to stop: 227 m in all.
  const struck = (metres: number): PlantRecord[] => [
    placed(1_000, 'u1', ['J_T14'], 'down'),
    begin(
      2_000,
      1,
      { kind: 'obstruction', section: 'J_T1', offset: 200 },
      { approaching: [{ train: 'u1', metres, speed: 20, braking: 0.7, emergencyBraking: 1.2 }] },
    ),
    incident(20_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
  ];
  const v: RailwayViolation = {
    invariant: 'noCollision',
    message: 'The plant recorded train u1 striking the obstruction on J_T1',
    time: 20_000,
    about: { trains: ['u1'], sections: ['J_T1'] },
  };

  it('marks an obstruction inside the distance the train needed to stop', () => {
    expect(judge(struck(226), [], v)).toEqual({
      limit: 'insideBraking',
      why: 'the obstruction on J_T1 appeared 226 m ahead of u1 at 20.0 m/s, inside the 227 m it needed to stop at its emergency rate once the area could know',
    });
  });

  it('does not mark one further than the train needed to stop, or one it was not heading for', () => {
    expect(judge(struck(228), [], v)).toBeUndefined();
    const other = { ...v, about: { trains: ['u2'], sections: ['J_T1'] } };
    expect(judge(struck(100), [], other)).toBeUndefined();
  });
});

describe('areaAway (T8)', () => {
  // Seed 762 of heavy, shrunk: the junction waited 10 s on an append whose reply was lost, from
  // 570.4 s until it started again at 580.2 s, and an obstruction fell 246 m ahead of u2 at
  // 20 m/s 3 s into that, 19 m further than it needed to stop had the area been there to know.
  const struck = (metres: number): PlantRecord[] => [
    placed(1_000, 'u2', ['J_T14'], 'down'),
    begin(
      5_000,
      1,
      { kind: 'obstruction', section: 'J_T1', offset: 200 },
      { approaching: [{ train: 'u2', metres, speed: 20, braking: 0.7, emergencyBraking: 1.2 }] },
    ),
    incident(18_000, { kind: 'obstructionStruck', train: 'u2', section: 'J_T1', fault: 1 }),
  ];
  const lost: HistoryEntry = {
    kind: 'db',
    time: 2_000,
    node: 'node-1',
    op: 'journal.append',
    target: `${junction}@1+1`,
    applied: true,
    ok: true,
    reply: 'lost',
  };
  const back = (at: number): Append => inJunction(at, { type: 'started' });
  const v: RailwayViolation = {
    invariant: 'noCollision',
    message: 'The plant recorded train u2 striking the obstruction on J_T1',
    time: 18_000,
    about: { trains: ['u2'], sections: ['J_T1'] },
  };
  const at = (metres: number, appends: Append[], extra: HistoryEntry[] = [lost]) =>
    limitsOf(layout, history({ records: struck(metres), appends, extra }), { noticeMs })(v);

  it('marks an obstruction a train was inside its braking of once the area was back to know', () => {
    // Back at 12 s, it knows by 15 s, 10 s on: 200 m at 20 m/s, and 167 m to stop.
    expect(at(360, [back(12_000)])).toEqual({
      limit: 'areaAway',
      why: 'the obstruction on J_T1 appeared 360 m ahead of u2 at 20.0 m/s while area junction was away, until 12.0 s, inside what it needed to stop once the area could know',
    });
  });

  it('does not mark one further off than that, or one with the area there throughout', () => {
    expect(at(370, [back(12_000)])).toBeUndefined();
    // Not away: insideBraking judges it, from the 3 s the area takes to know, and 360 m is room.
    expect(at(360, [], [])).toBeUndefined();
    // Back before the obstruction fell.
    expect(at(360, [back(4_000)])).toBeUndefined();
  });
});

describe('areaAway: points stuck while it was away (T8)', () => {
  // T8's last round: seed 3019 of heavy, J_P2's motor stuck normal and its detection stuck reverse
  // with the junction's node killed; the junction came back and trusted J_P2 detected where it had
  // thrown it. Here J_P1's motor sticks at 1 s and its detection sticks reverse at 2 s.
  const runThrough: RailwayViolation = {
    invariant: 'noRunThrough',
    message: 'Train u1 ran through trailing points J_P1',
    time: 20_000,
    about: { trains: ['u1'], points: ['J_P1'] },
  };
  const records = (motor = true): PlantRecord[] => [
    ...(motor ? [begin(1_000, 1, { kind: 'pointsStuck', points: 'J_P1' })] : []),
    begin(2_000, 2, { kind: 'detectionStuck', points: 'J_P1', position: 'reverse' }),
    hiding(2_000, 2),
  ];
  const back = (at: number): Append => inJunction(at, { type: 'started' });

  it('marks detection stuck on stuck points before the area came back', () => {
    expect(judge(records(), [back(5_000)], runThrough)).toEqual({
      limit: 'areaAway',
      why: "points J_P1' detection stuck reverse while their motor was stuck, before area junction came back at 5.0 s and trusted them detected where it had thrown them",
    });
  });

  it('does not mark it with the area there throughout, back before, or the motor working', () => {
    expect(judge(records(), [], runThrough)).toBeUndefined();
    expect(judge(records(), [back(1_500)], runThrough)).toBeUndefined();
    expect(judge(records(false), [back(5_000)], runThrough)).toBeUndefined();
  });
});

describe('stopUnheard (T8)', () => {
  // Seed 897 of heavy, shrunk: u1's radio was cut 29 s before an obstruction appeared 114 m ahead
  // of it at 13 m/s, room enough to stop, and stayed cut until after it struck it.
  const struck = (cuts: PlantRecord[]): PlantRecord[] => [
    placed(1_000, 'u1', ['J_T14'], 'down'),
    ...cuts,
    begin(
      30_000,
      1,
      { kind: 'obstruction', section: 'J_T1', offset: 200 },
      {
        approaching: [{ train: 'u1', metres: 114, speed: 13, braking: 0.7, emergencyBraking: 1.2 }],
      },
    ),
    incident(44_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
  ];
  const v: RailwayViolation = {
    invariant: 'noCollision',
    message: 'The plant recorded train u1 striking the obstruction on J_T1',
    time: 44_000,
    about: { trains: ['u1'], sections: ['J_T1'] },
  };

  it('marks an obstruction struck by a train that heard nothing from its appearing on', () => {
    expect(judge(struck([radioCut(1_200, 'u1')]), [], v)).toEqual({
      limit: 'stopUnheard',
      why: "the obstruction on J_T1 appeared ahead of u1, which couldn't hear the area from then until it struck it",
    });
  });

  it('does not mark one struck by a train heard at any time in between, or one it never heard', () => {
    // The radio back before the strike: a stop could have reached it. Or cut only after the
    // obstruction appeared, with time for a stop before.
    expect(
      judge(struck([radioCut(1_200, 'u1'), radioCut(40_000, 'u1', false)]), [], v),
    ).toBeUndefined();
    expect(judge(struck([radioCut(31_000, 'u1')]), [], v)).toBeUndefined();
    // Heard throughout: the area had every chance.
    expect(judge(struck([]), [], v)).toBeUndefined();
  });

  it('marks one a lie hid until it ended, with the train unheard from then on', () => {
    // Milestone 7's T1: seeds 709 of chaos heavy and 487 of heavy on Little Railway.
    const lie: RailwayFault = { kind: 'trackCircuitClear', section: 'J_T1' };
    const hid = (falls: number, cuts: PlantRecord[]): PlantRecord[] =>
      [
        placed(1_000, 'u1', ['J_T14'], 'down'),
        begin(5_000, 2, lie),
        begin(falls, 1, { kind: 'obstruction', section: 'J_T1', offset: 200 }, { approaching: [] }),
        hiding(falls, 2),
        { at: 40_000, type: 'fault', id: 2, phase: 'end', fault: lie },
        hiding(40_000, 2, false),
        ...cuts,
        entered(42_000, 'u1', 'J_T1', 'down'),
        incident(44_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
      ].sort((a, b) => a.at - b.at) as PlantRecord[];
    const shownAt = (time: number) => [
      indicated(500, clearAt('J_T1')),
      indicated(time, { kind: 'section', id: 'J_T1', occupied: true }),
    ];
    const seen = shownAt(40_000);
    expect(judge(hid(10_000, [radioCut(35_000, 'u1')]), seen, v)).toMatchObject({
      limit: 'stopUnheard',
      why: expect.stringContaining('a lie hid the obstruction on J_T1 until it ended') as unknown,
    });
    // Heard at any time once it showed.
    const back = [radioCut(35_000, 'u1'), radioCut(41_000, 'u1', false)];
    expect(judge(hid(10_000, back), seen, v)?.limit).not.toBe('stopUnheard');
    expect(judge(hid(10_000, [radioCut(41_000, 'u1')]), seen, v)?.limit).not.toBe('stopUnheard');
    // Seen before the lie ended: the area had known, and could have stopped it.
    const early = judge(hid(10_000, [radioCut(35_000, 'u1')]), shownAt(20_000), v);
    expect(early?.limit).not.toBe('stopUnheard');
  });

  it('marks one ahead of a train unheard until it had run into its section', () => {
    // Milestone 7's T1: seed 756 of heavy on Little Railway, heard again before it struck.
    const into = (heardAt: number): PlantRecord[] =>
      [
        ...struck([radioCut(1_200, 'u1'), radioCut(heardAt, 'u1', false)]),
        entered(38_000, 'u1', 'J_T1', 'down'),
      ].sort((a, b) => a.at - b.at);
    expect(judge(into(40_000), [], v)).toMatchObject({
      limit: 'stopUnheard',
      why: expect.stringContaining('until it had run into that section') as unknown,
    });
    // Heard before it ran in: a stop could have reached it.
    expect(judge(into(37_000), [], v)).toBeUndefined();
  });

  describe('a stop lost (T8)', () => {
    // T8's last round: seed 1162 of heavy, u2's stop journaled 6 ms after the obstruction fell on
    // T_T16, and reaching it 22 s later under a 59% radio loss. Here the junction stops u1 0.1 s
    // after the obstruction appears, 114 m ahead at 13 m/s, which stops in 70 m, under a loss.
    const loss = begin(1_200, 2, { kind: 'radioLoss', train: 0, loss: 0.6 }, { train: 'u1' });
    const stopped = (at: number): Append[] => [
      inJunction(1_000, { type: 'trainRegistered', train: 'u1', berth: 'J_S1' }),
      inJunction(at, {
        type: 'emergencyStopped',
        train: 'u1',
        version: 3,
        at: { section: 'J_T14', direction: 'down' },
        cause: { section: 'J_T1', why: 'occupied' },
      }),
    ];
    const train = (
      at: number,
      message: Readonly<Record<string, string | number>>,
    ): HistoryEntry => ({
      kind: 'event',
      time: at,
      node: 'node-1',
      inc: 0,
      event: { type: 'delivered', at, path: '/system/sharding/train/0/u1', id: at, message },
    });
    const running = train(1_000, { type: 'odometry', train: 'u1', at: 1_000, speed: 13 });
    const stop = (at: number) => train(at, { type: 'emergencyStop', train: 'u1' });
    const lost = (cuts: PlantRecord[], appends: Append[], extra: HistoryEntry[]) =>
      limitsOf(layout, history({ records: struck(cuts), appends, extra }), { noticeMs })(v);

    it('marks one the area stopped the train for in time, its stop reaching it too late or never', () => {
      expect(lost([loss], stopped(30_100), [running])).toEqual({
        limit: 'stopUnheard',
        why: 'area junction stopped u1 for the obstruction on J_T1 in time, but under a radio fault none reached it to stop short of it',
      });
      // 8 s on, it has run 104 m, 10 m short: too late.
      expect(lost([loss], stopped(30_100), [running, stop(38_000)])).toMatchObject({
        limit: 'stopUnheard',
        why: expect.stringContaining('the first reached it at 38.0 s, too late') as unknown,
      });
    });

    it('does not mark one whose stop reached it in time, or stopped late, or with no radio fault', () => {
      // 1 s on, 101 m short: room to stop.
      expect(lost([loss], stopped(30_100), [running, stop(31_000)])).toBeUndefined();
      expect(lost([loss], stopped(34_000), [running])).toBeUndefined();
      expect(lost([], stopped(30_100), [running])).toBeUndefined();
    });
  });
});

describe('alreadyOccupied (milestone 5, T6)', () => {
  // J_T1 already read occupied with u1's head in it, 300 m short of the obstruction: further than
  // the 227 m it needed, but the area saw nothing new. Or u1 in J_T14, the section before.
  const ahead = (headIn: boolean): PlantRecord[] => [
    headIn ? placed(1_000, 'u1', ['J_T1'], 'up') : placed(1_000, 'u1', ['J_T14'], 'down'),
    begin(
      2_000,
      1,
      { kind: 'obstruction', section: 'J_T1', offset: 350 },
      {
        approaching: [
          {
            train: 'u1',
            metres: 300,
            speed: 20,
            braking: 0.7,
            emergencyBraking: 1.2,
            ...(headIn ? { headIn: true as const } : {}),
          },
        ],
      },
    ),
    incident(20_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
  ];
  const end = (at: number): PlantRecord => ({
    at,
    type: 'fault',
    id: 1,
    phase: 'end',
    fault: { kind: 'obstruction', section: 'J_T1', offset: 350 },
  });
  /** An obstruction on J_T1 from 2 s, and u1 placed into J_T1 at `at`. */
  const placedOnto = (at: number, more: PlantRecord[] = []): PlantRecord[] => [
    begin(2_000, 1, { kind: 'obstruction', section: 'J_T1', offset: 350 }, { approaching: [] }),
    ...more,
    placed(at, 'u1', ['J_T1'], 'up'),
    incident(at + 10_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
  ];
  const v = (time: number): RailwayViolation => ({
    invariant: 'noCollision',
    message: 'The plant recorded train u1 striking the obstruction on J_T1',
    time,
    about: { trains: ['u1'], sections: ['J_T1'] },
  });

  it('marks one that appeared ahead of a train in the section its head was already in', () => {
    expect(judge(ahead(true), [], v(20_000))).toEqual({
      limit: 'alreadyOccupied',
      why: 'the obstruction on J_T1 appeared ahead of u1 in the section its head was already in, which read occupied by u1 itself',
    });
  });

  it('marks one that lay in the section a train was placed into as it entered the railway', () => {
    expect(judge(placedOnto(5_000), [], v(15_000))).toEqual({
      limit: 'alreadyOccupied',
      why: 'u1 was placed on the railway into J_T1, where the obstruction already lay',
    });
  });

  it('marks one a train ran into before the area could know, which read as its own occupation', () => {
    // u1 runs into J_T1 2.2 s after the obstruction falls there, inside the 3 s the area needs.
    const into = (at: number): PlantRecord[] => [
      placed(1_000, 'u1', ['J_T14'], 'down'),
      begin(2_000, 1, { kind: 'obstruction', section: 'J_T1', offset: 350 }, { approaching: [] }),
      entered(at, 'u1', 'J_T1', 'down'),
      incident(at + 10_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
    ];
    expect(judge(into(4_200), [], v(14_200))).toEqual({
      limit: 'alreadyOccupied',
      why: 'u1 ran into J_T1 2.2 s after the obstruction appeared there, before the area could know, so the section read occupied by u1 itself',
    });
    // 3.1 s after, the area could have known.
    expect(judge(into(5_100), [], v(15_100))).toBeUndefined();
  });

  it('marks one that fell on a section a train stood on from before it to the strike (T8)', () => {
    // Contract lies seed 515: an obstruction fell behind u1 in a platform, which changed ends and
    // struck it, the section reading occupied by u1 throughout.
    const behind = (enters: number): PlantRecord[] => [
      placed(1_000, 'u1', enters < 2_000 ? ['J_T1'] : ['J_T14'], enters < 2_000 ? 'up' : 'down'),
      begin(2_000, 1, { kind: 'obstruction', section: 'J_T1', offset: 350 }, { approaching: [] }),
      ...(enters < 2_000 ? [] : [entered(enters, 'u1', 'J_T1', 'down')]),
      incident(20_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
    ];
    expect(judge(behind(1_000), [], v(20_000))).toEqual({
      limit: 'alreadyOccupied',
      why: 'u1 stood or ran on J_T1 from before the obstruction appeared there to the strike, so the section read occupied by u1 itself throughout',
    });
    // Come onto it 10 s after: the area could have known.
    expect(judge(behind(12_000), [], v(20_000))).toBeUndefined();
  });

  it('marks one a train was short of by less than its report may be out by, then ran into (T8)', () => {
    // Contract heavy seed 371, shrunk: an obstruction fell 46 m into T_T6 as u2, at 2.6 m/s, was
    // 12.2 m short of it, inside the 17.2 m the area allows: the reach of any report from u2 covers
    // T_T6, so its going occupied read as u2's head, and u2 ran into it 3.1 s later. Here J_T1,
    // the obstruction 50 m in from its nearer end.
    const short = (metres: number, enters = true): PlantRecord[] => [
      placed(1_000, 'u1', ['J_T14'], 'down'),
      begin(
        2_000,
        1,
        { kind: 'obstruction', section: 'J_T1', offset: 350 },
        { approaching: [{ train: 'u1', metres, speed: 2.6, braking: 0.7, emergencyBraking: 1.2 }] },
      ),
      ...(enters ? [entered(5_100, 'u1', 'J_T1', 'down')] : []),
      incident(20_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
    ];
    expect(judge(short(62.2), [], v(20_000))).toEqual({
      limit: 'alreadyOccupied',
      why: 'the obstruction on J_T1 appeared as u1 was 12.2 m short of it, inside the 17.2 m the area allows its report to be out by, so the section read occupied by u1 itself',
    });
    // As far short as that allows, with the train's acceleration in it (seed 371, shrunk again).
    expect(judge(short(67), [], v(20_000))).toMatchObject({ limit: 'alreadyOccupied' });
    // Further short than that: the area could tell it from u1. Or u1 never ran into the section.
    expect(judge(short(67.5), [], v(20_000))).toBeUndefined();
    expect(judge(short(62.2, false), [], v(20_000))).toBeUndefined();
    // Nor on a section with an axle counter, which would count u1's axles in: J_T2.
    const counted = short(62.2).map((r) =>
      r.type === 'fault' && r.fault.kind === 'obstruction'
        ? { ...r, fault: { ...r.fault, section: 'J_T2', offset: 50 } }
        : r.type === 'trainEntered'
          ? { ...r, section: 'J_T2' }
          : r.type === 'incident'
            ? { ...r, section: 'J_T2' }
            : r,
    ) as PlantRecord[];
    const onJ_T2 = { ...v(20_000), about: { trains: ['u1'], sections: ['J_T2'] } };
    expect(judge(counted, [], onJ_T2)).toBeUndefined();
  });

  it('measures how short a train was from the end it came in by (T8)', () => {
    // Chaos heavy seed 612: an obstruction 12 m from T_T6's first end, and u2 coming in by the
    // other, 88 m from it. Here u1 runs up into J_T1, the obstruction 350 m in from its first end.
    const up = (metres: number): PlantRecord[] => [
      placed(1_000, 'u1', ['J_T14'], 'down'),
      begin(
        2_000,
        1,
        { kind: 'obstruction', section: 'J_T1', offset: 350 },
        { approaching: [{ train: 'u1', metres, speed: 2.6, braking: 0.7, emergencyBraking: 1.2 }] },
      ),
      entered(5_100, 'u1', 'J_T1', 'up'),
      incident(20_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
    ];
    expect(judge(up(362.2), [], v(20_000))).toMatchObject({ limit: 'alreadyOccupied' });
    // 62.2 m from it is 287.8 m inside J_T1 already, not 12.2 m short of its other end.
    expect(judge(up(62.2), [], v(20_000))).toBeUndefined();
  });

  it('allows what the reach of the last report the area heard left ahead of the train (T8)', () => {
    // Chaos heavy seed 612: u2's radio lost 65% of what it sent, so the terminus had last heard it
    // 4.6 s before the obstruction, standing 20 m short of T_T6. Its reach by then, with 2 s for
    // the clocks, was 31.8 m, and T_T6's going occupied read as u2's head. Here u1, last heard at
    // 2 s standing, sets off at 8 s at 2 m/s, and is 40 m short of J_T1 as it's obstructed at 10 s.
    const records: PlantRecord[] = [
      placed(1_000, 'u1', ['J_T14'], 'down'),
      begin(
        10_000,
        1,
        { kind: 'obstruction', section: 'J_T1', offset: 350 },
        {
          approaching: [{ train: 'u1', metres: 90, speed: 2, braking: 0.7, emergencyBraking: 1.2 }],
        },
      ),
      entered(25_000, 'u1', 'J_T1', 'down'),
      incident(40_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T1', fault: 1 }),
    ];
    const heard = (time: number, speed: number): HistoryEntry => ({
      kind: 'event',
      time,
      node: 'node-1',
      inc: 0,
      event: {
        type: 'delivered',
        at: time,
        path: '/system/sharding/area/5/junction',
        id: time,
        message: { type: 'report', train: 'u1', sentAt: time, speed },
      },
    });
    const odometry = (at: number, speed: number): HistoryEntry => ({
      kind: 'event',
      time: at,
      node: 'node-1',
      inc: 0,
      event: {
        type: 'delivered',
        at,
        path: '/system/sharding/train/0/u1',
        id: at,
        message: { type: 'odometry', train: 'u1', at, speed },
      },
    });
    const cab = [odometry(1_000, 0), odometry(8_000, 2)];
    const struck = { ...v(40_000) };
    const judged = (extra: HistoryEntry[]) =>
      limitsOf(layout, history({ records, extra }), { noticeMs })(struck);
    // Its reach of 10 s, 60 m, less the 4 m it ran, leaves 56 m: 40 m short is inside it.
    expect(judged([spawnedAt(500), heard(2_000, 0), ...cab])).toMatchObject({
      limit: 'alreadyOccupied',
      why: expect.stringContaining('40.0 m short of it, inside the 56.0 m') as unknown,
    });
    // Heard again at 9 s, running: its reach of 3 s, 20.5 m, less the 2 m it ran, is 18.5 m.
    expect(judged([spawnedAt(500), heard(2_000, 0), heard(9_000, 2), ...cab])).toBeUndefined();
    // Nor a report from before the area last started, which it never heard.
    expect(judged([heard(2_000, 0), spawnedAt(5_000), ...cab])).toBeUndefined();
  });

  it('does not mark one ahead of a train in the section before, one that had gone, or another train', () => {
    expect(judge(ahead(false), [], v(20_000))).toBeUndefined();
    expect(judge(placedOnto(5_000, [end(4_000)]), [], v(15_000))).toBeUndefined();
    const other = { ...v(20_000), about: { trains: ['u2'], sections: ['J_T1'] } };
    expect(judge(ahead(true), [], other)).toBeUndefined();
  });
});

describe('lateBraking, into an obstruction (T8)', () => {
  // Chaos heavy seed 817: u1, braking late, overran J_S2 into J_T5, where an obstruction lay, and
  // struck it once given authority on through it.
  const bound = Math.floor(shortestOverlap(layout));
  const into = (overrunAt: number, fallsAt = 1_000): PlantRecord[] => [
    placed(100, 'u1', ['J_T4'], 'up'),
    lateBraking(200, 'begin', 9, 'u1', bound, 0.5),
    begin(fallsAt, 1, { kind: 'obstruction', section: 'J_T5', offset: 169 }, { approaching: [] }),
    incident(overrunAt, {
      kind: 'authorityOverrun',
      train: 'u1',
      display: { end: { signal: 'J_S2' } },
    }),
    entered(5_000, 'u1', 'J_T5', 'up'),
    incident(20_000, { kind: 'obstructionStruck', train: 'u1', section: 'J_T5', fault: 1 }),
  ];
  const struck: RailwayViolation = {
    invariant: 'noCollision',
    message: 'The plant recorded train u1 striking the obstruction on J_T5',
    time: 20_000,
    about: { trains: ['u1'], sections: ['J_T5'] },
  };

  it('marks a strike in the section a train braking late overran into, where it already lay', () => {
    expect(judge(into(5_000), [], struck)).toEqual({
      limit: 'lateBraking',
      why: `the train was braking late, needing up to ${String(bound)} m more to stop, inside the shortest overlap of ${String(bound)} m: a fault of the train's own, and overran into J_T5, where an obstruction lay`,
    });
  });

  it('does not mark one it entered other than by its overrun, or another train', () => {
    expect(judge(into(8_000), [], struck)).toBeUndefined();
    const other = { ...struck, about: { trains: ['u2'], sections: ['J_T5'] } };
    expect(judge(into(5_000), [], other)).toBeUndefined();
  });
});

describe('onMovingPoints', () => {
  // J_P1 lies on J_T3. Thrown at 2 s, it moves for 4 s.
  const moving: RailwayViolation = {
    invariant: 'noPointsUnderTrain',
    message: 'Points J_P1 are moving with J_T3 occupied',
    time: 3_000,
    about: { points: ['J_P1'], sections: ['J_T3'], trains: [] },
  };
  const records = (fallsAt: number): PlantRecord[] => [
    { at: 2_000, type: 'pointsMoving', points: 'J_P1', to: 'reverse', throwMs: 4_000 },
    begin(fallsAt, 1, { kind: 'obstruction', section: 'J_T3', offset: 50 }, { approaching: [] }),
  ];

  it('marks an obstruction that appeared on points already moving', () => {
    expect(judge(records(3_000), [], moving)).toEqual({
      limit: 'onMovingPoints',
      why: 'the obstruction on J_T3 appeared after points J_P1 had begun to move: no interlocking stops a throw under way',
    });
  });

  it('does not mark one that was there before the throw, or points moving under a train', () => {
    expect(judge(records(1_000), [], moving)).toBeUndefined();
    const underTrain = { ...moving, about: { ...moving.about, trains: ['u1'] } };
    expect(judge(records(3_000), [], underTrain)).toBeUndefined();
  });
});
