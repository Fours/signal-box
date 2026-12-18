// The cab actor: the only way between a train's computer and its cab (decisions 0001 and 0010).
// It reports the train's odometry at once when the computer subscribes, on each tick it changed,
// and every cycleMs, and it passes the computer's controls to the plant.
import { isJsonValue, jsonProblem, type ActorRef, type SystemEvent } from '@kylewillett/troupe';
import { createTestKit, seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CabMsg, CabReport } from '../../src/field/index.js';
import {
  cabActor,
  createPlant,
  type CabActorOptions,
  type Plant,
  type TrainHead,
} from '../../src/plant/index.js';
import { builtIn, train } from './helpers.js';
import { withoutRefs } from './json.js';

let kit: TestKit;

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
});

afterEach(async () => {
  await kit.shutdown();
});

function setup(
  head: TrainHead = { section: 'T1', offset: 100, direction: 'up' },
  options: CabActorOptions = {},
) {
  const plant = createPlant({
    layout: builtIn('double-junction'),
    scheduler: kit.scheduler,
    random: seededRandom(1),
  });
  plant.placeTrain(train('A', head, { driver: 'cab' }));
  const cab: ActorRef<CabMsg> = kit.system.spawn(cabActor(plant, 'A', options), 'cab-A');
  const computer = kit.probe<CabReport>('computer');
  return {
    plant,
    cab,
    computer,
    async to(ms: number): Promise<void> {
      await kit.advance(ms - kit.scheduler.now());
    },
    subscribe(): void {
      cab.tell({ type: 'subscribe', train: 'A', replyTo: computer.ref });
    },
  };
}

const at = (plant: Plant) => plant.cab.read('A');

