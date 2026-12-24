// @vitest-environment jsdom
// The panel's faults, on hand-written views of the demo network: a click on a section fails or
// repairs its track circuit, a click on a train, or Enter on it, cuts or restores its radio, each
// through a popover that drops any route being picked; the nodes, each to kill or start, but never
// the last one running; the log's lines for nodes killed and what failed over, in words; and the
// plant's incidents, which should be none.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { loadLayout, type Incident, type Layout, type PanelView, type TrainView } from 'signal-box';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import network from '../../../layouts/network.json' with { type: 'json' };
import { Incidents, LAST_NODE_WORDS, NodeList } from './Controls.tsx';
import { Log } from './Log.tsx';
import { Panel } from './Panel.tsx';
import { useRoutePicking } from './routes.ts';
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
  sections: ['L_T1'],
  direction: 'up',
  offset: 100,
  speed: 20,
  authority: { end: { signal: 'L_S3' } },
  radioCut: false,
  node: 'node-3',
  ...over,
});

/** A quiet railway with one train, and the sections given failed. */
function view(over: { failed?: readonly string[]; trains?: TrainView[] } = {}): PanelView {
  const failed = new Set(over.failed ?? []);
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
          indication: failed.has(s.id),
          lockedBy: [],
          failed: failed.has(s.id),
        },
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

function Faulted({ v }: { v: PanelView }) {
  const picking = useRoutePicking(
    layout,
    () => false,
    (type, route) => sent.push(`${type} ${route.id}`),
    () => undefined,
    { cancelByClick: true },
  );
  return (
    <Panel
      layout={layout}
      view={v}
      picking={picking}
      faults={{
        onTrackCircuit: (section, failed) =>
          sent.push(`failTrackCircuit ${section} ${String(failed)}`),
        onRadio: (id, cut) => sent.push(`cutRadio ${id} ${String(cut)}`),
        onFault: (fault, on) =>
          sent.push(
            `fault ${fault.kind} ${'section' in fault ? fault.section : fault.points} ${String(on)}`,
          ),
      }}
    />
  );
}

function draw(v: PanelView = view()) {
  act(() => {
    root.render(<Faulted v={v} />);
  });
}

