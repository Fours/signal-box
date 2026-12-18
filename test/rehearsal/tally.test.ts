// Milestone 5, T8: what the hunt counts of each run's lies, on hand-written histories of the demo
// network: a lie that hid nothing, one its area noticed, one beyond the interlocking by a limit,
// and one unnoticed with nothing to excuse it. And the reasons a violation was expected, by name.
import type { History, HistoryEntry } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import type { Indication } from '../../src/field/index.js';
import { areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import type { PlantRecord, RailwayFault } from '../../src/plant/index.js';
import {
  addTallies,
  expectedReasons,
  lieTally,
  liesNoticed,
  noticeMsOf,
  type RailwayViolation,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { history, placed, type Append } from './histories.js';

const { layout } = timetable('network-rush');
const noticeMs = noticeMsOf('site');
const junction = areaStreamId(layout, 'junction');

const begin = (at: number, id: number, fault: RailwayFault): PlantRecord => ({
  at,
  type: 'fault',
  id,
  phase: 'begin',
  fault,
});
const hiding = (at: number, fault: number): PlantRecord => ({
  at,
  type: 'hiding',
  fault,
  hiding: true,
});
const radioCut = (at: number, train: string): PlantRecord => ({
  at,
  type: 'radioCut',
  train,
  cut: true,
});
const clearAt = (id: string): Indication => ({ kind: 'section', id, occupied: false });
const indicated = (time: number): Append => ({
  time,
  stream: junction,
  events: [{ type: 'indicated', values: [clearAt('J_T1'), clearAt('J_T2')] }],
});
const inJunction = (time: number, ...events: InterlockingEvent[]): Append => ({
  time,
  stream: junction,
  events,
});
const lie: RailwayFault = { kind: 'trackCircuitClear', section: 'J_T1' };

/**
 * u1 on J_T1, which has no axle counter, its track circuit lying from 2 s, and the junction
 * reporting it clear until 20 s. `restarts` starts the junction again at 3 s, as u1's radio is cut:
 * the area was away as u1 arrived and can't hear it, `unseenUnheard`.
 */
function run({
  hides = true,
  restarts = false,
  suspects = false,
}: { hides?: boolean; restarts?: boolean; suspects?: boolean } = {}) {
  const records: PlantRecord[] = [
    placed(1_000, 'u1', ['J_T1'], 'up'),
    ...(restarts ? [radioCut(1_500, 'u1')] : []),
    begin(2_000, 1, lie),
    ...(hides ? [hiding(2_000, 1)] : []),
  ];
  const appends: Append[] = [
    indicated(500),
    ...(restarts ? [inJunction(3_000, { type: 'started' })] : []),
    ...(suspects
      ? [inJunction(4_000, { type: 'sectionSuspect', section: 'J_T1', why: 'vanished' })]
      : []),
    indicated(3_500),
    indicated(20_000),
  ];
  return history({ records, appends });
}

const tally = lieTally(layout, { noticeMs });

describe('lieTally', () => {
  it('counts a lie that hid nothing as drawn, and judges it no further', () => {
    expect(tally(run({ hides: false }))).toEqual({
      trackCircuitClear: {
        drawn: 1,
        hid: 0,
        noticed: 0,
        beyond: {},
        unnoticed: 0,
        underNodeFault: 0,
      },
    });
  });

  it('counts a lie its area noticed in time', () => {
    expect(tally(run({ suspects: true }))).toEqual({
      trackCircuitClear: {
        drawn: 1,
        hid: 1,
        noticed: 1,
        beyond: {},
        unnoticed: 0,
        underNodeFault: 0,
      },
    });
  });

  it('counts a lie no interlocking could notice under the limit it hit', () => {
    expect(tally(run({ restarts: true }))).toEqual({
      trackCircuitClear: {
        drawn: 1,
        hid: 1,
        noticed: 0,
        beyond: { unseenUnheard: 1 },
        unnoticed: 0,
        underNodeFault: 0,
      },
    });
  });

  it('counts a lie unnoticed with nothing to excuse it, as liesNoticed finds it', () => {
    const h = run();
    expect(tally(h)).toEqual({
      trackCircuitClear: {
        drawn: 1,
        hid: 1,
        noticed: 0,
        beyond: {},
        unnoticed: 1,
        underNodeFault: 0,
      },
    });
    expect(liesNoticed(layout, { noticeMs }).check(h)).toHaveLength(1);
  });

  it('counts nothing for a run with no lies', () => {
    expect(tally(history({ records: [placed(1_000, 'u1', ['J_T1'], 'up')], appends: [] }))).toEqual(
      {},
    );
  });

  it('adds tallies kind by kind and limit by limit', () => {
    const a = tally(run({ restarts: true }));
    const b = tally(run());
    const sum = addTallies(addTallies(a, b), {
      detectionStuck: { drawn: 2, hid: 1, noticed: 1, beyond: {}, unnoticed: 0, underNodeFault: 0 },
    });
    expect(sum).toEqual({
      trackCircuitClear: {
        drawn: 2,
        hid: 2,
        noticed: 0,
        beyond: { unseenUnheard: 1 },
        unnoticed: 1,
        underNodeFault: 0,
      },
      detectionStuck: { drawn: 2, hid: 1, noticed: 1, beyond: {}, unnoticed: 0, underNodeFault: 0 },
    });
    expect(addTallies(a, a).trackCircuitClear?.beyond).toEqual({ unseenUnheard: 2 });
  });
});

describe('lies under node faults (open question 8)', () => {
  const nodeFault = (time: number, index: number, phase: 'begin' | 'end', fault: object) =>
    ({ kind: 'fault', time, index, phase, fault: { at: time, ...fault } }) as HistoryEntry;
  const withFaults = (entries: HistoryEntry[]) => {
    const [first, ...rest] = run();
    return [first, ...entries, ...rest] as History;
  };
  const under = (entries: HistoryEntry[]) =>
    tally(withFaults(entries)).trackCircuitClear?.underNodeFault;

  it('counts a lie that hid something while a node was down, paused or cut off', () => {
    // The lie hides from 2 s to the end of the run, 20 s.
    expect(
      under([
        nodeFault(1_000, 0, 'begin', { kill: 'node-2' }),
        nodeFault(3_000, 0, 'end', { kill: 'node-2' }),
      ]),
    ).toBe(1);
    expect(under([nodeFault(5_000, 0, 'begin', { pause: 'node-1', ms: 100 })])).toBe(1);
    expect(
      under([nodeFault(5_000, 0, 'begin', { partition: [['node-1'], ['plant']], ms: 100 })]),
    ).toBe(1);
  });

  it('not one that hid only before or after, nor under a fault of the network or the world', () => {
    expect(
      under([
        nodeFault(500, 0, 'begin', { cut: 'node-1' }),
        nodeFault(1_500, 0, 'end', { cut: 'node-1' }),
      ]),
    ).toBe(0);
    expect(under([nodeFault(5_000, 0, 'begin', { lose: 'node-1', rate: 0.5, ms: 100 })])).toBe(0);
    expect(under([nodeFault(5_000, 0, 'begin', { world: 'radioCut', ms: 100 })])).toBe(0);
    expect(under([])).toBe(0);
  });
});

describe('expectedReasons', () => {
  const v = (expected?: string, limit?: 'lateBraking'): RailwayViolation => ({
    invariant: 'timetableRecovers',
    message: 'stood still',
    time: 0,
    about: {},
    ...(expected === undefined ? {} : { expected }),
    ...(limit === undefined ? {} : { limit }),
  });

  it('gives nothing for a violation not expected, and a limit by its name', () => {
    expect(expectedReasons(v())).toEqual([]);
    expect(expectedReasons(v('braking late', 'lateBraking'))).toEqual(['lateBraking']);
  });

  it("names each of the liveness rules' own reasons its words give", () => {
    expect(
      expectedReasons(
        v(
          'J_T1 (since 300.0 s) was still suspect from before the faults ended, which only a signaller examining the line could clear (decision 0023), and points J_P1 were still out of correspondence from before the faults ended, which only a signaller swinging them could prove (decision 0010)',
        ),
      ),
    ).toEqual(['suspectOutlasting', 'correspondenceOutlasting']);
    expect(
      expectedReasons(
        v(
          'u2 (J_T5, since 400.0 s) stood under an emergency stop from before the faults ended, for the section it stands in, which only a signaller examining the line could lift (decision 0025)',
        ),
      ),
    ).toEqual(['stopOutlasting']);
    expect(
      expectedReasons(
        v(
          "u1 stands where the plant stopped it for good, struck or derailed, which the safety invariants judge, and u2 stands past the end of authority it overran, until a signaller sends it on, and u4 stands where no signal's approach reaches, so it can't register again until a signaller moves it (decision 0011)",
        ),
      ),
    ).toEqual(['stoppedForGood', 'overran', 'stranded']);
  });

  it('names a reason its words do not give as other', () => {
    expect(expectedReasons(v('something new'))).toEqual(['other']);
  });
});
