// @vitest-environment jsdom
// The lies on the panel (milestone 5), on hand-written views of the demo network: a section's
// menu makes a lie, a lost count or an obstruction, and ends it; a set of points' menu sticks or
// bypasses its detection; a suspect section, a lie that hides something and the train it hides,
// an axle counter, something on the line, points out of correspondence and a train stopped in an
// emergency are each drawn and said; and the log tells each in words.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  loadLayout,
  type Layout,
  type PanelView,
  type PointsView,
  type SectionView,
  type TrainView,
} from 'signal-box';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import network from '../../../layouts/network.json' with { type: 'json' };
import { Panel } from './Panel.tsx';
import { logText, type PageLogEntry } from './text.ts';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const layout: Layout = loadLayout(network);

const train = (over: Partial<TrainView> = {}): TrainView => ({
  id: 'u1',
  headcode: '1T01',
  length: 120,
  sections: ['L_T8'],
  direction: 'up',
  offset: 100,
  speed: 0,
  authority: null,
  radioCut: false,
  node: 'node-3',
  ...over,
});

/** A quiet railway with one train, and the sections and points given changed. */
function view(
  over: {
    sections?: Record<string, Partial<SectionView>>;
    points?: Record<string, Partial<PointsView>>;
    trains?: TrainView[];
  } = {},
): PanelView {
  return {
    at: 60_000,
    rate: 4,
    speed: 4,
    live: true,
    sections: Object.fromEntries(
      layout.sections.map((s) => [
        s.id,
        {
          occupied: false,
          indication: false,
          lockedBy: [],
          failed: false,
          ...over.sections?.[s.id],
        },
      ]),
    ),
    points: Object.fromEntries(
      layout.points.map((p) => [
        p.id,
        {
          lying: 'normal',
          detected: 'normal',
          lockedBy: [],
          wanted: null,
          ...over.points?.[p.id],
        },
      ]),
    ),
    signals: Object.fromEntries(
      layout.signals.map((s) => [s.id, { lamp: 'danger', aspect: 'danger' }]),
    ),
    routes: Object.fromEntries(layout.routeTable.map((r) => [r.id, { phase: 'unset' }])),
    trains: over.trains ?? [train()],
    areas: {
      junction: { node: 'node-1' },
      single: { node: 'node-2' },
      terminus: { node: 'node-3' },
    },
    nodes: [
      { name: 'node-1', alive: true },
      { name: 'node-2', alive: true },
      { name: 'node-3', alive: true },
    ],
    dispatcher: { on: true, node: 'node-2' },
    incidents: [],
  };
}

let container: HTMLDivElement;
let root: Root;
let sent: string[];

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  sent = [];
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

function draw(v: PanelView = view()) {
  act(() => {
    root.render(
      <Panel
        layout={layout}
        view={v}
        faults={{
          onTrackCircuit: (section, failed) =>
            sent.push(`failTrackCircuit ${section} ${String(failed)}`),
          onRadio: (id, cut) => sent.push(`cutRadio ${id} ${String(cut)}`),
          onFault: (fault, on) =>
            sent.push(
              `${fault.kind} ${'section' in fault ? fault.section : fault.points} ${String(on)}`,
            ),
        }}
      />,
    );
  });
}

