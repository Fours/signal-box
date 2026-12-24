// Milestone 7, T7: the near misses mutation testing found nothing to notice in the cross-checks and
// in what the fold keeps of what came into each section. Each explanation for a section going clear
// is given once, then asked again with one thing about it changed: an explanation too easily had
// is a train the area loses.
import { describe, expect, it } from 'vitest';
import {
  outputsOf,
  staleObjects,
  takenForNothing,
  type AreaModel,
  type AreaState,
  type Entry,
  type TrainAuthority,
} from '../../src/interlocking/index.js';
import { changedCommands, trainsOver } from '../../src/interlocking/fold.js';
import {
  clearingEvents,
  detectorsDisagree,
  leftBehind,
  occupiedUnder,
  possiblyUnder,
  ranOffTheEdge,
  reachableFrom,
  reachedOn,
  reportedEvents,
  reportedPast,
  runningOff,
  seenIn,
  seenToMoveOn,
  stoodOn,
  surelyOn,
  type HeardReport,
  type Seen,
} from '../../src/interlocking/suspicion.js';
import type { Indication } from '../../src/field/index.js';
import {
  dj,
  east,
  fold,
  having,
  head,
  holds,
  indicated,
  indications,
  junction,
  lock,
  loops,
  points,
  replaced,
  section,
  sees,
  terminus,
  west,
} from './states.js';

const came = (train: string | null, from: string[] = [], nothing = false): Entry => ({
  train,
  from,
  nothing,
});
const says = (at: string, offset: number, more: Partial<HeardReport> = {}): HeardReport => ({
  head: head(at, offset),
  speed: 0,
  length: 100,
  ageMs: 0,
  reach: 0,
  ...more,
});
/** A state with a section's two detectors reading so. */
const reading = (
  state: AreaState,
  id: string,
  trackCircuit: boolean,
  axleCounter: boolean,
): AreaState =>
  having(state, {
    sections: {
      ...state.sections,
      [id]: {
        occupied: trackCircuit || axleCounter,
        readings: { trackCircuit, axleCounter, disturbed: false },
      },
    },
  });

describe('taken for nothing come in', () => {
  it('is an occupation nothing came into and no train holds, or one the counter never counted', () => {
    const nothing = having(sees(dj, 'T5'), { entered: { T5: came(null, [], true) } });
    expect(takenForNothing(dj, nothing, 'T5')).toBe(true);
    expect(takenForNothing(dj, having(nothing, { entered: { T5: came(null) } }), 'T5')).toBe(false);
    expect(takenForNothing(dj, having(nothing, { entered: {} }), 'T5')).toBe(false);
    const held = having(nothing, { trains: { A: holds('T4+ T5+', { joint: 'J6' }) } });
    expect(takenForNothing(dj, held, 'T5')).toBe(false);
    expect(takenForNothing(junction, reading(sees(junction), 'J_T2', true, false), 'J_T2')).toBe(
      true,
    );
    expect(takenForNothing(junction, reading(sees(junction), 'J_T2', true, true), 'J_T2')).toBe(
      false,
    );
  });
});

describe('a train seen to move on', () => {
  const on = (more: Partial<AreaState>, entry: Entry = came('A', ['T3']), ...occupied: string[]) =>
    seenToMoveOn(dj, having(sees(dj, ...occupied), more), 'T4', entry);

  it('went into a section that reads occupied still, and came from here', () => {
    const into = { entered: { T5: came('A', ['T4']) } };
    expect(on(into, undefined, 'T5')).toBe(true);
    expect(on(into)).toBe(false);
    expect(on({ entered: { T5: came('A', []) } }, undefined, 'T5')).toBe(false);
    expect(on({ entered: { T5: came('B', ['T4']) } }, undefined, 'T5')).toBe(false);
  });

  it('didn’t go back where it came from', () => {
    const back = { entered: { T3: came('A', ['T4']) } };
    expect(on(back, came('A', ['T3']), 'T3')).toBe(false);
    expect(on(back, came('A', ['T5']), 'T3')).toBe(true);
  });
});

