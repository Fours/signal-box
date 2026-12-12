// The panel's view is built from what the railway recorded, never by asking the control system
// (decision 0017). Its interlocking part, folded from each area's journal, is what `statusOf`
// draws of the area's live state, read with Backstage, which only watches, at every pace. It says
// which node runs each area and train as their own statuses do, and none for an area whose node is
// dead, until it fails over. And building it changes nothing: a run with a view every pace has the
// same plant record as one with none.
import type { ActorSystem } from '@kylewillett/troupe';
import { backstage, type ActorInfo, type BackstageSource } from '@kylewillett/troupe/backstage';
import { describe, expect, it } from 'vitest';
import type { TrainId } from '../../src/field/index.js';
import {
  areaModel,
  areaStreamId,
  statusOf,
  type AreaState,
  type AreaStatus,
} from '../../src/interlocking/index.js';
import type { PlantRecord } from '../../src/plant/index.js';
import type { TrainStatus } from '../../src/train/index.js';
import {
  buildView,
  INITIAL_DISPATCHER_STATE,
  type PanelView,
  type ScriptEntry,
} from '../../src/index.js';
import { liveSetup, plan } from './helpers.js';

const { layout } = plan;
const areas = layout.areas.map((a) => a.id);
const models = new Map(areas.map((a) => [a, areaModel(layout, a)]));

/** Backstage on each node's current start, made again when a node starts again. */
function inspectors() {
  const sources = new Map<ActorSystem, BackstageSource>();
  const sourceOf = (system: ActorSystem): BackstageSource => {
    let source = sources.get(system);
    if (source === undefined) {
      source = backstage(system);
      sources.set(system, source);
    }
    return source;
  };
  return {
    /** The actors of a system, as its `hello` lists them now. */
    actors(system: ActorSystem): readonly ActorInfo[] {
      let actors: readonly ActorInfo[] = [];
      sourceOf(system).connect((frame) => {
        if (frame.type === 'hello') actors = frame.actors;
      })();
      return actors;
    },
    /** A running persistent actor's live state, read without a message. */
    async state(system: ActorSystem, path: string): Promise<unknown> {
      const response = await sourceOf(system).request({ type: 'state', path });
      if (!response.ok || response.type !== 'state') throw new Error(`No state for ${path}`);
      return (response.state as { state: unknown }).state;
    },
    close() {
      for (const source of sources.values()) source.close();
    },
  };
}

