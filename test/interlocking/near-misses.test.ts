// Milestone 7, T7: the near misses mutation testing found nothing to notice in the interlocking's
// rules. Each rule is met once, then asked again with one thing about it changed: another train,
// route or setting that would have met it, a shortened authority the train may still be running on,
// or evidence short of what the rule needs.
import { describe, expect, it } from 'vitest';
import {
  acceptEvents,
  answerEvents,
  answerWanted,
  approachOf,
  authorityDownlink,
  berthOf,
  cancelEvents,
  causeAhead,
  causeUnderTrain,
  clearAhead,
  downlinkOf,
  emergencyEvents,
  expectedTrains,
  grantEvents,
  lapseEvents,
  leftEvents,
  onlyThisTrain,
  overlapsWaiting,
  reached,
  releasesOf,
  reportEvents,
  resumeOf,
  sharedEnds,
  shortenEvents,
  timersOf,
  type AreaModel,
  type AreaState,
  type EmergencyStop,
  type InterlockingEvent,
  type Suspicion,
  type TrainAuthority,
} from '../../src/interlocking/index.js';
import { misplacedAhead, stepsAhead } from '../../src/interlocking/emergency.js';
import { sameWanted } from '../../src/interlocking/fringe.js';
import { overlapTimedOutEvents, passedEvents } from '../../src/interlocking/release.js';
import {
  dj,
  east,
  fold,
  having,
  head,
  holds,
  junction,
  lock,
  loops,
  points,
  replaced,
  report,
  sees,
  settings,
  single,
  steps,
  terminus,
  west,
} from './states.js';

const suspect = (why: Suspicion['why'], train?: string): Suspicion =>
  train === undefined ? { why } : { why, train };
const types = (events: readonly InterlockingEvent[]) => events.map((e) => e.type);
/** What the area persists on a report, every train it knows live. */
const reports = (m: AreaModel, state: AreaState, ...of: Parameters<typeof report>) =>
  reportEvents(m, state, report(...of), new Set(Object.keys(state.trains)), new Set());

describe('granting', () => {
  it('extends a train only over a route from the signal its authority ends at', () => {
    const state = having(sees(dj, 'T1'), {
      trains: { A: holds('T1+', 'S1') },
      routes: { 'S6-S7': lock(dj, 'S6-S7', { phase: 'cleared' }) },
    });
    expect(grantEvents(dj, state)).toEqual([]);
    const from = having(state, {
      routes: { ...state.routes, 'S1-S2': lock(dj, 'S1-S2', { phase: 'cleared' }) },
    });
    expect(grantEvents(dj, from)).toMatchObject([{ train: 'A', routes: settings('S1-S2#1') }]);
  });

  it('goes through its trains in id order', () => {
    const at = (boundary: string) => holds('E1+', { boundary, next: 'east' });
    const trains = { C: at('E_S1'), A: at('E_S1'), D: at('E_S1'), B: at('E_S1') };
    const state = having(sees(west), { trains });
    expect(expectedTrains(state).map((e) => e.train)).toEqual(['A', 'B', 'C', 'D']);
    const twice = having(sees(dj), {
      trains: {
        A: holds('T4+', 'S8'),
        B: holds('T4+', 'S2'),
        C: holds('T4+', 'S8'),
        D: holds('T4+', 'S2'),
      },
    });
    expect(sharedEnds(twice)).toEqual(['S2', 'S8']);
  });

  it('counts as reached only what a live authority reaches', () => {
    const state = having(sees(dj), { trains: { A: holds('T4+', 'S2', 'S1-S2#1') } });
    expect([...reached(state, new Set(['A']))]).toEqual(['S1-S2#1']);
    expect([...reached(state, new Set(['B']))]).toEqual([]);
  });
});

