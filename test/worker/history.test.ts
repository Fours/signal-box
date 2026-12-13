// The timeline's history (milestone 3, T7): the view from history at every sampled time of a run,
// faults and kills included, is the live view captured then, marked as the past; asking for one
// pauses the run, and back to live resumes it at its speed, with the railway where it was; what's
// older than the span kept is dropped, and the oldest view left is still right; and an incident
// stops the run where it happened. And a long visit starts a fresh run, and says so.
import { describe, expect, it } from 'vitest';
import { freshSeed, SAMPLE_MS } from '../../src/worker/index.js';
import type { PanelView, ScriptEntry } from '../../src/worker/index.js';
import { liveSetup } from './helpers.js';

type Setup = ReturnType<typeof liveSetup>;

/** A real gap that moves the run exactly a second of virtual time a pace at 4×. */
const SECOND_AT_4X = 250;

let asked = 0;

/** Asks the run for the view at railway time `at`, and waits for its answer. */
async function past(s: Setup, at: number): Promise<PanelView> {
  asked += 1;
  const ask = asked;
  s.run.receive({ type: 'viewAt', at, ask });
  for (let turns = 0; turns < 1_000; turns += 1) {
    const answer = s.posted.find((m) => m.type === 'past' && m.ask === ask);
    if (answer?.type === 'past') return answer.view;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`No answer to viewAt ${String(at)}`);
}

/** The live view, as the history should draw it: marked as the past, standing still. */
const asPast = (view: PanelView): PanelView => ({ ...view, live: false, rate: 0, speed: 0 });

