// @vitest-environment jsdom
// The timeline, on hand-written log lines: a mark for each fault and its clearing, each node killed
// or started, each route refused and any incident, and none for what went to plan; a click on a
// mark, or a drag of the slider, asks for that moment; back to live only once in the past. And the
// panel marks an incident where it happened.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { loadLayout, type Layout, type PanelView } from 'signal-box';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import network from '../../../layouts/network.json' with { type: 'json' };
import { Panel } from './Panel.tsx';
import { logRefused, logText, type PageLogEntry } from './text.ts';
import { marksOf, Timeline, type Mark } from './Timeline.tsx';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const layout: Layout = loadLayout(network);
const DAY = 7 * 3_600_000;

const log: readonly PageLogEntry[] = [
  { at: 10_000, kind: 'route', request: 'setRoute', route: 'J_S1-J_S2', reply: { ok: true } },
  {
    at: 20_000,
    kind: 'route',
    request: 'setRoute',
    route: 'J_S1-J_S2',
    reply: { ok: false, refusal: { reason: 'alreadySet' } },
  },
  { at: 30_000, kind: 'trackCircuit', section: 'L_T5', failed: true },
  { at: 40_000, kind: 'trackCircuit', section: 'L_T5', failed: false },
  { at: 50_000, kind: 'radio', train: 'u1', headcode: '1T01', cut: true },
  { at: 60_000, kind: 'radio', train: 'u1', headcode: '1T01', cut: false },
  { at: 70_000, kind: 'node', node: 'node-2', alive: false, left: ['node-1', 'node-3'] },
  { at: 80_000, kind: 'failover', entity: 'area', id: 'single', from: 'node-2', to: null },
  {
    at: 90_000,
    kind: 'dispatcherRefused',
    working: '1T01@1',
    route: 'L_S1-L_S3',
    refusal: { reason: 'conflict', with: 'L_S8-L_S4' },
  },
  {
    at: 100_000,
    kind: 'incident',
    incident: { type: 'incident', kind: 'spad', train: 'stray', signal: 'J_S1' },
  },
  { at: 110_000, kind: 'dispatcher', on: false },
];

let container: HTMLDivElement;
let root: Root;
let scrubbed: number[];
let lived: number;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  scrubbed = [];
  lived = 0;
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const all = (selector: string) => [...container.querySelectorAll<HTMLElement>(selector)];
const one = (selector: string): HTMLElement => {
  const found = container.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`Nothing matches ${selector}`);
  return found;
};

function draw(at: number | null, marks: readonly Mark[] = marksOf(log, 0, layout)) {
  act(() => {
    root.render(
      <Timeline
        from={0}
        to={200_000}
        at={at}
        marks={marks}
        dayStartsAt={DAY}
        onScrub={(t) => scrubbed.push(t)}
        onLive={() => {
          lived += 1;
        }}
      />,
    );
  });
}