describe('a train run off the edge', () => {
  // T5 ends at J6, the edge of the layout. A came into it from T4.
  const off = (
    entry: Entry | undefined,
    trains: Record<string, TrainAuthority> = {},
    reports: Record<string, HeardReport> = {},
    seen?: Seen,
    slackMs = 1_000,
  ) =>
    ranOffTheEdge(
      dj,
      having(sees(dj), { trains }),
      'T5',
      entry,
      new Map(Object.entries(reports)),
      slackMs,
      seen,
    );
  const toEdge = holds('T5+', { joint: 'J6' });

  it('came in from inside, or holds authority to that edge', () => {
    expect(off(came(null, ['T4']))).toBe(true);
    expect(off(came('A'), { A: toEdge })).toBe(true);
    expect(off(came('A'), { A: holds('T5+', 'S2', '', replaced('T5+', { joint: 'J6' })) })).toBe(
      true,
    );
    expect(off(came('A'), { A: holds('T4+', 'S2') })).toBe(false);
    expect(off(came('A'), { A: holds('T10+', { joint: 'J15' }) })).toBe(false);
    expect(off(came(null), { A: toEdge })).toBe(false);
  });

  it('has had time to run the section and its own length, at line speed', () => {
    // 400 m of section and 100 m of train, less the 10 m margin, at 20 m/s: 24.5 s.
    const after = (occupiedMs: number, lengths: [string, number][] = [['A', 100]]) => ({
      occupiedMs: new Map([['T5', occupiedMs]]),
      lengths: new Map(lengths),
    });
    const ran = (ms: number, lengths?: [string, number][], entry = came('A', ['T4'])) =>
      off(entry, { A: toEdge }, {}, after(ms, lengths), 0);
    expect(ran(24_400)).toBe(false);
    expect(ran(24_500)).toBe(true);
    // Which train it saw come in, or, seeing none, each bound for that edge.
    expect(ran(24_400, [['B', 100]])).toBe(true);
    expect(ran(24_400, undefined, came(null, ['T4']))).toBe(false);
    const either = (trains: Record<string, TrainAuthority>, lengths: [string, number][]) =>
      off(came(null, ['T4']), trains, {}, after(24_400, lengths), 0);
    expect(either({ B: holds('T13-', 'S7') }, [['B', 100]])).toBe(true);
    expect(either({ A: toEdge, B: toEdge }, [['A', 100], ['B', 20]])).toBe(true); // prettier-ignore
    const shortened = holds('T4+', 'S2', '', replaced('T5+', { joint: 'J6' }));
    expect(either({ A: shortened }, [['A', 100]])).toBe(false);
  });

  it('isn’t still on it by a report: short of the edge, or its tail in the section', () => {
    const by = (r: HeardReport) => off(came('A', ['T4']), { A: toEdge }, { A: r });
    // 40 m short of the edge, 50 m of reach, 100 m long: its tail is 90 m short even so.
    expect(by(says('T5+', 360, { reach: 50, ageMs: 60_000 }))).toBe(false);
    expect(by(says('T5+', 460, { reach: 40, ageMs: 60_000 }))).toBe(true);
    // Past the edge by all but its margin, by a report no older than the slack.
    expect(by(says('T5+', 489, { reach: 1_000 }))).toBe(false);
    expect(by(says('T5+', 490, { reach: 1_000 }))).toBe(true);
    expect(by(says('T5+', 489, { reach: 1_000, ageMs: 1_000 }))).toBe(false);
    expect(by(says('T5+', 489, { reach: 1_000, ageMs: 1_001 }))).toBe(true);
    // Facing in, or its head on T4 with its tail in T5; nor one elsewhere altogether.
    expect(by(says('T5-', 100, { reach: 1_000 }))).toBe(false);
    expect(by(says('T4-', 50, { reach: 1_000 }))).toBe(false);
    expect(by(says('T4-', 95, { reach: 1_000 }))).toBe(true);
    expect(by(says('T13-', 50))).toBe(true);
  });

  it('is running off once its report puts its tail within the margin of the edge', () => {
    expect(runningOff(dj, says('T5+', 490), 1_000)).toBe(true);
    expect(runningOff(dj, says('T5+', 489), 1_000)).toBe(false);
    expect(runningOff(dj, says('T5+', 470, { speed: 20 }), 1_000)).toBe(true);
    expect(runningOff(dj, says('T5-', 490), 1_000)).toBe(false);
    // No edge at all, whatever its offset: T4, or anywhere on the loops.
    expect(runningOff(dj, says('T4+', 490), 1_000)).toBe(false);
    expect(runningOff(loops, says('AT3+', 490), 1_000)).toBe(false);
  });

  it('is never at buffers, which a train can’t run off past', () => {
    // T_T5 ends at buffers. Reading clear with a train come in, it's a train lost.
    expect(runningOff(terminus, says('T_T5+', 490), 1_000)).toBe(false);
    expect(ranOffTheEdge(terminus, sees(terminus), 'T_T5', came('A', ['T_T4']))).toBe(false);
  });
});

describe('where a report puts a train', () => {
  const at = (r: HeardReport) => surelyOn(dj, sees(dj), r, 0);

  it('surely, is its head’s section and back over its tail, by more than its margin', () => {
    expect([...at(says('T4+', 80))].sort()).toEqual(['T3', 'T4']);
    expect([...at(says('T4+', 90))]).toEqual(['T4']);
    // 300 m long, 50 m into T4: over T3 and T2, 100 m each, and 50 m of T1.
    expect([...at(says('T4+', 50, { length: 300 }))].sort()).toEqual(['T1', 'T2', 'T3', 'T4']);
    expect([...at(says('T4+', 50, { length: 260 }))].sort()).toEqual(['T2', 'T3', 'T4']);
    // Off the layout's edge behind it, nothing.
    expect([...at(says('T1+', 50, { length: 300 }))]).toEqual(['T1']);
    expect([...at(says('nowhere+', 50))]).toEqual([]);
  });

  it('surely, is nowhere past points it can’t tell the lie of', () => {
    const over = (state: AreaState) => [...surelyOn(dj, state, says('T2+', 10), 0)].sort();
    expect(over(sees(dj))).toEqual(['T1', 'T2']);
    expect(over(points(dj, sees(dj), 'P3', 'reverse'))).toEqual(['T14', 'T2']);
    expect(over(points(dj, sees(dj), 'P3', 'unknown'))).toEqual(['T2']);
  });

  it('possibly, is as far as its length and margin behind, and its margin ahead', () => {
    const possibly = (r: HeardReport) => [...possiblyUnder(dj, r, 0)].sort();
    expect(possibly(says('T4+', 150))).toEqual(['T4']);
    expect(possibly(says('T4+', 105))).toEqual(['T3', 'T4']);
    expect(possibly(says('T4+', 110))).toEqual(['T4']);
    expect(possibly(says('T4+', 295))).toEqual(['T4', 'T5']);
    // Behind it through T3 and on to T2, but not back out along T9, points P1's other leg.
    expect(possibly(says('T4+', 50, { length: 160 }))).toEqual(['T2', 'T3', 'T4']);
  });

  it('by its reach, is its head’s section only while it can’t have left it', () => {
    const reached = (r: HeardReport) => [...reachedOn(dj, sees(dj), r)].sort();
    expect(reached(says('T4+', 200, { reach: 99 }))).toEqual(['T4']);
    expect(reached(says('T4+', 200, { reach: 100 }))).toEqual([]);
    expect(reached({ head: head('T4+', 200), speed: 0, length: 100 })).toEqual([]);
  });

  it('clear of what’s behind it, is off all of it by more than its margin', () => {
    const A = holds('T1+ T2+ T3+ T4+', 'S2');
    const left = (r: HeardReport, train = A) =>
      [...leftBehind(dj, having(sees(dj), { trains: { A: train } }), 'A', r, 0)].sort();
    expect(left(says('T4+', 110))).toEqual(['T1', 'T2', 'T3']);
    expect(left(says('T4+', 109))).toEqual(['T1', 'T2']);
    expect(left(says('T4+', 50, { length: 160 }))).toEqual(['T1']);
    expect(left(says('T4-', 110))).toEqual([]);
    expect(left(says('T13-', 110))).toEqual([]);
  });

  it('past its boundary, is off every step but those its tail may reach', () => {
    const over = (end: TrainAuthority['end'], r: HeardReport) => {
      const trains = { A: holds('W2+ W3+', end) };
      return [...leftBehind(west, having(sees(west), { trains }), 'A', r, 0)].sort();
    };
    const boundary = { boundary: 'E_S1', next: 'east' };
    expect(over(boundary, says('E1+', 110))).toEqual(['W2', 'W3']);
    expect(over(boundary, says('E1+', 50))).toEqual(['W2']);
    expect(over({ signal: 'W_S3' }, says('E1+', 110))).toEqual([]);
    // Not past it at all: in this area's own track, off its steps.
    expect(over(boundary, says('W1+', 110))).toEqual([]);
  });

  it('under it by any amount, is only what reads occupied', () => {
    expect(occupiedUnder(dj, sees(dj, 'T4', 'T3', 'T13'), says('T4+', 99))).toEqual(['T3', 'T4']);
    expect(occupiedUnder(dj, sees(dj, 'T4'), says('T4+', 99))).toEqual(['T4']);
    expect(occupiedUnder(dj, sees(dj, 'T4', 'T3'), says('T4+', 100))).toEqual(['T4']);
  });
});

