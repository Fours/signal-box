// The rules the hunt found wanting on Little Railway (milestone 7, T1; decisions 0023 and 0026), on
// its own layout: two loops, whose trains come round again, crossing at a diamond, whose two halves
// share a track circuit. Pure, as in suspicion.test.ts: each report from the field folded in, then
// what the area decides from it.
//
// Loop B runs BT6, S3▸, BT1, BT2 (the diamond), BT3, BT4, S4▸, BT5 and round to BT6. Loop A runs
// AT3, S2▸, AT4, AT5, AT6, S1▸, AT1, AT2 (the diamond) and round to AT3.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Indication } from '../../src/field/index.js';
import { areaModel, type AreaState, type InterlockingEvent } from '../../src/interlocking/index.js';
import { liftEvents } from '../../src/interlocking/emergency.js';
import { releasesOf } from '../../src/interlocking/release.js';
import {
  clearingEvents,
  reportedEvents,
  seenIn,
  type HeardReport,
  type Seen,
} from '../../src/interlocking/suspicion.js';
import { loadLayout } from '../../src/layout/index.js';

const layout = loadLayout(
  JSON.parse(readFileSync(new URL('../../layouts/little-railway.json', import.meta.url), 'utf8')),
);
const model = areaModel(layout, 'loops');
const SLACK_MS = 2_000;

/** What the field says of the sections: these occupied, every other clear. */
const only = (...occupied: string[]): Indication[] =>
  model.sections.map((id) => ({ kind: 'section', id, occupied: occupied.includes(id) }));

const fold = (state: AreaState, ...events: InterlockingEvent[]): AreaState =>
  events.reduce(model.onEvent, state);

/** One report from the field: the state after it, and the suspicion it brings about. */
function indicate(
  state: AreaState,
  values: readonly Indication[],
  reports: ReadonlyMap<string, HeardReport> = new Map(),
  seen?: Seen,
): { state: AreaState; doubts: InterlockingEvent[] } {
  const after = fold(state, { type: 'indicated', values });
  const doubts = clearingEvents(model, state, after, reports, SLACK_MS, seen);
  return { state: fold(after, ...doubts), doubts };
}

/** Each report from the field in turn. */
const run = (state: AreaState, ...reports: (readonly Indication[])[]): AreaState =>
  reports.reduce((s, values) => indicate(s, values).state, state);

/** b1 on BT6 at S3, with authority on to the end of each of these routes, granted at once. */
function b1At(state: AreaState, ...routes: ('S3-S4' | 'S4-S3')[]): AreaState {
  const known = fold(state, { type: 'trainRegistered', train: 'b1', berth: 'S3' });
  return granted(known, 'b1', ...routes);
}

/** a1 on AT6 at S1, with authority round to S2, over the diamond. */
const a1At = (state: AreaState): AreaState =>
  granted(fold(state, { type: 'trainRegistered', train: 'a1', berth: 'S1' }), 'a1', 'S1-S2');

/** A train's authority extended over routes, each set and cleared for the first time. */
function granted(state: AreaState, train: string, ...routes: string[]): AreaState {
  return fold(
    state,
    ...routes.flatMap((route): InterlockingEvent[] => [
      { type: 'routeSet', route, setting: 1 },
      { type: 'signalCleared', route, setting: 1 },
    ]),
    {
      type: 'authorityGranted',
      train,
      version: state.authorityVersion + 1,
      routes: routes.map((route) => ({ route, setting: 1 })),
      end: { signal: routes.at(-1)?.split('-')[1] ?? '' },
    },
  );
}

/** A report from a train running up its loop, `ageMs` old. */
const heard = (section: string, offset: number, speed: number, ageMs: number): HeardReport => ({
  head: { section, offset, direction: 'up' },
  speed,
  length: 120,
  ageMs,
  reach: Infinity,
});

