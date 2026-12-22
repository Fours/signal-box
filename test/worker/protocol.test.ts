// Every message across the worker's boundary is a JSON value, both ways, as the field's messages
// are: what the page sends, and everything the run posts back over a run with every command, the
// faults and the failovers they cause, a view from the timeline, Backstage's frames and answers
// across a node's death and start, and requests the worker can't carry out.
import { isJsonValue, jsonProblem } from '@kylewillett/troupe';
import { describe, expect, it } from 'vitest';
import type { ToWorker } from '../../src/worker/index.js';
import { liveSetup, plan } from './helpers.js';

const train = [...plan.trains.keys()][0] ?? '';
const route = plan.layout.routeTable[0]?.id ?? '';
const section = plan.layout.sections[0]?.id ?? '';

/** What the page sends, by pace, including what the worker can't do. */
const SENT: readonly (readonly [pace: number, message: ToWorker])[] = [
  [0, { type: 'speed', speed: 64 }],
  [10, { type: 'command', command: { type: 'setRoute', route } }],
  [20, { type: 'command', command: { type: 'setRoute', route: 'NO-SUCH' } }],
  [25, { type: 'backstage', request: { type: 'connect', connection: 1, system: 'node-1' } }],
  [
    26,
    {
      type: 'backstage',
      request: { type: 'request', id: 1, system: 'node-1', request: { type: 'state', path: '/x' } },
    },
  ],
  [27, { type: 'backstage', request: { type: 'connect', connection: 2, system: 'node-9' } }],
  [28, { type: 'backstage', request: { type: 'connect', connection: 1, system: 'node-2' } }],
  [29, { type: 'backstage', request: { type: 'disconnect', connection: 7 } }],
  [29, { type: 'backstage', request: { type: 'nonsense' } as never }],
  [30, { type: 'command', command: { type: 'killNode', node: 'node-1' } }],
  [31, { type: 'command', command: { type: 'killNode', node: 'node-1' } }],
  [32, { type: 'command', command: { type: 'startNode', node: 'node-2' } }],
  [33, { type: 'command', command: { type: 'killNode', node: 'node-9' } }],
  [60, { type: 'command', command: { type: 'startNode', node: 'node-1' } }],
  [70, { type: 'command', command: { type: 'cutRadio', train, cut: true } }],
  [71, { type: 'command', command: { type: 'cutRadio', train: 'ghost', cut: true } }],
  [72, { type: 'command', command: { type: 'failTrackCircuit', section, failed: true } }],
  [73, { type: 'command', command: { type: 'failTrackCircuit', section: 'T99', failed: true } }],
  [76, { type: 'command', command: { type: 'failTrackCircuit', section, failed: false } }],
  [80, { type: 'command', command: { type: 'dispatcher', on: false } }],
  [90, { type: 'command', command: { type: 'cancelRoute', route } }],
  [95, { type: 'command', command: { type: 'nonsense' } as never }],
  [96, { type: 'nonsense' } as never],
  [97, { type: 'speed', speed: -3 }],
  [98, { type: 'viewAt', at: 30_000, ask: 1 }],
  [99, { type: 'live' }],
  [100, { type: 'speed', speed: 0 }],
  [110, { type: 'backstage', request: { type: 'disconnect', connection: 1 } }],
];

describe('the protocol', () => {
  it('starts the railway the worker opened, and refuses to start another', () => {
    const s = liveSetup();
    s.run.receive({ type: 'start', seed: 3, speed: 4, railway: 'little-railway' });
    expect(s.posted).toEqual([
      {
        type: 'failed',
        message: "The worker runs network, and can't start little-railway",
      },
    ]);
    s.run.receive({ type: 'start', seed: 3, speed: 4, railway: 'network' });
    expect(s.posted.at(-1)?.type).toBe('ready');
  });

  it('carries only JSON values, both ways', { timeout: 60_000 }, async () => {
    const s = liveSetup();
    s.run.receive({ type: 'command', command: { type: 'dispatcher', on: true } });
    s.run.receive({ type: 'start', seed: 3, speed: 4 });
    for (let pace = 0; pace <= 120; pace += 1) {
      for (const [at, message] of SENT) if (at === pace) s.run.receive(message);
      await s.pace(16);
    }
    s.run.receive({ type: 'start', seed: Number.NaN, speed: 1 });

    const kinds = new Set(s.posted.map((m) => m.type));
    expect([...kinds].sort()).toEqual(['backstage', 'failed', 'log', 'past', 'ready', 'view']);
    const backstage = s.posted.flatMap((m) => (m.type === 'backstage' ? [m.frame.type] : []));
    expect(new Set(backstage)).toEqual(new Set(['frames', 'answer', 'dead']));
    const log = s.log();
    expect(log.filter((e) => e.kind === 'ignored')).toHaveLength(14);
    expect(log.filter((e) => e.kind === 'route').map((e) => e.kind)).toHaveLength(2);
    expect(log.filter((e) => e.kind === 'failover').length).toBeGreaterThan(0);
    expect(log.filter((e) => e.kind === 'trackCircuit')).toEqual([
      expect.objectContaining({ section, failed: true }),
      expect.objectContaining({ section, failed: false }),
    ]);
    for (const message of [...SENT.map(([, m]) => m), ...s.posted]) {
      expect(jsonProblem(message)).toBeUndefined();
      expect(isJsonValue(message)).toBe(true);
      expect(JSON.parse(JSON.stringify(message))).toEqual(message);
    }
  });
});
