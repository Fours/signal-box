// Cab trains: driven by their computer through the cab, falling to safe when it goes quiet, and
// judged on the end of authority their cab shows, not on lamps (decisions 0010 and 0011). On the
// double junction, T1 runs 400 m from J1, the west edge, to S1 at J2, then T2, T3 and T4 run on to
// S2 at J5, 900 m from J1, and T5 to J6, the east edge, 1,300 m from J1.
import { describe, expect, it } from 'vitest';
import type { CabAuthority, CabControl } from '../../src/field/index.js';
import { createPlant, DEFAULT_CAB_HOLD_MS, type TrainHead } from '../../src/plant/index.js';
import { builtIn, setup, train } from './helpers.js';

type Setup = ReturnType<typeof setup>;

const toSignal = (signal: string): CabAuthority => ({ end: { signal } });
const toJoint = (joint: string): CabAuthority => ({ end: { joint } });

/** A cab train, 50 m long, up to 30 m/s, at 1 m/s² both ways. */
function placeCab(t: Setup, id: string, head: TrainHead, speed = 0): void {
  t.plant.placeTrain(train(id, head, { driver: 'cab', speed }));
}

/**
 * Sends `drive` every 500 ms from now until `until`, as a computer would each cycle, until the
 * train has gone.
 */
function driving(
  t: Setup,
  id: string,
  speed: number,
  authority: CabAuthority,
  until: number,
): void {
  const now = t.scheduler.now();
  for (let at = now; at < until; at += 500) {
    t.to(at);
    if (at > now && t.plant.cab.read(id).type === 'gone') break;
    t.plant.cab.command({
      type: 'drive',
      basedOn: t.scheduler.now(),
      train: id,
      targetSpeed: speed,
      authority,
    });
  }
  t.to(until);
}

const overruns = (t: Setup) =>
  t.incidents().filter((i) => 'kind' in i && i.kind === 'authorityOverrun');