describe('a train that laps', () => {
  // The hunt's seed 57 of heavy: b1 was last heard in BT3 at 53 s, came round to BT6 under a radio
  // cut, and was granted S3-S4 again, over BT3. A lie then read BT6 clear over it.
  const onBT6 = b1At(run(model.initial, only('BT5'), only('BT5', 'BT6'), only('BT6')), 'S3-S4');
  const seen = (sinceMs: number): Seen => ({
    occupiedMs: new Map(),
    lengths: new Map(),
    sinceMs: new Map([['BT6', sinceMs]]),
  });

  it('isn’t past a section by a report from before it came round to it', () => {
    const before = new Map([['b1', heard('BT3', 253, 15, 36_000)]]);
    expect(indicate(onBT6, only(), before, seen(13_000)).doubts).toContainEqual({
      type: 'sectionSuspect',
      section: 'BT6',
      why: 'vanished',
      train: 'b1',
    });
  });

  it('is by one sent since', () => {
    const since = new Map([['b1', heard('BT3', 253, 15, 1_000)]]);
    expect(indicate(onBT6, only(), since, seen(60_000)).doubts).toEqual([]);
  });
});

describe('a train seen to move on into a section it then vanished from', () => {
  // The hunt's seed 37 of lies: b1 stood on the diamond as BT3's track circuit failed ahead of it,
  // which looked like b1 moving on into BT3, and was repaired. b1's authority lapsed, and a lie on
  // the diamond was taken for its tail leaving.
  const onDiamond = run(
    b1At(run(model.initial, only(), only('BT6')), 'S3-S4'),
    only('BT6', 'BT1'),
    only('BT1'),
    only('BT1', 'BT2', 'AT2'),
    only('BT1', 'BT2', 'AT2', 'BT3'),
  );

  it('may never have moved: the section behind it going clear isn’t explained', () => {
    expect(onDiamond.entered.BT2).toMatchObject({ train: 'b1', movedOn: true });
    const repaired = indicate(onDiamond, only('BT1', 'BT2', 'AT2'));
    expect(repaired.doubts).toContainEqual({
      type: 'sectionSuspect',
      section: 'BT3',
      why: 'vanished',
      train: 'b1',
    });
    expect(repaired.state.entered.BT2).toEqual({ train: 'b1', from: ['BT1'], nothing: false });
    const lapsed = fold(repaired.state, { type: 'authorityLapsed', train: 'b1', version: 2 });
    expect(indicate(lapsed, only('BT1')).doubts).toContainEqual({
      type: 'sectionSuspect',
      section: 'BT2',
      why: 'vanished',
      train: 'b1',
    });
  });

  it('did, if the section behind it goes clear while the one ahead is occupied', () => {
    expect(indicate(onDiamond, only('BT3')).doubts).toEqual([]);
  });
});

describe('a train past its signal, its tail under a lie that ends', () => {
  it('isn’t moving on backwards, though it has no authority where its head is', () => {
    // The hunt's seed 901 of chaos heavy: b1 overran S3 by 2 m, with authority to S3 alone, and a
    // lie on BT6 under its tail ended. BT1 looked left, and a lie over b1 there was believed.
    const past = run(
      fold(run(model.initial, only(), only('BT6')), {
        type: 'trainRegistered',
        train: 'b1',
        berth: 'S3',
      }),
      only('BT6', 'BT1'),
    );
    const seen = fold(past, { type: 'trainSeenIn', train: 'b1', section: 'BT1' });
    const back = run(seen, only('BT1'), only('BT6', 'BT1'));
    expect(back.entered.BT6).toEqual({ train: 'b1', from: [], nothing: false });
    expect(back.entered.BT1).toEqual({ train: 'b1', from: [], nothing: false });
  });
});

