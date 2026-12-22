// @vitest-environment jsdom
// Replay on the panel (milestone 4, T7), on hand-written replays: what a link's fragment asks to
// play, what a violation under way marks on the panel, what the log says of a replay as it plays,
// and the panel drawing a violation's objects, and nothing else, as broken.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { loadLayout, type Layout, type PanelView, type Replayed } from 'signal-box';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import network from '../../../layouts/network.json' with { type: 'json' };
import { Panel } from './Panel.tsx';
import { hashOf, replayFromHash, replayLog, replayMarks, violationAt } from './Replay.tsx';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const layout: Layout = loadLayout(network);

const replayed = (over: Partial<Replayed> = {}): Replayed => ({
  line: 'abc',
  recorded: null,
  seed: 16,
  mode: 'contract',
  plan: [{ at: 6_100, partition: [['node-1'], ['node-2']], ms: 2_900 }],
  from: 0,
  to: 240_000,
  violations: [
    {
      invariant: 'noOverrun',
      message: 'Train u2 passed the end of its authority, signal L_S6',
      at: 200_000,
      about: { trains: ['u2'], signals: ['L_S6'] },
    },
    {
      invariant: 'noConflictingRoutes',
      message: 'Area single holds two',
      at: 210_000,
      until: 215_000,
      about: { areas: ['single'], signals: ['L_S1', 'L_S6'] },
    },
  ],
  where: { area: 'junction' },
  expected: [],
  marks: [
    { at: 6_000, kind: 'fault', text: 'Partition' },
    { at: 9_000, kind: 'cleared', text: 'Over: Partition' },
    { at: 200_000, kind: 'violation', text: 'noOverrun: Train u2 passed' },
  ],
  recordedViolation: { invariant: 'noOverrun', message: 'Train u2 passed' },
  reproduced: true,
  message: 'reproduced',
  otherCode: null,
  ...over,
});

describe('a link', () => {
  it('asks for a line or a recorded run by its fragment, and nothing else', () => {
    expect(replayFromHash('#replay=eyJzZWVk')).toEqual({ kind: 'line', line: 'eyJzZWVk' });
    expect(replayFromHash('#recorded=no-conflict-check')).toEqual({
      kind: 'recorded',
      name: 'no-conflict-check',
    });
    expect(replayFromHash('#recorded=../etc')).toBeNull();
    expect(replayFromHash('#replay=')).toBeNull();
    expect(replayFromHash('')).toBeNull();
    expect(hashOf({ kind: 'line', line: 'x' })).toBe('#replay=x');
    expect(hashOf({ kind: 'recorded', name: 'y' })).toBe('#recorded=y');
  });
});

describe('a violation under way', () => {
  it('is what the violations at that moment are about, together', () => {
    const r = replayed();
    expect(violationAt(r, 199_999)).toBeUndefined();
    expect(violationAt(r, 200_000)).toMatchObject({ trains: ['u2'], signals: ['L_S6'] });
    expect(violationAt(r, 212_000)).toMatchObject({
      trains: ['u2'],
      signals: ['L_S6', 'L_S1'],
      areas: ['single'],
    });
    // One that doesn't say when it ended is drawn for half a minute.
    expect(violationAt(r, 216_000)?.areas).toEqual([]);
    expect(violationAt(r, 231_000)).toBeUndefined();
  });
});

