// Cross-checks on points (milestone 5, T5; decision 0010): points are believed only when their
// detection follows what they were told. The rules first, pure: what each reading makes of the
// last throw, what a new throw starts from, what a restart keeps, and a journal from before T5.
// Then whole runs on the double junction, where S1-S2 needs P1 normal and S1-S4 needs it reverse:
// `detectionStuck` beginning before a throw, during one and after one, and points that stick too.
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  areaModel,
  DEFAULT_APPROACH_RELEASE_MS,
  detection,
  outOfCorrespondence,
  outputsOf,
  statusOf,
  type AreaState,
  type Correspondence,
  type InterlockingEvent,
  type PointsBelief,
} from '../../src/interlocking/index.js';
import {
  followed,
  forgotten,
  thrownTo,
  UNKNOWN_POINTS,
} from '../../src/interlocking/correspondence.js';
import type { Detection } from '../../src/field/index.js';
import { builtIn } from '../plant/helpers.js';
import { plants, simSetup } from './helpers.js';

const layout = builtIn('double-junction');
const model = areaModel(layout, 'dj');
const STARTED: InterlockingEvent = { type: 'started', correspondence: true };

const fold = (state: AreaState, ...events: InterlockingEvent[]): AreaState =>
  events.reduce(model.onEvent, state);

/** The field's word on P1, and on T3, its section, clear. */
const p1 = (detected: Detection): InterlockingEvent => ({
  type: 'indicated',
  values: [
    { kind: 'section', id: 'T3', occupied: false },
    { kind: 'points', id: 'P1', detected },
  ],
});

describe('what a reading makes of the last throw', () => {
  const cases: [Correspondence, Detection, Correspondence][] = [
    // Thrown reverse: the drop-out, then reverse.
    ['thrown', 'normal', 'thrown'],
    ['thrown', 'none', 'droppedOut'],
    ['droppedOut', 'reverse', 'corresponds'],
    // Detected in the new position with no drop-out: they didn't move.
    ['thrown', 'reverse', 'lost'],
    // Back where it was thrown from, after the drop-out: a late report, so wait again.
    ['droppedOut', 'normal', 'thrown'],
    // Away, the drop-out may have gone by.
    ['away', 'reverse', 'corresponds'],
    ['away', 'normal', 'away'],
    ['away', 'none', 'droppedOut'],
    // Corresponding, detection that changes with no throw is out of correspondence.
    ['corresponds', 'reverse', 'corresponds'],
    ['corresponds', 'none', 'corresponds'],
    ['corresponds', 'normal', 'lost'],
    // And stays so, whatever it reads, until thrown again.
    ['lost', 'reverse', 'lost'],
    ['lost', 'none', 'lost'],
    ['lost', 'normal', 'lost'],
  ];
  it.each(cases)('%s, then detected %s, is %s (thrown reverse)', (was, d, is) => {
    expect(followed(was, 'reverse', d)).toBe(is);
  });

  it('is believed only in correspondence, and only where thrown', () => {
    const at = (correspondence: Correspondence, detected: Detection | 'unknown') =>
      detection(
        {
          ...model.initial,
          pointsChecked: true,
          points: { P1: { detected, thrown: 'reverse', correspondence } },
        },
        'P1',
      );
    expect(at('corresponds', 'reverse')).toBe('reverse');
    expect(at('corresponds', 'none')).toBe('none');
    expect(at('corresponds', 'unknown')).toBe('unknown');
    for (const c of ['thrown', 'away', 'droppedOut', 'lost'] as const) {
      expect(at(c, 'reverse'), c).toBe('none');
      expect(at(c, 'normal'), c).toBe('none');
    }
  });
});

