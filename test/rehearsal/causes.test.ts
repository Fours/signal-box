// Milestone 7, T7: what a doubt that outlasted the faults must have begun with, to excuse a railway
// that stands still. Mutation testing broke the interlocking's rules so that it stopped trains, or
// suspected sections, for nothing at all, and the railway stood for good in most runs with the
// judge calling each one expected. Each cause here comes beside a near miss that is none.
import type { HistoryEntry } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import {
  areaStreamId,
  type EmergencyCause,
  type InterlockingEvent,
} from '../../src/interlocking/index.js';
import type { PlantRecord, RailwayFault } from '../../src/plant/index.js';
import { causesOf } from '../../src/rehearsal/causes.js';
import { areaBeliefs, timetableRecovers, type AreaBeliefs } from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import {
  entered,
  gone,
  history,
  left,
  occupancy,
  placed,
  railwayFault,
  vanishes,
  withEntries,
  type Append,
} from './histories.js';

const trip = timetable('one-trip');
const { layout } = trip;

const inSingle = (time: number, ...events: InterlockingEvent[]): Append => ({
  time,
  stream: areaStreamId(layout, 'single'),
  events,
});
const begins = (at: number, fault: RailwayFault, train?: string) =>
  railwayFault(at, 'begin', 1, fault, train);
const ends = (at: number, fault: RailwayFault, train?: string) =>
  railwayFault(at, 'end', 1, fault, train);
const onCluster = (time: number, phase: 'begin' | 'end'): HistoryEntry => ({
  kind: 'fault',
  time,
  index: 0,
  phase,
  fault: { at: 0, pause: 'node-2', ms: 1_000 },
});

/** The causes in a run with these in it, and the single line's beliefs. */
function run(
  records: readonly PlantRecord[],
  appends: readonly Append[] = [],
  entries: readonly HistoryEntry[] = [],
) {
  const h = withEntries(history({ records, appends }), entries);
  const beliefs = areaBeliefs(layout, h);
  return { causes: causesOf(layout, h, beliefs), single: beliefs.get('single') as AreaBeliefs };
}

const LIE: RailwayFault = { kind: 'trackCircuitClear', section: 'L_T6' };
const STUCK: RailwayFault = { kind: 'pointsStuck', points: 'L_P2' };
const CUT: RailwayFault = { kind: 'radioCut', train: 0 };

describe('what put points out of correspondence', () => {
  const lost = (at: number, records: PlantRecord[], id = 'L_P2') => {
    const { causes, single } = run(records);
    return causes.points(single, id, at);
  };

  it('is a fault on them, until the area’s cycle after it ends', () => {
    const fault = [begins(10_000, STUCK), ends(20_000, STUCK)];
    expect(lost(9_999, fault)).toBe(false);
    expect(lost(10_000, fault)).toBe(true);
    expect(lost(20_500, fault)).toBe(true);
    expect(lost(20_501, fault)).toBe(false);
    expect(lost(15_000, fault, 'L_P3')).toBe(false);
    expect(lost(15_000, [])).toBe(false);
  });

  it('is no fault that found nothing to land on', () => {
    const ignored: PlantRecord = {
      at: 10_000,
      type: 'fault',
      id: 1,
      phase: 'begin',
      fault: STUCK,
      ignored: 'noTrain',
    };
    expect(lost(15_000, [ignored])).toBe(false);
  });
});

