// @vitest-environment jsdom
// The dev view's smoke test: it renders each built-in layout, sets and cancels routes from clicks
// on its signals, and shows refusals with their reasons. It runs network-hour on three nodes, with
// trains labelled by headcode and their ends of authority drawn, kills and restarts a node, and
// turns the dispatcher off and on. Under each layout, the plan of its scene's boards, with every
// problem its scene's checks find. On a ManualScheduler, so time moves only when the test moves it.
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { App } from './App.tsx';
import { layouts, timetables } from './layouts.ts';
import { ScenePlan } from './ScenePlan.tsx';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let base: ManualScheduler;
let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  base = new ManualScheduler();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <App layouts={layouts} timetables={timetables} base={base} random={seededRandom(1)} />,
    );
    await drain();
  });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    await advance(100);
  });
  container.remove();
});

/** Runs what's ready until a few event-loop turns in a row find nothing, so promises settle. */
async function drain(): Promise<void> {
  for (let quiet = 0; quiet < 3;) {
    quiet = base.runReady() === 0 ? quiet + 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** Moves the base clock on by `ms`, running each timer at its due time. */
async function advance(ms: number): Promise<void> {
  const target = base.now() + ms;
  await drain();
  for (let next = base.nextTimerAt(); next !== undefined && next <= target;) {
    base.advanceTo(Math.max(next, base.now()));
    await drain();
    next = base.nextTimerAt();
  }
  base.advanceTo(target);
  await drain();
}

async function run(ms: number): Promise<void> {
  await act(() => advance(ms));
}

function find(selector: string): Element {
  const found = container.querySelector(selector);
  if (found === null) throw new Error(`Nothing matches ${selector}`);
  return found;
}

async function pick(label: string, value: string): Promise<void> {
  await act(async () => {
    const select = find(`select[aria-label="${label}"]`) as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await drain();
  });
}

async function fire(selector: string, type: 'click' | 'contextmenu'): Promise<void> {
  await act(async () => {
    find(selector).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    await drain();
  });
}

const text = () => container.textContent;

it('renders each built-in layout', async () => {
  expect(layouts.map((l) => l.id).sort()).toEqual([
    'double-junction',
    'little-railway',
    'network',
    'passing-loop',
    'terminus',
  ]);
  for (const layout of layouts) {
    await act(async () => {
      const select = find('select[aria-label="Layout"]') as HTMLSelectElement;
      select.value = layout.id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await drain();
    });
    await run(1_000);
    expect(find('svg.railway').getAttribute('aria-label')).toBe(layout.name);
    const railway = find('svg.railway');
    expect(railway.querySelectorAll('[data-section]')).toHaveLength(layout.sections.length);
    expect(railway.querySelectorAll('[data-signal]')).toHaveLength(layout.signals.length);
    expect(railway.querySelectorAll('[data-points]')).toHaveLength(layout.points.length);
    // Once the field has reported, nothing is unknown.
    expect(container.querySelectorAll('.section.unknown')).toHaveLength(0);
  }
});

it("plans the network's boards under it, and says a layout without a scene has none", async () => {
  await pick('Layout', 'network');
  const network = layouts.find((l) => l.id === 'network');
  expect(find('.scene-plan').textContent).toContain('Every check passes.');
  const boards = [...container.querySelectorAll('.scene-board svg')];
  expect(boards.map((b) => b.getAttribute('aria-label'))).toEqual([
    "junction's board",
    "single's board",
    "terminus's board",
  ]);
  expect(container.querySelectorAll('[data-scene-section]')).toHaveLength(
    network?.sections.length ?? 0,
  );
  await pick('Layout', 'passing-loop');
  expect(find('.scene-plan').textContent).toContain('no scene block');
});

it('lists the problems of a scene block that fails its checks, and lays what it can', async () => {
  const network = layouts.find((l) => l.id === 'network');
  if (network?.scene === undefined) throw new Error('No scene');
  const { junction } = network.scene.areas;
  if (junction === undefined) throw new Error('No junction');
  const draft = {
    ...network.scene,
    areas: { ...network.scene.areas, junction: { ...junction, board: [100, 61] as const } },
  };
  // The layout as the dev view loads one whose scene fails: without its scene block.
  const bare = Object.fromEntries(
    Object.entries(network).filter(([key]) => key !== 'scene'),
  ) as unknown as typeof network;
  await act(async () => {
    root.render(<ScenePlan layout={bare} draft={draft} />);
    await drain();
  });
  expect(find('[aria-label="Scene problems"]').textContent).toMatch(/runs off junction's board/);
  expect(container.querySelectorAll('.scene-board')).toHaveLength(3);
});

it('sets a route from two clicks, refuses a conflicting one with its reason, and cancels', async () => {
  await run(1_000);
  await fire('[data-signal="S1"]', 'click');
  expect(find('[data-signal="S1"]').classList).toContain('entrance');
  expect(find('[data-signal="S4"]').classList).toContain('exit');
  await fire('[data-signal="S4"]', 'click');
  await run(6_000);
  expect(find('[data-route="S1-S4"]').textContent).toBe('S1-S4: cleared');
  expect(find('[data-signal="S1"]').classList).toContain('proceed');
  expect(find('[data-section="T2"]').classList).toContain('cleared');

  await fire('[data-signal="S3"]', 'click');
  await fire('[data-signal="S6"]', 'click');
  await run(200);
  expect(text()).toContain('Set S3-S6 refused: conflicts with S1-S4');

  // A route to the end of the track: pick S4, then the end it runs to.
  await fire('[data-signal="S4"]', 'click');
  await fire('[data-end="J15"]', 'click');
  await run(500);
  expect(find('[data-route="S4-J15"]').textContent).toMatch(/S4-J15: (set|cleared)/);

  // Right-click the entrance to cancel. No train is near, so it releases at once.
  await fire('[data-signal="S1"]', 'contextmenu');
  await run(1_000);
  expect(container.querySelector('[data-route="S1-S4"]')).toBeNull();
  expect(find('[data-signal="S1"]').classList).toContain('danger');
});

it('notes clicks that make no route, and a cancel with nothing set', async () => {
  await run(1_000);
  await fire('[data-signal="S1"]', 'click');
  await fire('[data-signal="S6"]', 'click');
  expect(text()).toContain('No route from S1 to S6');
  await fire('[data-signal="S1"]', 'contextmenu');
  expect(text()).toContain('No route from S1 is set');
  await fire('[data-signal="S1"]', 'click');
  await fire('[data-signal="S1"]', 'click');
  expect(find('[data-signal="S1"]').classList).not.toContain('entrance');
});

it('places a train, runs faster, restarts the area, and logs the plant', async () => {
  await run(1_000);
  await act(async () => {
    const speed = find('select[aria-label="Speed"]') as HTMLSelectElement;
    speed.value = '10';
    speed.dispatchEvent(new Event('change', { bubbles: true }));
    await drain();
  });
  await fire('button:not([aria-label])', 'click');
  await run(500);
  expect(text()).toContain('train T1 placed on T1');
  expect(find('[data-section="T1"]').classList).toContain('occupied');
  // 1 s of the base clock is 10 s of the sim's.
  const before = Number(/t = ([\d.]+) s/.exec(text())?.[1]);
  await run(1_000);
  const after = Number(/t = ([\d.]+) s/.exec(text())?.[1]);
  expect(after - before).toBeCloseTo(10, 0);

  const restart = [...container.querySelectorAll('button')].find((b) =>
    b.textContent.startsWith('Restart'),
  );
  await act(async () => {
    restart?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await drain();
  });
  await run(500);
  expect(text()).toContain('Restarted area dj');

  // A new layout runs at the speed picked.
  await act(async () => {
    const select = find('select[aria-label="Layout"]') as HTMLSelectElement;
    select.value = 'terminus';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await drain();
  });
  await run(1_000);
  expect(text()).toMatch(/t = (9\.\d|10\.\d) s/);
  expect(container.querySelectorAll('.log li.incident')).toHaveLength(0);
});

it('runs network-hour on three nodes, kills and restarts a node, and turns the dispatcher off and on', async () => {
  expect(timetables.map((t) => t.timetable.id)).toEqual([
    'little-railway',
    'network-hour',
    'network-rush',
  ]);
  await pick('Layout', 'timetable:network-hour');
  await run(20_000);
  expect(text()).toContain('Timetable network-hour');

  // Trains labelled by headcode, each with its end of authority, and the node holding it.
  expect(container.querySelectorAll('[data-train]').length).toBeGreaterThan(0);
  expect(find('[data-train="u1"]').textContent).toContain('1T01');
  expect(find('[data-eoa="u1"]')).toBeDefined();
  expect(find('[data-train-row="u1"]').textContent).toMatch(
    /1T01 \(u1\).*on node-\d, authority to /,
  );

  // Every area and the dispatcher is held by some node.
  const nodes = () => [...container.querySelectorAll('[data-node]')];
  const held = nodes()
    .map((n) => n.textContent)
    .join(' ');
  for (const what of ['area junction', 'area single', 'area terminus', 'dispatcher']) {
    expect(held).toContain(what);
  }

  // Kill the node that holds the junction: it's shown dead, and the junction comes back elsewhere.
  const victim = nodes().find((n) => n.textContent.includes('area junction'));
  const name = victim?.getAttribute('data-node') ?? '';
  await fire(`button[aria-label="Kill ${name}"]`, 'click');
  await run(200);
  expect(find(`[data-node="${name}"]`).classList).toContain('dead');
  expect(text()).toContain(`Killed ${name}`);
  await run(40_000);
  const holder = nodes().find((n) => n.textContent.includes('area junction'));
  expect(holder?.getAttribute('data-node')).not.toBe(name);

  // Started again, it rejoins.
  await fire(`button[aria-label="Restart ${name}"]`, 'click');
  await run(20_000);
  expect(find(`[data-node="${name}"]`).classList).not.toContain('dead');
  expect(text()).toContain(`${name} is back in the cluster`);

  // The dispatcher off and on again.
  await run(2_000);
  expect(find('button[aria-label="Dispatcher"]').textContent).toBe('Dispatcher: on');
  await fire('button[aria-label="Dispatcher"]', 'click');
  await run(2_000);
  expect(find('button[aria-label="Dispatcher"]').textContent).toBe('Dispatcher: off');
  await fire('button[aria-label="Dispatcher"]', 'click');
  await run(2_000);
  expect(find('button[aria-label="Dispatcher"]').textContent).toBe('Dispatcher: on');
  expect(container.querySelectorAll('.log li.incident')).toHaveLength(0);
}, 120_000);
