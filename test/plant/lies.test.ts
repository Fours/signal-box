// Milestone 5, T2: the lies and obstructions, carried out by the plant. Each lie touches only what
// a sensor reports, never the truth, and the plant records when it begins and stops hiding
// something. An axle counter that loses its count reads occupied until it's reset, after its fault
// has ended. An obstruction is real: its track circuit sees it, no axle counter does, and a train
// that runs into it is stopped for good.
//
// The double junction's up main runs T1 (400 m), S1, T2, T3, P1, T4, S2, T5 to the edge at J6.
// P1's toe is T3, normal T4 and reverse T9. T8 and T9 cross at X1, sharing one track circuit.
import { readFileSync } from 'node:fs';
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import type { Indication } from '../../src/field/index.js';
import { loadLayout, type Layout } from '../../src/layout/index.js';
import { createPlant, type PlantRecord, type RailwayFault } from '../../src/plant/index.js';
import { setup, train } from './helpers.js';

type Of<T extends PlantRecord['type']> = Extract<PlantRecord, { type: T }>;
const of =
  <T extends PlantRecord['type']>(type: T) =>
  (record: readonly PlantRecord[]): Of<T>[] =>
    record.filter((r): r is Of<T> => r.type === type);
const faults = of('fault');
const hidings = of('hiding');

/** A train standing on T1, its head 100 m along it, facing up toward S1. */
const onT1 = (id = 'A') => train(id, { section: 'T1', offset: 100, direction: 'up' });

/** The plain line, T1 to T5 west to east, with an axle counter on each section but T1. */
function counted(): Layout {
  const file = new URL('../fixtures/layouts/plain-line.json', import.meta.url);
  const spec = JSON.parse(readFileSync(file, 'utf8')) as { sections: { id: string }[] };
  return loadLayout({
    ...spec,
    sections: spec.sections.map((s) => (s.id === 'T1' ? s : { ...s, axleCounter: true })),
  });
}

function countedSetup() {
  const scheduler = new ManualScheduler();
  const layout = counted();
  const plant = createPlant({ layout, scheduler, random: seededRandom(1) });
  const area = layout.areas[0]?.id ?? '';
  const find = <K extends Indication['kind']>(kind: K, id: string) =>
    plant.field
      .read(area)
      .find((i): i is Extract<Indication, { kind: K }> => i.kind === kind && i.id === id);
  return {
    plant,
    to: (ms: number) => {
      scheduler.advanceTo(ms);
    },
    counter: (id: string) => {
      const c = find('axleCounter', id);
      return c === undefined ? undefined : { occupied: c.occupied, disturbed: c.disturbed };
    },
    trackCircuit: (id: string) => find('section', id)?.occupied,
  };
}

describe('trackCircuitClear', () => {
  it('reads clear under a train while it lasts, and says when it hides it', () => {
    const t = setup();
    t.plant.placeTrain(onT1());
    t.to(1_000);
    expect(t.occupied('T1')).toBe(true);
    const id = t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T1' });
    t.to(1_100);
    expect(t.occupied('T1')).toBe(false);
    // The truth is untouched.
    expect(t.plant.snapshot().sections['T1']?.occupied).toBe(true);
    t.plant.endFault(id);
    t.to(1_200);
    expect(t.occupied('T1')).toBe(true);
    expect(faults(t.plant.record).map((r) => [r.at, r.phase])).toEqual([
      [1_100, 'begin'],
      [1_200, 'end'],
    ]);
    expect(hidings(t.plant.record)).toEqual([
      { at: 1_100, type: 'hiding', fault: id, hiding: true },
      { at: 1_200, type: 'hiding', fault: id, hiding: false },
    ]);
  });

  it('hides nothing over clear track, until a train comes onto it', () => {
    const t = setup();
    const id = t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T1' });
    t.to(1_000);
    expect(t.occupied('T1')).toBe(false);
    expect(hidings(t.plant.record)).toEqual([]);
    t.plant.placeTrain(onT1());
    t.to(1_100);
    expect(t.occupied('T1')).toBe(false);
    expect(hidings(t.plant.record)).toEqual([
      { at: 1_100, type: 'hiding', fault: id, hiding: true },
    ]);
  });

  it('reads clear over a failed track circuit too: a lie reports what it says', () => {
    const t = setup();
    t.plant.failTrackCircuit('T7', true);
    t.to(100);
    expect(t.occupied('T7')).toBe(true);
    t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T7' });
    t.to(200);
    expect(t.occupied('T7')).toBe(false);
  });

  it("on a crossing's section, lies for both, since they share one track circuit", () => {
    const t = setup();
    t.plant.occupyByHand('T9', true);
    t.to(100);
    expect([t.occupied('T8'), t.occupied('T9')]).toEqual([true, true]);
    const id = t.plant.beginFault({ kind: 'trackCircuitClear', section: 'T8' });
    t.to(200);
    expect([t.occupied('T8'), t.occupied('T9')]).toEqual([false, false]);
    expect(hidings(t.plant.record)).toEqual([{ at: 200, type: 'hiding', fault: id, hiding: true }]);
  });
});