describe('a stop for a section the train braked into', () => {
  // Found by hand from the hunt's seed 756 of heavy: an obstruction fell in BT4, ahead of b1, which
  // stopped in it, short. Its radio was cut until its authority lapsed. Registered again at S4, it
  // was given S4-S3, and ran into the obstruction. test/rehearsal/little-railway.test.ts runs it.
  const inBT3 = run(
    b1At(run(model.initial, only(), only('BT6')), 'S3-S4'),
    only('BT6', 'BT1'),
    only('BT1'),
    only('BT1', 'BT2', 'AT2'),
    only('BT2', 'AT2', 'BT3'),
    only('BT3'),
  );
  const stop = {
    at: { section: 'BT3', direction: 'up' },
    cause: { section: 'BT4', why: 'occupied' },
  } as const;
  const lapsed = fold(
    run(inBT3, only('BT3', 'BT4')),
    { type: 'emergencyStopped', train: 'b1', version: 3, ...stop },
    { type: 'indicated', values: only('BT4') },
    { type: 'authorityLapsed', train: 'b1', version: 3 },
  );
  const again: InterlockingEvent = { type: 'trainRegistered', train: 'b1', berth: 'S4' };

  it('is still on it when its authority has lapsed and it’s registered again', () => {
    expect(lapsed.trains.b1).toBeUndefined();
    expect(lapsed.lapsedStops).toEqual({ b1: stop });
    const restarted = fold(lapsed, { type: 'started' }, { type: 'indicated', values: only('BT4') });
    const registered = fold(restarted, again);
    expect(registered.trains.b1).toMatchObject({ steps: [{ section: 'BT4' }], emergency: stop });
    expect(registered.lapsedStops).toEqual({});
    // And isn't lifted there, as it wasn't before.
    const report = {
      train: 'b1',
      speed: 0,
      holds: registered.trains.b1?.version ?? 0,
      head: { section: 'BT4', offset: 57, direction: 'up' },
    } as const;
    expect(liftEvents(model, registered, report)).toEqual([]);
  });

  it('goes once the section reads clear, and is on no other train', () => {
    expect(fold(lapsed, { type: 'indicated', values: only() }).lapsedStops).toEqual({});
    const other = fold(lapsed, { type: 'trainRegistered', train: 'a1', berth: 'S1' });
    expect(other.trains.a1?.emergency).toBeUndefined();
    expect(other.lapsedStops).toEqual({ b1: stop });
  });

  it('isn’t kept for points, which the area judges afresh', () => {
    const points = fold(
      inBT3,
      {
        type: 'emergencyStopped',
        train: 'b1',
        version: 3,
        at: stop.at,
        cause: { points: 'P', why: 'undetected' },
      },
      { type: 'authorityLapsed', train: 'b1', version: 3 },
    );
    expect(points.lapsedStops).toEqual({});
  });
});

describe('a train standing beside the diamond as another crosses it', () => {
  // The hunt's seed 34 of heavy, shrunk: b1 stood in BT1, its authority lapsed, and a1 crossed on
  // AT2. BT2 shares its track circuit, so it read occupied too, which looked like b1 moving on into
  // it, and a lie on BT1 was taken for its tail leaving.
  const standing = fold(
    run(b1At(run(model.initial, only(), only('BT6')), 'S3-S4'), only('BT6', 'BT1'), only('BT1')),
    { type: 'authorityLapsed', train: 'b1', version: 2 },
  );
  const beside = run(
    a1At(standing),
    only('BT1', 'AT6'),
    only('BT1', 'AT6', 'AT1'),
    only('BT1', 'AT1'),
  );
  const crossed = run(beside, only('BT1', 'AT1', 'AT2', 'BT2'));

  it('hasn’t moved on into the diamond: a lie over it isn’t explained', () => {
    expect(crossed.entered.BT1).toEqual({ train: 'b1', from: ['BT6'], nothing: false });
    expect(crossed.entered.BT2).toEqual({ train: null, from: [], nothing: true });
    expect(crossed.entered.AT1?.movedOn).toBe(true);
    expect(indicate(crossed, only('AT1', 'AT2', 'BT2')).doubts).toContainEqual({
      type: 'sectionSuspect',
      section: 'BT1',
      why: 'vanished',
      train: 'b1',
    });
    // And a1 leaving it leaves nothing suspect.
    const left = run(
      crossed,
      only('BT1', 'AT1', 'AT2', 'BT2', 'AT3'),
      only('BT1', 'AT2', 'BT2', 'AT3'),
    );
    expect(indicate(left, only('BT1', 'AT3')).doubts).toEqual([]);
  });

  it('may have, if the other train wasn’t seen next to it: something came into its half', () => {
    // a1 with authority over AT2, but in AT6, a section away.
    const away = run(a1At(standing), only('BT1', 'AT6'));
    const taken = run(away, only('BT1', 'AT6', 'AT2', 'BT2'));
    expect(taken.entered.BT2).toEqual({ train: null, from: ['BT1'], nothing: false });
    expect(taken.entered.BT1?.movedOn).toBeUndefined();
  });
});

