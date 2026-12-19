// Movement authority in the area (decision 0011): registering at a berth, extending through each
// route that clears, shortening, acknowledgement and refusal, release held by live authority, the
// deadline on the area's clock, a restart, trainStopped and trainLeft. The radio is driven by hand
// here: a test sends each report straight to the area, as a train's computer would, from the cab's
// odometry, and a recorder stands in for the radio. Every run ends with no incident in the plant,
// and with no two trains ever holding authority to one signal, checked after every event.
import { actor, type ActorRef } from '@kylewillett/troupe';
import { inMemoryPersistence, type Persistence } from '@kylewillett/troupe/persistence';
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  CabAuthority,
  FieldCommand,
  RadioDownlink,
  RadioUplink,
  TrainHead,
} from '../../src/field/index.js';
import { areaModel, interlocking, sharedEnds } from '../../src/interlocking/index.js';
import type { Layout } from '../../src/layout/index.js';
import { builtIn, train } from '../plant/helpers.js';
import { unsafeOnPurpose } from '../setup/every-plant.js';
import { journalOf, plants, simSetup, type SimSetupOptions } from './helpers.js';

let kit: TestKit;
/** Every journal a test wrote, to check after it. */
let journals: { persistence: Persistence; layout: Layout; area: string }[];

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
  plants.length = 0;
  journals = [];
});

afterEach(async () => {
  for (const plant of plants) {
    expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
  }
  // No two trains ever hold authority to one signal, after any event.
  for (const { persistence, layout, area } of journals) {
    const model = areaModel(layout, area);
    let state = model.initial;
    for (const [i, event] of (await journalOf(persistence, layout, area)).entries()) {
      state = model.onEvent(state, event);
      expect(sharedEnds(state), `after event ${String(i)}, ${event.type}`).toEqual([]);
    }
  }
  await kit.shutdown();
});

const LAYOUT = 'double-junction';
const AREA = 'dj';
/** Train A on T1, 50 m short of S1, facing it: at S1's berth. */
const AT_S1: TrainHead = { section: 'T1', offset: 350, direction: 'up' };

/**
 * A sim on the double junction with a log of what's persisted and what the radio hears, in order,
 * and a train's side of the radio by hand.
 */
