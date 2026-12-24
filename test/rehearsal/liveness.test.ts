// Milestone 4, T5: the liveness invariants, on hand-written histories of the demo network. The
// railway must get moving again once the faults end: `timetableRecovers` finds it standing still
// for longer than its time allows, with trains on it or due, and marks a train stranded where no
// approach reaches as expected (decision 0011); `noRoutesLeftLocked` finds a route, an overlap or
// a train's lock left held at the end for no working still running. `withinMs` is measured from a
// run of the rush with no faults. Milestone 5, T4: a standstill while an area still suspects a
// section it suspected before the faults ended is expected (decision 0023). T5: so is one while
// an area holds points out of correspondence as it did before they ended (decision 0010).
import type { History, HistoryEntry } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import { dispatcherStreamId, type DispatcherEvent } from '../../src/dispatcher/index.js';
import { areaModel, areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import type { PlantRecord } from '../../src/plant/index.js';
import {
  LONGEST_STILL_MS,
  longestStill,
  noRoutesLeftLocked,
  progressPoints,
  railwayScenario,
  RECOVERY_MS,
  timetableRecovers,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import {
  entered,
  gone,
  history,
  incident,
  occupancy,
  placed,
  railwayFault,
  vanishes,
  UNUSED,
  type Append,
} from './histories.js';

const trip = timetable('one-trip');
const { layout } = trip;
const recovers = timetableRecovers(layout, trip);

const changedEnds = (at: number, train: string, head: string): PlantRecord => ({
  at,
  type: 'endsChanged',
  train,
  head,
  direction: 'down',
});
/** A record of nothing that moves the timetable on, so the run lasts until `at`. */
const until = (at: number): PlantRecord => occupancy(at, 'J_T1', false);
/** A fault's end, at a time. */
const healed = (time: number): HistoryEntry => ({
  kind: 'fault',
  time,
  index: 0,
  phase: 'end',
  fault: { at: time - 1_000, kill: 'node-1', restartAfterMs: 1_000 },
});

// u1's trip: placed at the junction's edge, calls at L_S3 on the loop, changes ends at T_S3 in
// the terminus, and leaves the way it came.
const trip1 = [
  placed(5_000, 'u1', ['J_T1'], 'up'),
  entered(100_000, 'u1', 'L_T5', 'up'),
  changedEnds(300_000, 'u1', 'T_T5'),
  gone(600_000, 'u1', 'J_J7'),
];

describe('timetableRecovers', () => {
  it("lists each train's calls, then where its last working ends", () => {
    expect(progressPoints(trip).get('u1')).toEqual([
      {
        headcode: '1T01',
        signal: 'L_S3',
        step: { section: 'L_T5', direction: 'up' },
        leaves: false,
      },
      {
        headcode: '1T01',
        signal: 'T_S3',
        step: { section: 'T_T5', direction: 'down' },
        leaves: false,
      },
      {
        headcode: '2W01',
        signal: null,
        step: { section: 'J_T16', direction: 'down' },
        leaves: true,
      },
    ]);
  });

  it('passes a train that calls and leaves in time, and an empty railway after it', () => {
    expect(
      recovers.check(history({ records: [...trip1, until(1_200_000)], extra: UNUSED })),
    ).toEqual([]);
  });

  it('finds a train that never moves again', () => {
    const records = [...trip1.slice(0, 2), until(1_200_000)];
    expect(recovers.check(history({ records }))).toEqual([
      {
        invariant: 'timetableRecovers',
        message: `The railway stood still from 100.0 s to 520.0 s, 420.0 s after a train last moved the timetable on: u1 on it reached no call and didn't leave`,
        time: 520_000,
        about: { trains: ['u1'], sections: ['L_T5'] },
      },
    ]);
  });

  it('judges from when the faults end, never while they last', () => {
    const records = [...trip1.slice(0, 2), until(1_200_000)];
    const found = recovers.check(history({ records, extra: [healed(400_000)] }));
    expect(found.map((v) => [v.time, v.message])).toEqual([
      [
        820_000,
        `The railway stood still from 400.0 s to 820.0 s, 420.0 s after the faults ended: u1 on it reached no call and didn't leave`,
      ],
    ]);
  });

  it('marks a standstill as expected while a suspicion from before the faults ended lasts (milestone 5, T4)', () => {
    // A train vanished from L_T4 as the faults lasted, so the single line can't trust it clear,
    // and nothing but a signaller examining the line can clear it (decision 0023).
    const single = areaStreamId(layout, 'single');
    const suspect: Append = {
      time: 300_000,
      stream: single,
      events: vanishes('L_T4'),
    };
    const cleared = (time: number): Append => ({
      time,
      stream: single,
      events: [{ type: 'suspicionCleared', section: 'L_T4', why: 'sequence' }],
    });
    const lie = railwayFault(290_000, 'begin', 1, { kind: 'trackCircuitClear', section: 'L_T4' });
    const records = [...trip1.slice(0, 2), lie, until(1_200_000)];
    const judged = (appends: Append[]) =>
      recovers.check(history({ records, appends, extra: [healed(400_000)] }));
    const found = judged([suspect]);
    expect(found).toHaveLength(1);
    expect(found[0]?.expected).toBe(
      'L_T4 (since 300.0 s) was still suspect from before the faults ended, which only a signaller examining the line could clear (decision 0023)',
    );
    // Cleared before the standstill was judged, it's a violation, as is one suspected only after.
    expect(judged([suspect, cleared(500_000)])[0]?.expected).toBeUndefined();
    expect(judged([{ ...suspect, time: 450_000 }])[0]?.expected).toBeUndefined();
  });

  it('counts a suspicion an area away as the faults ended had within its cycle of coming back (T8)', () => {
    // T8's last round: seed 2621 of chaos all, the terminus back 1 s after a kill ended, and
    // finding a failed track circuit's clearing with nothing to explain it. Here the single line's
    // node is killed at 390 s, the faults end at 400 s, and it starts again at 401 s.
    const single = areaStreamId(layout, 'single');
    const started = (time: number): Append => ({
      time,
      stream: single,
      events: [{ type: 'started' }],
    });
    const suspect = (time: number): Append => ({
      time,
      stream: single,
      events: vanishes('L_T4'),
    });
    const killed: HistoryEntry = {
      kind: 'stop',
      time: 390_000,
      node: 'node-1',
      inc: 0,
      why: 'killed',
    };
    const failed = (at: number, phase: 'begin' | 'end') =>
      railwayFault(at, phase, 1, { kind: 'trackCircuitFailed', section: 'L_T4' });
    const records = [
      ...trip1.slice(0, 2),
      failed(300_000, 'begin'),
      failed(399_000, 'end'),
      until(1_200_000),
    ];
    // With the kill in time order among the area's appends, as Rehearsal writes it.
    const inOrder = (h: History): History => {
      const [run, ...rest] = h;
      const journal = rest.filter((e) => e.kind === 'journal');
      const timed = rest.filter((e) => e.kind !== 'journal').sort((a, b) => a.time - b.time);
      return [run as HistoryEntry, ...timed, ...journal];
    };
    const judged = (at: number) =>
      recovers.check(
        inOrder(
          history({
            records,
            appends: [started(100), started(401_000), suspect(at)],
            extra: [killed, healed(400_000)],
          }),
        ),
      )[0]?.expected;
    expect(judged(401_200)).toContain('L_T4 (since 401.2 s) was still suspect');
    // Once its cycle had passed, it heard what the faults left: a suspicion of its own since.
    expect(judged(401_600)).toBeUndefined();
  });

  it('marks a standstill as expected while points stay out of correspondence from before the faults ended (milestone 5, T5)', () => {
    // L_P3, last thrown normal, is detected reverse as the faults last, so the single line holds
    // it out of correspondence until it's thrown again, which only a signaller could prove.
    const single = areaStreamId(layout, 'single');
    const at = (time: number, detected: 'normal' | 'reverse'): Append => ({
      time,
      stream: single,
      events: [{ type: 'indicated', values: [{ kind: 'points', id: 'L_P3', detected }] }],
    });
    const started: Append = {
      time: 0,
      stream: single,
      events: [{ type: 'started', correspondence: true }],
    };
    const stuck = railwayFault(290_000, 'begin', 1, {
      kind: 'detectionStuck',
      points: 'L_P3',
      position: 'reverse',
    });
    const records = [...trip1.slice(0, 2), stuck, until(1_200_000)];
    const judged = (appends: Append[]) =>
      recovers.check(history({ records, appends, extra: [healed(400_000)] }));
    const found = judged([started, at(100_000, 'normal'), at(300_000, 'reverse')]);
    expect(found).toHaveLength(1);
    expect(found[0]?.expected).toBe(
      'points L_P3 (since 300.0 s) were still out of correspondence from before the faults ended, which only a signaller swinging them could prove (decision 0010)',
    );
    // Lost only once the faults had ended, it's a violation; and so on a journal from before T5.
    expect(
      judged([started, at(100_000, 'normal'), at(450_000, 'reverse')])[0]?.expected,
    ).toBeUndefined();
    const old = { ...started, events: [{ type: 'started' as const }] };
    expect(
      judged([old, at(100_000, 'normal'), at(300_000, 'reverse')])[0]?.expected,
    ).toBeUndefined();
  });

  it('marks a standstill as expected while a train stands under a stop for the section it is in, from before the faults ended (milestone 5, T6)', () => {
    // u1 stands in L_T5, under an emergency stop for L_T5 itself, which reads occupied by u1
    // whatever else is in it, so nothing but a signaller can lift it (decision 0025).
    const single = areaStreamId(layout, 'single');
    const stop = (time: number, section: string): Append => ({
      time,
      stream: single,
      events: [
        { type: 'trainRegistered', train: 'u1', berth: 'L_S3' },
        {
          type: 'emergencyStopped',
          train: 'u1',
          version: 2,
          at: { section: 'L_T5', direction: 'up' },
          cause: { section, why: 'occupied' },
        },
      ],
    });
    const lifted: Append = {
      time: 500_000,
      stream: single,
      events: [{ type: 'emergencyLifted', train: 'u1', version: 3 }],
    };
    const fell = railwayFault(290_000, 'begin', 1, {
      kind: 'obstruction',
      section: 'L_T5',
      offset: 100,
    });
    const records = [...trip1.slice(0, 2), fell, until(1_200_000)];
    const judged = (appends: Append[]) =>
      recovers.check(history({ records, appends, extra: [healed(400_000)] }));
    const found = judged([stop(300_000, 'L_T5')]);
    expect(found).toHaveLength(1);
    expect(found[0]?.expected).toBe(
      'u1 (L_T5, since 300.0 s) stood under an emergency stop from before the faults ended, for the section it stands in, which only a signaller examining the line could lift (decision 0025)',
    );
    // A stop for a section ahead, one lifted before the standstill was judged, and one put in
    // place only after the faults ended, are violations.
    expect(judged([stop(300_000, 'L_T4')])[0]?.expected).toBeUndefined();
    expect(judged([stop(300_000, 'L_T5'), lifted])[0]?.expected).toBeUndefined();
    expect(judged([stop(450_000, 'L_T5')])[0]?.expected).toBeUndefined();
  });

  it('marks a standstill as expected while a train the plant stopped for good stands (milestone 5, T6)', () => {
    // An obstruction fell under u1 standing in L_T5, which the plant stops it at for good. Whether
    // it should have struck is noCollision's to judge.
    const struck = (train: string) =>
      incident(300_000, { kind: 'obstructionStruck', train, section: 'L_T5', fault: 1 });
    const judged = (records: PlantRecord[]) =>
      recovers.check(history({ records, extra: [healed(400_000)] }));
    const found = judged([...trip1.slice(0, 2), struck('u1'), until(1_200_000)]);
    expect(found[0]?.expected).toBe(
      'u1 stands where the plant stopped it for good, struck or derailed, which the safety invariants judge',
    );
    // One struck that isn't on the railway standing still is no reason.
    expect(
      judged([...trip1.slice(0, 2), struck('u9'), until(1_200_000)])[0]?.expected,
    ).toBeUndefined();
  });

  it('marks a train stranded where no approach reaches as expected', () => {
    const approaches = new Set(
      layout.areas.flatMap((a) =>
        [...areaModel(layout, a.id).approaches.values()].flatMap((ap) =>
          ap.steps.map((s) => `${s.section}|${s.direction}`),
        ),
      ),
    );
    // On the way to L_S3, short of its approach: the loop's first section after the single line.
    const path = trip.workings.get('1T01')?.path ?? [];
    const stranded = path.find((s) => !approaches.has(`${s.section}|${s.direction}`));
    expect(stranded).toBeDefined();
    const at = stranded ?? { section: '', direction: 'up' as const };
    // Its radio was cut on the way, so its authority lapsed there.
    const cut = railwayFault(40_000, 'begin', 1, { kind: 'radioCut', train: 0 }, 'u1');
    const records = [trip1[0] as PlantRecord, cut, entered(50_000, 'u1', at.section, at.direction)];
    const lapsed: Append = {
      time: 100_000,
      stream: areaStreamId(layout, 'junction'),
      events: [{ type: 'authorityLapsed', train: 'u1', version: 1 }],
    };
    const found = recovers.check(
      history({ records: [...records, until(1_200_000)], appends: [lapsed] }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.expected).toBe(
      "u1 stands where no signal's approach reaches, so it can't register again until a signaller moves it (decision 0011)",
    );
    // A train standing at a berth can always register again, so there it's a violation.
    const atBerth = recovers.check(history({ records: [...trip1.slice(0, 2), until(1_200_000)] }));
    expect(atBerth[0]?.expected).toBeUndefined();
  });

  it('marks a train standing past the end of authority it overran as expected (T8)', () => {
    // T8's hunt: a train braking late overran its signal, as `noOverrun` expects of a fault of the
    // train's own, and stood past it, where nothing but a signaller can send it on.
    const overran: PlantRecord = {
      at: 100_000,
      type: 'incident',
      kind: 'authorityOverrun',
      train: 'u1',
      display: { end: { signal: 'L_S3' } },
    };
    const records = [trip1[0] as PlantRecord, overran, entered(100_000, 'u1', 'L_T5', 'up')];
    const found = recovers.check(history({ records: [...records, until(1_200_000)] }));
    expect(found).toHaveLength(1);
    expect(found[0]?.expected).toBe(
      'u1 stands past the end of authority it overran, until a signaller sends it on (decision 0011)',
    );
    // Rolling on into the next section as it brakes, or shown the end it overran again, or none,
    // it still waits for a signaller (T8's hunt).
    const display = (at: number, end: string | null): PlantRecord => ({
      at,
      type: 'cabDisplay',
      train: 'u1',
      display: end === null ? null : { end: { signal: end } },
    });
    const rolled = [
      ...records,
      entered(104_000, 'u1', 'L_T5', 'up'),
      display(110_000, null),
      display(120_000, 'L_S3'),
    ];
    expect(recovers.check(history({ records: [...rolled, until(1_200_000)] }))[0]?.expected).toBe(
      'u1 stands past the end of authority it overran, until a signaller sends it on (decision 0011)',
    );
    // Registered again off its working's path, and shown a new end of authority there, it still
    // waits: the dispatcher has no route for it (T8's hunt).
    const registered = [...rolled, display(150_000, 'L_S5')];
    expect(
      recovers.check(history({ records: [...registered, until(1_200_000)] }))[0]?.expected,
    ).toBe(
      'u1 stands past the end of authority it overran, until a signaller sends it on (decision 0011)',
    );
    // Once it reaches its next progress point, here turning round at the terminus, it's judged as
    // any other.
    const on = recovers.check(
      history({ records: [...registered, changedEnds(300_000, 'u1', 'T_T5'), until(1_200_000)] }),
    );
    expect(on).toHaveLength(1);
    expect(on[0]?.expected).toBeUndefined();
  });

  it('finds a timetable that never started, and a train due that never entered', () => {
    expect(recovers.check(history({ records: [until(1_200_000)] }))).toEqual([
      {
        invariant: 'timetableRecovers',
        message: `No train was on the railway by 420.0 s, 420.0 s after the faults ended: the timetable never started`,
        time: 420_000,
        about: {},
      },
    ]);
    // On the rush, u1 is placed and gone at once, and every other train is due but never enters.
    const rush = timetable('network-rush');
    const rushRecovers = timetableRecovers(rush.layout, rush);
    const records = [
      placed(5_000, 'u1', ['J_T1'], 'up'),
      gone(6_000, 'u1', 'J_J1'),
      until(1_200_000),
    ];
    expect(rushRecovers.check(history({ records })).map((v) => v.message)).toEqual([
      `The railway stood still from 6.0 s to 426.0 s, 420.0 s after a train last moved the timetable on: b1, b2, u2, u4 due didn't enter`,
    ]);
  });

  it('finds a train due once the railway has emptied that never enters', () => {
    // u1, u2 and u4 are placed and gone at once; b1 and b2 are due 50 s and 55 s in, and never come.
    const rush = timetable('network-rush');
    const rushRecovers = timetableRecovers(rush.layout, rush);
    const records = [
      placed(5_000, 'u2', ['T_T7'], 'down'),
      placed(5_000, 'u4', ['T_T13'], 'down'),
      placed(5_000, 'u1', ['J_T1'], 'up'),
      gone(6_000, 'u1', 'J_J1'),
      gone(6_000, 'u2', 'J_J7'),
      gone(6_000, 'u4', 'J_J7'),
      until(1_200_000),
    ];
    expect(rushRecovers.check(history({ records })).map((v) => v.message)).toEqual([
      `The railway stood still from 55.0 s to 475.0 s, 420.0 s after a train last moved the timetable on: b1, b2 due didn't enter`,
    ]);
  });

  it('judges nothing in a run cut short before its time is up', () => {
    expect(recovers.check(history({ records: [...trip1.slice(0, 2), until(500_000)] }))).toEqual(
      [],
    );
    expect(recovers.check(history({ records: [until(400_000)] }))).toEqual([]);
  });

  it('refuses a time that is not a positive whole number', () => {
    expect(() => timetableRecovers(layout, trip, { withinMs: 0 })).toThrow(RangeError);
    expect(() => timetableRecovers(layout, trip, { withinMs: 1.5 })).toThrow(RangeError);
    expect(
      timetableRecovers(layout, trip, { withinMs: 1_000 }).check(history({ records: trip1 })),
    ).toHaveLength(3);
  });

  it('gives the railway the longest it stands still with no faults, and what recovery costs', async () => {
    const rush = timetable('network-rush');
    const run = await railwayScenario({ layout: rush.layout, timetable: rush, invariants: [] }).run(
      { seed: 1 },
    );
    const still = longestStill(rush, run.history);
    expect(still).toBeLessThanOrEqual(LONGEST_STILL_MS);
    expect(still).toBeGreaterThan(LONGEST_STILL_MS - 10_000);
    expect(RECOVERY_MS).toBe(LONGEST_STILL_MS + 10_000 + 60_000 + 120_000);
    expect(longestStill(rush, history({ records: [until(1_000)] }))).toBe(0);
  }, 60_000);
});

describe('noRoutesLeftLocked', () => {
  const invariant = noRoutesLeftLocked(layout, trip);
  const junction = layout.signalAreas['J_S1'] as string;
  const area = areaStreamId(layout, junction);
  const dispatcher = dispatcherStreamId(trip);
  const inArea = (time: number, ...events: InterlockingEvent[]): Append => ({
    time,
    stream: area,
    events,
  });
  const dispatched = (time: number, ...events: DispatcherEvent[]): Append => ({
    time,
    stream: dispatcher,
    events,
  });
  const started = dispatched(1_000, { type: 'workingStarted', working: '1T01' });
  const set = inArea(2_000, { type: 'routeSet', route: 'J_S1-J_S2', setting: 1 });

  it('passes a route held for a working still running, and none left once all have ended', () => {
    expect(invariant.check(history({ appends: [started, set], extra: UNUSED }))).toEqual([]);
    const done = [
      started,
      set,
      inArea(3_000, { type: 'routeReleased', route: 'J_S1-J_S2', setting: 1 }),
      dispatched(4_000, { type: 'workingEnded', working: '1T01' }),
    ];
    expect(invariant.check(history({ appends: done }))).toEqual([]);
  });

  it('finds a route left set when its working has ended', () => {
    const appends = [started, set, dispatched(4_000, { type: 'workingEnded', working: '1T01' })];
    expect(invariant.check(history({ appends }))).toEqual([
      {
        invariant: 'noRoutesLeftLocked',
        message: `When the run ended, area ${junction} held J_S1-J_S2 set, for no working still running`,
        time: 4_000,
        entity: `area/${junction}`,
        about: {
          areas: [junction],
          sections: [...(layout.routeTable.find((r) => r.id === 'J_S1-J_S2')?.steps ?? [])]
            .map((s) => s.section)
            .sort(),
          signals: ['J_S1'],
        },
      },
    ]);
  });

  it('marks a route held under a train that overran as expected (T8)', () => {
    // T8's hunt: a train braking late overran the signal at the end of its route and stood with
    // its tail still in the route, so the area rightly held it, until a signaller sends it on.
    const ended = dispatched(4_000, { type: 'workingEnded', working: '1T01' });
    const appends = [started, set, ended];
    const overran = incident(3_000, {
      kind: 'authorityOverrun',
      train: 'u1',
      display: { end: { signal: 'J_S2' } },
    });
    const inRoute = [placed(1_500, 'u1', ['J_T3', 'J_T4'], 'up'), overran];
    expect(invariant.check(history({ records: inRoute, appends }))[0]?.expected).toBe(
      'u1 stands in it past the end of authority it overran, until a signaller sends it on (decision 0011)',
    );
    // A train that didn't overrun, or that overran standing clear of the route, leaves it a bug.
    const notOverran = [placed(1_500, 'u1', ['J_T3', 'J_T4'], 'up')];
    const clearOf = [placed(1_500, 'u1', ['J_T1'], 'up'), overran];
    for (const records of [notOverran, clearOf]) {
      const found = invariant.check(history({ records, appends }));
      expect(found).toHaveLength(1);
      expect(found[0]?.expected).toBeUndefined();
    }
  });

  it('marks a route held over a section suspected from before the faults ended as expected (T8)', () => {
    // The hunt's seeds 84 and 96 of heavy, in chaos mode: a train's tail vanished from a section
    // as its area restarted, with its radio cut, so the section stayed suspect and its route held.
    const ended = dispatched(4_000, { type: 'workingEnded', working: '1T01' });
    const suspect = (time: number) =>
      inArea(time, { type: 'sectionSuspect', section: 'J_T3', why: 'detectors' });
    const healed = (time: number): HistoryEntry => ({
      kind: 'fault',
      time,
      index: 0,
      phase: 'end',
      fault: { at: 0, pause: 'node-1', ms: time },
    });
    const lies = ['J_T3', 'J_T12'].map((section, i) =>
      railwayFault(1_900, 'begin', i, { kind: 'trackCircuitClear', section }),
    );
    const judge = (appends: Append[], at: number) =>
      invariant.check(
        history({
          records: lies,
          appends: [started, set, ...appends, ended],
          extra: [healed(at)],
        }),
      );
    expect(judge([suspect(2_500)], 3_000)[0]?.expected).toBe(
      'J_T3 (since 2.5 s) was still suspect from before the faults ended, which only a signaller examining the line could clear (decision 0023)',
    );
    // Within the area's 500 ms cycle after, as it heard the faults end, counts as before (T8).
    expect(judge([suspect(2_400)], 2_000)[0]?.expected).toContain('J_T3 (since 2.4 s)');
    // Suspected only after the faults ended, cleared since, or another section: a bug.
    const cleared = inArea(3_500, { type: 'suspicionCleared', section: 'J_T3', why: 'report' });
    const elsewhere = inArea(2_500, ...vanishes('J_T12'));
    for (const [appends, at] of [
      [[suspect(2_500)], 1_000],
      [[suspect(2_500), cleared], 3_000],
      [[elsewhere], 3_000],
    ] as const) {
      const found = judge([...appends], at);
      expect(found).toHaveLength(1);
      expect(found[0]?.expected).toBeUndefined();
    }
  });

  it("finds a neighbour's overlap and a train's lock left held for no working", () => {
    const appends = [
      inArea(1_000, { type: 'fringeLocked', route: 'L_S8-L_S2', setting: 1, by: 'single' }),
      inArea(2_000, { type: 'trainRegistered', train: 'x9', berth: 'J_S2', sections: ['J_T2'] }),
    ];
    expect(invariant.check(history({ appends })).map((v) => v.message)).toEqual([
      `When the run ended, area ${junction} held the overlap of L_S8-L_S2 locked, for no working still running`,
      `When the run ended, area ${junction} held J_T2 locked for train x9, for no working still running`,
    ]);
    // For a working still running, they're its own.
    const running = [dispatched(500, { type: 'workingStarted', working: '2W01' }), ...appends];
    expect(
      noRoutesLeftLocked(layout, trip)
        .check(history({ appends: running }))
        .map((v) => v.message),
    ).toEqual([
      `When the run ended, area ${junction} held J_T2 locked for train x9, for no working still running`,
    ]);
  });

  it("marks a neighbour's overlap expected as the neighbour's holding of its route is (T8)", () => {
    // Heavy contract seed 274: single held L_S6-J_S10 over a section it still suspected from
    // before the faults ended, and the junction held its overlap locked for it.
    const inSingle = (time: number, ...events: InterlockingEvent[]): Append => ({
      time,
      stream: areaStreamId(layout, 'single'),
      events,
    });
    const healed: HistoryEntry = {
      kind: 'fault',
      time: 3_000,
      index: 0,
      phase: 'end',
      fault: { at: 0, pause: 'node-1', ms: 3_000 },
    };
    const held = (suspected: boolean) => [
      inSingle(1_000, { type: 'routeSet', route: 'L_S8-L_S2', setting: 1 }),
      inArea(1_000, { type: 'fringeLocked', route: 'L_S8-L_S2', setting: 1, by: 'single' }),
      ...(suspected
        ? [inSingle(2_000, { type: 'sectionSuspect', section: 'L_T9', why: 'detectors' })]
        : []),
    ];
    const lie = railwayFault(1_900, 'begin', 1, { kind: 'trackCircuitClear', section: 'L_T9' });
    const judged = (appends: Append[]) =>
      invariant
        .check(history({ records: [lie], appends, extra: [healed] }))
        .map((v) => [v.entity, v.expected !== undefined]);
    expect(judged(held(true))).toEqual([
      [`area/${junction}`, true],
      ['area/single', true],
    ]);
    expect(judged(held(false))).toEqual([
      [`area/${junction}`, false],
      ['area/single', false],
    ]);
  });
});