describe('taking up a train the area doesn’t know', () => {
  const atS1 = report('A', head('T1+'));

  it('at a berth known occupied by more than its own report', () => {
    const suspected = (s: Suspicion, occupied = false) =>
      berthOf(dj, having(sees(dj, ...(occupied ? ['T1'] : [])), { suspect: { T1: s } }), atS1);
    expect(suspected(suspect('report', 'A'))).toBeNull();
    // Read occupied besides, suspected of another train's report, or for another reason.
    expect(suspected(suspect('report', 'A'), true)).toBe('S1');
    expect(suspected(suspect('report', 'B'))).toBe('S1');
    expect(suspected(suspect('vanished', 'A'))).toBe('S1');
  });

  it('at a berth no other train holds, by its authority or the one a shortening replaced', () => {
    const with_ = (id: string, train: TrainAuthority) =>
      berthOf(dj, having(sees(dj, 'T1'), { trains: { [id]: train } }), atS1);
    expect(with_('A', holds('T1+', 'S1'))).toBe('S1');
    expect(with_('B', holds('T4+', 'S2'))).toBe('S1');
    expect(with_('B', holds('T1+ T2+', 'S2'))).toBeNull();
    expect(with_('B', holds('T4+', 'S2', '', replaced('T1+ T2+', 'S2')))).toBeNull();
  });

  describe('on an approach', () => {
    const inT2 = { train: 'A', head: head('T2+') };
    const state = sees(dj, 'T2');
    const found = { berth: 'S2', sections: ['T2', 'T3', 'T4'] };
    const over = (more: Partial<AreaState>) => approachOf(dj, having(state, more), inT2);

    it('no other train holds any of', () => {
      expect(over({})).toEqual(found);
      expect(over({ trains: { A: holds('T2+ T3+', 'S2') } })).toEqual(found);
      expect(over({ trains: { B: holds('T13-', 'S7') } })).toEqual(found);
      expect(over({ trains: { B: holds('T4+ T5+', 'S2') } })).toBeNull();
      expect(
        over({ trains: { B: holds('T13-', 'S7', '', replaced('T4+ T5+', 'S2')) } }),
      ).toBeNull();
    });

    it('nor any lock is on but of the route it’s in', () => {
      expect(over({ trainLocks: { B: ['T4'] } })).toBeNull();
      expect(over({ trainLocks: { B: ['T13'] } })).toEqual(found);
      expect(over({ routes: { 'S1-S2': lock(dj, 'S1-S2') } })).toEqual(found);
    });

    it('nor an overlap is on, of another route or a neighbour’s', () => {
      const inT4 = { train: 'A', head: head('L_T4+') };
      const onto = (more: Partial<AreaState>) =>
        approachOf(single, having(sees(single, 'L_T4'), more), inT4);
      expect(onto({})).toMatchObject({ berth: 'L_S3' });
      const locked = ['L_T5'];
      const across = { 'L_S2-L_S4': lock(single, 'L_S2-L_S4', { locked }) };
      expect(onto({ routes: across })).toBeNull();
      const behind = { 'L_S7-L_S1': lock(single, 'L_S7-L_S1') };
      expect(onto({ routes: behind })).toBeNull();

      const inT9 = { train: 'A', head: head('L_T9-') };
      const held = (route: string, by: string) =>
        approachOf(
          single,
          having(sees(single, 'L_T9'), { fringeLocks: { [route]: { setting: 1, by } } }),
          inT9,
        );
      expect(held('J_S2-L_S7', 'junction')).toMatchObject({ berth: 'L_S2' });
      expect(held('T_S3-L_S8', 'terminus')).toBeNull();
    });
  });

  describe('inside a route it stopped in', () => {
    const inT3 = { head: head('T3+'), speed: 0 };
    const route = lock(dj, 'S1-S2', { locked: ['T3', 'T4'] });
    const over = (more: Partial<AreaState>, ...occupied: string[]) =>
      resumeOf(dj, having(sees(dj, ...occupied), { routes: { 'S1-S2': route }, ...more }), inT3);

    it('entered, still holding the section it stands in, known occupied', () => {
      expect(over({}, 'T3')).toMatchObject({ route: 'S1-S2', section: 'T3' });
      expect(over({})).toBeNull();
      for (const more of [{ phase: 'cleared' as const }, { locked: ['T4'] }]) {
        expect(over({ routes: { 'S1-S2': { ...route, ...more } } }, 'T3')).toBeNull();
      }
    });

    it('that no train the area knows holds, nor any of its sections', () => {
      const by = (train: TrainAuthority) => over({ trains: { B: train } }, 'T3');
      expect(by(holds('T13-', 'S7', 'S6-S7#1'))).toMatchObject({ route: 'S1-S2' });
      expect(by(holds('T5+', { joint: 'J6' }, 'S1-S2#1 S2-J6#1'))).toBeNull();
      expect(by(holds('T4+ T5+', 'S2'))).toBeNull();
      expect(by(holds('T13-', 'S7', '', replaced('T4+', 'S2', 'S1-S2#1')))).toBeNull();
    });
  });

  it('gives it, taken up, each route on from there that has cleared', () => {
    const state = having(sees(dj, 'T3'), {
      routes: {
        'S1-S2': lock(dj, 'S1-S2', { locked: ['T3', 'T4'], overlapLocked: false }),
        'S2-J6': lock(dj, 'S2-J6', { phase: 'cleared' }),
      },
    });
    expect(reports(dj, state, 'A', head('T3+'))).toMatchObject([
      { type: 'trainRegistered', berth: 'S2' },
      { type: 'authorityGranted', train: 'A', routes: settings('S2-J6#1') },
    ]);
    // And one the area knew only as due there.
    const due = having(state, { trains: { A: holds('T1+', 'S1') } });
    expect(types(reports(dj, due, 'A', head('T3+')))).toEqual(['trainResumed', 'authorityGranted']);
  });
});

describe('taking up again a train the area knows', () => {
  const route = lock(dj, 'S1-S2', { locked: ['T3', 'T4'] });
  const due = (A: TrainAuthority, others: Record<string, TrainAuthority> = {}) =>
    types(
      reports(
        dj,
        having(sees(dj, 'T3'), { routes: { 'S1-S2': route }, trains: { A, ...others } }),
        'A',
        head('T3+'),
      ),
    );

  it('one due at a signal, holding no route by either authority it may run on', () => {
    expect(due(holds('T1+', 'S1'))).toEqual(['trainResumed']);
    const shortened = holds('T1+', 'S1', '', replaced('T1+ T13-', 'S7', 'S6-S7#1'));
    expect(due(shortened)).not.toContain('trainResumed');
  });

  it('where no other train holds the route', () => {
    const other = { B: holds('T4+', 'S2', 'S1-S2#1') };
    expect(due(holds('T1+', 'S1'), other)).not.toContain('trainResumed');
  });

  describe('handed on with a route, and past it', () => {
    // East was told A would come from W3, and gave it E_S1-E_S3. It stands at E_S5's berth, E2.
    const at = (A: TrainAuthority, where: string) =>
      reports(east, having(sees(east, where.slice(0, -1)), { trains: { A } }), 'A', head(where));
    const given = 'E_S1-E_S3#1';

    it('registers it at the berth it stands at', () => {
      expect(at(holds('W3+ E1+', 'E_S3', given), 'E2+')).toMatchObject([
        { type: 'trainRegistered', berth: 'E_S5' },
      ]);
    });

    it('not on a step of its authority, nor once an authority of it starts in this area', () => {
      expect(types(at(holds('W3+ E1+ E2+', 'E_S3', given), 'E2+'))).not.toContain(
        'trainRegistered',
      );
      expect(types(at(holds('E1+', 'E_S3', given), 'E2+'))).not.toContain('trainRegistered');
      const shortened = replaced('E1+', 'E_S3', given);
      expect(types(at(holds('W3+', 'E_S1', given, shortened), 'E2+'))).not.toContain(
        'trainRegistered',
      );
      const over = replaced('W3+ E1+ E2+', 'E_S5', given);
      expect(types(at(holds('W3+', 'E_S1', given, over), 'E2+'))).not.toContain('trainRegistered');
    });
  });

  describe('turned round in a platform', () => {
    // u1 ran into T_T5, to buffers, and faces out, at T_S3's berth.
    const state = (A: TrainAuthority, routes: AreaState['routes'] = {}) =>
      having(sees(terminus, 'T_T5'), {
        trains: { A },
        routes,
        fringeHeld: { 'T_S3-L_S8': 1 },
      });
    const inward = (over: string, more: Partial<TrainAuthority> = {}) =>
      holds(over, { joint: 'T_J6' }, '', more);
    const out = head('T_T5-');

    it('registers it at the signal it faces, and gives it the route from there', () => {
      expect(reports(terminus, state(inward('T_T5+')), 'A', out)).toMatchObject([
        { type: 'trainRegistered', berth: 'T_S3' },
      ]);
      const cleared = { 'T_S3-L_S8': lock(terminus, 'T_S3-L_S8', { phase: 'cleared' }) };
      expect(reports(terminus, state(inward('T_T5+'), cleared), 'A', out)).toMatchObject([
        { type: 'trainRegistered', berth: 'T_S3' },
        { type: 'authorityGranted', routes: settings('T_S3-L_S8#1') },
      ]);
    });

    it('not while it moves, is registered there, or may run on anywhere else', () => {
      expect(reports(terminus, state(inward('T_T5+')), 'A', out, { speed: 1 })).toEqual([]);
      expect(reports(terminus, state(holds('T_T5-', 'T_S3')), 'A', out)).toEqual([]);
      expect(reports(terminus, state(inward('T_T4+ T_T5+')), 'A', out)).toEqual([]);
      const longer = replaced('T_T4+ T_T5+', { joint: 'T_J6' });
      expect(reports(terminus, state(inward('T_T5+', longer)), 'A', out)).toEqual([]);
    });
  });
});

