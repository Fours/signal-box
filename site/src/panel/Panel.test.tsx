// @vitest-environment jsdom
// The panel draws a view and nothing else, so it's tested on hand-written views of the demo
// network: each state of a section, points moving and locked, a dropped lamp, a train with its
// authority and its radio cut, one standing with none, and an area with no interlocking running.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { loadLayout, type Layout, type PanelView, type TrainView } from 'signal-box';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import network from '../../../layouts/network.json' with { type: 'json' };
import { Clock, Dispatcher, NodeList, SpeedControl } from './Controls.tsx';
import { endAt } from './geometry.ts';
import { Panel, type PanelCloseUp } from './Panel.tsx';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const layout: Layout = loadLayout(network);

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** A quiet railway: every section clear and unlocked, points normal, signals at danger. */
function quiet(): Mutable<PanelView> {
  return {
    at: 60_000,
    rate: 4,
    speed: 4,
    live: true,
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
    trains: [],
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

const train = (over: Partial<TrainView>): TrainView => ({
  id: 'u1',
  headcode: '1T01',
  length: 120,
  sections: ['L_T1'],
  direction: 'up',
  offset: 100,
  speed: 20,
  authority: { end: { signal: 'L_S3' } },
  radioCut: false,
  node: 'node-3',
  ...over,
});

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

function draw(view: PanelView) {
  act(() => {
    root.render(<Panel layout={layout} view={view} />);
  });
}

const one = (selector: string): Element => {
  const found = container.querySelector(selector);
  if (found === null) throw new Error(`Nothing matches ${selector}`);
  return found;
};

/** Hovers an element, as React hears it, and returns what the panel says. */
function hover(selector: string): string {
  act(() => {
    one(selector).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  });
  return one('figcaption').textContent;
}

describe('the panel', () => {
  it('draws the whole network', () => {
    draw(quiet());
    expect(container.querySelectorAll('[data-section]')).toHaveLength(layout.sections.length);
    expect(container.querySelectorAll('[data-points]')).toHaveLength(layout.points.length);
    expect(container.querySelectorAll('[data-signal]')).toHaveLength(layout.signals.length);
    expect(container.querySelectorAll('[data-area-label]')).toHaveLength(layout.areas.length);
    expect(one('svg').getAttribute('aria-label')).toBe('Signalling panel: Demo network');
  });

  it('lights each section by what its interlocking believes', () => {
    const view = quiet();
    view.sections = {
      ...view.sections,
      L_T1: { occupied: true, indication: true, lockedBy: [], failed: false },
      L_T2: { occupied: false, indication: 'unknown', lockedBy: [], failed: false },
      L_T3: { occupied: false, indication: false, lockedBy: ['L_S1-L_S3'], failed: false },
      L_T13: { occupied: false, indication: true, lockedBy: [], failed: true },
      L_T15: { occupied: true, indication: false, lockedBy: [], failed: false },
    };
    draw(view);
    const light = (id: string) => one(`[data-section="${id}"]`).getAttribute('data-light');
    expect(light('L_T1')).toBe('occupied');
    expect(light('L_T2')).toBe('unknown');
    expect(light('L_T3')).toBe('locked');
    expect(light('L_T14')).toBe('clear');
    // A failed track circuit flashes, and says the plant has nothing on it.
    expect(one('[data-section="L_T13"]').classList).toContain('failed');
    expect(light('L_T13')).toBe('occupied');
    expect(hover('[data-section="L_T13"]')).toContain('track circuit has failed');
    expect(hover('[data-section="L_T13"]')).toContain('The plant has nothing on it.');
    // A train the interlocking doesn't see is still the plant's truth, and the words say so.
    expect(hover('[data-section="L_T15"]')).toContain('The plant has a train on it all the same.');
    expect(hover('[data-section="L_T2"]')).toContain('treats it as occupied');
    expect(hover('[data-section="L_T3"]')).toContain('Locked in route L_S1-L_S3.');
    expect(hover('[data-section="L_T14"]')).toContain('believes it clear');
  });

  it('draws points lying where the plant has them, moving, and locked', () => {
    const view = quiet();
    view.points = {
      ...view.points,
      J_P1: { lying: 'moving', detected: 'none', lockedBy: [], wanted: null },
      J_P2: { lying: 'reverse', detected: 'reverse', lockedBy: ['J_S2-J_S4'], wanted: 'reverse' },
    };
    draw(view);
    const moving = one('[data-points="J_P1"]');
    expect(moving.getAttribute('data-lying')).toBe('moving');
    expect([...moving.querySelectorAll('.leg')].map((l) => l.classList.contains('moving'))).toEqual(
      [true, true],
    );
    expect(hover('[data-points="J_P1"]')).toBe(
      'Points J_P1, moving. The interlocking detects them in neither position.',
    );
    const locked = one('[data-points="J_P2"]');
    expect(locked.hasAttribute('data-locked')).toBe(true);
    expect(locked.querySelector('.lock')).not.toBeNull();
    expect(locked.querySelector('[data-leg="reverse"]')?.classList).toContain('lit');
    expect(locked.querySelector('[data-leg="normal"]')?.classList).toContain('off');
    expect(hover('[data-points="J_P2"]')).toBe(
      'Points J_P2, lying reverse. Locked by route J_S2-J_S4, set reverse.',
    );
    expect(one('[data-points="J_P3"]').hasAttribute('data-locked')).toBe(false);
  });

  it('rings a lamp that dropped to danger while its area commanded proceed', () => {
    const view = quiet();
    view.signals = {
      ...view.signals,
      L_S1: { lamp: 'proceed', aspect: 'proceed' },
      L_S2: { lamp: 'danger', aspect: 'proceed' },
    };
    draw(view);
    expect(one('[data-signal="L_S1"]').getAttribute('data-lamp')).toBe('proceed');
    expect(one('[data-signal="L_S1"] .lamp').classList).toContain('proceed');
    expect(one('[data-signal="L_S1"]').hasAttribute('data-dropped')).toBe(false);
    expect(one('[data-signal="L_S2"]').hasAttribute('data-dropped')).toBe(true);
    expect(one('[data-signal="L_S2"] .ring')).not.toBeNull();
    expect(hover('[data-signal="L_S2"]')).toContain('the lamp has dropped to danger');
  });

  it('draws a train with its headcode and a line to its end of authority', () => {
    const view = quiet();
    view.trains = [train({})];
    draw(view);
    const drawn = one('[data-train="u1"]');
    expect(drawn.querySelector('.headcode')?.textContent).toBe('1T01');
    const line = one('[data-authority="u1"] polyline').getAttribute('points')?.split(' ') ?? [];
    const end = endAt(layout, { signal: 'L_S3' });
    expect(line.at(-1)?.split(',').map(Number)).toEqual(end);
    expect(drawn.hasAttribute('data-radio-cut')).toBe(false);
    expect(drawn.hasAttribute('data-standing')).toBe(false);
    const label = layout.signals.find((s) => s.id === 'L_S3')?.label ?? '';
    expect(hover('[data-train="u1"]')).toBe(
      `Train 1T01, at 72 km/h, with authority to signal ${label}. Its computer runs on node-3.`,
    );
  });

  it('marks a train whose radio is cut, and outlines one standing with no authority', () => {
    const view = quiet();
    view.trains = [
      train({ radioCut: true }),
      train({
        id: 'u2',
        headcode: '2W00',
        sections: ['T_T13'],
        authority: null,
        speed: 0,
        node: null,
      }),
    ];
    draw(view);
    expect(one('[data-train="u1"]').hasAttribute('data-radio-cut')).toBe(true);
    expect(one('[data-train="u1"] [data-aerial-cut]')).not.toBeNull();
    expect(hover('[data-train="u1"]')).toContain('Its radio is cut.');
    const standing = one('[data-train="u2"]');
    expect(standing.hasAttribute('data-standing')).toBe(true);
    expect(standing.classList).toContain('standing');
    expect(standing.querySelector('[data-authority]')).toBeNull();
    expect(hover('[data-train="u2"]')).toBe(
      'Train 2W00, at 0 km/h, with no authority. No computer is running for it.',
    );
  });

  it('greys an area with no interlocking running', () => {
    const view = quiet();
    view.areas = { ...view.areas, single: { node: null } };
    draw(view);
    const label = one('[data-area-label="single"]');
    expect(label.classList).toContain('dark');
    expect(label.textContent).toBe('Single lineno interlocking running');
    expect(one('[data-area-label="junction"]').classList).not.toContain('dark');
    for (const s of layout.sections) {
      const dark = one(`[data-section="${s.id}"]`).classList.contains('dark');
      expect(dark).toBe(s.area === 'single');
    }
    expect(one('[data-signal="L_S1"]').classList).toContain('dark');
  });

  it('says what to do before anything is hovered, and forgets what was hovered once left', () => {
    draw(quiet());
    expect(one('figcaption').textContent).toContain('Hover over anything');
    hover('[data-section="L_T1"]');
    act(() => {
      one('[data-section="L_T1"]').dispatchEvent(
        new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
      );
    });
    expect(one('figcaption').textContent).toContain('Hover over anything');
  });
});

describe('the controls', () => {
  it('shows the clock, the rate, the speeds, the dispatcher and what each node runs', () => {
    const view = quiet();
    view.nodes = [
      { name: 'node-1', alive: true },
      { name: 'node-2', alive: true },
      { name: 'node-3', alive: false },
    ];
    view.areas = {
      junction: { node: 'node-1' },
      single: { node: 'node-1' },
      terminus: { node: null },
    };
    view.trains = [train({ node: 'node-1' })];
    const speeds: number[] = [];
    act(() => {
      root.render(
        <>
          <Clock view={view} dayStartsAt={7 * 3_600_000} />
          <SpeedControl speeds={[0, 0.25, 1, 4]} speed={4} onSpeed={(s) => speeds.push(s)} />
          <Dispatcher view={view} />
          <NodeList layout={layout} view={view} />
        </>,
      );
    });
    expect(one('time').textContent).toBe('07:01:00');
    expect(one('output').textContent).toBe('4.0');
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Pause', '¼×', '1×', '4×']);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'false',
      'true',
    ]);
    act(() => {
      buttons[0]?.click();
    });
    expect(speeds).toEqual([0]);
    expect(one('.dispatcher').textContent).toBe('Dispatcher on, on node-2');
    const runs = (node: string) => one(`[data-node="${node}"] .runs`).textContent;
    expect(runs('node-1')).toBe('Junction, Single line, 1 train');
    expect(runs('node-2')).toBe('the dispatcher');
    expect(runs('node-3')).toBe('dead');
  });
});