describe('a cab train', () => {
  it('stands, held, until its computer drives it', () => {
    expect(DEFAULT_CAB_HOLD_MS).toBe(2_000);
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 100, direction: 'up' });
    t.to(10_000);
    expect(t.train('A')).toMatchObject({
      offset: 100,
      speed: 0,
      driver: { kind: 'cab', held: true, display: null },
    });
    expect(t.plant.record.filter((r) => r.type.startsWith('cab'))).toEqual([]);
    expect(t.incidents()).toEqual([]);
  });

  it('ignores a drive from a reading cabs.holdMs old or more as it comes, as one held up in the network (T8)', () => {
    // T8's hunt: a partition held a computer's drives, and let them through 6 s later, when the
    // last released the cab's hold at a speed for where the train had been.
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 100, direction: 'up' });
    t.to(5_000);
    const drive = (basedOn: number): void => {
      t.plant.cab.command({
        type: 'drive',
        basedOn,
        train: 'A',
        targetSpeed: 10,
        authority: toSignal('S1'),
      });
    };
    drive(3_000);
    t.to(6_000);
    expect(t.train('A')).toMatchObject({ speed: 0, driver: { held: true, display: null } });
    expect(t.plant.record.filter((r) => r.type.startsWith('cab'))).toEqual([]);
    // From a reading less than 2 s old as it comes, it's taken.
    drive(5_000);
    t.to(6_900);
    expect(t.train('A')).toMatchObject({ driver: { held: false, display: toSignal('S1') } });
    expect(t.train('A').speed).toBeGreaterThan(0);
  });

  it('holds cabHoldMs after the reading a drive was planned from, not after the drive came (T8)', () => {
    // T8's hunt: a disk hang held up a computer's drive 1.7 s, and the cab ran on at its speed for
    // a full hold from when it came, 1.7 s further than the computer planned for.
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 100, direction: 'up' });
    t.to(5_000);
    const drive = (basedOn: number, targetSpeed: number): void => {
      t.plant.cab.command({
        type: 'drive',
        basedOn,
        train: 'A',
        targetSpeed,
        authority: toSignal('S1'),
      });
    };
    drive(3_300, 10);
    t.to(8_000);
    const held = t.entries('cabHeld');
    expect(held.map((r) => r.held)).toEqual([false, true]);
    expect(held[0]?.at).toBeLessThanOrEqual(5_100);
    expect(held[1]?.at).toBeGreaterThanOrEqual(5_300);
    expect(held[1]?.at).toBeLessThanOrEqual(5_400);
    // A drive from a reading older than the last it took, come late, is ignored as well.
    drive(7_900, 10);
    t.to(8_200);
    drive(7_500, 30);
    t.to(9_000);
    expect(t.train('A').driver).toMatchObject({ targetSpeed: 10 });
  });

  it('runs at the target speed it is sent, whatever the lamps show', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 200, direction: 'up' });
    driving(t, 'A', 12, toSignal('S2'), 30_000);
    expect(t.train('A').speed).toBe(12);
    // S1 is at danger: the cab train passed it, and that's no SPAD.
    expect(t.lamp('S1')).toBe('danger');
    expect(t.entries('trainEntered').map((e) => e.section)).toContain('T2');
    expect(t.incidents()).toEqual([]);
  });

  it('is held to its maximum speed', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 50, direction: 'up' });
    driving(t, 'A', 100, toJoint('J6'), 40_000);
    expect(t.train('A').speed).toBe(30);
  });

  it('brakes to a stand at its service rate once drive stops for cabHoldMs, and sets off when driven again', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 50, direction: 'up' });
    driving(t, 'A', 10, toJoint('J6'), 15_000);
    // The last drive was at 14,500: the cab holds at the first tick 2,000 ms later.
    expect(t.train('A').speed).toBe(10);
    t.to(16_400);
    expect(t.train('A').speed).toBe(10);
    t.to(16_500);
    expect(t.entries('cabHeld')).toEqual([
      { at: 100, type: 'cabHeld', train: 'A', held: false },
      { at: 16_500, type: 'cabHeld', train: 'A', held: true },
    ]);
    t.to(17_500);
    expect(t.train('A').speed).toBeCloseTo(9);
    t.to(30_000);
    expect(t.train('A').speed).toBe(0);
    // It keeps the authority it was shown.
    expect(t.plant.cab.read('A')).toMatchObject({ display: toJoint('J6') });
    driving(t, 'A', 5, toJoint('J6'), 40_000);
    expect(t.train('A').speed).toBe(5);
    expect(t.entries('cabHeld').at(-1)).toMatchObject({ held: false });
    expect(t.incidents()).toEqual([]);
  });

  it('records each change of its display', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 50, direction: 'up' });
    t.to(100);
    const drive = (at: number, authority: CabAuthority): void => {
      t.to(at);
      t.plant.cab.command({
        type: 'drive',
        basedOn: t.scheduler.now(),
        train: 'A',
        targetSpeed: 0,
        authority,
      });
    };
    drive(1_000, toSignal('S1'));
    drive(1_500, toSignal('S1'));
    drive(2_000, toSignal('S2'));
    drive(2_500, toJoint('J6'));
    drive(3_000, toJoint('J6'));
    drive(3_500, null);
    t.to(4_000);
    expect(t.entries('cabDisplay')).toEqual([
      { at: 1_100, type: 'cabDisplay', train: 'A', display: toSignal('S1') },
      { at: 2_100, type: 'cabDisplay', train: 'A', display: toSignal('S2') },
      { at: 2_600, type: 'cabDisplay', train: 'A', display: toJoint('J6') },
      { at: 3_600, type: 'cabDisplay', train: 'A', display: null },
    ]);
  });
});