function authoritySetup(options: SimSetupOptions['interlocking'] = {}) {
  const log: string[] = [];
  const memory = inMemoryPersistence({ clock: () => kit.scheduler.now() });
  const persistence: Persistence = {
    ...memory,
    journal: {
      read: (...args) => memory.journal.read(...args),
      readByTag: (...args) => memory.journal.readByTag(...args),
      async append(id, seq, events) {
        await memory.journal.append(id, seq, events);
        for (const e of events) log.push(`persisted ${(e.event as { type: string }).type}`);
      },
    },
  };
  const layout = builtIn(LAYOUT);
  const t = simSetup(kit, layout, { persistence, interlocking: options });
  journals.push({ persistence, layout, area: AREA });

  const heard = new Map<string, RadioDownlink[]>();
  const radio = (id: string): ActorRef<RadioDownlink> =>
    kit.system.spawn(
      actor<RadioDownlink, null>({
        initial: null,
        receive(state, msg) {
          heard.set(id, [...(heard.get(id) ?? []), msg]);
          log.push(
            msg.type === 'authority'
              ? `heard ${id} authority ${String(msg.version)}`
              : msg.type === 'emergencyStop'
                ? `heard ${id} emergencyStop ${String(msg.version)}`
                : `heard ${id} noAuthority ${msg.why}`,
          );
          return state;
        },
      }),
      `radio-${id}`,
    );
  const radios = new Map<string, ActorRef<RadioDownlink>>();
  let seq = 0;

  /** The last authority a train heard, or null. */
  const lastAuthority = (id: string) =>
    (heard.get(id) ?? []).findLast(
      (m): m is Extract<RadioDownlink, { type: 'authority' }> => m.type === 'authority',
    ) ?? null;

  /** Where the plant has a train now. */
  const odometry = (id: string) => {
    const read = t.plant.cab.read(id);
    if (read.type !== 'odometry') throw new Error(`Train ${id} has gone`);
    return read;
  };

  const report = async (
    id: string,
    overrides: Partial<RadioUplink> = {},
  ): Promise<RadioDownlink> => {
    let ref = radios.get(id);
    if (ref === undefined) {
      ref = radio(id);
      radios.set(id, ref);
    }
    const now = t.plant.cab.read(id);
    seq += 1;
    const message: RadioUplink = {
      type: 'report',
      train: id,
      seq,
      sentAt: kit.scheduler.now(),
      head: now.type === 'odometry' ? now.head : AT_S1,
      speed: now.type === 'odometry' ? now.speed : 0,
      length: 50,
      holds: lastAuthority(id)?.version ?? 0,
      replyTo: ref,
      ...overrides,
    };
    t.area.tell(message);
    await kit.settle();
    const answer = heard.get(id)?.at(-1);
    if (answer?.inReplyTo !== seq) throw new Error(`No answer to report ${String(seq)}`);
    return answer;
  };

  /**
   * Drives a cab train at `speed` until its head passes `until`, then brakes it to a stand, and
   * holds it there until `ms`, working its cab every 500 ms and reporting every 5 s, as its
   * computer would.
   */
  const run = async (
    id: string,
    speed: number,
    until: { section: string; offset: number } | null,
    display: CabAuthority,
    ms: number,
    reporting = true,
  ) => {
    let braking = false;
    let lastReport = kit.scheduler.now();
    while (kit.scheduler.now() < ms) {
      const at = t.plant.cab.read(id);
      if (at.type === 'gone') break;
      if (until !== null && at.head.section === until.section && at.head.offset >= until.offset) {
        braking = true;
      }
      t.plant.cab.command({
        type: 'drive',
        basedOn: kit.scheduler.now(),
        train: id,
        targetSpeed: braking ? 0 : speed,
        authority: display,
      });
      if (reporting && kit.scheduler.now() - lastReport >= 5_000) {
        lastReport = kit.scheduler.now();
        await report(id);
      }
      await t.to(Math.min(ms, kit.scheduler.now() + 500));
    }
  };

  const place = (id: string, head: TrainHead = AT_S1, speed = 0) => {
    t.plant.placeTrain(train(id, head, { driver: 'cab', speed }));
  };

  const phase = async (route: string) => (await t.status()).routes[route]?.phase;

  return { ...t, log, heard, report, run, place, odometry, lastAuthority, phase };
}

const toS4: CabAuthority = { end: { signal: 'S4' } };

describe('registering', () => {
  it('registers a train standing at a berth, with authority to the signal ahead', async () => {
    const t = authoritySetup();
    t.place('A');
    await t.to(1_000);
    const answer = await t.report('A');
    expect(answer).toEqual({
      type: 'authority',
      area: AREA,
      inReplyTo: 1,
      version: 1,
      steps: [{ section: 'T1', direction: 'up' }],
      end: { signal: 'S1' },
      ttlMs: 60_000,
    });
    expect(await t.decisions()).toEqual([{ type: 'trainRegistered', train: 'A', berth: 'S1' }]);
    expect((await t.status()).trains.A).toMatchObject({ version: 1, end: { signal: 'S1' } });
    // Reporting again renews it, and registers nothing more.
    expect(await t.report('A')).toMatchObject({ type: 'authority', version: 1, inReplyTo: 2 });
    expect(await t.decisions()).toHaveLength(1);
  });

  it("doesn't register a train facing away, away from a berth, or on track not known occupied", async () => {
    const t = authoritySetup();
    t.place('A', { section: 'T1', offset: 100, direction: 'down' });
    await t.to(1_000);
    // Facing away from S1, in T1.
    expect(await t.report('A')).toMatchObject({ type: 'noAuthority', why: 'unregistered' });
    // Its head said to be in T2, which no signal of the area has behind it.
    expect(
      await t.report('A', { head: { section: 'T2', offset: 50, direction: 'up' } }),
    ).toMatchObject({ type: 'noAuthority', why: 'unregistered' });
    // Said to be at S2's berth, T4, which the area knows is clear.
    expect(
      await t.report('A', { head: { section: 'T4', offset: 250, direction: 'up' } }),
    ).toMatchObject({ type: 'noAuthority', why: 'unregistered' });
    // Its fresh reports put it on T2 and T4, which read clear, so the area suspects them on its
    // word (T8's hunt). That word is no proof it's there to register.
    const decisions = await t.decisions();
    expect(decisions.filter((d) => d.type === 'trainRegistered')).toEqual([]);
    expect(decisions.filter((d) => d.type === 'sectionSuspect')).toEqual(
      expect.arrayContaining([
        { type: 'sectionSuspect', section: 'T2', why: 'report', train: 'A' },
        { type: 'sectionSuspect', section: 'T4', why: 'report', train: 'A' },
      ]),
    );
  });

  it('refuses a second train at a berth another train holds authority over', async () => {
    const t = authoritySetup();
    t.place('A');
    t.place('B', { section: 'T1', offset: 200, direction: 'up' });
    unsafeOnPurpose(t.plant, 'two trains stand on T1, the berth, to test the second is refused');
    await t.to(1_000);
    expect(await t.report('A')).toMatchObject({ type: 'authority', end: { signal: 'S1' } });
    expect(await t.report('B')).toMatchObject({ type: 'noAuthority', why: 'unregistered' });
    // A's authority over S1-S4 covers T9, S4's berth, so a train there can't register at S4 either.
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(8_000);
    expect(t.lastAuthority('A')).toMatchObject({ end: { signal: 'S4' } });
    expect(
      await t.report('B', { head: { section: 'T9', offset: 100, direction: 'up' } }),
    ).toMatchObject({ type: 'noAuthority' });
  });
});

