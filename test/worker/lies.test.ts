// The panel's lies through the live run (milestone 5, T9): each fault the panel makes lands on
// the plant as its own kind, the view draws it, and the log says it began and ended. A lie under
// a train standing on the single line makes its area suspect the section, which the view shows
// and the log tells, and the section counts as occupied. What can't be made is ignored, with why.
import { describe, expect, it } from 'vitest';
import type { Command, LogEntry, TrainView } from '../../src/worker/index.js';
import { liveSetup } from './helpers.js';

type Setup = ReturnType<typeof liveSetup>;

const send = (s: Setup, command: Command): void => {
  s.run.receive({ type: 'command', command });
};

const lines = <K extends LogEntry['kind']>(s: Setup, kind: K) =>
  s.log().filter((e): e is Extract<LogEntry, { kind: K }> => e.kind === kind);

/** Paces until `done` holds, or fails after `ms` of virtual time. */
async function until(s: Setup, done: () => boolean, ms: number, what: string): Promise<void> {
  const by = s.virtual() + ms;
  while (!done()) {
    if (s.virtual() > by) throw new Error(`Never ${what}`);
    await s.pace(16);
  }
}

/** A train standing with its head on the single line's section `on`, if one is. */
const standingOn = (s: Setup, on: (section: string) => boolean): TrainView | undefined =>
  s.lastView().trains.find((t) => t.speed === 0 && on(t.sections.at(-1) ?? ''));

describe('lies on the panel', { timeout: 120_000 }, () => {
  it('makes a track circuit lie under a train on the single line, which its area suspects', async () => {
    const s = liveSetup();
    s.run.start({ seed: 1, speed: 64 });
    await s.paceUntil(60_000, [16]);
    await until(
      s,
      () => standingOn(s, (id) => id.startsWith('L_')) !== undefined,
      20 * 60_000,
      'stood on the single line',
    );
    const section = standingOn(s, (id) => id.startsWith('L_'))?.sections.at(-1) ?? '';
    send(s, { type: 'fault', fault: { kind: 'trackCircuitClear', section }, on: true });
    await until(
      s,
      () => s.lastView().sections[section]?.suspect !== undefined,
      30_000,
      `suspected ${section}`,
    );
    const view = s.lastView().sections[section];
    expect(view?.faults).toEqual(['trackCircuitClear']);
    // A suspect section counts as occupied, whatever its track circuit says.
    expect(view?.indication).toBe(true);
    expect(s.views().some((v) => v.sections[section]?.hidden === true)).toBe(true);
    expect(lines(s, 'fault')).toEqual([
      expect.objectContaining({ fault: 'trackCircuitClear', on: section, began: true }),
    ]);
    expect(lines(s, 'suspect')).toContainEqual(
      expect.objectContaining({ area: 'single', section }),
    );

    send(s, { type: 'fault', fault: { kind: 'trackCircuitClear', section }, on: false });
    await until(s, () => lines(s, 'fault').length === 2, 10_000, 'ended the lie');
    expect(lines(s, 'fault')[1]).toMatchObject({ on: section, began: false });
    await s.pace(16);
    expect(s.lastView().sections[section]?.faults).toBeUndefined();
    expect(s.lastView().incidents).toEqual([]);
  });

  it('makes each other fault where the panel offers it, and draws it', async () => {
    const s = liveSetup();
    s.run.start({ seed: 2, speed: 64 });
    await s.paceUntil(30_000, [16]);
    const points = Object.entries(s.lastView().points).find(([, p]) => p.lying !== 'moving');
    const [id, lying] = [points?.[0] ?? '', points?.[1].lying];
    send(s, { type: 'fault', fault: { kind: 'axleCounterDisturbed', section: 'L_T1' }, on: true });
    send(s, { type: 'fault', fault: { kind: 'axleCounterClear', section: 'L_T2' }, on: true });
    send(s, { type: 'fault', fault: { kind: 'obstruction', section: 'J_T15' }, on: true });
    send(s, { type: 'fault', fault: { kind: 'detectionStuck', points: id }, on: true });
    send(s, { type: 'fault', fault: { kind: 'detectionBypassed', points: 'T_P1' }, on: true });
    await until(s, () => lines(s, 'fault').length === 5, 10_000, 'made all five');
    await s.pace(16);
    const view = s.lastView();
    expect(view.sections['L_T1']?.faults).toEqual(['axleCounterDisturbed']);
    expect(view.sections['L_T1']?.axleCounter?.disturbed).toBe(true);
    expect(view.sections['L_T2']?.faults).toEqual(['axleCounterClear']);
    expect(view.sections['J_T15']?.obstruction).toBeGreaterThan(0);
    expect(view.sections['J_T15']?.occupied).toBe(true);
    expect(view.points[id]?.fault).toEqual({ kind: 'detectionStuck', position: lying });
    expect(view.points['T_P1']?.fault).toEqual({ kind: 'detectionBypassed' });
    expect(lines(s, 'ignored')).toEqual([]);
  });

  it('ignores what it can’t make, and says why', async () => {
    const s = liveSetup();
    s.run.start({ seed: 3, speed: 64 });
    const why = () => lines(s, 'ignored').map((l) => l.why);
    send(s, { type: 'fault', fault: { kind: 'trackCircuitClear', section: 'nope' }, on: true });
    send(s, { type: 'fault', fault: { kind: 'axleCounterClear', section: 'J_T1' }, on: true });
    send(s, { type: 'fault', fault: { kind: 'detectionBypassed', points: 'nope' }, on: true });
    send(s, { type: 'fault', fault: { kind: 'trackCircuitClear', section: 'L_T5' }, on: false });
    send(s, { type: 'fault', fault: { kind: 'trackCircuitClear', section: 'L_T5' }, on: true });
    send(s, { type: 'fault', fault: { kind: 'trackCircuitClear', section: 'L_T5' }, on: true });
    send(s, { type: 'fault', fault: null, on: true } as unknown as Command);
    send(s, { type: 'fault', fault: { kind: 'lies', section: 'L_T5' }, on: true } as never);
    await s.pace(16);
    expect(why()).toEqual([
      'There is no section nope',
      'J_T1 has no axle counter',
      'There are no points nope',
      'There is no such fault on L_T5 to end',
      'That fault is already on L_T5',
      'Not a command the railway knows',
      'Not a command the railway knows',
    ]);
  });
});
