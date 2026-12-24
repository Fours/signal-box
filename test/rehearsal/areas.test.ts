// Milestone 7, T7: what each area believed, read back from its journal, and when it was away. The
// limits beyond the interlocking excuse a violation on these, so each stretch away that isn't one,
// and each stop or suspicion that isn't what it's taken for, could excuse a real one.
import type { HistoryEntry } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import { areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import { areaBeliefs, type AreaBeliefs, type Timeline } from '../../src/rehearsal/index.js';
import { anyIn, firstIn, valueAt } from '../../src/rehearsal/areas.js';
import { timetable } from '../dispatcher/helpers.js';
import { history, withEntries, type Append } from './histories.js';

const { layout } = timetable('network-rush');
const junction = areaStreamId(layout, 'junction');
const inJunction = (time: number, ...events: InterlockingEvent[]): Append => ({
  time,
  stream: junction,
  events,
});

/** The junction's beliefs, its journal's appends on node-1 from 0.5 s, with `entries` put in. */
const beliefs = (appends: Append[], entries: HistoryEntry[] = []): AreaBeliefs =>
  areaBeliefs(layout, withEntries(history({ appends }), entries)).get('junction') as AreaBeliefs;

describe('a timeline', () => {
  // Two changes in one ms: only the last of them was ever its value at a moment.
  const line: Timeline<string> = {
    initial: 'a',
    changes: [
      { time: 10, value: 'x' },
      { time: 10, value: 'b' },
      { time: 20, value: 'c' },
    ],
  };
  const is = (value: string) => (v: string) => v === value;

  it('has the value of its last change at or before a time', () => {
    expect([9, 10, 19, 20, 99].map((t) => valueAt(line, t))).toEqual(['a', 'b', 'b', 'c', 'c']);
  });

  it('is asked of a stretch with both its ends in, from the value it had as the stretch began', () => {
    expect(anyIn(line, 10, 15, is('x'))).toBe(false);
    expect(firstIn(line, 10, 15, is('x'))).toBeUndefined();
    expect(anyIn(line, 5, 10, is('b'))).toBe(true);
    expect(firstIn(line, 5, 10, is('b'))).toBe(10);
    expect(anyIn(line, 12, 19, is('c'))).toBe(false);
    expect(firstIn(line, 12, 19, is('c'))).toBeUndefined();
    expect(firstIn(line, 12, 20, is('c'))).toBe(20);
    expect(firstIn(line, 12, 20, is('b'))).toBe(12);
  });
});

describe('areaBeliefs', () => {
  const running = inJunction(500, { type: 'started' });

  it('says which areas ran, and when each lost its indications', () => {
    const all = areaBeliefs(layout, history({ appends: [running] }));
    expect([...all].map(([id, b]) => [id, b.ran])).toEqual([
      ['junction', true],
      ['single', false],
      ['terminus', false],
    ]);
    const lost = (time: number, ...ids: string[]) =>
      inJunction(time, { type: 'indicationsLost', ids });
    const b = beliefs([running, lost(2_000, 'J_T1', 'J_P1'), lost(3_000, 'J_T1')]);
    expect([b.lost.get('J_T1'), b.lost.get('J_P1'), b.lost.get('J_T2')]).toEqual([
      [2_000, 3_000],
      [2_000],
      undefined,
    ]);
  });

  it('folds a journal with the bug the run planted in the rules', () => {
    const appends = [
      inJunction(1_000, { type: 'sectionSuspect', section: 'J_T1', why: 'vanished' }),
      inJunction(2_000, { type: 'started' }),
    ];
    const suspect = (planted?: 'forgets-suspicion') =>
      areaBeliefs(layout, history({ appends }), planted).get('junction')?.suspect.get('J_T1')
        ?.changes;
    expect(suspect()).toEqual([{ time: 1_000, value: true }]);
    expect(suspect('forgets-suspicion')).toEqual([
      { time: 1_000, value: true },
      { time: 2_000, value: false },
    ]);
  });

  it('counts a train’s emergency stop only for a section gone occupied', () => {
    const stopped = (why: 'occupied' | 'suspect' | 'unknown') =>
      beliefs([
        inJunction(
          1_000,
          { type: 'trainRegistered', train: 'u1', berth: 'J_S2' },
          {
            type: 'emergencyStopped',
            train: 'u1',
            version: 2,
            at: { section: 'J_T1', direction: 'up' },
            cause: { section: 'J_T2', why },
          },
        ),
      ]).stops.get('u1')?.changes;
    expect(stopped('occupied')).toEqual([{ time: 1_000, value: 'J_T2' }]);
    expect(stopped('suspect')).toBeUndefined();
    expect(stopped('unknown')).toBeUndefined();
  });

  describe('when an area was away', () => {
    const away = (entries: HistoryEntry[], appends: Append[] = [running]) =>
      beliefs(appends, entries).away;
    const stop = (time: number, node: string): HistoryEntry => ({
      kind: 'stop',
      time,
      node,
      inc: 0,
      why: 'killed',
    });
    const db = (time: number, more: Partial<Extract<HistoryEntry, { kind: 'db' }>>) => ({
      kind: 'db' as const,
      time,
      node: 'node-1',
      op: 'journal.append',
      target: `${junction}@1+1`,
      applied: true,
      ok: true,
      reply: 'delivered' as const,
      ...more,
    });
    const fault = (time: number, f: Record<string, unknown>, phase = 'begin'): HistoryEntry =>
      ({ kind: 'fault', time, index: 0, phase, fault: { at: time, ...f } }) as HistoryEntry;
    const failed = (time: number, path: string): HistoryEntry => ({
      kind: 'event',
      time,
      node: 'node-1',
      inc: 0,
      event: { type: 'failed', at: time, path },
    });

    it('runs from its own node’s stop, not one it never journaled on', () => {
      expect(away([stop(2_000, 'node-1')])).toEqual([{ from: 2_000, to: null }]);
      // Another stream's append on node-2, one there that never reached the data, and another
      // kind of call: none of them puts the junction there.
      for (const elsewhere of [
        db(1_000, { node: 'node-2', target: 'area-network-single@0+1' }),
        db(1_000, { node: 'node-2', applied: false, ok: false }),
        db(1_000, { node: 'node-2', op: 'journal.read' }),
      ]) {
        expect(away([elsewhere, stop(2_000, 'node-2')])).toEqual([]);
        expect(away([elsewhere, stop(2_000, 'node-1')])).toEqual([{ from: 2_000, to: null }]);
      }
      // Its own next append there does.
      const moved = db(1_000, { node: 'node-2' });
      expect(away([moved, stop(2_000, 'node-1')])).toEqual([]);
      expect(away([moved, stop(2_000, 'node-2')])).toEqual([{ from: 2_000, to: null }]);
    });

    it('runs from its own actor’s failing, or its own append’s reply being lost', () => {
      expect(away([failed(2_000, '/system/sharding/area/5/junction')])).toHaveLength(1);
      // The junction's field has its name too, and isn't it.
      expect(away([failed(2_000, '/system/sharding/field/5/junction')])).toEqual([]);
      expect(away([db(2_000, { reply: 'lost' })])).toHaveLength(1);
      expect(away([db(2_000, { reply: 'lost', op: 'journal.read' })])).toEqual([]);
    });

    it('runs until its next start after, and not one as it went', () => {
      const at = (time: number) => inJunction(time, { type: 'started' });
      expect(away([stop(2_000, 'node-1')], [running, at(2_000), at(6_000)])).toEqual([
        { from: 2_000, to: 6_000 },
      ]);
    });

    it('runs for a fault’s time from its beginning, and not again from its end', () => {
      const pause = { pause: 'node-1', ms: 1_000 };
      const both = [fault(2_000, pause), fault(3_000, pause, 'end')];
      expect(away(both)).toEqual([{ from: 2_000, to: 3_000 }]);
      // One that ended as, or before, the area came to the node never cut it off there.
      expect(away([fault(100, { ...pause, ms: 400 })])).toEqual([]);
      expect(away([fault(100, { ...pause, ms: 100 }), fault(200, pause, 'end')])).toEqual([]);
    });

    it('is no longer for a fault elsewhere that begins while it is away', () => {
      const gone = { from: 2_000, to: 4_000 };
      const cut = fault(2_000, { pause: 'node-1', ms: 2_000 });
      for (const other of [
        { pause: 'node-2' },
        { partition: [['node-2'], ['plant']], oneWay: true },
        { partition: [['node-1'], ['node-2']], oneWay: true },
      ]) {
        expect(away([cut, fault(3_000, { ...other, ms: 5_000 })])).toEqual([gone]);
      }
      // Cut off from the plant only one way, it's away for longer: it can't subscribe again.
      const oneWay = { partition: [['node-1'], ['plant']], oneWay: true, ms: 5_000 };
      expect(away([cut, fault(3_000, oneWay)])).toEqual([gone, { from: 3_000, to: 8_000 }]);
      // But not if it went only as that cut began.
      expect(away([fault(3_000, oneWay), stop(3_000, 'node-1')])).toEqual([
        { from: 3_000, to: null },
      ]);
    });
  });
});
