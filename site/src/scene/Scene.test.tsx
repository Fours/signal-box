// @vitest-environment jsdom
// The scene's shell (milestone 6, T3, T6), with the drawing in render/ faked, since jsdom has no
// WebGL: what each frame is asked to draw and from where, what the pointer is on in words, what a
// click, a drag and a key do, following a train from board to board, reduced motion, what counts as
// seen, and what the page says without a scene block or without WebGL. e2e/scene.spec.ts draws it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { loadLayout, type CloseUp, type Layout, type PanelView, type TrainView } from 'signal-box';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import network from '../../../layouts/network.json' with { type: 'json' };
import { WHOLE, type BoardSpec, type Point3, type Ray } from './model/index.ts';
import type { Coming, SceneOptions } from './render/index.ts';
import { Scene, type SceneProps } from './Scene.tsx';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** What the page asked the fake drawing for. */
const drawing = vi.hoisted(() => ({
  options: null as SceneOptions | null,
  boards: [] as unknown[],
  still: [] as boolean[],
  disposed: 0,
  fails: null as string | null,
  /** The point of the scene under the pointer, wherever it is on the page. */
  under: [0, 0, 0] as readonly [number, number, number],
}));
vi.mock('./render/index.ts', () => ({
  mountScene(_host: HTMLElement, options: SceneOptions) {
    if (drawing.fails !== null) throw new Error(drawing.fails);
    drawing.options = options;
    return {
      setBoard: (spec: BoardSpec, coming?: Coming) => {
        drawing.boards.push([spec.track?.area, coming]);
      },
      ray: (): Ray => straightDown(drawing.under),
      ground: () => [drawing.under[0], drawing.under[2]],
      setStill: (still: boolean) => {
        drawing.still.push(still);
      },
      dispose: () => {
        drawing.disposed++;
      },
      probe: {},
    };
  },
}));
const straightDown = ([x, , y]: Point3): Ray => ({
  from: [x, 50, y],
  toward: [0, -1, 0],
  spread: 0.001,
});
const frame = () => {
  const next = drawing.options?.frame?.();
  if (next === undefined) throw new Error('No frame to draw');
  return next;
};

const layout: Layout = loadLayout(network);
/** Two boards of one straight section each, joined by a portal: the junction's and the line's. */
const board = (
  area: string,
  section: string,
  other: string,
): CloseUp['track']['boards'][number] => ({
  area,
  board: [100, 40],
  seed: 1,
  sections: [
    {
      id: section,
      ends: ['a', 'b'],
      metres: layout.sections.find((s) => s.id === section)?.length ?? 0,
      length: 80,
      samples: [
        [-40, 0],
        [0, 0],
        [40, 0],
      ],
    },
  ],
  joints: [
    { id: 'a', at: [-40, 0], heading: 90, end: null },
    { id: 'b', at: [40, 0], heading: 90, end: { kind: 'portal', facing: 90, leadsTo: other } },
  ],
  points: [],
  crossings: [],
  signals: [
    {
      id: area === 'junction' ? 'J_S1' : 'L_S1',
      section,
      end: 'b',
      at: [30, 10],
      facing: 270,
    },
  ],
});
const closeUp: CloseUp = {
  track: {
    metresPerUnit: 8.5,
    boards: [board('junction', 'J_T3', 'single'), board('single', 'L_T1', 'junction')],
  },
  platforms: [],
};

const train = (section: string, over: Partial<TrainView> = {}): TrainView => ({
  id: 'u1',
  headcode: '1T01',
  length: 60,
  sections: [section],
  direction: 'up',
  offset: 100,
  speed: 0,
  authority: null,
  radioCut: false,
  node: 'node-3',
  ...over,
});
const viewOf = (trains: readonly TrainView[], at = 60_000): PanelView => ({
  at,
  rate: 0,
  speed: 0,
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
  trains,
  areas: {},
  nodes: [],
  dispatcher: { on: true, node: null },
  incidents: [],
});

