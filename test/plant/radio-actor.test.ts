// The radio actor: one train's link to the areas, the only way between its computer and them
// (decision 0001). It carries messages both ways after radioLatencyMs, drops them while the
// plant says the link is cut, and the plant records each cut and restore.
import { isJsonValue, jsonProblem, type ActorRef, type SystemEvent } from '@kylewillett/troupe';
import { createTestKit, seededRandom, type TestKit } from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RadioDownlink, RadioMsg, RadioUplink } from '../../src/field/index.js';
import {
  createPlant,
  DEFAULT_RADIO_LATENCY_MS,
  radioActor,
  type RadioActorOptions,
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

function setup(options: RadioActorOptions = {}) {
  const plant = createPlant({
    layout: builtIn('double-junction'),
    scheduler: kit.scheduler,
    random: seededRandom(1),
  });
  plant.placeTrain(train('A', { section: 'T1', offset: 100, direction: 'up' }, { driver: 'cab' }));
  const radio: ActorRef<RadioMsg> = kit.system.spawn(radioActor(plant, 'A', options), 'radio-A');
  const computer = kit.probe<RadioDownlink>('computer');
  const area = kit.probe<RadioUplink>('area');
  radio.tell({ type: 'subscribe', train: 'A', replyTo: computer.ref });
  let seq = 0;
  return {
    plant,
    radio,
    computer,
    area,
    async to(ms: number): Promise<void> {
      await kit.advance(ms - kit.scheduler.now());
    },
    /** The computer sends a report to the area over the radio. */
    report(): void {
      seq += 1;
      radio.tell({
        type: 'uplink',
        to: area.ref,
        message: {
          type: 'report',
          train: 'A',
          seq,
          sentAt: kit.scheduler.now(),
          head: { section: 'T1', offset: 100, direction: 'up' },
          speed: 0,
          length: 50,
          holds: 0,
          // The computer's own ref: the radio puts its own in its place.
          replyTo: computer.ref,
        },
      });
    },
  };
}

const authority = (inReplyTo: number): RadioDownlink => ({
  type: 'authority',
  area: 'dj',
  inReplyTo,
  version: 1,
  steps: [{ section: 'T1', direction: 'up' }],
  end: { signal: 'S1' },
  ttlMs: 60_000,
});

describe('the radio actor', () => {
  it('carries a report to the area after radioLatencyMs, and the answer back after as long again', async () => {
    expect(DEFAULT_RADIO_LATENCY_MS).toBe(100);
    const t = setup();
    await t.to(1_000);
    t.report();
    await t.to(1_099);
    expect(t.area.messages()).toEqual([]);
    await t.to(1_100);
    const [report] = t.area.messages();
    expect(report).toMatchObject({ type: 'report', seq: 1 });
    // The answer goes back through the radio, not straight to the computer.
    expect(report?.replyTo.path).toBe(t.radio.path);
    report?.replyTo.tell(authority(1));
    await t.to(1_199);
    expect(t.computer.messages()).toEqual([]);
    await t.to(1_200);
    expect(t.computer.messages()).toEqual([authority(1)]);
  });

  it('takes the latency it is given', async () => {
    const t = setup({ latencyMs: 250 });
    await t.to(100);
    t.report();
    t.radio.tell({ type: 'noAuthority', area: 'dj', inReplyTo: 0, why: 'unregistered' });
    await t.to(349);
    expect([...t.area.messages(), ...t.computer.messages()]).toEqual([]);
    await t.to(350);
    expect(t.area.messages()).toHaveLength(1);
    expect(t.computer.messages()).toEqual([
      { type: 'noAuthority', area: 'dj', inReplyTo: 0, why: 'unregistered' },
    ]);
  });

  it('drops everything both ways while the link is cut, and the plant records each cut and restore', async () => {
    const t = setup();
    await t.to(1_000);
    t.plant.cutRadio('A', true);
    await t.to(1_100);
    for (let ms = 1_100; ms < 3_000; ms += 500) {
      await t.to(ms);
      t.report();
      t.radio.tell(authority(0));
    }
    await t.to(4_000);
    expect(t.area.messages()).toEqual([]);
    expect(t.computer.messages()).toEqual([]);
    expect(t.plant.radio.isCut('A')).toBe(true);

    t.plant.cutRadio('A', false);
    await t.to(4_100);
    t.report();
    t.radio.tell(authority(0));
    await t.to(4_200);
    expect(t.area.messages()).toHaveLength(1);
    expect(t.computer.messages()).toHaveLength(1);
    expect(t.plant.record.filter((r) => r.type === 'radioCut')).toEqual([
      { at: 1_100, type: 'radioCut', train: 'A', cut: true },
      { at: 4_100, type: 'radioCut', train: 'A', cut: false },
    ]);
  });

  it('loses what a radioLoss drops as it is sent, both ways, and nothing once it ends', async () => {
    const t = setup();
    await t.to(1_000);
    const id = t.plant.beginFault({ kind: 'radioLoss', train: 0, loss: 1 });
    await t.to(1_100);
    t.report();
    t.radio.tell(authority(0));
    await t.to(2_000);
    expect([...t.area.messages(), ...t.computer.messages()]).toEqual([]);
    t.plant.endFault(id);
    await t.to(2_100);
    t.report();
    t.radio.tell(authority(0));
    await t.to(2_200);
    expect(t.area.messages()).toHaveLength(1);
    expect(t.computer.messages()).toHaveLength(1);
  });

  it('delays each message by what a radioDelay draws, so they can arrive out of order', async () => {
    const t = setup();
    await t.to(1_000);
    const id = t.plant.beginFault({ kind: 'radioDelay', train: 0, maxMs: 5_000 });
    await t.to(1_100);
    for (let i = 0; i < 10; i++) {
      t.report();
      await t.to(1_200 + i * 100);
    }
    await t.to(8_000);
    const seqs = t.area.messages().map((m) => m.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(seqs).not.toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    t.plant.endFault(id);
    await t.to(8_100);
    t.report();
    await t.to(8_200);
    expect(t.area.messages().at(-1)?.seq).toBe(11);
  });

  it('drops a message on the air when the link is cut before it arrives', async () => {
    const t = setup({ latencyMs: 300 });
    await t.to(1_000);
    t.report();
    t.radio.tell(authority(0));
    t.plant.cutRadio('A', true);
    await t.to(2_000);
    expect([...t.area.messages(), ...t.computer.messages()]).toEqual([]);
  });

  it('records a cut once, however often it is asked for, and rejects an unknown train at once', async () => {
    const t = setup();
    t.plant.cutRadio('A', true);
    t.plant.cutRadio('A', true);
    await t.to(100);
    t.plant.cutRadio('A', true);
    await t.to(200);
    expect(t.plant.record.filter((r) => r.type === 'radioCut')).toHaveLength(1);
    expect(() => {
      t.plant.cutRadio('nobody', true);
    }).toThrow(RangeError);
  });

  it('drops a downlink before its computer subscribes, and passes them to the latest subscriber only', async () => {
    const plant = createPlant({
      layout: builtIn('double-junction'),
      scheduler: kit.scheduler,
      random: seededRandom(1),
    });
    const radio = kit.system.spawn(radioActor(plant, 'A'), 'radio-A');
    const first = kit.probe<RadioDownlink>('first');
    const second = kit.probe<RadioDownlink>('second');
    radio.tell(authority(1));
    await kit.advance(200);
    radio.tell({ type: 'subscribe', train: 'A', replyTo: first.ref });
    radio.tell(authority(2));
    await kit.advance(200);
    radio.tell({ type: 'subscribe', train: 'A', replyTo: second.ref });
    radio.tell(authority(3));
    await kit.advance(200);
    expect(first.messages()).toEqual([authority(2)]);
    expect(second.messages()).toEqual([authority(3)]);
  });

  it('logs and drops a subscription for another train', async () => {
    const t = setup();
    const other = kit.probe<RadioDownlink>('other');
    t.radio.tell({ type: 'subscribe', train: 'B', replyTo: other.ref });
    t.radio.tell(authority(0));
    await t.to(500);
    expect(kit.logs.filter((l) => l.level === 'warn').map((l) => l.msg)).toEqual([
      'Dropped a subscription for another train',
    ]);
    expect(other.messages()).toEqual([]);
    expect(t.computer.messages()).toHaveLength(1);
  });

  it('rejects a latencyMs that is not a whole number of ms at once', () => {
    const t = setup();
    for (const latencyMs of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => radioActor(t.plant, 'A', { latencyMs })).toThrow(RangeError);
    }
  });

  it('sends only JSON values plus refs, every message through the radio', async () => {
    const delivered: unknown[] = [];
    const off = kit.system.events.subscribe(
      (e: SystemEvent) => {
        if (e.type === 'delivered') delivered.push(e.message);
      },
      { messages: true },
    );
    const t = setup();
    for (let ms = 0; ms < 2_000; ms += 500) {
      await t.to(ms);
      t.report();
      t.radio.tell(authority(ms));
      t.radio.tell({ type: 'noAuthority', area: 'dj', inReplyTo: ms, why: 'left' });
    }
    await t.to(3_000);
    off();
    const sent = [...delivered, ...t.area.messages(), ...t.computer.messages()];
    const types = new Set(sent.map((m) => (m as { type: string }).type));
    expect([...types].sort()).toEqual([
      'authority',
      'deliverDown',
      'deliverUp',
      'noAuthority',
      'report',
      'subscribe',
      'uplink',
    ]);
    for (const message of sent) {
      const plain = withoutRefs(message);
      expect(jsonProblem(plain)).toBeUndefined();
      expect(isJsonValue(plain)).toBe(true);
    }
  });
});