describe('what an area away as a fault ended hears of it', () => {
  const failed: RailwayFault = { kind: 'trackCircuitFailed', section: 'L_T6' };
  const killed: HistoryEntry = {
    kind: 'stop',
    time: 19_000,
    node: 'node-1',
    inc: 0,
    why: 'killed',
  };
  const mended = [begins(10_000, failed), ends(20_000, failed)];
  const started = (time: number) => inSingle(time, { type: 'started' });

  it('is news until its cycle after it comes back', () => {
    const { causes, single } = run(mended, [started(100), started(30_000)], [killed]);
    expect(causes.suspicion(single, 'L_T6', 30_500)).toBe(true);
    expect(causes.suspicion(single, 'L_T6', 30_501)).toBe(false);
  });

  it('is old to one that was there', () => {
    const { causes, single } = run(mended, [started(100)]);
    expect(causes.suspicion(single, 'L_T6', 20_500)).toBe(true);
    expect(causes.suspicion(single, 'L_T6', 25_000)).toBe(false);
    // Gone and back before it was mended.
    const early = run(mended, [started(100), started(19_500)], [killed]);
    expect(early.causes.suspicion(early.single, 'L_T6', 25_000)).toBe(false);
    // Away for some other reason, long after it had heard.
    const since = { ...killed, time: 45_000 };
    const later = run(mended, [started(100), started(49_900)], [since]);
    expect(later.causes.suspicion(later.single, 'L_T6', 50_000)).toBe(false);
  });
});

describe('what an area that came back knowing nothing hears of it (milestone 7, T8)', () => {
  // Seeds 619 of nodes and 2068 of chaos all: a track circuit mended while the area was away, and
  // the field's answer 1.2 s after it was back.
  const killed: HistoryEntry = {
    kind: 'stop',
    time: 19_000,
    node: 'node-1',
    inc: 0,
    why: 'killed',
  };
  const started = (time: number) => inSingle(time, { type: 'started' });
  const hears = (time: number, ...ids: string[]) =>
    inSingle(time, {
      type: 'indicated',
      values: ids.map((id) => ({ kind: 'section', id, occupied: false })),
    });

  it('is news once it knows of the section again, however long that took', () => {
    const failed: RailwayFault = { kind: 'trackCircuitFailed', section: 'L_T6' };
    const mended = [begins(10_000, failed), ends(20_000, failed)];
    const at = (time: number, ...heard: Append[]) => {
      const { causes, single } = run(
        mended,
        [started(100), hears(5_000, 'L_T6'), started(30_000), ...heard],
        [killed],
      );
      return causes.suspicion(single, 'L_T6', time);
    };
    expect(at(33_500, hears(33_000, 'L_T6'))).toBe(true);
    expect(at(33_501, hears(33_000, 'L_T6'))).toBe(false);
    // Hearing of another section tells it nothing of this one.
    expect(at(33_000, hears(30_100, 'L_T6'), hears(33_000, 'L_T9'))).toBe(false);
  });

  it('is news of points too', () => {
    const at = (time: number, detected: number) => {
      const { causes, single } = run(
        [begins(10_000, STUCK), ends(20_000, STUCK)],
        [
          started(100),
          started(30_000),
          inSingle(detected, {
            type: 'indicated',
            values: [{ kind: 'points', id: 'L_P2', detected: 'normal' }],
          }),
        ],
        [killed],
      );
      return causes.points(single, 'L_P2', time);
    };
    expect(at(33_500, 33_000)).toBe(true);
    expect(at(33_501, 33_000)).toBe(false);
    expect(at(33_000, 30_100)).toBe(false);
  });
});