let host: HTMLDivElement;
let root: Root;
let asked: string[];
let onScreen: (on: boolean) => void;
let lessMotion: { matches: boolean; change: () => void };
beforeEach(() => {
  Object.assign(drawing, { options: null, boards: [], still: [], disposed: 0, fails: null });
  drawing.under = [0, 0, 19];
  asked = [];
  lessMotion = { matches: false, change: () => undefined };
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return lessMotion.matches;
    },
    addEventListener: (_: string, change: () => void) => {
      lessMotion.change = change;
    },
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
        onScreen = (on) => {
          act(() => {
            seen([{ isIntersecting: on }]);
          });
        };
      }
      observe() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.setPointerCapture = () => undefined;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  vi.unstubAllGlobals();
});

async function render(over: Partial<SceneProps> = {}): Promise<void> {
  const props: SceneProps = {
    layout,
    closeUp,
    view: viewOf([]),
    area: null,
    following: null,
    selected: null,
    opening: null,
    onArea: (area) => asked.push(`area ${area}`),
    onFollow: (id) => asked.push(`follow ${String(id)}`),
    onSelect: (id) => asked.push(`select ${String(id)}`),
    onSeen: (area) => asked.push(`seen ${area}`),
    onFailed: () => asked.push('failed'),
    ...over,
  };
  await act(async () => {
    root.render(<Scene {...props} />);
    // The drawing's chunk loads.
    await vi.dynamicImportSettled();
  });
}
const scene = () => host.querySelector('.scene');
const words = () => host.querySelector('.scene-words')?.textContent;
const canvas = () => {
  const element = host.querySelector<HTMLElement>('.scene-view');
  if (element === null) throw new Error('No scene');
  return element;
};
function pointer(type: string, clientX = 0, clientY = 0): void {
  act(() => {
    canvas().dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY }));
  });
}
function press(key: string, over: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...over });
  act(() => {
    canvas().dispatchEvent(event);
  });
  return event;
}
/** Where a train's middle car is drawn. */
function carAt(): Point3 {
  const cars = frame().values?.trains[0]?.cars ?? [];
  const car = cars[Math.floor(cars.length / 2)];
  if (car === undefined) throw new Error('No cars drawn');
  return [car.at[0], 1.3, car.at[1]];
}

describe('the scene, for a layout with no scene block', () => {
  it('says there is no close-up for it, and draws nothing', async () => {
    await render({ closeUp: null });
    expect(scene()?.getAttribute('data-state')).toBe('none');
    expect(scene()?.querySelector('[role="note"]')?.textContent).toMatch(
      /no scene laid out for it, so there’s no 3D close-up/,
    );
    expect(scene()?.querySelector('canvas')).toBeNull();
    expect(scene()?.querySelector('.scene-view')).toBeNull();
    expect(drawing.options).toBeNull();
  });
});

describe('the scene, where it can’t start', () => {
  it('says so and why, tells the page, and offers none of its controls', async () => {
    drawing.fails = 'Error creating WebGL context.';
    await render();
    expect(scene()?.getAttribute('data-state')).toBe('failed');
    expect(host.querySelector('[role="note"]')?.textContent).toMatch(
      /couldn’t start here.*Error creating WebGL context/,
    );
    expect(asked).toEqual(['failed']);
    expect(host.querySelector('.scene-bar')).toBeNull();
    expect(canvas().hasAttribute('tabindex')).toBe(false);
  });
});

describe('the area in view', () => {
  it('is the first at the start, then the one the page says, coming in over its portal', async () => {
    await render();
    expect(scene()?.getAttribute('data-area')).toBe('junction');
    expect(host.querySelector('.scene-bar h2')?.textContent).toBe('Junction');
    expect(drawing.options?.board.track?.area).toBe('junction');
    expect(drawing.boards).toEqual([]);
    await render({ area: 'single' });
    expect(scene()?.getAttribute('data-area')).toBe('single');
    expect(drawing.boards).toEqual([
      ['single', { from: { at: [40, 0], zoom: expect.any(Number) as number }, cut: false }],
    ]);
    // The whole of it, however near the last was seen.
    expect(frame().look).toMatchObject({ zoom: 1, at: [0, 0] });
  });

  it('counts as seen once it is on screen, each area in turn', async () => {
    await render();
    expect(asked).toEqual([]);
    onScreen(true);
    await render({ area: 'single' });
    onScreen(false);
    await render({ area: 'junction' });
    expect(asked).toEqual(['seen junction', 'seen single']);
  });
});