describe('authorityOverrun', () => {
  it('is recorded when a cab train is driven past the signal its cab shows, and no SPAD is', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 300, direction: 'up' });
    driving(t, 'A', 10, toSignal('S1'), 30_000);
    expect(t.incidents()).toEqual([
      expect.objectContaining({ kind: 'authorityOverrun', train: 'A', display: toSignal('S1') }),
    ]);
    expect(t.lamp('S1')).toBe('danger');
  });

  it('is not recorded for a signal the train passes on its way to the end it is shown', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 300, direction: 'up' });
    driving(t, 'A', 10, toSignal('S2'), 90_000);
    expect(t.entries('trainEntered').map((e) => e.section)).toEqual(['T2', 'T3', 'T4', 'T5']);
    expect(overruns(t)).toEqual([expect.objectContaining({ train: 'A', display: toSignal('S2') })]);
  });

  it('is recorded when a cab train passes the joint its cab shows', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 300, direction: 'up' });
    driving(t, 'A', 10, toJoint('J3'), 60_000);
    expect(overruns(t)).toEqual([expect.objectContaining({ train: 'A', display: toJoint('J3') })]);
  });

  it('is not recorded when the joint it is shown is the edge of the layout, and it runs off there', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T4', offset: 100, direction: 'up' });
    driving(t, 'A', 20, toJoint('J6'), 60_000);
    expect(t.entries('trainGone')).toEqual([expect.objectContaining({ train: 'A', joint: 'J6' })]);
    expect(t.plant.cab.read('A')).toEqual({ type: 'gone', train: 'A' });
    expect(t.incidents()).toEqual([]);
  });

  it('is recorded once when a cab train moves while its cab shows none, and again the next time', () => {
    const t = setup();
    // Placed moving: its cab shows nothing, and it's held, so it brakes from 5 m/s.
    placeCab(t, 'A', { section: 'T1', offset: 50, direction: 'up' }, 5);
    t.to(20_000);
    expect(t.train('A').speed).toBe(0);
    // Placed on the first tick, it moves from the second.
    expect(overruns(t)).toEqual([
      { at: 200, type: 'incident', kind: 'authorityOverrun', train: 'A', display: null },
    ]);
    // Driven with no authority: it moves again, and that's another.
    driving(t, 'A', 5, null, 25_000);
    expect(overruns(t)).toHaveLength(2);
    expect(overruns(t)[1]).toMatchObject({ display: null });
  });

  it('is never recorded for a train driven by sight, which records SPADs as before', () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 300, direction: 'up' }));
    t.plant.driveByHand('A', 10);
    t.to(30_000);
    expect(t.incidents()).toEqual([expect.objectContaining({ kind: 'spad', signal: 'S1' })]);
  });
});

describe('changeEnds', () => {
  const change = (t: Setup, id: string): void => {
    t.plant.cab.command({ type: 'changeEnds', train: id });
  };

  it('turns a standing train, its head where its tail was, and clears the cab', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 100, direction: 'up' });
    t.to(100);
    t.plant.cab.command({
      type: 'drive',
      basedOn: t.scheduler.now(),
      train: 'A',
      targetSpeed: 0,
      authority: toSignal('S1'),
    });
    t.to(200);
    change(t, 'A');
    t.to(300);
    expect(t.train('A')).toMatchObject({
      steps: [{ section: 'T1', direction: 'down' }],
      offset: 350,
    });
    expect(t.plant.record.filter((r) => r.at === 300)).toEqual([
      { at: 300, type: 'endsChanged', train: 'A', head: 'T1', direction: 'down' },
      { at: 300, type: 'cabDisplay', train: 'A', display: null },
    ]);
    // It runs the other way when driven, toward J1.
    driving(t, 'A', 10, toJoint('J1'), 60_000);
    expect(t.entries('trainGone')).toEqual([expect.objectContaining({ train: 'A', joint: 'J1' })]);
    expect(t.incidents()).toEqual([]);
  });

  it('ignores a drive from a reading taken before it turned, as one held up in the network (T8)', () => {
    // T8's hunt: a drive worked out before the train turned round came after it, and showed the
    // end of authority the train had just reached, behind it now, as if ahead.
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 100, direction: 'up' });
    t.to(100);
    change(t, 'A');
    t.to(300);
    const [turned] = t.entries('endsChanged');
    expect(turned?.at).toBe(200);
    const drive = (basedOn: number): void => {
      t.plant.cab.command({
        type: 'drive',
        basedOn,
        train: 'A',
        targetSpeed: 0,
        authority: toSignal('S1'),
      });
    };
    drive(150);
    t.to(400);
    expect(t.entries('cabDisplay').filter((r) => r.at === 400)).toEqual([]);
    drive(200);
    t.to(500);
    expect(t.entries('cabDisplay').filter((r) => r.at === 500)).toEqual([
      { at: 500, type: 'cabDisplay', train: 'A', display: toSignal('S1') },
    ]);
  });

  it('forgets a drive the cab took just before it turned (milestone 7, T8)', () => {
    // Seed 2517 of `all`: u1's computer drove it on and turned it round within one of the plant's
    // ticks, still standing by the last reading it had. The drive stayed, and took u1 the other way.
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 100, direction: 'up' });
    t.to(100);
    t.plant.cab.command({
      type: 'drive',
      basedOn: t.scheduler.now(),
      train: 'A',
      targetSpeed: 10,
      authority: toSignal('S1'),
    });
    change(t, 'A');
    t.to(5_000);
    expect(t.entries('endsChanged')).toHaveLength(1);
    expect(t.train('A')).toMatchObject({ speed: 0, offset: 350 });
    expect(overruns(t)).toEqual([]);
    // Driven from the other end, it runs.
    driving(t, 'A', 10, toJoint('J1'), 10_000);
    expect(t.train('A').speed).toBeGreaterThan(0);
    expect(t.incidents()).toEqual([]);
  });

  it('turns a train lying over two sections', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T2', offset: 20, direction: 'up' });
    t.to(100);
    change(t, 'A');
    t.to(200);
    expect(t.train('A')).toMatchObject({
      steps: [
        { section: 'T2', direction: 'down' },
        { section: 'T1', direction: 'down' },
      ],
      offset: 30,
    });
    expect(t.occupied('T1')).toBe(true);
    expect(t.occupied('T2')).toBe(true);
  });

  it('is ignored on a moving train, with a warning in the record', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T1', offset: 50, direction: 'up' });
    driving(t, 'A', 10, toSignal('S2'), 15_000);
    const before = t.train('A');
    change(t, 'A');
    t.to(15_100);
    expect(t.entries('changeEndsIgnored')).toEqual([
      { at: 15_100, type: 'changeEndsIgnored', train: 'A', speed: 10 },
    ]);
    expect(t.entries('endsChanged')).toEqual([]);
    expect(t.train('A').steps.at(-1)?.direction).toBe(before.steps.at(-1)?.direction);
    expect(t.train('A').offset).toBeGreaterThan(before.offset);
  });
});