describe('an acknowledged shortening', () => {
  // A, given S1-S2, was shortened back to S1. It stands at S1, and says it holds that.
  const shortened = holds('T1+', 'S1', '', {
    version: 3,
    ...replaced('T1+ T2+ T3+ T4+', 'S2', 'S1-S2#1'),
  });
  const answer = (more: Partial<ReturnType<typeof lock>>, ...occupied: string[]) =>
    types(
      reports(
        dj,
        having(sees(dj, 'T1', ...occupied), {
          trains: { A: shortened },
          routes: { 'S1-S2': lock(dj, 'S1-S2', { phase: 'approachLocked', ...more }) },
        }),
        'A',
        head('T1+'),
        { holds: 3, speed: 1 },
      ),
    );

  it('frees the route it gave up, approach locked, with nothing in it or behind the train', () => {
    expect(answer({})).toEqual(['authorityAcknowledged', 'routeReleased']);
  });

  it('frees no route a train may be in, nor of another setting', () => {
    expect(answer({ phase: 'releasing' })).toEqual(['authorityAcknowledged']);
    expect(answer({ setting: 2 })).toEqual(['authorityAcknowledged']);
    expect(answer({}, 'T3')).toEqual(['authorityAcknowledged']);
  });
});

describe('only one train in a route’s approach', () => {
  const alone = (route: string, at: string, length: number, ...occupied: string[]) => {
    const found = dj.routes.get(route);
    if (found === undefined) throw new Error(route);
    const into = { head: head(at, 10), length };
    return onlyThisTrain(dj, sees(dj, ...occupied), found, lock(dj, route), into);
  };

  it('is one short of its signal, with nothing behind it nor in the route', () => {
    expect(alone('S2-J6', 'T4+', 50, 'T4', 'T3')).toBe(true);
    // Its head not in the approach, or something ahead of it there.
    expect(alone('S2-J6', 'T2+', 50, 'T2')).toBe(false);
    expect(alone('S2-J6', 'T3+', 50, 'T3', 'T4')).toBe(false);
    // Any one section the route holds occupied, not all.
    expect(alone('S1-S2', 'T1+', 50, 'T1', 'T3')).toBe(false);
  });

  it('covers only as far back as the train reaches', () => {
    // 10 m of it in T15, and the rest in T13, 400 m long: nothing of it is in T14.
    expect(alone('S8-J7', 'T15-', 150, 'T15', 'T13')).toBe(true);
    expect(alone('S8-J7', 'T15-', 150, 'T15', 'T14')).toBe(false);
    // All of it in T4, its tail on the joint.
    expect(alone('S2-J6', 'T4+', 10, 'T4', 'T3')).toBe(false);
  });

  it('has nothing ahead of it in the approach, however long it is', () => {
    const found = loops.routes.get('S4-S3');
    if (found === undefined) throw new Error('S4-S3');
    // Its approach is BT4, then BT3 and BT2 behind that. 250 m long, 10 m into BT3.
    const into = { head: head('BT3+', 10), length: 250 };
    const only = (...occupied: string[]) =>
      onlyThisTrain(loops, sees(loops, ...occupied), found, lock(loops, 'S4-S3'), into);
    expect(only('BT3', 'BT2')).toBe(true);
    expect(only('BT4', 'BT3', 'BT2')).toBe(false);
  });
});

describe('what a train standing still lets go', () => {
  // S1-S2 is entered, all of it released but T4, its last section, and its overlap gone.
  const run = lock(dj, 'S1-S2', { locked: ['T4'], overlapLocked: false });
  const standing = (
    trains: Record<string, TrainAuthority>,
    at = 'T4+',
    route: Partial<ReturnType<typeof lock>> = {},
  ) =>
    types(
      reports(
        dj,
        having(sees(dj, 'T4'), { trains, routes: { 'S1-S2': { ...run, ...route } } }),
        'A',
        head(at),
      ),
    );
  const letGo = ['trainStopped', 'routeReleased'];

  it('is the route it stands at the end of: its own, or one to where its authority ends', () => {
    expect(standing({ A: holds('T4+', 'S2', 'S1-S2#1') })).toEqual(letGo);
    expect(standing({ A: holds('T4+', 'S2') })).toEqual(letGo);
    // Its authority ends elsewhere, or at a joint, or it faces the other way.
    expect(standing({ A: holds('T4+ T5+', 'S8', 'S6-S7#1') })).toEqual([]);
    expect(standing({ A: holds('T4+ T5+', { joint: 'J6' }) })).toEqual([]);
    expect(standing({ A: holds('T4+', 'S2', 'S1-S2#1') }, 'T4-')).toEqual([]);
  });

  it('is no route another train holds, by either authority it may run on', () => {
    const A = holds('T4+', 'S2', 'S1-S2#1');
    const by = (B: TrainAuthority) => standing({ A, B });
    expect(by(holds('T13-', 'S7', 'S6-S7#1'))).toEqual(letGo);
    expect(by(holds('T1+', 'S1', 'S6-S7#1 S1-S2#1'))).toEqual([]);
    expect(by(holds('T1+', 'S1', '', replaced('T1+', 'S2', 'S1-S2#1')))).toEqual([]);
    // Another setting of it is over.
    expect(by(holds('T13-', 'S7', 'S1-S2#2'))).toEqual(letGo);
  });

  it('is no overlap of a route no train has entered', () => {
    const A = holds('T4+', 'S2', 'S1-S2#1');
    expect(standing({ A }, 'T4+', { overlapLocked: true })).toContain('overlapReleased');
    expect(standing({ A }, 'T4+', { overlapLocked: true, phase: 'set' })).toEqual([]);
    expect(standing({ A }, 'T4+', { overlapLocked: true, phase: 'cleared' })).toEqual([]);
  });

  it('is no route off the edge of the railway, though other track of it ends at buffers', () => {
    const off = lock(junction, 'J_S8-J_J7');
    const state = having(sees(junction, 'J_T16'), {
      trains: { A: holds('J_T16-', { joint: 'J_J7' }, 'J_S8-J_J7#1') },
      routes: { 'J_S8-J_J7': off },
    });
    expect(reports(junction, state, 'A', head('J_T16-'))).toEqual([]);
  });

  it('is an approach-locked route with only it in the approach, if the area knows it', () => {
    const behind = (phase: 'approachLocked' | 'cleared', known = true) =>
      types(
        reports(
          dj,
          having(sees(dj, 'T1'), {
            trains: known ? { A: holds('T1+', 'S1') } : { B: holds('T1+', 'S1') },
            routes: { 'S1-S2': lock(dj, 'S1-S2', { phase }) },
          }),
          'A',
          head('T1+'),
        ),
      );
    expect(behind('approachLocked')).toEqual(letGo);
    expect(behind('cleared')).not.toContain('routeReleased');
    expect(behind('approachLocked', false)).toEqual([]);
  });
});