describe('the history', { timeout: 300_000 }, () => {
  it('draws the view at every sampled time as the live view captured then, faults and kills included', async () => {
    const s = liveSetup();
    const script: ScriptEntry[] = [
      { at: 60_000, command: { type: 'dispatcher', on: false } },
      { at: 90_000, command: { type: 'dispatcher', on: true } },
      { at: 120_000, command: { type: 'killNode', node: 'node-2' } },
      { at: 150_000, command: { type: 'failTrackCircuit', section: 'L_T5', failed: true } },
      { at: 200_000, command: { type: 'cutRadio', train: 'u1', cut: true } },
      { at: 230_000, command: { type: 'startNode', node: 'node-2' } },
      { at: 260_000, command: { type: 'cutRadio', train: 'u1', cut: false } },
      { at: 280_000, command: { type: 'failTrackCircuit', section: 'L_T5', failed: false } },
    ];
    s.run.start({ seed: 1, speed: 4, script });
    await s.paceUntil(360_000, [SECOND_AT_4X]);
    const lines = s.log().map((e) => e.kind);
    // The faults really happened, and the areas failed over.
    expect(lines).toEqual(
      expect.arrayContaining(['node', 'trackCircuit', 'radio', 'failover', 'dispatcher']),
    );
    expect(lines).not.toContain('ignored');

    // The last live view at each railway time, from when the timetable started.
    const live = new Map<number, PanelView>();
    for (const view of s.views()) if (view.at > 0) live.set(view.at, view);
    expect(live.size).toBeGreaterThan(300);
    for (const [at, view] of live) {
      expect(await past(s, at), `at ${String(at)}`).toEqual(asPast(view));
    }
    // Each view differs from the one before it: these are moments, not one picture repeated.
    const trains = [...live.values()].map((v) => JSON.stringify(v.trains));
    expect(new Set(trains).size).toBeGreaterThan(200);

    // The moment a fault's line is told, the timeline's mark, shows the fault.
    for (const line of s.log()) {
      if (line.kind === 'node') {
        const then = await past(s, line.at);
        expect(then.nodes.find((n) => n.name === line.node)?.alive, line.node).toBe(line.alive);
        if (!line.alive) {
          expect(Object.values(then.areas).map((a) => a.node)).not.toContain(line.node);
          expect(then.dispatcher.node).not.toBe(line.node);
        }
      } else if (line.kind === 'trackCircuit') {
        expect((await past(s, line.at)).sections[line.section]?.failed).toBe(line.failed);
      } else if (line.kind === 'radio') {
        expect(line.headcode).toBe('1T01');
        const then = await past(s, line.at);
        expect(then.trains.find((t) => t.id === line.train)?.radioCut).toBe(line.cut);
      }
    }
  });

  it('pauses the run while the timeline looks back, and resumes at its speed, where it was', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 4 });
    await s.paceUntil(180_000, [SECOND_AT_4X]);
    const before = s.lastView();
    const at = s.virtual();
    const record = s.current().network.plant.record.length;

    const then = await past(s, before.at - 60_000);
    expect(then.live).toBe(false);
    expect(then.at).toBe(before.at - 60_000);
    for (let i = 0; i < 20; i += 1) await s.pace(SECOND_AT_4X);
    // Paused: nothing in the railway moved, and the live views say so.
    expect(s.virtual()).toBe(at);
    expect(s.current().network.plant.record.length).toBe(record);
    expect(s.lastView()).toMatchObject({ at: before.at, speed: 0, trains: before.trains });
    // Looking again keeps it paused, and keeps the speed to go back to.
    await past(s, before.at - 30_000);
    await s.pace(SECOND_AT_4X);
    expect(s.virtual()).toBe(at);

    s.run.receive({ type: 'live' });
    await s.pace(SECOND_AT_4X);
    expect(s.virtual()).toBe(at + 1_000);
    expect(s.lastView()).toMatchObject({ at: before.at + 1_000, speed: 4, live: true });
    // Live again, `live` does nothing.
    s.run.receive({ type: 'live' });
    await s.pace(SECOND_AT_4X);
    expect(s.lastView().speed).toBe(4);
  });

  it('takes a speed picked while looking back as the speed to go on at', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 4 });
    await s.paceUntil(60_000, [SECOND_AT_4X]);
    await past(s, 10_000);
    s.run.receive({ type: 'speed', speed: 16 });
    s.run.receive({ type: 'live' });
    await s.pace(SECOND_AT_4X);
    expect(s.lastView().speed).toBe(16);
  });

  it('drops what is older than the span it keeps, and the oldest view left is still right', async () => {
    const s = liveSetup({ historyMs: 120_000 });
    s.run.start({ seed: 1, speed: 4 });
    expect(s.posted[0]).toMatchObject({ type: 'ready', keeps: 120_000 });
    await s.paceUntil(400_000, [SECOND_AT_4X]);
    const history = s.current().history;
    const span = history?.span();
    expect(span).toEqual({ from: s.virtual() - 120_000, to: s.virtual() });
    // A sample a second, two checkpoints a span, and one kept before it to fold on from.
    expect(history?.size()).toMatchObject({ samples: 121 });
    expect(history?.size().checkpoints).toBeLessThanOrEqual(4);

    const oldest = await past(s, 0);
    const startsAt = s.current().network.timetableStartsAt() ?? 0;
    expect(oldest.at).toBe((span?.from ?? 0) - startsAt);
    const captured = s
      .views()
      .filter((v) => v.at === oldest.at)
      .at(-1);
    expect(captured).toBeDefined();
    expect(oldest).toEqual(asPast(captured as PanelView));
  });

  it('keeps nothing with views off, and says so when asked', async () => {
    const s = liveSetup({ views: false });
    s.run.start({ seed: 1, speed: 4 });
    await s.pace(SECOND_AT_4X);
    expect(s.current().history).toBeNull();
    s.run.receive({ type: 'viewAt', at: 0, ask: 1 });
    await s.pace(SECOND_AT_4X);
    expect(s.log()).toContainEqual(
      expect.objectContaining({ kind: 'ignored', why: 'This run keeps no history' }),
    );
  });

  it('refuses a time that is not one, and a viewAt before any run', async () => {
    const s = liveSetup();
    s.run.receive({ type: 'viewAt', at: 0, ask: 1 });
    expect(s.log()).toContainEqual(
      expect.objectContaining({ kind: 'ignored', why: 'No run has started' }),
    );
    s.run.start({ seed: 1, speed: 4 });
    s.run.receive({ type: 'viewAt', at: Number.NaN, ask: 2 });
    s.run.receive({ type: 'viewAt', at: 0, ask: 3 });
    await s.pace(SECOND_AT_4X);
    const why = s.log().flatMap((e) => (e.kind === 'ignored' ? [e.why] : []));
    expect(why).toContain('Not a time');
    // Asked before the first pace, there's nothing kept yet.
    expect(why).toContain('Nothing is kept yet');
  });

  it('throws at once for a span that is not one', () => {
    expect(() => liveSetup({ historyMs: 0 })).toThrow(RangeError);
  });
});