describe('a report that a train is past', () => {
  const A = holds('T1+ T2+ T3+ T4+', 'S2');
  const past = (entry: Entry | undefined, train: string, ageMs: number, sinceMs?: number) =>
    reportedPast(
      dj,
      having(sees(dj), { trains: { A, B: A } }),
      'T2',
      entry,
      new Map([[train, says('T4+', 200, { ageMs })]]),
      0,
      sinceMs === undefined
        ? undefined
        : { occupiedMs: new Map(), sinceMs: new Map([['T2', sinceMs]]), lengths: new Map() },
    );

  it('is by the train that came in, or any if it saw none, since it did', () => {
    expect(past(came('A'), 'A', 100)).toBe(true);
    expect(past(came('A'), 'B', 100)).toBe(false);
    expect(past(came(null), 'B', 100)).toBe(true);
    expect(past(came('A'), 'A', 100, 101)).toBe(true);
    expect(past(came('A'), 'A', 100, 100)).toBe(false);
  });
});

describe('where a train that vanished could be', () => {
  const from = (m: AreaModel, state: AreaState, id: string, entry: Entry) =>
    [...reachableFrom(m, state, id, entry)].sort();

  it('is on along its authorities over the section, to where a counter would have told', () => {
    const run = (A: TrainAuthority, state = sees(dj)) =>
      from(dj, having(state, { trains: { A } }), 'T3', came('A'));
    expect(run(holds('T2+ T3+ T4+ T5+', { joint: 'J6' }))).toEqual(['T4', 'T5']);
    const shortened = holds('T13-', 'S7', '', replaced('T2+ T3+ T4+', 'S2'));
    expect(run(shortened)).toEqual(['T4']);
    // Its authority past the section already: anywhere left of it.
    expect(run(holds('T4+ T5+', { joint: 'J6' }))).toEqual(['T4', 'T5']);
    expect(run(holds('T4+', 'S2', '', replaced('T4+ T5+', 'S2')))).toEqual(['T4', 'T5']);
    // J_T4 and J_T5 have counters, reading clear: it's gone into neither.
    const counted = having(sees(junction), {
      trains: { A: holds('J_T1+ J_T2+ J_T3+', 'J_S2') },
    });
    expect(from(junction, counted, 'J_T1', came('A'))).toEqual([]);
    const ahead = having(counted, { trains: { A: holds('J_T8- J_T2+', 'J_S2') } });
    expect(from(junction, ahead, 'J_T1', came('A'))).toEqual(['J_T8']);
    // Read by one detector or the other, it may be there.
    const one = reading(counted, 'J_T2', true, false);
    expect(from(junction, one, 'J_T1', came('A'))).toEqual(['J_T2']);
  });

  it('is never in a neighbour’s track', () => {
    const state = having(sees(west), {
      trains: { A: holds('W3+ E1+', { boundary: 'E_S1', next: 'east' }) },
    });
    expect(from(west, state, 'W3', came('A'))).toEqual([]);
  });

  it('if the area knew none, is away from where it came, as the points lie, to a signal', () => {
    expect(from(dj, sees(dj), 'T7', came(null, ['T6']))).toEqual(['T8']);
    expect(from(dj, sees(dj), 'T2', came(null, ['T1']))).toEqual(['T3', 'T4']);
    // Come from nowhere it saw, it may have gone either way, round to where each signal faces it.
    expect(from(dj, sees(dj), 'T3', came(null))).toEqual(['T1', 'T2', 'T4']);
    expect(from(loops, sees(loops), 'AT5', came(null, ['AT4']))).toEqual(['AT6']);
    // Back the other way there's no signal but its own section's end: round to it and no further.
    expect(from(loops, sees(loops), 'AT5', came(null, ['AT6']))).toEqual([
      'AT1',
      'AT2',
      'AT3',
      'AT4',
      'AT6',
    ]);
  });
});