describe('letting a train go', () => {
  const gone = (A: TrainAuthority, more: Partial<AreaState> = {}, ...occupied: string[]) =>
    leftEvents(having(sees(dj, ...occupied), { trains: { A }, ...more }));

  it('once every authority it may run on is behind it', () => {
    const past = holds('T5+', { joint: 'J6' }, 'S2-J6#1');
    expect(gone(past)).toMatchObject([{ type: 'trainLeft', train: 'A' }]);
    expect(gone(past, {}, 'T5')).toEqual([]);
    const still = { routes: { 'S1-S2': lock(dj, 'S1-S2') } };
    expect(gone(holds('T5+', { joint: 'J6' }, 'S1-S2#1 S2-J6#1'), still)).toEqual([]);
    const shortened = holds('T5+', 'S2', 'S2-J6#1', replaced('T4+ T5+', 'S2', 'S2-J6#1'));
    expect(gone(shortened)).toHaveLength(1);
    expect(gone(shortened, {}, 'T4')).toEqual([]);
    const longer = holds('T5+', 'S2', 'S2-J6#1', replaced('T5+', 'S2', 'S1-S2#1'));
    expect(gone(longer, still)).toEqual([]);
  });

  it('though the area suspects a section of another train', () => {
    const past = holds('T5+', { joint: 'J6' }, 'S2-J6#1');
    const of = (train: string) => ({ suspect: { T13: suspect('vanished', train) } });
    expect(gone(past, of('B'))).toHaveLength(1);
    expect(gone(past, of('A'))).toEqual([]);
  });

  it('by its report from past its boundary, only once all it may run on reads clear', () => {
    const end = { boundary: 'E_S1', next: 'east' };
    const past = (A: TrainAuthority, ...occupied: string[]) =>
      types(reports(west, having(sees(west, ...occupied), { trains: { A } }), 'A', head('E1+')));
    expect(past(holds('W3+', end, 'W_S3-E_S1#1'))).toEqual(['trainLeft']);
    const shortened = holds('W2+', end, 'W_S3-E_S1#1', replaced('W2+ W3+', end, 'W_S3-E_S1#1'));
    expect(past(shortened)).toEqual(['trainLeft']);
    expect(past(shortened, 'W3')).not.toContain('trainLeft');
    // One given no route hasn't run out of it.
    expect(past(holds('W3+', end))).not.toContain('trainLeft');
  });

  it('by that report, though the next train has come in behind it, if it fits in its routes (T8)', () => {
    // Milestone 7, T8: seed 630 of railway. J_T2's track circuit failed under u1, so nothing
    // released behind it, b1 came onto J_T1, and neither could move for the other, for good. Here
    // W2 is where A started, and W3, 300 m, its route to the boundary.
    const end = { boundary: 'E_S1', next: 'east' };
    const past = (
      A: TrainAuthority,
      occupied: string[],
      length = 100,
      more: Partial<AreaState> = {},
    ) =>
      types(
        reports(
          west,
          having(sees(west, ...occupied), { trains: { A }, ...more }),
          'A',
          head('E1+'),
          { length },
        ),
      );
    const whole = holds('W2+ W3+', end, 'W_S3-E_S1#1');
    expect(past(whole, ['W2'])).toEqual(['trainLeft']);
    expect(past(whole, ['W2'], 300)).toEqual(['trainLeft']);
    // Too long to be clear of W2, or with something in the route itself.
    expect(past(whole, ['W2'], 301)).not.toContain('trainLeft');
    expect(past(whole, ['W3'])).not.toContain('trainLeft');
    expect(past(whole, ['W2', 'W3'])).not.toContain('trainLeft');
    // Or suspected of being there still.
    const doubted = { suspect: { W2: suspect('vanished', 'A') } };
    expect(past(whole, ['W2'], 100, doubted)).not.toContain('trainLeft');
    // A longer authority a shortening replaced says nothing of how far it has come.
    const longer = holds(
      'W2+ W3+',
      end,
      'W_S3-E_S1#1',
      replaced('W1+ W2+ W3+', end, 'W_S1-W_S3#1 W_S3-E_S1#1'),
    );
    expect(past(longer, ['W1'])).toEqual(['trainLeft']);
    expect(past(longer, ['W1'], 400)).not.toContain('trainLeft');
  });
});

describe('accepting a train', () => {
  const asked = { train: 'A', at: 'E_S1', from: 'west' };
  const accepts = (trains: Record<string, TrainAuthority>) =>
    acceptEvents(east, having(sees(east), { trains }), asked);

  it('it knows already, if it’s bound for the signal or runs on from its berth', () => {
    expect(accepts({ A: holds('W3+', 'E_S1') })).toEqual([]);
    expect(accepts({ A: holds('', 'E_S1') })).toEqual([]);
    expect(accepts({ A: holds('W3+ E1+', 'E_S3') })).toEqual([]);
    const shortened = holds('E3-', 'E_S2', '', replaced('W3+ E1+', 'E_S3'));
    expect(accepts({ A: shortened })).toEqual([]);
    expect(accepts({ A: holds('W3-', 'E_S2') })).toBeNull();
    expect(accepts({ A: holds('E3-', 'E_S2') })).toBeNull();
  });

  it('it doesn’t know, unless another is bound for the signal or on its berth', () => {
    expect(accepts({ B: holds('E3-', 'E_S2') })).toHaveLength(1);
    expect(accepts({ B: holds('E3-', 'E_S1') })).toBeNull();
    expect(accepts({ B: holds('W3+ E1+', 'E_S3') })).toBeNull();
    const shortened = holds('E3-', 'E_S2', '', replaced('W3+ E1+', 'E_S3'));
    expect(accepts({ B: shortened })).toBeNull();
  });
});

