// Axle counters in the interlocking (milestone 5, T1, decision 0024): a section with one keeps both
// detectors' readings, and is occupied if either reads occupied, unknown if either is unknown, and
// clear only when both read clear. Nothing more yet: suspicion and resets are T4's.
import { readFileSync } from 'node:fs';
import { createTestKit, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Indication } from '../../src/field/index.js';
import {
  areaModel,
  believed,
  changedIndications,
  type AreaState,
  type InterlockingEvent,
  type Occupancy,
} from '../../src/interlocking/index.js';
import { loadLayout, type Layout } from '../../src/layout/index.js';
import { train } from '../plant/helpers.js';
import { simSetup } from './helpers.js';

/** The plain line, T1 to T5 west to east, with an axle counter on each section but T1. */
function counted(): Layout {
  const file = new URL('../fixtures/layouts/plain-line.json', import.meta.url);
  const spec = JSON.parse(readFileSync(file, 'utf8')) as { sections: { id: string }[] };
  return loadLayout({
    ...spec,
    sections: spec.sections.map((s) => (s.id === 'T1' ? s : { ...s, axleCounter: true })),
  });
}

const trackCircuit = (id: string, occupied: boolean): Indication => ({
  kind: 'section',
  id,
  occupied,
});
const axleCounter = (id: string, occupied: boolean, disturbed = false): Indication => ({
  kind: 'axleCounter',
  id,
  occupied,
  disturbed,
});
const indicated = (...values: Indication[]): InterlockingEvent => ({ type: 'indicated', values });

describe('what an area believes of a section with an axle counter', () => {
  const model = areaModel(counted(), 'line');
  const fold = (...events: InterlockingEvent[]): AreaState =>
    events.reduce(model.onEvent, model.initial);

  it('starts unknown to both detectors, beside a section without one', () => {
    expect(model.initial.sections['T3']).toEqual({
      occupied: 'unknown',
      readings: { trackCircuit: 'unknown', axleCounter: 'unknown', disturbed: false },
    });
    expect(model.initial.sections['T1']).toEqual({ occupied: 'unknown' });
  });

  it('is occupied if either reads occupied, unknown if either is unknown, else clear', () => {
    const cases: [Occupancy, Occupancy, Occupancy][] = [
      [false, false, false],
      [true, false, true],
      [false, true, true],
      [true, true, true],
      [true, 'unknown', true],
      ['unknown', true, true],
      [false, 'unknown', 'unknown'],
      ['unknown', false, 'unknown'],
      ['unknown', 'unknown', 'unknown'],
    ];
    for (const [tc, ac, occupied] of cases) {
      expect(believed({ trackCircuit: tc, axleCounter: ac, disturbed: false }).occupied).toBe(
        occupied,
      );
    }
  });

  it('takes each detector’s reading as it comes, and keeps the other’s', () => {
    const both = fold(indicated(trackCircuit('T3', false), axleCounter('T3', false)));
    expect(both.sections['T3']?.occupied).toBe(false);
    // Something on the line that no counting head saw: the track circuit alone.
    const obstructed = model.onEvent(both, indicated(trackCircuit('T3', true)));
    expect(obstructed.sections['T3']).toEqual({
      occupied: true,
      readings: { trackCircuit: true, axleCounter: false, disturbed: false },
    });
    // A disturbed counter reads occupied over a clear track circuit.
    const disturbed = model.onEvent(both, indicated(axleCounter('T3', true, true)));
    expect(disturbed.sections['T3']).toEqual({
      occupied: true,
      readings: { trackCircuit: false, axleCounter: true, disturbed: true },
    });
    // A track circuit alone can't make it clear while the counter hasn't said.
    expect(fold(indicated(trackCircuit('T3', false))).sections['T3']?.occupied).toBe('unknown');
  });

  it('forgets both readings when it loses its indications, and when it starts again', () => {
    const known = fold(indicated(trackCircuit('T3', false), axleCounter('T3', false)));
    const lost = model.onEvent(known, { type: 'indicationsLost', ids: ['T3'] });
    expect(lost.sections['T3']).toEqual(model.initial.sections['T3']);
    const started = model.onEvent(known, { type: 'started' });
    expect(started.sections['T3']).toEqual(model.initial.sections['T3']);
  });

  it('journals only the readings that change what it believes', () => {
    const known = fold(indicated(trackCircuit('T3', false), axleCounter('T3', true)));
    expect(
      changedIndications(known, [
        trackCircuit('T3', false),
        axleCounter('T3', true),
        axleCounter('T3', true, true),
        trackCircuit('T3', true),
        // A section without a counter has no axle counter reading to change.
        axleCounter('T1', true),
      ]),
    ).toEqual([axleCounter('T3', true, true), trackCircuit('T3', true)]);
  });
});

describe('an area on sections with axle counters', () => {
  let kit: TestKit;

  beforeEach(() => {
    kit = createTestKit({ seed: 1 });
  });

  afterEach(async () => {
    await kit.shutdown();
  });

  it('restarted while a train stands in a counted section, finds it occupied from the first full report', async () => {
    const layout = counted();
    const t = simSetup(kit, layout);
    t.plant.placeTrain(train('A', { section: 'T3', offset: 200, direction: 'up' }));
    t.plant.driveByHand('A', 0);
    await t.to(2_000);
    expect((await t.status()).sections['T3']?.occupied).toBe(true);
    const countsBefore = t.entries('axleCount').length;

    t.sim.restartArea('line');
    await t.to(6_000);
    const events = await t.events();
    const started = events.findLastIndex((e) => e.type === 'started');
    expect(started).toBeGreaterThan(0);
    // The first indications after the restart are the first full report, with both detectors.
    const first = events.slice(started + 1).find((e) => e.type === 'indicated');
    expect(first?.type === 'indicated' ? first.values : []).toEqual(
      expect.arrayContaining([trackCircuit('T3', true), axleCounter('T3', true)]),
    );
    const model = areaModel(layout, 'line');
    const state = events.slice(0, started + 2).reduce(model.onEvent, model.initial);
    expect(state.sections['T3']).toEqual({
      occupied: true,
      readings: { trackCircuit: true, axleCounter: true, disturbed: false },
    });
    expect((await t.status()).sections['T3']?.occupied).toBe(true);
    // The count is the plant's: nothing the area did, going down or coming back, touched it.
    expect(t.entries('axleCount')).toHaveLength(countsBefore);
    expect(t.plant.snapshot().axleCounters['T3']).toEqual({ count: 1, disturbed: false });
  });

  it('reads a section occupied on its track circuit alone, under something put there by hand', async () => {
    const layout = counted();
    const t = simSetup(kit, layout);
    await t.to(1_000);
    t.plant.occupyByHand('T3', true);
    await t.to(2_000);
    const model = areaModel(layout, 'line');
    const state = (await t.events()).reduce(model.onEvent, model.initial);
    expect(state.sections['T3']).toEqual({
      occupied: true,
      readings: { trackCircuit: true, axleCounter: false, disturbed: false },
    });
    expect((await t.status()).sections['T3']?.occupied).toBe(true);
    expect(t.plant.snapshot().axleCounters['T3']).toEqual({ count: 0, disturbed: false });
  });
});