describe('what made an area suspect a section', () => {
  const suspect = (section: string, records: PlantRecord[], entries: HistoryEntry[] = []) => {
    const { causes, single } = run(records, [], entries);
    return causes.suspicion(single, section, 50_000);
  };

  it('is a fault on it, beside it, or on points in either', () => {
    expect(suspect('L_T6', [begins(10_000, LIE)])).toBe(true);
    expect(suspect('L_T7', [begins(10_000, LIE)])).toBe(true);
    expect(suspect('L_T8', [begins(10_000, LIE)])).toBe(false);
    // L_P2 is in L_T7.
    expect(suspect('L_T7', [begins(10_000, STUCK)])).toBe(true);
    expect(suspect('L_T8', [begins(10_000, STUCK)])).toBe(true);
    expect(suspect('L_T9', [begins(10_000, STUCK)])).toBe(false);
  });

  it('is a fault beside any section it came to suspect at the same moment', () => {
    const suspects = (time: number, ...sections: string[]) =>
      inSingle(
        time,
        ...sections.map((section) => ({
          type: 'sectionSuspect' as const,
          section,
          why: 'reachable' as const,
        })),
      );
    const why = (...appends: Append[]) => {
      const { causes, single } = run([begins(10_000, LIE)], appends);
      return causes.suspicion(single, 'L_T9', 50_000);
    };
    expect(why(suspects(50_000, 'L_T6', 'L_T9'))).toBe(true);
    expect(why(suspects(40_000, 'L_T6'), suspects(50_000, 'L_T9'))).toBe(false);
    // Cleared then, not suspected.
    const cleared: InterlockingEvent = {
      type: 'suspicionCleared',
      section: 'L_T6',
      why: 'sequence',
    };
    expect(why(suspects(40_000, 'L_T6'), inSingle(50_000, cleared), suspects(50_000, 'L_T9'))).toBe(
      false,
    );
  });

  it('is nothing, if it took a train to have vanished from a section that had not gone clear', () => {
    // Clear all along, with a lie beside it: a broken rule judged every section at each report.
    const clear = (time: number, ...ids: string[]) =>
      inSingle(time, {
        type: 'indicated',
        values: ids.map((id) => ({ kind: 'section', id, occupied: false })),
      });
    const vanished = (section: string): InterlockingEvent => ({
      type: 'sectionSuspect',
      section,
      why: 'vanished',
    });
    const why = (...appends: Append[]) => {
      const { causes, single } = run([begins(10_000, LIE)], appends);
      return causes.suspicion(single, 'L_T6', 50_000);
    };
    expect(why(inSingle(50_000, ...vanishes('L_T6')))).toBe(true);
    expect(why(clear(40_000, 'L_T6'), inSingle(50_000, vanished('L_T6')))).toBe(false);
    expect(why(inSingle(50_000, vanished('L_T6')))).toBe(false);
    // Nor from one that went occupied just then.
    const filled: InterlockingEvent = {
      type: 'indicated',
      values: [{ kind: 'section', id: 'L_T6', occupied: true }],
    };
    expect(why(clear(40_000, 'L_T6'), inSingle(50_000, filled, vanished('L_T6')))).toBe(false);
    // Nor with one that had gone clear beside one that hadn't.
    expect(why(inSingle(50_000, ...vanishes('L_T6'), vanished('L_T9')))).toBe(false);
    // One it took for vanished at some other time says nothing of this.
    expect(why(inSingle(40_000, vanished('L_T9')), inSingle(50_000, ...vanishes('L_T6')))).toBe(
      true,
    );
    // Suspected by a train's report, a section goes nowhere.
    const reported: InterlockingEvent = { type: 'sectionSuspect', section: 'L_T6', why: 'report' };
    expect(why(clear(40_000, 'L_T6'), inSingle(50_000, reported))).toBe(true);
  });

  it('is a train by it out of touch, by its radio or a fault on the cluster', () => {
    const by = [placed(5_000, 'u1', ['L_T6'], 'up')];
    expect(suspect('L_T7', [...by, begins(10_000, CUT, 'u1')])).toBe(true);
    // Out of touch until 60 s before, or longer ago.
    const until = (at: number) => [...by, begins(5_000, CUT, 'u1'), ends(at, CUT, 'u1')];
    const later = (records: PlantRecord[], at: number) => {
      const { causes, single } = run(records);
      return causes.suspicion(single, 'L_T7', at);
    };
    expect(later(until(10_000), 70_000)).toBe(true);
    expect(later(until(10_000), 70_001)).toBe(false);
    expect(suspect('L_T7', by, [onCluster(10_000, 'begin'), onCluster(11_000, 'end')])).toBe(true);
    // In touch, elsewhere, another train's radio, or a fault that leaves its radio alone.
    expect(suspect('L_T7', by)).toBe(false);
    expect(suspect('L_T8', [...by, begins(10_000, CUT, 'u1')])).toBe(false);
    expect(suspect('L_T7', [...by, begins(10_000, CUT, 'u2')])).toBe(false);
    const late: RailwayFault = { kind: 'lateBraking', train: 0, extraM: 50 };
    expect(suspect('L_T7', [...by, begins(10_000, late, 'u1')])).toBe(false);
    // A cluster fault with no train there to lose.
    expect(suspect('L_T7', [], [onCluster(10_000, 'begin')])).toBe(false);
  });

  it('is no fault of the railway’s own, elsewhere, that Rehearsal lists among its faults', () => {
    const world: HistoryEntry = {
      kind: 'fault',
      time: 10_000,
      index: 0,
      phase: 'begin',
      fault: { at: 10_000, world: 'pointsStuck', ms: 90_000, data: { points: 'J_P1' } },
    };
    expect(suspect('L_T7', [placed(5_000, 'u1', ['L_T6'], 'up')], [world])).toBe(false);
  });
});