describe('shortening, lapsing and overdue routes', () => {
  it('shortens only a train through that setting of the route', () => {
    const cancel = (A: TrainAuthority) =>
      shortenEvents(
        dj,
        having(sees(dj), { trains: { A }, routes: { 'S1-S2': lock(dj, 'S1-S2') } }),
        'S1-S2',
      );
    expect(cancel(holds('T4+ T5+', 'S2', 'S1-S2#1 S2-J6#1'))).toHaveLength(1);
    expect(cancel(holds('T4+', 'S2', 'S1-S2#2'))).toEqual([]);
    expect(cancel(holds('T13-', 'S7', 'S6-S7#1'))).toEqual([]);
  });

  it('releases only an overdue route, approach locked, that no live authority reaches', () => {
    const lapse = (phase: 'approachLocked' | 'releasing', overdue: string) => {
      const state = having(sees(dj, 'T1'), {
        trains: { A: holds('T1+', 'S1', 'S1-S2#1') },
        routes: { 'S1-S2': lock(dj, 'S1-S2', { phase }) },
      });
      return types(lapseEvents(dj, state, 'A', new Set(), new Set([overdue])));
    };
    expect(lapse('approachLocked', 'S1-S2#1')).toEqual(['authorityLapsed', 'routeReleased']);
    expect(lapse('releasing', 'S1-S2#1')).toEqual(['authorityLapsed']);
    expect(lapse('approachLocked', 'S6-S7#1')).toEqual(['authorityLapsed']);
  });
});

describe('what a train hears of its end', () => {
  it('is that an overlap is held past it only for its own route’s, still locked there', () => {
    const hears = (A: TrainAuthority, more: Partial<ReturnType<typeof lock>> = {}) => {
      const state = having(sees(dj, 'T4'), {
        trains: { A },
        routes: { 'S1-S2': lock(dj, 'S1-S2', more) },
      });
      return 'overlap' in authorityDownlink(dj, state, A, 1, null, 1_000);
    };
    const A = holds('T4+', 'S2', 'S1-S2#1');
    expect(hears(A)).toBe(true);
    expect(hears(A, { overlapLocked: false })).toBe(false);
    expect(hears(A, { setting: 2 })).toBe(false);
    expect(hears(holds('T4+ T5+', 'S8', 'S1-S2#1'))).toBe(false);
    expect(hears(holds('T4+ T5+', { joint: 'J6' }, 'S1-S2#1'))).toBe(false);
  });

  it('is that the next area holds it, and has accepted it, only once each is known', () => {
    const A = holds('W3+', { boundary: 'E_S1', next: 'east' }, 'W_S3-E_S1#1');
    const routes = { 'W_S3-E_S1': lock(west, 'W_S3-E_S1') };
    const state = having(sees(west, 'W3'), { trains: { A }, routes });
    const at = report('A', head('W3+'));
    expect(downlinkOf(west, state, at, 1_000)).not.toHaveProperty('accepted');
    expect(downlinkOf(west, state, at, 1_000)).not.toHaveProperty('overlap');
    const known = having(state, { fringeHeld: { 'W_S3-E_S1': 1 } });
    expect(downlinkOf(west, known, at, 1_000)).toHaveProperty('overlap');
  });
});

describe('releasing behind a train', () => {
  // S1-S2 is entered. T2 goes clear, with T3 occupied ahead.
  const before = sees(dj, 'T1', 'T2', 'T3');
  const released = (
    trains: Record<string, TrainAuthority>,
    after = sees(dj, 'T1', 'T3'),
    m = dj,
    heads: ReadonlyMap<string, ReturnType<typeof head>> = new Map(),
  ) => {
    const routes = { 'S1-S2': lock(dj, 'S1-S2') };
    return releasesOf(m, having(before, { routes }), having(after, { routes, trains }), heads);
  };

  it('waits for a train with a step still behind, by either authority it may run on', () => {
    expect(released({ A: holds('T3+ T4+', 'S2', 'S1-S2#1') })).toHaveLength(1);
    const longer = replaced('T1+ T2+ T3+ T4+', 'S2', 'S1-S2#1');
    expect(released({ A: holds('T1+', 'S1', '', longer) })).toEqual([]);
    expect(released({ A: holds('T1+ T2+ T3+ T4+', 'S2', 'S6-S7#1 S1-S2#1') })).toEqual([]);
  });

  it('waits for a train handed on that says it’s still in the neighbour, by either too', () => {
    // East's E_S1-E_S3: E1 flickers clear with E2 occupied, and A says it's in W2.
    const routes = { 'E_S1-E_S3': lock(east, 'E_S1-E_S3') };
    const waits = (A: TrainAuthority) =>
      releasesOf(
        east,
        having(sees(east, 'E1', 'E2'), { routes }),
        having(sees(east, 'E2'), { routes, trains: { A } }),
        new Map([['A', head('W2+')]]),
      );
    expect(waits(holds('E3-', 'E_S2'))).not.toEqual([]);
    const run = 'E_S1-E_S3#1';
    expect(waits(holds('W3+ E1+', 'E_S3', run))).toEqual([]);
    expect(waits(holds('W3+ E1+ E2+', 'E_S5', `${run} E_S3-E_S5#1`))).toEqual([]);
    expect(waits(holds('W3+', 'E_S1', '', replaced('W3+ E1+', 'E_S3', run)))).toEqual([]);
  });

  it('is of the front section only as it goes clear', () => {
    // T4 the last it holds, clear all along: T5 past it failing to occupied is no train gone on.
    const routes = { 'S1-S2': lock(dj, 'S1-S2', { locked: ['T4'] }) };
    const flicker = releasesOf(
      dj,
      having(sees(dj), { routes }),
      having(sees(dj, 'T5'), { routes }),
    );
    expect(flicker).toEqual([]);
  });

  it('is of a train’s own lock only over what reads clear', () => {
    // A's authority has been trimmed to T4, its tail still in T3.
    const locks = (...occupied: string[]) => {
      const more = { trains: { A: holds('T4+', 'S2') }, trainLocks: { A: ['T2', 'T3', 'T4'] } };
      const state = having(sees(dj, ...occupied), more);
      return releasesOf(dj, state, state).map((e) => 'section' in e && e.section);
    };
    expect(locks('T3', 'T4')).toEqual(['T2']);
    expect(locks('T2', 'T3', 'T4')).toEqual([]);
  });

  it('says nothing for a report with nothing behind it to release', () => {
    const routes = { 'S1-S2': lock(dj, 'S1-S2', { locked: [], overlapLocked: false }) };
    const state = having(sees(dj, 'T4'), { trains: { A: holds('T4+', 'S2') }, routes });
    expect(passedEvents(dj, state, 'A', head('T4+'))).toEqual([]);
  });
});