describe("a replay's log", () => {
  it('tells each mark as it plays, the line first', () => {
    const r = replayed();
    expect(replayLog(r, 7_000).map((e) => (e.kind === 'note' ? e.text : ''))).toEqual([
      'Replaying seed 16 in contract mode, with 1 faults.',
      'Partition',
    ]);
    expect(replayLog(r, 240_000).at(-1)).toEqual({
      at: 200_000,
      kind: 'note',
      text: 'Violation: noOverrun: Train u2 passed',
    });
    expect(replayMarks(r)).toHaveLength(3);
  });

  it('says a recorded run plays as recorded, and a line from another commit may not', () => {
    const recorded = replayLog(replayed({ recorded: 'no-conflict-check' }), 0);
    const text = (e: (typeof recorded)[number] | undefined) => (e?.kind === 'note' ? e.text : '');
    expect(text(recorded[0])).toContain('recorded run no-conflict-check');
    const other = replayLog(replayed({ otherCode: 'abc1234' }), 0);
    expect(text(other[1])).toContain('commit abc1234');
  });

  it("says when a recorded run's own violation is one the invariants now expect", () => {
    const why =
      'u2 stands in it past the end of authority it overran, until a signaller sends it on';
    const r = replayed({
      recorded: 'overran-in-route',
      violations: [
        {
          invariant: 'noRoutesLeftLocked',
          message: 'Area single held L_S6-J_S10',
          at: 200_000,
          about: { areas: ['single'] },
          expected: why,
        },
      ],
      marks: [{ at: 200_000, kind: 'violation', text: 'noRoutesLeftLocked: Area single held' }],
    });
    const text = replayLog(r, 240_000).map((e) => (e.kind === 'note' ? e.text : ''));
    expect(text.slice(-2)).toEqual([
      'Violation: noRoutesLeftLocked: Area single held',
      `The site's invariants expect this one: ${why}`,
    ]);
    expect(replayLog(r, 199_000).map((e) => (e.kind === 'note' ? e.text : ''))).not.toContain(
      text.at(-1),
    );
  });

  it("says at the end when the line's violation didn't happen", () => {
    const r = replayed({ reproduced: false, violations: [], marks: [] });
    expect(replayLog(r, 239_000).some((e) => e.at === 240_000)).toBe(false);
    expect(replayLog(r, 240_000).at(-1)).toEqual({
      at: 240_000,
      kind: 'note',
      text: "The line's violation didn't happen here: noOverrun: Train u2 passed",
    });
  });
});

describe('the panel', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  const view: PanelView = {
    at: 200_000,
    rate: 0,
    speed: 0,
    live: false,
    sections: Object.fromEntries(
      layout.sections.map((s) => [
        s.id,
        { occupied: false, indication: false, lockedBy: [], failed: false },
      ]),
    ),
    points: Object.fromEntries(
      layout.points.map((p) => [
        p.id,
        { lying: 'normal', detected: 'normal', lockedBy: [], wanted: null },
      ]),
    ),
    signals: Object.fromEntries(
      layout.signals.map((s) => [s.id, { lamp: 'danger', aspect: 'danger' }]),
    ),
    routes: Object.fromEntries(layout.routeTable.map((r) => [r.id, { phase: 'unset' }])),
    trains: [
      {
        id: 'u2',
        headcode: '1T02',
        length: 120,
        sections: ['L_T1'],
        direction: 'up',
        offset: 100,
        speed: 20,
        authority: null,
        radioCut: false,
        node: 'node-3',
      },
    ],
    areas: {
      junction: { node: 'node-1' },
      single: { node: 'node-2' },
      terminus: { node: 'node-3' },
    },
    nodes: [],
    dispatcher: { on: true, node: 'node-2' },
    incidents: [],
  };

  it('draws what a violation is about as broken, and nothing else', () => {
    const points = layout.points[0]?.id ?? '';
    const section = layout.sections[0]?.id ?? '';
    act(() => {
      root.render(
        <Panel
          layout={layout}
          view={view}
          violation={{
            sections: [section],
            points: [points],
            signals: ['L_S6'],
            trains: ['u2'],
            areas: ['single'],
          }}
        />,
      );
    });
    const marked = [...container.querySelectorAll('[data-violation]')].map(
      (e) =>
        e.getAttribute('data-section') ??
        e.getAttribute('data-points') ??
        e.getAttribute('data-signal') ??
        e.getAttribute('data-train') ??
        e.getAttribute('data-area-label'),
    );
    expect(marked.sort()).toEqual([section, points, 'L_S6', 'u2', 'single'].sort());
    for (const e of container.querySelectorAll('[data-violation]')) {
      expect(e.getAttribute('class')).toContain('violation');
    }
  });

  it('draws nothing as broken without a violation', () => {
    act(() => {
      root.render(<Panel layout={layout} view={view} />);
    });
    expect(container.querySelectorAll('[data-violation]')).toHaveLength(0);
  });
});
