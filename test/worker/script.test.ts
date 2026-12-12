// A run is its seed and its script (decision 0016). A live run takes commands from the page between
// due times and keeps each with the virtual time it landed. Played again from its seed and script,
// with real time cut into paces of 16 ms, 33 ms, a mix, or 250 ms, it gives the same plant record,
// entry for entry. Another seed gives another.
import { beforeAll, describe, expect, it } from 'vitest';
import type { PlantRecord } from '../../src/plant/index.js';
import type { Command, ScriptEntry } from '../../src/worker/index.js';
import { liveSetup, plan } from './helpers.js';

/** How far each run goes, in ms of virtual time. */
const END = 600_000;
/** Fast, so each run covers ten minutes of railway in a few hundred paces. */
const SPEED = 64;

const firstTrain = [...plan.trains.keys()][0] ?? '';
const firstRoute = plan.layout.routeTable[0]?.id ?? '';
const firstSection = plan.layout.sections[0]?.id ?? '';

/** What the page sends, by pace: faults, the dispatcher, and a route set by hand. */
const SENT: readonly (readonly [pace: number, command: Command])[] = [
  [100, { type: 'cutRadio', train: firstTrain, cut: true }],
  [120, { type: 'setRoute', route: firstRoute }],
  [125, { type: 'failTrackCircuit', section: firstSection, failed: true }],
  [130, { type: 'killNode', node: 'node-2' }],
  [160, { type: 'cutRadio', train: firstTrain, cut: false }],
  [180, { type: 'dispatcher', on: false }],
  [200, { type: 'startNode', node: 'node-2' }],
  [210, { type: 'dispatcher', on: true }],
  [215, { type: 'failTrackCircuit', section: firstSection, failed: false }],
  [220, { type: 'cancelRoute', route: firstRoute }],
];

/** The record up to `END`, which every run reaches. */
const upToEnd = (record: readonly PlantRecord[]) => record.filter((r) => r.at <= END);

/** A live run with 16 ms paces, sending each command at its pace. */
async function live(seed: number) {
  const s = liveSetup();
  s.run.start({ seed, speed: SPEED });
  for (let pace = 0; s.virtual() < END; pace += 1) {
    for (const [at, command] of SENT) {
      if (at === pace) s.run.receive({ type: 'command', command });
    }
    await s.pace(16);
  }
  return { record: upToEnd(s.current().network.plant.record), script: s.current().script, s };
}

/** The run played from its seed and script, with real time cut into `cuts`. */
async function played(seed: number, script: readonly ScriptEntry[], cuts: readonly number[]) {
  const s = liveSetup();
  s.run.start({ seed, speed: SPEED, script });
  await s.paceUntil(END, cuts);
  return { record: upToEnd(s.current().network.plant.record), script: s.current().script };
}

describe('a run is its seed and its script', { timeout: 120_000 }, () => {
  let original: Awaited<ReturnType<typeof live>>;
  beforeAll(async () => {
    original = await live(7);
  }, 60_000);

  it('gives the same plant record however real time is cut into paces', async () => {
    expect(original.script.map((e) => e.command)).toEqual(SENT.map(([, c]) => c));
    // The commands did something: a node died and came back, and a radio was cut and restored.
    expect(original.s.log().map((e) => e.kind)).toEqual(
      expect.arrayContaining(['radio', 'trackCircuit', 'route', 'node', 'dispatcher']),
    );
    expect(original.record.filter((r) => r.type === 'radioCut')).toHaveLength(2);
    expect(original.record.filter((r) => r.type === 'trackCircuit')).toHaveLength(2);
    expect(original.record.length).toBeGreaterThan(200);
    for (const cuts of [[16], [33], [7, 25, 13, 19, 1, 40], [250]]) {
      const again = await played(7, original.script, cuts);
      expect(again.script).toEqual(original.script);
      expect(again.record).toEqual(original.record);
    }
  });

  it('gives another plant record on another seed', async () => {
    const other = await played(8, original.script, [16]);
    expect(other.record).not.toEqual(original.record);
  });
});