describe('extending', () => {
  it('extends the authority to the end of a route that clears, journaled before the train hears', async () => {
    const t = authoritySetup();
    t.place('A');
    await t.to(1_000);
    // Registered at S1, it holds no overlap past it (T8).
    expect(await t.report('A')).not.toHaveProperty('overlap');
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(8_000);

    expect(t.lastAuthority('A')).toEqual({
      type: 'authority',
      area: AREA,
      inReplyTo: 1,
      version: 2,
      steps: ['T1', 'T2', 'T3', 'T9'].map((section) => ({ section, direction: 'up' })),
      end: { signal: 'S4' },
      ttlMs: 60_000,
      // S1-S4's overlap is locked past S4.
      overlap: true,
    });
    expect((await t.decisions()).slice(1)).toEqual([
      { type: 'routeSet', route: 'S1-S4', setting: 1 },
      { type: 'signalCleared', route: 'S1-S4', setting: 1 },
      {
        type: 'authorityGranted',
        train: 'A',
        version: 2,
        routes: [{ route: 'S1-S4', setting: 1 }],
        end: { signal: 'S4' },
      },
    ]);
    const persisted = t.log.indexOf('persisted authorityGranted');
    expect(persisted).toBeGreaterThan(-1);
    expect(persisted).toBeLessThan(t.log.indexOf('heard A authority 2'));
    // Granted in the same append as the signal cleared.
    expect(t.log[persisted - 1]).toBe('persisted signalCleared');
  });

  it('extends through every route already cleared, and the train runs off the edge and leaves', async () => {
    const t = authoritySetup();
    t.place('A');
    await t.to(1_000);
    expect(await t.set('S4-J15')).toEqual({ ok: true });
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(8_000);
    // Registered after both cleared: extended through both at once, to the end of the track.
    expect(await t.report('A')).toMatchObject({ version: 2, end: { joint: 'J15' } });
    expect((await t.decisions()).slice(-2)).toEqual([
      { type: 'trainRegistered', train: 'A', berth: 'S1' },
      {
        type: 'authorityGranted',
        train: 'A',
        version: 2,
        routes: [
          { route: 'S1-S4', setting: 1 },
          { route: 'S4-J15', setting: 1 },
        ],
        end: { joint: 'J15' },
      },
    ]);
    await t.run('A', 15, null, { end: { joint: 'J15' } }, 200_000);
    expect(t.entries('trainGone')).toMatchObject([{ train: 'A', joint: 'J15' }]);
    await t.to(kit.scheduler.now() + 2_000);
    const decisions = await t.decisions();
    expect(decisions.at(-1)).toEqual({ type: 'trainLeft', train: 'A' });
    expect((await t.status()).trains).toEqual({});
    expect(
      await t.report('A', { head: { section: 'T10', offset: 400, direction: 'up' } }),
    ).toMatchObject({ type: 'noAuthority', why: 'left' });
  });

  it('never gives two trains authority to one signal', async () => {
    const t = authoritySetup();
    // A at S3's berth, B at S5's: S3-S6 and S5-S6 both end at S6.
    t.place('A', { section: 'T11', offset: 250, direction: 'down' });
    t.place('B', { section: 'T6', offset: 350, direction: 'down' });
    await t.to(1_000);
    expect(await t.report('A')).toMatchObject({ end: { signal: 'S3' } });
    expect(await t.report('B')).toMatchObject({ end: { signal: 'S5' } });
    expect(await t.set('S3-S6')).toEqual({ ok: true });
    expect(await t.set('S5-S6')).toMatchObject({ ok: false });
    await t.to(8_000);
    expect(t.lastAuthority('A')).toMatchObject({ end: { signal: 'S6' } });
    expect(t.lastAuthority('B')).toMatchObject({ end: { signal: 'S5' } });
  });
});