describe('what made a section read occupied', () => {
  const reads = (...records: PlantRecord[]) => {
    const { causes, single } = run(records);
    return causes.occupied(single, 'L_T6', 'u1', 50_000);
  };

  it('is a fault on it, or another train, but never the train itself', () => {
    const own = placed(5_000, 'u1', ['L_T6'], 'up');
    expect(reads(own)).toBe(false);
    expect(reads(own, begins(10_000, { kind: 'trackCircuitFailed', section: 'L_T6' }))).toBe(true);
    expect(reads(own, begins(10_000, { kind: 'trackCircuitFailed', section: 'L_T7' }))).toBe(false);
    expect(reads(own, placed(5_000, 'u2', ['L_T6'], 'up'))).toBe(true);
    expect(reads(own, placed(5_000, 'u2', ['L_T7'], 'up'))).toBe(false);
    const leaves = (at: number) => [
      placed(5_000, 'u2', ['L_T6'], 'up'),
      entered(40_000, 'u2', 'L_T7', 'up'),
      left(at, 'u2', 'L_T6'),
    ];
    expect(reads(own, ...leaves(49_500))).toBe(true);
    expect(reads(own, ...leaves(49_499))).toBe(false);
  });

  it('is either on the section it crosses, whose track circuit it shares', () => {
    const crossing = (...records: PlantRecord[]) => {
      const { causes, single } = run([placed(5_000, 'u1', ['J_T8'], 'up'), ...records]);
      return causes.occupied(single, 'J_T8', 'u1', 50_000);
    };
    expect(crossing()).toBe(false);
    expect(crossing(placed(5_000, 'u2', ['J_T9'], 'up'))).toBe(true);
    const failed: RailwayFault = { kind: 'trackCircuitFailed', section: 'J_T9' };
    expect(crossing(begins(10_000, failed))).toBe(true);
  });
});

