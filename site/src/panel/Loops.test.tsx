// @vitest-environment jsdom
// Little Railway on the panel (milestone 6, T8): a train's authority follows its loop round, the
// way the train will go, and the line under the bridge breaks where the other passes over it, while
// the diamond, on the flat, has no gap. On the network, authority follows the track to the first
// points, then goes straight to its end.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { loadLayout, type PanelView } from 'signal-box';
import { describe, expect, it } from 'vitest';
import little from '../../../layouts/little-railway.json' with { type: 'json' };
import network from '../../../layouts/network.json' with { type: 'json' };
import { authorityPath, endAt, headAt, overbridges } from './geometry.ts';
import { Panel } from './Panel.tsx';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const loops = loadLayout(little);
const demo = loadLayout(network);

describe("a train's authority on the panel", () => {
  it('follows a loop round to its signal, corner by corner', () => {
    const head = { section: 'AT4', direction: 'up' } as const;
    // Halfway along AT4, eight units of line, is four from its start: on its first straight.
    expect(authorityPath(loops, head, 54, { signal: 'S1' })).toEqual([
      [4, 8],
      [2, 8],
      [2, 6],
      [2, 3],
      [16, 3],
      [26, 3],
      [26, 5],
    ]);
  });

  it('stops at the end it has reached, and is null for one that isn’t there', () => {
    const head = { section: 'AT3', direction: 'up' } as const;
    const length = loops.sections.find((s) => s.id === 'AT3')?.length ?? 0;
    expect(authorityPath(loops, head, length, { signal: 'S2' })).toEqual([[8, 8]]);
    expect(authorityPath(loops, head, 0, { signal: 'nowhere' })).toBeNull();
    expect(
      authorityPath(loops, { section: 'nowhere', direction: 'up' }, 0, { signal: 'S2' }),
    ).toBeNull();
  });

  it('goes straight to its end from the first points on the way', () => {
    for (const signal of demo.signals) {
      const section = demo.sections.find((s) => s.id === signal.section);
      if (section === undefined) throw new Error(`No section for ${signal.id}`);
      const direction = section.ends[1] === signal.end ? 'up' : 'down';
      for (const route of demo.routeTable.filter((r) => r.entrance === signal.id)) {
        if (route.exit === null) continue;
        const head = { section: section.id, direction } as const;
        const end = { signal: route.exit };
        const line = authorityPath(demo, head, section.length / 2, end) ?? [];
        expect(line[0]).toEqual(headAt(demo, head, section.length / 2));
        expect(line.at(-1)).toEqual(endAt(demo, end));
      }
    }
  });
});

describe('the bridge on the panel', () => {
  it('is loop B over loop A, where the scene has it, and the network has none', () => {
    expect(overbridges(loops)).toEqual([{ over: 'BT3', under: 'AT6', at: [20, 3], way: [1, 0] }]);
    expect(overbridges(demo)).toEqual([]);
  });

  it('breaks the line below, and draws the one above over the gap', () => {
    const view: PanelView = {
      at: 0,
      rate: 1,
      speed: 1,
      live: true,
      sections: Object.fromEntries(
        loops.sections.map((s) => [
          s.id,
          { occupied: false, indication: false, lockedBy: [], failed: false },
        ]),
      ),
      points: {},
      signals: Object.fromEntries(
        loops.signals.map((s) => [s.id, { lamp: 'danger', aspect: 'danger' }]),
      ),
      routes: Object.fromEntries(loops.routeTable.map((r) => [r.id, { phase: 'unset' }])),
      trains: [],
      areas: { loops: { node: 'node-1' } },
      nodes: [{ name: 'node-1', alive: true }],
      dispatcher: { on: true, node: 'node-1' },
      incidents: [],
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => {
      root.render(<Panel layout={loops} view={view} />);
    });
    const drawn = [...container.querySelectorAll('[data-section], [data-under-bridge]')].map(
      (e) =>
        e.getAttribute('data-section') ?? `gap in ${e.getAttribute('data-under-bridge') ?? ''}`,
    );
    expect(drawn).toHaveLength(loops.sections.length + 1);
    expect(drawn.slice(-2)).toEqual(['gap in AT6', 'BT3']);
    // The drawing's shape, which holds it to the height a window has to spare.
    const box = container.querySelector<HTMLElement>('.drawing');
    expect(Number(box?.style.getPropertyValue('--aspect'))).toBeCloseTo(43 / 15.8, 6);
    act(() => {
      root.unmount();
    });
  });
});