describe('a section going clear', () => {
  const cleared = (
    m: AreaModel,
    before: AreaState,
    after: AreaState,
    reports: Record<string, HeardReport> = {},
    slackMs = 1_000,
    seen?: Seen,
  ) =>
    clearingEvents(m, before, after, new Map(Object.entries(reports)), slackMs, seen).map((e) =>
      e.type === 'sectionSuspect'
        ? `${e.section} ${e.why} ${e.train ?? '?'}`
        : e.type === 'suspicionCleared'
          ? `${e.section} believed ${e.why}`
          : e.type,
    );
  const clears = (m: AreaModel, before: AreaState, ...ids: string[]) =>
    fold(m, before, indicated(...ids.map((id) => section(id, false))));

  it('from unknown with no train last seen in it, is no train vanished', () => {
    const unknown = having(sees(dj), {
      sections: { ...sees(dj).sections, T13: { occupied: 'unknown' } },
    });
    expect(cleared(dj, unknown, clears(dj, unknown, 'T13'))).toEqual([]);
    const kept = having(unknown, { entered: { T13: came('A') } });
    expect(cleared(dj, kept, clears(dj, kept, 'T13'))[0]).toBe('T13 vanished A');
    // One that read clear all along isn't one going clear.
    const clear = having(sees(dj), { entered: { T13: came('A') } });
    expect(cleared(dj, clear, clears(dj, clear, 'T13'))).toEqual([]);
  });

  it('that nothing came into, is believed only while no train holds it', () => {
    const before = having(sees(dj, 'T13'), { entered: { T13: came(null, [], true) } });
    expect(cleared(dj, before, clears(dj, before, 'T13'))).toEqual([]);
    const since = having(before, { trains: { A: holds('T13-', 'S7') } });
    expect(cleared(dj, since, clears(dj, since, 'T13'))[0]).toBe('T13 vanished A');
  });

  it('from occupied, is a train vanished though the area kept nothing of what came in', () => {
    const before = having(sees(dj, 'T13'), { entered: {} });
    expect(cleared(dj, before, clears(dj, before, 'T13'))[0]).toBe('T13 vanished ?');
  });

  it('is lost of the train that came in, or the one it has given authority there since', () => {
    const before = having(sees(dj, 'T13'), {
      entered: { T13: came(null) },
      trains: { A: holds('T13-', 'S7') },
    });
    expect(cleared(dj, before, clears(dj, before, 'T13'))[0]).toBe('T13 vanished A');
    const other = having(before, { entered: { T13: came('B') } });
    expect(cleared(dj, other, clears(dj, other, 'T13'))[0]).toBe('T13 vanished B');
  });

  it('once moved on from, is too soon for a tail to have left by its length', () => {
    // A, 210 m long, its head into T5 from T4: 200 m at 20 m/s is 10 s.
    const before = having(sees(dj, 'T4', 'T5'), {
      entered: { T4: came('A', ['T3']), T5: came('A', ['T4']) },
      trains: { A: holds('T4+ T5+', { joint: 'J6' }) },
    });
    const after = (ms: number | undefined, lengths: [string, number][] = [['A', 210]]) =>
      cleared(dj, before, clears(dj, before, 'T4'), {}, 1_000, {
        occupiedMs: new Map(ms === undefined ? [] : [['T5', ms]]),
        lengths: new Map(lengths),
      });
    expect(after(8_999)[0]).toBe('T4 vanished A');
    expect(after(9_000)).toEqual([]);
    // Its length, or how long T5 has read occupied, unknown: it may have.
    expect(after(1_000, [['B', 210]])).toEqual([]);
    expect(after(undefined)).toEqual([]);
  });

  it('is too soon by the section it moved on into, whatever is beyond or beside that', () => {
    // T3 reads occupied too, for a minute, but A came from there; or is unknown, last entered
    // from T4: neither is where it moved on to.
    const beside = (entry: Entry, occupied: string[], unknown: string[] = []) => {
      const before = fold(
        dj,
        having(sees(dj, ...occupied), {
          entered: { T4: came('A', ['T3']), T5: came('A', ['T4']), T3: entry },
          trains: { A: holds('T3+ T4+ T5+', { joint: 'J6' }) },
        }),
        { type: 'indicationsLost', ids: unknown },
      );
      return cleared(dj, before, clears(dj, before, 'T4'), {}, 1_000, {
        occupiedMs: new Map([
          ['T5', 1_000],
          ['T3', 60_000],
        ]),
        lengths: new Map([['A', 210]]),
      });
    };
    expect(beside(came('A', ['T2']), ['T3', 'T4', 'T5'])).toContain('T4 vanished A');
    expect(beside(came('A', ['T4']), ['T4', 'T5'], ['T3'])).toContain('T4 vanished A');
  });

  it('under a tail a fresh report still puts there, is suspect of that train alone', () => {
    const before = having(sees(dj, 'T4', 'T5'), {
      entered: { T4: came('A', ['T3']), T5: came('A', ['T4']) },
      trains: { A: holds('T4+ T5+', { joint: 'J6' }) },
    });
    const by = (r: HeardReport, train = 'A') =>
      cleared(dj, before, clears(dj, before, 'T4'), { [train]: r });
    expect(by(says('T5+', 80, { reach: 1_000 }))).toEqual(['T4 report A']);
    expect(by(says('T5+', 80, { reach: 1_000, ageMs: 1_001 }))).toEqual([]);
    expect(by(says('T5+', 95, { reach: 1_000 }))).toEqual([]);
    // However old, by a report whose reach leaves it there; with no reach, it says nothing.
    expect(by(says('T5+', 40, { reach: 50, ageMs: 9_000 }))).toEqual(['T4 report A']);
    expect(by(says('T5+', 40, { reach: 60, ageMs: 9_000 }))).toEqual([]);
  });

  it('under several trains’ reports, is suspect of the first in id order', () => {
    const before = having(sees(dj, 'T4', 'T5'), {
      entered: { T4: came('B', ['T3']), T5: came('B', ['T4']) },
      trains: { B: holds('T4+ T5+', { joint: 'J6' }) },
    });
    const after = clears(dj, before, 'T4');
    for (const reach of [0, 1_000]) {
      const r = says('T5+', 50, { reach });
      expect(cleared(dj, before, after, { C: r, B: r, D: r })).toEqual(['T4 report B']);
    }
  });

  it('with both detectors agreeing, is believed whatever a report says', () => {
    const occupied = having(sees(junction, 'J_T2', 'J_T3'), {
      trains: {
        A: holds('J_T2+ J_T3+', 'J_S2', '', {
          version: 3,
          emergency: {
            at: { section: 'J_T3', direction: 'up' },
            cause: { section: 'J_T4', why: 'occupied' },
          },
        }),
      },
    });
    const after = fold(junction, occupied, {
      type: 'indicated',
      values: indications(junction, ['J_T3']),
    });
    const standing = says('J_T3+', 50, { holds: 3 });
    expect(cleared(junction, occupied, after, { A: standing })).toEqual([]);
  });

  it('that was suspect, is believed once its detectors have just come to agree', () => {
    const suspect = { J_T2: { why: 'vanished' } } as const;
    const apart = having(reading(sees(junction), 'J_T2', false, true), { suspect });
    const agree = having(reading(sees(junction), 'J_T2', false, false), { suspect });
    expect(cleared(junction, apart, agree)).toContain('J_T2 believed detectors');
    // They agreed before too, or a section with no counter: nothing has just told.
    expect(cleared(junction, agree, agree)).toEqual([]);
    const plain = having(sees(junction), { suspect: { J_T13: { why: 'vanished' } } });
    expect(cleared(junction, plain, plain)).toEqual([]);
  });

  it('known clear again from unknown, is believed only with both detectors clear', () => {
    const suspect = { J_T2: { why: 'vanished' } } as const;
    const lost = having(sees(junction), { suspect, entered: {} });
    const unknown = fold(junction, lost, { type: 'indicationsLost', ids: ['J_T2'] });
    const both = having(reading(unknown, 'J_T2', false, false), { suspect });
    expect(cleared(junction, unknown, both)).toEqual(['J_T2 believed detectors']);
    // The track circuit alone says clear, its axle counter still counting something in.
    expect(cleared(junction, unknown, reading(unknown, 'J_T2', false, true))).toEqual([]);
  });

  describe('on one half of a crossing, and the other with it', () => {
    // T8 and T9 are the two halves of the diamond.
    const both = (entered: AreaState['entered'], trains: Record<string, TrainAuthority> = {}) => {
      const before = having(sees(dj, 'T8', 'T9'), { entered, trains });
      return cleared(dj, before, clears(dj, before, 'T8', 'T9'));
    };

    it('is lost of the one train on it, from its own half', () => {
      const lost = both({ T8: came('A', ['T7']), T9: came(null) }, { A: holds('T8-', 'S6') });
      expect(lost).toContain('T8 vanished A');
      expect(lost).toContain('T9 vanished A');
      expect(lost.filter((l) => l.includes('?'))).toEqual([]);
    });

    it('is a train of its own on the half the area saw one come into', () => {
      const lost = both(
        { T8: came('A', ['T7']), T9: came(null, ['T3']) },
        { A: holds('T8-', 'S6') },
      );
      expect(lost).toContain('T9 vanished ?');
      const known = both(
        { T8: came('A', ['T7']), T9: came('B') },
        { A: holds('T8-', 'S6'), B: holds('T9+', 'S4') },
      );
      expect(known).toContain('T9 vanished B');
      // B, seen to come in, holds no authority over it: it's still B's to be lost.
      const seen = both({ T8: came('A', ['T7']), T9: came('B') }, { A: holds('T8-', 'S6') });
      expect(seen).toContain('T9 vanished B');
    });
  });
});

