// Milestone 4, T3: noConflictingRoutes, on hand-written journals of the double junction's one
// area, dj (decision 0019). It folds each area's events with the area's own onEvent, timed by the
// db append that stored them, and judges after every one: no two conflicting routes held at once,
// counting neighbours' routes the area holds overlaps for; no route set over a train's lock; and
// no route showing proceed over one.
import type { HistoryEntry } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import { areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import { noConflictingRoutes, streamEvents } from '../../src/rehearsal/index.js';
import { builtIn } from '../plant/helpers.js';
import { history, UNUSED, type Append } from './histories.js';

const layout = builtIn('double-junction');
const stream = areaStreamId(layout, 'dj');
const invariant = noConflictingRoutes(layout);

const at = (time: number, ...events: InterlockingEvent[]): Append => ({ time, stream, events });
const set = (route: string, setting = 1): InterlockingEvent => ({
  type: 'routeSet',
  route,
  setting,
});
const released = (route: string, setting = 1): InterlockingEvent => ({
  type: 'routeReleased',
  route,
  setting,
});

describe('noConflictingRoutes', () => {
  // S1-S4 and S3-S6 cross at the diamond.
  const conflicting = [
    at(1_000, set('S1-S4')),
    at(2_000, set('S3-S6')),
    at(5_000, released('S3-S6')),
  ];

  it('finds two conflicting routes held at once, from when the second is set until one goes', () => {
    expect(invariant.check(history({ appends: conflicting }))).toEqual([
      {
        invariant: 'noConflictingRoutes',
        message: 'Area dj holds S1-S4 and S3-S6 at once, which conflict',
        time: 2_000,
        until: 5_000,
        entity: 'area/dj',
        about: { areas: ['dj'], signals: ['S1', 'S3'] },
      },
    ]);
  });

  it('finds each conflicting pair on its own, and passes two routes held that do not conflict', () => {
    // S1-S4 conflicts with S1-S2 and with S3-S6, which don't conflict with each other.
    const appends = [at(1_000, set('S1-S4')), at(2_000, set('S1-S2')), at(3_000, set('S3-S6'))];
    expect(invariant.check(history({ appends })).map((v) => [v.time, v.message])).toEqual([
      [2_000, 'Area dj holds S1-S2 and S1-S4 at once, which conflict'],
      [3_000, 'Area dj holds S1-S4 and S3-S6 at once, which conflict'],
    ]);
  });

  it("counts a neighbour's route whose overlap the area holds locked for it", () => {
    const appends = [
      at(1_000, { type: 'fringeLocked', route: 'S3-S6', setting: 1, by: 'elsewhere' }),
      at(2_000, set('S1-S4')),
    ];
    expect(invariant.check(history({ appends })).map((v) => [v.time, v.message])).toEqual([
      [2_000, 'Area dj holds S1-S4 and S3-S6 at once, which conflict'],
    ]);
  });

  it('passes a conflicting route set once the first has been released', () => {
    const appends = [
      at(1_000, set('S1-S4')),
      at(4_000, released('S1-S4')),
      at(4_100, set('S3-S6')),
    ];
    expect(invariant.check(history({ appends }))).toEqual([]);
  });

  it("finds a route set over a train's lock, and one showing proceed over it", () => {
    // A registers on S2's approach from T3, so the area locks T3 and T4 for it.
    const registered: InterlockingEvent = {
      type: 'trainRegistered',
      train: 'A',
      berth: 'S2',
      sections: ['T3', 'T4'],
    };
    const overLock = [at(1_000, registered), at(2_000, set('S1-S2'))];
    expect(invariant.check(history({ appends: overLock }))).toEqual([
      {
        invariant: 'noConflictingRoutes',
        message: 'Area dj set S1-S2 over T3, locked for train A',
        time: 2_000,
        entity: 'area/dj',
        about: { areas: ['dj'], sections: ['T3'], trains: ['A'] },
      },
    ]);
    const cleared: InterlockingEvent = { type: 'signalCleared', route: 'S1-S2', setting: 1 };
    const proceeds = [at(1_000, set('S1-S2'), cleared), at(2_000, registered)];
    expect(invariant.check(history({ appends: proceeds })).map((v) => [v.time, v.message])).toEqual(
      [
        [2_000, 'Area dj shows proceed for S1-S2 over T3, locked for train A'],
        [2_000, 'Area dj shows proceed for S1-S2 over T4, locked for train A'],
      ],
    );
    expect(invariant.check(history({ appends: proceeds }))[0]?.about).toEqual({
      areas: ['dj'],
      sections: ['T3'],
      trains: ['A'],
    });
  });

  it('passes a route set over a lock the train has released behind it', () => {
    const appends = [
      at(1_000, { type: 'trainRegistered', train: 'A', berth: 'S2', sections: ['T3', 'T4'] }),
      at(3_000, { type: 'trainLockReleased', train: 'A', section: 'T3' }),
      at(4_000, { type: 'trainLockReleased', train: 'A', section: 'T4' }),
      at(5_000, set('S1-S2')),
    ];
    expect(invariant.check(history({ appends }))).toEqual([]);
  });

  it('times each event by the append that stored it, or the one before when none does', () => {
    const appends = [at(1_000, set('S1-S4'), set('S3-S6'))];
    expect(streamEvents(history({ appends }), stream).map((e) => [e.seq, e.time])).toEqual([
      [1, 1_000],
      [2, 1_000],
    ]);
    // Another stream's append of the same event number, or one that never reached the data, times
    // nothing.
    const other = { ...at(3_000, set('S3-S6')), stream: 'dispatcher-double-junction' };
    const refused: HistoryEntry = {
      kind: 'db',
      time: 4_000,
      node: 'node-1',
      op: 'journal.append',
      target: `${stream}@0+1`,
      applied: false,
      ok: false,
      reply: 'delivered',
    };
    const among = [...history({ appends: [...appends, other] })];
    among.splice(-1, 0, refused, { ...refused, op: 'journal.read', applied: true });
    expect(streamEvents(among, stream).map((e) => e.time)).toEqual([1_000, 1_000]);
    const untimed = history({ appends: conflicting, timed: false });
    expect(invariant.check(untimed).map((v) => [v.time, v.until])).toEqual([[0, 0]]);
  });

  it('finds nothing in a history with no journal, and skips what it does not use', () => {
    expect(invariant.check(history({ appends: conflicting, journal: false }))).toEqual([]);
    const other = { ...at(1_000, set('S3-S6')), stream: 'dispatcher-double-junction' };
    const plain = invariant.check(history({ appends: conflicting }));
    expect(invariant.check(history({ appends: [other, ...conflicting], extra: UNUSED }))).toEqual(
      plain,
    );
  });
});