describe('shortening', () => {
  /** A registered at S1, granted S1-S4, standing; the area renewing it on reports. */
  async function granted(options: SimSetupOptions['interlocking'] = {}) {
    const t = authoritySetup({ approachReleaseMs: 10_000, ...options });
    t.place('A');
    await t.to(1_000);
    await t.report('A');
    await t.set('S1-S4');
    await t.to(8_000);
    expect(t.lastAuthority('A')).toMatchObject({ version: 2, end: { signal: 'S4' } });
    return t;
  }

  it('shortens the authority through a cancelled route, which releases once it is acknowledged', async () => {
    const t = await granted();
    expect(await t.cancel('S1-S4')).toEqual({ ok: true });
    // Told at once, without waiting for its next report.
    expect(t.lastAuthority('A')).toMatchObject({
      version: 3,
      inReplyTo: 1,
      steps: [{ section: 'T1', direction: 'up' }],
      end: { signal: 'S1' },
    });
    expect((await t.decisions()).slice(-2)).toEqual([
      { type: 'routeCancelled', route: 'S1-S4', setting: 1, approachLocked: true },
      { type: 'authorityShortened', train: 'A', version: 3, end: { signal: 'S1' } },
    ]);
    // Past approach locking's own time, the route is held while the train may still run on the
    // authority it replaced: its reports renew it, but don't say it holds the shortening.
    for (let at = 10_000; at <= 35_000; at += 5_000) {
      await t.to(at);
      await t.report('A', { holds: 2 });
    }
    expect(await t.phase('S1-S4')).toBe('approachLocked');
    // It holds the shortened authority: the route releases at once.
    await t.report('A', { holds: 3 });
    expect((await t.decisions()).slice(-2)).toEqual([
      { type: 'authorityAcknowledged', train: 'A', version: 3 },
      { type: 'routeReleased', route: 'S1-S4', setting: 1 },
    ]);
    expect(await t.phase('S1-S4')).toBe('unset');
  });

  it("holds a cancelled route until the authority's deadline passes on the area's clock", async () => {
    const t = await granted();
    // The train's last report: its deadline on the area's clock is ttlMs from the answer.
    await t.to(10_000);
    await t.report('A', { holds: 2 });
    const renewed = kit.scheduler.now();
    expect(await t.cancel('S1-S4')).toEqual({ ok: true });
    // The radio goes quiet. Approach locking runs out at 15 s, but the route is held.
    await t.to(renewed + 60_000 - 100);
    expect(await t.phase('S1-S4')).toBe('approachLocked');
    expect((await t.decisions()).map((e) => e.type)).not.toContain('authorityLapsed');
    await t.to(renewed + 60_000 + 100);
    expect(await t.phase('S1-S4')).toBe('unset');
    expect((await t.decisions()).slice(-2)).toEqual([
      { type: 'authorityLapsed', train: 'A', version: 3 },
      { type: 'routeReleased', route: 'S1-S4', setting: 1 },
    ]);
    // Reporting again from anywhere but a berth, it hears why. From its berth, it registers again.
    expect(
      await t.report('A', { holds: 2, head: { section: 'T2', offset: 10, direction: 'up' } }),
    ).toMatchObject({ type: 'noAuthority', why: 'lapsed' });
    expect(await t.report('A', { holds: 2 })).toMatchObject({
      type: 'authority',
      version: 4,
      end: { signal: 'S1' },
    });
  });

  it('keeps a route whose shortening the train refused until the train has run through it', async () => {
    const t = authoritySetup({ approachReleaseMs: 10_000 });
    t.place('A', { section: 'T1', offset: 100, direction: 'up' });
    await t.to(1_000);
    await t.report('A');
    await t.set('S1-S4');
    await t.to(8_000);
    // Running at 15 m/s toward S1, 112 m to stop: by T1's last 100 m it can't stop short of S1.
    await t.run('A', 15, { section: 'T9', offset: 120 }, toS4, 30_000);
    expect(t.odometry('A').head).toMatchObject({ section: 'T1' });
    expect(t.odometry('A').head.offset).toBeGreaterThan(300);
    expect(await t.cancel('S1-S4')).toEqual({ ok: true });
    expect(t.lastAuthority('A')).toMatchObject({ version: 3, end: { signal: 'S1' } });
    expect(await t.report('A', { holds: 2, refused: 3 })).toMatchObject({
      version: 4,
      end: { signal: 'S4' },
    });
    expect((await t.decisions()).at(-1)).toEqual({
      type: 'shorteningRefused',
      train: 'A',
      version: 3,
    });
    // It runs through: the route releases behind it, section by section, never all at once, though
    // approach locking runs out on the way.
    await t.run('A', 15, { section: 'T9', offset: 120 }, toS4, 90_000);
    const decisions = await t.decisions();
    const after = decisions.slice(decisions.findIndex((e) => e.type === 'shorteningRefused'));
    expect(
      after.filter((e) => e.type === 'sectionReleased').map((e) => 'section' in e && e.section),
    ).toEqual(['T2', 'T3']);
    expect(t.odometry('A').head.section).toBe('T9');
    expect(await t.phase('S1-S4')).toBe('approachLocked');
    expect((await t.status()).sections.T9?.lockedBy).toEqual(['S1-S4']);
  });
});