describe('a report of a train', () => {
  it('clears only what is suspected of that train, off where it may be', () => {
    const suspect = {
      T13: { why: 'vanished', train: 'A' },
      T5: { why: 'vanished', train: 'B' },
      T1: { why: 'vanished' },
      T4: { why: 'reachable', train: 'A' },
    } as const;
    const state = having(sees(dj), { suspect, trains: { A: holds('T4+', 'S2') } });
    expect(reportedEvents(dj, state, 'A', says('T4+', 200), 0)).toEqual([
      { type: 'suspicionCleared', section: 'T13', why: 'report' },
    ]);
  });

  it('counts from a train the area doesn’t know only as fresh as the slack', () => {
    const from = (ageMs: number | undefined) => {
      const r: HeardReport = { head: head('T4+', 200), speed: 0, length: 100 };
      return reportedEvents(dj, sees(dj), 'A', ageMs === undefined ? r : { ...r, ageMs }, 500);
    };
    expect(from(500)).toMatchObject([{ type: 'sectionSuspect', section: 'T4' }]);
    expect(from(501)).toEqual([]);
    expect(from(undefined)).toEqual([]);
  });

  it('says what is in a section nothing came into, only sent since it went occupied', () => {
    const state = having(sees(dj, 'T5'), {
      entered: { T5: came(null, [], true) },
      trains: { A: holds('T4+', 'S2') },
    });
    const seen = (more: Partial<AreaState>, ageMs = 100, since: number | undefined = 200) =>
      seenIn(having(state, more), 'A', says('T5+', 20, { ageMs }), since);
    expect(seen({})).toEqual([{ type: 'trainSeenIn', train: 'A', section: 'T5' }]);
    expect(seen({}, 200)).toEqual([]);
    expect(seenIn(state, 'A', says('T5+', 20, { ageMs: 100 }), undefined)).toEqual([]);
    expect(seen({ sections: sees(dj).sections })).toEqual([]);
    expect(seen({ entered: { T5: came(null) } })).toEqual([]);
    expect(seen({ trains: {} })).toEqual([]);
  });

  it('from exactly where it was, keeps it on what read occupied under it then', () => {
    const state = having(sees(dj, 'T4'), { trains: { A: holds('T3+ T4+', 'S2') } });
    const now = says('T4+', 95);
    const stood = (before: ReturnType<typeof head>, ...occupied: string[]) =>
      stoodOn(dj, state, 'A', now, { head: before, occupied });
    const suspect = [{ type: 'sectionSuspect', section: 'T3', why: 'report', train: 'A' }];
    expect(stood(head('T4+', 95), 'T3', 'T4')).toEqual(suspect);
    expect(stood(head('T4+', 94), 'T3', 'T4')).toEqual([]);
    expect(stood(head('T5+', 95), 'T3', 'T4')).toEqual([]);
    expect(stood(head('T4-', 95), 'T3', 'T4')).toEqual([]);
    // A section it's no longer over by this report, though occupied then.
    expect(stood(head('T4+', 95), 'T2')).toEqual([]);
  });

  it('keeps it on its head’s own section, read clear, however far back its tail reaches', () => {
    const state = having(sees(dj), { trains: { A: holds('T4+', 'S2') } });
    const before = { head: head('T4+', 200), occupied: ['T4'] };
    expect(stoodOn(dj, state, 'A', says('T4+', 200), before)).toMatchObject([{ section: 'T4' }]);
  });
});