describe('a lie under a train’s tail that ends', () => {
  // The hunt's seed 32 of heavy: BT6 read clear under b1 as it ran on into BT1, so the area never
  // saw BT1 entered from it. BT6 read occupied again, which looked like b1 moving on backwards.
  const onBT1 = run(b1At(run(model.initial, only(), only('BT6')), 'S3-S4'), only(), only('BT1'));

  it('isn’t the train moving on backwards, out of the section its head is in', () => {
    const back = indicate(onBT1, only('BT6', 'BT1')).state;
    expect(back.entered.BT6).toEqual({ train: 'b1', from: [], nothing: false });
    expect(back.entered.BT1?.movedOn).toBeUndefined();
    // Its reports have since put it on BT6 and BT1, and cleared the rest it could have run on to.
    const believed = fold(
      back,
      ...Object.keys(back.suspect).map((section): InterlockingEvent => {
        return { type: 'suspicionCleared', section, why: 'report' };
      }),
    );
    const lapsed = fold(believed, { type: 'authorityLapsed', train: 'b1', version: 2 });
    expect(indicate(lapsed, only('BT6')).doubts).toContainEqual({
      type: 'sectionSuspect',
      section: 'BT1',
      why: 'vanished',
      train: 'b1',
    });
  });

  it('is the train coming on, when the section ahead of it is the one that lay clear', () => {
    const on = run(b1At(run(model.initial, only(), only('BT6')), 'S3-S4'), only('BT6', 'BT1'));
    expect(on.entered.BT1).toMatchObject({ train: 'b1', from: ['BT6'] });
    expect(on.entered.BT6?.movedOn).toBe(true);
  });
});

describe('the diamond’s two halves', () => {
  it('are both suspect once a train could have run on to one of them', () => {
    // The hunt's seed 75 of heavy: a1 vanished from AT5, and could have reached AT2. It ran on to
    // it under a lie there, and the area believed BT2, on the same track circuit, clear.
    const at = a1At(run(model.initial, only(), only('AT6')));
    const { doubts } = indicate(at, only());
    for (const section of ['AT2', 'BT2']) {
      expect(doubts).toContainEqual({
        type: 'sectionSuspect',
        section,
        why: 'reachable',
        train: 'a1',
      });
    }
  });

  it('are lost with the one train on them, which its report clears both of', () => {
    // The hunt's seeds 35 of chaos network and 30 of heavy: the area lost its indications with b1
    // on the diamond, and found AT2 occupied with no train it knew. The lost train it took AT2's
    // going clear for left all of loop A suspect, and a1 held by it, for good.
    const onDiamond = run(
      b1At(run(model.initial, only(), only('BT6')), 'S3-S4'),
      only('BT6', 'BT1'),
      only('BT1'),
      only('BT1', 'BT2', 'AT2'),
    );
    const lost = fold(onDiamond, { type: 'indicationsLost', ids: model.sections });
    const found = fold(lost, { type: 'indicated', values: only('BT2', 'AT2') });
    // What came into AT2 as it found it, in those runs.
    const nobody = { train: null, from: [], nothing: false };
    const unseen = { ...found, entered: { ...found.entered, AT2: nobody } };
    const { state, doubts } = indicate(unseen, only());
    const of = (section: string) =>
      doubts.filter((d) => d.type === 'sectionSuspect' && d.section === section);
    expect(of('AT2')).toEqual([
      { type: 'sectionSuspect', section: 'AT2', why: 'vanished', train: 'b1' },
    ]);
    for (const section of ['AT1', 'AT3', 'AT4', 'AT5', 'AT6']) expect(of(section)).toEqual([]);
    const report = { ...heard('BT3', 200, 15, 100), holds: 2 };
    const cleared = reportedEvents(model, state, 'b1', report, SLACK_MS);
    for (const section of ['AT2', 'BT2']) {
      expect(cleared).toContainEqual({ type: 'suspicionCleared', section, why: 'report' });
    }
  });
});