describe('axleCounterClear', () => {
  it('reads clear and undisturbed whatever its count, and its track circuit still sees the train', () => {
    const t = countedSetup();
    t.plant.placeTrain(train('A', { section: 'T2', offset: 200, direction: 'up' }));
    t.to(1_000);
    expect(t.counter('T2')).toEqual({ occupied: true, disturbed: false });
    const id = t.plant.beginFault({ kind: 'axleCounterClear', section: 'T2' });
    t.to(1_100);
    expect(t.counter('T2')).toEqual({ occupied: false, disturbed: false });
    expect(t.trackCircuit('T2')).toBe(true);
    // The count is the truth's, and untouched.
    expect(t.plant.snapshot().axleCounters['T2']).toEqual({ count: 1, disturbed: false });
    t.plant.endFault(id);
    t.to(1_200);
    expect(t.counter('T2')).toEqual({ occupied: true, disturbed: false });
    expect(hidings(t.plant.record).map((r) => [r.at, r.hiding])).toEqual([
      [1_100, true],
      [1_200, false],
    ]);
  });
});

describe('axleCounterDisturbed', () => {
  it('reads occupied and disturbed, a reset during it does not take, and after it ends it holds until a reset', () => {
    const t = countedSetup();
    t.to(1_000);
    expect(t.counter('T3')).toEqual({ occupied: false, disturbed: false });
    const id = t.plant.beginFault({ kind: 'axleCounterDisturbed', section: 'T3' });
    t.to(1_100);
    expect(t.counter('T3')).toEqual({ occupied: true, disturbed: true });
    expect(t.trackCircuit('T3')).toBe(false);
    t.plant.field.command({ type: 'resetAxleCounter', section: 'T3' });
    t.to(1_200);
    expect(t.counter('T3')).toEqual({ occupied: true, disturbed: true });
    t.plant.endFault(id);
    t.to(5_000);
    expect(t.counter('T3')).toEqual({ occupied: true, disturbed: true });
    t.plant.field.command({ type: 'resetAxleCounter', section: 'T3' });
    t.to(5_100);
    expect(t.counter('T3')).toEqual({ occupied: false, disturbed: false });
    expect(
      of('axleCount')(t.plant.record).map((r) => [r.at, r.cause, r.count, r.disturbed]),
    ).toEqual([
      [1_100, 'disturbed', 0, true],
      [1_200, 'reset', 0, true],
      [5_100, 'reset', 0, false],
    ]);
    expect(faults(t.plant.record).map((r) => [r.at, r.phase])).toEqual([
      [1_100, 'begin'],
      [1_300, 'end'],
    ]);
    // Right-side: it hides nothing.
    expect(hidings(t.plant.record)).toEqual([]);
  });
});

describe('detectionStuck', () => {
  it('reports one position wherever the points lie, moving or not, hiding it until they get there', () => {
    const t = setup();
    t.to(1_000);
    const id = t.plant.beginFault({ kind: 'detectionStuck', points: 'P1', position: 'reverse' });
    t.to(1_100);
    expect(t.detected('P1')).toBe('reverse');
    expect(t.plant.snapshot().points['P1']?.lying).toBe('normal');
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(1_200);
    expect(t.plant.snapshot().points['P1']?.lying).toBe('moving');
    expect(t.detected('P1')).toBe('reverse');
    t.to(7_000);
    expect(t.plant.snapshot().points['P1']?.lying).toBe('reverse');
    const detectedAt = t.entries('pointsDetected').find((r) => r.points === 'P1')?.at;
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'normal' });
    t.to(7_100);
    expect(t.detected('P1')).toBe('reverse');
    t.plant.endFault(id);
    t.to(7_200);
    expect(t.detected('P1')).toBe('none');
    expect(hidings(t.plant.record)).toEqual([
      { at: 1_100, type: 'hiding', fault: id, hiding: true },
      { at: detectedAt, type: 'hiding', fault: id, hiding: false },
      { at: 7_100, type: 'hiding', fault: id, hiding: true },
      { at: 7_200, type: 'hiding', fault: id, hiding: false },
    ]);
  });

  it('wins over pointsUndetected, and the first lie begun is the one reported', () => {
    const t = setup();
    t.plant.beginFault({ kind: 'pointsUndetected', points: 'P2' });
    t.to(100);
    expect(t.detected('P2')).toBe('none');
    const first = t.plant.beginFault({ kind: 'detectionStuck', points: 'P2', position: 'reverse' });
    t.to(200);
    t.plant.beginFault({ kind: 'detectionStuck', points: 'P2', position: 'normal' });
    t.to(300);
    expect(t.detected('P2')).toBe('reverse');
    t.plant.endFault(first);
    t.to(400);
    expect(t.detected('P2')).toBe('normal');
  });
});