describe('restarting', () => {
  it('counts every authority it granted as live for ttlMs from the restart', async () => {
    const t = authoritySetup({ approachReleaseMs: 10_000 });
    t.place('A');
    await t.to(1_000);
    await t.report('A');
    await t.set('S1-S4');
    await t.to(8_000);
    await t.cancel('S1-S4');
    // The radio goes quiet after the cancel. Without a restart the deadline would be 61 s.
    await t.to(30_000);
    t.sim.restartArea(AREA);
    await kit.settle();
    const restarted = kit.scheduler.now();
    await t.to(restarted + 60_000 - 500);
    expect(await t.phase('S1-S4')).toBe('approachLocked');
    expect((await t.status()).trains.A).toMatchObject({ version: 3 });
    await t.to(restarted + 60_000 + 500);
    expect(await t.phase('S1-S4')).toBe('unset');
    expect((await t.decisions()).slice(-2)).toEqual([
      { type: 'authorityLapsed', train: 'A', version: 3 },
      { type: 'routeReleased', route: 'S1-S4', setting: 1 },
    ]);
  });
});

describe('stopping', () => {
  it("releases a route's overlap at once when its train reports standing in its last section", async () => {
    const t = authoritySetup();
    t.place('A');
    await t.to(1_000);
    await t.report('A');
    await t.set('S1-S4');
    await t.to(8_000);
    await t.run('A', 15, { section: 'T9', offset: 150 }, toS4, 70_000);
    expect(t.odometry('A')).toMatchObject({ speed: 0, head: { section: 'T9' } });
    // Standing since well before, but the run's reports at 5 s intervals released it: check the
    // overlap went on a report, long before overlapReleaseMs from T9's occupation.
    const stamped = await t.stamped();
    const stopped = stamped.find((s) => s.event.type === 'trainStopped');
    expect(stopped?.event).toEqual({
      type: 'trainStopped',
      train: 'A',
      route: 'S1-S4',
      setting: 1,
    });
    const next = stamped[stamped.findIndex((s) => s === stopped) + 1];
    expect(next?.event).toEqual({ type: 'overlapReleased', route: 'S1-S4', setting: 1 });
    const occupiedT9 = stamped.find(
      (s) =>
        s.event.type === 'indicated' &&
        s.event.values.some((v) => v.id === 'T9' && v.kind === 'section' && v.occupied),
    );
    expect((stopped?.at ?? Infinity) - (occupiedT9?.at ?? 0)).toBeLessThan(30_000);
    expect((await t.status()).sections.T10?.lockedBy).toEqual([]);
  });

  it("doesn't release the overlap for a train still moving, or standing elsewhere", async () => {
    const t = authoritySetup({ overlapReleaseMs: 120_000 });
    t.place('A');
    await t.to(1_000);
    await t.report('A');
    await t.set('S1-S4');
    await t.to(8_000);
    await t.run('A', 15, { section: 'T9', offset: 150 }, toS4, 58_000, false);
    expect((await t.decisions()).map((e) => e.type)).not.toContain('trainStopped');
    // Said to be moving, in the last section: nothing.
    await t.report('A', { speed: 1 });
    // Said to be standing in T3, which isn't the route's last section: nothing.
    await t.report('A', { head: { section: 'T3', offset: 50, direction: 'up' } });
    expect((await t.decisions()).map((e) => e.type)).not.toContain('trainStopped');
    await t.report('A');
    expect((await t.decisions()).map((e) => e.type)).toContain('trainStopped');
  });

  it('releases a route for a train registered again at its exit, standing in its last section', async () => {
    const t = authoritySetup({ overlapReleaseMs: 10_000 });
    t.place('A');
    await t.to(1_000);
    await t.report('A');
    await t.set('S1-S4');
    await t.to(8_000);
    // The radio goes quiet as A sets off: it stops in T9, the overlap goes on its timer, and A's
    // authority lapses with the route still holding T9.
    await t.run('A', 15, { section: 'T9', offset: 150 }, toS4, 80_000, false);
    expect(t.odometry('A')).toMatchObject({ speed: 0, head: { section: 'T9' } });
    expect((await t.decisions()).map((e) => e.type)).toContain('authorityLapsed');
    expect(await t.phase('S1-S4')).toBe('releasing');
    expect((await t.status()).sections.T9?.lockedBy).toEqual(['S1-S4']);
    // Back on the radio, A registers at S4's berth with no route in its authority, and standing
    // there lets the route go.
    expect(await t.report('A')).toMatchObject({ end: { signal: 'S4' } });
    expect((await t.decisions()).slice(-3)).toEqual([
      { type: 'trainRegistered', train: 'A', berth: 'S4' },
      { type: 'trainStopped', train: 'A', route: 'S1-S4', setting: 1 },
      { type: 'routeReleased', route: 'S1-S4', setting: 1 },
    ]);
    expect(await t.phase('S1-S4')).toBe('unset');
  });

  it('releases an approach-locked route at once for the only train in its approach, standing', async () => {
    const t = authoritySetup();
    t.place('A');
    await t.to(1_000);
    await t.set('S1-S2');
    await t.to(2_000);
    // A hasn't registered, so has no authority: the route is approach locked for it as for a train
    // driven by sight.
    expect(await t.cancel('S1-S2')).toEqual({ ok: true });
    expect(await t.phase('S1-S2')).toBe('approachLocked');
    expect(await t.report('A')).toMatchObject({ end: { signal: 'S1' } });
    expect((await t.decisions()).slice(-3)).toEqual([
      { type: 'trainRegistered', train: 'A', berth: 'S1' },
      { type: 'trainStopped', train: 'A', route: 'S1-S2', setting: 1 },
      { type: 'routeReleased', route: 'S1-S2', setting: 1 },
    ]);
  });

  it('keeps an approach-locked route for its timer while anything else is in its approach', async () => {
    const t = authoritySetup();
    // At S2's berth: S2-J6's approach is T4, then T3.
    t.place('A', { section: 'T4', offset: 250, direction: 'up' });
    await t.to(1_000);
    await t.set('S2-J6');
    await t.to(2_000);
    await t.cancel('S2-J6');
    expect(await t.phase('S2-J6')).toBe('approachLocked');
    // Something in T3, behind A and more than its 50 m from its head: it may be a train that saw
    // the signal clear.
    t.plant.occupyByHand('T3', true);
    await t.to(3_000);
    expect(await t.report('A')).toMatchObject({ end: { signal: 'S2' } });
    expect(await t.phase('S2-J6')).toBe('approachLocked');
    // A train long enough to reach back into T3 covers it.
    await t.report('A', { length: 300 });
    expect(await t.phase('S2-J6')).toBe('unset');
    t.plant.occupyByHand('T3', false);
  });
});

