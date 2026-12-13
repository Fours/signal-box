// Working the railway by hand through the live run, as the panel does (milestone 3, T5): routes set,
// refused and cancelled with the dispatcher off; the dispatcher, on, cancelling a route set for no
// train, and the log telling what it refuses and cancels once, though it says so on every poll;
// and a cancelled route approach locked, from the area's journal.
import { silentLogger, type Logger } from '@kylewillett/troupe';
import { describe, expect, it } from 'vitest';
import { DISPATCHER_LOG } from '../../src/dispatcher/index.js';
import { DEFAULT_APPROACH_RELEASE_MS } from '../../src/interlocking/index.js';
import { REPEAT_MS } from '../../src/worker/live-run.js';
import type { Command, LogEntry } from '../../src/worker/index.js';
import { liveSetup } from './helpers.js';

type Setup = ReturnType<typeof liveSetup>;

const send = (s: Setup, command: Command): void => {
  s.run.receive({ type: 'command', command });
};

/** The log's lines of one kind. */
const lines = <K extends LogEntry['kind']>(s: Setup, kind: K) =>
  s.log().filter((e): e is Extract<LogEntry, { kind: K }> => e.kind === kind);

describe('working the railway by hand', () => {
  it('sets a route, refuses one that conflicts, and sets it once the first is cancelled', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 16 });
    send(s, { type: 'dispatcher', on: false });
    await s.paceUntil(10_000, [16]);
    send(s, { type: 'setRoute', route: 'L_S1-L_S3' });
    await s.paceUntil(30_000, [16]);
    expect(s.lastView().routes['L_S1-L_S3']?.phase).toBe('cleared');
    expect(s.lastView().signals['L_S1']?.lamp).toBe('proceed');

    send(s, { type: 'setRoute', route: 'L_S2-L_S4' });
    await s.paceUntil(35_000, [16]);
    send(s, { type: 'cancelRoute', route: 'L_S1-L_S3' });
    await s.paceUntil(40_000, [16]);
    send(s, { type: 'setRoute', route: 'L_S2-L_S4' });
    await s.paceUntil(60_000, [16]);
    expect(s.lastView().routes['L_S1-L_S3']?.phase).toBe('unset');
    expect(s.lastView().routes['L_S2-L_S4']?.phase).toBe('cleared');

    expect(
      lines(s, 'route').map(({ request, route, reply }) => ({ request, route, reply })),
    ).toEqual([
      { request: 'setRoute', route: 'L_S1-L_S3', reply: { ok: true } },
      {
        request: 'setRoute',
        route: 'L_S2-L_S4',
        reply: { ok: false, refusal: { reason: 'conflict', with: 'L_S1-L_S3' } },
      },
      { request: 'cancelRoute', route: 'L_S1-L_S3', reply: { ok: true } },
      { request: 'setRoute', route: 'L_S2-L_S4', reply: { ok: true } },
    ]);
    // With the dispatcher off, it cancels nothing.
    expect(lines(s, 'dispatcherCancelled')).toEqual([]);
  });

  it('logs a route cancelled in front of a train as approach locked', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 16 });
    // The dispatcher sets 1T01's route on from J2 while it runs up to it, and the visitor cancels
    // it in front of the train, which has seen the signal clear.
    const approaching = () => {
      const view = s.lastView();
      const head = view.trains.find((t) => t.headcode === '1T01')?.sections.at(-1);
      return view.signals['J_S2']?.lamp === 'proceed' && (head === 'J_T2' || head === 'J_T3');
    };
    await s.paceUntil(5_000, [16]);
    while (!approaching()) await s.pace(16);
    send(s, { type: 'dispatcher', on: false });
    send(s, { type: 'cancelRoute', route: 'J_S2-L_S7' });
    await s.paceUntil(s.virtual() + 5_000, [16]);
    const cancelled = lines(s, 'route').find((e) => e.request === 'cancelRoute');
    expect(cancelled?.reply).toEqual({ ok: true });
    const locked = lines(s, 'approachLocked');
    expect(locked).toEqual([
      expect.objectContaining({ route: 'J_S2-L_S7', ms: DEFAULT_APPROACH_RELEASE_MS }),
    ]);
    // At the time the area journaled it, just before its reply reached the worker.
    expect(Math.abs((locked[0]?.at ?? Infinity) - (cancelled?.at ?? 0))).toBeLessThan(1_000);
  });
});

describe('the dispatcher beside the signaller', () => {
  it('cancels a route the visitor sets for no train, and the log says so', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 16 });
    await s.paceUntil(10_000, [16]);
    send(s, { type: 'setRoute', route: 'L_S1-L_S3' });
    await s.paceUntil(20_000, [16]);
    const set = lines(s, 'route')[0];
    expect(set).toMatchObject({ route: 'L_S1-L_S3', reply: { ok: true } });
    const cancelled = lines(s, 'dispatcherCancelled');
    expect(cancelled.map((e) => e.route)).toEqual(['L_S1-L_S3']);
    // Within a poll or two of the route clearing.
    expect((cancelled[0]?.at ?? Infinity) - (set?.at ?? 0)).toBeLessThan(3_000);
  });

  it('leaves the boundary routes trains cross to their areas', { timeout: 60_000 }, async () => {
    // Each is left releasing behind the train, waiting on its overlap's timer, until the area
    // releases it: nothing to cancel, and nothing for the log to say (milestone 3, open question
    // 10). On seed 1, 1T01 crosses at J2, L3 and L6 in the first eight minutes.
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 16 });
    await s.paceUntil(500_000, [250]);
    const crossed = s
      .views()
      .flatMap((v) => Object.entries(v.routes).filter(([, r]) => r.phase === 'releasing'))
      .map(([route]) => route);
    for (const route of ['J_S2-L_S7', 'L_S3-T_S7', 'L_S6-J_S10']) expect(crossed).toContain(route);
    expect(lines(s, 'dispatcherCancelled')).toEqual([]);
    expect(lines(s, 'approachLocked')).toEqual([]);
    expect(s.lastView().incidents).toEqual([]);
  });

  it('tells each refusal once while the dispatcher keeps asking', { timeout: 60_000 }, async () => {
    const said: string[] = [];
    const logger: Logger = {
      ...silentLogger,
      debug(msg, fields) {
        if (msg === DISPATCHER_LOG.refused) said.push(JSON.stringify(fields?.route));
      },
    };
    const s = liveSetup({ logger });
    s.run.start({ seed: 1, speed: 16 });
    await s.paceUntil(10_000, [16]);
    // Held set, it holds 2W00 behind it, and the dispatcher keeps being refused.
    send(s, { type: 'dispatcher', on: false });
    send(s, { type: 'setRoute', route: 'L_S1-L_S3' });
    await s.paceUntil(20_000, [250]);
    send(s, { type: 'dispatcher', on: true });
    await s.paceUntil(300_000, [250]);

    const refused = lines(s, 'dispatcherRefused');
    expect(refused.length).toBeGreaterThan(0);
    expect(said.length).toBeGreaterThan(refused.length);
    expect(refused[0]?.refusal).not.toBeNull();
    // No line is told again until it has gone unsaid for REPEAT_MS.
    const key = (e: (typeof refused)[number]) =>
      `${e.working} ${e.route} ${JSON.stringify(e.refusal)}`;
    for (const [i, e] of refused.entries()) {
      const before = refused.slice(0, i).filter((x) => key(x) === key(e));
      for (const x of before) expect(e.at - x.at).toBeGreaterThanOrEqual(REPEAT_MS);
    }
  });
});