describe('cancelling, and timers', () => {
  it('releases a cleared route at once only with every section it holds clear', () => {
    const cancel = (...occupied: string[]) => {
      const routes = { 'S1-S2': lock(dj, 'S1-S2', { phase: 'cleared' }) };
      return cancelEvents(dj, having(sees(dj, ...occupied), { routes }), 'S1-S2');
    };
    expect(cancel()).toHaveLength(2);
    expect(cancel('T3')).toMatchObject([{ approachLocked: true }]);
  });

  it('lets an overlap go for its own route’s timer, of that setting, and no other', () => {
    const routes = { 'S1-S2': lock(dj, 'S1-S2'), 'S6-S7': lock(dj, 'S6-S7') };
    const state = having(sees(dj, 'T4'), { routes });
    expect(types(overlapTimedOutEvents(dj, state, 'S1-S2', 1))).toEqual(['overlapReleased']);
    expect(overlapTimedOutEvents(dj, state, 'S1-S2', 2)).toEqual([]);
    expect(overlapTimedOutEvents(dj, state, 'S6-S7', 1)).toEqual([]);
  });

  it('times an overlap only in a route entered, still locking it, its last section reached', () => {
    const waits = (more: Partial<ReturnType<typeof lock>>, ...occupied: string[]) =>
      overlapsWaiting(
        dj,
        having(sees(dj, ...occupied), { routes: { 'S1-S2': lock(dj, 'S1-S2', more) } }),
      );
    expect(waits({}, 'T4')).toEqual([['S1-S2', 1]]);
    expect(waits({}, 'T2')).toEqual([]);
    expect(waits({ overlapLocked: false }, 'T4')).toEqual([]);
    expect(waits({ phase: 'set' }, 'T4')).toEqual([]);
  });

  it('keeps each timer apart', () => {
    const routes = {
      'S1-S2': lock(dj, 'S1-S2'),
      'S3-S6': lock(dj, 'S3-S6'),
      'S6-S7': lock(dj, 'S6-S7', { phase: 'approachLocked' }),
      'S8-J7': lock(dj, 'S8-J7', { phase: 'approachLocked' }),
    };
    const keys = timersOf(dj, having(sees(dj, 'T4', 'T8'), { routes })).map((t) => t.key);
    expect(new Set(keys).size).toBe(4);
  });
});

describe('fringe locks', () => {
  const wanted = (area: string, written: string) => new Map([[area, settings(written)]]);

  it('tells one want from another', () => {
    const one = wanted('west', 'A#1 B#1');
    expect(sameWanted(one, wanted('west', 'A#1 B#1'))).toBe(true);
    for (const other of [
      wanted('east', 'A#1 B#1'),
      wanted('west', 'A#1 C#1'),
      wanted('west', 'A#1 B#2'),
      wanted('west', 'A#1'),
    ]) {
      expect(sameWanted(one, other)).toBe(false);
    }
  });

  // The junction and the terminus each hold a boundary route into the single.
  const held = having(sees(single), {
    fringeLocks: {
      'T_S3-L_S8': { setting: 1, by: 'terminus' },
      'J_S2-L_S7': { setting: 1, by: 'junction' },
    },
  });

  it('lets go only what the neighbour asking holds, and answers only for it', () => {
    expect(answerWanted(single, held, 'junction', [])).toMatchObject({
      events: [{ type: 'fringeReleased', route: 'J_S2-L_S7', by: 'junction' }],
      locked: [],
    });
    const same = answerWanted(single, held, 'junction', settings('J_S2-L_S7#1'));
    expect(same).toMatchObject({ events: [], locked: settings('J_S2-L_S7#1'), ignored: [] });
    // Another setting of it, or another route in its place, lets it go first.
    const next = answerWanted(single, held, 'junction', settings('J_S2-L_S7#2'));
    expect(types(next.events)).toEqual(['fringeReleased', 'fringeLocked']);
  });

  it('refuses a route in conflict with one it holds for a neighbour already', () => {
    const holding = having(sees(junction), {
      fringeLocks: { 'L_S4-J_S10': { setting: 1, by: 'single' } },
    });
    const both = settings('L_S4-J_S10#1 L_S6-J_S10#1');
    expect(answerWanted(junction, holding, 'single', both)).toMatchObject({
      events: [],
      refused: [{ route: 'L_S6-J_S10', with: 'L_S4-J_S10' }],
    });
  });

  it('answers in route order', () => {
    const many = having(sees(single), {
      fringeLocks: Object.fromEntries(
        ['T_S5-L_S8', 'T_S3-L_S8', 'T_S6-L_S8', 'T_S4-L_S8'].map((r) => [
          r,
          { setting: 1, by: 'terminus' },
        ]),
      ),
    });
    const asked = settings('T_S3-L_S8#1 T_S4-L_S8#1 T_S5-L_S8#1 T_S6-L_S8#1');
    expect(answerWanted(single, many, 'terminus', asked).locked).toEqual(asked);
  });

  describe('a neighbour’s answer', () => {
    const waiting = having(sees(single), {
      routes: {
        'L_S4-J_S9': lock(single, 'L_S4-J_S9', { phase: 'set', setting: 2 }),
        'L_S3-T_S7': lock(single, 'L_S3-T_S7', { phase: 'cleared' }),
      },
      fringeHeld: { 'L_S3-T_S7': 1 },
    });
    const refusal = [{ route: 'L_S4-J_S9', setting: 2, with: 'J_S5-J_S6' }];

    it('counts only for routes into that neighbour', () => {
      expect(types(answerEvents(single, waiting, 'junction', [], refusal))).toEqual([
        'fringeRefused',
        'routeReleased',
      ]);
      expect(answerEvents(single, waiting, 'terminus', settings('L_S3-T_S7#1'), refusal)).toEqual(
        [],
      );
      // What the terminus holds is nothing the junction says anything of.
      expect(answerEvents(single, waiting, 'junction', [], [])).toEqual([]);
    });

    it('is no refusal of a setting it says it holds, only of another', () => {
      const says = (written: string) =>
        types(answerEvents(single, waiting, 'junction', settings(written), refusal));
      expect(says('L_S4-J_S9#2')).toEqual(['fringeHeld']);
      expect(says('L_S4-J_S9#1')).toEqual(['fringeRefused', 'routeReleased']);
      expect(says('L_S4-J_S10#2')).toEqual(['fringeRefused', 'routeReleased']);
    });

    it('is journaled for a new setting of a route held, and not for the same in another order', () => {
      const before = having(waiting, { fringeHeld: { 'L_S4-J_S9': 1 } });
      expect(types(answerEvents(single, before, 'junction', settings('L_S4-J_S9#2'), []))).toEqual([
        'fringeHeld',
      ]);
      const two = having(waiting, {
        routes: {
          ...waiting.routes,
          'L_S6-J_S10': lock(single, 'L_S6-J_S10', { setting: 1 }),
        },
        fringeHeld: { 'L_S6-J_S10': 1, 'L_S4-J_S9': 2 },
      });
      const told = settings('L_S4-J_S9#2 L_S6-J_S10#1');
      expect(answerEvents(single, two, 'junction', told, [])).toEqual([]);
    });
  });
});