describe('two detectors', () => {
  it('disagree only with one occupied and the other clear', () => {
    const disagree = (tc: boolean, ac: boolean) =>
      detectorsDisagree(junction, reading(sees(junction), 'J_T2', tc, ac));
    expect(disagree(true, false)).toEqual(['J_T2']);
    expect(disagree(false, true)).toEqual(['J_T2']);
    expect(disagree(true, true)).toEqual([]);
    expect(disagree(false, false)).toEqual([]);
  });
});

describe('what came into a section', () => {
  /** What the area makes of a section going occupied, after what it knew before. */
  const enters = (m: AreaModel, before: AreaState, ...ids: string[]) =>
    fold(m, before, indicated(...ids.map((id) => section(id, true))));

  it('is a train from a neighbour occupied before and after, that can come this way', () => {
    const into = (trains: Record<string, TrainAuthority>, entered: AreaState['entered']) =>
      enters(dj, having(sees(dj, 'T4'), { trains, entered }), 'T5').entered.T5;
    const A = holds('T4+ T5+', { joint: 'J6' });
    expect(into({ A }, { T4: came('A', ['T3']) })).toEqual(came('A', ['T4']));
    // T4 went clear as T5 went occupied: a train from there would still be in both.
    const swapped = fold(
      dj,
      having(sees(dj, 'T4'), { entered: { T4: came(null, ['T3']) } }),
      indicated(section('T4', false), section('T5', true)),
    );
    expect(swapped.entered.T5?.from).toEqual([]);
    // Both at once: neither came from the other.
    expect(enters(dj, sees(dj), 'T4', 'T5').entered.T5?.from).toEqual([]);
  });

  it('is no train the area knows, whose authority runs the other way or stops short', () => {
    // T2 goes occupied beside T3, which a train is in.
    const into = (trains: Record<string, TrainAuthority>) =>
      enters(dj, having(sees(dj, 'T3'), { trains, entered: { T3: came(null, ['T9']) } }), 'T2')
        .entered.T2;
    expect(into({ A: holds('T3+ T4+', 'S2') })?.from).toEqual([]);
    expect(into({ A: holds('T3+', 'S2', '', replaced('T3+ T4+', 'S2')) })?.from).toEqual([]);
    expect(into({ A: holds('T3- T2- T1-', { joint: 'J1' }) })?.from).toEqual(['T3']);
    // Two trains with authority over T3: only one of them held short of here.
    const two = { A: holds('T3+ T4+', 'S2'), B: holds('T3- T2-', 'S9') };
    expect(into(two)?.from).toEqual(['T3']);
  });

  it('is no train on its way out of the neighbour by the other end, by every authority', () => {
    // T2 goes occupied beside T3, whose train holds T2 too.
    const into = (A: TrainAuthority) =>
      enters(
        dj,
        having(sees(dj, 'T3'), { trains: { A }, entered: { T3: came(null, ['T9']) } }),
        'T2',
      ).entered.T2?.from;
    expect(into(holds('T2+ T3+', 'S2'))).toEqual([]);
    // Which way it runs through T3 is all that counts, not through anywhere else.
    expect(into(holds('T3+', 'S2', '', replaced('T2-', 'S9')))).toEqual([]);
    // The authority a shortening replaced ran back this way: it may still be on it.
    expect(into(holds('T2+ T3+', 'S2', '', replaced('T3- T2-', 'S9')))).toEqual(['T3']);
  });

  it('is no train that came into the neighbour, if its authority here leads only there', () => {
    // A is in T4, and holds nothing over it any more.
    const into = (A: TrainAuthority) =>
      enters(
        dj,
        having(sees(dj, 'T4'), { trains: { A }, entered: { T4: came('A', ['T9']) } }),
        'T3',
      ).entered.T3?.from;
    expect(into(holds('T3+', 'S2'))).toEqual([]);
    expect(into(holds('T3-', 'S9'))).toEqual(['T4']);
    expect(into(holds('T3+ T3-', 'S9'))).toEqual(['T4']);
    // With none over T3 at all, there's no telling: it may have come back.
    expect(into(holds('T5+', { joint: 'J6' }))).toEqual(['T4']);
  });

  it('may be a train whose authority, current or replaced, runs on past the boundary', () => {
    const into = (A: TrainAuthority) =>
      enters(
        west,
        having(sees(west, 'W3'), { trains: { A }, entered: { W3: came(null, ['W2']) } }),
        'E1',
      ).entered.E1?.from;
    const on = { boundary: 'E_S1', next: 'east' };
    expect(into(holds('W3+', on))).toEqual(['W3']);
    expect(into(holds('W3+', 'E_S1'))).toEqual([]);
    expect(into(holds('W3+', 'E_S1', '', replaced('W3+', on)))).toEqual(['W3']);
  });

  it('is nothing only with no way for a train to have come', () => {
    const nothing = (before: AreaState, id: string, m = dj) =>
      enters(m, before, id).entered[id]?.nothing;
    expect(nothing(sees(dj), 'T13')).toBe(true);
    expect(nothing(having(sees(dj), { trains: { A: holds('T13-', 'S7') } }), 'T13')).toBe(false);
    // Beside a section a train came into, or one beside track the area doesn't watch.
    const beside = having(sees(dj, 'T8'), { entered: { T8: came(null, ['T7']) } });
    expect(nothing(beside, 'T13')).toBe(false);
    const failed = having(sees(dj, 'T8'), { entered: { T8: came(null, [], true) } });
    expect(nothing(failed, 'T13')).toBe(true);
    expect(nothing(sees(west), 'W3', west)).toBe(true);
    expect(nothing(sees(west), 'E2', west)).toBe(false);
    // Beside the edge, a failure may still be a train come in off it.
    const edge = having(sees(dj, 'T1'), { entered: { T1: came(null, [], true) } });
    expect(nothing(edge, 'T2')).toBe(false);
  });

  it('is nothing on the half of a crossing a known train took the other of', () => {
    const before = having(sees(dj, 'T7'), {
      entered: { T7: came('A', ['T6']) },
      trains: { A: holds('T7- T8-', 'S6') },
    });
    const after = enters(dj, before, 'T8', 'T9');
    expect(after.entered.T9).toMatchObject({ train: null, nothing: true });
    // Nor does a train standing beside that half move on into it.
    const beside = having(sees(dj, 'T7', 'T3'), {
      ...before,
      sections: sees(dj, 'T7', 'T3').sections,
      entered: { ...before.entered, T3: came(null, ['T2']) },
    });
    expect(enters(dj, beside, 'T8', 'T9').entered.T3?.movedOn).toBeUndefined();
    // With no train known on the other half, or one there before, it may have.
    const unknown = having(beside, { trains: {}, entered: { T3: came(null, ['T2']) } });
    const reverse = points(dj, unknown, 'P1', 'reverse');
    expect(enters(dj, reverse, 'T9').entered.T3?.movedOn).toBe(true);
  });

  it('is explained by the crossing’s other half only as a known train took that, just now', () => {
    // A crosses by T8 from T7, with another standing in T3 and P1 set from there for T9.
    const base = points(
      dj,
      having(sees(dj, 'T7', 'T3'), {
        entered: { T7: came('A', ['T6']), T3: came(null, ['T2']) },
        trains: { A: holds('T7- T8-', 'S6') },
      }),
      'P1',
      'reverse',
    );
    const crossed = (more: Partial<AreaState>, ...values: Indication[]) => {
      const { T9, T3 } = fold(dj, having(base, more), indicated(...values)).entered;
      return { nothing: T9?.nothing, from: T9?.from, movedOn: T3?.movedOn === true };
    };
    const [T8, T9] = [section('T8', true), section('T9', true)];
    const explained = { nothing: true, from: [], movedOn: false };
    const mayHaveMoved = { nothing: false, from: ['T3'], movedOn: true };
    expect(crossed({}, T8, T9)).toEqual(explained);
    // T8 doesn't read occupied, or did already.
    expect(crossed({}, T9)).toEqual(mayHaveMoved);
    const already = fold(dj, base, indicated(T8));
    expect(crossed(already, T9)).toEqual(mayHaveMoved);
    // No train the area knows took T8, or it knows one on T9.
    expect(crossed({ trains: {}, entered: { ...base.entered, T7: came(null) } }, T8, T9)).toEqual(
      mayHaveMoved,
    );
    const B = holds('T3+ T9+', 'S4');
    expect(crossed({ trains: { ...base.trains, B } }, T8, T9)).toEqual(mayHaveMoved);
    // A took it, but not seen to come from T7, before and after: something else may be here too.
    const unseen = { nothing: false, from: ['T3'], movedOn: false };
    expect(crossed({}, T8, T9, section('T7', false))).toEqual(unseen);
    expect(crossed({ sections: { ...base.sections, T7: { occupied: false } } }, T8, T9)).toEqual(
      unseen,
    );
    expect(
      crossed(
        { sections: { ...base.sections, T7: { occupied: false } } },
        T8,
        T9,
        section('T7', true),
      ),
    ).toEqual(unseen);
    expect(crossed({ entered: { ...base.entered, T7: came('C') } }, T8, T9)).toEqual(unseen);
  });

  it('marks moved on from only the section a train left', () => {
    const before = having(sees(dj, 'T4'), {
      entered: { T4: came('A', ['T3']) },
      trains: { A: holds('T4+ T5+', { joint: 'J6' }) },
    });
    expect(enters(dj, before, 'T5').entered.T4?.movedOn).toBe(true);
    const other = having(before, { trains: { B: holds('T5+', { joint: 'J6' }) } });
    expect(enters(dj, other, 'T5').entered.T4?.movedOn).toBeUndefined();
  });

  it('unmarks it once the train vanished ahead, unless it went another way', () => {
    // A stood in T4 as T5 failed and was repaired: it never moved on.
    const moved = { ...came('A', ['T3']), movedOn: true as const };
    const vanishes = (entered: AreaState['entered'], train: string | undefined, id = 'T5') =>
      fold(dj, having(sees(dj, 'T4', 'T3'), { entered }), {
        type: 'sectionSuspect',
        section: id,
        why: 'vanished',
        ...(train === undefined ? {} : { train }),
      }).entered;
    expect(vanishes({ T4: moved }, 'A').T4?.movedOn).toBeUndefined();
    expect(vanishes({ T4: moved }, undefined).T4?.movedOn).toBeUndefined();
    expect(vanishes({ T4: { ...moved, train: null } }, 'A').T4?.movedOn).toBeUndefined();
    // Another train vanished there, or this one came from there.
    expect(vanishes({ T4: moved }, 'B').T4?.movedOn).toBe(true);
    expect(vanishes({ T4: { ...moved, from: ['T5'] } }, 'A').T4?.movedOn).toBe(true);
    // Or it was seen to go into T3 as well, still occupied. Not if T3's train came from elsewhere.
    expect(vanishes({ T4: moved, T3: came('A', ['T4']) }, 'A').T4?.movedOn).toBe(true);
    expect(vanishes({ T4: moved, T3: came('A', ['T2']) }, 'A').T4?.movedOn).toBeUndefined();
    // Nor if T3 isn't known occupied any more.
    const unknown = fold(
      dj,
      having(sees(dj, 'T4'), { entered: { T4: moved, T3: came('A', ['T4']) } }),
      { type: 'indicationsLost', ids: ['T3'] },
      { type: 'sectionSuspect', section: 'T5', why: 'vanished', train: 'A' },
    );
    expect(unknown.entered.T3?.from).toEqual(['T4']);
    expect(unknown.entered.T4?.movedOn).toBeUndefined();
    // Only run on to, not vanished from, says nothing of it.
    const reachable = fold(dj, having(sees(dj, 'T4'), { entered: { T4: moved } }), {
      type: 'sectionSuspect',
      section: 'T5',
      why: 'reachable',
      train: 'A',
    });
    expect(reachable.entered.T4?.movedOn).toBe(true);
  });

  it('is the train taken up there: registered, accepted or resumed', () => {
    const entered = { T4: came(null, [], true), T13: came(null, [], true) };
    const state = having(sees(dj, 'T4', 'T13'), {
      entered,
      routes: { 'S1-S2': lock(dj, 'S1-S2', { locked: ['T4'] }) },
    });
    const resumed = fold(dj, state, {
      type: 'trainResumed',
      train: 'A',
      route: 'S1-S2',
      setting: 1,
      section: 'T4',
      end: { signal: 'S2' },
    });
    expect(resumed.entered).toEqual({ T4: came(null), T13: came(null, [], true) });
    const accepted = fold(
      east,
      having(sees(east, 'W3', 'E3'), {
        entered: { W3: came(null, [], true), E3: came(null, [], true) },
      }),
      { type: 'trainAccepted', train: 'A', at: 'E_S1', from: 'west' },
    );
    expect(accepted.entered).toEqual({ W3: came(null), E3: came(null, [], true) });
    // A grant on past the end of its berth takes nothing up: T5 failed ahead of it.
    const granted = fold(
      dj,
      having(sees(dj, 'T4', 'T5'), {
        entered: { T5: came(null, [], true) },
        trains: { A: holds('T4+', 'S2') },
      }),
      {
        type: 'authorityGranted',
        train: 'A',
        version: 2,
        routes: [{ route: 'S2-J6', setting: 1 }],
        end: { joint: 'J6' },
      },
    );
    expect(granted.entered.T5?.nothing).toBe(true);
  });

  it('drops a train’s having moved on only where another is registered on it now', () => {
    const moved = { ...came('B', ['T3']), movedOn: true as const };
    const registers = (...occupied: string[]) =>
      fold(dj, having(sees(dj, ...occupied), { entered: { T4: moved } }), {
        type: 'trainRegistered',
        train: 'A',
        berth: 'S2',
      }).entered.T4;
    expect(registers('T4')).toEqual(came('A'));
    expect(registers()).toEqual(moved);
  });
});