describe('working the camera', () => {
  it('by the keys, leaving the page the keys it has no use for', async () => {
    await render();
    expect(press('ArrowRight').defaultPrevented).toBe(true);
    expect(frame().look.round).toBeCloseTo(WHOLE.round + Math.PI / 2, 9);
    press('+');
    expect(frame().look.zoom).toBeLessThan(1);
    press('0');
    expect(frame().look.zoom).toBe(1);
    expect(press('Tab').defaultPrevented).toBe(false);
    // The browser's own zoom, not the scene's.
    expect(press('+', { metaKey: true }).defaultPrevented).toBe(false);
    expect(frame().look.zoom).toBe(1);
  });

  it('by its buttons, and by a pinch, while a plain wheel scrolls the page', async () => {
    await render();
    act(() => {
      host.querySelector<HTMLElement>('[aria-label="Nearer"]')?.click();
    });
    const near = frame().look.zoom;
    expect(near).toBeLessThan(1);
    const all = [...host.querySelectorAll<HTMLElement>('.scene-zoom button')].at(-1);
    expect(all?.textContent).toBe('Whole board');
    act(() => {
      all?.click();
    });
    expect(frame().look).toMatchObject({ zoom: 1, at: [0, 0] });
    act(() => {
      host.querySelector<HTMLElement>('[aria-label="Nearer"]')?.click();
    });
    const wheel = (over: WheelEventInit) => {
      const event = new WheelEvent('wheel', { deltaY: -30, cancelable: true, ...over });
      canvas().dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(wheel({})).toBe(false);
    expect(frame().look.zoom).toBe(near);
    expect(wheel({ ctrlKey: true })).toBe(true);
    expect(frame().look.zoom).toBeLessThan(near);
  });

  it('by a drag, which picks nothing out', async () => {
    await render({ view: viewOf([train('J_T3')]) });
    drawing.under = carAt();
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 160, 130);
    pointer('pointerup', 160, 130);
    expect(frame().look.round).not.toBe(WHOLE.round);
    expect(frame().look.tilt).not.toBe(WHOLE.tilt);
    expect(asked).toEqual([]);
  });
});

describe('the pointer', () => {
  it('reads out what it is on in the panel’s words, and nothing over the grass', async () => {
    await render({ view: viewOf([train('J_T3')]) });
    const hint = words();
    expect(hint).toMatch(/^Hover over/);
    drawing.under = [30, 0, 10];
    pointer('pointermove');
    expect(words()).toMatch(/^Signal J1, showing danger/);
    drawing.under = carAt();
    pointer('pointermove');
    expect(words()).toMatch(/^Train 1T01, at 0 km\/h/);
    drawing.under = [0, 0, 19];
    pointer('pointermove');
    expect(words()).toBe(hint);
  });

  it('picks out a train with a click, or nothing with a click on anything else', async () => {
    await render({ view: viewOf([train('J_T3')]) });
    drawing.under = carAt();
    pointer('pointerdown');
    pointer('pointerup');
    drawing.under = [30, 0, 10];
    pointer('pointerdown');
    pointer('pointerup');
    expect(asked).toEqual(['select u1', 'select null']);
  });

  it('offers to follow the train picked out, and to stop', async () => {
    const view = viewOf([train('J_T3')]);
    await render({ view });
    expect(host.querySelector('[data-follow]')).toBeNull();
    const click = () => {
      act(() => {
        host.querySelector<HTMLElement>('[data-follow]')?.click();
      });
    };
    await render({ view, selected: 'u1' });
    expect(host.querySelector('[data-follow]')?.textContent).toBe('Follow 1T01');
    click();
    await render({ view, selected: 'u1', following: 'u1' });
    expect(host.querySelector('[data-follow]')?.textContent).toBe('Stop following 1T01');
    click();
    expect(asked).toEqual(['follow u1', 'follow null']);
  });
});