describe('the train fold', () => {
  const stop: EmergencyStop = {
    at: { section: 'T8', direction: 'down' },
    cause: { section: 'T8', why: 'occupied' },
  };
  const two = having(sees(dj), {
    trains: { A: holds('T4+', 'S2', 'S1-S2#1'), B: holds('T13-', 'S7', 'S6-S7#1') },
    trainLocks: { A: ['T4'], B: ['T13'] },
    lapsedStops: { C: stop },
    authorityVersion: 7,
  });

  it('forgets one train, and its lock, and keeps every other’s', () => {
    for (const event of [
      { type: 'trainLeft', train: 'A' } as const,
      { type: 'authorityLapsed', train: 'A', version: 1 } as const,
    ]) {
      const after = fold(dj, two, event);
      expect(after.trains).toEqual({ B: two.trains.B });
      expect(after.trainLocks).toEqual({ B: ['T13'] });
    }
    const unlocked = fold(dj, two, { type: 'trainLockReleased', train: 'A', section: 'T4' });
    expect(unlocked.trainLocks).toEqual({ B: ['T13'] });
  });

  it('keeps each lapsed stop until its own train is taken up, and only one for what came', () => {
    const stopped = having(two, {
      lapsedStops: { C: stop, D: stop },
    });
    const taken = fold(dj, stopped, { type: 'trainRegistered', train: 'C', berth: 'S5' });
    expect(Object.keys(taken.lapsedStops)).toEqual(['D']);
    expect(taken.trains.C?.emergency).toBeDefined();
    const lapses = (why: 'occupied' | 'unknown') =>
      fold(
        dj,
        having(two, { sections: { ...two.sections, T8: { occupied: true } } }),
        {
          type: 'emergencyStopped',
          train: 'B',
          version: 8,
          at: { section: 'T13', direction: 'down' },
          cause: { section: 'T8', why },
        },
        { type: 'authorityLapsed', train: 'B', version: 8 },
      ).lapsedStops;
    expect(Object.keys(lapses('occupied'))).toEqual(['C', 'B']);
    expect(Object.keys(lapses('unknown'))).toEqual(['C']);
  });

  it('locks an approach only from where the train is', () => {
    const on = fold(single, sees(single, 'L_T1'), {
      type: 'trainRegistered',
      train: 'A',
      berth: 'L_S1',
      sections: ['L_T1', 'L_T2'],
    });
    expect(on.trains.A?.steps).toEqual(steps('L_T1+ L_T2+'));
    expect(on.trainLocks).toEqual({ A: ['L_T1', 'L_T2'] });
    const none = sees(single);
    const nowhere = { type: 'trainRegistered', train: 'A', berth: 'L_S1', sections: [] } as const;
    expect(fold(single, none, nowhere)).toBe(none);
  });

  it('resumes no train from a section its route doesn’t run over', () => {
    const state = having(sees(dj), { routes: { 'S1-S2': lock(dj, 'S1-S2') } });
    const at = (from: string) =>
      fold(dj, state, {
        type: 'trainResumed',
        train: 'A',
        route: 'S1-S2',
        setting: 1,
        section: from,
        end: { signal: 'S2' },
      });
    expect(at('T3').trains.A?.steps).toEqual(steps('T3+ T4+'));
    expect(at('T13')).toBe(state);
  });

  it('leaves no track to a train shortened back to a signal it has passed', () => {
    const A = holds('T3+ T4+ T5+', { joint: 'J6' }, 'S1-S2#1 S2-J6#1');
    const event = {
      type: 'authorityShortened',
      train: 'A',
      version: 8,
      end: { signal: 'S1' },
    } as const;
    expect(fold(dj, having(sees(dj), { trains: { A } }), event).trains.A).toMatchObject({
      routes: [],
      steps: [],
      replaced: { steps: A.steps },
    });
  });

  it('never gives a version twice', () => {
    const old = {
      type: 'authorityGranted',
      train: 'A',
      version: 3,
      routes: [],
      end: { signal: 'S2' },
    } as const;
    expect(fold(dj, two, old).authorityVersion).toBe(7);
  });

  it('trims an authority for its own route’s releases, down to the routes it isn’t past', () => {
    const lapping = having(sees(loops), {
      routes: {
        'S3-S4': lock(loops, 'S3-S4', { setting: 1 }),
        'S4-S3': lock(loops, 'S4-S3', { setting: 1 }),
      },
      trains: { A: holds('BT4+ BT5+ BT6+', 'S3', 'S3-S4#1 S4-S3#1') },
    });
    const release = (route: string, setting: number, section: string) =>
      fold(loops, lapping, { type: 'sectionReleased', route, setting, section }).trains.A;
    expect(release('S3-S4', 1, 'BT4')).toMatchObject({
      steps: steps('BT5+ BT6+'),
      routes: settings('S4-S3#1'),
      behind: ['S3-S4'],
    });
    expect(release('S4-S3', 1, 'BT5')?.steps).toEqual(steps('BT6+'));
    // Not for one it isn't granted, of the same setting, over the same track.
    const elsewhere = having(lapping, { trains: { A: holds('BT5+ BT6+', 'S3', 'S4-S3#1') } });
    const other = fold(loops, elsewhere, {
      type: 'sectionReleased',
      route: 'S3-S4',
      setting: 1,
      section: 'BT5',
    });
    expect(other.trains.A?.steps).toEqual(steps('BT5+ BT6+'));
  });
});