describe('the fold’s other near misses', () => {
  it('knows every train over a section, by either authority, in id order', () => {
    const trains = {
      C: holds('T4+', 'S2'),
      A: holds('T1+', 'S1', '', replaced('T1+ T4+', 'S2')),
      D: holds('T4+', 'S2'),
      E: holds('T1+', 'S1'),
      B: holds('T4+', 'S2'),
    };
    expect(trainsOver(having(sees(dj), { trains }), 'T4')).toEqual(['A', 'B', 'C', 'D']);
  });

  it('lets go a fringe lock only by the neighbour and setting it is for', () => {
    const state = having(sees(east), {
      fringeLocks: { 'W_S3-E_S1': { setting: 2, by: 'west' } },
    });
    const release = (setting: number, by: string) =>
      fold(east, state, { type: 'fringeReleased', route: 'W_S3-E_S1', setting, by }).fringeLocks;
    expect(release(2, 'west')).toEqual({});
    expect(release(1, 'west')).toEqual(state.fringeLocks);
    expect(release(2, 'elsewhere')).toEqual(state.fringeLocks);
  });

  it('keeps what one neighbour holds as another answers, and only what is that one’s', () => {
    const state = having(sees(west), { fringeHeld: { 'W_S3-E_S1': 1 } });
    const answer = (by: string, routes: { route: string; setting: number }[]) =>
      fold(west, state, { type: 'fringeHeld', by, routes }).fringeHeld;
    expect(answer('elsewhere', [])).toEqual({ 'W_S3-E_S1': 1 });
    expect(answer('east', [])).toEqual({});
    expect(answer('east', [{ route: 'W_S1-W_S3', setting: 1 }])).toEqual({});
    // A refusal of another setting is no word of this one.
    const refused = (setting: number) =>
      fold(west, state, {
        type: 'fringeRefused',
        route: 'W_S3-E_S1',
        setting,
        with: 'E_S1-E_S3',
      }).fringeHeld;
    expect(refused(1)).toEqual({});
    expect(refused(2)).toEqual({ 'W_S3-E_S1': 1 });
  });

  it('commands a set of points only while its route holds their section', () => {
    const throws = (locked: string[]) => {
      const routes = { 'S1-S4': lock(dj, 'S1-S4', { locked, overlapLocked: false }) };
      return outputsOf(dj, having(sees(dj), { routes })).points;
    };
    expect(throws(['T2', 'T3', 'T9'])).toEqual({ P3: 'normal', P1: 'reverse' });
    expect(throws(['T9'])).toEqual({});
  });

  it('sends on only the throws that changed', () => {
    const out = (points: Record<string, 'normal' | 'reverse'>) => ({ aspects: {}, points });
    const was = out({ P1: 'normal', P2: 'normal' });
    expect(changedCommands(was, out({ P1: 'normal', P2: 'reverse' }))).toEqual([
      { type: 'throw', points: 'P2', to: 'reverse' },
    ]);
  });

  it('calls stale every object not heard of for long enough, and none unknown already', () => {
    const state = fold(dj, sees(dj), { type: 'indicationsLost', ids: ['T2', 'P2'] });
    const heard = new Map([...dj.sections, ...dj.points.keys()].map((id) => [id, 1_000]));
    const late = new Map([...heard, ['T1', 0], ['T2', 0], ['P1', 0], ['P2', 0]] as const);
    expect(staleObjects(dj, state, late, 1_000, 1_000)).toEqual(['T1', 'P1']);
    expect(staleObjects(dj, state, late, 999, 1_000)).toEqual([]);
    heard.delete('T1');
    expect(staleObjects(dj, state, heard, 1_000, 1_000)).toEqual(['T1']);
  });
});