describe('a replay', () => {
  /** A replay's view: not live, at the moment the page asked for. */
  const pastOf = (trains: readonly TrainView[], at: number): PanelView => ({
    ...viewOf(trains, at),
    live: false,
  });

  it('is drawn at the moment the panel draws, not a tick behind it', async () => {
    await render({ view: pastOf([train('J_T3')], 60_000) });
    expect(frame().values?.at).toBe(60_000);
    await render({ view: pastOf([train('J_T3', { offset: 102 })], 60_100) });
    expect(frame().values?.at).toBe(60_100);
    // Scrubbed back.
    await render({ view: pastOf([train('J_T3')], 30_000) });
    expect(frame().values?.at).toBe(30_000);
  });

  it('opens on its violation, once its board is there, and is the visitor’s from then on', async () => {
    const opening = { area: 'single', section: 'L_T1', offset: 0 };
    await render({ opening });
    // It asks the page for the area, as the panel marks it too.
    expect(asked).toEqual(['area single']);
    await render({ opening, area: 'single' });
    expect(drawing.boards).toEqual([['single', expect.anything()]]);
    const { look } = frame();
    expect(look.at[0]).toBeCloseTo(-40, 6);
    expect(look.zoom).toBeLessThan(0.5);
    // Another moment of the run leaves the camera where the visitor put it.
    press('0');
    await render({ opening, area: 'single', view: pastOf([], 70_000) });
    expect(frame().look).toMatchObject({ zoom: 1, at: [0, 0] });
    await render({ opening, area: 'junction' });
    expect(asked).toEqual(['area single']);
    expect(frame().look).toMatchObject({ zoom: 1, at: [0, 0] });
    // The same run played again opens on it again.
    await render({ opening: null, area: 'junction' });
    await render({ opening, area: 'junction' });
    expect(asked).toEqual(['area single', 'area single']);
  });

  it('says in words what lies on the line, and that a train struck it', async () => {
    const view = pastOf([], 60_000);
    const lying: PanelView = {
      ...view,
      sections: {
        ...view.sections,
        J_T3: { ...(view.sections['J_T3'] as PanelView['sections'][string]), obstruction: 50 },
      },
    };
    await render({ view: lying });
    drawing.under = [0, 0, 1.5];
    pointer('pointermove');
    expect(words()).toBe('Something lies on the line, 50 m along section J_T3.');
    await render({
      view: {
        ...lying,
        incidents: [
          {
            type: 'incident',
            kind: 'obstructionStruck',
            train: 'u1',
            section: 'J_T3',
            fault: 1,
            at: 60_000,
          },
        ],
      },
    });
    pointer('pointermove');
    expect(words()).toMatch(/A train has struck it\.$/);
  });
});

describe('following a train', () => {
  it('looks at it from near by, and goes on to the next area with it', async () => {
    await render({ view: viewOf([train('J_T3')]), following: 'u1' });
    const { look, following } = frame();
    expect(following).toBe(true);
    expect(look.zoom).toBeLessThan(0.5);
    expect(look.at[0]).toBeCloseTo(carAt()[0], 0);
    expect(asked).toEqual([]);
    const next = viewOf([train('L_T1')], 60_100);
    await render({ view: next, following: 'u1' });
    expect(asked).toEqual(['area single']);
    await render({ view: next, following: 'u1', area: 'single' });
    // As near as it was, not from the whole board.
    expect(drawing.boards).toEqual([
      ['single', { from: { at: [40, 0], zoom: look.zoom }, cut: false }],
    ]);
    expect(asked).toEqual(['area single']);
  });

  it('ends once the train has left the railway', async () => {
    await render({ view: viewOf([train('J_T3')]), following: 'u1' });
    await render({ view: viewOf([], 60_100), following: 'u1' });
    expect(asked).toEqual(['follow null']);
  });
});

describe('the overlay', () => {
  it('is off until it’s switched on, then tints what the interlocking believes', async () => {
    await render();
    expect(frame().belief).toBeNull();
    const toggle = host.querySelector<HTMLElement>('[role="switch"]');
    act(() => {
      toggle?.click();
    });
    expect(frame().belief?.J_T3).toEqual({ tint: 'clear', hides: false });
    act(() => {
      toggle?.click();
    });
    expect(frame().belief).toBeNull();
  });
});

describe('for a visitor who asks for less motion', () => {
  it('holds what moves of itself, and cuts to a board', async () => {
    lessMotion.matches = true;
    await render();
    expect(drawing.still).toEqual([true]);
    await render({ area: 'single' });
    expect(drawing.boards).toEqual([['single', expect.objectContaining({ cut: true })]]);
    // Changed while the page is open.
    lessMotion.matches = false;
    lessMotion.change();
    expect(drawing.still).toEqual([true, false]);
  });
});

it('lets the drawing go with the page', async () => {
  await render();
  act(() => {
    root.render(null);
  });
  expect(drawing.disposed).toBe(1);
});
