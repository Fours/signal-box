// The 3D close-up under the panel (milestone 6). The page renders it once the panel has drawn, and
// it loads Three.js then, by a dynamic import of render/, so the panel's first render never waits
// on it (e2e/bundle.spec.ts checks the page's main chunk holds none). Without WebGL, or if the
// scene fails to start, it says so in its place, and the panel works as before. It only watches:
// nothing in it changes the run (decision 0027). It draws the first area's board, with its track,
// from the close-up the worker sent in `ready`, and a layout with no scene block has none, so the
// page says so and loads no Three.js (milestone 6, T3).
//
// It draws the railway from the views the panel draws (milestone 6, T4, decision 0029): each view
// that comes is fed to the adapter with the page's real time it came at, and each frame asks the
// adapter what to draw a tick behind it. The feed is all it keeps, the last two views.
//
// `?scene-quality=low` draws it lightly, for software WebGL, as on CI. `?scene-test` hangs its
// probe on `window.signalBoxScene`, for the e2e tests to build and drop boards, build any area's,
// and read what it drew.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AreaId, CloseUp, PanelView } from 'signal-box';
import {
  EMPTY_FEED,
  boardOf,
  drawAt,
  feedOn,
  firstBoard,
  indexOf,
  sceneOf,
  type Feed,
  type SceneValues,
} from './model/index.ts';
import type { Quality, SceneHandle } from './render/index.ts';

type Render = typeof import('./render/index.ts');
let loading: Promise<Render> | null = null;
const loadRender = (): Promise<Render> => (loading ??= import('./render/index.ts'));

/** The scene's quality, from the page's query. */
function qualityOf(search: string): Quality {
  return new URLSearchParams(search).get('scene-quality') === 'low' ? 'low' : 'full';
}

export interface SceneProps {
  /** What the worker sent to draw the boards from, or null if the layout has no scene block. */
  readonly closeUp: CloseUp | null;
  /** The view the panel draws, or null before the first. */
  readonly view: PanelView | null;
}

export function Scene({ closeUp, view }: SceneProps) {
  if (closeUp === null) {
    return (
      <section className="scene" aria-label="The railway up close" data-state="none">
        <p className="scene-note" role="note">
          This layout has no scene laid out for it, so there’s no 3D close-up. The panel above works
          without it.
        </p>
      </section>
    );
  }
  return <CloseUpScene closeUp={closeUp} view={view} />;
}

function CloseUpScene({
  closeUp,
  view,
}: {
  readonly closeUp: CloseUp;
  readonly view: PanelView | null;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | { readonly failed: string }>('loading');
  // A new run sends its close-up again, the same layout's: the board drawn stays as it is.
  const first = useRef(closeUp);
  const track = useMemo(() => indexOf(first.current.track), []);
  const feed = useRef<Feed>(EMPTY_FEED);

  useEffect(() => {
    if (view !== null) feed.current = feedOn(feed.current, view, performance.now());
  }, [view]);

  useEffect(() => {
    const shown = first.current;
    const board = firstBoard(shown);
    if (board === null) {
      setState({ failed: 'the close-up has no boards' });
      return;
    }
    let gone = false;
    let handle: SceneHandle | null = null;
    loadRender().then(
      (render) => {
        if (gone || host.current === null) return;
        try {
          const values = (): SceneValues | null => {
            const at = drawAt(feed.current, performance.now());
            return at === null ? null : sceneOf(track, feed.current, at);
          };
          handle = render.mountScene(host.current, {
            quality: qualityOf(location.search),
            board,
            values,
          });
        } catch (error) {
          setState({ failed: error instanceof Error ? error.message : String(error) });
          return;
        }
        if (new URLSearchParams(location.search).has('scene-test')) {
          const { probe } = handle;
          Object.assign(window, {
            signalBoxScene: {
              ...probe,
              areas: () => shown.track.boards.map((b) => b.area),
              buildArea(area: AreaId) {
                const spec = boardOf(shown, area);
                if (spec === null) throw new Error(`No board for area ${area}`);
                probe.build(spec);
              },
              countArea(area: AreaId, quality: Quality) {
                const spec = boardOf(shown, area);
                if (spec === null) throw new Error(`No board for area ${area}`);
                return probe.countBoard(spec, quality);
              },
            },
          });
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
  }, [track]);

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