describe('detectionBypassed', () => {
  it('reports what working points do, so on points that work it never hides anything', () => {
    const t = setup({ seed: 7 });
    const plain = setup({ seed: 7 });
    t.plant.beginFault({ kind: 'detectionBypassed', points: 'P1' });
    for (const each of [t, plain]) {
      each.to(1_000);
      each.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    }
    const seen: string[][] = [];
    for (let at = 1_100; at <= 12_000; at += 100) {
      if (at === 6_000) {
        for (const each of [t, plain]) {
          each.plant.field.command({ type: 'throw', points: 'P1', to: 'normal' });
        }
      }
      t.to(at);
      plain.to(at);
      seen.push([t.detected('P1'), plain.detected('P1')]);
    }
    for (const [lie, honest] of seen) expect(lie).toBe(honest);
    expect(new Set(seen.map(([d]) => d))).toEqual(new Set(['none', 'reverse', 'normal']));
    expect(hidings(t.plant.record)).toEqual([]);
    // The points' throw times were drawn as they would have been without it.
    expect(of('pointsMoving')(t.plant.record)).toEqual(of('pointsMoving')(plain.plant.record));
  });

  it('with the points stuck, reports them thrown where they never went', () => {
    const t = setup();
    t.plant.beginFault({ kind: 'pointsStuck', points: 'P1' });
    const id = t.plant.beginFault({ kind: 'detectionBypassed', points: 'P1' });
    t.to(1_000);
    t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
    t.to(1_100);
    expect(t.detected('P1')).toBe('none');
    t.to(6_000);
    expect(t.detected('P1')).toBe('reverse');
    expect(t.plant.snapshot().points['P1']).toEqual({ lying: 'normal', motor: null });
    const [hid] = hidings(t.plant.record);
    expect(hid).toMatchObject({ fault: id, hiding: true });
    expect(hid?.at).toBeGreaterThanOrEqual(4_000);
  });
});

describe('a lie', () => {
  const lies: RailwayFault[] = [
    { kind: 'trackCircuitClear', section: 'T2' },
    { kind: 'trackCircuitClear', section: 'T9' },
    { kind: 'detectionStuck', points: 'P1', position: 'reverse' },
    { kind: 'detectionBypassed', points: 'P1' },
  ];

  it.each(lies)(
    '$kind leaves the truth untouched: the record is the same but for its own',
    (lie) => {
      const run = (withLie: boolean) => {
        const t = setup({ seed: 3 });
        t.plant.placeTrain(onT1());
        t.plant.driveByHand('A', 10);
        t.to(500);
        const id = withLie ? t.plant.beginFault(lie) : null;
        t.plant.field.command({ type: 'throw', points: 'P1', to: 'reverse' });
        t.to(20_000);
        if (id !== null) t.plant.endFault(id);
        t.to(60_000);
        return t.plant.record.filter((r) => r.type !== 'fault' && r.type !== 'hiding');
      };
      expect(run(true)).toEqual(run(false));
    },
  );
});

