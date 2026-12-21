// What the panel's view says of the lies (milestone 5, T9), as plain values milestone 6's scene
// can read too: the plant's record replayed into axle counters and the faults the panel draws,
// whether each lie hides something; and the view of each, beside what the area suspects, points
// it holds out of correspondence and trains it holds under an emergency stop. Then the log's
// lines for the plant's record and the areas' journals, and the faults the panel can make.
import { describe, expect, it } from 'vitest';
import { areaModel, statusOf, type InterlockingEvent } from '../../src/interlocking/index.js';
import type { PlantRecord, PlantState, RailwayFault } from '../../src/plant/index.js';
import {
  areaLine,
  buildView,
  faultTarget,
  INITIAL_DISPATCHER_STATE,
  initialDiscrete,
  isShown,
  railwayFaultOf,
  recordLine,
  replayPlant,
  type AreaRecord,
  type PanelFault,
  type PlantDiscrete,
} from '../../src/index.js';
import { plan } from './helpers.js';

const { layout } = plan;

const viewOf = (plant: PlantDiscrete, areas: Readonly<Record<string, AreaRecord>> = {}) =>
  buildView(
    layout,
    {
      plant: { ...plant, trains: [] },
      areas,
      dispatcher: INITIAL_DISPATCHER_STATE,
      holders: { areas: {}, trains: {}, dispatcher: null },
    },
    { at: 0, rate: 1, speed: 1, live: true, nodes: [], incidents: [] },
  );

const begin = (at: number, id: number, fault: RailwayFault): PlantRecord => ({
  at,
  type: 'fault',
  id,
  phase: 'begin',
  fault,
});

describe('the plant replayed for the panel', () => {
  it('starts with each counted section’s axle counter at nothing, and no faults', () => {
    const start = initialDiscrete(layout);
    expect(Object.keys(start.axleCounters).sort()).toEqual(
      layout.sections
        .filter((s) => s.axleCounter === true)
        .map((s) => s.id)
        .sort(),
    );
    expect(start.axleCounters['L_T1']).toEqual({ count: 0, disturbed: false });
    expect(start.faults).toEqual([]);
  });

  it('keeps the counts, and each fault it draws from its beginning to its end', () => {
    const record: PlantRecord[] = [
      { at: 1, type: 'axleCount', section: 'L_T1', count: 1, disturbed: false, cause: 'counted' },
      begin(2, 1, { kind: 'trackCircuitClear', section: 'L_T5' }),
      begin(2, 2, { kind: 'lateBraking', train: 0, extraM: 100 }),
      begin(3, 3, { kind: 'obstruction', section: 'J_T15', offset: 40 }),
      {
        at: 3,
        type: 'fault',
        id: 4,
        phase: 'begin',
        fault: { kind: 'detectionBypassed', points: 'T_P1' },
        ignored: 'noTrain' as never,
      },
      { at: 4, type: 'hiding', fault: 1, hiding: true },
      {
        at: 5,
        type: 'fault',
        id: 3,
        phase: 'end',
        fault: { kind: 'obstruction', section: 'J_T15', offset: 40 },
      },
      { at: 9, type: 'axleCount', section: 'L_T1', count: 0, disturbed: true, cause: 'disturbed' },
    ];
    const start = initialDiscrete(layout);
    const at4 = replayPlant(start, record, 0, 4);
    expect(at4.axleCounters['L_T1']).toEqual({ count: 1, disturbed: false });
    // Only the faults the panel draws, and none the plant ignored.
    expect(at4.faults).toEqual([
      { id: 1, fault: { kind: 'trackCircuitClear', section: 'L_T5' }, hiding: true },
      { id: 3, fault: { kind: 'obstruction', section: 'J_T15', offset: 40 }, hiding: false },
    ]);
    const at9 = replayPlant(at4, record, 6, 9);
    expect(at9.faults.map((f) => f.id)).toEqual([1]);
    expect(at9.axleCounters['L_T1']).toEqual({ count: 0, disturbed: true });
    // Pure: what it started from is untouched.
    expect(start.faults).toEqual([]);
    expect(isShown({ kind: 'lateBraking', train: 0, extraM: 1 })).toBe(false);
  });
});