describe('an emergency stop (milestone 5, T6; decision 0025)', () => {
  /** A granted S1-S4, its authority over T1, T2, T3 and T9, at 8 s. */
  const granted = async () => {
    const t = authoritySetup();
    t.place('A');
    await t.to(1_000);
    await t.report('A');
    expect(await t.set('S1-S4')).toEqual({ ok: true });
    await t.to(8_000);
    expect(t.lastAuthority('A')?.version).toBe(2);
    return t;
  };
  const stops = async (t: Awaited<ReturnType<typeof granted>>) =>
    (await t.decisions()).filter((e) => e.type === 'emergencyStopped');

  it('judges how far a train may have run from when its report was sent, not when it came', async () => {
    const t = await granted();
    // A report that waited 40 s in a buffer, as through a failover, of A at 20 m/s short of T2.
    const old = { head: AT_S1, speed: 20, sentAt: kit.scheduler.now() - 40_000 };
    expect((await t.report('A', old)).type).toBe('authority');
    // Something stands in T3, 150 m ahead of where A was: A may be in T3 itself by now.
    t.place('B', { section: 'T3', offset: 50, direction: 'up' });
    await t.to(10_000);
    expect(await stops(t)).toEqual([]);
    // Sent just now, T3 is beyond where A could have got to: it stops.
    const fresh = await t.report('A', { ...old, sentAt: kit.scheduler.now() });
    expect(fresh).toMatchObject({ type: 'emergencyStop', version: 3 });
    expect(await stops(t)).toMatchObject([
      { train: 'A', cause: { section: 'T3', why: 'occupied' } },
    ]);
  });

  it('tells the train its stop before writing it, and again once written (T8)', async () => {
    // The hunt's seed 762 of heavy: the answer to the stop's write was lost, and the area waited
    // the 10 s of its journal's timeout as the train ran on. A stop is safe whether or not it's
    // written: nothing that lets a train move goes before its write.
    const t = await granted();
    t.log.length = 0;
    t.place('B', { section: 'T3', offset: 50, direction: 'up' });
    await t.to(9_000);
    expect(t.log.filter((l) => l.includes('mergency') || l.includes(' A '))).toEqual([
      'heard A emergencyStop 3',
      'persisted emergencyStopped',
      'heard A emergencyStop 3',
    ]);
  });

  it("takes a report as sent no later than it came, whatever the train's clock says", async () => {
    const t = await granted();
    // A at 20 m/s, 20 m short of T2, by a clock a minute fast.
    const fast = {
      head: { ...AT_S1, offset: 380 },
      speed: 20,
      sentAt: kit.scheduler.now() + 60_000,
    };
    expect((await t.report('A', fast)).type).toBe('authority');
    // T2 going occupied may be A's own head, come into it.
    t.place('B', { section: 'T2', offset: 50, direction: 'up' });
    await t.to(9_000);
    expect(await stops(t)).toEqual([]);
  });
});