describe('the cab’s view of the plant', () => {
  it('reads the train’s odometry: its head, speed, characteristics and display', () => {
    const t = setup();
    expect(t.plant.cab.read('A')).toEqual({ type: 'gone', train: 'A' });
    placeCab(t, 'A', { section: 'T1', offset: 100, direction: 'up' });
    expect(t.plant.cab.read('A')).toEqual({ type: 'gone', train: 'A' });
    t.to(100);
    expect(t.plant.cab.read('A')).toEqual({
      type: 'odometry',
      train: 'A',
      at: 100,
      head: { section: 'T1', offset: 100, direction: 'up' },
      speed: 0,
      characteristics: {
        length: 50,
        maxSpeed: 30,
        acceleration: 1,
        braking: 1,
        emergencyBraking: 1,
      },
      display: null,
    });
  });

  it('rejects controls the cab can’t take, at once', () => {
    const t = setup();
    t.plant.placeTrain(train('L', { section: 'T5', offset: 100, direction: 'up' }));
    placeCab(t, 'A', { section: 'T1', offset: 100, direction: 'up' });
    const bad: CabControl[] = [
      {
        type: 'drive',
        basedOn: t.scheduler.now(),
        train: 'nobody',
        targetSpeed: 0,
        authority: null,
      },
      { type: 'drive', basedOn: t.scheduler.now(), train: 'L', targetSpeed: 0, authority: null },
      { type: 'changeEnds', train: 'L' },
      { type: 'drive', basedOn: t.scheduler.now(), train: 'A', targetSpeed: -1, authority: null },
      {
        type: 'drive',
        basedOn: t.scheduler.now(),
        train: 'A',
        targetSpeed: Number.NaN,
        authority: null,
      },
      {
        type: 'drive',
        basedOn: t.scheduler.now(),
        train: 'A',
        targetSpeed: 0,
        authority: toSignal('S99'),
      },
      {
        type: 'drive',
        basedOn: t.scheduler.now(),
        train: 'A',
        targetSpeed: 0,
        authority: toJoint('J99'),
      },
    ];
    for (const control of bad) {
      expect(() => {
        t.plant.cab.command(control);
      }).toThrow(RangeError);
    }
    expect(() => {
      t.plant.driveByHand('A', 5);
    }).toThrow(RangeError);
  });

  it('drops a control for a train that has gone since it was sent', () => {
    const t = setup();
    placeCab(t, 'A', { section: 'T5', offset: 380, direction: 'up' });
    // Controls sent on every tick until it has gone: the last ones arrive once it has.
    for (let ms = 100; t.plant.cab.read('A').type !== 'gone' || ms === 100; ms += 100) {
      t.plant.cab.command({
        type: 'drive',
        basedOn: t.scheduler.now(),
        train: 'A',
        targetSpeed: 20,
        authority: toJoint('J6'),
      });
      // Not on the first tick: standing as it's placed, it would turn.
      if (ms > 100) t.plant.cab.command({ type: 'changeEnds', train: 'A' });
      t.to(ms);
    }
    expect(t.entries('trainGone')).toHaveLength(1);
    expect(t.plant.snapshot().trains).toEqual({});
    expect(t.incidents()).toEqual([]);
  });

  it('rejects a cabs.holdMs that is not a positive number at once', () => {
    const t = setup();
    for (const holdMs of [0, -1, Number.NaN]) {
      expect(() =>
        createPlant({
          layout: builtIn('double-junction'),
          scheduler: t.scheduler,
          random: () => 0,
          cabs: { holdMs },
        }),
      ).toThrow(RangeError);
    }
  });
});

