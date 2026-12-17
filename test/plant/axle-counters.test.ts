// Axle counters (milestone 5, T1, decision 0024): beside a section's track circuit, counting trains
// in by their heads and out by their tails. The count is the plant's, so nothing the control system
// does touches it, and it doesn't see what didn't pass a counting head. A reset sets it to zero,
// and a count out at zero disturbs it until the next reset.
import { readFileSync } from 'node:fs';
import { createTestKit, ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import type { FieldReport, Indication } from '../../src/field/index.js';
import { loadLayout, type Layout } from '../../src/layout/index.js';
import { createPlant, fieldActor, type PlantRecord } from '../../src/plant/index.js';
import { unsafeOnPurpose } from '../setup/every-plant.js';
import { builtIn, train } from './helpers.js';

/** The plain line, T1 to T5 west to east, with an axle counter on each section but T1. */
function counted(): Layout {
  const file = new URL('../fixtures/layouts/plain-line.json', import.meta.url);
  const spec = JSON.parse(readFileSync(file, 'utf8')) as { sections: { id: string }[] };
  return loadLayout({
    ...spec,
    sections: spec.sections.map((s) => (s.id === 'T1' ? s : { ...s, axleCounter: true })),
  });
}

function setup(layout: Layout = counted()) {
  const scheduler = new ManualScheduler();
  const plant = createPlant({ layout, scheduler, random: seededRandom(1) });
  const area = layout.areas[0]?.id ?? '';
  const read = () => plant.field.read(area);
  const counter = (id: string) =>
    read().find(
      (i): i is Extract<Indication, { kind: 'axleCounter' }> =>
        i.kind === 'axleCounter' && i.id === id,
    );
  const trackCircuit = (id: string) =>
    read().find((i) => i.kind === 'section' && i.id === id) as { occupied: boolean };
  const entries = <T extends PlantRecord['type']>(type: T) =>
    plant.record.filter((r): r is Extract<PlantRecord, { type: T }> => r.type === type);
  return {
    plant,
    read,
    counter,
    trackCircuit,
    entries,
    to: (ms: number) => {
      scheduler.advanceTo(ms);
    },
  };
}

describe('an axle counter', () => {
  it('counts a train in by its head and out by its tail, as its track circuit reads it', () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T1', offset: 350, direction: 'up' }, { speed: 10 }));
    t.plant.driveByHand('A', 10);
    t.to(200_000);

    for (const section of ['T2', 'T3', 'T4', 'T5']) {
      const counts = t.entries('axleCount').filter((r) => r.section === section);
      expect(counts.map((r) => [r.count, r.cause])).toEqual([
        [1, 'counted'],
        [0, 'counted'],
      ]);
      const [inAt, outAt] = counts.map((r) => r.at) as [number, number];
      // Counted in as the head entered, and out as the tail left.
      const entered = t.entries('trainEntered').find((r) => r.section === section);
      const left = t.entries('trainLeft').find((r) => r.section === section);
      expect(inAt).toBe(entered?.at);
      expect(outAt).toBe(left?.at);
      // Both detectors read occupied for the same ticks, give or take a joint's length: one tick.
      const occupancy = t.entries('occupancy').filter((r) => r.section === section);
      expect(occupancy.map((r) => r.occupied)).toEqual([true, false]);
      expect(Math.abs((occupancy[0]?.at ?? 0) - inAt)).toBeLessThanOrEqual(100);
      expect(Math.abs((occupancy[1]?.at ?? 0) - outAt)).toBeLessThanOrEqual(100);
    }
    expect(t.plant.snapshot().trains).toEqual({}); // ran off the edge, and counted out of T5
    expect(t.plant.snapshot().axleCounters['T5']).toEqual({ count: 0, disturbed: false });
  });

  it('reads occupied from its own count, tick by tick, beside the track circuit', () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T2', offset: 250, direction: 'up' }, { speed: 10 }));
    t.plant.driveByHand('A', 10);
    let ticks = 0;
    for (let at = 100; at <= 60_000; at += 100) {
      t.to(at);
      for (const section of ['T2', 'T3', 'T4']) {
        expect(t.counter(section)?.occupied).toBe(t.trackCircuit(section).occupied);
      }
      ticks += 1;
    }
    expect(ticks).toBe(600);
    expect(t.entries('axleCount').some((r) => r.section === 'T4')).toBe(true);
  });

  it('counts a placed train in on the sections under it', () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T3', offset: 20, direction: 'up' }));
    t.plant.driveByHand('A', 0);
    t.to(100);
    expect(t.plant.snapshot().axleCounters).toMatchObject({
      T2: { count: 1, disturbed: false },
      T3: { count: 1, disturbed: false },
      T4: { count: 0, disturbed: false },
    });
    expect(t.counter('T2')).toEqual({
      kind: 'axleCounter',
      id: 'T2',
      occupied: true,
      disturbed: false,
    });
  });

  it('counts each train on a section, and reads clear only when the last has left', () => {
    const t = setup();
    unsafeOnPurpose(t.plant, 'two trains share a section, which noCollision counts as meeting');
    t.plant.placeTrain(train('A', { section: 'T3', offset: 100, direction: 'up' }));
    t.plant.placeTrain(train('B', { section: 'T3', offset: 250, direction: 'up' }));
    t.plant.driveByHand('A', 0);
    t.plant.driveByHand('B', 10);
    t.to(100);
    expect(t.plant.snapshot().axleCounters['T3']?.count).toBe(2);
    t.to(30_000);
    expect(t.plant.snapshot().axleCounters['T3']?.count).toBe(1);
    expect(t.counter('T3')?.occupied).toBe(true);
  });

  it('does not see what is put on the line by hand, which its track circuit does', () => {
    const t = setup();
    t.plant.occupyByHand('T3', true);
    t.to(100);
    expect(t.trackCircuit('T3').occupied).toBe(true);
    expect(t.counter('T3')?.occupied).toBe(false);
    expect(t.entries('axleCount')).toEqual([]);
  });

  it('keeps its count through a failed track circuit, which touches only the track circuit', () => {
    const t = setup();
    t.plant.failTrackCircuit('T3', true);
    t.to(100);
    expect(t.trackCircuit('T3').occupied).toBe(true);
    expect(t.counter('T3')?.occupied).toBe(false);
  });

  it('is reset to zero, and recorded so, even when that changes nothing', () => {
    const t = setup();
    t.plant.field.command({ type: 'resetAxleCounter', section: 'T3' });
    t.to(100);
    expect(t.entries('axleCount')).toEqual([
      { at: 100, type: 'axleCount', section: 'T3', count: 0, disturbed: false, cause: 'reset' },
    ]);
  });

  it('is disturbed by a train counted out after a reset with it inside, until reset again', () => {
    const t = setup();
    t.plant.placeTrain(train('A', { section: 'T3', offset: 100, direction: 'up' }));
    t.plant.driveByHand('A', 0);
    t.to(100);
    // A reset with a train inside: the counter reads clear over it, a wrong-side failure.
    t.plant.field.command({ type: 'resetAxleCounter', section: 'T3' });
    t.to(200);
    expect(t.counter('T3')?.occupied).toBe(false);
    expect(t.trackCircuit('T3').occupied).toBe(true);
    // Counted out at zero, it has lost its count, and reads occupied and disturbed.
    t.plant.driveByHand('A', 10);
    t.to(60_000);
    expect(t.trackCircuit('T3').occupied).toBe(false);
    expect(t.counter('T3')).toEqual({
      kind: 'axleCounter',
      id: 'T3',
      occupied: true,
      disturbed: true,
    });
    expect(t.plant.snapshot().axleCounters['T3']).toEqual({ count: 0, disturbed: true });
    t.plant.field.command({ type: 'resetAxleCounter', section: 'T3' });
    t.to(60_100);
    expect(t.counter('T3')).toEqual({
      kind: 'axleCounter',
      id: 'T3',
      occupied: false,
      disturbed: false,
    });
  });

  it('is refused a reset at once on a section without one', () => {
    const t = setup();
    expect(() => {
      t.plant.field.command({ type: 'resetAxleCounter', section: 'T1' });
    }).toThrow(new RangeError('No axle counter on section T1 in the plant'));
  });

  it('is reported after the track circuits, for an area’s own sections and its fringe', () => {
    const network = setup(builtIn('network'));
    const single = network.plant.field.read('single');
    const kinds = single.map((i) => i.kind);
    expect(kinds.lastIndexOf('section')).toBeLessThan(kinds.indexOf('axleCounter'));
    expect(kinds.lastIndexOf('axleCounter')).toBeLessThan(kinds.indexOf('points'));
    const countedIds = single.filter((i) => i.kind === 'axleCounter').map((i) => i.id);
    const withCounters = network.plant.layout.sections.filter((s) => s.axleCounter === true);
    const reads = new Set(single.filter((i) => i.kind === 'section').map((i) => i.id));
    expect(new Set(countedIds)).toEqual(
      new Set(withCounters.map((s) => s.id).filter((id) => reads.has(id))),
    );
    expect(countedIds).toContain('T_T15'); // the terminus's, in the single line's fringe
    // A layout without axle counters reports none.
    const plain = setup(builtIn('double-junction'));
    expect(plain.read().some((i) => i.kind === 'axleCounter')).toBe(false);
  });
});