describe('a new throw', () => {
  const lying = (detected: Detection | 'unknown', correspondence: Correspondence = 'corresponds') =>
    ({ detected, thrown: 'normal', correspondence }) as PointsBelief;

  it('waits for the drop-out from the other position', () => {
    expect(thrownTo(lying('normal'), 'reverse')).toEqual({
      detected: 'normal',
      thrown: 'reverse',
      correspondence: 'thrown',
    });
  });

  it('has dropped out already from undetected, and is away from unknown', () => {
    expect(thrownTo(lying('none'), 'reverse').correspondence).toBe('droppedOut');
    expect(thrownTo(lying('unknown'), 'reverse').correspondence).toBe('away');
  });

  it("can't be seen to move to where they're detected already", () => {
    expect(thrownTo(lying('reverse', 'lost'), 'reverse').correspondence).toBe('lost');
  });

  it('to where they were last thrown is no new throw', () => {
    const p = lying('reverse', 'lost');
    expect(thrownTo(p, 'normal')).toBe(p);
  });

  it('starts every set of points as thrown normal while the area was away', () => {
    expect(UNKNOWN_POINTS).toEqual({
      detected: 'unknown',
      thrown: 'normal',
      correspondence: 'away',
    });
    const started = fold(model.initial, STARTED, p1('normal'));
    expect(detection(started, 'P1')).toBe('normal');
    expect(detection(fold(model.initial, STARTED, p1('reverse')), 'P1')).toBe('none');
  });

  it('is folded from the routes as they call for it, with nothing journaled', () => {
    const known = fold(model.initial, STARTED, p1('normal'));
    const set = fold(known, { type: 'routeSet', route: 'S1-S4', setting: 1 });
    expect(outputsOf(model, set).points.P1).toBe('reverse');
    expect(set.points.P1).toEqual({
      detected: 'normal',
      thrown: 'reverse',
      correspondence: 'thrown',
    });
    const moved = fold(set, p1('none'), p1('reverse'));
    expect(moved.points.P1?.correspondence).toBe('corresponds');
    expect(detection(moved, 'P1')).toBe('reverse');
    // Released, the points stay where they were last thrown.
    const released = fold(moved, { type: 'routeReleased', route: 'S1-S4', setting: 1 });
    expect(released.points.P1?.thrown).toBe('reverse');
  });

  it('is never commanded under a train on points detected where they were not thrown', () => {
    // Thrown normal, detected reverse: a lie, or points that moved by themselves.
    const lost = fold(model.initial, STARTED, p1('normal'), p1('reverse'));
    expect(outOfCorrespondence(lost, 'P1')).toBe(true);
    // The area's status says so, as the panel draws it, and says nothing of points that follow.
    expect(statusOf(model, lost).points['P1']?.outOfCorrespondence).toBe(true);
    const corresponds = fold(model.initial, STARTED, p1('normal'));
    expect(statusOf(model, corresponds).points['P1']).not.toHaveProperty('outOfCorrespondence');
    const occupied = fold(
      lost,
      { type: 'routeSet', route: 'S1-S4', setting: 1 },
      {
        type: 'indicated',
        values: [{ kind: 'section', id: 'T3', occupied: true }],
      },
    );
    expect(outputsOf(model, occupied).points.P1).toBeUndefined();
  });
});

describe('a restart', () => {
  it('keeps the last throw and any doubt, and trusts what was thrown while it was away', () => {
    expect(forgotten({ detected: 'normal', thrown: 'reverse', correspondence: 'thrown' })).toEqual({
      detected: 'unknown',
      thrown: 'reverse',
      correspondence: 'away',
    });
    const lost: PointsBelief = { detected: 'normal', thrown: 'reverse', correspondence: 'lost' };
    expect(forgotten(lost)).toEqual({ ...lost, detected: 'unknown' });

    const set = fold(model.initial, STARTED, p1('normal'), {
      type: 'routeSet',
      route: 'S1-S4',
      setting: 1,
    });
    // Down while P1 moved: back to find it reverse, it trusts it.
    expect(detection(fold(set, STARTED, p1('reverse')), 'P1')).toBe('reverse');
    // Back to find it anywhere else, it doesn't.
    const moved = fold(set, p1('none'), p1('reverse'));
    expect(detection(fold(moved, STARTED, p1('normal')), 'P1')).toBe('none');
    expect(outOfCorrespondence(fold(moved, STARTED, p1('normal')), 'P1')).toBe(true);
  });

  it('after losing indications is the same', () => {
    const set = fold(model.initial, STARTED, p1('normal'), {
      type: 'routeSet',
      route: 'S1-S4',
      setting: 1,
    });
    const lost = fold(set, { type: 'indicationsLost', ids: ['P1'] });
    expect(lost.points.P1).toEqual({
      detected: 'unknown',
      thrown: 'reverse',
      correspondence: 'away',
    });
  });
});