describe('a train’s lock on its approach', () => {
  it('lets go of what the train has passed, though a lie hid it moving on', () => {
    // The hunt's seed 1 of lies: a1 registered on S1's approach, in AT4, and AT6 lay clear under
    // it as it ran on, so AT5 went clear with nothing ahead. Its lock was never let go, and a1,
    // round again at S2, was refused S2-S1 by it for good.
    const registered = fold(run(model.initial, only(), only('AT4')), {
      type: 'trainRegistered',
      train: 'a1',
      berth: 'S1',
      sections: ['AT4', 'AT5', 'AT6'],
    });
    let state = granted(registered, 'a1', 'S1-S2');
    const step = (...occupied: string[]): InterlockingEvent[] => {
      const before = state;
      const { state: after, doubts } = indicate(before, only(...occupied));
      // Its reports clear what it's suspected of, as they come.
      const believed = fold(
        after,
        ...doubts.map((d): InterlockingEvent => {
          const section = 'section' in d ? d.section : '';
          return { type: 'suspicionCleared', section, why: 'report' };
        }),
      );
      const releases = releasesOf(model, before, believed);
      state = fold(believed, ...releases);
      return releases;
    };
    step('AT4', 'AT5');
    step('AT5');
    expect(state.trainLocks).toEqual({ a1: ['AT5', 'AT6'] });
    // On AT6, lying clear.
    step();
    expect(state.trainLocks).toEqual({ a1: ['AT5', 'AT6'] });
    step('AT1');
    step('AT1', 'AT2', 'BT2');
    // Through S1-S2's first section, and so past its lock.
    expect(step('AT2', 'BT2')).toEqual([
      { type: 'sectionReleased', route: 'S1-S2', setting: 1, section: 'AT1' },
      { type: 'trainLockReleased', train: 'a1', section: 'AT5' },
      { type: 'trainLockReleased', train: 'a1', section: 'AT6' },
    ]);
    expect(state.trainLocks).toEqual({});
  });
});

describe('a train that overran its signal', () => {
  // The hunt's seeds 34 and 24 of heavy: b1 braked late and stood 2 m past S3, in BT1. Its authority
  // ended at S3, so the area took BT1 going occupied for a failed track circuit, though b1 reported
  // from there until its authority lapsed. A lie then read BT1 clear over it.
  const past = run(
    fold(run(model.initial, only(), only('BT6')), {
      type: 'trainRegistered',
      train: 'b1',
      berth: 'S3',
    }),
    only('BT6', 'BT1'),
  );
  const lapse: InterlockingEvent = { type: 'authorityLapsed', train: 'b1', version: 1 };
  const inBT1 = (ageMs: number) => seenIn(past, 'b1', heard('BT1', 2, 0, ageMs), 5_000);

  it('is what came into the section it reports from, though its authority ends short of it', () => {
    expect(past.entered.BT1).toEqual({ train: null, from: [], nothing: true });
    expect(inBT1(100)).toEqual([{ type: 'trainSeenIn', train: 'b1', section: 'BT1' }]);
    const seen = fold(past, ...inBT1(100));
    expect(seen.entered.BT1).toEqual({ train: 'b1', from: [], nothing: false });
    expect(seenIn(seen, 'b1', heard('BT1', 2, 0, 100), 5_000)).toEqual([]);
    expect(indicate(fold(seen, lapse), only('BT6')).doubts).toContainEqual({
      type: 'sectionSuspect',
      section: 'BT1',
      why: 'vanished',
      train: 'b1',
    });
  });

  it('isn’t by a report from before the section went occupied, nor from a train it doesn’t know', () => {
    expect(inBT1(6_000)).toEqual([]);
    expect(seenIn(past, 'b1', heard('BT6', 160, 0, 100), 5_000)).toEqual([]);
    expect(seenIn(fold(past, lapse), 'b1', heard('BT1', 2, 0, 100), 5_000)).toEqual([]);
    // Nothing seen in BT1: its going clear is a failed track circuit's.
    expect(indicate(fold(past, lapse), only('BT6')).doubts).toEqual([]);
  });
});
