// @vitest-environment jsdom
// A layout with no scene block has no close-up (milestone 6, T3): the page says so in the scene's
// place, and loads no Three.js for it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Scene } from './Scene.tsx';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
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

describe('the scene, for a layout with no scene block', () => {
  it('says there is no close-up for it, and draws nothing', () => {
    act(() => {
      root.render(<Scene closeUp={null} view={null} />);
    });
    const scene = host.querySelector('.scene');
    expect(scene?.getAttribute('data-state')).toBe('none');
    expect(scene?.querySelector('[role="note"]')?.textContent).toMatch(
      /no scene laid out for it, so there’s no 3D close-up/,
    );
    expect(scene?.querySelector('canvas')).toBeNull();
    expect(scene?.querySelector('.scene-view')).toBeNull();
  });
});