describe('what left a train where it can’t register', () => {
  const here = placed(5_000, 'u1', ['L_T6'], 'up');
  const stop = (time: number, cause: EmergencyCause, train = 'u1') =>
    inSingle(time, {
      type: 'emergencyStopped',
      train,
      version: 2,
      at: { section: 'L_T6', direction: 'up' },
      cause,
    });
  const ahead: EmergencyCause = { section: 'L_T7', why: 'occupied' };
  const lapse = (time: number) =>
    inSingle(time, { type: 'authorityLapsed', train: 'u1', version: 2 });
  const failed = begins(10_000, { kind: 'trackCircuitFailed', section: 'L_T7' });
  const cut = begins(30_000, CUT, 'u1');
  const stranded = (records: PlantRecord[], ...appends: Append[]) =>
    run([here, ...records], appends).causes.stranded('u1', 100_000);

  it('is a stop with something in the section it was for', () => {
    expect(stranded([failed], stop(20_000, ahead))).toBe(true);
    expect(stranded([], stop(20_000, ahead))).toBe(false);
    // For another train, or only after it was judged.
    expect(stranded([failed], stop(20_000, ahead, 'u2'))).toBe(false);
    expect(stranded([failed], stop(100_001, ahead))).toBe(false);
    expect(stranded([failed])).toBe(false);
  });

  it('is a stop for points a fault was on', () => {
    const points: EmergencyCause = { points: 'L_P2', why: 'outOfCorrespondence' };
    expect(stranded([begins(10_000, STUCK)], stop(20_000, points))).toBe(true);
    expect(stranded([], stop(20_000, points))).toBe(false);
  });

  it('is a stop for a section suspected for a reason', () => {
    const suspect = inSingle(20_000, ...vanishes('L_T11'));
    const cause: EmergencyCause = { section: 'L_T11', why: 'suspect' };
    const lie = (at: number, to: number): PlantRecord[] => [
      begins(at, { kind: 'trackCircuitClear', section: 'L_T11' }),
      ends(to, { kind: 'trackCircuitClear', section: 'L_T11' }),
    ];
    expect(stranded(lie(10_000, 20_000), suspect, stop(40_000, cause))).toBe(true);
    expect(stranded(lie(10_000, 15_000), suspect, stop(40_000, cause))).toBe(false);
    expect(stranded([], suspect, stop(40_000, cause))).toBe(false);
    expect(stranded(lie(10_000, 20_000), stop(40_000, cause))).toBe(false);
    // Suspected again, for a reason, only once it had been stopped for none.
    const cleared = inSingle(45_000, {
      type: 'suspicionCleared',
      section: 'L_T11',
      why: 'report',
    });
    const again = inSingle(60_000, { type: 'sectionSuspect', section: 'L_T11', why: 'report' });
    expect(stranded(lie(55_000, 70_000), suspect, stop(40_000, cause), cleared, again)).toBe(false);
  });

  it('is a stop by an area only just back, whatever it was for', () => {
    const failure: HistoryEntry = {
      kind: 'event',
      time: 15_000,
      node: 'node-1',
      inc: 0,
      event: { type: 'failed', at: 15_000, path: '/system/sharding/area/5/single' },
    };
    const back = (at: number) =>
      run(
        [here],
        [
          inSingle(100, { type: 'started' }),
          inSingle(20_000, { type: 'started' }),
          stop(at, { section: 'L_T7', why: 'unknown' }),
        ],
        [failure],
      ).causes.stranded('u1', 100_000);
    expect(back(21_000)).toBe(true);
    expect(back(21_001)).toBe(false);
  });

  it('is a stop for what the area lost touch with under a fault on the cluster (milestone 7, T8)', () => {
    // Seed 3629 of heavy: node-1 cut off, and the single line, on another node, hearing nothing of
    // the field for 2 s. It stopped u1 for L_T5, unknown.
    const known = (time: number) =>
      inSingle(time, {
        type: 'indicated',
        values: [
          { kind: 'section', id: 'L_T5', occupied: false },
          { kind: 'points', id: 'L_P2', detected: 'normal' },
        ],
      });
    const lost = (time: number, ...ids: string[]) =>
      inSingle(time, { type: 'indicationsLost', ids });
    const why = (cause: EmergencyCause, appends: Append[], faulty = true) =>
      run(
        [here],
        [...appends, stop(20_000, cause)],
        faulty ? [onCluster(15_000, 'begin'), onCluster(17_500, 'end')] : [],
      ).causes.stranded('u1', 100_000);
    const unknown: EmergencyCause = { section: 'L_T5', why: 'unknown' };
    const undetected: EmergencyCause = { points: 'L_P2', why: 'undetected' };
    expect(why(unknown, [known(1_000), lost(20_000, 'L_T5')])).toBe(true);
    expect(why(undetected, [known(1_000), lost(20_000, 'L_P2')])).toBe(true);
    // Whatever it knew and lost again after.
    const again = [known(1_000), lost(20_000, 'L_T5'), known(25_000), lost(40_000, 'L_T5')];
    expect(why(unknown, again)).toBe(true);
    // With no fault on the cluster, or one over longer before than an object takes to go stale.
    expect(why(unknown, [known(1_000), lost(20_000, 'L_T5')], false)).toBe(false);
    expect(why(unknown, [known(1_000), lost(20_001, 'L_T5')])).toBe(false);
    // Known, never lost, or known again before the stop.
    expect(why(unknown, [known(1_000)])).toBe(false);
    expect(why(unknown, [])).toBe(false);
    expect(why(unknown, [known(1_000), lost(18_000, 'L_T5'), known(19_000)])).toBe(false);
    expect(why(undetected, [known(1_000), lost(20_000, 'L_T5')])).toBe(false);
  });

  it('is a lapse with the train out of touch', () => {
    expect(stranded([cut], lapse(90_000))).toBe(true);
    expect(stranded([], lapse(90_000))).toBe(false);
  });

  it('is what held it first, and not a fault that came along since', () => {
    expect(stranded([cut], stop(20_000, ahead), lapse(90_000))).toBe(false);
    // Resumed after its authority lapsed, it's still under the stop.
    const resumed = inSingle(95_000, {
      type: 'trainResumed',
      train: 'u1',
      route: 'L_S1-L_S3',
      setting: 1,
      section: 'L_T6',
      end: { signal: 'L_S3' },
    });
    expect(stranded([cut], stop(20_000, ahead), lapse(90_000), resumed)).toBe(false);
    // Another area's, before it.
    const junction: Append = {
      ...stop(15_000, { section: 'J_T5', why: 'occupied' }),
      stream: areaStreamId(layout, 'junction'),
    };
    expect(stranded([failed], stop(20_000, ahead), junction)).toBe(false);
    // Or after it, though that one had something there.
    const other = begins(10_000, { kind: 'trackCircuitFailed', section: 'J_T5' });
    expect(stranded([other], stop(20_000, ahead), { ...junction, time: 40_000 })).toBe(false);
  });

  it('is only a stop or a lapse, whatever else an area journals of the train', () => {
    const suspect = inSingle(31_000, {
      type: 'sectionSuspect',
      section: 'L_T6',
      why: 'report',
      train: 'u1',
    });
    const cutFor = [cut, ends(31_500, CUT, 'u1')];
    expect(stranded(cutFor, suspect, stop(95_000, ahead))).toBe(false);
  });

  it('is nothing it was sent on from', () => {
    const sentOn: InterlockingEvent[] = [
      { type: 'emergencyLifted', train: 'u1', version: 3 },
      { type: 'trainRegistered', train: 'u1', berth: 'L_S3' },
      { type: 'trainLeft', train: 'u1' },
    ];
    for (const event of sentOn) {
      const on = inSingle(25_000, event);
      expect(stranded([cut], stop(20_000, ahead), on, lapse(90_000))).toBe(true);
      expect(stranded([failed], stop(20_000, ahead), on)).toBe(false);
    }
  });
});