describe('an obstruction', () => {
  it('occupies its section, seen by its track circuit and by no axle counter, until it ends', () => {
    const t = countedSetup();
    t.to(1_000);
    const id = t.plant.beginFault({ kind: 'obstruction', section: 'T3', offset: 150 });
    t.to(1_100);
    expect(t.trackCircuit('T3')).toBe(true);
    expect(t.counter('T3')).toEqual({ occupied: false, disturbed: false });
    expect(t.plant.snapshot().sections['T3']?.occupied).toBe(true);
    t.plant.endFault(id);
    t.to(1_200);
    expect(t.trackCircuit('T3')).toBe(false);
    expect(
      of('occupancy')(t.plant.record)
        .filter((r) => r.section === 'T3')
        .map((r) => [r.at, r.occupied]),
    ).toEqual([
      [1_100, true],
      [1_200, false],
    ]);
  });

  it('stops a train that runs into it, and is struck once', () => {
    const t = setup();
    t.plant.placeTrain(onT1());
    t.plant.driveByHand('A', 10);
    const id = t.plant.beginFault({ kind: 'obstruction', section: 'T1', offset: 300 });
    t.to(60_000);
    const struck = t.incidents();
    expect(struck).toEqual([
      expect.objectContaining({ kind: 'obstructionStruck', train: 'A', section: 'T1', fault: id }),
    ]);
    const a = t.train('A');
    expect(a).toMatchObject({ speed: 0, stopped: 'obstruction' });
    // Struck where its head reached the obstruction, to within a tick's run.
    expect(a.offset).toBeGreaterThanOrEqual(300);
    expect(a.offset).toBeLessThan(302);
  });

  it('strikes a train it appears under, and not one beyond it', () => {
    const t = setup();
    t.plant.placeTrain(onT1('A'));
    t.plant.placeTrain(train('B', { section: 'T1', offset: 300, direction: 'up' }));
    t.to(100);
    const id = t.plant.beginFault({ kind: 'obstruction', section: 'T1', offset: 80 });
    t.to(1_000);
    expect(t.incidents()).toEqual([
      {
        at: 200,
        type: 'incident',
        kind: 'obstructionStruck',
        train: 'A',
        section: 'T1',
        fault: id,
      },
    ]);
    expect(t.train('B').stopped).toBeNull();
  });

  it('records the trains heading for it as it appears, how far each has to go, and how fast', () => {
    const t = setup();
    t.plant.placeTrain(onT1('A'));
    t.plant.driveByHand('A', 10);
    t.plant.placeTrain(train('B', { section: 'T3', offset: 100, direction: 'up' }));
    t.to(5_000);
    const id = t.plant.beginFault({ kind: 'obstruction', section: 'T1', offset: 300 });
    t.to(5_100);
    // Where A was as the tick carried the fault out: trains move first.
    const a = t.train('A');
    const begun = faults(t.plant.record).find((r) => r.id === id && r.phase === 'begin');
    // B is beyond it, and the track ahead of B never comes back to it. A's head is in T1, the
    // obstruction's section, already (milestone 5, T6).
    expect(begun?.approaching).toEqual([
      {
        train: 'A',
        metres: 300 - a.offset,
        speed: a.speed,
        braking: a.braking,
        emergencyBraking: a.braking,
        headIn: true,
      },
    ]);
  });

  it('records a train it appears under as 0 m from it, and one on the section behind', () => {
    const t = setup();
    t.plant.placeTrain(onT1('A'));
    t.to(100);
    const under = t.plant.beginFault({ kind: 'obstruction', section: 'T1', offset: 80 });
    const ahead = t.plant.beginFault({ kind: 'obstruction', section: 'T2', offset: 50 });
    t.to(200);
    const begun = (id: number) =>
      faults(t.plant.record).find((r) => r.id === id && r.phase === 'begin')?.approaching;
    const { braking } = t.train('A');
    const [first] = begun(under) ?? [];
    expect(first).toMatchObject({ train: 'A', metres: 0, braking });
    const t1 = t.plant.layout.sections.find((s) => s.id === 'T1')?.length ?? 0;
    // A crept on in the tick before the faults were carried out.
    const [behind] = begun(ahead) ?? [];
    expect(behind?.metres).toBeCloseTo(t1 - 100 + 50, 0);
    expect(behind?.speed).toBe(first?.speed);
    // Its head is in T1, not T2: no `headIn` there.
    expect(behind?.headIn).toBeUndefined();
    expect(first?.headIn).toBe(true);
  });
});

describe('the plant', () => {
  it('refuses a lie or obstruction it cannot carry out, at once', () => {
    const t = setup();
    const bad: unknown[] = [
      { kind: 'trackCircuitClear', section: 'T99' },
      { kind: 'trackCircuitClear' },
      // The double junction has no axle counters.
      { kind: 'axleCounterClear', section: 'T1' },
      { kind: 'axleCounterDisturbed', section: 'T1' },
      { kind: 'detectionStuck', points: 'P9', position: 'normal' },
      { kind: 'detectionStuck', points: 'P1', position: 'moving' },
      { kind: 'detectionStuck', points: 'P1' },
      { kind: 'detectionBypassed', points: 'P9' },
      { kind: 'obstruction', section: 'T99', offset: 1 },
      { kind: 'obstruction', section: 'T1', offset: -1 },
      { kind: 'obstruction', section: 'T1', offset: 401 },
      { kind: 'obstruction', section: 'T1', offset: Number.NaN },
      { kind: 'obstruction', section: 'T1' },
    ];
    for (const fault of bad) {
      expect(() => t.plant.beginFault(fault as RailwayFault), JSON.stringify(fault)).toThrow(
        RangeError,
      );
    }
    expect(t.plant.record).toEqual([]);
  });

  it('refuses an axle counter fault on a section with none, and takes one on a section with one', () => {
    const t = countedSetup();
    expect(() => t.plant.beginFault({ kind: 'axleCounterClear', section: 'T1' })).toThrow(
      /No axle counter on section T1/,
    );
    expect(() => t.plant.beginFault({ kind: 'axleCounterDisturbed', section: 'T2' })).not.toThrow();
  });
});