const one = (selector: string): HTMLElement | SVGElement => {
  const found = container.querySelector<HTMLElement | SVGElement>(selector);
  if (found === null) throw new Error(`Nothing matches ${selector}`);
  return found;
};
const all = (selector: string) => [...container.querySelectorAll(selector)];
const none = (selector: string) => container.querySelector(selector) === null;
const click = (selector: string) => {
  act(() => {
    one(selector).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};
const hover = (selector: string) => {
  act(() => {
    one(selector).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  });
  return one('figcaption').textContent;
};
const buttons = (dialog: string) =>
  all(`[role="dialog"][aria-label="${dialog}"] button`).map((b) => b.textContent);

describe("a section's faults", () => {
  it("offers a lie, and an axle counter's two only where there is one", () => {
    draw();
    click('[data-section-hit="L_T5"]');
    expect(buttons('Section faults')).toEqual([
      'Fail the track circuit',
      'Make it read clear',
      'Drop something on the line',
      'Leave it',
    ]);
    click('[data-fault="trackCircuitClear"]');
    expect(sent).toEqual(['trackCircuitClear L_T5 true']);
    expect(none('[role="dialog"]')).toBe(true);

    draw(view({ sections: { L_T8: { axleCounter: { count: 0, disturbed: false } } } }));
    click('[data-section-hit="L_T8"]');
    expect(buttons('Section faults')).toEqual([
      'Fail the track circuit',
      'Make it read clear',
      'Make its axle counter read clear',
      'Lose its count',
      'Drop something on the line',
      'Leave it',
    ]);
    click('[data-fault="axleCounterDisturbed"]');
    click('[data-section-hit="L_T8"]');
    click('[data-fault="obstruction"]');
    expect(sent.slice(1)).toEqual(['axleCounterDisturbed L_T8 true', 'obstruction L_T8 true']);
  });

  it('ends each fault that is on', () => {
    draw(
      view({
        sections: {
          L_T8: {
            axleCounter: { count: 1, disturbed: false },
            faults: ['trackCircuitClear', 'axleCounterClear', 'axleCounterDisturbed'],
            obstruction: 200,
          },
        },
      }),
    );
    click('[data-section-hit="L_T8"]');
    expect(buttons('Section faults')).toEqual([
      'Fail the track circuit',
      'Stop the track circuit lying',
      'Stop the axle counter lying',
      'Stop it losing its count',
      'Clear the line',
      'Leave it',
    ]);
    click('[data-fault="axleCounterClear"]');
    expect(sent).toEqual(['axleCounterClear L_T8 false']);
  });
});

describe("a set of points' faults", () => {
  it('sticks or bypasses their detection from a click on the points, and frees it', () => {
    draw();
    expect(hover('[data-points="L_P1"] .hit')).toContain(
      'Click to stick or bypass their detection.',
    );
    click('[data-points="L_P1"] .hit');
    expect(buttons('Points detection')).toEqual([
      'Stick detection',
      'Bypass detection',
      'Leave it',
    ]);
    click('[data-fault="detectionStuck"]');
    expect(sent).toEqual(['detectionStuck L_P1 true']);

    draw(view({ points: { L_P1: { fault: { kind: 'detectionStuck', position: 'normal' } } } }));
    click('[data-points="L_P1"] .hit');
    expect(one('[role="dialog"]').textContent).toContain(
      "L_P1's detection is stuck normal, wherever they lie.",
    );
    expect(buttons('Points detection')).toEqual([
      'Free its detection',
      'Bypass detection',
      'Leave it',
    ]);
    click('[data-fault="detectionStuck"]');
    expect(sent.at(-1)).toBe('detectionStuck L_P1 false');
  });

  it("won't stick moving points' detection, but bypasses it", () => {
    draw(view({ points: { L_P1: { lying: 'moving' } } }));
    click('[data-points="L_P1"] .hit');
    expect(one('[role="dialog"]').textContent).toContain('They are moving');
    expect((one('[data-fault="detectionStuck"]') as HTMLButtonElement).disabled).toBe(true);
    click('[data-fault="detectionBypassed"]');
    expect(sent).toEqual(['detectionBypassed L_P1 true']);
  });

  it("aren't buttons without faults", () => {
    act(() => {
      root.render(<Panel layout={layout} view={view()} />);
    });
    click('[data-points="L_P1"] .hit');
    expect(none('[role="dialog"]')).toBe(true);
  });
});

describe('the lies, drawn', () => {
  it('draws a suspect section, and a lie that hides a train in the warning style', () => {
    draw(
      view({
        sections: {
          L_T8: { occupied: true, faults: ['trackCircuitClear'], hidden: true },
          L_T9: { suspect: 'reachable', indication: true },
        },
      }),
    );
    const hidden = one('[data-section="L_T8"]');
    expect(hidden.classList.contains('hidden')).toBe(true);
    expect(hidden.getAttribute('data-lies')).toBe('trackCircuitClear');
    expect(one('[data-train="u1"]').hasAttribute('data-unseen')).toBe(true);
    expect(hover('[data-section="L_T8"]')).toContain(
      'Section L_T8, in Single line. The interlocking believes it clear. Its track circuit lies: it reads clear, whatever is on it. A lie hides what is on it from its interlocking. The plant has a train on it all the same.',
    );
    const suspect = one('[data-section="L_T9"]');
    expect(suspect.getAttribute('data-suspect')).toBe('reachable');
    expect(suspect.classList.contains('suspect')).toBe(true);
    expect(hover('[data-section="L_T9"]')).toContain(
      'Its interlocking suspects it, so treats it as occupied: a train that vanished could have run on to it.',
    );
  });

  it("draws an axle counter's heads, its lost count and something on the line", () => {
    draw(
      view({
        sections: {
          L_T8: { axleCounter: { count: 2, disturbed: false }, obstruction: 150 },
          L_T9: { axleCounter: { count: 0, disturbed: true }, indication: true },
        },
      }),
    );
    expect(all('[data-marks="L_T8"] [data-axle-counter="2"]')).toHaveLength(2);
    expect(all('[data-marks="L_T9"] .counter.disturbed')).toHaveLength(2);
    expect(none('[data-obstruction="L_T9"]')).toBe(true);
    expect(none('[data-obstruction="L_T8"]')).toBe(false);
    expect(none('[data-marks="L_T5"]')).toBe(true);
    expect(hover('[data-section="L_T8"]')).toContain(
      'Its axle counter has counted 2 in. Something lies on the line, 150 m along it.',
    );
    expect(hover('[data-section="L_T9"]')).toContain(
      'Its axle counter has lost its count, and reads occupied until it is reset.',
    );
  });

  it('draws points out of correspondence, and a lie on their detection', () => {
    draw(
      view({
        points: {
          L_P1: { outOfCorrespondence: true, detected: 'none' },
          L_P2: { fault: { kind: 'detectionBypassed' }, hidden: true },
        },
      }),
    );
    expect(one('[data-points="L_P1"]').hasAttribute('data-out-of-correspondence')).toBe(true);
    expect(hover('[data-points="L_P1"] .hit')).toContain(
      "Their detection didn't follow the last throw, so the interlocking counts them undetected until they're thrown again.",
    );
    expect(one('[data-points="L_P2"]').getAttribute('data-detection')).toBe('detectionBypassed');
    expect(one('[data-points="L_P2"]').hasAttribute('data-hidden')).toBe(true);
    expect(hover('[data-points="L_P2"] .hit')).toContain(
      'Their detection is bypassed: it reports where working points would lie. The lie hides where they really lie.',
    );
  });

  it('draws a train stopped in an emergency', () => {
    draw(view({ trains: [train({ emergency: { section: 'L_T9', why: 'suspect' } })] }));
    expect(one('[data-train="u1"]').hasAttribute('data-emergency')).toBe(true);
    expect(none('[data-train="u1"] [data-stop]')).toBe(false);
    expect(hover('[data-train="u1"]')).toContain(
      'It is under an emergency stop: something unexpected lies ahead of it.',
    );
  });
});

describe('the log of the lies', () => {
  const at = 300_000;
  it('tells each in words', () => {
    const entries: PageLogEntry[] = [
      { at, kind: 'fault', fault: 'trackCircuitClear', on: 'L_T8', began: true },
      { at, kind: 'fault', fault: 'trackCircuitClear', on: 'L_T8', began: false },
      { at, kind: 'fault', fault: 'axleCounterClear', on: 'L_T8', began: true },
      { at, kind: 'fault', fault: 'axleCounterClear', on: 'L_T8', began: false },
      { at, kind: 'fault', fault: 'axleCounterDisturbed', on: 'L_T8', began: true },
      { at, kind: 'fault', fault: 'axleCounterDisturbed', on: 'L_T8', began: false },
      { at, kind: 'fault', fault: 'obstruction', on: 'J_T15', began: true },
      { at, kind: 'fault', fault: 'obstruction', on: 'J_T15', began: false },
      { at, kind: 'fault', fault: 'detectionStuck', on: 'T_P1', began: true },
      { at, kind: 'fault', fault: 'detectionStuck', on: 'T_P1', began: false },
      { at, kind: 'fault', fault: 'detectionBypassed', on: 'T_P1', began: true },
      { at, kind: 'fault', fault: 'detectionBypassed', on: 'T_P1', began: false },
      { at, kind: 'suspect', area: 'single', section: 'L_T8', why: 'vanished', train: '2U02' },
      { at, kind: 'suspect', area: 'single', section: 'L_T8', why: 'vanished' },
      { at, kind: 'suspect', area: 'single', section: 'L_T9', why: 'reachable', train: '2U02' },
      { at, kind: 'suspect', area: 'single', section: 'L_T9', why: 'reachable' },
      { at, kind: 'suspect', area: 'single', section: 'L_T8', why: 'report', train: '2U02' },
      { at, kind: 'suspect', area: 'single', section: 'L_T8', why: 'report' },
      { at, kind: 'suspect', area: 'single', section: 'L_T8', why: 'detectors' },
      { at, kind: 'suspicionCleared', area: 'single', section: 'L_T8', why: 'sequence' },
      { at, kind: 'suspicionCleared', area: 'single', section: 'L_T8', why: 'report' },
      { at, kind: 'suspicionCleared', area: 'single', section: 'L_T8', why: 'detectors' },
      {
        at,
        kind: 'emergency',
        area: 'single',
        train: '2U02',
        cause: { section: 'L_T9', why: 'occupied' },
      },
      {
        at,
        kind: 'emergency',
        area: 'single',
        train: '2U02',
        cause: { section: 'L_T9', why: 'unknown' },
      },
      {
        at,
        kind: 'emergency',
        area: 'single',
        train: '2U02',
        cause: { section: 'L_T9', why: 'suspect' },
      },
      {
        at,
        kind: 'emergency',
        area: 'single',
        train: '2U02',
        cause: { points: 'L_P1', why: 'undetected' },
      },
      {
        at,
        kind: 'emergency',
        area: 'single',
        train: '2U02',
        cause: { points: 'L_P1', why: 'outOfCorrespondence' },
      },
      { at, kind: 'emergency', area: 'single', train: '2U02', cause: null },
    ];
    expect(entries.map((e) => logText(e, layout))).toEqual([
      "L_T8's track circuit lies: it reads clear, whatever is on it",
      "L_T8's track circuit reads true again",
      "L_T8's axle counter lies: it reads clear, whatever it has counted",
      "L_T8's axle counter reads true again",
      "L_T8's axle counter has lost its count: it reads occupied until it's reset",
      "L_T8's axle counter can be reset again",
      'Something has fallen on the line on J_T15',
      'The line on J_T15 is clear again',
      "T_P1's detection is stuck where they lie, wherever they move",
      "T_P1's detection is freed",
      "T_P1's detection is bypassed: it reports where working points would lie",
      "T_P1's detection is no longer bypassed",
      'L_T8 suspect: 2U02 seen to enter, not seen to leave',
      'L_T8 suspect: it went clear, and nothing explains it',
      'L_T9 suspect: 2U02 could have run on to it',
      'L_T9 suspect: a train that vanished could have run on to it',
      'L_T8 suspect: 2U02 reports itself on it, and it reads clear',
      'L_T8 suspect: a train reports itself on it, and it reads clear',
      'L_T8 suspect: its track circuit and axle counter disagree',
      'L_T8 believed again: a train seen to leave it into the next',
      "L_T8 believed again: a train's report puts it elsewhere",
      'L_T8 believed again: both its detectors read clear',
      '2U02 stopped in an emergency: L_T9 ahead went occupied',
      '2U02 stopped in an emergency: L_T9 ahead is unknown',
      '2U02 stopped in an emergency: L_T9 ahead is suspect',
      "2U02 stopped in an emergency: points L_P1 ahead aren't detected where its route needs them",
      '2U02 stopped in an emergency: points L_P1 ahead are out of correspondence',
      "2U02's emergency stop lifted: its way ahead is clear",
    ]);
  });
});
