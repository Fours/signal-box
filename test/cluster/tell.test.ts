// What the processes say for the narrator (milestone 7, T4): each event once it's journaled, each
// change in what the dispatcher is refused, and what someone beside the line would see.
import { ManualScheduler } from '@kylewillett/troupe/testkit';
import { inMemoryPersistence } from '@kylewillett/troupe/persistence';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DISPATCHER_LOG, type Plant, type PlantRecord } from '../../src/index.js';
import { processLog, type Log } from '../../cluster/log.ts';
import { tellJournal, tellPlant } from '../../cluster/tell.ts';
import { builtIn } from '../plant/helpers.js';

let said: Record<string, unknown>[];
let log: Log;
beforeEach(() => {
  said = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    said.push(JSON.parse(String(text)) as Record<string, unknown>);
    return true;
  });
  log = processLog(new ManualScheduler());
});
afterEach(() => {
  vi.restoreAllMocks();
});
const evs = () => said.map((l) => l['ev']);

describe('what a node says it journaled', () => {
  const event = (type: string) => ({ event: { type }, version: 1, tags: [] });

  it('is each event, in order, once it’s stored', async () => {
    const { journal } = tellJournal(inMemoryPersistence({ clock: () => 0 }), log);
    await journal.append('area-network-single', 0, [event('started'), event('indicated')]);
    expect(said).toMatchObject([
      { ev: 'journaled', stream: 'area-network-single', event: { type: 'started' } },
      { ev: 'journaled', stream: 'area-network-single', event: { type: 'indicated' } },
    ]);
    expect(await journal.read('area-network-single', 1, 10)).toHaveLength(2);
  });

  it('is nothing for an append that was refused', async () => {
    const { journal } = tellJournal(inMemoryPersistence({ clock: () => 0 }), log);
    await expect(journal.append('area-network-single', 3, [event('started')])).rejects.toThrow(
      'expected',
    );
    expect(said).toEqual([]);
  });
});

it('says a refusal once, until the answer changes', () => {
  const refuse = (reason: string) => {
    const reply = { ok: false, refusal: { reason } };
    log.logger.debug(DISPATCHER_LOG.refused, { working: '2W00', route: 'L_S8-L_S2', reply });
  };
  refuse('conflict');
  refuse('conflict');
  refuse('pointsLocked');
  log.logger.debug('Something else', { working: '2W00' });
  expect(said.map((l) => [l['ev'], l['reply']])).toEqual([
    ['refused', { ok: false, refusal: { reason: 'conflict' } }],
    ['refused', { ok: false, refusal: { reason: 'pointsLocked' } }],
  ]);
});

describe('what the plant says', () => {
  /** A plant that only records what it's given, a tick at a time. */
  function plantOf() {
    const record: PlantRecord[] = [];
    let trains: Record<string, unknown> = {};
    let listen: (at: number) => void = () => undefined;
    const plant = {
      record,
      snapshot: () => ({ trains }),
      field: {
        onTick: (f: (at: number) => void) => {
          listen = f;
        },
      },
    };
    tellPlant(plant as unknown as Plant, builtIn('network'), log);
    return {
      tick(entries: readonly PlantRecord[], speeds: Record<string, number> = {}) {
        record.push(...entries);
        trains = Object.fromEntries(
          Object.entries(speeds).map(([id, speed]) => [
            id,
            { id, headcode: '2W00', speed, steps: [{ section: 'T_T7', direction: 'down' }] },
          ]),
        );
        listen(0);
      },
    };
  }
  const placed = (train: string, head: string): PlantRecord => ({
    at: 0,
    type: 'trainPlaced',
    train,
    headcode: '2W00',
    sections: [head],
    direction: 'down',
  });
  const entered = (train: string, section: string): PlantRecord => ({
    at: 0,
    type: 'trainEntered',
    train,
    section,
    direction: 'down',
  });

  it('is the signal a train passed, and not another whose routes begin on the same track', () => {
    const plant = plantOf();
    // T_S4 stands at the end of T_T7. T_S3's routes begin with T_T4 too, but from T_T5.
    plant.tick([placed('u2', 'T_T7')]);
    plant.tick([entered('u2', 'T_T6'), entered('u2', 'T_T4')]);
    expect(said.filter((l) => l['ev'] === 'trainPassed')).toMatchObject([
      { train: 'u2', headcode: '2W00', signal: 'T_S4', area: 'terminus' },
    ]);
  });

  it('is a train moving off and standing, once each', () => {
    const plant = plantOf();
    plant.tick([placed('u2', 'T_T7')], { u2: 0 });
    plant.tick([], { u2: 1 });
    plant.tick([], { u2: 2 });
    plant.tick([], { u2: 0 });
    expect(evs()).toEqual(['trainPlaced', 'trainMoving', 'trainStanding']);
  });

  it('is one line for an area’s signals that dropped together, and one for each lamp commanded', () => {
    const plant = plantOf();
    const lamp = (signal: string, lamp: 'proceed' | 'danger', cause: 'commanded' | 'holdExpired') =>
      ({ at: 0, type: 'lamp', signal, lamp, cause }) as const;
    plant.tick([lamp('L_S7', 'proceed', 'commanded')]);
    plant.tick([
      lamp('L_S7', 'danger', 'holdExpired'),
      lamp('L_S1', 'danger', 'holdExpired'),
      lamp('J_S1', 'danger', 'holdExpired'),
    ]);
    expect(said).toMatchObject([
      { ev: 'lamp', signal: 'L_S7', area: 'single', lamp: 'proceed' },
      { ev: 'signalsDropped', area: 'single', signals: ['L_S7', 'L_S1'] },
      { ev: 'signalsDropped', area: 'junction', signals: ['J_S1'] },
    ]);
  });

  it('is a cab braking, an incident and a train leaving, and nothing of the rest', () => {
    const plant = plantOf();
    plant.tick([
      placed('u2', 'T_T7'),
      { at: 0, type: 'occupancy', section: 'T_T7', occupied: true },
      { at: 0, type: 'cabHeld', train: 'u2', held: true },
      { at: 0, type: 'incident', kind: 'collision', trains: ['u1', 'u2'], sections: ['A', 'A'] },
      { at: 0, type: 'trainGone', train: 'u2', joint: 'J_J1' },
    ]);
    expect(said.slice(1)).toMatchObject([
      { ev: 'cabHeld', headcode: '2W00', held: true },
      { ev: 'incident', kind: 'collision' },
      { ev: 'trainGone', headcode: '2W00' },
    ]);
  });
});