describe('an incident', { timeout: 60_000 }, () => {
  it('stops the run where it happened, and the log and the view say so', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 4 });
    // A train no one signals, driven past J1 at danger: the plant records a SPAD.
    const { plant } = s.current().network;
    plant.placeTrain({
      id: 'stray',
      headcode: '0Z99',
      length: 100,
      maxSpeed: 20,
      acceleration: 0.5,
      braking: 0.7,
      head: { section: 'J_T1', offset: 300, direction: 'up' },
      speed: 10,
    });
    plant.driveByHand('stray', 10);
    for (let i = 0; i < 60 && s.views().at(-1)?.incidents.length !== 1; i += 1) {
      await s.pace(SECOND_AT_4X);
    }
    const recorded = plant.record.find((e) => e.type === 'incident');
    expect(recorded).toMatchObject({ kind: 'spad', train: 'stray', signal: 'J_S1' });
    const stoppedAt = s.virtual();
    expect(stoppedAt - (recorded?.at ?? 0)).toBeLessThanOrEqual(SAMPLE_MS);
    expect(s.lastView()).toMatchObject({ speed: 0 });
    const line = s.log().find((e) => e.kind === 'incident');
    expect(line).toMatchObject({ incident: { kind: 'spad', train: 'stray' } });
    expect(s.lastView().incidents[0]?.at).toBe(line?.at);

    // It stays stopped until the visitor picks a speed.
    await s.pace(SECOND_AT_4X);
    expect(s.virtual()).toBe(stoppedAt);
    s.run.receive({ type: 'speed', speed: 4 });
    await s.pace(SECOND_AT_4X);
    expect(s.virtual()).toBeGreaterThan(stoppedAt);
  });
});

describe('a long visit', { timeout: 60_000 }, () => {
  it('starts a fresh run once the last has gone on long enough, on a seed drawn from it, and says so', async () => {
    const s = liveSetup({ freshAfterMs: 120_000 });
    s.run.start({ seed: 1, speed: 16 });
    const readies = () => s.posted.filter((m) => m.type === 'ready');
    for (let i = 0; i < 400 && readies().length < 2; i += 1) await s.pace(SECOND_AT_4X);
    expect(readies()).toHaveLength(2);
    expect(readies()[1]).toMatchObject({ seed: freshSeed(1) });
    expect(freshSeed(1)).not.toBe(1);
    expect(Number.isSafeInteger(freshSeed(1))).toBe(true);
    // The fresh run goes on at the speed the last had, from its start.
    expect(s.current()).toMatchObject({ seed: freshSeed(1), speed: 16 });
    await s.pace(SECOND_AT_4X);
    expect(s.virtual()).toBe(4_000);
    expect(s.log().at(-1)).toEqual({
      at: 0,
      kind: 'freshRun',
      seed: freshSeed(1),
      previous: 1,
      after: 120_000,
    });
  });

  it('throws at once for a limit that is not one', () => {
    expect(() => liveSetup({ freshAfterMs: -1 })).toThrow(RangeError);
  });
});