describe('the view of the lies', () => {
  it('draws each fault where it is, and says what a lie hides', () => {
    const plant: PlantDiscrete = {
      ...initialDiscrete(layout),
      axleCounters: {
        ...initialDiscrete(layout).axleCounters,
        L_T1: { count: 0, disturbed: true },
      },
      faults: [
        { id: 1, fault: { kind: 'trackCircuitClear', section: 'L_T5' }, hiding: true },
        { id: 2, fault: { kind: 'axleCounterDisturbed', section: 'L_T1' }, hiding: false },
        { id: 3, fault: { kind: 'obstruction', section: 'J_T15', offset: 40 }, hiding: false },
        {
          id: 4,
          fault: { kind: 'detectionStuck', points: 'T_P1', position: 'normal' },
          hiding: true,
        },
        { id: 5, fault: { kind: 'detectionBypassed', points: 'T_P2' }, hiding: false },
      ],
    };
    const view = viewOf(plant);
    expect(view.sections['L_T5']).toMatchObject({ faults: ['trackCircuitClear'], hidden: true });
    expect(view.sections['L_T1']).toMatchObject({
      faults: ['axleCounterDisturbed'],
      axleCounter: { count: 0, disturbed: true },
    });
    expect(view.sections['L_T1']).not.toHaveProperty('hidden');
    expect(view.sections['J_T15']).toMatchObject({ obstruction: 40 });
    expect(view.sections['J_T15']).not.toHaveProperty('faults');
    // A section with no axle counter has none in its view.
    expect(view.sections['J_T1']).not.toHaveProperty('axleCounter');
    expect(view.points['T_P1']).toMatchObject({
      fault: { kind: 'detectionStuck', position: 'normal' },
      hidden: true,
    });
    expect(view.points['T_P2']).toMatchObject({ fault: { kind: 'detectionBypassed' } });
    expect(view.points['T_P3']).not.toHaveProperty('fault');
  });

  it('says what the area suspects, which points it holds out of correspondence, and stops', () => {
    const model = areaModel(layout, 'single');
    const events: InterlockingEvent[] = [
      { type: 'started', correspondence: true },
      { type: 'sectionSuspect', section: 'L_T5', why: 'vanished', train: 'u2' },
    ];
    const state = events.reduce(model.onEvent, model.initial);
    const single = statusOf(model, state);
    const stopped: AreaRecord = {
      ...single,
      points: {
        ...single.points,
        L_P1: { detected: 'none', lockedBy: [], wanted: null, outOfCorrespondence: true },
      },
      trains: {
        u2: {
          version: 3,
          routes: [],
          steps: [],
          end: { kind: 'signal', signal: 'L_S1' } as never,
          replaced: null,
          emergency: {
            at: { section: 'L_T5', direction: 'up' },
            cause: { section: 'L_T6', why: 'occupied' },
          },
        },
      },
    };
    const view = buildView(
      layout,
      {
        plant: {
          ...initialDiscrete(layout),
          trains: [
            {
              id: 'u2',
              headcode: '2U02',
              length: 120,
              steps: [{ section: 'L_T5', direction: 'up' }],
              offset: 10,
              speed: 0,
              authority: null,
            },
            {
              id: 'u1',
              headcode: '2U01',
              length: 120,
              steps: [{ section: 'L_T1', direction: 'up' }],
              offset: 10,
              speed: 0,
              authority: null,
            },
          ],
        },
        areas: { single: stopped },
        dispatcher: INITIAL_DISPATCHER_STATE,
        holders: { areas: {}, trains: {}, dispatcher: null },
      },
      { at: 0, rate: 1, speed: 1, live: true, nodes: [], incidents: [] },
    );
    expect(view.sections['L_T5']?.suspect).toBe('vanished');
    expect(view.sections['L_T5']?.indication).toBe(true);
    expect(view.sections['L_T6']).not.toHaveProperty('suspect');
    expect(view.points['L_P1']?.outOfCorrespondence).toBe(true);
    expect(view.points['L_P2']).not.toHaveProperty('outOfCorrespondence');
    expect(view.trains.find((t) => t.id === 'u2')?.emergency).toEqual({
      section: 'L_T6',
      why: 'occupied',
    });
    expect(view.trains.find((t) => t.id === 'u1')).not.toHaveProperty('emergency');
  });
});