describe('what stops a train', () => {
  const at = { section: 'T1', direction: 'up' } as const;
  const route = dj.routes.get('S1-S2');
  if (route === undefined) throw new Error('No route S1-S2');
  const step = (written: string) => steps(written)[0] ?? at;
  const misplaced = (on: string, own: boolean, id: string, reported = true) =>
    misplacedAhead(
      dj,
      points(dj, sees(dj), id, 'none'),
      [route],
      { step: step(on), from: 0, own },
      reported,
    );

  it('is points on its own section only at the joint it runs toward', () => {
    expect(misplaced('T3+', true, 'P1')).toMatchObject({ points: 'P1' });
    expect(misplaced('T3-', true, 'P1')).toBeNull();
    expect(misplaced('T2+', true, 'P3')).toBeNull();
    expect(misplaced('T2-', true, 'P3')).toMatchObject({ points: 'P3' });
    expect(misplaced('T2+', false, 'P3')).toMatchObject({ points: 'P3' });
  });

  it('is points undetected at once, and unknown ones once the field has reported', () => {
    expect(misplaced('T3+', false, 'P1', false)).toMatchObject({ points: 'P1' });
    const unknown = (reported: boolean) =>
      misplacedAhead(
        dj,
        points(dj, sees(dj), 'P1', 'unknown'),
        [route],
        { step: step('T3+'), from: 0, own: false },
        reported,
      );
    expect(unknown(false)).toBeNull();
    expect(unknown(true)).toMatchObject({ points: 'P1' });
  });

  it('is nothing a neighbour’s track shows, nor what its own section reads', () => {
    const where = (h: string) => ({ head: head(h), reach: 0 });
    const past = having(sees(west, 'E1', 'E2'), { trains: { A: holds('W3+ E1+', 'E_S1') } });
    expect(causeAhead(west, past, 'A', where('W3+'), true)).toBeNull();
    // u1's own section, read occupied by its track circuit and clear by its counter.
    const own = sees(junction);
    const odd = having(own, {
      sections: {
        ...own.sections,
        J_T2: {
          occupied: true,
          readings: { trackCircuit: true, axleCounter: false, disturbed: false },
        },
      },
      trains: { A: holds('J_T2+ J_T3+', 'J_S2', 'J_S1-J_S2#1') },
    });
    expect(causeAhead(junction, odd, 'A', where('J_T2+'), true)).toBeNull();
    expect(causeAhead(junction, odd, 'A', where('J_T1+'), true)).toBeNull();
  });

  it('for one unheard, is points anywhere on its way, unless it’s stopped already', () => {
    const A = holds('T1+ T2+ T3+ T4+', 'S2', 'S1-S2#1');
    const unheard = (id: string, train = A) =>
      emergencyEvents(
        dj,
        having(points(dj, sees(dj), id, 'none'), { trains: { A: train } }),
        new Map(),
        true,
      );
    expect(unheard('P1')).toMatchObject([{ train: 'A', cause: { points: 'P1' } }]);
    expect(unheard('P3')).toMatchObject([{ train: 'A', cause: { points: 'P3' } }]);
    expect(unheard('P2')).toEqual([]);
    const cause = { points: 'P1', why: 'undetected' } as const;
    expect(unheard('P1', { ...A, emergency: { at, cause } })).toEqual([]);
  });

  it('is given to each train in id order', () => {
    const A = holds('T1+ T2+ T3+ T4+', 'S2', 'S1-S2#1');
    const trains = { C: A, A, D: A, B: A };
    const state = having(points(dj, sees(dj), 'P1', 'none'), { trains, authorityVersion: 4 });
    const stops = emergencyEvents(dj, state, new Map(), true);
    expect(stops.map((e) => 'train' in e && e.train)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('counts the steps ahead from where the head is, facing the way they run', () => {
    const coming = holds('W3+ E1+ E2+', 'E_S5', 'E_S1-E_S3#1');
    const from = (h: ReturnType<typeof head>) => stepsAhead(east, coming, h).map((a) => a.from);
    expect(from(head('W3+', 100))).toEqual([0, 200, 500]);
    expect(from(head('W2+', 100))).toEqual([0, 300, 600]);
    expect(stepsAhead(dj, holds('T2+ T3+ T4+', 'S2'), head('T2-'))).toEqual([]);
  });

  describe('and what lifts it', () => {
    const cause = { points: 'P1', why: 'undetected' } as const;
    const A = holds('T1+ T2+ T3+ T4+', 'S2', 'S1-S2#1', { emergency: { at, cause } });
    const routes = { 'S1-S2': lock(dj, 'S1-S2') };
    const clear = (state: AreaState) =>
      clearAhead(dj, having(state, { trains: { A }, routes }), A, head('T1+'));

    it('is every set of points ahead known where its routes need them', () => {
      expect(clear(sees(dj, 'T1'))).toBe(true);
      for (const detected of ['none', 'unknown', 'reverse'] as const) {
        expect(clear(points(dj, sees(dj, 'T1'), 'P1', detected))).toBe(false);
      }
      // Points its routes don't need are nothing to it.
      expect(clear(points(dj, sees(dj, 'T1'), 'P2', 'none'))).toBe(true);
    });

    it('is what the train stands in suspect of the train alone', () => {
      const under = (s: Record<string, Suspicion>) => {
        const stop = { at, cause: { section: 'T1', why: 'suspect' } } as const;
        const trains = { A: { ...A, emergency: stop } };
        return causeUnderTrain(having(sees(dj, 'T1'), { trains, suspect: s }), 'A', head('T1+'));
      };
      expect(under({ T1: suspect('vanished', 'B') })).toBe(true);
      expect(under({ T1: suspect('detectors') })).toBe(true);
      expect(under({ T1: suspect('report', 'A') })).toBe(false);
      expect(under({})).toBe(false);
    });
  });
});