const one = (selector: string): HTMLElement | SVGElement => {
  const found = container.querySelector<HTMLElement | SVGElement>(selector);
  if (found === null) throw new Error(`Nothing matches ${selector}`);
  return found;
};
const none = (selector: string) => container.querySelector(selector) === null;
const click = (selector: string) => {
  act(() => {
    one(selector).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};
const key = (selector: string, k: string) => {
  act(() => {
    one(selector).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  });
};
const hover = (selector: string) => {
  act(() => {
    one(selector).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  });
  return one('figcaption').textContent;
};
const dialog = (name: string) => `[role="dialog"][aria-label="${name}"]`;

describe('a track circuit, from its section', () => {
  it('fails from a click on the section, and repairs once failed', () => {
    draw();
    expect(hover('[data-section-hit="L_T5"]')).toBe(
      'Section L_T5, in Single line. The interlocking believes it clear. Click for its faults: its track circuit failed or lying, or something on the line.',
    );
    click('[data-section-hit="L_T5"]');
    expect(one(dialog('Section faults')).textContent).toContain(
      "L_T5's track circuit reports what is on it.",
    );
    expect(document.activeElement).toBe(one('[data-track-circuit="fail"]'));
    click('[data-track-circuit="fail"]');
    expect(sent).toEqual(['failTrackCircuit L_T5 true']);
    expect(none(dialog('Section faults'))).toBe(true);

    draw(view({ failed: ['L_T5'] }));
    expect(one('[data-section="L_T5"]').hasAttribute('data-failed')).toBe(true);
    click('[data-section-hit="L_T5"]');
    expect(one(dialog('Section faults')).textContent).toContain(
      "L_T5's track circuit has failed: it reports occupied whatever is on it.",
    );
    click('[data-track-circuit="repair"]');
    expect(sent).toEqual(['failTrackCircuit L_T5 true', 'failTrackCircuit L_T5 false']);
  });

  it('leaves it be on Leave it, Escape, or a click elsewhere', () => {
    draw();
    click('[data-section-hit="L_T5"]');
    click(`${dialog('Section faults')} button.quiet`);
    expect(none(dialog('Section faults'))).toBe(true);
    click('[data-section-hit="L_T5"]');
    key('[data-track-circuit="fail"]', 'Escape');
    expect(none(dialog('Section faults'))).toBe(true);
    click('[data-section-hit="L_T5"]');
    click('[data-area-label="single"] .area-name');
    expect(none(dialog('Section faults'))).toBe(true);
    expect(sent).toEqual([]);
  });
});

describe('a train’s radio, from the train', () => {
  it('cuts from a click on the train, and restores once cut', () => {
    draw();
    expect(hover('[data-train="u1"]')).toContain('Click to cut its radio.');
    click('[data-train="u1"]');
    expect(one(dialog('Train radio')).textContent).toContain("1T01's radio is working.");
    click('[data-radio="cut"]');
    expect(sent).toEqual(['cutRadio u1 true']);

    draw(view({ trains: [train({ radioCut: true })] }));
    expect(hover('[data-train="u1"]')).toContain('Its radio is cut. ');
    expect(hover('[data-train="u1"]')).toContain('Click to restore its radio.');
    click('[data-train="u1"]');
    expect(one(dialog('Train radio')).textContent).toContain("1T01's radio is cut");
    click('[data-radio="restore"]');
    expect(sent).toEqual(['cutRadio u1 true', 'cutRadio u1 false']);
  });

  it('opens from the keyboard, and gives the focus back to the train on Escape', () => {
    draw();
    const drawn = one('[data-train="u1"]');
    expect(drawn.getAttribute('role')).toBe('button');
    expect(drawn.getAttribute('tabindex')).toBe('0');
    key('[data-train="u1"]', 'Enter');
    expect(document.activeElement).toBe(one('[data-radio="cut"]'));
    key('[data-radio="cut"]', 'Escape');
    expect(none(dialog('Train radio'))).toBe(true);
    expect(document.activeElement).toBe(drawn);
  });

  it('closes once the train has left the railway', () => {
    draw();
    click('[data-train="u1"]');
    draw(view({ trains: [] }));
    expect(none(dialog('Train radio'))).toBe(true);
  });
});

describe('faults and route picking', () => {
  it('drops the entrance picked when a fault opens, and the fault when a signal is clicked', () => {
    draw();
    click('[data-signal="L_S1"]');
    expect(one('[data-signal="L_S1"]').hasAttribute('data-entrance')).toBe(true);
    click('[data-section-hit="L_T5"]');
    expect(none('[data-entrance]')).toBe(true);
    expect(none(dialog('Section faults'))).toBe(false);
    click('[data-signal="L_S1"]');
    expect(none(dialog('Section faults'))).toBe(true);
    expect(one('[data-signal="L_S1"]').hasAttribute('data-entrance')).toBe(true);
    expect(sent).toEqual([]);
  });

  it('draws no hit lines, and trains as pictures, without faults', () => {
    act(() => {
      root.render(<Panel layout={layout} view={view()} />);
    });
    expect(none('[data-section-hit]')).toBe(true);
    expect(one('[data-train="u1"]').hasAttribute('role')).toBe(false);
  });
});

describe('the nodes', () => {
  function nodes(v: PanelView) {
    const asked: string[] = [];
    act(() => {
      root.render(
        <NodeList
          layout={layout}
          view={v}
          onNode={(node, start) => asked.push(`${start ? 'start' : 'kill'} ${node}`)}
        />,
      );
    });
    return asked;
  }
  const button = (name: string) => {
    const found = [...container.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === name,
    );
    if (found === undefined) throw new Error(`No button ${name}`);
    return found;
  };

  it('kills a live node and starts a dead one', () => {
    const v = view();
    const asked = nodes({
      ...v,
      nodes: [...v.nodes.slice(0, 2), { name: 'node-3', alive: false }],
    });
    act(() => {
      button('Kill node-1').click();
      button('Start node-3').click();
    });
    expect(asked).toEqual(['kill node-1', 'start node-3']);
    expect(button('Kill node-1').disabled).toBe(false);
  });

  it('on a real cluster, gives the command that kills or starts one, and links Backstage', () => {
    const v = view();
    act(() => {
      root.render(
        <NodeList
          layout={layout}
          view={{
            ...v,
            areas: { ...v.areas, single: { node: 'node-2' } },
            nodes: [
              { name: 'node-1', alive: true },
              { name: 'node-2', alive: true, unreachable: true },
              { name: 'node-3', alive: false },
            ],
          }}
          can={{
            nodes: { kill: 'npm run cluster:kill --', start: 'npm run cluster:start --' },
            backstage: { plant: 7081, 'node-1': 7082, 'node-2': 7083, 'node-3': 7084 },
          }}
        />,
      );
    });
    expect(container.querySelectorAll('button')).toHaveLength(0);
    const item = (name: string) => container.querySelector(`[data-node="${name}"]`);
    const command = (name: string) => item(name)?.querySelector('code')?.textContent;
    const link = (name: string) => item(name)?.querySelector('a')?.getAttribute('href');
    expect(command('node-1')).toBe('npm run cluster:kill -- node-1');
    expect(command('node-3')).toBe('npm run cluster:start -- node-3');
    expect(item('node-2')?.className).toBe('unreachable');
    expect(item('node-2')?.querySelector('.runs')?.textContent).toMatch(/^unreachable, and until/);
    expect(link('node-1')).toBe('http://localhost:7082/');
    expect(link('plant')).toBe('http://localhost:7081/');
    // A dead process serves nothing.
    expect(link('node-3')).toBeUndefined();
    expect(command('plant')).toBeUndefined();
  });

  it('names what the cluster learned of a node, and an incident that stopped nothing', () => {
    const text = (state: 'up' | 'unreachable' | 'dead') =>
      logText({ at: 0, kind: 'member', node: 'node-2', state });
    expect(text('unreachable')).toBe(
      'node-2 is unreachable: the cluster has stopped hearing from it',
    );
    expect(text('dead')).toBe('node-2 is out of the cluster');
    expect(text('up')).toBe('node-2 is in the cluster again');
    const incident = { kind: 'runThrough', train: 'u1', points: 'J_P1' } as Incident;
    expect(logText({ at: 0, kind: 'incident', incident, ranOn: true })).toBe(
      'INCIDENT: train u1 ran through J_P1',
    );
  });

  it('never kills the last node running, and says why', () => {
    const asked = nodes({
      ...view(),
      nodes: [
        { name: 'node-1', alive: false },
        { name: 'node-2', alive: false },
        { name: 'node-3', alive: true },
      ],
    });
    const last = button('Kill node-3');
    expect(last.disabled).toBe(true);
    expect(last.title).toBe(LAST_NODE_WORDS);
    act(() => {
      last.click();
    });
    expect(asked).toEqual([]);
  });
});

describe('the log of nodes and failovers', () => {
  const at = 300_000;
  const entries: PageLogEntry[] = [
    { at, kind: 'node', node: 'node-2', alive: false, left: ['node-1', 'node-3'] },
    { at, kind: 'node', node: 'node-1', alive: false, left: ['node-3'] },
    { at, kind: 'node', node: 'node-1', alive: true },
    { at, kind: 'failover', entity: 'area', id: 'single', from: 'node-2', to: null },
    { at, kind: 'failover', entity: 'area', id: 'single', from: null, to: 'node-3' },
    { at, kind: 'failover', entity: 'area', id: 'junction', from: 'node-3', to: 'node-1' },
    { at, kind: 'failover', entity: 'dispatcher', id: 'dispatcher', from: 'node-2', to: null },
    { at, kind: 'radio', train: 'u1_2', headcode: '1T01', cut: false },
  ];

  it('tells each in words, naming areas as the layout does', () => {
    expect(entries.map((e) => logText(e, layout))).toEqual([
      'node-2 killed',
      "node-1 killed: node-3 and the plant's member keep the cluster, since the plant's member is its first seed, and node-3 takes on everything",
      'node-1 started',
      "Single line's interlocking went down with node-2",
      "Single line's interlocking failed over to node-3",
      "Junction's interlocking moved from node-3 to node-1",
      'The dispatcher went down with node-2',
      "1T01's radio restored",
    ]);
    expect(logText(entries[3] as PageLogEntry)).toBe("single's interlocking went down with node-2");
  });

  it('draws them in the log, with areas named', () => {
    act(() => {
      root.render(<Log entries={entries} dayStartsAt={7 * 3_600_000} layout={layout} />);
    });
    expect(container.textContent).toContain(
      "07:05:00 Single line's interlocking failed over to node-3",
    );
  });
});

describe('the incidents', () => {
  it('says there are none, or names each the plant recorded', () => {
    act(() => {
      root.render(<Incidents view={view()} />);
    });
    expect(container.textContent).toBe('No incidents');
    expect(none('[role="alert"]')).toBe(true);
    act(() => {
      root.render(
        <Incidents
          view={{
            ...view(),
            incidents: [{ at: 1, type: 'incident', kind: 'spad', train: 'u1', signal: 'L_S3' }],
          }}
        />,
      );
    });
    expect(one('[role="alert"]').textContent).toBe('1 incident: train u1 passed L_S3 at danger');
  });
});