describe('the field actor', () => {
  it('reports an axle counter as it changes, and drops a reset for a section without one', async () => {
    const kit = createTestKit({ seed: 1 });
    try {
      const plant = createPlant({
        layout: counted(),
        scheduler: kit.scheduler,
        random: seededRandom(1),
      });
      const field = kit.system.spawn(fieldActor(plant), 'field');
      const probe = kit.probe<FieldReport>();
      field.tell({ type: 'subscribe', area: 'line', replyTo: probe.ref });
      await kit.advance(100);
      probe.messages();
      plant.placeTrain(train('A', { section: 'T3', offset: 100, direction: 'up' }));
      plant.driveByHand('A', 0);
      field.tell({ type: 'resetAxleCounter', section: 'T1' });
      await kit.advance(200);
      const partial = probe.messages().filter((r) => !r.full);
      expect(partial.flatMap((r) => r.values)).toContainEqual({
        kind: 'axleCounter',
        id: 'T3',
        occupied: true,
        disturbed: false,
      });
      field.tell({ type: 'resetAxleCounter', section: 'T3' });
      await kit.advance(200);
      expect(probe.messages().flatMap((r) => r.values)).toContainEqual({
        kind: 'axleCounter',
        id: 'T3',
        occupied: false,
        disturbed: false,
      });
      expect(kit.logs.filter((l) => l.level === 'warn').map((l) => l.msg)).toEqual([
        'Dropped a reset for a section with no axle counter',
      ]);
      plant.stop();
    } finally {
      await kit.shutdown();
    }
  });
});
