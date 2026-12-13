// @vitest-environment jsdom
// Working the panel, on hand-written views of the demo network: an entrance then an exit sets a
// route, its candidates lit; a choice where two routes join the pair; an end of the track; a set
// route's entrance asks to cancel it; the keyboard does all of it; and the log and the dispatcher's
// switch say what happened in words.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { loadLayout, type Layout, type PanelView } from 'signal-box';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import network from '../../../layouts/network.json' with { type: 'json' };
import { Dispatcher } from './Controls.tsx';
import { Log } from './Log.tsx';
import { Panel } from './Panel.tsx';
import { routeVia, useRoutePicking } from './routes.ts';
import { logRefused, logText, type PageLogEntry } from './text.ts';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const layout: Layout = loadLayout(network);

/** A quiet railway, with the routes given set. */
function view(set: Readonly<Record<string, 'set' | 'cleared' | 'approachLocked'>> = {}): PanelView {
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
    routes: Object.fromEntries(
      layout.routeTable.map((r) => [r.id, { phase: set[r.id] ?? 'unset' }]),
    ),
    trains: [],
    areas: {
      junction: { node: 'node-1' },
      single: { node: 'node-2' },
      terminus: { node: 'node-3' },
    },
    nodes: [],
    dispatcher: { on: false, node: 'node-2' },
    incidents: [],
  };
}

let container: HTMLDivElement;
let root: Root;
let requests: string[];
let notes: string[];

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  requests = [];
  notes = [];
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

function Worked({ v }: { v: PanelView }) {
  const picking = useRoutePicking(
    layout,
    (route) => (v.routes[route]?.phase ?? 'unset') !== 'unset',
    (type, route) => requests.push(`${type} ${route.id}`),
    (text) => notes.push(text),
    { cancelByClick: true },
  );
  return <Panel layout={layout} view={v} picking={picking} />;
}

function draw(v: PanelView = view()) {
  act(() => {
    root.render(<Worked v={v} />);
  });
}

const one = (selector: string): HTMLElement | SVGElement => {
  const found = container.querySelector<HTMLElement | SVGElement>(selector);
  if (found === null) throw new Error(`Nothing matches ${selector}`);
  return found;
};
const all = (selector: string) => [...container.querySelectorAll(selector)];
const signal = (id: string) => `[data-signal="${id}"]`;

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
const focus = (selector: string) => {
  act(() => {
    one(selector).focus();
  });
};
const caption = () => one('figcaption').textContent;
const focused = () => document.activeElement;