describe('an emergency stop (milestone 5, T6; decision 0025)', () => {
  /**
   * A cab train at 20 m/s on T1, braking at 1 m/s² and 2 m/s² in an emergency, driven to a stand
   * at 1,000 ms with `emergency` as given: how far its head goes from then, and the plant.
   */
  function stopping(emergency: boolean, late?: number) {
    const t = setup();
    t.plant.placeTrain(
      train(
        'A',
        { section: 'T1', offset: 60, direction: 'up' },
        {
          driver: 'cab',
          speed: 20,
          emergencyBraking: 2,
        },
      ),
    );
    if (late !== undefined) t.plant.beginFault({ kind: 'lateBraking', train: 0, extraM: late });
    driving(t, 'A', 20, toJoint('J6'), 1_000);
    const from = t.train('A').offset;
    for (let at = 1_000; at < 30_000; at += 500) {
      t.to(at);
      t.plant.cab.command({
        type: 'drive',
        basedOn: t.scheduler.now(),
        train: 'A',
        targetSpeed: 0,
        authority: null,
        ...(emergency ? { emergency: true as const } : {}),
      });
    }
    t.to(30_000);
    return { t, distance: t.train('A').offset - from };
  }

  it('brakes at the emergency rate, recorded, and is no overrun though the cab shows nothing', () => {
    // 100 m from 20 m/s at 2 m/s², against 200 m at the service rate, and up to a 100 ms tick at
    // 20 m/s before the brake takes effect.
    const { t, distance } = stopping(true);
    expect(distance).toBeGreaterThanOrEqual(100);
    expect(distance).toBeLessThanOrEqual(102.01);
    expect(t.entries('cabEmergency')).toEqual([
      { at: 1_100, type: 'cabEmergency', train: 'A', emergency: true },
    ]);
    expect(overruns(t)).toEqual([]);
    expect(t.plant.cab.read('A')).toMatchObject({
      characteristics: { braking: 1, emergencyBraking: 2 },
    });
  });

  it('brakes at the service rate without it, and moving with nothing shown is an overrun', () => {
    const { t, distance } = stopping(false);
    expect(distance).toBeGreaterThan(195);
    expect(t.entries('cabEmergency')).toEqual([]);
    expect(overruns(t)).toHaveLength(1);
  });

  it('is lowered by late braking, by the same extra distance from line speed', () => {
    // The double junction's line speed is 20 m/s: 100 m becomes 150 m.
    const { distance } = stopping(true, 50);
    expect(distance).toBeGreaterThanOrEqual(150);
    expect(distance).toBeLessThanOrEqual(152.01);
  });

  it('defaults to the service rate, and refuses one below it, or not finite, when placed', () => {
    const t = setup();
    t.plant.placeTrain(
      train('A', { section: 'T1', offset: 100, direction: 'up' }, { driver: 'cab' }),
    );
    t.to(100);
    expect(t.train('A').emergencyBraking).toBe(1);
    for (const bad of [0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => {
        t.plant.placeTrain(
          train('B', { section: 'T5', offset: 100, direction: 'up' }, { emergencyBraking: bad }),
        );
      }).toThrow(/emergencyBraking must be at least its braking/);
    }
  });
});
