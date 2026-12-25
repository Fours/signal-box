// The on-board computer (decisions 0011 and 0012), on one area in one process: it registers, waits,
// and runs through each route as it's set, stopping short of each end of authority; it stands
// before its deadline when renewals stop, with its clock true or a little slow; it brakes on its
// own when its computer stops, and picks up the same authority when started again; and it turns
// round at a terminus. Every run ends with no incident in the plant, and with no two trains ever
// holding authority to one signal, checked after every event.
import {
  createActorSystem,
  silentLogger,
  type ActorRef,
  type ActorSystem,
} from '@kylewillett/troupe';
import { inMemoryPersistence, type Persistence } from '@kylewillett/troupe/persistence';
import { createTestKit, seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CabCommand, RadioCommand, RadioUplink, TrainHead } from '../../src/field/index.js';
import { areaModel, sharedEnds, type InterlockingEvent } from '../../src/interlocking/index.js';
import type { Layout } from '../../src/layout/index.js';
import type { TrainSpec } from '../../src/plant/index.js';
import { createSim, scaledScheduler } from '../../src/sim/index.js';
import {
  DEFAULT_MARGIN_MS,
  trainComputer,
  type TrainMsg,
  type TrainStatus,
} from '../../src/train/index.js';
import type { TrainComputerInternals } from '../../src/train/planted.js';
import { journalOf, plants, simSetup, type SimSetupOptions } from '../interlocking/helpers.js';
import { builtIn, train } from '../plant/helpers.js';

let kit: TestKit;
/** Every journal a test wrote, to check after it. */
let journals: { persistence: Persistence; layout: Layout; area: string }[];
/** Systems a test made besides the kit's, to shut down after it. */
let others: ActorSystem[];
/** What failed on those systems. */
let failures: { msg: string; fields: Record<string, unknown> | undefined }[];

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
  plants.length = 0;
  journals = [];
  others = [];
  failures = [];
});

afterEach(async () => {
  // No actor failed, on any system.
  expect(kit.logs.filter((l) => l.level === 'error')).toEqual([]);
  expect(failures).toEqual([]);
  for (const plant of plants) {
    expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
  }
  for (const { persistence, layout, area } of journals) {
    const model = areaModel(layout, area);
    let state = model.initial;
    for (const [i, event] of (await journalOf(persistence, layout, area)).entries()) {
      state = model.onEvent(state, event);
      expect(sharedEnds(state), `after event ${String(i)}, ${event.type}`).toEqual([]);
    }
  }
  for (const system of others) void system.terminate();
  await kit.shutdown();
});

/** Train A on T1 of the double junction, 50 m short of S1, facing it: at S1's berth. */
const AT_S1: TrainHead = { section: 'T1', offset: 350, direction: 'up' };

/** A sim with cab trains and their computers, on one area. */
function trainSetup(name = 'double-junction', options: SimSetupOptions = {}) {
  const layout = builtIn(name);
  const t = simSetup(kit, layout, options);
  journals.push({ persistence: t.persistence, layout, area: layout.areas[0]?.id ?? '' });

  /** Puts a cab train in the plant, standing, and starts its computer. */
  const start = (
    id: string,
    head: TrainHead,
    spec: Partial<TrainSpec> = {},
    system?: ActorSystem,
  ) => {
    t.plant.placeTrain(train(id, head, { driver: 'cab', ...spec }));
    return t.sim.startTrain(id, system === undefined ? {} : { system });
  };

  /** What the plant says of a train now. */
  const odometry = (id: string) => {
    const read = t.plant.cab.read(id);
    if (read.type !== 'odometry') throw new Error(`Train ${id} has gone`);
    return read;
  };
  const gone = (id: string) => t.plant.cab.read(id).type === 'gone';

  /** How far the train's head is short of the end of its section, in metres. */
  const shortOfEnd = (id: string) => {
    const { head } = odometry(id);
    const section = layout.sections.find((s) => s.id === head.section);
    return (section?.length ?? 0) - head.offset;
  };

  /** Advances 100 ms at a time until `check` holds, and says when it first did. */
  const until = async (check: () => boolean, maxMs = 300_000): Promise<number> => {
    const limit = kit.scheduler.now() + maxMs;
    while (!check()) {
      if (kit.scheduler.now() >= limit) throw new Error(`Gave up waiting at ${String(limit)} ms`);
      await t.to(kit.scheduler.now() + 100);
    }
    return kit.scheduler.now();
  };

  /** Advances until the train has moved, then until it stands. Says when it stood. */
  const untilStanding = async (id: string): Promise<number> => {
    await until(() => gone(id) || odometry(id).speed > 0);
    return until(() => gone(id) || odometry(id).speed === 0);
  };

  const computer = (id: string): ActorRef<TrainMsg> => {
    const ref = t.sim.trains[id];
    if (ref === undefined) throw new Error(`Train ${id} has no computer`);
    return ref;
  };

  const trainStatus = async (id: string): Promise<TrainStatus> => {
    const reply = computer(id).ask<TrainStatus>((replyTo) => ({ type: 'status', replyTo }));
    await kit.settle();
    return reply;
  };

  /** When each event of a type was journaled. */
  const journaledAt = async (type: InterlockingEvent['type']) =>
    (await t.stamped()).filter((e) => e.event.type === type).map((e) => e.at);

  return {
    ...t,
    layout,
    start,
    odometry,
    gone,
    shortOfEnd,
    until,
    untilStanding,
    computer,
    trainStatus,
    journaledAt,
  };
}

/** A system whose clock runs at `rate` of the kit's, for a computer whose clock drifts. */
function drifting(rate: number): ActorSystem {
  const system = createActorSystem({
    name: `drifting-${String(Math.round(rate * 100))}`,
    scheduler: scaledScheduler(kit.scheduler, rate),
    random: seededRandom(2),
    // Its failures go where the suite checks them.
    logger: { ...silentLogger, error: (msg, fields) => failures.push({ msg, fields }) },
  });
  others.push(system);
  return system;
}

/** A slow train, so a long authority takes it a long time to run. */
const SLOW: Partial<TrainSpec> = { maxSpeed: 10 };