describe('a journal from before T5', () => {
  it('is folded as the area then believed its points: wherever detected', () => {
    // Its `started` never says it checks correspondence.
    const old = fold(model.initial, { type: 'started' }, p1('normal'), p1('reverse'));
    expect(old.pointsChecked).toBe(false);
    expect(detection(old, 'P1')).toBe('reverse');
    expect(outOfCorrespondence(old, 'P1')).toBe(false);
    const now = fold(model.initial, STARTED, p1('normal'), p1('reverse'));
    expect(detection(now, 'P1')).toBe('none');
  });
});

describe('on the double junction', () => {
  let kit: TestKit;

  beforeEach(() => {
    kit = createTestKit({ seed: 1 });
    plants.length = 0;
  });

  afterEach(async () => {
    expect(kit.logs.filter((l) => l.level === 'error')).toEqual([]);
    for (const plant of plants) {
      expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
    }
    await kit.shutdown();
  });

  /** Every lamp S1 showed in the plant, so far. */
  const proceeded = (t: ReturnType<typeof simSetup>) =>
    t.lamps('S1').filter((l) => l.lamp === 'proceed');

  /**
   * Thrown again the other way, P1 is seen to move, and the area believes it once more: S1-S2
   * normal, then S1-S4 reverse clears S1.
   */
  async function thrownAgain(t: ReturnType<typeof simSetup>, approachLocked = false) {
    expect(await t.cancel('S1-S4')).toEqual({ ok: true });
    // A route whose signal cleared is approach locked for its time once cancelled.
    if (approachLocked) await t.to(kit.scheduler.now() + DEFAULT_APPROACH_RELEASE_MS + 1_000);
    const from = kit.scheduler.now();
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.to(from + 8_000);
    expect(t.plant.snapshot().points.P1?.lying).toBe('normal');
    expect((await t.status()).points.P1?.detected).toBe('normal');
    expect(t.lamp('S1')).toBe('proceed');
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    await t.to(from + 8_000 + DEFAULT_APPROACH_RELEASE_MS + 1_000);
    const again = kit.scheduler.now();
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(again + 8_000);
    expect((await t.status()).points.P1?.detected).toBe('reverse');
    expect(t.lamp('S1')).toBe('proceed');
  }

  it('clears a route over working points on the report that detects them thrown', async () => {
    const t = simSetup(kit);
    await t.to(1_000);
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(8_000);
    expect(t.lamp('S1')).toBe('proceed');
    const stamped = await t.stamped();
    const detected = stamped.find(
      ({ event }) =>
        event.type === 'indicated' &&
        event.values.some((v) => v.kind === 'points' && v.id === 'P1' && v.detected === 'reverse'),
    );
    const cleared = stamped.find(({ event }) => event.type === 'signalCleared');
    expect(detected).toBeDefined();
    expect(cleared?.at).toBe(detected?.at);
  });

  it.each(['normal', 'reverse'] as const)(
    'detection stuck %s before the throw: never believed, until thrown again and seen to move',
    async (position) => {
      const t = simSetup(kit);
      await t.to(1_000);
      const stuck = t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position });
      await t.to(2_000);
      expect(await t.set('S1-S4')).toEqual({ ok: true });
      await t.to(20_000);
      // The points moved, and the area never believed them, nor cleared S1 over them.
      expect(t.plant.snapshot().points.P1?.lying).toBe('reverse');
      expect((await t.status()).points.P1?.detected).toBe('none');
      expect(proceeded(t)).toEqual([]);
      // The lie ends: detected reverse, where they lie and were thrown, but not seen to move.
      t.plant.endFault(stuck);
      await t.to(30_000);
      expect((await t.status()).points.P1?.detected).toBe('none');
      expect(proceeded(t)).toEqual([]);
      await thrownAgain(t);
    },
  );

  it('detection stuck where they were during the throw: never believed', async () => {
    const t = simSetup(kit);
    await t.to(1_000);
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    // The throw is under way, and the area has seen the drop-out.
    await t.to(2_000);
    expect(t.plant.snapshot().points.P1?.lying).toBe('moving');
    expect((await t.status()).points.P1?.detected).toBe('none');
    const stuck = t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'normal' });
    await t.to(20_000);
    expect(t.plant.snapshot().points.P1?.lying).toBe('reverse');
    expect((await t.status()).points.P1?.detected).toBe('none');
    expect(proceeded(t)).toEqual([]);
    t.plant.endFault(stuck);
    await t.to(30_000);
    expect((await t.status()).points.P1?.detected).toBe('none');
    expect(proceeded(t)).toEqual([]);
    await thrownAgain(t);
  });

  it('detection stuck after the throw: dropped at once, signal to danger, until thrown again', async () => {
    const t = simSetup(kit);
    await t.to(1_000);
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(8_000);
    expect(t.lamp('S1')).toBe('proceed');
    const stuck = t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'normal' });
    await t.to(9_000);
    expect((await t.status()).points.P1?.detected).toBe('none');
    expect(t.lamp('S1')).toBe('danger');
    expect((await t.status()).routes['S1-S4']?.phase).toBe('releasing');
    t.plant.endFault(stuck);
    await t.to(20_000);
    // Back where they lie and were thrown, but detection changed with no throw.
    expect((await t.status()).points.P1?.detected).toBe('none');
    expect(t.lamp('S1')).toBe('danger');
    await thrownAgain(t, true);
  });

  it('detection stuck where they lie, after the throw, then thrown back: never believed', async () => {
    const t = simSetup(kit);
    await t.to(1_000);
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(8_000);
    const stuck = t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'reverse' });
    expect(await t.cancel('S1-S4')).toEqual({ ok: true });
    await t.to(9_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.to(20_000);
    // The points moved back, and detection never followed them.
    expect(t.plant.snapshot().points.P1?.lying).toBe('normal');
    expect((await t.status()).points.P1?.detected).toBe('none');
    expect(t.lamp('S1')).toBe('danger');
    t.plant.endFault(stuck);
    await t.to(30_000);
    expect((await t.status()).points.P1?.detected).toBe('none');
    expect(t.lamps('S1').filter((l) => l.lamp === 'proceed' && l.at > 8_500)).toEqual([]);
  });

  it('points stuck with detection stuck where they were sent: never believed', async () => {
    const t = simSetup(kit);
    await t.to(1_000);
    t.plant.beginFault({ kind: 'pointsStuck', points: 'P1' });
    await t.to(1_500);
    t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'reverse' });
    await t.to(2_000);
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(20_000);
    expect(t.plant.snapshot().points.P1?.lying).toBe('normal');
    expect((await t.status()).points.P1?.detected).toBe('none');
    expect(proceeded(t)).toEqual([]);
  });

  it('an area that comes back trusts only points detected where it last threw them', async () => {
    const t = simSetup(kit);
    await t.to(1_000);
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(8_000);
    expect(t.lamp('S1')).toBe('proceed');
    // A lie begins while the area is down: it comes back to P1 detected normal.
    t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'normal' });
    t.sim.restartArea('dj');
    await t.to(12_000);
    const status = await t.status();
    expect(status.points.P1?.detected).toBe('none');
    expect(t.lamp('S1')).toBe('danger');
  });
});