describe('ttlMs', () => {
  const options = (ttlMs: number, slowestBraking?: number) => ({
    layout: builtIn(LAYOUT),
    area: AREA,
    field: kit.probe<FieldCommand>(`field-${String(ttlMs)}-${String(slowestBraking)}`).ref,
    persistence: inMemoryPersistence(),
    ttlMs,
    ...(slowestBraking === undefined ? {} : { slowestBraking }),
  });

  it('throws when it is passed in shorter than a train takes to stop from line speed', () => {
    // 20 m/s braking at 0.5 m/s² takes 40 s to stop.
    expect(() => interlocking(options(40_000))).toThrow(
      /ttlMs must be longer than a train braking at 0.5 m\/s² takes to stop from line speed, 20 m\/s: 40000 ms, got 40000/,
    );
    expect(() => interlocking(options(40_001))).not.toThrow();
    expect(() => interlocking(options(25_000, 1))).not.toThrow();
    expect(() => interlocking(options(15_000, 1))).toThrow(/ttlMs must be longer/);
    expect(() => interlocking(options(60_000, 0))).toThrow(/slowestBraking must be a positive/);
    expect(() => interlocking(options(60_000, Number.NaN))).toThrow(/slowestBraking/);
    expect(() => interlocking(options(0))).toThrow(/ttlMs must be a positive whole number/);
  });
});