describe('setting a route by clicks', () => {
  it('lights the exits from the entrance picked, and sets the route to the one clicked', () => {
    draw();
    expect(one('.pick-hint').textContent).toContain('Click an entrance signal');
    click(signal('L_S1'));
    expect(one(signal('L_S1')).hasAttribute('data-entrance')).toBe(true);
    const candidates = all('[data-candidate]').map((e) => e.getAttribute('data-signal'));
    const exits = layout.routeTable.filter((r) => r.entrance === 'L_S1').map((r) => r.exit);
    expect(candidates.sort()).toEqual([...exits].sort());
    expect(one('.pick-hint').textContent).toContain('Entrance L_S1');
    click(signal('L_S3'));
    expect(requests).toEqual(['setRoute L_S1-L_S3']);
    expect(all('[data-candidate], [data-entrance]')).toEqual([]);
  });

  it('drops the entrance on Escape, a click on itself, or a click elsewhere', () => {
    draw();
    click(signal('L_S1'));
    key(signal('L_S1'), 'Escape');
    expect(all('[data-entrance]')).toEqual([]);
    click(signal('L_S1'));
    click(signal('L_S1'));
    expect(all('[data-entrance]')).toEqual([]);
    click(signal('L_S1'));
    click('[data-section="L_T1"]');
    expect(all('[data-entrance]')).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('notes a click that sets nothing', () => {
    draw();
    click(signal('L_S1'));
    click(signal('J_S1'));
    expect(notes).toEqual(['No route from L_S1 to J_S1']);
    expect(requests).toEqual([]);
  });

  it('offers both routes where two join the same pair, by the points they differ in', () => {
    draw();
    click(signal('T_S5'));
    click(signal('T_S6'));
    const dialog = one('[role="dialog"]');
    expect(dialog.getAttribute('aria-label')).toBe('Choose a route');
    const routes = layout.routeTable.filter((r) => r.entrance === 'T_S5' && r.exit === 'T_S6');
    expect(routes).toHaveLength(2);
    const buttons = all('[data-choose]');
    expect(buttons.map((b) => b.textContent)).toEqual(
      routes.map((r) => `By ${routeVia(r, routes)}`),
    );
    expect(buttons.map((b) => b.textContent)).toEqual([
      'By points T_P4 normal, T_P5 normal',
      'By points T_P1 reverse, T_P2 reverse, T_P3 reverse, T_P4 reverse, T_P5 reverse',
    ]);
    expect(focused()).toBe(buttons[0]);
    click(`[data-choose="${routes[1]?.id ?? ''}"]`);
    expect(requests).toEqual([`setRoute ${routes[1]?.id ?? ''}`]);
    expect(all('[role="dialog"]')).toEqual([]);
    // Neither, or Escape, sets nothing.
    click(signal('T_S5'));
    click(signal('T_S6'));
    key('[role="dialog"] button', 'Escape');
    expect(all('[role="dialog"]')).toEqual([]);
    expect(focused()).toBe(one(signal('T_S5')));
    expect(requests).toHaveLength(1);
  });

  it('sets a route to an end of the track, drawn while it is a candidate', () => {
    draw();
    expect(all('[data-end]')).toEqual([]);
    click(signal('J_S4'));
    expect(all('[data-end]').map((e) => e.getAttribute('data-end'))).toEqual(['J_J15']);
    focus('[data-end="J_J15"]');
    expect(caption()).toBe('The end of the track at J_J15. Click to set a route from J4 to here.');
    click('[data-end="J_J15"]');
    expect(requests).toEqual(['setRoute J_S4-J_J15']);
  });
});

describe('cancelling a route', () => {
  it('asks, naming the route, when its entrance is clicked, and cancels once confirmed', () => {
    draw(view({ 'L_S1-L_S3': 'cleared' }));
    click(signal('L_S1'));
    expect(one('[role="dialog"]').getAttribute('aria-label')).toBe('Cancel a route');
    expect(one('[role="dialog"] p').textContent).toBe('Cancel route L_S1-L_S3, from L1 to L3?');
    // Keep it, and nothing is asked.
    click('[role="dialog"] button.quiet');
    expect(requests).toEqual([]);
    click(signal('L_S1'));
    click('[data-confirm-cancel]');
    expect(requests).toEqual(['cancelRoute L_S1-L_S3']);
    expect(focused()).toBe(one(signal('L_S1')));
  });
});

describe('the keyboard', () => {
  it('makes every signal a button, in the order they stand from left to right', () => {
    draw();
    const signals = all('[data-signal]');
    expect(signals).toHaveLength(layout.signals.length);
    for (const s of signals) {
      expect(s.getAttribute('tabindex')).toBe('0');
      expect(s.getAttribute('role')).toBe('button');
    }
    const xs = signals.map((s) => Number(s.querySelector('.lamp')?.getAttribute('cx')));
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });

  it('sets and cancels a route with Enter alone, and says what it focuses', () => {
    draw();
    focus(signal('L_S1'));
    expect(caption()).toContain('Signal L1, showing danger.');
    key(signal('L_S1'), 'Enter');
    focus(signal('L_S3'));
    expect(caption()).toContain('Click to set a route from L1 to here.');
    key(signal('L_S3'), ' ');
    expect(requests).toEqual(['setRoute L_S1-L_S3']);

    draw(view({ 'L_S1-L_S3': 'cleared' }));
    focus(signal('L_S1'));
    expect(caption()).toContain('Route L_S1-L_S3 is set and cleared from it.');
    key(signal('L_S1'), 'Enter');
    // The question takes the focus, on its first answer, which Enter presses.
    expect(focused()).toBe(one('[data-confirm-cancel]'));
    act(() => {
      (focused() as HTMLButtonElement).click();
    });
    expect(requests).toEqual(['setRoute L_S1-L_S3', 'cancelRoute L_S1-L_S3']);
    expect(focused()).toBe(one(signal('L_S1')));
  });
});

describe('what the panel says', () => {
  it('follows the view under what is hovered, and forgets it once left', () => {
    draw();
    focus(signal('L_S1'));
    expect(caption()).toBe('Signal L1, showing danger.');
    const cleared = view({ 'L_S1-L_S3': 'cleared' });
    draw({
      ...cleared,
      signals: { ...cleared.signals, L_S1: { lamp: 'proceed', aspect: 'proceed' } },
    });
    expect(caption()).toBe(
      'Signal L1, showing proceed. Route L_S1-L_S3 is set and cleared from it.',
    );
    act(() => {
      (focused() as SVGElement).blur();
    });
    expect(caption()).toContain('Hover over anything');
  });
});

describe('the log', () => {
  const at = 65_000;
  const entries: PageLogEntry[] = [
    { at, kind: 'route', request: 'setRoute', route: 'L_S1-L_S3', reply: { ok: true } },
    {
      at,
      kind: 'route',
      request: 'setRoute',
      route: 'L_S2-L_S4',
      reply: { ok: false, refusal: { reason: 'conflict', with: 'L_S1-L_S3' } },
    },
    { at, kind: 'route', request: 'cancelRoute', route: 'L_S1-L_S3', reply: { ok: true } },
    { at, kind: 'route', request: 'cancelRoute', route: 'L_S1-L_S3', reply: null },
    { at, kind: 'approachLocked', route: 'J_S1-J_S2', ms: 120_000 },
    { at, kind: 'approachLocked', route: 'J_S1-J_S2', ms: 90_000 },
    { at, kind: 'dispatcher', on: false },
    {
      at,
      kind: 'dispatcherRefused',
      working: '2W00',
      route: 'L_S8-L_S2',
      refusal: { reason: 'pointsOccupied', points: 'L_P4' },
    },
    { at, kind: 'dispatcherRefused', working: '2W00', route: 'L_S8-L_S2', refusal: null },
    { at, kind: 'dispatcherCancelled', route: 'L_S1-L_S3' },
    { at, kind: 'node', node: 'node-1', alive: false },
    { at, kind: 'radio', train: 'u1', headcode: '1T01', cut: true },
    { at, kind: 'trackCircuit', section: 'L_T3', failed: true },
    { at, kind: 'ignored', asked: {}, why: 'The layout has no route X' },
    { at, kind: 'note', text: 'No route starts at L_S9' },
  ];

  it('tells each line in words', () => {
    expect(entries.map((e) => logText(e))).toEqual([
      'Set L_S1-L_S3',
      'Set L_S2-L_S4 refused: conflicts with L_S1-L_S3',
      'Cancelled L_S1-L_S3',
      "Cancel L_S1-L_S3: the area didn't answer in time",
      'J_S1-J_S2 approach locked: a train may have seen its signal clear, so it releases in up to 2 min, or once the train has stopped or passed',
      'J_S1-J_S2 approach locked: a train may have seen its signal clear, so it releases in up to 90 s, or once the train has stopped or passed',
      'Dispatcher off',
      'The dispatcher was refused L_S8-L_S2, for 2W00: points L_P4 occupied',
      'The dispatcher asked for L_S8-L_S2, for 2W00, and had no answer in time',
      'The dispatcher cancelled L_S1-L_S3: no train is coming to it',
      'node-1 killed',
      "1T01's radio cut",
      "L_T3's track circuit failed",
      'Not done: The layout has no route X',
      'No route starts at L_S9',
    ]);
    expect(entries.map(logRefused)).toEqual([
      false,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
  });

  it('lists the newest first, with the time of day, and marks what was refused', () => {
    act(() => {
      root.render(<Log entries={entries.slice(0, 2)} dayStartsAt={7 * 3_600_000} />);
    });
    const lines = all('.log li');
    expect(lines.map((l) => l.textContent)).toEqual([
      '07:01:05 Set L_S2-L_S4 refused: conflicts with L_S1-L_S3',
      '07:01:05 Set L_S1-L_S3',
    ]);
    expect(lines.map((l) => l.classList.contains('refused'))).toEqual([true, false]);
    act(() => {
      root.render(<Log entries={[]} dayStartsAt={0} />);
    });
    expect(one('.log .empty').textContent).toBe('Nothing yet.');
  });
});

describe("the dispatcher's switch", () => {
  it('says whether the dispatcher is on and where, and shows what was asked until it agrees', () => {
    const turned: boolean[] = [];
    const render = (v: PanelView) => {
      act(() => {
        root.render(<Dispatcher view={v} onDispatcher={(on) => turned.push(on)} />);
      });
    };
    const on = { ...view(), dispatcher: { on: true, node: 'node-2' } };
    render(on);
    const button = one('[role="switch"]');
    expect(button.getAttribute('aria-checked')).toBe('true');
    expect(one('.dispatcher').textContent).toBe('Dispatcher onon node-2');
    click('[role="switch"]');
    expect(turned).toEqual([false]);
    // Asked, but the journal doesn't say so yet.
    expect(button.getAttribute('aria-checked')).toBe('false');
    expect(one('.dispatcher .where').textContent).toBe('waiting for the dispatcher');
    render({ ...on, at: 61_000 });
    expect(button.getAttribute('aria-checked')).toBe('false');
    // The journal agrees, and the switch reads it again.
    render(view());
    expect(one('.dispatcher').textContent).toBe('Dispatcher offon node-2');
    click('[role="switch"]');
    expect(turned).toEqual([false, true]);
  });
});
