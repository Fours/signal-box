// The commands that run the railway in Docker, and what its smoke test asks (milestone 7, T4). The
// smoke test itself needs Docker: npm run cluster:smoke, which CI runs.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Story } from '../../cluster/story.ts';
import { nodeCommand, NODES } from '../../scripts/cluster.ts';
import {
  allBack,
  passedSince,
  publishedElsewhere,
  readyToKill,
} from '../../scripts/smoke-checks.ts';

const compose = readFileSync(new URL('../../docker-compose.cluster.yml', import.meta.url), 'utf8');

describe('cluster:kill and cluster:start', () => {
  it('take one node', () => {
    expect(nodeCommand('kill', ['node-2'])).toEqual(['kill', 'node-2']);
    expect(nodeCommand('start', ['node-3'])).toEqual(['start', 'node-3']);
  });

  it.each([[[]], [['node-4']], [['postgres']], [['node-1', 'node-2']], [['--all']]])(
    'refuse %j, which docker compose would take',
    (names) => {
      expect(() => nodeCommand('kill', names)).toThrow(/^Name one node: npm run cluster:kill -- /);
    },
  );

  it('say why the plant isn’t one to kill', () => {
    expect(() => nodeCommand('kill', ['plant'])).toThrow(/ends the run/);
  });

  it('know every node in the Compose file', () => {
    expect([...compose.matchAll(/^ {2}(node-\d+):$/gm)].map((m) => m[1])).toEqual(NODES);
  });
});

it('publishes nothing except on 127.0.0.1', () => {
  const ports = [...compose.matchAll(/^ {4}ports: \[(.*)\]$/gm)].flatMap((m) =>
    (m[1] ?? '').split(', '),
  );
  // The panel, and four processes' Backstage.
  expect(ports).toHaveLength(5);
  expect(compose.match(/ports:/g)).toHaveLength(4);
  for (const port of ports) expect(port).toMatch(/^'127\.0\.0\.1:(\d+):\1'$/);
  expect(
    publishedElsewhere([
      { URL: '127.0.0.1', TargetPort: 7081, PublishedPort: 7081 },
      { URL: '', TargetPort: 5432, PublishedPort: 0 },
      { URL: '0.0.0.0', TargetPort: 7082, PublishedPort: 7082 },
      { URL: '::', TargetPort: 7082, PublishedPort: 7082 },
    ]),
  ).toEqual(['0.0.0.0:7082', ':::7082']);
});

describe('what the smoke test asks', () => {
  const story = () => {
    const s = new Story();
    const read = (service: string, ev: string, at: number, fields: object = {}) =>
      s.read(service, JSON.stringify({ ev, ...fields }), at);
    const areas = [{ id: 'single', name: 'Single line' }];
    read('plant', 'run', 0, { areas });
    read('node-2', 'up', 0);
    read('plant', 'trainPlaced', 0, { train: 'u1', headcode: '1T01', area: 'single' });
    read('node-2', 'entityStarted', 0, { entity: 'area/single' });
    read('node-2', 'entityStarted', 0, { entity: 'train/u1' });
    return { s, read };
  };
  const lamp = (lamp: string) => ({ signal: 'L_S1', area: 'single', lamp });
  const passed = { train: 'u1', headcode: '1T01', signal: 'L_S1', area: 'single' };
  const started = { stream: 'area-network-single', event: { type: 'started' } };

  it('waits to kill a node until its area has a signal at proceed', () => {
    const { s, read } = story();
    expect(readyToKill(s, 'node-2')).toBe(false);
    read('plant', 'lamp', 10, lamp('proceed'));
    expect(readyToKill(s, 'node-2')).toBe(true);
    expect(readyToKill(s, 'node-1')).toBe(false);
    read('plant', 'lamp', 20, lamp('danger'));
    expect(readyToKill(s, 'node-2')).toBe(false);
  });

  it('isn’t satisfied until an area has journaled that it’s back, and each computer has started', () => {
    const { s, read } = story();
    s.exited('node-2', 137, 1_000);
    const [loss] = s.losses;
    if (loss === undefined) throw new Error('no loss');
    expect(allBack(s, loss)).toBe(false);
    read('node-3', 'entityStarted', 9_000, { entity: 'train/u1' });
    read('node-3', 'entityStarted', 9_000, { entity: 'area/single' });
    expect(allBack(s, loss)).toBe(false);
    read('node-3', 'journaled', 9_100, started);
    expect(allBack(s, loss)).toBe(true);
    expect(loss.back.get('area/single')).toEqual({ node: 'node-3', at: 9_100 });
  });

  it('doesn’t miss the computer of a train that has left', () => {
    const { s, read } = story();
    s.exited('node-2', 137, 1_000);
    read('node-3', 'entityStarted', 9_000, { entity: 'area/single' });
    read('node-3', 'journaled', 9_100, started);
    const [loss] = s.losses;
    if (loss === undefined) throw new Error('no loss');
    expect(allBack(s, loss)).toBe(false);
    read('plant', 'trainGone', 9_200, { train: 'u1', headcode: '1T01' });
    expect(allBack(s, loss)).toBe(true);
  });

  it('counts a signal passed only if it cleared since its area came back', () => {
    const { s, read } = story();
    read('plant', 'lamp', 10, lamp('proceed'));
    s.exited('node-2', 137, 1_000);
    const [loss] = s.losses;
    if (loss === undefined) throw new Error('no loss');
    read('plant', 'trainPassed', 1_500, passed);
    expect(passedSince(s, loss)).toBe(false);
    read('node-3', 'entityStarted', 9_000, { entity: 'area/single' });
    read('node-3', 'journaled', 9_100, started);
    read('plant', 'trainPassed', 9_150, passed);
    expect(passedSince(s, loss)).toBe(false);
    read('plant', 'lamp', 9_200, lamp('proceed'));
    read('plant', 'trainPassed', 9_300, passed);
    expect(passedSince(s, loss)).toBe(true);
  });
});

it("gives the plant's panel each process's Backstage port, in the order of its seeds", () => {
  const env = (name: string) =>
    [...compose.matchAll(new RegExp(`^ +${name}: (.*)$`, 'gm'))].map((m) => m[1] ?? '');
  expect(env('BACKSTAGE_PORTS')[0]?.split(',')).toEqual(env('BACKSTAGE_PORT'));
  expect(env('SEEDS')[0]?.split(',')).toEqual(env('NODE_ADVERTISE'));
});