describe('the timeline', () => {
  it('marks faults and their clearing, nodes, refusals and incidents, and nothing that went to plan', () => {
    expect(marksOf(log, 0).map((m) => [m.at, m.kind])).toEqual([
      [20_000, 'refused'],
      [30_000, 'fault'],
      [40_000, 'cleared'],
      [50_000, 'fault'],
      [60_000, 'cleared'],
      [70_000, 'node'],
      [90_000, 'refused'],
      [100_000, 'incident'],
    ]);
    // Older than the span kept, a line makes no mark.
    expect(marksOf(log, 65_000).map((m) => m.at)).toEqual([70_000, 90_000, 100_000]);
  });

  it('places each mark along the span, named in words, and a click asks for its moment', () => {
    draw(null);
    const marks = all('[data-mark]');
    expect(marks).toHaveLength(8);
    const incident = one('[data-mark="incident"]');
    expect(incident.getAttribute('aria-label')).toBe(
      '07:01:40 INCIDENT: train stray passed J_S1 at danger. The railway stopped here: pick a speed to go on',
    );
    expect(incident.parentElement?.style.left).toBe('50%');
    act(() => {
      incident.click();
    });
    expect(scrubbed).toEqual([100_000]);
  });

  it('asks for the moment the slider is dragged to', () => {
    draw(null);
    const slider = one('input[type="range"]') as HTMLInputElement;
    expect(slider.value).toBe('200000');
    // The native setter, so React's tracking of the value sees it change, as it does for a drag.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    act(() => {
      set?.call(slider, '120000');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(scrubbed).toEqual([120_000]);
  });

  it('keeps the live thumb at the end, between whole seconds too', () => {
    // At 1×, the live end moves on by a fraction of a second each pace.
    for (const to of [148, 931, 200_500, 3_600_999]) {
      act(() => {
        root.render(
          <Timeline
            from={Math.max(0, to - 3_600_000)}
            to={to}
            at={null}
            marks={[]}
            dayStartsAt={DAY}
            onScrub={(t) => scrubbed.push(t)}
            onLive={() => (lived += 1)}
          />,
        );
      });
      const slider = one('input[type="range"]') as HTMLInputElement;
      // jsdom doesn't snap a range's value to its steps, as Chromium does: e2e/timeline.spec.ts
      // watches the thumb itself. Here, the ends are on whole seconds, so there's nothing to snap.
      expect(Number(slider.min) % 1_000, `min at ${String(to)}`).toBe(0);
      expect(Number(slider.max) % 1_000, `max at ${String(to)}`).toBe(0);
      expect(slider.value, `live at ${String(to)}`).toBe(slider.max);
      expect(Number(slider.max)).toBeGreaterThanOrEqual(to);
      expect(Number(slider.max) - to).toBeLessThan(1_000);
    }
  });

  it('asks for no moment past the live end, nor before the oldest kept', () => {
    // From a moment in the past, as a drag to either end would start.
    act(() => {
      root.render(
        <Timeline
          from={500}
          to={200_500}
          at={120_000}
          marks={[]}
          dayStartsAt={DAY}
          onScrub={(t) => scrubbed.push(t)}
          onLive={() => (lived += 1)}
        />,
      );
    });
    const slider = one('input[type="range"]') as HTMLInputElement;
    expect([slider.min, slider.max, slider.value]).toEqual(['0', '201000', '120000']);
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    for (const value of ['201000', '0']) {
      act(() => {
        set?.call(slider, value);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    expect(scrubbed).toEqual([200_500, 500]);
  });

  it('says live, and offers back to live only in the past', () => {
    draw(null);
    expect(one('output').textContent).toBe('Live');
    const back = one('button:not([data-mark])') as HTMLButtonElement;
    expect(back.disabled).toBe(true);

    draw(65_000);
    expect(one('output').textContent).toBe('Past: 07:01:05. The railway is paused.');
    expect(one('.timeline').classList.contains('past')).toBe(true);
    expect((one('input[type="range"]') as HTMLInputElement).value).toBe('65000');
    act(() => {
      (one('button:not([data-mark])') as HTMLButtonElement).click();
    });
    expect(lived).toBe(1);
  });

  it('tells a fresh run in the log, and makes no mark for it', () => {
    const line: PageLogEntry = {
      at: 0,
      kind: 'freshRun',
      seed: 42,
      previous: 7,
      after: 360_000_000,
    };
    expect(logText(line)).toBe(
      'A fresh run, on seed 42: the last, on seed 7, ran 100 hours of railway time, as much as a tab should hold',
    );
    expect(marksOf([line], 0)).toEqual([]);
  });

  it('tells an incident in the log, as something that went wrong', () => {
    const line = log[9] as PageLogEntry;
    expect(logRefused(line)).toBe(true);
    expect(logText(line)).toContain('INCIDENT: train stray passed J_S1 at danger');
  });
});

/** A quiet railway, with the incidents given. */
function view(incidents: PanelView['incidents']): PanelView {
  return {
    at: 60_000,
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
        id: 'u1',
        headcode: '1T01',
        length: 120,
        sections: ['J_T1'],
        direction: 'up',
        offset: 200,
        speed: 20,
        authority: null,
        radioCut: false,
        node: 'node-1',
      },
    ],
    areas: {
      junction: { node: 'node-1' },
      single: { node: 'node-2' },
      terminus: { node: 'node-3' },
    },
    nodes: [],
    dispatcher: { on: true, node: 'node-2' },
    incidents,
  };
}

describe('an incident on the panel', () => {
  it('is marked where it happened, with what happened in words', () => {
    act(() => {
      root.render(
        <Panel
          layout={layout}
          view={view([
            { at: 1, type: 'incident', kind: 'spad', train: 'u1', signal: 'J_S1' },
            {
              at: 2,
              type: 'incident',
              kind: 'collision',
              trains: ['u1', 'u2'],
              sections: ['L_T5', 'L_T5'],
            },
            { at: 3, type: 'incident', kind: 'derailment', train: 'u1', points: 'J_P1' },
            { at: 4, type: 'incident', kind: 'authorityOverrun', train: 'u1', display: null },
            // A train that has gone, and points the layout doesn't have, can't be placed.
            { at: 5, type: 'incident', kind: 'authorityOverrun', train: 'gone', display: null },
            { at: 6, type: 'incident', kind: 'runThrough', train: 'u1', points: 'NO_P' },
            { at: 7, type: 'incident', kind: 'spad', train: 'u1', signal: 'NO_S' },
            {
              at: 8,
              type: 'incident',
              kind: 'collision',
              trains: ['a', 'b'],
              sections: ['X', 'X'],
            },
          ])}
        />,
      );
    });
    const marks = all('[data-incident]');
    expect(marks.map((m) => m.dataset['incident'])).toEqual([
      'spad',
      'collision',
      'derailment',
      'authorityOverrun',
    ]);
    expect(marks[0]?.querySelector('title')?.textContent).toBe(
      'Incident: train u1 passed J_S1 at danger. This should never happen.',
    );
  });
});

describe('a replay', () => {
  it('spans the whole run, says so, and goes back to the live railway', () => {
    act(() => {
      root.render(
        <Timeline
          from={0}
          to={240_000}
          at={12_000}
          marks={[{ at: 12_000, kind: 'violation', text: 'noConflictingRoutes: two at once' }]}
          dayStartsAt={DAY}
          onScrub={(t) => scrubbed.push(t)}
          onLive={() => (lived += 1)}
          replay
        />,
      );
    });
    expect(one('output').textContent).toBe('Replay: 07:00:12.');
    expect(one('input[type="range"]').getAttribute('aria-label')).toBe('Scrub through the replay');
    expect(one('[data-mark="violation"]').className).toBe('mark violation');
    const back = one('.timeline-head button') as HTMLButtonElement;
    expect(back.textContent).toBe('Back to the live railway');
    act(() => {
      back.click();
    });
    expect(lived).toBe(1);
  });
});
