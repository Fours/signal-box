// The field actor: the only way between the plant and the control system (decisions 0001 and
// 0010). It reports each area's indications to its subscriber, in full at once and every cycleMs,
// and each change on the tick it happens, and it works the plant's controls when commanded.
import { isJsonValue, jsonProblem, type ActorRef, type SystemEvent } from '@kylewillett/troupe';
import {
  createTestKit,
  seededRandom,
  type TestKit,
  type TestProbe,
} from '@kylewillett/troupe/testkit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FieldMsg, FieldReport, Indication } from '../../src/field/index.js';
import { loadLayout, type Layout } from '../../src/layout/index.js';
import {
  createPlant,
  DEFAULT_CYCLE_MS,
  fieldActor,
  type FieldActorOptions,
  type Plant,
  type PlantOptions,
} from '../../src/plant/index.js';
import { builtIn } from './helpers.js';

let kit: TestKit;

beforeEach(() => {
  kit = createTestKit({ seed: 1 });
});

afterEach(async () => {
  await kit.shutdown();
});

interface Setup {
  plant: Plant;
  field: ActorRef<FieldMsg>;
  /** Moves virtual time to `ms`, running every tick and message on the way. */
  to(ms: number): Promise<void>;
  /**
   * Moves virtual time to `ms` one tick at a time, on the plant's ticks every 100 ms, and gives
   * what `probe` was sent at each tick where it was sent anything.
   */
  timeline(probe: Probe, ms: number): Promise<Map<number, FieldReport[]>>;
}

type Probe = TestProbe<FieldReport>;

function setup(
  layout: Layout = builtIn('double-junction'),
  options: Partial<Omit<PlantOptions, 'layout' | 'scheduler' | 'random'>> & FieldActorOptions = {},
): Setup {
  const { cycleMs, area, ...plantOptions } = options;
  const plant = createPlant({
    layout,
    scheduler: kit.scheduler,
    random: seededRandom(1),
    ...plantOptions,
  });
  const field = kit.system.spawn(
    fieldActor(plant, {
      ...(cycleMs === undefined ? {} : { cycleMs }),
      ...(area === undefined ? {} : { area }),
    }),
    'field',
  );
  const to = async (ms: number): Promise<void> => {
    await kit.advance(ms - kit.scheduler.now());
  };
  return {
    plant,
    field,
    to,
    async timeline(probe, ms) {
      const seen = new Map<number, FieldReport[]>();
      while (kit.scheduler.now() < ms) {
        await to(Math.floor(kit.scheduler.now() / 100) * 100 + 100);
        const got = probe.messages();
        if (got.length > 0) seen.set(kit.scheduler.now(), got);
      }
      return seen;
    },
  };
}

const probe = (name?: string): Probe => kit.probe<FieldReport>(name);

const changes = (area: string, ...values: Indication[]): FieldReport => ({
  type: 'indications',
  area,
  full: false,
  values,
});

const full = (plant: Plant, area: string): FieldReport => ({
  type: 'indications',
  area,
  full: true,
  values: plant.field.read(area),
});

/**
 * Two areas joined end to end, each with a set of points and a signal:
 *
 *   J1 ◂SA──A1── J2 ──A2── J3 ──B1── J4 ──B2──SB▸ J5
 *                  ╲ PA              ╱ PB
 *                   A3── J6      J7 ──B3
 */
function twoAreas(): Layout {
  const at: Record<string, [number, number]> = {
    J1: [0, 0],
    J2: [1, 0],
    J3: [2, 0],
    J4: [3, 0],
    J5: [4, 0],
    J6: [2, 1],
    J7: [2, 1.5],
  };
  const section = (id: string, area: string, from: string, to: string) => ({
    id,
    area,
    ends: [from, to],
    length: 500,
    path: [at[from], at[to]],
  });
  return loadLayout({
    id: 'two-areas',
    name: 'Two areas',
    description: 'Two areas joined end to end, for the field actor tests.',
    lineSpeed: 20,
    areas: [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ],
    joints: Object.entries(at).map(([id, xy]) => ({ id, at: xy })),
    sections: [
      section('A1', 'a', 'J1', 'J2'),
      section('A2', 'a', 'J2', 'J3'),
      section('A3', 'a', 'J2', 'J6'),
      section('B1', 'b', 'J3', 'J4'),
      section('B2', 'b', 'J4', 'J5'),
      section('B3', 'b', 'J7', 'J4'),
    ],
    points: [
      { id: 'PA', joint: 'J2', section: 'A1', toe: 'A1', normal: 'A2', reverse: 'A3' },
      { id: 'PB', joint: 'J4', section: 'B2', toe: 'B2', normal: 'B1', reverse: 'B3' },
    ],
    crossings: [],
    signals: [
      { id: 'SA', section: 'A1', end: 'J1', label: 'A' },
      { id: 'SB', section: 'B2', end: 'J5', label: 'B' },
    ],
    routes: [],
    overlap: 180,
    approach: 400,
  });
}