describe('a railway stopped by a broken rule', () => {
  const judge = (appends: Append[], records: PlantRecord[] = []) =>
    timetableRecovers(layout, trip).check(
      withEntries(
        history({
          records: [
            placed(5_000, 'u1', ['J_T1'], 'up'),
            entered(50_000, 'u1', 'L_T6', 'up'),
            ...records,
            occupancy(1_200_000, 'J_T1', false),
          ],
          appends,
        }),
        [onCluster(700_000, 'begin'), onCluster(720_000, 'end')],
      ),
    );

  it('is found, when it stopped a train for the section the train was in', () => {
    const stop = inSingle(50_000, {
      type: 'emergencyStopped',
      train: 'u1',
      version: 2,
      at: { section: 'L_T6', direction: 'up' },
      cause: { section: 'L_T6', why: 'occupied' },
    });
    const [found] = judge([stop]);
    expect(found?.message).toContain('The railway stood still from 720.0 s to 1140.0 s');
    expect(found?.expected).toBeUndefined();
    // With an obstruction there, only a signaller could send it on.
    const fell = begins(40_000, { kind: 'obstruction', section: 'L_T6', offset: 100 });
    expect(judge([stop], [fell])[0]?.expected).toContain('u1');
  });

  it('is found, when it suspected sections that went clear as trains left them', () => {
    const suspect = inSingle(300_000, ...vanishes('L_T11'));
    const left9 = [placed(200_000, 'x9', ['L_T11'], 'up'), gone(300_000, 'x9', 'J_J1')];
    expect(judge([suspect], left9)[0]?.expected).toBeUndefined();
    const lie = begins(290_000, { kind: 'trackCircuitClear', section: 'L_T11' });
    expect(judge([suspect], [...left9, lie])[0]?.expected).toContain('L_T11 (since 300.0 s)');
  });
});
