// Milestone 7, T7: what mutation testing found the liveness invariants' tests let through. A
// standstill is expected only for a reason that held from before the faults ended until it was
// judged, so each near miss here is a reason that came too late, broke off, or was another train's,
// and must leave a violation. And Little Railway's trains, which lap for ever, are each judged alone.
import type { HistoryEntry } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import { dispatcherStreamId } from '../../src/dispatcher/index.js';
import { areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import type { PlantRecord } from '../../src/plant/index.js';
import {
  noRoutesLeftLocked,
  progressPoints,
  timetableRecovers,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import { builtIn } from '../plant/helpers.js';
import {
  entered,
  gone,
  history,
  incident,
  left,
  occupancy,
  placed,
  railwayFault,
  withEntries,
  type Append,
} from './histories.js';

const trip = timetable('one-trip');
const rush = timetable('network-rush');
const { layout } = trip;

const until = (at: number): PlantRecord => occupancy(at, 'J_T1', false);
const fault = (time: number, phase: 'begin' | 'end'): HistoryEntry => ({
  kind: 'fault',
  time,
  index: 0,
  phase,
  fault: { at: 0, kill: 'node-3', restartAfterMs: 1_000 },
});
const inSingle = (time: number, ...events: InterlockingEvent[]): Append => ({
  time,
  stream: areaStreamId(layout, 'single'),
  events,
});
// u1 reaches L_S3's berth at 100 s, and stands there: judged at 520 s, or, with the faults
// ending at 400 s, at 820 s.
const standing = [placed(5_000, 'u1', ['J_T1'], 'up'), entered(100_000, 'u1', 'L_T5', 'up')];

const recovers = timetableRecovers(layout, trip);
const judge = (records: PlantRecord[], appends: Append[] = [], entries: HistoryEntry[] = []) =>
  recovers.check(
    withEntries(history({ records: [...records, until(1_200_000)], appends }), entries),
  );

describe('timetableRecovers, judging a standstill', () => {
  it('judges how the railway stood as its time ran out, and nothing since', () => {
    const overran = incident(900_000, { kind: 'authorityOverrun', train: 'u1', display: null });
    const struck = incident(900_000, {
      kind: 'obstructionStruck',
      train: 'u1',
      section: 'L_T5',
      fault: 1,
    });
    // Off every approach since, as well: L_T6 faces none on the way up.
    const later = [entered(900_000, 'u1', 'L_T6', 'up'), left(900_000, 'u1', 'L_T5')];
    for (const since of [[overran], [struck], later]) {
      const [found] = judge([...standing, ...since]);
      expect(found).toMatchObject({
        time: 520_000,
        about: { trains: ['u1'], sections: ['L_T5'] },
      });
      expect(found?.expected).toBeUndefined();
    }
  });

  it('starts from when the last fault ended, not when one began', () => {
    const [found] = judge(standing, [], [fault(400_000, 'end'), fault(500_000, 'begin')]);
    expect(found?.time).toBe(820_000);
  });

  it('counts no train the timetable has none of', () => {
    const other = [placed(300_000, 'x9', ['J_T8'], 'down'), gone(310_000, 'x9', 'J_J7')];
    expect(judge([...standing, ...other]).map((v) => v.time)).toEqual([520_000]);
  });

  it('counts the timetable from its first train’s placing', () => {
    // u4 placed 35 s after u2, late: b1 is still due 50 s after u2 was.
    const records = [
      placed(5_000, 'u2', ['T_T7'], 'down'),
      placed(40_000, 'u4', ['T_T13'], 'down'),
      placed(40_000, 'u1', ['J_T1'], 'up'),
      ...['u1', 'u2', 'u4'].map((id) => gone(41_000, id, 'J_J7')),
      until(1_200_000),
    ];
    const found = timetableRecovers(rush.layout, rush).check(history({ records }));
    expect(found.map((v) => v.message)).toEqual([
      `The railway stood still from 55.0 s to 475.0 s, 420.0 s after a train last moved the timetable on: b1, b2 due didn't enter`,
    ]);
  });

  it('excuses no train off every approach that moved within an authority’s lifetime', () => {
    // u1 placed where no approach reaches, and judged 30 s on: it may still be on its way.
    const cut = railwayFault(5_000, 'begin', 1, { kind: 'radioCut', train: 0 }, 'u1');
    const placedOff = [placed(5_000, 'u1', ['L_T6'], 'up'), cut, until(200_000)];
    const lapsed = inSingle(20_000, { type: 'authorityLapsed', train: 'u1', version: 1 });
    const within = (withinMs: number) =>
      timetableRecovers(layout, trip, { withinMs }).check(
        history({ records: placedOff, appends: [lapsed] }),
      )[0];
    expect(within(30_000)?.expected).toBeUndefined();
    expect(within(30_000)?.message).toContain('u1 on it reached no call');
    // As long as an authority lasts, it stands.
    expect(within(60_000)?.expected).toContain("where no signal's approach reaches");
  });

  it('judges a train that turned round by the way it faces now', () => {
    // No approach reaches T_T5 on the way up, but T_S3's does on the way down. Its authority
    // lapsed as its radio was cut, which would excuse it where it can't register.
    const lapsed = inSingle(250_000, { type: 'authorityLapsed', train: 'u1', version: 1 });
    const facing: PlantRecord[] = [
      ...standing,
      railwayFault(150_000, 'begin', 1, { kind: 'radioCut', train: 0 }, 'u1'),
      entered(200_000, 'u1', 'T_T5', 'up'),
    ];
    const turned: PlantRecord[] = [
      ...facing,
      { at: 300_000, type: 'endsChanged', train: 'u1', head: 'T_T5', direction: 'down' },
    ];
    expect(judge(facing, [lapsed])[0]?.expected).toContain('u1 stands where no signal');
    expect(judge(turned, [lapsed])[0]).toMatchObject({ time: 720_000 });
    expect(judge(turned, [lapsed])[0]?.expected).toBeUndefined();
  });

  it('excuses a train that passed a signal at danger, or that the plant stopped for good', () => {
    const spad = incident(100_000, { kind: 'spad', train: 'u1', signal: 'L_S3' });
    expect(judge([placed(5_000, 'u1', ['J_T1'], 'up'), spad])[0]?.expected).toContain(
      'u1 stands past the end of authority it overran',
    );
    const wrecks = [
      incident(300_000, { kind: 'collision', trains: ['x9', 'u1'], sections: ['L_T5', 'L_T5'] }),
      incident(300_000, { kind: 'runThrough', train: 'u1', points: 'L_P1' }),
      incident(300_000, { kind: 'derailment', train: 'u1', points: 'L_P1' }),
      // Even as its time ran out.
      incident(520_000, { kind: 'derailment', train: 'u1', points: 'L_P1' }),
    ];
    for (const wreck of wrecks) {
      expect(judge([...standing, wreck])[0]?.expected).toContain('the plant stopped it for good');
    }
  });

  it('names every train that stands for the same reason', () => {
    const records = [
      placed(5_000, 'u2', ['T_T7'], 'down'),
      placed(5_000, 'u4', ['T_T13'], 'down'),
      placed(5_000, 'u1', ['J_T1'], 'up'),
      gone(6_000, 'u1', 'J_J1'),
      placed(55_000, 'b1', ['J_T1'], 'up'),
      placed(60_000, 'b2', ['J_T11'], 'down'),
      gone(61_000, 'b1', 'J_J1'),
      gone(61_000, 'b2', 'J_J7'),
    ];
    const lapsed: Append = {
      time: 65_000,
      stream: areaStreamId(rush.layout, 'terminus'),
      events: [{ type: 'authorityLapsed', train: 'u4', version: 1 }],
    };
    const reason = (...more: PlantRecord[]) =>
      timetableRecovers(rush.layout, rush).check(
        history({ records: [...records, ...more, until(1_200_000)], appends: [lapsed] }),
      )[0]?.expected;
    const each = (kind: 'authorityOverrun') =>
      ['u2', 'u4'].map((train) => incident(70_000, { kind, train, display: null }));
    expect(reason(...each('authorityOverrun'))).toBe(
      'u2, u4 stand past the end of authority they overran, until a signaller sends them on (decision 0011)',
    );
    expect(
      reason(
        incident(70_000, { kind: 'collision', trains: ['u2', 'u4'], sections: ['T_T7', 'T_T7'] }),
      ),
    ).toBe(
      'u2, u4 stand where the plant stopped them for good, struck or derailed, which the safety invariants judge',
    );
    const [overran] = each('authorityOverrun');
    const off = [
      railwayFault(61_000, 'begin', 1, { kind: 'radioCut', train: 1 }, 'u4'),
      entered(62_000, 'u4', 'T_T12', 'down'),
    ];
    expect(reason(...off, overran as PlantRecord)).toBe(
      "u2 stands past the end of authority it overran, until a signaller sends it on, and u4 stands where no signal's approach reaches, so it can't register again until a signaller moves it (decision 0011)",
    );
  });
});

describe('timetableRecovers, excusing what outlasted the faults', () => {
  const healed = fault(400_000, 'end');
  const suspect = (time: number, section = 'L_T4') =>
    inSingle(time, { type: 'sectionSuspect', section, why: 'report' });
  const cleared = (time: number, section = 'L_T4') =>
    inSingle(time, { type: 'suspicionCleared', section, why: 'sequence' });
  const stopped = (time: number) =>
    inSingle(time, {
      type: 'emergencyStopped',
      train: 'u1',
      version: 2,
      at: { section: 'L_T5', direction: 'up' },
      cause: { section: 'L_T5', why: 'occupied' },
    });
  const lifted = (time: number) =>
    inSingle(time, { type: 'emergencyLifted', train: 'u1', version: 3 });
  const registered = inSingle(200_000, { type: 'trainRegistered', train: 'u1', berth: 'L_S3' });
  // What each doubt here began with: a lie on L_T3 and L_T4, and an obstruction beside u1.
  const faults = [
    railwayFault(100_000, 'begin', 1, { kind: 'trackCircuitClear', section: 'L_T3' }),
    railwayFault(100_000, 'begin', 2, { kind: 'trackCircuitClear', section: 'L_T4' }),
    railwayFault(100_000, 'begin', 3, { kind: 'obstruction', section: 'L_T5', offset: 100 }),
  ];
  const expected = (appends: Append[], entries: HistoryEntry[] = [healed]) =>
    judge([...standing, ...faults], appends, entries)[0]?.expected;

  it('counts only a suspicion that held without a break', () => {
    expect(expected([suspect(300_000), cleared(450_000), suspect(460_000)])).toBeUndefined();
    // Cleared only once it was judged, and dated from when it last began.
    expect(expected([suspect(300_000), cleared(900_000)])).toContain('L_T4 (since 300.0 s) was');
    expect(expected([suspect(200_000), cleared(250_000), suspect(300_000)])).toContain(
      'L_T4 (since 300.0 s) was',
    );
    expect(expected([suspect(300_000), suspect(200_000, 'L_T3')].reverse())).toContain(
      'L_T3 (since 200.0 s), L_T4 (since 300.0 s) were still suspect',
    );
  });

  it('counts only a stop that held without a break', () => {
    expect(
      expected([registered, stopped(300_000), lifted(450_000), stopped(460_000)]),
    ).toBeUndefined();
    expect(expected([registered, stopped(300_000), lifted(900_000)])).toContain(
      'u1 (L_T5, since 300.0 s) stood under',
    );
    expect(expected([registered, stopped(200_000), lifted(250_000), stopped(300_000)])).toContain(
      'u1 (L_T5, since 300.0 s) stood under',
    );
    // Put in place the moment the faults ended.
    expect(expected([registered, stopped(400_000)])).toContain('(L_T5, since 400.0 s)');
  });

  it('counts what each began with, and not what it might have begun with since', () => {
    // Both began before any fault, and once they were judged, broke off and began again after one.
    expect(expected([suspect(50_000), cleared(900_000), suspect(950_000)])).toBeUndefined();
    expect(
      expected([registered, stopped(90_000), lifted(900_000), stopped(950_000)]),
    ).toBeUndefined();
    // Suspected only once the faults had ended, though one was there from the run's beginning.
    const first = railwayFault(0, 'begin', 4, { kind: 'trackCircuitClear', section: 'L_T4' });
    const late = judge([first, ...standing], [suspect(500_000)], [healed]);
    expect(late[0]?.time).toBe(820_000);
    expect(late[0]?.expected).toBeUndefined();
  });

  it('counts no stop for the section a train stands in with nothing else there', () => {
    const alone = judge(standing, [registered, stopped(300_000)], [healed]);
    expect(alone[0]?.time).toBe(820_000);
    expect(alone[0]?.expected).toBeUndefined();
  });

  it('waits for an area to come back only if it was away as the faults ended', () => {
    const started = (time: number) => inSingle(time, { type: 'started' });
    const failed = (time: number): HistoryEntry => ({
      kind: 'event',
      time,
      node: 'node-1',
      inc: 0,
      event: { type: 'failed', at: time, path: '/system/sharding/area/5/single' },
    });
    // Gone 10 s after they ended, what it suspected as it came back is a bug's.
    const after = [started(100), started(440_000), suspect(440_100)];
    expect(expected(after, [healed, failed(410_000)])).toBeUndefined();
    // Back long before they ended, it heard them end.
    const before = [started(100), started(200_000), suspect(300_000)];
    expect(expected(before, [failed(100_000), healed])).toContain('L_T4 (since 300.0 s)');
    // Gone the moment they ended, it hadn't.
    const as = [started(100), started(440_000), suspect(440_100)];
    expect(expected(as, [healed, failed(400_000)])).toContain('L_T4 (since 440.1 s)');
  });
});

describe('timetableRecovers, on trains that lap', () => {
  const loops = timetable('little-railway', builtIn('little-railway'));
  const lapping = timetableRecovers(loops.layout, loops, { withinMs: 60_000 });
  const laps = (train: string, section: string, times: readonly number[]) =>
    times.map((t) => entered(t, train, section, 'up'));
  const every40 = [40_000, 80_000, 120_000, 160_000, 200_000];
  const start = [placed(100, 'a1', ['AT3'], 'up'), placed(100, 'b1', ['BT6'], 'up')];
  const check = (records: PlantRecord[], entries: HistoryEntry[] = []) =>
    lapping.check(
      withEntries(
        history({ records: [...start, ...records, occupancy(200_000, 'AT1', false)] }),
        entries,
      ),
    );

  it('lists a lap’s calls, and the end of the lap for one with none', () => {
    expect([...progressPoints(loops)]).toEqual([
      [
        'b1',
        [
          {
            headcode: '2B01',
            signal: null,
            step: { section: 'BT6', direction: 'up' },
            leaves: false,
            laps: true,
          },
        ],
      ],
      [
        'a1',
        [
          {
            headcode: '1A01',
            signal: 'S2',
            step: { section: 'AT3', direction: 'up' },
            leaves: false,
            laps: true,
          },
        ],
      ],
    ]);
  });

  it('passes two that each come round in time, lap after lap', () => {
    expect(check([...laps('a1', 'AT3', every40), ...laps('b1', 'BT6', every40)])).toEqual([]);
  });

  it('finds the one that never comes round again, while the other laps', () => {
    const records = [...laps('a1', 'AT3', every40), ...laps('b1', 'BT6', [40_000])];
    expect(check(records)).toEqual([
      {
        invariant: 'timetableRecovers',
        message:
          'b1 reached no call and came round no lap from 40.0 s to 100.0 s, 60.0 s after it last did, while the railway moved',
        time: 100_000,
        about: { trains: ['b1'], sections: ['AT3', 'BT6'] },
      },
    ]);
    // Judged from when the faults ended, if it had stopped before.
    expect(check(records, [fault(90_000, 'end')]).map((v) => [v.time, v.message])).toEqual([
      [
        150_000,
        'b1 reached no call and came round no lap from 90.0 s to 150.0 s, 60.0 s after the faults ended, while the railway moved',
      ],
    ]);
  });

  it('passes one that comes round as its time runs out, or whose run ends first', () => {
    const a = laps('a1', 'AT3', every40);
    expect(check([...a, ...laps('b1', 'BT6', [40_000, 100_000, 160_000])])).toEqual([]);
    expect(check([...a, ...laps('b1', 'BT6', [40_000, 100_000, 150_000])])).toEqual([]);
  });

  it('excuses one the plant stopped for good, as any other standing still', () => {
    const struck = incident(50_000, {
      kind: 'obstructionStruck',
      train: 'b1',
      section: 'BT6',
      fault: 1,
    });
    const found = check([...laps('a1', 'AT3', every40), ...laps('b1', 'BT6', [40_000]), struck]);
    expect(found.map((v) => v.expected)).toEqual([
      'b1 stands where the plant stopped it for good, struck or derailed, which the safety invariants judge',
    ]);
  });

  it('says once that the whole railway stood still, and not of each train too', () => {
    expect(check([]).map((v) => v.message)).toEqual([
      "The railway stood still from 0.1 s to 60.1 s, 60.0 s after a train last moved the timetable on: a1, b1 on it reached no call and didn't leave",
    ]);
  });
});

describe('noRoutesLeftLocked, on what is left', () => {
  const invariant = noRoutesLeftLocked(layout, trip);
  const inJunction = (time: number, ...events: InterlockingEvent[]): Append => ({
    time,
    stream: areaStreamId(layout, 'junction'),
    events,
  });
  const set = inJunction(1_000, { type: 'routeSet', route: 'J_S1-J_S2', setting: 1 });

  it('says what a train’s lock left held is over, and for which train', () => {
    const lock = inJunction(1_000, {
      type: 'trainRegistered',
      train: 'x9',
      berth: 'J_S2',
      sections: ['J_T3', 'J_T2'],
    });
    expect(invariant.check(history({ appends: [lock] }))).toEqual([
      {
        invariant: 'noRoutesLeftLocked',
        message:
          'When the run ended, area junction held J_T2, J_T3 locked for train x9, for no working still running',
        time: 1_000,
        entity: 'area/junction',
        about: { areas: ['junction'], sections: ['J_T2', 'J_T3'], trains: ['x9'] },
      },
    ]);
    // Of a working still running, it's its own.
    const running: Append = {
      time: 500,
      stream: dispatcherStreamId(trip),
      events: [{ type: 'workingStarted', working: '1T01' }],
    };
    const own = inJunction(1_000, {
      type: 'trainRegistered',
      train: 'u1',
      berth: 'J_S2',
      sections: ['J_T2'],
    });
    expect(invariant.check(history({ appends: [running, own] }))).toEqual([]);
  });

  it('excuses a route for each train that overran in it, and each section suspected in it', () => {
    const overran = ['u1', 'u2'].flatMap((train) => [
      placed(1_100, train, ['J_T3'], 'up'),
      incident(2_000, { kind: 'authorityOverrun', train, display: { end: { signal: 'J_S2' } } }),
    ]);
    expect(invariant.check(history({ records: overran, appends: [set] }))[0]?.expected).toBe(
      'u1, u2 stand in it past the end of authority they overran, until a signaller sends them on (decision 0011)',
    );
    const suspects = ['J_T4', 'J_T3'].map((section) =>
      inJunction(2_000, { type: 'sectionSuspect', section, why: 'detectors' }),
    );
    const healed = [fault(2_500, 'end'), fault(4_000, 'begin')];
    const lies = ['J_T3', 'J_T4'].map((section, i) =>
      railwayFault(1_900, 'begin', i, { kind: 'trackCircuitClear', section }),
    );
    const h = withEntries(history({ records: lies, appends: [set, ...suspects] }), healed);
    expect(invariant.check(h)[0]?.expected).toBe(
      'J_T3 (since 2.0 s), J_T4 (since 2.0 s) were still suspect from before the faults ended, which only a signaller examining the line could clear (decision 0023)',
    );
  });
});