describe('the cab actor', () => {
  it('reports the train’s odometry at once when its computer subscribes', async () => {
    const t = setup();
    await t.to(100);
    t.subscribe();
    await t.to(100);
    expect(t.computer.messages()).toEqual([
      {
        type: 'odometry',
        train: 'A',
        at: 100,
        head: { section: 'T1', offset: 100, direction: 'up' },
        speed: 0,
        characteristics: {
          length: 50,
          maxSpeed: 30,
          acceleration: 1,
          braking: 1,
          emergencyBraking: 1,
        },
        display: null,
      },
    ]);
  });

  it('reports a standing train every cycleMs, and a moving one on every tick', async () => {
    const t = setup();
    await t.to(100);
    t.subscribe();
    await t.to(2_050);
    // At once at 100, then at 600, 1,100, 1,600: nothing changed between.
    expect(t.computer.messages()).toHaveLength(4);
    t.cab.tell({
      type: 'drive',
      basedOn: kit.scheduler.now(),
      train: 'A',
      targetSpeed: 10,
      authority: { end: { signal: 'S1' } },
    });
    await t.to(3_050);
    const moving = t.computer.messages();
    expect(moving.length).toBeGreaterThanOrEqual(9);
    expect(moving.at(-1)).toEqual(at(t.plant));
    expect(moving.at(-1)).toMatchObject({ display: { end: { signal: 'S1' } } });
  });

  it('passes its computer’s controls to the plant', async () => {
    const t = setup();
    t.subscribe();
    // From 100, once the train is on the railway.
    for (let ms = 100; ms < 7_000; ms += 500) {
      await t.to(ms);
      t.cab.tell({
        type: 'drive',
        basedOn: kit.scheduler.now(),
        train: 'A',
        targetSpeed: 5,
        authority: { end: { signal: 'S1' } },
      });
    }
    await t.to(7_000);
    expect(t.plant.snapshot().trains['A']?.speed).toBe(5);
    // Then it stops, and the cab falls to safe and brakes.
    await t.to(17_000);
    expect(t.plant.snapshot().trains['A']?.speed).toBe(0);
    t.cab.tell({ type: 'changeEnds', train: 'A' });
    await t.to(17_100);
    expect(t.plant.record.filter((r) => r.type === 'endsChanged')).toHaveLength(1);
    expect(t.computer.messages().at(-1)).toMatchObject({
      head: { direction: 'down' },
      display: null,
    });
  });

  it('tells its computer the train has gone, and drops controls for it from then on', async () => {
    const t = setup({ section: 'T5', offset: 390, direction: 'up' });
    t.subscribe();
    for (let ms = 100; ms < 20_000; ms += 500) {
      await t.to(ms);
      t.cab.tell({
        type: 'drive',
        basedOn: kit.scheduler.now(),
        train: 'A',
        targetSpeed: 20,
        authority: { end: { joint: 'J6' } },
      });
    }
    await t.to(20_000);
    expect(t.computer.messages().at(-1)).toEqual({ type: 'gone', train: 'A' });
    expect(kit.logs.filter((l) => l.level === 'warn')).toEqual([]);
  });

  it('logs and drops commands for another train, or that the cab refuses, and carries on', async () => {
    const t = setup();
    const other = kit.probe<CabReport>('other');
    t.cab.tell({ type: 'subscribe', train: 'B', replyTo: other.ref });
    t.cab.tell({
      type: 'drive',
      basedOn: kit.scheduler.now(),
      train: 'B',
      targetSpeed: 5,
      authority: null,
    });
    await t.to(100);
    t.cab.tell({
      type: 'drive',
      basedOn: kit.scheduler.now(),
      train: 'A',
      targetSpeed: -5,
      authority: null,
    });
    t.subscribe();
    await t.to(200);
    expect(kit.logs.filter((l) => l.level === 'warn').map((l) => l.msg)).toEqual([
      'Dropped a command for another train',
      'Dropped a command for another train',
      'Dropped a control the cab refused',
    ]);
    expect(kit.events.some((e) => e.type === 'failed')).toBe(false);
    expect(other.messages()).toEqual([]);
    expect(t.computer.messages()).toHaveLength(1);
  });

  it('reports to the latest subscriber only', async () => {
    const t = setup();
    const next = kit.probe<CabReport>('next');
    t.subscribe();
    await t.to(100);
    t.cab.tell({ type: 'subscribe', train: 'A', replyTo: next.ref });
    await t.to(100);
    t.computer.messages();
    await t.to(2_000);
    expect(t.computer.messages()).toEqual([]);
    expect(next.messages().length).toBeGreaterThan(1);
  });

  it('stops hearing the plant once it stops', async () => {
    const t = setup();
    await t.to(300);
    kit.system.stop(t.cab);
    await t.to(1_000);
    expect(kit.events.some((e) => e.type === 'deadLetter')).toBe(false);
  });

  it('rejects a cycleMs that is not a positive number at once', () => {
    const t = setup();
    for (const cycleMs of [0, -500, Number.NaN]) {
      expect(() => cabActor(t.plant, 'A', { cycleMs })).toThrow(RangeError);
    }
  });

  it('sends only JSON values plus refs, every message through the cab', async () => {
    const delivered: unknown[] = [];
    const off = kit.system.events.subscribe(
      (e: SystemEvent) => {
        if (e.type === 'delivered') delivered.push(e.message);
      },
      { messages: true },
    );
    const t = setup({ section: 'T4', offset: 200, direction: 'up' });
    t.subscribe();
    for (let ms = 100; ms < 20_000; ms += 500) {
      await t.to(ms);
      t.cab.tell({
        type: 'drive',
        basedOn: kit.scheduler.now(),
        train: 'A',
        targetSpeed: 20,
        authority: { end: { joint: 'J6' } },
      });
    }
    await t.to(25_000);
    t.cab.tell({ type: 'changeEnds', train: 'A' });
    await t.to(26_000);
    off();
    const sent = [...delivered, ...t.computer.messages()];
    const types = new Set(sent.map((m) => (m as { type: string }).type));
    expect([...types].sort()).toEqual([
      'changeEnds',
      'drive',
      'gone',
      'odometry',
      'subscribe',
      'tick',
    ]);
    for (const message of sent) {
      const plain = withoutRefs(message);
      expect(jsonProblem(plain)).toBeUndefined();
      expect(isJsonValue(plain)).toBe(true);
    }
  });
});