describe('the field actor', () => {
  it('reports in full at once, then each change on its tick, then in full every cycleMs', async () => {
    const t = setup(undefined, { points: { throwMs: [1_000, 1_000] } });
    const p = probe();
    t.field.tell({ type: 'subscribe', area: 'dj', replyTo: p.ref });
    t.field.tell({ type: 'throw', points: 'P1', to: 'reverse' });
    await kit.settle();
    expect(p.messages()).toEqual([full(t.plant, 'dj')]);

    const seen = await t.timeline(p, 200);
    t.plant.occupyByHand('T1', true);
    for (const [at, reports] of await t.timeline(p, 2_000)) seen.set(at, reports);

    // The motor starts on the tick at 100 and runs 1,000 ms, so P1 is detected on the tick at 1,100.
    expect(t.plant.record.filter((r) => r.type.startsWith('points'))).toEqual([
      { at: 100, type: 'pointsMoving', points: 'P1', to: 'reverse', throwMs: 1_000 },
      { at: 1_100, type: 'pointsDetected', points: 'P1', position: 'reverse' },
    ]);
    expect([...seen.keys()]).toEqual([100, 300, 500, 1_000, 1_100, 1_500, 2_000]);
    expect(seen.get(100)).toEqual([changes('dj', { kind: 'points', id: 'P1', detected: 'none' })]);
    expect(seen.get(300)).toEqual([changes('dj', { kind: 'section', id: 'T1', occupied: true })]);
    expect(seen.get(1_100)).toEqual([
      changes('dj', { kind: 'points', id: 'P1', detected: 'reverse' }),
    ]);
    for (const at of [500, 1_000, 1_500, 2_000]) {
      const [report] = seen.get(at) ?? [];
      expect(report).toMatchObject({ type: 'indications', area: 'dj', full: true });
      expect(report?.values).toHaveLength(16 + 4 + 8);
    }
    expect(seen.get(1_000)?.[0]?.values).toContainEqual({
      kind: 'points',
      id: 'P1',
      detected: 'none',
    });
    expect(seen.get(2_000)).toEqual([full(t.plant, 'dj')]);
  });

  it('takes cycleMs as an option, and reads 500 ms by default', async () => {
    expect(DEFAULT_CYCLE_MS).toBe(500);
    const t = setup(undefined, { cycleMs: 1_200 });
    const p = probe();
    t.field.tell({ type: 'subscribe', area: 'dj', replyTo: p.ref });
    await kit.settle();
    p.messages();
    const seen = await t.timeline(p, 4_000);
    expect([...seen.keys()]).toEqual([1_200, 2_400, 3_600]);
  });

  it('cycles each subscription from when it subscribed', async () => {
    const t = setup();
    await t.to(230);
    const p = probe();
    t.field.tell({ type: 'subscribe', area: 'dj', replyTo: p.ref });
    await kit.settle();
    expect(p.messages()).toHaveLength(1);
    const seen = await t.timeline(p, 2_000);
    // Subscribed at 230, so the first full report is on the first tick at or after 730.
    expect([...seen.keys()]).toEqual([800, 1_300, 1_800]);
  });

  it("tells each subscriber only its own area's objects", async () => {
    const t = setup(twoAreas());
    const a = probe('a');
    const b = probe('b');
    t.field.tell({ type: 'subscribe', area: 'a', replyTo: a.ref });
    t.field.tell({ type: 'subscribe', area: 'b', replyTo: b.ref });
    await kit.settle();
    const ids = (reports: FieldReport[]) => reports.flatMap((r) => r.values.map((v) => v.id));
    expect(ids(a.messages())).toEqual(['A1', 'A2', 'A3', 'PA', 'SA']);
    expect(ids(b.messages())).toEqual(['B1', 'B2', 'B3', 'PB', 'SB']);

    t.plant.occupyByHand('A2', true);
    t.field.tell({ type: 'throw', points: 'PB', to: 'reverse' });
    await t.to(100);
    expect(a.messages()).toEqual([changes('a', { kind: 'section', id: 'A2', occupied: true })]);
    expect(b.messages()).toEqual([changes('b', { kind: 'points', id: 'PB', detected: 'none' })]);

    await t.to(500);
    expect(ids(a.messages())).toEqual(['A1', 'A2', 'A3', 'PA', 'SA']);
    expect(ids(b.messages())).toEqual(['B1', 'B2', 'B3', 'PB', 'SB']);
  });

  it('replaces an area’s subscriber with a new subscription', async () => {
    const t = setup(twoAreas());
    const old = probe('old');
    const next = probe('next');
    const other = probe('other');
    t.field.tell({ type: 'subscribe', area: 'a', replyTo: old.ref });
    t.field.tell({ type: 'subscribe', area: 'b', replyTo: other.ref });
    await t.to(300);
    old.messages();
    other.messages();

    t.field.tell({ type: 'subscribe', area: 'a', replyTo: next.ref });
    await kit.settle();
    expect(next.messages()).toEqual([full(t.plant, 'a')]);

    t.plant.occupyByHand('A1', true);
    await t.to(1_000);
    old.expectNoMessage();
    expect(next.messages()).toEqual([
      changes('a', { kind: 'section', id: 'A1', occupied: true }),
      full(t.plant, 'a'), // at 800, 500 ms after it subscribed
    ]);
    // The other area's subscriber is untouched, and keeps its own cycle, at 500 and 1,000.
    expect(other.messages().map((r) => r.full)).toEqual([true, true]);
  });

  it("works the plant's controls, and a signal no longer commanded drops to danger after holdMs", async () => {
    const t = setup(undefined, { signals: { holdMs: 2_000 } });
    const p = probe();
    t.field.tell({ type: 'subscribe', area: 'dj', replyTo: p.ref });
    t.field.tell({ type: 'aspect', signal: 'S1', aspect: 'proceed' });
    t.field.tell({ type: 'throw', points: 'P2', to: 'reverse' });
    await kit.settle();
    p.messages();

    await t.to(100);
    expect(t.plant.snapshot().signals['S1']?.lamp).toBe('proceed');
    expect(t.plant.snapshot().points['P2']?.lying).toBe('moving');
    expect(p.messages()).toEqual([
      changes(
        'dj',
        { kind: 'points', id: 'P2', detected: 'none' },
        { kind: 'signal', id: 'S1', lamp: 'proceed' },
      ),
    ]);

    // Commanded at 0 and never again, so it drops on the tick at 2,000.
    await t.to(2_000);
    expect(t.plant.snapshot().signals['S1']?.lamp).toBe('danger');
    expect(t.plant.record.filter((r) => r.type === 'lamp')).toEqual([
      { at: 100, type: 'lamp', signal: 'S1', lamp: 'proceed', cause: 'commanded' },
      { at: 2_000, type: 'lamp', signal: 'S1', lamp: 'danger', cause: 'holdExpired' },
    ]);
    const lamps = p
      .messages()
      .flatMap((r) => r.values)
      .filter((v) => v.kind === 'signal' && v.id === 'S1');
    expect(lamps.at(-1)).toEqual({ kind: 'signal', id: 'S1', lamp: 'danger' });
  });

  it('holds a signal at proceed while it is commanded each cycle', async () => {
    const t = setup();
    for (let at = 0; at < 10_000; at += 500) {
      await t.to(at);
      t.field.tell({ type: 'aspect', signal: 'S5', aspect: 'proceed' });
    }
    await t.to(10_000);
    expect(t.plant.snapshot().signals['S5']?.lamp).toBe('proceed');
    expect(t.plant.record.filter((r) => r.type === 'lamp')).toHaveLength(1);
  });

  it('sends only JSON values plus refs, every message through the field', async () => {
    const delivered: unknown[] = [];
    const off = kit.system.events.subscribe(
      (e: SystemEvent) => {
        if (e.type === 'delivered') delivered.push(e.message);
      },
      { messages: true },
    );
    const t = setup(twoAreas());
    const a = probe('a');
    const b = probe('b');
    t.field.tell({ type: 'subscribe', area: 'a', replyTo: a.ref });
    t.field.tell({ type: 'subscribe', area: 'b', replyTo: b.ref });
    t.field.tell({ type: 'throw', points: 'PA', to: 'reverse' });
    t.field.tell({ type: 'aspect', signal: 'SB', aspect: 'proceed' });
    t.plant.occupyByHand('B1', true);
    await t.to(1_000);
    t.field.tell({ type: 'subscribe', area: 'a', replyTo: b.ref });
    await t.to(6_000);
    off();
    const sent = [...delivered, ...a.messages(), ...b.messages()];

    const types = new Set(sent.map((m) => (m as { type: string }).type));
    expect([...types].sort()).toEqual(['aspect', 'indications', 'subscribe', 'throw', 'tick']);
    for (const message of sent) {
      const plain = withoutRefs(message);
      expect(jsonProblem(plain)).toBeUndefined();
      expect(isJsonValue(plain)).toBe(true);
    }
  });

  it('logs and drops commands for objects or areas the plant does not have, and carries on', async () => {
    const t = setup();
    const p = probe();
    t.field.tell({ type: 'subscribe', area: 'nowhere', replyTo: p.ref });
    t.field.tell({ type: 'throw', points: 'P9', to: 'reverse' });
    t.field.tell({ type: 'aspect', signal: 'S9', aspect: 'proceed' });
    t.field.tell({ type: 'aspect', signal: 'S2', aspect: 'proceed' });
    t.field.tell({ type: 'subscribe', area: 'dj', replyTo: p.ref });
    await t.to(100);

    const warnings = kit.logs.filter((l) => l.level === 'warn').map((l) => l.msg);
    expect(warnings).toEqual([
      'Dropped a subscription to an unknown area',
      'Dropped a throw of unknown points',
      'Dropped an aspect for an unknown signal',
    ]);
    expect(kit.events.some((e) => e.type === 'failed')).toBe(false);
    expect(p.messages().map((r) => r.area)).toEqual(['dj', 'dj']);
    expect(t.plant.snapshot().signals['S2']?.lamp).toBe('proceed');
  });

  it('serves one area when given one, and drops subscriptions to the others', async () => {
    const t = setup(twoAreas(), { area: 'a' });
    const a = probe('a');
    const b = probe('b');
    t.field.tell({ type: 'subscribe', area: 'b', replyTo: b.ref });
    t.field.tell({ type: 'subscribe', area: 'a', replyTo: a.ref });
    await t.to(1_000);
    expect(kit.logs.filter((l) => l.level === 'warn').map((l) => l.msg)).toEqual([
      'Dropped a subscription to another area',
    ]);
    expect(b.messages()).toEqual([]);
    expect(new Set(a.messages().map((r) => r.area))).toEqual(new Set(['a']));
  });

  it('rejects an area the plant does not have at once', () => {
    const plant = createPlant({
      layout: builtIn('double-junction'),
      scheduler: kit.scheduler,
      random: seededRandom(1),
    });
    expect(() => fieldActor(plant, { area: 'nowhere' })).toThrow(RangeError);
    plant.stop();
  });

  it('stops hearing the plant once it stops', async () => {
    const t = setup();
    await t.to(300);
    kit.system.stop(t.field);
    await t.to(1_000);
    expect(kit.events.some((e) => e.type === 'deadLetter')).toBe(false);
  });

  it('rejects a cycleMs that is not a positive number at once', () => {
    const plant = createPlant({
      layout: builtIn('double-junction'),
      scheduler: kit.scheduler,
      random: seededRandom(1),
    });
    for (const cycleMs of [0, -500, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => fieldActor(plant, { cycleMs })).toThrow(RangeError);
    }
    plant.stop();
  });
});

/** The message with every ref in it replaced by a plain marker, so what's left must be JSON. */
function withoutRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutRefs);
  if (value !== null && typeof value === 'object') {
    if (typeof (value as { tell?: unknown }).tell === 'function') return { $ref: 'ref' };
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutRefs(v)]));
  }
  return value;
}