describe('the log’s lines', () => {
  const headcode = (train: string) => `hc-${train}`;

  it('tells the faults the panel draws, a radio and a track circuit, from the plant’s record', () => {
    expect(
      recordLine(begin(1, 1, { kind: 'obstruction', section: 'J_T15', offset: 4 }), headcode),
    ).toEqual({
      kind: 'fault',
      fault: 'obstruction',
      on: 'J_T15',
      began: true,
    });
    expect(
      recordLine(
        {
          at: 1,
          type: 'fault',
          id: 1,
          phase: 'end',
          fault: { kind: 'detectionBypassed', points: 'T_P1' },
        },
        headcode,
      ),
    ).toEqual({ kind: 'fault', fault: 'detectionBypassed', on: 'T_P1', began: false });
    expect(recordLine(begin(1, 1, { kind: 'radioCut', train: 0 }), headcode)).toBeNull();
    expect(
      recordLine(
        {
          ...begin(1, 1, { kind: 'trackCircuitClear', section: 'L_T5' }),
          ignored: 'x',
        } as unknown as PlantRecord,
        headcode,
      ),
    ).toBeNull();
    expect(recordLine({ at: 1, type: 'radioCut', train: 'u1', cut: true }, headcode)).toEqual({
      kind: 'radio',
      train: 'u1',
      headcode: 'hc-u1',
      cut: true,
    });
    expect(
      recordLine({ at: 1, type: 'trackCircuit', section: 'L_T5', failed: true }, headcode),
    ).toEqual({
      kind: 'trackCircuit',
      section: 'L_T5',
      failed: true,
    });
    expect(
      recordLine({ at: 1, type: 'occupancy', section: 'L_T5', occupied: true }, headcode),
    ).toBeNull();
  });

  it('tells what an area suspects and explains, its stops, and approach locking', () => {
    expect(
      areaLine(
        'single',
        { type: 'sectionSuspect', section: 'L_T8', why: 'vanished', train: 'u2' },
        headcode,
      ),
    ).toEqual({
      kind: 'suspect',
      area: 'single',
      section: 'L_T8',
      why: 'vanished',
      train: 'hc-u2',
    });
    expect(
      areaLine('single', { type: 'sectionSuspect', section: 'L_T8', why: 'detectors' }, headcode),
    ).toEqual({
      kind: 'suspect',
      area: 'single',
      section: 'L_T8',
      why: 'detectors',
    });
    expect(
      areaLine('single', { type: 'suspicionCleared', section: 'L_T8', why: 'sequence' }, headcode),
    ).toEqual({
      kind: 'suspicionCleared',
      area: 'single',
      section: 'L_T8',
      why: 'sequence',
    });
    const cause = { points: 'L_P1', why: 'outOfCorrespondence' } as const;
    expect(
      areaLine(
        'single',
        {
          type: 'emergencyStopped',
          train: 'u2',
          version: 4,
          at: { section: 'L_T5', direction: 'up' },
          cause,
        },
        headcode,
      ),
    ).toEqual({ kind: 'emergency', area: 'single', train: 'hc-u2', cause });
    expect(
      areaLine('single', { type: 'emergencyLifted', train: 'u2', version: 5 }, headcode),
    ).toEqual({
      kind: 'emergency',
      area: 'single',
      train: 'hc-u2',
      cause: null,
    });
    expect(
      areaLine(
        'single',
        { type: 'routeCancelled', route: 'L_S1-L_S3', setting: 1, approachLocked: true } as never,
        headcode,
      ),
    ).toMatchObject({ kind: 'approachLocked', route: 'L_S1-L_S3' });
    expect(
      areaLine(
        'single',
        { type: 'routeCancelled', route: 'L_S1-L_S3', setting: 1, approachLocked: false } as never,
        headcode,
      ),
    ).toBeNull();
    expect(areaLine('single', { type: 'cycle' } as never, headcode)).toBeNull();
  });
});

describe('the faults the panel makes', () => {
  const plant = (lying: 'normal' | 'moving') =>
    ({ points: { T_P1: { lying } } }) as unknown as PlantState;

  it('puts an obstruction halfway along its section, and sticks detection where points lie', () => {
    const j15 = layout.sections.find((s) => s.id === 'J_T15');
    expect(
      railwayFaultOf(layout, plant('normal'), { kind: 'obstruction', section: 'J_T15' }),
    ).toEqual({
      kind: 'obstruction',
      section: 'J_T15',
      offset: Math.round((j15?.length ?? 0) / 2),
    });
    expect(
      railwayFaultOf(layout, plant('normal'), { kind: 'detectionStuck', points: 'T_P1' }),
    ).toEqual({
      kind: 'detectionStuck',
      points: 'T_P1',
      position: 'normal',
    });
    expect(
      railwayFaultOf(layout, plant('moving'), { kind: 'detectionStuck', points: 'T_P1' }),
    ).toBe('T_P1 are moving: their detection sticks once they lie');
    expect(
      railwayFaultOf(layout, plant('normal'), {
        kind: 'lies',
        section: 'L_T5',
      } as unknown as PanelFault),
    ).toBe('Not a fault the panel makes');
  });

  it('says where a fault lands, or nowhere for one that isn’t', () => {
    expect(faultTarget({ kind: 'trackCircuitClear', section: 'L_T5' })).toBe('L_T5');
    expect(faultTarget({ kind: 'detectionBypassed', points: 'T_P1' })).toBe('T_P1');
    expect(
      faultTarget({ kind: 'trackCircuitClear', points: 'T_P1' } as unknown as PanelFault),
    ).toBeUndefined();
    expect(faultTarget(null as unknown as PanelFault)).toBeUndefined();
  });
});
