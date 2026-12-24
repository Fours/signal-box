// What each process of the railway reads from its environment (milestone 7, T3): the defaults, and an
// error that names the variable for anything it can't use.
import { describe, expect, it } from 'vitest';
import { DEFAULT_POSTGRES_URL, judgeEnv, nodeEnv, plantEnv } from '../../cluster/env.ts';

const shared = { CLUSTER_SECRET: 's', SEEDS: 'plant:2552, node-1:2552' };
const node = { ...shared, NODE_ADVERTISE: 'node-1:2552' };
const plant = { ...shared, NODE_ADVERTISE: 'plant:2552', RECORD_FILE: 'record.jsonl' };

describe('a process’s environment', () => {
  it('gives a node its defaults', () => {
    expect(nodeEnv(node)).toEqual({
      secret: 's',
      port: 2552,
      host: '127.0.0.1',
      advertise: 'node-1:2552',
      seeds: ['plant:2552', 'node-1:2552'],
      postgresUrl: DEFAULT_POSTGRES_URL,
      schema: 'signal_box',
      timings: {},
      name: 'node-1:2552',
    });
  });

  it('gives the plant its defaults', () => {
    expect(plantEnv(plant)).toMatchObject({
      recordFile: 'record.jsonl',
      timetable: 'network-hour',
      seed: 1,
      commit: 'unknown',
    });
  });

  it('takes what it’s given', () => {
    const timings = { downAfterMs: 20_000, leases: { ttlMs: 8_000 } };
    expect(
      nodeEnv({ ...node, NODE_NAME: 'node-1', TIMINGS: JSON.stringify(timings) }),
    ).toMatchObject({ name: 'node-1', timings });
    const given = { ...plant, TIMETABLE: 'network-rush', SEED: '7', COMMIT: 'abc1234' };
    expect(plantEnv(given)).toMatchObject({
      timetable: 'network-rush',
      seed: 7,
      commit: 'abc1234',
    });
  });

  it('serves Backstage only on a port it’s given, on this machine unless told otherwise', () => {
    expect(nodeEnv(node).backstage).toBeUndefined();
    expect(nodeEnv({ ...node, BACKSTAGE_PORT: '7082' }).backstage).toEqual({
      port: 7082,
      host: '127.0.0.1',
    });
    const open = { ...plant, BACKSTAGE_PORT: '7081', BACKSTAGE_HOST: '0.0.0.0' };
    expect(plantEnv(open).backstage).toEqual({ port: 7081, host: '0.0.0.0' });
  });

  it('serves the panel only on a port it’s given, with the nodes named and Backstage linked', () => {
    expect(plantEnv(plant).panel).toBeUndefined();
    expect(plantEnv({ ...plant, PANEL_PORT: '7080' }).panel).toEqual({
      port: 7080,
      host: '127.0.0.1',
      nodes: [{ name: 'node-1', address: 'node-1:2552' }],
      backstage: {},
    });
    // Nodes on one host are told apart by their ports, unless they're named.
    const local = {
      ...plant,
      SEEDS: '127.0.0.1:1,127.0.0.1:2,127.0.0.1:3',
      NODE_ADVERTISE: '127.0.0.1:1',
      PANEL_PORT: '7080',
      PANEL_HOST: '0.0.0.0',
    };
    expect(plantEnv(local).panel?.nodes.map((n) => n.name)).toEqual(['127.0.0.1:2', '127.0.0.1:3']);
    const named = { ...local, NODE_NAMES: 'node-1, node-2', BACKSTAGE_PORTS: '7081,7082,7083' };
    expect(plantEnv(named).panel).toEqual({
      port: 7080,
      host: '0.0.0.0',
      nodes: [
        { name: 'node-1', address: '127.0.0.1:2' },
        { name: 'node-2', address: '127.0.0.1:3' },
      ],
      backstage: { plant: 7081, 'node-1': 7082, 'node-2': 7083 },
    });
  });

  it.each([
    ['PANEL_PORT', '70000', /^PANEL_PORT must be a whole number up to 65535/],
    ['NODE_NAMES', 'a,b', /^NODE_NAMES must be 1 different names/],
    ['NODE_NAMES', 'plant', /^NODE_NAMES can't have plant/],
    ['BACKSTAGE_PORTS', '7081', /^BACKSTAGE_PORTS must be 2 different ports/],
    ['BACKSTAGE_PORTS', '7081,x', /^BACKSTAGE_PORTS must be a whole number/],
  ])('refuses a panel with %s=%s', (key, value, message) => {
    expect(() => plantEnv({ ...plant, PANEL_PORT: '7080', [key]: value })).toThrow(message);
  });

  it.each([
    ['CLUSTER_SECRET', '', /^CLUSTER_SECRET must be set/],
    ['SEEDS', '', /^SEEDS must be set/],
    ['SEEDS', 'plant:2552', /^SEEDS must be the plant's address and then each node's/],
    ['SEEDS', 'plant:2552,a:1,a:1', /^SEEDS must be .* none twice/],
    ['SEEDS', 'node-1:2552,plant:2552', /^SEEDS starts with this node's own address/],
    ['NODE_PORT', '-1', /^NODE_PORT must be a whole number up to 65535, got -1/],
    ['NODE_PORT', '70000', /^NODE_PORT must be a whole number up to 65535/],
    ['BACKSTAGE_PORT', '70000', /^BACKSTAGE_PORT must be a whole number up to 65535/],
    ['NODE_NAME', 'plant', /^NODE_NAME can't be plant/],
    ['TROUPE_SCHEMA', 'Bad"Name', /^TROUPE_SCHEMA must be lower-case/],
    ['TIMINGS', 'soon', /^TIMINGS must be JSON/],
    ['TIMINGS', '[]', /^TIMINGS must be a JSON object/],
    ['TIMINGS', '{"downAfter":1}', /^TIMINGS has an unknown key, downAfter/],
  ])('refuses a node with %s=%s', (key, value, message) => {
    expect(() => nodeEnv({ ...node, [key]: value })).toThrow(message);
  });

  it.each([
    [
      'SEEDS',
      'node-1:2552,plant:2552',
      /^SEEDS must start with the plant's own address, plant:2552/,
    ],
    ['RECORD_FILE', '', /^RECORD_FILE must be set/],
    ['TIMETABLE', '../package', /^TIMETABLE must be a file's name in timetables/],
    ['SEED', '1.5', /^SEED must be a whole number, got 1.5/],
  ])('refuses the plant with %s=%s', (key, value, message) => {
    expect(() => plantEnv({ ...plant, [key]: value })).toThrow(message);
  });

  it('needs only the database and the record to judge', () => {
    expect(judgeEnv({ RECORD_FILE: 'r' })).toEqual({
      recordFile: 'r',
      postgresUrl: DEFAULT_POSTGRES_URL,
      schema: 'signal_box',
    });
    expect(() => judgeEnv({})).toThrow(/^RECORD_FILE must be set/);
  });
});
