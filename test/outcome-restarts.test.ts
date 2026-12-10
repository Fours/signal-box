// The milestone's outcome, restarted: the outcome's script on the double junction, run once with
// no restart, then once more for each event of that run's journal, restarting the area on the
// same journal right after that event is persisted. Every run must end as the first did, with no
// incident, and every restart must send every signal to danger and clear none until the field's
// first full report reaches the new run (decisions 0009 and 0010).
import type { SystemEvent } from '@kylewillett/troupe';
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { expect, it } from 'vitest';
import type { FieldMsg, FieldReport } from '../src/field/index.js';
import type { RouteReply } from '../src/interlocking/index.js';
import { simSetup } from './interlocking/helpers.js';
import { train } from './plant/helpers.js';

interface Outcome {
  readonly events: number;
  readonly restarts: number;
  readonly trainGone: unknown;
  readonly routes: Record<string, string>;
  readonly s1s4: readonly string[];
  readonly incidents: readonly unknown[];
  readonly lamps: Record<string, string>;
}

/**
 * Runs the outcome's script, restarting the area once, right after the journal's event `restartAt`
 * is persisted (none for 0). Checks every start of the area as it goes.
 */
async function outcome(kit: TestKit, restartAt: number): Promise<Outcome> {
  const t = simSetup(kit);
  const areaPath = t.area.path;
  const fieldPath = t.sim.field.path;
  let restarted = false;
  let restarts = 0;
  // From each start of the area until its first full report: the aspects commanded.
  let starting: Map<string, string> | null = null;
  const startings: Map<string, string>[] = [];
  // Checked after the run: a listener that throws is only logged.
  const proceeds: string[] = [];

  kit.system.events.subscribe(
    (event: SystemEvent) => {
      switch (event.type) {
        case 'persisted':
          if (!restarted && event.path === areaPath && event.toSeq >= restartAt && restartAt > 0) {
            restarted = true;
            t.sim.restartArea('dj');
          }
          return;
        case 'recovered':
          if (event.path !== areaPath) return;
          restarts += 1;
          starting = new Map();
          startings.push(starting);
          return;
        case 'delivered': {
          if (starting === null) return;
          if (event.path === fieldPath) {
            const msg = event.message as FieldMsg;
            if (msg.type === 'aspect') {
              // No signal is commanded to proceed before the first full report.
              if (msg.aspect === 'proceed') proceeds.push(msg.signal);
              if (!starting.has(msg.signal)) starting.set(msg.signal, msg.aspect);
            }
          } else if (event.path === areaPath) {
            const msg = event.message as FieldReport | { type: string };
            if (msg.type === 'indications' && (msg as FieldReport).full) starting = null;
          }
          return;
        }
        default:
          return;
      }
    },
    { messages: true },
  );

  /** Sets a route, trying again every 100 ms while the area is recovering. */
  const set = async (route: string): Promise<RouteReply> => {
    for (;;) {
      const reply = await t.set(route);
      if (reply.ok || reply.refusal.reason !== 'recovering') return reply;
      await t.to(kit.scheduler.now() + 100);
    }
  };

  t.plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }));
  await t.to(200);
  expect(await set('S1-S4')).toEqual({ ok: true });
  await t.to(6_000);
  expect(await set('S3-S6')).toEqual({ ok: false, refusal: { reason: 'conflict', with: 'S1-S4' } });
  expect(await set('S4-J15')).toEqual({ ok: true });
  await t.to(180_000);
  expect(await set('S3-S6')).toEqual({ ok: true });
  await t.to(190_000);

  // Every start commanded every signal to danger, and none to proceed, before its first full
  // report.
  expect(proceeds).toEqual([]);
  for (const commanded of startings) {
    expect([...commanded.keys()].sort()).toEqual(t.sim.layout.signals.map((s) => s.id).sort());
  }
  const status = await t.status();
  const decisions = await t.decisions();
  return {
    events: (await t.events()).length,
    restarts,
    trainGone: t.entries('trainGone').map((r) => ({ train: r.train, joint: r.joint })),
    routes: Object.fromEntries(Object.entries(status.routes).map(([id, r]) => [id, r.phase])),
    s1s4: decisions
      .filter((e) => 'route' in e && e.route === 'S1-S4')
      .map((e) => e.type)
      .filter((type) => type === 'routeSet' || type === 'routeReleased'),
    incidents: t.plant.record.filter((r) => r.type === 'incident'),
    lamps: Object.fromEntries(
      Object.entries(t.plant.snapshot().signals).map(([id, s]) => [id, s.lamp]),
    ),
  };
}

it('ends the same, with no incident, when the area restarts after any event', async () => {
  let kit = createTestKit({ seed: 1 });
  const once = await outcome(kit, 0);
  await kit.shutdown();
  expect(once).toMatchObject({
    restarts: 1,
    trainGone: [{ train: 'A', joint: 'J15' }],
    s1s4: ['routeSet', 'routeReleased'],
    incidents: [],
  });
  expect(once.routes['S3-S6']).toBe('cleared');
  expect(once.lamps.S3).toBe('proceed');
  expect(once.events).toBeGreaterThan(20);

  for (let k = 1; k <= once.events; k += 1) {
    kit = createTestKit({ seed: 1 });
    try {
      const run = await outcome(kit, k);
      expect(
        { ...run, events: undefined, restarts: undefined },
        `restarted after event ${String(k)}`,
      ).toEqual({
        ...once,
        events: undefined,
        restarts: undefined,
      });
      expect(run.restarts, `restarted after event ${String(k)}`).toBe(2);
    } finally {
      await kit.shutdown();
    }
  }
}, 120_000);
