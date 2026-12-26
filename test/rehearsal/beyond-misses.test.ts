// Milestone 7, T7: the near misses mutation testing found nothing to notice. A limit marks a
// violation `expected`, so a condition that could be dropped from one is a way to excuse a real
// bug. Each limit here is marked once, then asked again with one thing about it changed: another
// train, section or set of points that would have met the condition, the right thing at the wrong
// time, or a violation the limit isn't about.
import type { HistoryEntry } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import type { Indication } from '../../src/field/index.js';
import { areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import { shortestOverlap } from '../../src/layout/index.js';
import type { Approaching, PlantRecord, RailwayFault } from '../../src/plant/index.js';
import {
  limitsOf,
  LIMITS_ON_THE_AREA,
  noticeMsOf,
  withLimits,
  type RailwayViolation,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';
import {
  entered,
  history,
  incident,
  lateBraking,
  left,
  placed,
  withEntries,
  type Append,
} from './histories.js';

const { layout } = timetable('network-rush');
const noticeMs = noticeMsOf('site');

const begin = (
  at: number,
  id: number,
  fault: RailwayFault,
  more: { train?: string; approaching?: Approaching[] } = {},
): PlantRecord => ({ at, type: 'fault', id, phase: 'begin', fault, ...more });
const end = (at: number, id: number, fault: RailwayFault, train?: string): PlantRecord => ({
  at,
  type: 'fault',
  id,
  phase: 'end',
  fault,
  ...(train === undefined ? {} : { train }),
});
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
const inArea = (area: string, time: number, ...events: InterlockingEvent[]): Append => ({
  time,
  stream: areaStreamId(layout, area),
  events,
});
const inJunction = (time: number, ...events: InterlockingEvent[]): Append =>
  inArea('junction', time, ...events);
const section = (id: string, occupied: boolean): Indication => ({ kind: 'section', id, occupied });
const indicated = (time: number, ...values: Indication[]): Append =>
  inJunction(time, { type: 'indicated', values });
const suspectAt = (time: number, id = 'J_T1'): Append =>
  inJunction(time, { type: 'sectionSuspect', section: id, why: 'vanished' });
const delivered = (time: number, path: string, message: object): HistoryEntry => ({
  kind: 'event',
  time,
  node: 'node-1',
  inc: 0,
  event: { type: 'delivered', at: time, path, id: time, message: message as never },
});
const reportIn = (time: number, train: string, more: object = {}): HistoryEntry =>
  delivered(time, '/system/sharding/area/5/junction', {
    type: 'report',
    train,
    sentAt: time - 100,
    speed: 0,
    ...more,
  });
const odometry = (at: number, speed: number, type = 'odometry'): HistoryEntry =>
  delivered(at, '/system/sharding/train/0/u1', { type, train: 'u1', at, speed });
const actor = (type: string, kind: string, time: number, node = 'node-1'): HistoryEntry => ({
  kind: 'event',
  time,
  node,
  inc: 0,
  event: { type, at: time, path: `/system/sharding/${kind}`, seq: 1 },
});
const clusterFault = (time: number, f: Record<string, unknown>, phase = 'begin'): HistoryEntry =>
  ({ kind: 'fault', time, index: 0, phase, fault: { at: time, ...f } }) as HistoryEntry;

/** The limit a violation is marked with, the record and entries put in time order. */
const limit = (
  records: readonly PlantRecord[],
  v: RailwayViolation,
  appends: Append[] = [],
  entries: HistoryEntry[] = [],
) =>
  limitsOf(
    layout,
    withEntries(history({ records: [...records].sort((a, b) => a.at - b.at), appends }), entries),
    { noticeMs },
  )(v)?.limit;

const violation = (
  invariant: string,
  time: number,
  about: RailwayViolation['about'],
): RailwayViolation => ({ invariant, message: invariant, time, about });
/** A train striking the obstruction on a section. */
const strikes = (time: number, train = 'u1', id = 'J_T1') =>
  violation('noCollision', time, { trains: [train], sections: [id] });
/** u1 and u2 on a section at once. */
const collision = (time = 20_000, id = 'J_T1') =>
  violation('noCollision', time, { trains: ['u1', 'u2'], sections: [id] });
const unnoticed = (time: number, id = 'J_T1') =>
  violation('liesNoticed', time, { areas: ['junction'], sections: [id] });

const lie: RailwayFault = { kind: 'trackCircuitClear', section: 'J_T1' };
const obstruction = (id = 'J_T1', offset = 350): RailwayFault => ({
  kind: 'obstruction',
  section: id,
  offset,
});
const heading = (metres: number, speed: number, more: Partial<Approaching> = {}): Approaching => ({
  train: 'u1',
  metres,
  speed,
  braking: 0.7,
  emergencyBraking: 1.2,
  ...more,
});

describe('every limit on striking an obstruction', () => {
  // u1 strikes one it was 100 m short of at 20 m/s: insideBraking, and at once stopUnheard and
  // areaAway if it's asked of those.
  const inside = [
    placed(1_000, 'u1', ['J_T14'], 'down'),
    begin(5_000, 1, obstruction(), { approaching: [heading(100, 20)] }),
  ];
  const unheard = [
    placed(1_000, 'u1', ['J_T14'], 'down'),
    radioCut(1_200, 'u1'),
    begin(5_000, 1, obstruction(), { approaching: [heading(300, 20)] }),
  ];
  const headIn = [
    placed(1_000, 'u1', ['J_T1'], 'up'),
    begin(5_000, 1, obstruction(), { approaching: [heading(300, 20, { headIn: true })] }),
  ];
  const under = [
    begin(1_000, 1, obstruction(), { approaching: [] }),
    begin(2_000, 2, lie),
    hiding(2_000, 2),
    placed(500, 'u1', ['J_T14'], 'down'),
    entered(9_000, 'u1', 'J_T1', 'down'),
  ];
  const bound = Math.floor(shortestOverlap(layout));
  const overran = [
    placed(100, 'u1', ['J_T14'], 'down'),
    lateBraking(200, 'begin', 9, 'u1', bound, 0.5),
    begin(1_000, 1, obstruction(), { approaching: [] }),
    incident(9_000, { kind: 'authorityOverrun', train: 'u1', display: null }),
    entered(9_000, 'u1', 'J_T1', 'down'),
  ];
  const cases = [
    ['insideBraking', inside],
    ['stopUnheard', unheard],
    ['alreadyOccupied', headIn],
    ['unseenUnheard', under],
    ['lateBraking', overran],
  ] as const;

  it.each(cases)(
    '%s marks the strike, and only a strike by one train on one section',
    (name, r) => {
      expect(limit(r, strikes(20_000))).toBe(name);
      for (const v of [
        violation('noUnsafeAuthority', 20_000, { trains: ['u1'], sections: ['J_T1'] }),
        violation('noCollision', 20_000, { trains: ['u1', 'u2'], sections: ['J_T1'] }),
        violation('noCollision', 20_000, { trains: ['u1'], sections: ['J_T1', 'J_T2'] }),
        violation('noCollision', 20_000, { trains: ['u1'] }),
        violation('noCollision', 20_000, { sections: ['J_T1'] }),
      ]) {
        // One too many, or none, isn't a train striking what lay on a section.
        if (name === 'lateBraking' && v.invariant === 'noCollision') continue;
        if (name === 'unseenUnheard' && v.about.trains === undefined) continue;
        expect(limit(r, v)).toBeUndefined();
      }
    },
  );

  it.each(cases.slice(0, 3))('%s asks nothing of one that fell elsewhere, or later', (_, r) => {
    // The one u1 struck fell far ahead of it, heard and with room; the other would excuse it.
    const far = begin(4_000, 7, obstruction(), { approaching: [heading(900, 20)] });
    const moved = (more: Partial<{ at: number; section: string }>): PlantRecord[] =>
      r.map((x) =>
        x.type === 'fault'
          ? {
              ...x,
              at: more.at ?? x.at,
              fault: obstruction(more.section ?? 'J_T1'),
            }
          : x.type === 'radioCut'
            ? { ...x, at: more.at ?? 4_500 }
            : x.type === 'trainPlaced'
              ? placed(1_000, 'u1', ['J_T14'], 'down')
              : x,
      );
    expect(limit([...moved({ section: 'J_T13' }), far], strikes(20_000))).toBeUndefined();
    expect(limit([...moved({ at: 25_000 }), far], strikes(20_000))).toBeUndefined();
  });

  it('asks how the train that struck it was, and not another heading for it too', () => {
    const both = (other: Approaching): PlantRecord[] => [
      placed(1_000, 'u1', ['J_T14'], 'down'),
      placed(1_000, 'u2', ['J_T2'], 'down'),
      begin(5_000, 1, obstruction(), { approaching: [other, heading(900, 20)] }),
      entered(18_500, 'u1', 'J_T1', 'down'),
    ];
    expect(limit(both(heading(100, 20, { train: 'u2' })), strikes(20_000))).toBeUndefined();
    // Nor 12 m short of it at a crawl, inside what a report may be out by.
    expect(limit(both(heading(62, 2, { train: 'u2' })), strikes(20_000))).toBeUndefined();
    // Nor heading for it at all, though u1 heard nothing.
    const only = [
      placed(1_000, 'u1', ['J_T14'], 'down'),
      radioCut(1_200, 'u1'),
      begin(5_000, 1, obstruction(), { approaching: [heading(900, 20, { train: 'u2' })] }),
    ];
    expect(limit(only, strikes(20_000))).toBeUndefined();
    expect(
      limit([...only, entered(18_500, 'u1', 'J_T1', 'down')], strikes(20_000)),
    ).toBeUndefined();
  });
});

describe('unseenUnheard, near misses', () => {
  // u1 on J_T1 from 1 s, its radio cut, the track circuit lying from 2 s; the junction starts
  // again at 3 s.
  const appends = (startsAt: number | null = 3_000): Append[] => [
    indicated(500, section('J_T1', false), section('J_T2', false)),
    ...(startsAt === null ? [] : [inJunction(startsAt, { type: 'started' })]),
    indicated(3_500, section('J_T1', false), section('J_T2', false)),
  ];
  const under: PlantRecord[] = [
    placed(1_000, 'u1', ['J_T1'], 'up'),
    begin(2_000, 1, lie),
    hiding(2_000, 1),
  ];
  const cut = radioCut(1_500, 'u1');

  it('is of a violation naming the train it hid, while it hid it', () => {
    expect(limit([...under, cut], collision(), appends())).toBe('unseenUnheard');
    const others = violation('noCollision', 20_000, { trains: ['u2', 'u3'], sections: ['J_T1'] });
    expect(limit([...under, cut], others, appends())).toBeUndefined();
    // Before the lie began to hide it.
    const later = [
      placed(1_000, 'u1', ['J_T1'], 'up'),
      begin(2_000, 1, lie),
      hiding(25_000, 1),
      cut,
    ];
    expect(limit(later, collision(), appends())).toBeUndefined();
  });

  it('counts the area away only between the train’s coming and the violation', () => {
    for (const startsAt of [600, 25_000]) {
      expect(limit([...under, cut], collision(), appends(startsAt))).toBeUndefined();
    }
    const lost = inJunction(3_000, { type: 'indicationsLost', ids: ['J_T1'] });
    const loses = [...appends(null), lost].sort((a, b) => a.time - b.time);
    expect(limit([...under, cut], collision(), loses)).toBe('unseenUnheard');
    const other = inJunction(3_000, { type: 'indicationsLost', ids: ['J_T2'] });
    const losesOther = [...appends(null), other].sort((a, b) => a.time - b.time);
    expect(limit([...under, cut], collision(), losesOther)).toBeUndefined();
  });

  it('counts a radio fault only on that train’s radio, while it lasted', () => {
    const delay: RailwayFault = { kind: 'radioDelay', train: 0, maxMs: 8_000 };
    const on = { train: 'u1' };
    const marked = (...faults: PlantRecord[]) =>
      limit([...under, ...faults], collision(), appends());
    expect(marked(begin(1_500, 3, delay, on))).toBe('unseenUnheard');
    // Over before the lie, begun after the violation, or no fault of the radio's.
    expect(marked(begin(500, 3, delay, on), end(900, 3, delay, 'u1'))).toBeUndefined();
    expect(marked(begin(25_000, 3, delay, on))).toBeUndefined();
    expect(marked(lateBraking(1_500, 'begin', 3, 'u1', 20, 0.5))).toBeUndefined();
    // Two at once, and one of them over: the other lasts.
    expect(
      marked(begin(500, 3, delay, on), begin(500, 4, delay, on), end(900, 4, delay, 'u1')),
    ).toBe('unseenUnheard');
    expect(
      marked(begin(500, 3, delay, on), begin(500, 4, delay, on), end(900, 3, delay, 'u1')),
    ).toBe('unseenUnheard');
  });

  it('counts frames lost between the nodes only while they were', () => {
    const marked = (...faults: HistoryEntry[]) => limit(under, collision(), appends(), faults);
    const lose = (ms: number) => ({ lose: { between: ['plant', 'node-1'], rate: 0.5 }, ms });
    expect(marked(clusterFault(1_500, lose(5_000)))).toBe('unseenUnheard');
    expect(marked(clusterFault(25_000, lose(5_000)))).toBeUndefined();
    const over = [clusterFault(100, lose(1_500)), clusterFault(1_600, lose(1_500), 'end')];
    expect(marked(...over)).toBeUndefined();
  });

  it('counts a train unplaced only since a start after it came, and before the violation', () => {
    // Under the lie from its placing at 2.5 s, its radio working, with a start beside it.
    const came = [begin(2_000, 1, lie), hiding(2_000, 1), placed(2_500, 'u1', ['J_T1'], 'up')];
    const at = (startsAt: number, time: number) =>
      limit(came, collision(time), [
        indicated(500, section('J_T1', false)),
        inJunction(startsAt, { type: 'started' }),
      ]);
    expect(at(3_000, 6_000)).toBe('unseenUnheard');
    expect(at(2_000, 6_000)).toBeUndefined();
    expect(at(8_000, 6_000)).toBeUndefined();
    // As long as a report's interval after it.
    expect(at(3_000, 8_000)).toBe('unseenUnheard');
  });

  it('takes a train that came by its own way for seen, whatever came by another', () => {
    // u1 ran on from J_T14 under the lie, its tail clear of it by 4 s, so J_T14 went clear.
    const ran = (clearsAt: number | null, train = 'u1'): PlantRecord[] => [
      radioCut(500, 'u1'),
      placed(1_000, train, ['J_T14'], 'up'),
      ...(train === 'u1' ? [] : [placed(1_000, 'u1', ['J_T3'], 'up'), left(1_500, 'u1', 'J_T3')]),
      begin(2_000, 1, lie),
      hiding(2_000, 1),
      entered(3_000, 'u1', 'J_T1', 'down'),
      ...(clearsAt === null ? [] : [left(clearsAt, train, 'J_T14')]),
    ];
    const known = [indicated(400, section('J_T1', false), section('J_T14', false))];
    expect(limit(ran(null), collision(), known)).toBe('unseenUnheard');
    expect(limit(ran(4_000), collision(), known)).toBeUndefined();
    // Still standing there at the violation, and gone since.
    expect(limit(ran(25_000), collision(), known)).toBe('unseenUnheard');
    // Another train standing behind it is no tail of its own.
    expect(limit(ran(null, 'u3'), collision(), known)).toBeUndefined();
    // Nor a section it ran on to since it came.
    const on = [...ran(4_000), entered(5_000, 'u1', 'J_T2', 'down')];
    expect(limit(on, collision(), known)).toBeUndefined();
  });

  it('is fooled by a failed track circuit only next to it, and only as the lie began', () => {
    const seen = [
      indicated(1_100, section('J_T1', true)),
      indicated(2_000, section('J_T1', false)),
    ];
    const failed = (from: number, to: number | null, id = 'J_T2', leaves?: number) => {
      const fault: RailwayFault = { kind: 'trackCircuitFailed', section: id };
      const records = [
        placed(1_000, 'u1', ['J_T1'], 'up'),
        radioCut(1_200, 'u1'),
        begin(from, 2, fault),
        ...(to === null ? [] : [end(to, 2, fault)]),
        begin(2_000, 1, lie),
        hiding(2_000, 1),
        ...(leaves === undefined ? [] : [left(leaves, 'u1', 'J_T1')]),
      ];
      return limit(records, collision(), seen);
    };
    expect(failed(1_500, null)).toBe('unseenUnheard');
    expect(failed(1_500, 5_000)).toBe('unseenUnheard');
    // Repaired before the lie, failed only after, on a section not beside it, or the train gone.
    expect(failed(1_500, 1_800)).toBeUndefined();
    expect(failed(5_000, null)).toBeUndefined();
    expect(failed(1_500, null, 'J_T8')).toBeUndefined();
    expect(failed(1_500, null, 'J_T2', 10_000)).toBeUndefined();
    expect(failed(1_500, null, 'J_T2', 25_000)).toBe('unseenUnheard');
  });

  it('is fooled only by what is beside the section the lie is on, wherever that is', () => {
    // u1 stands on J_T8: J_T7 is beside it, and J_T2, beside J_T1, is nowhere near.
    const failed = (id: string) =>
      limit(
        [
          placed(1_000, 'u1', ['J_T8'], 'down'),
          radioCut(1_200, 'u1'),
          begin(1_500, 2, { kind: 'trackCircuitFailed', section: id }),
          begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T8' }),
          hiding(2_000, 1),
        ],
        collision(20_000, 'J_T8'),
        [indicated(1_100, section('J_T8', true)), indicated(2_000, section('J_T8', false))],
      );
    expect(failed('J_T7')).toBe('unseenUnheard');
    expect(failed('J_T2')).toBeUndefined();
    expect(failed('J_T1')).toBeUndefined();
  });

  it('is fooled by an obstruction next to it as by a failed track circuit (milestone 7, T8)', () => {
    // Seed 725 of chaos lies on Little Railway. Here u1 stands on J_T7. J_T8 is beside it, and
    // shares its track circuit with J_T9 across the crossing, so what's on either reads on J_T8.
    const seen = [
      indicated(1_100, section('J_T7', true)),
      indicated(2_000, section('J_T7', false)),
    ];
    const beside = (fault: RailwayFault, from: number, to: number | null = null, heard = false) =>
      limit(
        [
          placed(1_000, 'u1', ['J_T7'], 'down'),
          ...(heard ? [] : [radioCut(1_200, 'u1')]),
          begin(from, 2, fault),
          ...(to === null ? [] : [end(to, 2, fault)]),
          begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T7' }),
          hiding(2_000, 1),
        ],
        collision(20_000, 'J_T7'),
        seen,
      );
    const tree = (id: string): RailwayFault => ({ kind: 'obstruction', section: id, offset: 50 });
    expect(beside(tree('J_T8'), 1_500)).toBe('unseenUnheard');
    expect(beside(tree('J_T9'), 1_500)).toBe('unseenUnheard');
    expect(beside({ kind: 'trackCircuitFailed', section: 'J_T9' }, 1_500)).toBe('unseenUnheard');
    // On a section beside the crossing's other half only, there before u1 came, gone before the
    // lie, or there only since: nothing looked like u1 moving on. Nor is a train heard beyond it.
    expect(beside(tree('J_T10'), 1_500)).toBeUndefined();
    expect(beside(tree('J_T8'), 500)).toBeUndefined();
    expect(beside(tree('J_T8'), 1_500, 1_800)).toBeUndefined();
    expect(beside(tree('J_T8'), 5_000)).toBeUndefined();
    expect(beside(tree('J_T8'), 1_500, null, true)).toBeUndefined();
  });

  it('takes a train for nothing come in only if it was there before the lie', () => {
    // J_T1 read occupied, with nothing come in, until the lie; u1 came on under it, unheard, and
    // its tail left J_T14, so the area could see it come.
    const came = (at: number) =>
      limit(
        [
          radioCut(500, 'u1'),
          placed(1_000, 'u1', ['J_T14'], 'down'),
          entered(at, 'u1', 'J_T1', 'down'),
          left(4_000, 'u1', 'J_T14'),
          begin(2_000, 1, lie),
          hiding(2_000, 1),
        ],
        collision(),
        [
          indicated(400, section('J_T1', false), section('J_T14', false), section('J_T2', false)),
          indicated(1_800, section('J_T1', true)),
          indicated(2_010, section('J_T1', false)),
        ],
      );
    expect(came(1_700)).toBe('unseenUnheard');
    expect(came(3_000)).toBeUndefined();
  });

  it('takes the lie for a tail leaving only from the train that had moved on by then', () => {
    const seen = [
      indicated(1_100, section('J_T1', true)),
      indicated(2_000, section('J_T1', false)),
    ];
    const moved = (...more: PlantRecord[]) =>
      limit(
        [placed(1_000, 'u1', ['J_T1'], 'up'), radioCut(1_200, 'u1'), ...under.slice(1), ...more],
        collision(),
        seen,
      );
    expect(moved(entered(1_500, 'u1', 'J_T2', 'up'))).toBe('unseenUnheard');
    // Another train on the next section, u1 on it only after, or back from it before.
    expect(moved(placed(1_500, 'u3', ['J_T2'], 'up'))).toBeUndefined();
    expect(moved(entered(5_000, 'u1', 'J_T2', 'up'))).toBeUndefined();
    expect(moved(entered(1_500, 'u1', 'J_T2', 'up'), left(1_800, 'u1', 'J_T2'))).toBeUndefined();
    expect(moved(entered(1_500, 'u1', 'J_T2', 'up'), left(9_000, 'u1', 'J_T2'))).toBe(
      'unseenUnheard',
    );
    // Nor on a section that isn't beside it.
    expect(moved(entered(1_500, 'u1', 'J_T8', 'up'))).toBeUndefined();
  });

  it('counts a moving tail heard by how far the train ran, past its margin and a tick more', () => {
    // u1 at 5 m/s: a report's margin is 10 m and 10 m more, and a tick's running is 0.5 m.
    const seen = [
      indicated(1_100, section('J_T1', true)),
      indicated(5_000, section('J_T1', false)),
    ];
    const ran = (metres: number, more: HistoryEntry[] = []) =>
      limit(
        [
          placed(1_000, 'u1', ['J_T1'], 'up'),
          entered(1_500, 'u1', 'J_T2', 'up'),
          begin(5_000, 1, lie),
          hiding(5_000, 1),
          left(5_400 + metres * 200, 'u1', 'J_T1'),
        ],
        collision(5_600),
        seen,
        [odometry(1_000, 5), reportIn(5_500, 'u1', { speed: 5 }), ...more],
      );
    expect(ran(19)).toBe('unseenUnheard');
    expect(ran(20.4)).toBe('unseenUnheard');
    expect(ran(20.6)).toBeUndefined();
    // What it ran before the report takes nothing off what it ran since.
    expect(ran(20.6, [odometry(500, 50)])).toBeUndefined();
    // Not by a reading told twice, a message that is no reading, or one from after it had left.
    expect(ran(19, [odometry(5_450, 5), odometry(5_450, 5)])).toBe('unseenUnheard');
    expect(ran(19, [odometry(5_450, 50, 'other')])).toBe('unseenUnheard');
    expect(ran(19, [odometry(60_000, 50)])).toBe('unseenUnheard');
  });

  it('counts a standing tail heard by where the report says it was, whichever way it faces', () => {
    const seen = [
      indicated(1_100, section('J_T1', true)),
      indicated(5_000, section('J_T1', false)),
    ];
    // u1, 100 m long, its head in J_T2, which is as long, facing down it: as far in from its first
    // end as its tail is out of the other.
    const says = (at: number, tail: number, more: object = {}) =>
      reportIn(at, 'u1', {
        head: { section: 'J_T2', offset: tail, direction: 'down' },
        length: 100,
        ...more,
      });
    const stands = (...reports: HistoryEntry[]) =>
      limit(
        [
          placed(1_000, 'u1', ['J_T1'], 'up'),
          entered(1_500, 'u1', 'J_T2', 'up'),
          begin(5_000, 1, lie),
          hiding(5_000, 1),
        ],
        collision(),
        seen,
        reports,
      );
    expect(stands(says(5_500, 9))).toBe('unseenUnheard');
    expect(stands(says(5_500, 11))).toBeUndefined();
    // From either side of the reading, only by a train standing all along, and there by then.
    expect(stands(says(4_000, 9), says(5_500, 9))).toBeUndefined();
    expect(stands(says(4_000, 9, { sentAt: 1_400 - 500 }), says(5_500, 9))).toBe('unseenUnheard');
    expect(stands(says(4_000, 9, { speed: 1 }), says(5_500, 9))).toBe('unseenUnheard');
    expect(stands(says(4_000, 9), says(5_500, 9, { speed: 1 }))).toBe('unseenUnheard');
  });

  it('marks a crossing’s lie over a train on its other section', () => {
    // J_T8 and J_T9 share a track circuit, as the two halves of a diamond.
    const crossing = [
      radioCut(1_500, 'u1'),
      begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T9' }),
      hiding(2_000, 1),
      placed(2_500, 'u1', ['J_T8'], 'down'),
    ];
    const up = [indicated(500, section('J_T8', false), section('J_T9', false))];
    expect(limit(crossing, collision(20_000, 'J_T8'), up)).toBe('unseenUnheard');
    expect(limit(crossing, collision(20_000, 'J_T10'), up)).toBeUndefined();
  });

  it('counts a train unheard until its own computer and radio run', () => {
    const judged = (...entries: HistoryEntry[]) => limit(under, collision(), appends(), entries);
    const computer = (type: string, time: number, node?: string) =>
      actor(type, 'train/0/u1', time, node);
    const radio = actor('spawned', 'radio/0/u1', 100);
    const stop = (node: string): HistoryEntry => ({
      kind: 'stop',
      time: 800,
      node,
      inc: 0,
      why: 'killed',
    });
    expect(judged(radio, computer('spawned', 200))).toBeUndefined();
    // Gone before the train was placed: stopped, failed, or its node with it.
    expect(judged(radio, computer('spawned', 200), computer('stopped', 800))).toBe('unseenUnheard');
    expect(judged(radio, computer('spawned', 200), computer('failed', 800))).toBe('unseenUnheard');
    expect(judged(radio, computer('spawned', 200), stop('node-1'))).toBe('unseenUnheard');
    // Not if another node stopped, or it went only once the train had been placed.
    expect(judged(radio, computer('spawned', 200), stop('node-2'))).toBeUndefined();
    expect(judged(radio, computer('spawned', 200), computer('stopped', 1_100))).toBeUndefined();
    // Nor for anything else that happens to it.
    expect(judged(radio, computer('spawned', 200), odometry(800, 0))).toBeUndefined();
    // Only another train's ever ran.
    expect(judged(radio, actor('spawned', 'train/0/u3', 200))).toBe('unseenUnheard');
  });
});

describe('unseenUnheard over an obstruction, near misses', () => {
  const up = [indicated(500, section('J_T1', false))];
  const over = (more: PlantRecord[]): PlantRecord[] => [
    begin(2_000, 2, lie),
    hiding(2_000, 2),
    ...more,
  ];

  it('is one on the section the lie is on, there while it lied', () => {
    const fell = begin(1_000, 1, obstruction(), { approaching: [] });
    expect(limit(over([fell]), unnoticed(5_000), up)).toBe('unseenUnheard');
    const elsewhere = begin(1_000, 1, obstruction('J_T13'), { approaching: [] });
    expect(limit(over([elsewhere]), unnoticed(5_000), up)).toBeUndefined();
    expect(limit(over([fell, end(1_500, 1, obstruction())]), unnoticed(5_000), up)).toBeUndefined();
  });

  it('is struck by a train on the section as it struck, that came on under the lie', () => {
    const on = (...spans: PlantRecord[]) =>
      over([
        begin(1_000, 1, obstruction(), { approaching: [] }),
        placed(500, 'u1', ['J_T14'], 'down'),
        ...spans,
      ]);
    const came = entered(9_000, 'u1', 'J_T1', 'down');
    expect(limit(on(came), strikes(15_000), up)).toBe('unseenUnheard');
    expect(limit(on(came), strikes(8_000), up)).toBeUndefined();
    expect(limit(on(came, left(12_000, 'u1', 'J_T1')), strikes(15_000), up)).toBeUndefined();
    expect(limit(on(came, left(18_000, 'u1', 'J_T1')), strikes(15_000), up)).toBe('unseenUnheard');
  });

  describe('struck once the lie had ended (milestone 7, T8)', () => {
    // Seed 444 of chaos heavy on Little Railway: the lie ended 0.7 s before a1 ran on. Here it
    // hides from 20 s to 40 s an obstruction that fell at 10 s, and u1 runs on, to strike at 50 s.
    const lies = (id = 'J_T1', until = 40_000): PlantRecord[] => [
      begin(20_000, 2, { kind: 'trackCircuitClear', section: id }),
      hiding(20_000, 2),
      hiding(until, 2, false),
    ];
    const struck = (
      at: number,
      more: {
        fell?: number;
        on?: string;
        gone?: number;
        lie?: PlantRecord[];
        spans?: PlantRecord[];
        seen?: Append[];
        v?: RailwayViolation;
        entries?: HistoryEntry[];
      } = {},
    ) =>
      limit(
        [
          placed(500, 'u1', ['J_T14'], 'down'),
          begin(more.fell ?? 10_000, 1, obstruction(more.on), { approaching: [] }),
          ...(more.gone === undefined ? [] : [end(more.gone, 1, obstruction())]),
          ...(more.lie ?? lies()),
          entered(at, 'u1', 'J_T1', 'down'),
          ...(more.spans ?? []),
        ],
        more.v ?? strikes(50_000),
        more.seen ?? up,
        more.entries,
      );

    it('is one u1 ran onto under the lie, or within noticeMs of its end', () => {
      expect(struck(40_700)).toBe('unseenUnheard');
      expect(struck(40_000 + noticeMs)).toBe('unseenUnheard');
      expect(struck(30_000)).toBe('unseenUnheard');
      expect(struck(20_000)).toBe('unseenUnheard');
      // Any later, and the area had the time to see it, and to stop u1.
      expect(struck(40_100 + noticeMs)).toBeUndefined();
      // There before the lie, u1 was seen to come.
      expect(struck(19_900)).toBeUndefined();
      // However long u1 then took to reach it.
      expect(struck(40_700, { v: strikes(200_000) })).toBe('unseenUnheard');
    });

    it('counts from the area’s being back, if it was away as the lie ended', () => {
      // The disk under the junction's node hangs from 39 s to 43 s, then from 30 s to 34 s.
      const hangs = (from: number) => [
        clusterFault(from, { disk: 'hang', node: 'node-1', ms: 4_000 }),
      ];
      const seen = [...up, inJunction(1_000, { type: 'started', correspondence: true })];
      const at = 42_900 + noticeMs;
      const on = { seen, v: strikes(60_000) };
      const node = actor('spawned', 'area/5/junction', 900);
      expect(struck(at, { ...on, entries: [node, ...hangs(39_000)] })).toBe('unseenUnheard');
      expect(struck(at + 200, { ...on, entries: [node, ...hangs(39_000)] })).toBeUndefined();
      expect(struck(at, { ...on, entries: [node, ...hangs(30_000)] })).toBeUndefined();
      expect(struck(at, { ...on, entries: [node] })).toBeUndefined();
      // Away only before the lie ended, or only after, it knew as soon as it would have.
      expect(struck(40_700, { ...on, entries: [node, ...hangs(30_000)] })).toBe('unseenUnheard');
      expect(struck(43_500, { ...on, entries: [node, ...hangs(41_000)] })).toBeUndefined();
      // Fallen while it was away, but once the lie had ended: the lie hid nothing.
      const fell = { ...on, fell: 41_000, entries: [node, ...hangs(39_000)] };
      expect(struck(at, fell)).toBeUndefined();
    });

    it('gives way to a limit that says more of it', () => {
      const shown = [...up, indicated(40_010, section('J_T1', true))];
      const hides = [lies()[0] as PlantRecord, hiding(25_000, 2), hiding(40_000, 2, false)];
      const fell = { fell: 25_000, lie: hides, seen: shown };
      expect(struck(40_700, fell)).toBe('unseenUnheard');
      expect(struck(40_700, { ...fell, spans: [radioCut(35_000, 'u1')] })).toBe('stopUnheard');
    });

    it('is by the train the violation names, on the section still', () => {
      const v = strikes(50_000, 'u2');
      expect(struck(40_700, { v })).toBeUndefined();
      expect(struck(40_700, { v: collision(50_000) })).toBeUndefined();
      expect(struck(40_700, { spans: [left(45_000, 'u1', 'J_T1')] })).toBeUndefined();
      expect(struck(40_700, { spans: [left(60_000, 'u1', 'J_T1')] })).toBe('unseenUnheard');
      // Its head on into the next section since, for its coming onto this one is what counts.
      expect(struck(40_700, { spans: [entered(48_000, 'u1', 'J_T2', 'down')] })).toBe(
        'unseenUnheard',
      );
    });

    it('is of an obstruction the lie hid, there still, by a lie on its section’s track circuit', () => {
      // It fell once the lie had ended, with u1 past where the area could take it for u1.
      expect(struck(30_000, { fell: 45_000 })).not.toBe('unseenUnheard');
      expect(struck(40_700, { gone: 45_000 })).toBeUndefined();
      expect(struck(40_700, { gone: 55_000 })).toBe('unseenUnheard');
      expect(struck(40_700, { on: 'J_T13' })).toBeUndefined();
      expect(struck(40_700, { lie: lies('J_T13') })).toBeUndefined();
      const counter: PlantRecord[] = [
        begin(20_000, 2, { kind: 'axleCounterClear', section: 'J_T1' }),
        hiding(20_000, 2),
        hiding(40_000, 2, false),
      ];
      expect(struck(40_700, { lie: counter })).toBeUndefined();
    });

    it('is not one the area could tell from the obstruction going, or suspected as u1 ran on', () => {
      // Seen to come with nothing near, it cleared as a failed track circuit does.
      const nothing = [
        ...up,
        indicated(10_010, section('J_T1', true)),
        indicated(20_010, section('J_T1', false)),
      ];
      expect(struck(40_700, { seen: nothing })).toBe('unseenUnheard');
      // Found occupied, it may have been a train the area didn't know.
      expect(struck(40_700, { seen: nothing.slice(1) })).toBeUndefined();
      const clears = inJunction(39_000, {
        type: 'suspicionCleared',
        section: 'J_T1',
        why: 'sequence',
      });
      const suspected = [...nothing, suspectAt(30_000)];
      expect(struck(40_700, { seen: suspected })).toBeUndefined();
      expect(struck(40_700, { seen: [...suspected, clears] })).toBe('unseenUnheard');
      // Believed occupied again before the lie ended, or before u1 ran on under it.
      const again = [...nothing, indicated(35_000, section('J_T1', true))];
      expect(struck(40_700, { seen: again })).toBeUndefined();
      expect(struck(38_000, { seen: again })).toBeUndefined();
      expect(struck(30_000, { seen: again })).toBe('unseenUnheard');
      // Suspected only once u1 was on it, of u1 itself, as its own tail left the section behind.
      expect(struck(40_700, { seen: [...nothing, suspectAt(45_000)] })).toBe('unseenUnheard');
    });
  });

  it('is struck on the half of a crossing it lay on, not the other the lie read clear too', () => {
    const records = [
      placed(500, 'u1', ['J_T12'], 'down'),
      begin(1_000, 1, obstruction('J_T9'), { approaching: [] }),
      begin(2_000, 2, { kind: 'trackCircuitClear', section: 'J_T8' }),
      hiding(2_000, 2),
      entered(9_000, 'u1', 'J_T9', 'down'),
    ];
    const clear = [indicated(400, section('J_T8', false), section('J_T9', false))];
    expect(limit(records, strikes(15_000, 'u1', 'J_T9'), clear)).toBe('unseenUnheard');
    expect(limit(records, strikes(15_000, 'u1', 'J_T8'), clear)).toBeUndefined();
  });

  it('is not for points moving with a train there too, though the violation names none', () => {
    const records = [
      placed(500, 'u1', ['J_T3'], 'up'),
      begin(1_000, 1, obstruction('J_T3', 50), { approaching: [] }),
      begin(2_000, 2, { kind: 'trackCircuitClear', section: 'J_T3' }),
      hiding(2_000, 2),
    ];
    const v = violation('noPointsUnderTrain', 10_000, { points: ['J_P1'], sections: ['J_T3'] });
    expect(limit(records, v)).toBeUndefined();
  });

  it('is not one the area had seen come, and suspected as it cleared', () => {
    // u1 leaves J_T1 with an obstruction on it, says it's past, and the lie begins at 20 s.
    const behind = [
      placed(500, 'u1', ['J_T1'], 'up'),
      begin(3_000, 1, obstruction(), { approaching: [] }),
      entered(5_000, 'u1', 'J_T2', 'up'),
      left(8_000, 'u1', 'J_T1'),
      begin(20_000, 2, lie),
      hiding(20_000, 2),
    ];
    const comes = [
      indicated(400, section('J_T1', false)),
      inJunction(450, { type: 'trainRegistered', train: 'u1', berth: 'J_S1' }),
      indicated(500, section('J_T1', true)),
      indicated(20_010, section('J_T1', false)),
    ];
    const past = [reportIn(10_000, 'u1')];
    expect(limit(behind, unnoticed(23_000), comes, past)).toBe('unseenUnheard');
    expect(limit(behind, unnoticed(23_000), [...comes, suspectAt(20_500)], past)).toBeUndefined();
    // Cleared by a report since, but a train had been there while it lay.
    const clears = inJunction(21_000, { type: 'suspicionCleared', section: 'J_T1', why: 'report' });
    const twice = [...comes, suspectAt(20_500), clears];
    expect(limit(behind, unnoticed(23_600), twice, past)).toBeUndefined();
  });

  it('is not one a report cleared only before the lie', () => {
    const records = [
      begin(3_000, 1, obstruction(), { approaching: [] }),
      begin(20_000, 2, lie),
      hiding(20_000, 2),
    ];
    const clears = (time: number) =>
      inJunction(time, { type: 'suspicionCleared', section: 'J_T1', why: 'report' });
    const comes = [
      indicated(400, section('J_T1', false)),
      inJunction(450, { type: 'trainRegistered', train: 'u1', berth: 'J_S1' }),
      indicated(3_010, section('J_T1', true)),
    ];
    const suspected = [...comes, indicated(20_010, section('J_T1', false)), suspectAt(20_600)];
    const after = [...suspected, clears(20_700)];
    expect(limit(records, unnoticed(23_600), after)).toBe('unseenUnheard');
    const before = [...comes, suspectAt(9_000), clears(10_000), ...suspected.slice(3)];
    expect(limit(records, unnoticed(20_500), before)).toBeUndefined();
  });
});

describe('bothDetectors and resetOverTrain, near misses', () => {
  it('needs both detectors of one section to lie', () => {
    const records = (counter: string, hidesAt = 3_000) => [
      placed(1_000, 'u1', ['J_T2'], 'up'),
      begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T2' }),
      hiding(2_000, 1),
      begin(3_000, 2, { kind: 'axleCounterClear', section: counter }),
      hiding(hidesAt, 2),
    ];
    const v = violation('noCollision', 20_000, {
      trains: ['u1', 'u2'],
      sections: ['J_T2', 'J_T3'],
    });
    expect(limit(records('J_T2'), v)).toBe('bothDetectors');
    expect(limit(records('J_T3'), v)).toBeUndefined();
    expect(limit(records('J_T2', 25_000), v)).toBeUndefined();
  });

  it('needs a reset, before the violation, with the lie hiding a train on that section', () => {
    const count = (at: number, cause: 'reset' | 'counted' = 'reset'): PlantRecord => ({
      at,
      type: 'axleCount',
      section: 'J_T2',
      count: 0,
      disturbed: false,
      cause,
    });
    const lies = [
      begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T2' }),
      hiding(2_000, 1),
      hiding(9_000, 1, false),
    ];
    const there = placed(1_000, 'u1', ['J_T2'], 'up');
    const v = collision(12_000, 'J_T2');
    expect(limit([there, ...lies, count(5_000)], v)).toBe('resetOverTrain');
    expect(limit([there, left(8_000, 'u1', 'J_T2'), ...lies, count(5_000)], v)).toBe(
      'resetOverTrain',
    );
    for (const records of [
      [there, ...lies, count(5_000, 'counted')],
      // Once the lie had stopped, or with the train gone, not come, or on another section.
      [there, ...lies, count(10_000)],
      [there, left(4_000, 'u1', 'J_T2'), ...lies, count(5_000)],
      [placed(6_000, 'u1', ['J_T2'], 'up'), ...lies, count(5_000)],
      [placed(1_000, 'u1', ['J_T3'], 'up'), ...lies, count(5_000)],
      // Or with a lie that hid nothing.
      [there, ...lies.slice(0, 1), count(5_000)],
    ]) {
      expect(limit(records, v)).toBeUndefined();
    }
    // After the violation, or on a section it isn't about.
    expect(limit([there, ...lies, count(5_000)], collision(4_000, 'J_T2'))).toBeUndefined();
    expect(limit([there, ...lies, count(5_000)], collision(12_000, 'J_T3'))).toBeUndefined();
  });
});

describe('the limits on lying points, near misses', () => {
  const runThrough = (points = 'J_P1', time = 20_000) =>
    violation('noRunThrough', time, { trains: ['u1'], points: [points] });
  const motor = (points = 'J_P1'): RailwayFault => ({ kind: 'pointsStuck', points });
  const bypass = (points = 'J_P1'): RailwayFault => ({ kind: 'detectionBypassed', points });
  const stuck = (position: 'normal' | 'reverse' = 'reverse', points = 'J_P1'): RailwayFault => ({
    kind: 'detectionStuck',
    points,
    position,
  });

  it('takes stuck detection over from a bypass on the same stuck points, before it', () => {
    const over = (...before: PlantRecord[]) =>
      limit([...before, begin(3_000, 3, stuck()), hiding(3_000, 3)], runThrough());
    const motorSticks = begin(1_000, 1, motor());
    expect(over(motorSticks, begin(1_000, 2, bypass()), end(3_000, 2, bypass()))).toBe(
      'bypassedAndStuck',
    );
    // Another set's bypass, another lie on these, or a bypass begun since.
    expect(over(motorSticks, begin(1_000, 2, bypass('J_P2')))).toBeUndefined();
    expect(over(motorSticks, begin(1_000, 2, stuck('normal')))).toBeUndefined();
    expect(over(motorSticks, begin(5_000, 2, bypass()))).toBeUndefined();
    // The motor freed before the detection stuck: it lay where it was thrown by then.
    expect(over(motorSticks, begin(1_000, 2, bypass()), end(2_000, 1, motor()))).toBeUndefined();
  });

  it('is mid throw only from the throw’s beginning until the points lay where they went', () => {
    const moving: PlantRecord = {
      at: 1_000,
      type: 'pointsMoving',
      points: 'J_P1',
      to: 'reverse',
      throwMs: 5_000,
    };
    const lay = (at: number, position: 'normal' | 'reverse' = 'reverse'): PlantRecord => ({
      at,
      type: 'pointsDetected',
      points: 'J_P1',
      position,
    });
    const mid = (began: number, hid: number, until: number, ...more: PlantRecord[]) =>
      limit(
        [moving, begin(began, 1, stuck()), hiding(hid, 1), hiding(until, 1, false), ...more],
        runThrough('J_P1', 5_000),
      );
    expect(mid(4_000, 4_000, 6_000, lay(6_000))).toBe('stuckMidThrow');
    // Stuck there before the throw, though it hid nothing until the points left it.
    expect(mid(500, 2_000, 6_000, lay(6_000))).toBeUndefined();
    // Hiding on, once they lay there; seen there again later is no second arrival.
    expect(mid(4_000, 4_000, 7_000, lay(6_000))).toBeUndefined();
    expect(mid(4_000, 4_000, 7_000, lay(6_000), lay(8_000))).toBeUndefined();
    // Come back to lie where they'd come from: they never got there.
    expect(mid(4_000, 4_000, 6_000, lay(6_000, 'normal'))).toBeUndefined();
  });

  it('counts points stuck while their own area was away, and back before the violation', () => {
    const records = (points = 'J_P1', ...more: PlantRecord[]) => [
      begin(1_000, 1, motor(points)),
      begin(2_000, 2, stuck('reverse', points)),
      hiding(2_000, 2),
      ...more,
    ];
    const back = (time: number, area = 'junction') => inArea(area, time, { type: 'started' });
    expect(limit(records(), runThrough(), [back(5_000)])).toBe('areaAway');
    expect(limit(records(), runThrough(), [back(25_000)])).toBeUndefined();
    // The single's own points: the junction's being away is nothing to them.
    expect(limit(records('L_P1'), runThrough('L_P1'), [back(5_000, 'single')])).toBe('areaAway');
    expect(limit(records('L_P1'), runThrough('L_P1'), [back(5_000)])).toBeUndefined();
    // Lost only its indications of them.
    const lost = (id: string) => inJunction(5_000, { type: 'indicationsLost', ids: [id] });
    expect(limit(records(), runThrough(), [lost('J_P1')])).toBe('areaAway');
    expect(limit(records(), runThrough(), [lost('J_P2')])).toBeUndefined();
    // The motor freed before the detection stuck, only after, or stuck only since.
    const freed = (at: number) => records('J_P1', end(at, 1, motor()));
    expect(limit(freed(1_500), runThrough(), [back(5_000)])).toBeUndefined();
    expect(limit(freed(3_000), runThrough(), [back(5_000)])).toBe('areaAway');
    const since = [begin(2_000, 2, stuck()), hiding(2_000, 2), begin(3_000, 1, motor())];
    expect(limit(since, runThrough(), [back(5_000)])).toBeUndefined();
  });
});

describe('areaAway and stopUnheard, near misses', () => {
  it('counts an area away only as the obstruction fell', () => {
    const records = [
      placed(1_000, 'u1', ['J_T14'], 'down'),
      begin(5_000, 1, obstruction(), { approaching: [heading(360, 20)] }),
    ];
    const away = (from: number, back: number) => {
      const appends = [
        inJunction(500, { type: 'started' }),
        inJunction(back, { type: 'started' }),
      ] as Append[];
      const gone: HistoryEntry = {
        kind: 'stop',
        time: from,
        node: 'node-1',
        inc: 0,
        why: 'killed',
      };
      return limit(records, strikes(22_000), appends, [gone]);
    };
    expect(away(2_000, 12_000)).toBe('areaAway');
    expect(away(6_000, 16_000)).toBeUndefined();
  });

  it('counts an area away only for the obstruction struck, ahead of the train that struck it', () => {
    const gone: HistoryEntry = { kind: 'stop', time: 2_000, node: 'node-1', inc: 0, why: 'killed' };
    const appends = [inJunction(500, { type: 'started' }), inJunction(12_000, { type: 'started' })];
    const struck = (...fell: PlantRecord[]) =>
      limit([placed(1_000, 'u1', ['J_T14'], 'down'), ...fell], strikes(22_000), appends, [gone]);
    const near = heading(360, 20);
    const far = heading(900, 20);
    expect(struck(begin(5_000, 1, obstruction(), { approaching: [near] }))).toBe('areaAway');
    // One fell as near on another section, or as near ahead of another train, or after the strike.
    const one = begin(5_000, 1, obstruction(), { approaching: [far] });
    expect(
      struck(one, begin(5_000, 7, obstruction('J_T13'), { approaching: [near] })),
    ).toBeUndefined();
    const other = { ...near, train: 'u2' };
    expect(struck(begin(5_000, 1, obstruction(), { approaching: [other, far] }))).toBeUndefined();
  });

  it('counts no obstruction that fell since the strike, with the area away again', () => {
    const gone = (time: number): HistoryEntry => ({
      kind: 'stop',
      time,
      node: 'node-1',
      inc: 0,
      why: 'killed',
    });
    const appends = [500, 12_000, 35_000].map((t) => inJunction(t, { type: 'started' }));
    const records = [
      placed(1_000, 'u1', ['J_T14'], 'down'),
      begin(5_000, 1, obstruction(), { approaching: [heading(900, 20)] }),
      begin(25_000, 7, obstruction(), { approaching: [heading(360, 20)] }),
    ];
    const entries = [gone(2_000), gone(24_000)];
    expect(limit(records, strikes(22_000), appends, entries)).toBeUndefined();
    expect(limit(records, strikes(40_000), appends, entries)).toBe('areaAway');
  });

  it('keeps a train unheard while any one cause of it lasts', () => {
    const cut: RailwayFault = { kind: 'radioCut', train: 0 };
    const on = { train: 'u1' };
    const struck = (...causes: PlantRecord[]) =>
      limit(
        [
          placed(1_000, 'u1', ['J_T14'], 'down'),
          begin(30_000, 1, obstruction(), { approaching: [heading(900, 13)] }),
          ...causes,
        ],
        strikes(44_000),
      );
    const byHand = [radioCut(1_200, 'u1'), radioCut(35_000, 'u1', false)];
    expect(struck(...byHand)).toBeUndefined();
    expect(struck(...byHand, begin(20_000, 3, cut, on))).toBe('stopUnheard');
    const held = (at: number, is: boolean): PlantRecord => ({
      at,
      type: 'cabHeld',
      train: 'u1',
      held: is,
    });
    expect(struck(...byHand, held(20_000, true))).toBe('stopUnheard');
    expect(struck(held(20_000, true), held(35_000, false))).toBeUndefined();
    // Two faults, one over: and both over.
    const two = [begin(1_200, 3, cut, on), begin(1_300, 4, cut, on)];
    expect(struck(...two, end(35_000, 3, cut, 'u1'))).toBe('stopUnheard');
    expect(struck(...two, end(35_000, 3, cut, 'u1'), end(35_000, 4, cut, 'u1'))).toBeUndefined();
  });

  // A lie hides an obstruction on J_T1 from 10 s until it ends, and u1, its radio cut from 35 s,
  // runs onto it at 42 s and strikes it at 44 s.
  const hid = (until: number, more: PlantRecord[] = [], hides: Partial<{ from: number }> = {}) => [
    placed(1_000, 'u1', ['J_T14'], 'down'),
    begin(5_000, 2, lie),
    begin(10_000, 1, obstruction(), { approaching: [] }),
    hiding(hides.from ?? 10_000, 2),
    hiding(until, 2, false),
    radioCut(35_000, 'u1'),
    entered(42_000, 'u1', 'J_T1', 'down'),
    ...more,
  ];
  const shownAt = (time: number) => [
    indicated(500, section('J_T1', false)),
    indicated(time, section('J_T1', true)),
  ];

  it('counts what a lie hid only from before the train ran on until before it', () => {
    expect(limit(hid(40_000), strikes(44_000), shownAt(40_000))).toBe('stopUnheard');
    // Ended only once u1 was on it, whoever and wherever ran on since.
    const since = [
      [],
      [placed(1_000, 'u2', ['J_T2'], 'down'), entered(43_000, 'u2', 'J_T1', 'down')],
      [entered(43_000, 'u1', 'J_T2', 'down')],
      [left(45_000, 'u1', 'J_T1'), entered(46_000, 'u1', 'J_T1', 'down')],
    ];
    for (const more of since) {
      expect(limit(hid(42_500, more), strikes(44_000), shownAt(42_500))).toBe('unseenUnheard');
    }
    // Begun to hide it only once it had lain there 10 s for the area to see.
    expect(limit(hid(40_000, [], { from: 20_000 }), strikes(44_000), shownAt(40_000))).toBe(
      'unseenUnheard',
    );
    // The area knew before it ended, though u1 heard nothing all along.
    const silent = [radioCut(5_000, 'u1')];
    expect(limit(hid(40_000, silent), strikes(44_000), shownAt(20_000))).toBeUndefined();
  });

  it('counts only a lie on that section’s track circuit', () => {
    // On another section, or the axle counter's, which counts no obstruction.
    const swap = (fault: RailwayFault) =>
      hid(40_000).map((r) => (r.type === 'fault' && r.id === 2 ? { ...r, fault } : r));
    const other = swap({ kind: 'trackCircuitClear', section: 'J_T14' });
    expect(limit(other, strikes(44_000), shownAt(40_000))).toBeUndefined();
    const counter = swap({ kind: 'axleCounterClear', section: 'J_T1' });
    expect(limit(counter, strikes(44_000), shownAt(40_000))).toBeUndefined();
  });

  describe('a stop lost', () => {
    const loss = begin(1_200, 2, { kind: 'radioLoss', train: 0, loss: 0.6 }, { train: 'u1' });
    const stopped = inJunction(30_100, {
      type: 'emergencyStopped',
      train: 'u1',
      version: 3,
      at: { section: 'J_T14', direction: 'down' },
      cause: { section: 'J_T1', why: 'occupied' },
    });
    const registered = inJunction(1_000, {
      type: 'trainRegistered',
      train: 'u1',
      berth: 'J_S1',
    });
    const stop = (at: number, type = 'emergencyStop', path = 'train/0/u1') =>
      delivered(at, `/system/sharding/${path}`, { type, train: 'u1' });
    const lost = (approaching: Approaching[], ...entries: HistoryEntry[]) =>
      limit(
        [
          placed(1_000, 'u1', ['J_T14'], 'down'),
          loss,
          begin(30_000, 1, obstruction(), { approaching }),
        ],
        strikes(44_000),
        [registered, stopped],
        [odometry(1_000, 13), ...entries],
      );

    it('goes by the first stop to reach it between the obstruction and the strike', () => {
      expect(lost([heading(114, 13)])).toBe('stopUnheard');
      expect(lost([heading(114, 13)], stop(31_000))).toBeUndefined();
      expect(lost([heading(114, 13)], stop(20_000))).toBe('stopUnheard');
      expect(lost([heading(114, 13)], stop(50_000))).toBe('stopUnheard');
      // Another message, or another train's stop.
      expect(lost([heading(114, 13)], stop(31_000, 'grant'))).toBe('stopUnheard');
      expect(lost([heading(114, 13)], stop(31_000, 'emergencyStop', 'train/0/u2'))).toBe(
        'stopUnheard',
      );
    });

    it('goes by that train’s way to run, and its speed as the stop reached it', () => {
      const other = heading(80, 13, { train: 'u2' });
      expect(lost([other, heading(114, 13)], stop(31_000))).toBeUndefined();
      expect(lost([heading(114, 13)], stop(31_000), odometry(40_000, 20))).toBeUndefined();
    });
  });
});

describe('alreadyOccupied, near misses', () => {
  const falls = (approaching: Approaching[] = []) =>
    begin(2_000, 1, obstruction(), { approaching });
  const start = placed(1_000, 'u1', ['J_T14'], 'down');

  it('counts a train on the section only while it was', () => {
    const on = (...spans: PlantRecord[]) => limit([falls(), ...spans], strikes(20_000));
    const stands = placed(1_000, 'u1', ['J_T1'], 'up');
    expect(on(stands)).toBe('alreadyOccupied');
    expect(on(stands, left(25_000, 'u1', 'J_T1'))).toBe('alreadyOccupied');
    // Gone and come back, with time between for the area to see what it left.
    expect(on(stands, left(8_000, 'u1', 'J_T1'), entered(15_000, 'u1', 'J_T1', 'up'))).toBe(
      undefined,
    );
    const ranOn = entered(4_200, 'u1', 'J_T1', 'down');
    expect(on(start, ranOn, left(25_000, 'u1', 'J_T1'))).toBe('alreadyOccupied');
    expect(
      on(start, ranOn, left(8_000, 'u1', 'J_T1'), entered(15_000, 'u1', 'J_T1', 'up')),
    ).toBeUndefined();
    // It hadn't yet come as it struck.
    expect(limit([falls(), start, ranOn], strikes(3_000))).toBeUndefined();
  });

  it('counts a train placed only onto that section', () => {
    const later = [falls(), placed(5_000, 'u1', ['J_T14'], 'down')];
    expect(limit([...later, entered(12_000, 'u1', 'J_T1', 'down')], strikes(20_000))).toBe(
      undefined,
    );
  });

  it('counts a train short of it only if it ran in since, by the end it came in by', () => {
    const near = (metres: number, ...spans: PlantRecord[]) =>
      limit([start, falls([heading(metres, 2.6)]), ...spans], strikes(20_000));
    const runsIn = entered(5_100, 'u1', 'J_T1', 'down');
    expect(near(62.2, runsIn)).toBe('alreadyOccupied');
    // On it before the obstruction, or only after the strike.
    const before = [entered(1_100, 'u1', 'J_T1', 'down'), left(1_500, 'u1', 'J_T1')];
    expect(near(62.2, ...before)).toBeUndefined();
    expect(near(62.2, entered(25_000, 'u1', 'J_T1', 'down'))).toBeUndefined();
    // In by the other end once before: 62.2 m is nowhere short of the end it came in by since.
    expect(near(62.2, ...before, entered(5_100, 'u1', 'J_T1', 'up'))).toBeUndefined();
  });

  it('measures the section it lay on, not another', () => {
    // J_T11 is 300 m long: 50 m in from the end u1 came in by, and 12.2 m more.
    const records = [
      placed(1_000, 'u1', ['J_T12'], 'down'),
      begin(2_000, 1, obstruction('J_T11', 250), { approaching: [heading(62.2, 2.6)] }),
      entered(5_100, 'u1', 'J_T11', 'down'),
    ];
    expect(limit(records, strikes(20_000, 'u1', 'J_T11'))).toBe('alreadyOccupied');
  });

  it('allows for the last report heard by then, and none that came since', () => {
    const at10 = [
      start,
      begin(10_000, 1, obstruction(), { approaching: [heading(90, 2)] }),
      entered(25_000, 'u1', 'J_T1', 'down'),
    ];
    const heard = (time: number, speed: number, sentAt = time) =>
      reportIn(time, 'u1', { speed, sentAt });
    const cab = [odometry(1_000, 0), odometry(8_000, 2)];
    const judged = (...entries: HistoryEntry[]) =>
      limit(
        at10,
        strikes(40_000),
        [],
        [actor('spawned', 'area/5/junction', 500), ...cab, ...entries],
      );
    expect(judged(heard(2_000, 0))).toBe('alreadyOccupied');
    expect(judged(heard(9_000, 2))).toBeUndefined();
    // One delayed, sent at 2 s and heard only after the obstruction fell, allowed nothing then.
    expect(judged(heard(9_000, 2), heard(12_000, 0, 2_000))).toBeUndefined();
  });
});

describe('onMovingPoints and lateBraking, near misses', () => {
  it('is an obstruction on those points’ section, lying as they moved under it', () => {
    const throws: PlantRecord = {
      at: 2_000,
      type: 'pointsMoving',
      points: 'J_P1',
      to: 'reverse',
      throwMs: 4_000,
    };
    const v = violation('noPointsUnderTrain', 3_000, { points: ['J_P1'], sections: ['J_T3'] });
    const on = (at: number, id = 'J_T3', ends?: number) =>
      limit(
        [
          throws,
          begin(at, 1, obstruction(id, 50), { approaching: [] }),
          ...(ends === undefined ? [] : [end(ends, 1, obstruction(id, 50))]),
        ],
        v,
      );
    expect(on(2_500)).toBe('onMovingPoints');
    expect(on(2_500, 'J_T7')).toBeUndefined();
    expect(on(5_000)).toBeUndefined();
    expect(on(2_500, 'J_T3', 2_800)).toBeUndefined();
    // Another invariant's words on the same points.
    const fell = begin(2_500, 1, obstruction('J_T3', 50), { approaching: [] });
    expect(limit([throws, fell], { ...v, invariant: 'noUnsafeAuthority' })).toBeUndefined();
  });

  it('is a strike where the overrun went, on what already lay there', () => {
    const bound = Math.floor(shortestOverlap(layout));
    const overrun = (fell: PlantRecord[], v = strikes(20_000, 'u1', 'J_T5')) =>
      limit(
        [
          placed(100, 'u1', ['J_T4'], 'up'),
          lateBraking(200, 'begin', 9, 'u1', bound, 0.5),
          incident(5_000, { kind: 'authorityOverrun', train: 'u1', display: null }),
          entered(5_000, 'u1', 'J_T5', 'up'),
          ...fell,
        ],
        v,
      );
    const lay = (at: number, id = 'J_T5') =>
      begin(at, 1, obstruction(id, 169), { approaching: [] });
    expect(overrun([lay(1_000)])).toBe('lateBraking');
    const gone = end(8_000, 1, obstruction('J_T5', 169));
    expect(overrun([lay(1_000), gone])).not.toBe('lateBraking');
    expect(overrun([lay(1_000, 'J_T8')])).toBeUndefined();
    expect(overrun([lay(6_000)])).not.toBe('lateBraking');
    expect(overrun([lay(25_000)])).toBeUndefined();
    // Another train met there, whether or not an obstruction lay there too: no train may be sent
    // to where one stands, however it came there.
    expect(overrun([], collision(20_000, 'J_T5'))).toBeUndefined();
    expect(overrun([lay(1_000)], collision(20_000, 'J_T5'))).toBeUndefined();
    // Another train's strike, on the section u1 overran into.
    expect(overrun([lay(1_000)], strikes(20_000, 'u2', 'J_T5'))).toBeUndefined();
    // u1 off it again by the strike, or not yet on it.
    expect(overrun([lay(1_000), left(9_000, 'u1', 'J_T5')])).not.toBe('lateBraking');
    expect(overrun([lay(1_000)], strikes(4_000, 'u1', 'J_T5'))).not.toBe('lateBraking');
  });

  it('is not a strike elsewhere, where another train came as it overran', () => {
    const bound = Math.floor(shortestOverlap(layout));
    const records = [
      placed(100, 'u1', ['J_T8'], 'down'),
      placed(100, 'u3', ['J_T4'], 'up'),
      lateBraking(200, 'begin', 9, 'u1', bound, 0.5),
      begin(1_000, 1, obstruction('J_T5', 169), { approaching: [] }),
      incident(5_000, { kind: 'authorityOverrun', train: 'u1', display: null }),
      entered(5_000, 'u3', 'J_T5', 'up'),
      entered(9_000, 'u1', 'J_T5', 'up'),
    ];
    expect(limit(records, strikes(20_000, 'u1', 'J_T5'))).toBeUndefined();
  });
});

describe('withLimits', () => {
  it('leaves a violation its invariant already expects as it is', () => {
    const v = { ...collision(20_000, 'J_T2'), expected: 'its own reason' };
    const records = [
      placed(1_000, 'u1', ['J_T2'], 'up'),
      begin(2_000, 1, { kind: 'trackCircuitClear', section: 'J_T2' }),
      hiding(2_000, 1),
      begin(3_000, 2, { kind: 'axleCounterClear', section: 'J_T2' }),
      hiding(3_000, 2),
    ];
    const invariant = { name: 'noCollision', check: () => [v] };
    expect(withLimits(layout, invariant, { noticeMs }).check(history({ records }))).toEqual([v]);
  });

  it('counts three limits as ones a bug in the control system could bring about', () => {
    expect(LIMITS_ON_THE_AREA).toEqual(['unseenUnheard', 'resetOverTrain', 'areaAway']);
  });
});