describe('the view, from what the railway recorded', { timeout: 180_000 }, () => {
  it("folds each area's journal to what statusOf draws of its live state, at every pace", async () => {
    const s = liveSetup();
    s.run.start({ seed: 5, speed: 64 });
    const inspect = inspectors();
    let compared = 0;
    let paces = 0;
    for (; s.virtual() < 900_000; paces += 1) {
      // A node dies and starts again, so its areas restart from their journals elsewhere.
      if (paces === 300)
        s.run.receive({ type: 'command', command: { type: 'killNode', node: 'node-1' } });
      if (paces === 500)
        s.run.receive({ type: 'command', command: { type: 'startNode', node: 'node-1' } });
      await s.pace(16);
      const { recorded, network } = s.current();
      if (recorded === null) continue;
      for (const area of areas) {
        const node = recorded.holders.areas[area] ?? null;
        if (node === null) continue;
        const { system } = network.node(node);
        const actor = inspect
          .actors(system)
          .find((a) => a.persistenceId === areaStreamId(layout, area) && a.status === 'running');
        if (actor === undefined) continue;
        const state = (await inspect.state(system, actor.path)) as AreaState;
        const model = models.get(area);
        if (model === undefined) throw new Error(area);
        expect(recorded.areas[area]).toEqual(statusOf(model, state));
        compared += 1;
      }
    }
    inspect.close();
    // Nearly every area at nearly every pace: all but those failing over.
    expect(compared).toBeGreaterThan(paces * areas.length * 0.8);
    // And the view drew it: what the areas know is in the sections, routes and signals.
    const view = s.lastView();
    expect(Object.values(view.sections).some((x) => x.indication === true)).toBe(true);
    expect(Object.values(view.routes).some((r) => r.phase !== 'unset')).toBe(true);
    expect(Object.values(view.signals).some((x) => x.aspect === 'proceed')).toBe(true);
  });

  it('says which node runs each area and train, as their statuses do, and none for a dead node', async () => {
    const s = liveSetup();
    s.run.start({ seed: 6, speed: 64 });

    /** Every area's and train's own status, asked while the railway runs on. */
    const statuses = async () => {
      const { network } = s.current();
      const trains = Object.keys(network.plant.snapshot().trains);
      const asks = Promise.all([
        Promise.all(
          areas.map((a) =>
            network.areas.ref(a).ask<AreaStatus>((replyTo) => ({ type: 'status', replyTo }), {
              timeoutMs: 5_000,
            }),
          ),
        ),
        Promise.all(
          trains.map((t) =>
            network.trains.ref(t).ask<TrainStatus>((replyTo) => ({ type: 'status', replyTo }), {
              timeoutMs: 5_000,
            }),
          ),
        ),
      ]);
      const done = { now: false };
      void asks.finally(() => {
        done.now = true;
      });
      while (!done.now) await s.pace(1);
      const [areaStatuses, trainStatuses] = await asks;
      // One more pace, so the view is of the moment they answered.
      await s.pace(1);
      return { areaStatuses, trainStatuses };
    };

    const expectAsStatuses = async () => {
      const { areaStatuses, trainStatuses } = await statuses();
      const view = s.lastView();
      for (const st of areaStatuses) expect(view.areas[st.area]?.node).toBe(st.node);
      const nodeOf = new Map<TrainId, string | null>(view.trains.map((t) => [t.id, t.node]));
      for (const st of trainStatuses) expect(nodeOf.get(st.train)).toBe(st.node);
      return { view, trains: trainStatuses.length };
    };

    // Trains on the railway, every area and train running somewhere.
    await s.paceUntil(240_000, [16]);
    const before = await expectAsStatuses();
    expect(before.trains).toBeGreaterThan(0);
    expect(Object.values(before.view.areas).every((a) => a.node !== null)).toBe(true);

    // A node holding an area dies: its areas have no interlocking running until they fail over.
    const victim = Object.values(before.view.areas)[0]?.node ?? '';
    const held = areas.filter((a) => before.view.areas[a]?.node === victim);
    s.run.receive({ type: 'command', command: { type: 'killNode', node: victim } });
    await s.pace(16);
    const dead = s.lastView();
    for (const a of held) expect(dead.areas[a]?.node).toBeNull();
    for (const t of dead.trains) expect(t.node).not.toBe(victim);
    expect(dead.nodes.find((n) => n.name === victim)?.alive).toBe(false);

    // Once they have, the view says where, as their statuses do.
    const at = s.virtual();
    await s.paceUntil(at + 60_000, [16]);
    const after = await expectAsStatuses();
    for (const a of held) {
      expect(after.view.areas[a]?.node).not.toBeNull();
      expect(after.view.areas[a]?.node).not.toBe(victim);
    }
  });

  it('asks no entity anything: a run with a view every pace has the plant record of one with none', async () => {
    const train = [...plan.trains.keys()][0] ?? '';
    const section = layout.sections[5]?.id ?? '';
    // The radio is cut for less than the train's 60 s authority: a longer cut can deadlock the
    // single line, which is the spec's open question 9, for T6.
    const script: ScriptEntry[] = [
      { at: 120_000, command: { type: 'killNode', node: 'node-2' } },
      { at: 150_000, command: { type: 'cutRadio', train, cut: true } },
      { at: 180_000, command: { type: 'failTrackCircuit', section, failed: true } },
      { at: 240_000, command: { type: 'startNode', node: 'node-2' } },
      { at: 190_000, command: { type: 'cutRadio', train, cut: false } },
      { at: 300_000, command: { type: 'failTrackCircuit', section, failed: false } },
    ];
    const END = 1_200_000;
    const upToEnd = (record: readonly PlantRecord[]) => record.filter((r) => r.at <= END);
    const run = async (views: boolean) => {
      const s = liveSetup({ views });
      s.run.start({ seed: 9, speed: 64, script });
      await s.paceUntil(END, [16]);
      return { record: upToEnd(s.current().network.plant.record), views: s.views() };
    };
    const withViews = await run(true);
    const without = await run(false);
    expect(withViews.views.length).toBeGreaterThan(500);
    expect(without.views).toEqual([]);
    expect(withViews.record.length).toBeGreaterThan(200);
    expect(without.record).toEqual(withViews.record);
  });
});

describe('buildView', () => {
  it('counts what no area has journaled as unknown, and every signal it commands nothing for as at danger', () => {
    const plant = {
      at: 0,
      sections: Object.fromEntries(layout.sections.map((x) => [x.id, { occupied: false }])),
      points: Object.fromEntries(layout.points.map((x) => [x.id, { lying: 'normal' }])),
      signals: Object.fromEntries(layout.signals.map((x) => [x.id, { lamp: 'danger' }])),
      trains: {},
      contacts: [],
      cutRadios: [],
      failedTrackCircuits: [layout.sections[0]?.id ?? ''],
    } as never;
    const view: PanelView = buildView(
      layout,
      {
        plant,
        areas: {},
        dispatcher: { ...INITIAL_DISPATCHER_STATE, paused: true },
        holders: { areas: {}, trains: {}, dispatcher: null },
      },
      { at: 5, rate: 1, speed: 1, live: false, nodes: [], incidents: [] },
    );
    expect(Object.values(view.sections).every((x) => x.indication === 'unknown')).toBe(true);
    expect(view.sections[layout.sections[0]?.id ?? '']?.failed).toBe(true);
    expect(
      Object.values(view.points).every((x) => x.detected === 'unknown' && x.wanted === null),
    ).toBe(true);
    expect(Object.values(view.signals).every((x) => x.aspect === 'danger')).toBe(true);
    expect(Object.values(view.routes).every((x) => x.phase === 'unset')).toBe(true);
    expect(Object.values(view.areas).every((x) => x.node === null)).toBe(true);
    expect(view.dispatcher).toEqual({ on: false, node: null });
    expect(view.live).toBe(false);
  });
});
