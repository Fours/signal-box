// @vitest-environment jsdom
// The space under the panel (milestone 6, T6): the close-up alone, with no tabs, until Backstage is
// open, then the two as tabs, each kept as it was while the other is shown.
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Space, type SpaceTab } from './Space.tsx';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let mounts: string[];
let picked: SpaceTab[];
beforeEach(() => {
  mounts = [];
  picked = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
});

function Pane({ name }: { readonly name: string }) {
  useEffect(() => {
    mounts.push(name);
    return () => {
      mounts.push(`${name} gone`);
    };
  }, [name]);
  return <p data-pane={name}>{name}</p>;
}
function render(tab: SpaceTab, backstage: boolean): void {
  act(() => {
    root.render(
      <Space
        scene={<Pane name="scene" />}
        backstage={backstage ? <Pane name="backstage" /> : null}
        tab={tab}
        onTab={(next) => picked.push(next)}
      />,
    );
  });
}
const tabs = () => [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
const shown = () =>
  [...host.querySelectorAll('[data-pane]')]
    .filter((p) => p.closest('[hidden]') === null)
    .map((p) => p.getAttribute('data-pane'));

it('has no tabs until Backstage is open, then shows one at a time, and keeps both', () => {
  render('scene', false);
  expect(tabs()).toEqual([]);
  expect(shown()).toEqual(['scene']);
  render('backstage', true);
  expect(tabs().map((t) => [t.textContent, t.getAttribute('aria-selected')])).toEqual([
    ['Scene', 'false'],
    ['Backstage', 'true'],
  ]);
  expect(shown()).toEqual(['backstage']);
  render('scene', true);
  expect(shown()).toEqual(['scene']);
  // The scene's boards took a while to build, so opening Backstage mustn't start it again.
  render('scene', false);
  expect(mounts).toEqual(['scene', 'backstage', 'backstage gone']);
});

it('names each pane by its tab, and goes from one to the other by click or arrow key', () => {
  render('backstage', true);
  for (const tab of tabs()) {
    const pane = document.getElementById(tab.getAttribute('aria-controls') ?? '');
    expect(pane?.getAttribute('role')).toBe('tabpanel');
    expect(pane?.getAttribute('aria-labelledby')).toBe(tab.id);
  }
  // One stop for the Tab key: the tab that's shown.
  expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0]);
  const [scene, backstage] = tabs();
  act(() => {
    scene?.click();
  });
  act(() => {
    backstage?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  });
  expect(picked).toEqual(['scene', 'scene']);
  expect(document.activeElement).toBe(scene);
});