describe('running on authority', () => {
  it('registers, waits, and runs through each route as it is set, stopping 20 m short of each end', async () => {
    const t = trainSetup();
    t.start('A', AT_S1);
    await t.to(20_000);
    // Registered at S1, and drawn up 20 m short of it, waiting.
    expect(await t.trainStatus('A')).toMatchObject({
      held: [{ area: 'dj', version: 1, end: { signal: 'S1' } }],
      end: { signal: 'S1' },
      speed: 0,
    });
    expect(t.odometry('A').head.section).toBe('T1');
    expect(t.shortOfEnd('A')).toBeGreaterThanOrEqual(20);
    expect(t.shortOfEnd('A')).toBeLessThan(21);
    expect(t.entries('cabDisplay').at(-1)).toMatchObject({ display: { end: { signal: 'S1' } } });
    await t.to(30_000);
    expect(t.shortOfEnd('A')).toBeGreaterThanOrEqual(20);

    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.untilStanding('A');
    expect(t.odometry('A').head.section).toBe('T4');
    expect(t.shortOfEnd('A')).toBeGreaterThanOrEqual(20);
    expect(t.shortOfEnd('A')).toBeLessThan(21);
    // It reported as soon as it stood, so its route's overlap went at once.
    await t.to(kit.scheduler.now() + 1_000);
    expect(await t.decisions()).toContainEqual({
      type: 'trainStopped',
      train: 'A',
      route: 'S1-S2',
      setting: 1,
    });

    expect(await t.set('S2-J6')).toEqual({ ok: true });
    await t.until(() => t.gone('A'));
    expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J6' }]);
    // Its computer stopped itself, and the area let the train go.
    await t.to(kit.scheduler.now() + 3_000);
    expect((await t.decisions()).at(-1)).toEqual({ type: 'trainLeft', train: 'A' });
  });

  it('stands still before its deadline, and before the area counts its authority over, when its radio is cut', async () => {
    const t = trainSetup();
    t.start('A', AT_S1, SLOW);
    await t.to(2_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    expect(await t.set('S2-J6')).toEqual({ ok: true });
    await t.until(() => t.odometry('A').speed > 5);
    const [held] = (await t.trainStatus('A')).held;
    t.plant.cutRadio('A', true);
    const stood = await t.until(() => t.odometry('A').speed === 0, 100_000);
    expect(t.odometry('A').head.section).not.toBe('T1');

    await t.to(kit.scheduler.now() + 10_000);
    // No report got through since the cut, so the deadline it held then is the one it stopped by.
    expect((await t.trainStatus('A')).held[0]?.deadline).toBe(held?.deadline);
    expect(stood).toBeLessThan(held?.deadline ?? 0);
    const [lapsed] = await t.journaledAt('authorityLapsed');
    expect(lapsed).toBeGreaterThan(stood);
    // Still on the layout, held by its cab's display.
    expect(t.gone('A')).toBe(false);
  });
});

describe('a clock that drifts', () => {
  /**
   * Runs a slow train with its computer's clock at `rate` of the area's, cuts its radio, and says
   * when the area counted its authority over, when the train stood, and how fast it was going at
   * the moment the area counted it over.
   */
  async function drift(rate: number) {
    const t = trainSetup();
    t.start('A', AT_S1, SLOW, drifting(rate));
    await t.to(2_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    expect(await t.set('S2-J6')).toEqual({ ok: true });
    await t.until(() => t.odometry('A').speed > 5);
    t.plant.cutRadio('A', true);
    const speeds = new Map<number, number>();
    await t.until(() => {
      speeds.set(kit.scheduler.now(), t.odometry('A').speed);
      return t.odometry('A').speed === 0 && speeds.size > 1;
    }, 120_000);
    const stood = Math.max(...speeds.keys());
    await t.to(kit.scheduler.now() + 10_000);
    const lapses = await t.journaledAt('authorityLapsed');
    expect(lapses).toHaveLength(1);
    const lapsed = lapses[0] ?? 0;
    const atLapse = [...speeds].find(([at]) => at >= lapsed)?.[1];
    return { stood, lapsed, atLapse };
  }

  it('stops before the area counts its authority over with its clock 5% slow, within the margin', async () => {
    const { stood, lapsed } = await drift(0.95);
    expect(stood).toBeLessThan(lapsed);
  });

  it('is still running when the area counts its authority over with its clock 15% slow, past the margin', async () => {
    const { stood, lapsed, atLapse } = await drift(0.85);
    expect(lapsed).toBeLessThan(stood);
    expect(atLapse).toBeGreaterThan(0);
  });
});

describe('a computer that stops', () => {
  it('leaves the cab to brake within cabHoldMs, inside the authority, and picks up the same authority when started again', async () => {
    const t = trainSetup();
    t.start('A', AT_S1);
    await t.to(2_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.until(() => t.odometry('A').head.section === 'T3');
    const before = await t.trainStatus('A');
    const stoppedAt = kit.scheduler.now();
    t.sim.stopTrain('A');
    const stood = await t.until(() => t.odometry('A').speed === 0);
    const [held] = t.entries('cabHeld').filter((e) => e.held);
    expect(held).toMatchObject({ train: 'A', held: true });
    expect(held?.at).toBeLessThanOrEqual(stoppedAt + 2_000 + 100);
    expect(stood).toBeGreaterThan(held?.at ?? Infinity);
    // Stopped by the cab, short of S2.
    expect(t.odometry('A').head.section).not.toBe('T5');

    t.sim.startTrain('A');
    await t.to(kit.scheduler.now() + 1_000);
    const after = await t.trainStatus('A');
    expect(after.held.map((h) => h.version)).toEqual(before.held.map((h) => h.version));
    expect(after.end).toEqual({ signal: 'S2' });
    await t.untilStanding('A');
    expect(t.odometry('A').head.section).toBe('T4');
    expect(t.shortOfEnd('A')).toBeGreaterThanOrEqual(20);
    expect(t.shortOfEnd('A')).toBeLessThan(21);
    expect(t.entries('cabHeld').map((e) => e.held)).toEqual([false, true, false]);
  });
});

describe('changing ends', () => {
  it('turns round at a terminus platform, registers facing out, and departs', async () => {
    const t = trainSetup('terminus');
    t.start('A', { section: 'T1', offset: 350, direction: 'up' });
    await t.to(2_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    expect(await t.set('S2-J6')).toEqual({ ok: true });
    await t.until(() => t.odometry('A').head.section === 'T5' && t.odometry('A').speed === 0);
    // 20 m short of the buffers, and the route into the platform released at once.
    expect(t.shortOfEnd('A')).toBeGreaterThanOrEqual(20);
    expect(t.shortOfEnd('A')).toBeLessThan(21);
    await t.to(kit.scheduler.now() + 1_000);
    expect((await t.decisions()).slice(-2)).toEqual([
      { type: 'trainStopped', train: 'A', route: 'S2-J6', setting: 1 },
      { type: 'routeReleased', route: 'S2-J6', setting: 1 },
    ]);

    t.computer('A').tell({ type: 'changeEnds', berth: 'S3' });
    await t.to(kit.scheduler.now() + 2_000);
    // Told again, it's done already, so it does nothing.
    t.computer('A').tell({ type: 'changeEnds', berth: 'S3' });
    await t.to(kit.scheduler.now() + 2_000);
    expect(t.entries('endsChanged')).toHaveLength(1);
    expect(t.odometry('A').head).toMatchObject({ section: 'T5', direction: 'down' });
    expect((await t.decisions()).filter((e) => e.type === 'trainRegistered')).toEqual([
      { type: 'trainRegistered', train: 'A', berth: 'S1' },
      { type: 'trainRegistered', train: 'A', berth: 'S3' },
    ]);
    expect(await t.trainStatus('A')).toMatchObject({ end: { signal: 'S3' } });

    expect(await t.set('S3-J1')).toEqual({ ok: true });
    await t.until(() => t.gone('A'));
    expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J1' }]);
    await t.to(kit.scheduler.now() + 3_000);
    expect((await t.decisions()).at(-1)).toEqual({ type: 'trainLeft', train: 'A' });
  });

  it('ignores changeEnds while moving, or to an unknown signal', async () => {
    const t = trainSetup('terminus');
    t.start('A', { section: 'T1', offset: 100, direction: 'up' });
    await t.to(2_000);
    // Moving toward S1, 300 m off.
    expect(t.odometry('A').speed).toBeGreaterThan(0);
    t.computer('A').tell({ type: 'changeEnds', berth: 'S3' });
    await t.untilStanding('A');
    t.computer('A').tell({ type: 'changeEnds', berth: 'S99' });
    await t.to(kit.scheduler.now() + 2_000);
    expect(t.entries('endsChanged')).toEqual([]);
    expect(t.entries('changeEndsIgnored')).toEqual([]);
    expect(kit.logs.filter((l) => l.level === 'warn').map((l) => l.msg)).toEqual([
      'Ignored changeEnds while the train is moving, or not yet heard',
      'Ignored changeEnds to a signal the layout lacks',
    ]);
  });
});

describe('shortening', () => {
  it('takes up a shortened authority it can stop short of, and stops at the new end', async () => {
    const t = trainSetup();
    t.start('A', { section: 'T1', offset: 60, direction: 'up' });
    await t.to(1_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.until(() => t.odometry('A').speed > 5);
    expect(t.odometry('A').head.section).toBe('T1');
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    await t.untilStanding('A');
    expect(t.odometry('A').head.section).toBe('T1');
    expect(t.shortOfEnd('A')).toBeGreaterThanOrEqual(20);
    const decisions = await t.decisions();
    expect(decisions).toContainEqual(expect.objectContaining({ type: 'authorityAcknowledged' }));
    expect(decisions).toContainEqual({ type: 'routeReleased', route: 'S1-S2', setting: 1 });
  });

  it("refuses one it can't stop short of, and runs on through the route", async () => {
    const t = trainSetup();
    t.start('A', AT_S1);
    await t.to(1_000);
    expect(await t.set('S1-S2')).toEqual({ ok: true });
    await t.until(() => t.odometry('A').head.section === 'T2');
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    await t.untilStanding('A');
    expect(t.odometry('A').head.section).toBe('T4');
    expect(await t.decisions()).toContainEqual(
      expect.objectContaining({ type: 'shorteningRefused', train: 'A' }),
    );
  });
});

describe('what the computer ignores', () => {
  /** A computer whose cab, radio and area are probes, driven by hand. */
  function probed(internals: TrainComputerInternals = {}) {
    const layout = builtIn('double-junction');
    const cab = kit.probe<CabCommand>('cab');
    const radio = kit.probe<RadioCommand>('radio');
    const area = kit.probe<RadioUplink>('area');
    const ref = kit.system.spawn(
      trainComputer(
        {
          layout,
          train: 'A',
          cab: cab.ref,
          radio: radio.ref,
          areas: { dj: area.ref },
        },
        internals,
      ),
      'train-A',
    );
    const status = async () => {
      const reply = ref.ask<TrainStatus>((replyTo) => ({ type: 'status', replyTo }));
      await kit.settle();
      return reply;
    };
    const odometry: TrainMsg = {
      type: 'odometry',
      train: 'A',
      at: 0,
      head: AT_S1,
      speed: 0,
      characteristics: {
        length: 50,
        maxSpeed: 30,
        acceleration: 1,
        braking: 1,
        emergencyBraking: 1.5,
      },
      display: null,
    };
    /** The sequence numbers of the reports sent so far. */
    const seqs = () =>
      radio.messages().flatMap((m) => (m.type === 'uplink' ? [m.message.seq] : []));
    const authority = (
      inReplyTo: number,
      version: number,
    ): Extract<TrainMsg, { type: 'authority' }> => ({
      type: 'authority',
      area: 'dj',
      inReplyTo,
      version,
      steps: [{ section: 'T1', direction: 'up' }],
      end: { signal: 'S1' },
      ttlMs: 60_000,
    });
    return { ref, cab, radio, status, odometry, seqs, authority };
  }

  it('reports to the area of a boundary signal whose berth it stands at, as well as its own (T8)', async () => {
    // T8's hunt: u2's authority lapsed as it stood at L_S8, the boundary from the terminus into
    // the single line, its radio cut. It reported only to the terminus, whose track it stood in,
    // which can't register it at the single line's signal, and nobody took it up again.
    const layout = builtIn('network');
    const radio = kit.probe<RadioCommand>('radio');
    const terminus = kit.probe<RadioUplink>('terminus');
    const single = kit.probe<RadioUplink>('single');
    const ref = kit.system.spawn(
      trainComputer({
        layout,
        train: 'u2',
        cab: kit.probe<CabCommand>('cab').ref,
        radio: radio.ref,
        areas: {
          terminus: terminus.ref,
          single: single.ref,
          junction: kit.probe<RadioUplink>('junction').ref,
        },
      }),
      'train-u2',
    );
    await kit.settle();
    const at = (direction: 'up' | 'down') => ({
      type: 'odometry' as const,
      train: 'u2',
      at: 0,
      head: { section: 'T_T15', offset: 279, direction },
      speed: 0,
      characteristics: {
        length: 120,
        maxSpeed: 25,
        acceleration: 0.6,
        braking: 0.7,
        emergencyBraking: 1.2,
      },
      display: null,
    });
    const to = () => radio.messages().flatMap((m) => (m.type === 'uplink' ? [m.to] : []));
    ref.tell(at('down'));
    await kit.settle();
    expect(layout.signals.find((s) => s.id === 'L_S8')?.section).toBe('T_T15');
    expect(new Set(to())).toEqual(new Set([terminus.ref, single.ref]));
    // Facing the other way, it's at no signal of the single line's.
    ref.tell(at('up'));
    await kit.advance(5_000);
    expect(new Set(to())).toEqual(new Set([terminus.ref]));
  });

  it("reports its head as old as the cab's reading of it, which may have waited in a buffer (T8)", async () => {
    // The hunt's seed 520 of nodes: u4's computer, started again as its node came back, was handed
    // the cab's readings of the last 4.6 s at once, and reported the first as now. The terminus,
    // believing u4 80 m into T_T16, stopped it for T_T15 ahead, where u4's own head was.
    const layout = builtIn('network');
    const radio = kit.probe<RadioCommand>('radio');
    const ref = kit.system.spawn(
      trainComputer({
        layout,
        train: 'u2',
        cab: kit.probe<CabCommand>('cab').ref,
        radio: radio.ref,
        areas: {
          terminus: kit.probe<RadioUplink>('terminus').ref,
          single: kit.probe<RadioUplink>('single').ref,
          junction: kit.probe<RadioUplink>('junction').ref,
        },
      }),
      'train-u2',
    );
    await kit.advance(5_000);
    const read = (section: string, at: number) => ({
      type: 'odometry' as const,
      train: 'u2',
      at,
      head: { section, offset: 1, direction: 'down' as const },
      speed: 10,
      characteristics: {
        length: 120,
        maxSpeed: 25,
        acceleration: 0.6,
        braking: 0.7,
        emergencyBraking: 1.2,
      },
      display: null,
    });
    const sent = () =>
      radio.messages().flatMap((m) => (m.type === 'uplink' ? [m.message.sentAt] : []));
    ref.tell(read('T_T16', 400));
    ref.tell(read('T_T15', 1_500));
    await kit.settle();
    expect(new Set(sent())).toEqual(new Set([400, 1_500]));
    // Read now, it's as old as now.
    ref.tell(read('L_T9', 5_000));
    await kit.settle();
    expect(new Set(sent())).toEqual(new Set([5_000]));
  });

  it('reports at once as its head comes into another section, and not as it runs on in one (milestone 5, T4)', async () => {
    // So the area can check the section's track circuit against the train within a radio round
    // trip, not a renewal later (decision 0023).
    const layout = builtIn('network');
    const radio = kit.probe<RadioCommand>('radio');
    const ref = kit.system.spawn(
      trainComputer({
        layout,
        train: 'u2',
        cab: kit.probe<CabCommand>('cab').ref,
        radio: radio.ref,
        areas: {
          terminus: kit.probe<RadioUplink>('terminus').ref,
          single: kit.probe<RadioUplink>('single').ref,
          junction: kit.probe<RadioUplink>('junction').ref,
        },
      }),
      'train-u2',
    );
    await kit.settle();
    const at = (section: string, offset: number) => ({
      type: 'odometry' as const,
      train: 'u2',
      at: kit.scheduler.now(),
      head: { section, offset, direction: 'down' as const },
      speed: 10,
      characteristics: {
        length: 120,
        maxSpeed: 25,
        acceleration: 0.6,
        braking: 0.7,
        emergencyBraking: 1.2,
      },
      display: null,
    });
    // What the radio was told to send since last asked: only reports go up.
    const reports = () => radio.messages().filter((m) => m.type === 'uplink').length;
    ref.tell(at('T_T15', 100));
    await kit.settle();
    reports();
    ref.tell(at('T_T15', 150));
    await kit.settle();
    expect(reports()).toBe(0);
    ref.tell(at('L_T9', 1));
    await kit.settle();
    expect(reports()).toBeGreaterThan(0);
  });

  it('reports again at its first fresh reading, once, after reporting an old one (milestone 7, T8)', async () => {
    // The hunt's seed 725 of chaos lies on Little Railway: b1's computer started again and reported
    // a reading 4.7 s old that had waited in a buffer, then nothing until its renewal, 5 s on.
    const p = probed();
    await kit.advance(4_700);
    const reading = (at: number): TrainMsg => ({ ...p.odometry, at });
    p.ref.tell(reading(0));
    await kit.settle();
    expect(p.seqs()).toHaveLength(1);
    // Another as old says nothing new. The first fresh one is reported, and the next isn't.
    p.ref.tell(reading(100));
    await kit.settle();
    expect(p.seqs()).toHaveLength(0);
    p.ref.tell(reading(4_700));
    await kit.settle();
    expect(p.seqs()).toHaveLength(1);
    p.ref.tell(reading(4_700));
    await kit.settle();
    expect(p.seqs()).toHaveLength(0);
  });

  it('ignores answers to reports it never sent, older versions, and older refusals', async () => {
    const p = probed();
    await kit.settle();
    expect(p.cab.messages()).toEqual([expect.objectContaining({ type: 'subscribe', train: 'A' })]);
    p.ref.tell(p.odometry);
    await kit.settle();
    const [first] = p.seqs();
    expect(first).toBeDefined();
    p.ref.tell(p.authority((first ?? 0) + 1_000, 5));
    expect((await p.status()).held).toEqual([]);
    p.ref.tell(p.authority(first ?? 0, 5));
    expect((await p.status()).held).toMatchObject([{ version: 5, deadline: 55_000 }]);
    // Taking it up, it reported at once.
    const second = p.seqs().at(-1) ?? 0;
    expect(second).toBeGreaterThan(first ?? 0);
    p.ref.tell(p.authority(second, 4));
    expect((await p.status()).held).toMatchObject([{ version: 5 }]);
    // A refusal answering an earlier report than the one it holds is out of date.
    p.ref.tell({ type: 'noAuthority', area: 'dj', inReplyTo: 0, why: 'unregistered' });
    expect((await p.status()).held).toMatchObject([{ version: 5 }]);
    p.ref.tell({ type: 'noAuthority', area: 'dj', inReplyTo: second, why: 'lapsed' });
    expect((await p.status()).held).toEqual([]);
  });

  it('brakes at once at its emergency rate on a stop, reports, and stands until a newer authority (milestone 5, T6)', async () => {
    const p = probed();
    // The probes give up what they hold once read, so the test keeps them.
    const drives: CabCommand[] = [];
    const reports: RadioUplink[] = [];
    const read = () => {
      drives.push(...p.cab.messages().filter((m) => m.type === 'drive'));
      for (const m of p.radio.messages()) if (m.type === 'uplink') reports.push(m.message);
    };
    const moving = { ...p.odometry, speed: 10, display: { end: { signal: 'S1' } } };
    p.ref.tell(moving);
    await kit.settle();
    read();
    const first = reports[0]?.seq ?? 0;
    p.ref.tell(p.authority(first, 5));
    await kit.settle();
    read();
    const stop = (version: number, inReplyTo = first): TrainMsg => ({
      type: 'emergencyStop',
      area: 'dj',
      inReplyTo,
      version,
      at: { section: 'T1', direction: 'up' },
    });
    // An older version than it holds, or an answer to a report it never sent, is ignored.
    const before = { drives: drives.length, reports: reports.length };
    p.ref.tell(stop(4));
    p.ref.tell(stop(9, first + 1_000));
    await kit.settle();
    read();
    expect({ drives: drives.length, reports: reports.length }).toEqual(before);
    p.ref.tell(stop(6));
    await kit.settle();
    read();
    // At once, not on its next cycle: to 0, at the emergency rate, showing nothing.
    expect(drives.at(-1)).toEqual({
      type: 'drive',
      train: 'A',
      targetSpeed: 0,
      authority: null,
      basedOn: 0,
      emergency: true,
    });
    expect((await p.status()).held).toEqual([]);
    // And it reported, holding the stop's version, refusing nothing.
    expect(reports.length).toBe(before.reports + 1);
    expect(reports.at(-1)).toMatchObject({ holds: 6 });
    expect(reports.at(-1)?.refused).toBeUndefined();
    // The same stop again, or an authority no newer, changes nothing: it stands.
    const seq = reports.at(-1)?.seq ?? 0;
    p.ref.tell(stop(6, seq));
    p.ref.tell(p.authority(seq, 6));
    p.ref.tell({ ...moving, speed: 0 });
    await kit.advance(500);
    read();
    expect(drives.at(-1)).toMatchObject({ targetSpeed: 0, emergency: true });
    // A newer one lifts it: the computer drives on it.
    p.ref.tell(p.authority(reports.at(-1)?.seq ?? 0, 7));
    await kit.advance(500);
    read();
    expect((await p.status()).held).toMatchObject([{ version: 7 }]);
    expect(drives.at(-1)).not.toHaveProperty('emergency');
  });

  it('takes an older authority answering a later report than its stop did, which the area never wrote (T8)', async () => {
    // Seed 160 of all: the terminus, its node paused, told u4 a stop as version 8 before its write,
    // which the journal refused, the area having started elsewhere. That area answered u4's next
    // reports with version 6, and u4 stood under the stop for good.
    const p = probed();
    p.ref.tell({ ...p.odometry, speed: 10, display: { end: { signal: 'S1' } } });
    await kit.settle();
    const [first] = p.seqs();
    p.ref.tell(p.authority(first ?? 0, 6));
    await kit.settle();
    p.ref.tell({
      type: 'emergencyStop',
      area: 'dj',
      inReplyTo: first ?? 0,
      version: 8,
      at: { section: 'T1', direction: 'up' },
    });
    await kit.settle();
    // An older one answering the report the stop answered, or an earlier one, may have been sent
    // before it: it stands.
    p.ref.tell(p.authority(first ?? 0, 6));
    await kit.settle();
    expect((await p.status()).held).toEqual([]);
    // Answering the report it made on the stop, the area never wrote it: it drives on that.
    const after = p.seqs().at(-1) ?? 0;
    expect(after).toBeGreaterThan(first ?? 0);
    p.cab.messages();
    p.ref.tell(p.authority(after, 6));
    await kit.advance(500);
    expect((await p.status()).held).toMatchObject([{ version: 6 }]);
    expect(
      p.cab
        .messages()
        .filter((m) => m.type === 'drive')
        .at(-1),
    ).not.toHaveProperty('emergency');
  });

  it('lets go of a stop once the area says it has no authority for the train (milestone 5, T6)', async () => {
    const p = probed();
    p.ref.tell(p.odometry);
    await kit.settle();
    const [first] = p.seqs();
    p.ref.tell({
      type: 'emergencyStop',
      area: 'dj',
      inReplyTo: first ?? 0,
      version: 3,
      at: { section: 'T1', direction: 'up' },
    });
    await kit.settle();
    const seq = p.seqs().at(-1) ?? 0;
    p.cab.messages();
    p.ref.tell({ type: 'noAuthority', area: 'dj', inReplyTo: seq, why: 'lapsed' });
    await kit.advance(500);
    const drives = p.cab.messages().filter((m) => m.type === 'drive');
    expect(drives.length).toBeGreaterThan(0);
    expect(drives.at(-1)).not.toHaveProperty('emergency');
  });

  it('takes up an authority while standing inside the stand-off, where its room is below 0 (T8)', async () => {
    const p = probed();
    await kit.settle();
    // Restarted with nothing held, its train standing 18.9 m short of S1, past the 20 m it aims
    // for: the radio storm of T8's hunt, which refused this and reported again without end.
    p.ref.tell({ ...p.odometry, head: { section: 'T1', offset: 381.1, direction: 'up' } });
    await kit.settle();
    const [first] = p.seqs();
    p.ref.tell(p.authority(first ?? 0, 3));
    expect((await p.status()).held).toMatchObject([{ version: 3 }]);
    // Taken up, it reported once, and the same version again renews it without a report.
    const [taken] = p.seqs();
    expect(taken).toBeGreaterThan(first ?? 0);
    p.ref.tell(p.authority(taken ?? 0, 3));
    expect((await p.status()).held).toMatchObject([{ version: 3 }]);
    expect(p.seqs()).toEqual([]);
  });

  it('refuses a version at once the first time, and after that only on its renewals (T8)', async () => {
    const p = probed();
    await kit.settle();
    p.ref.tell({ ...p.odometry, speed: 30 });
    await kit.settle();
    // Authority past the layout's edge, then one to S1, 50 m ahead, which it can't stop short of.
    p.ref.tell({ ...p.authority(p.seqs()[0] ?? 0, 5), end: { joint: 'J3' } });
    await kit.settle();
    p.ref.tell(p.authority(p.seqs()[0] ?? 0, 6));
    await kit.settle();
    const uplinks = () =>
      p.radio.messages().flatMap((m) => (m.type === 'uplink' ? [m.message] : []));
    const refusal = uplinks();
    expect(refusal).toMatchObject([{ holds: 5, refused: 6 }]);
    // The area answers that report with the same version, again and again: no report for any.
    for (let i = 0; i < 5; i++) {
      p.ref.tell(p.authority(refusal[0]?.seq ?? 0, 6));
      await kit.settle();
    }
    expect(uplinks()).toEqual([]);
    expect((await p.status()).held).toMatchObject([{ version: 5 }]);
    // The renewal says so again.
    await kit.advance(5_000);
    expect(uplinks()).toMatchObject([{ holds: 5, refused: 6 }]);
  });

  it('reports every cycle while the next area that accepted it hasn’t answered (T8)', async () => {
    // T8's hunt: a computer started again near a boundary held only the first area's authority,
    // which said the next area had accepted the train. Its one report there was lost as the next
    // area moved node, and it waited for its renewal, too late to stop at the boundary.
    const p = probed();
    await kit.settle();
    p.ref.tell({ ...p.odometry, speed: 20 });
    await kit.settle();
    const accepted: TrainMsg = {
      ...p.authority(p.seqs()[0] ?? 0, 5),
      end: { boundary: 'S1', next: 'east' },
      accepted: true,
    };
    p.ref.tell(accepted);
    await kit.settle();
    const uplinks = () =>
      p.radio.messages().flatMap((m) => (m.type === 'uplink' ? [m.message.seq] : []));
    expect(uplinks()).toHaveLength(1);
    await kit.advance(2_000);
    const again = uplinks();
    expect(again).toHaveLength(4);
    // Accepted by no one, it waits for its renewals.
    p.ref.tell({
      ...p.authority(again.at(-1) ?? 0, 6),
      end: { boundary: 'S1', next: 'east' },
    });
    await kit.settle();
    uplinks();
    await kit.advance(2_000);
    expect(uplinks()).toEqual([]);
  });

  it('drives nothing short of a boundary it can’t stop at, so the cab brakes under its display (T8)', async () => {
    // T8's hunt: started again 50 m short of a boundary at 20 m/s, a computer heard only the area
    // the train was leaving. The next area, whose authority the train had been running on, was
    // moving node.
    const p = probed();
    await kit.settle();
    p.ref.tell({ ...p.odometry, speed: 20, display: { end: { joint: 'J3' } } });
    await kit.settle();
    p.ref.tell({ ...p.authority(p.seqs()[0] ?? 0, 5), end: { boundary: 'S1', next: 'east' } });
    await kit.settle();
    const drives = () => p.cab.messages().filter((m) => m.type === 'drive');
    drives();
    await kit.advance(1_000);
    expect(drives()).toEqual([]);
    // Short of a signal it can't stop at, it brakes for it as for any end.
    p.ref.tell(p.authority(p.seqs().at(-1) ?? 0, 6));
    await kit.advance(1_000);
    expect(drives()).toMatchObject([
      { targetSpeed: 0, authority: { end: { signal: 'S1' } } },
      { targetSpeed: 0, authority: { end: { signal: 'S1' } } },
    ]);
  });

  it('measures its deadline from the report it answers, or the answer with deadline-from-answer planted (T6)', async () => {
    const p = probed({ planted: 'deadline-from-answer' });
    await kit.settle();
    p.ref.tell(p.odometry);
    await kit.settle();
    const [first] = p.seqs();
    // Answered a second after it reported: the lease runs a second longer than the area's.
    await kit.advance(1_000);
    p.ref.tell(p.authority(first ?? 0, 5));
    expect((await p.status()).held).toMatchObject([{ version: 5, deadline: 56_000 }]);
  });

  it.each([
    ['brakes for a stop it can’t stop short of, as built', {}],
    [
      'refuses it with emergency-refusable planted, and runs on',
      { planted: 'emergency-refusable' },
    ],
  ] as const)('%s (milestone 5, T7)', async (_, internals: TrainComputerInternals) => {
    const p = probed(internals);
    const moving = { ...p.odometry, speed: 10, display: { end: { signal: 'S1' } } };
    p.ref.tell(moving);
    await kit.settle();
    const [first] = p.seqs();
    p.ref.tell(p.authority(first ?? 0, 5));
    await kit.settle();
    const seq = p.seqs().at(-1) ?? 0;
    p.cab.messages();
    p.ref.tell({
      type: 'emergencyStop',
      area: 'dj',
      inReplyTo: seq,
      version: 6,
      at: { section: 'T1', direction: 'up' },
    });
    await kit.settle();
    const reports = p.radio.messages().flatMap((m) => (m.type === 'uplink' ? [m.message] : []));
    const drives = p.cab.messages().filter((m) => m.type === 'drive');
    const { held } = await p.status();
    if (internals.planted === undefined) {
      // At 10 m/s, with nothing left once the stop takes what it held, it brakes anyway.
      expect(held).toEqual([]);
      expect(drives.at(-1)).toMatchObject({ targetSpeed: 0, emergency: true });
      expect(reports.at(-1)?.refused).toBeUndefined();
    } else {
      // It refuses the stop as it would a shortening, keeps what it held, and doesn't brake.
      expect(held).toMatchObject([{ version: 5 }]);
      expect(drives.some((d) => 'emergency' in d)).toBe(false);
      expect(reports.at(-1)).toMatchObject({ holds: 5, refused: 6 });
    }
  });

  it('drives nothing until an area answers, so a restart leaves a running train’s display', async () => {
    const p = probed();
    p.ref.tell({ ...p.odometry, speed: 10, display: { end: { signal: 'S1' } } });
    await kit.advance(2_000);
    // Reported, and cycled several times, but drove nothing. (A probe's messages are taken once.)
    const [seq] = p.seqs();
    expect(seq).toBeDefined();
    const drives = () => p.cab.messages().filter((m) => m.type === 'drive');
    expect(drives()).toEqual([]);
    // An answer to a report it never sent isn't heard.
    p.ref.tell({ type: 'noAuthority', area: 'dj', inReplyTo: (seq ?? 0) + 1_000, why: 'lapsed' });
    await kit.advance(1_000);
    expect(drives()).toEqual([]);
    // An answer of no authority is: from then on it holds the train at 0, once it stands (T8).
    p.ref.tell({ type: 'noAuthority', area: 'dj', inReplyTo: seq ?? 0, why: 'unregistered' });
    await kit.advance(1_000);
    expect(drives()).toEqual([]);
    p.ref.tell({ ...p.odometry, speed: 0 });
    await kit.advance(1_000);
    expect(drives().at(-1)).toEqual({
      type: 'drive',
      train: 'A',
      targetSpeed: 0,
      authority: null,
      basedOn: 0,
    });
  });

  it('drives nothing while its train runs on no authority it holds, so the cab brakes under the display it shows (T8)', async () => {
    // T8's hunt: a computer restarted while its train moved off from a boundary signal's berth
    // reported only to the area its head was in, which answered no authority, and blanked the
    // cab of a train still running on the next area's authority.
    const p = probed();
    const moving = { ...p.odometry, speed: 10, display: { end: { signal: 'S1' } } };
    p.ref.tell(moving);
    await kit.settle();
    const [seq] = p.seqs();
    const drives = () => p.cab.messages().filter((m) => m.type === 'drive');
    p.ref.tell({ type: 'noAuthority', area: 'dj', inReplyTo: seq ?? 0, why: 'left' });
    for (let i = 0; i < 4; i += 1) {
      p.ref.tell(moving);
      await kit.advance(500);
    }
    expect(drives()).toEqual([]);
    // Standing, it holds the train at 0 with nothing on the display.
    p.ref.tell({ ...moving, speed: 0 });
    await kit.advance(500);
    expect(drives().at(-1)).toEqual({
      type: 'drive',
      train: 'A',
      targetSpeed: 0,
      authority: null,
      basedOn: 0,
    });
  });

  it('drives nothing once a deadline it held has passed while its train still moves (T8)', async () => {
    const p = probed();
    const moving = { ...p.odometry, speed: 10, display: { end: { signal: 'S1' } } };
    p.ref.tell(moving);
    await kit.settle();
    const [first] = p.seqs();
    p.ref.tell(p.authority(first ?? 0, 5));
    const deadline = (await p.status()).held[0]?.deadline ?? 0;
    expect(deadline).toBeGreaterThan(1_000);
    await kit.advance(deadline - kit.scheduler.now() - 500);
    expect(
      p.cab
        .messages()
        .filter((m) => m.type === 'drive')
        .at(-1),
    ).toMatchObject({
      authority: { end: { signal: 'S1' } },
    });
    for (let i = 0; i < 4; i += 1) {
      p.ref.tell(moving);
      await kit.advance(500);
    }
    expect(p.cab.messages().filter((m) => m.type === 'drive')).toEqual([]);
  });

  it('drives on how far its train may have run since the cab last said, naming the reading (T8)', async () => {
    // T8's hunt: a partition let the computer's drives reach the cab, but not the cab's odometry
    // reach the computer, which drove on where the train had been, and sped it up. The cab ignores
    // a drive from a reading too old (test/plant/cab.test.ts); until then, each allows for it.
    const p = probed();
    const moving: TrainMsg = {
      ...p.odometry,
      at: 400,
      head: { section: 'T1', offset: 300, direction: 'up' },
      speed: 10,
    };
    p.ref.tell(moving);
    await kit.settle();
    const [first] = p.seqs();
    p.ref.tell(p.authority(first ?? 0, 5));
    await kit.settle();
    const drives = () => p.cab.messages().flatMap((m) => (m.type === 'drive' ? [m] : []));
    p.ref.tell(moving);
    await kit.advance(500);
    const fresh = drives().at(-1);
    expect(fresh).toMatchObject({ basedOn: 400, authority: { end: { signal: 'S1' } } });
    // Unheard from: each drive allows for the train having run on at its speed, and faster, and
    // names the reading it was worked out from.
    await kit.advance(1_500);
    const later = drives();
    expect(later.length).toBeGreaterThan(1);
    let before = fresh?.targetSpeed ?? 0;
    for (const d of later) {
      expect(d.basedOn).toBe(400);
      expect(d.targetSpeed).toBeLessThan(before);
      before = d.targetSpeed;
    }
  });

  it('subscribes to its radio again once two renewals have gone unanswered (T8)', async () => {
    // T8's hunt: u2's subscribe to its radio was lost to a fault between its node and the plant's.
    // Its cab's got through, so the computer never subscribed again, and no answer reached it all
    // run: it never drove.
    const p = probed();
    await kit.settle();
    const subscribes = (probe: typeof p.cab | typeof p.radio) =>
      probe.messages().filter((m) => m.type === 'subscribe').length;
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([1, 1]);
    const answer: TrainMsg = { type: 'noAuthority', area: 'dj', inReplyTo: 0, why: 'unregistered' };
    // Answered every 5 s, as an area answers each renewal: it never subscribes again.
    for (let i = 0; i < 30; i += 1) {
      p.ref.tell(p.odometry);
      if (i % 10 === 0) p.ref.tell(answer);
      await kit.advance(500);
    }
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([0, 0]);
    // Last answered at 10 s. Unanswered for two renewals, 10 s, it subscribes to its radio again
    // by 20.5 s, and not to its cab, which it still hears.
    for (let i = 0; i < 9; i += 1) {
      p.ref.tell(p.odometry);
      await kit.advance(500);
    }
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([0, 0]);
    for (let i = 0; i < 2; i += 1) {
      p.ref.tell(p.odometry);
      await kit.advance(500);
    }
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([0, 1]);
  });

  it('subscribes to its cab and radio again once the cab has gone unheard for holdMs, as after the plant member restarts', async () => {
    const p = probed();
    await kit.settle();
    const subscribes = (probe: typeof p.cab | typeof p.radio) =>
      probe.messages().filter((m) => m.type === 'subscribe').length;
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([1, 1]);
    // Heard every 500 ms, as the cab reports: it never subscribes again.
    for (let i = 0; i < 10; i += 1) {
      p.ref.tell(p.odometry);
      await kit.advance(500);
    }
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([0, 0]);
    // Last heard at 4.5 s. Unheard for the default holdMs of 2.2 s, it subscribes to both again
    // on its next cycle, at 7 s, and then once per holdMs.
    await kit.advance(1_500);
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([0, 0]);
    await kit.advance(500);
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([1, 1]);
    await kit.advance(2_000);
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([0, 0]);
    await kit.advance(500);
    expect([subscribes(p.cab), subscribes(p.radio)]).toEqual([1, 1]);
  });

  it('ignores changeEnds while it holds authority beyond the section it stands in', async () => {
    const p = probed();
    p.ref.tell(p.odometry);
    await kit.settle();
    const [seq = 0] = p.seqs();
    p.ref.tell({
      ...p.authority(seq, 2),
      steps: [
        { section: 'T1', direction: 'up' },
        { section: 'T2', direction: 'up' },
      ],
      end: { signal: 'S2' },
    });
    p.ref.tell({ type: 'changeEnds', berth: 'S8' });
    expect((await p.status()).held).toMatchObject([{ version: 2 }]);
    expect(p.cab.messages().filter((m) => m.type === 'changeEnds')).toEqual([]);
    expect(kit.logs.map((l) => l.msg)).toContain(
      'Ignored changeEnds while the train holds authority ahead of it',
    );
  });

  it("waits through gone until it has seen its train, and stops once it's gone", async () => {
    const p = probed();
    const watcher = kit.probe('watcher');
    watcher.watch(p.ref);
    p.ref.tell({ type: 'gone', train: 'A' });
    expect(await p.status()).toMatchObject({ train: 'A', head: null, end: null });
    p.ref.tell(p.odometry);
    p.ref.tell({ type: 'gone', train: 'A' });
    await kit.settle();
    watcher.expectTerminated(p.ref);
  });
});

describe('the sim', () => {
  it('refuses to stop a train whose computer never started, and stops one that has stopped', async () => {
    const t = trainSetup();
    expect(() => {
      t.sim.stopTrain('A');
    }).toThrow(/no computer/);
    t.start('A', AT_S1);
    t.sim.stopTrain('A');
    await kit.settle();
    expect(() => {
      t.sim.stopTrain('A');
    }).not.toThrow();
  });
});

describe('options', () => {
  it.each([
    ['cycleMs', { cycleMs: 0 }],
    ['renewMs', { renewMs: 1.5 }],
    ['marginMs', { marginMs: -1 }],
    ['holdMs', { holdMs: Number.NaN }],
  ])('throws when %s is out of range', (_, bad) => {
    const t = trainSetup();
    // Never told anything: the computer is built, not spawned.
    const base = {
      layout: t.layout,
      train: 'A',
      cab: t.sim.field as unknown as ActorRef<CabCommand>,
      radio: t.sim.field as unknown as ActorRef<RadioCommand>,
      areas: { dj: t.area },
    };
    expect(() => trainComputer(base)).not.toThrow();
    expect(() => trainComputer({ ...base, ...bad })).toThrow(RangeError);
    expect(() => trainComputer({ ...base, areas: {} })).toThrow(/no ref for area dj/);
    expect(DEFAULT_MARGIN_MS).toBe(5_000);
  });

  it.each([
    ['train', { train: { renewMs: 0 } }, /renewMs/],
    ['radio', { radio: { latencyMs: -1 } }, /latencyMs/],
  ])(
    "throws from createSim for a %s's options out of range, spawning nothing",
    (_, bad, message) => {
      const persistence = inMemoryPersistence();
      const make = () =>
        createSim({
          layout: builtIn('double-junction'),
          system: kit.system,
          scheduler: kit.scheduler,
          random: seededRandom(1),
          persistence,
          ...bad,
        });
      expect(make).toThrow(message);
      // Nothing was spawned, so a good sim can take the same names.
      expect(() =>
        createSim({
          ...{ layout: builtIn('double-junction') },
          system: kit.system,
          scheduler: kit.scheduler,
          random: seededRandom(1),
          persistence,
        }),
      ).not.toThrow();
    },
  );
});
