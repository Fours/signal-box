// The 3D close-up under the panel (milestone 6). The page renders it once the panel has drawn, and
// it loads Three.js then, by a dynamic import of render/, so the panel's first render never waits
// on it (e2e/bundle.spec.ts checks the page's main chunk holds none). Without WebGL, or if the
// scene fails to start, it says so in its place, and the panel works as before. It only watches:
// nothing in it changes the run (decision 0027).
//
// `?scene-quality=low` draws it lightly, for software WebGL, as on CI. `?scene-test` hangs its
// probe on `window.signalBoxScene`, for the e2e tests to build and drop boards and read what it
// drew.
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_BOARD } from './model/index.ts';
import type { Quality, SceneHandle } from './render/index.ts';

type Render = typeof import('./render/index.ts');
let loading: Promise<Render> | null = null;
const loadRender = (): Promise<Render> => (loading ??= import('./render/index.ts'));

/** The scene's quality, from the page's query. */
function qualityOf(search: string): Quality {
  return new URLSearchParams(search).get('scene-quality') === 'low' ? 'low' : 'full';
}

export function Scene() {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | { readonly failed: string }>('loading');

  useEffect(() => {
    let gone = false;
    let handle: SceneHandle | null = null;
    loadRender().then(
      (render) => {
        if (gone || host.current === null) return;
        try {
          handle = render.mountScene(host.current, {
            quality: qualityOf(location.search),
            board: DEFAULT_BOARD,
          });
        } catch (error) {
          setState({ failed: error instanceof Error ? error.message : String(error) });
          return;
        }
        if (new URLSearchParams(location.search).has('scene-test')) {
          Object.assign(window, { signalBoxScene: handle.probe });
        }
        setState('ready');
      },
      (error: unknown) => {
        if (!gone) setState({ failed: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      gone = true;
      handle?.dispose();
      handle = null;
    };
  }, []);

  return (
    <section
      className="scene"
      aria-label="The railway up close"
      data-state={typeof state === 'string' ? state : 'failed'}
    >
      <div className="scene-view" ref={host} />
      {state === 'loading' && <p className="scene-note">Building the close-up…</p>}
      {typeof state === 'object' && (
        <p className="scene-note" role="note">
          The close-up couldn’t start here, so there’s no 3D view: {state.failed}. The panel above
          works without it.
        </p>
      )}
    </section>
  );
}