describe('the panel beside Backstage', () => {
  const render = (selected: { kind: string; id: string } | null, picked: string[] = []) => {
    const view = quiet();
    view.trains = [train({})];
    act(() => {
      root.render(
        <Panel
          layout={layout}
          view={view}
          inspect={{
            selected,
            onArea: (area) => picked.push(`area ${area}`),
            onTrain: (t) => picked.push(`train ${t}`),
          }}
        />,
      );
    });
    return picked;
  };

  it('selects an area from its name, and a train from its box, by click or the keyboard', () => {
    const picked = render(null);
    const label = container.querySelector<SVGGElement>('[data-area-label="single"]');
    expect(label?.getAttribute('role')).toBe('button');
    expect(label?.getAttribute('aria-label')).toBe(
      'Single line: its interlocking runs on node-2. Click to select it in Backstage.',
    );
    act(() => {
      label?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    act(() => {
      label?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const box = container.querySelector<SVGGElement>('[data-train="u1"]');
    expect(box?.getAttribute('role')).toBe('button');
    act(() => {
      box?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(picked).toEqual(['area single', 'area single', 'train u1']);
  });

  it('marks what Backstage has selected', () => {
    render({ kind: 'train', id: 'u1' });
    expect(container.querySelector('[data-train="u1"]')?.hasAttribute('data-selected')).toBe(true);
    expect(container.querySelector('[data-area-label][data-selected]')).toBeNull();
    render({ kind: 'area', id: 'terminus' });
    expect(
      container.querySelector('[data-area-label][data-selected]')?.getAttribute('data-area-label'),
    ).toBe('terminus');
    expect(container.querySelector('[data-train][data-selected]')).toBeNull();
  });

  it('draws the area names as text only without Backstage', () => {
    act(() => {
      root.render(<Panel layout={layout} view={quiet()} />);
    });
    expect(container.querySelector('[data-area-label="single"]')?.hasAttribute('role')).toBe(false);
    expect(container.querySelector('.area-hit')).toBeNull();
  });
});

describe('the close-up, worked from the panel', () => {
  const asked: string[] = [];
  const closeUp = (over: Partial<PanelCloseUp> = {}): PanelCloseUp => ({
    area: 'junction',
    onArea: (area) => asked.push(`area ${area}`),
    following: null,
    onFollow: (id) => asked.push(`follow ${String(id)}`),
    selected: null,
    onTrain: (id) => asked.push(`train ${id}`),
    ...over,
  });
  const faults = {
    onRadio: () => undefined,
    onTrackCircuit: () => undefined,
    onFault: () => undefined,
  };
  const draw = (element: React.ReactElement) => {
    act(() => {
      root.render(element);
    });
  };
  const click = (selector: string) => {
    act(() => {
      container.querySelector(selector)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  };
  beforeEach(() => {
    asked.length = 0;
  });

  it('brings an area into view from its name, in a past view too, and marks the one in view', () => {
    draw(<Panel layout={layout} view={{ ...quiet(), live: false }} closeUp={closeUp()} />);
    // Something in it can be pressed, so it's no picture, whose children assistive tech can't see.
    expect(container.querySelector('svg')?.getAttribute('role')).toBe('group');
    const label = container.querySelector('[data-area-label="single"]');
    expect(label?.getAttribute('aria-label')).toBe(
      'Single line: its interlocking runs on node-2. Click to see it up close.',
    );
    click('[data-area-label="single"]');
    expect(asked).toEqual(['area single']);
    const inView = () =>
      [...container.querySelectorAll('[data-in-view]')].map((e) =>
        e.getAttribute('data-area-label'),
      );
    expect(inView()).toEqual(['junction']);
    draw(<Panel layout={layout} view={quiet()} closeUp={closeUp({ area: 'terminus' })} />);
    expect(inView()).toEqual(['terminus']);
  });

  it('selects the area in Backstage with the same click, when that is open', () => {
    draw(
      <Panel
        layout={layout}
        view={quiet()}
        closeUp={closeUp()}
        inspect={{
          selected: null,
          onArea: (area) => asked.push(`inspect ${area}`),
          onTrain: () => undefined,
        }}
      />,
    );
    expect(container.querySelector('[data-area-label="single"]')?.getAttribute('aria-label')).toBe(
      'Single line: its interlocking runs on node-2. Click to see it up close and select it in Backstage.',
    );
    click('[data-area-label="single"]');
    expect(asked).toEqual(['area single', 'inspect single']);
  });

  it('follows a train from its menu, or stops, and marks the train followed or picked out', () => {
    const view = { ...quiet(), trains: [train({})] };
    draw(<Panel layout={layout} view={view} closeUp={closeUp()} faults={faults} />);
    click('[data-train="u1"]');
    expect(container.querySelector('[data-follow]')?.textContent).toBe('Follow it up close');
    click('[data-follow]');
    // The menu has done its work.
    expect(container.querySelector('[data-follow]')).toBeNull();
    draw(
      <Panel
        layout={layout}
        view={view}
        closeUp={closeUp({ following: 'u1', selected: 'u1' })}
        faults={faults}
      />,
    );
    const box = container.querySelector('[data-train="u1"]');
    expect(box?.hasAttribute('data-followed')).toBe(true);
    expect(box?.hasAttribute('data-selected')).toBe(true);
    click('[data-train="u1"]');
    expect(container.querySelector('[data-follow]')?.textContent).toBe('Stop following it');
    click('[data-follow]');
    expect(asked).toEqual(['train u1', 'follow u1', 'train u1', 'follow null']);
  });

  it('offers no close-up without one', () => {
    draw(<Panel layout={layout} view={{ ...quiet(), trains: [train({})] }} faults={faults} />);
    expect(container.querySelector('svg')?.getAttribute('role')).toBe('img');
    expect(container.querySelector('[data-in-view]')).toBeNull();
    click('[data-train="u1"]');
    expect(container.querySelector('[data-radio]')).not.toBeNull();
    expect(container.querySelector('[data-follow]')).toBeNull();
  });
});
