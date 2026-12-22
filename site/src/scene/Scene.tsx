// The 3D close-up under the panel (milestone 6). The page renders it once the panel has drawn, and
// it loads Three.js then, by a dynamic import of render/, so the panel's first render never waits
// on it (e2e/bundle.spec.ts checks the page's main chunk holds none). Without WebGL, or if the
// scene fails to start, it says so in its place, and the panel works as before. It only watches:
// nothing in it changes the run (decision 0027). It draws an area's board, with its track, from the
// close-up the worker sent in `ready`, and a layout with no scene block has none, so the page says
// so and loads no Three.js (milestone 6, T3).
//
// It draws the railway from the views the panel draws (milestone 6, T4, decision 0029): each view
// that comes is fed to the adapter with the page's real time it came at, and each frame asks the
// adapter what to draw a tick behind it. The feed is all it keeps, the last two views.
//
// The page says which area is in view and which train is followed, since the panel shows both, and
// the scene tells it when either changes: a followed train running out through a portal, or a click
// on a train. The camera is worked here, by the arrow keys while the scene has the focus, a drag,
// + and −, and a pinch, and the overlay is switched here too (T6). A plain wheel scrolls the page.
//
// `?scene-quality=low` draws it lightly, for software WebGL, as on CI. `?scene-test` hangs its
// probe on `window.signalBoxScene`, for the e2e tests to build and drop boards, build any area's,
// and read what it drew.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { AreaId, CloseUp, Layout, PanelView, TrainId, ViolationPlace } from 'signal-box';
import { obstructionWords, pointsWords, signalWords, trainWords } from '../panel/words.ts';
import {
  EMPTY_FEED,
  FOLLOW_ZOOM,
  WHOLE,
  ZOOM_STEP,
  arrival,
  beliefOf,
  boardOf,
  dragged,
  drawAt,
  feedOn,
  firstBoard,
  focusOn,
  followed,
  indexOf,
  keyed,
  pickOn,
  sceneOf,
  zoomed,
  type BoardSpec,
  type CameraView,
  type Feed,
  type Picked,
} from './model/index.ts';
import type { Frame, Quality, SceneHandle } from './render/index.ts';

type Render = typeof import('./render/index.ts');
let loading: Promise<Render> | null = null;
const loadRender = (): Promise<Render> => (loading ??= import('./render/index.ts'));

/** The scene's quality, from the page's query. */
function qualityOf(search: string): Quality {
  return new URLSearchParams(search).get('scene-quality') === 'low' ? 'low' : 'full';
}

/** How far the pointer moves, in pixels, before a press is a drag and not a click. */
const DRAG_FROM = 4;

export interface SceneProps {
  readonly layout: Layout;
  /** What the worker sent to draw the boards from, or null if the layout has no scene block. */
  readonly closeUp: CloseUp | null;
  /** The view the panel draws, or null before the first. */
  readonly view: PanelView | null;
  /** The area in view, or null for the close-up's first. */
  readonly area: AreaId | null;
  /** The train followed, if one is. */
  readonly following: TrainId | null;
  /** The train picked out, on the panel or here, if one is. */
  readonly selected: TrainId | null;
  /**
   * Where a replay's violation happened, which the camera opens on as the replay is ready, or null
   * for none. The visitor moves it from there.
   */
  readonly opening: ViolationPlace | null;
  /** The camera has gone on to another area, after the train it follows, or to a violation. */
  readonly onArea: (area: AreaId) => void;
  /** A train is to be followed, or, for null, followed no more. */
  readonly onFollow: (train: TrainId | null) => void;
  /** A click in the scene picked out a train, or, for null, nothing. */
  readonly onSelect: (train: TrainId | null) => void;
  /** An area's board is on screen. */
  readonly onSeen: (area: AreaId) => void;
  /** The scene couldn't start, so there's no close-up to look at. */
  readonly onFailed: () => void;
}

export function Scene(props: SceneProps) {
  if (props.closeUp === null) {
    return (
      <section className="scene" aria-label="The railway up close" data-state="none">
        <p className="scene-note" role="note">
          This layout has no scene laid out for it, so there’s no 3D close-up. The panel above works
          without it.
        </p>
      </section>
    );
  }
  return <CloseUpScene {...props} closeUp={props.closeUp} />;
}

function CloseUpScene(props: SceneProps & { readonly closeUp: CloseUp }) {
  const { layout, closeUp, view, following, selected, opening, onArea, onFollow } = props;
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<SceneHandle | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | { readonly failed: string }>('loading');
  // A new run sends its close-up again, the same layout's: the boards stay as they are.
  const first = useRef(closeUp);
  const track = useMemo(() => indexOf(first.current.track), []);
  const feed = useRef<Feed>(EMPTY_FEED);
  const area = props.area ?? first.current.track.boards[0]?.area ?? null;
  const [overlay, setOverlay] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);

  // What each frame reads, which React doesn't draw: where to look from, and the page's props.
  const look = useRef<CameraView>(WHOLE);
  const now = useRef({ ...props, area, overlay });
  now.current = { ...props, area, overlay };

  useEffect(() => {
    if (view !== null) feed.current = feedOn(feed.current, view, performance.now());
  }, [view]);
  // A followed train is kept up with as views come, not as frames are drawn, so the panel marks
  // its area even with the scene scrolled out of sight.
  useEffect(() => {
    if (view === null || following === null) return;
    const where = followed(sceneOf(track, feed.current, view.at), following);
    if (where === null) onFollow(null);
    else if (where.area !== area) onArea(where.area);
  }, [view, following]);

  /** What to draw this frame, and from where: on the train, if one is followed. */
  const frame = (): Frame => {
    const { area, overlay, following } = now.current;
    const at = drawAt(feed.current, performance.now());
    if (at === null) return { values: null, belief: null, look: look.current, following: false };
    const values = sceneOf(track, feed.current, at);
    if (following !== null) {
      const where = followed(values, following);
      if (where?.area === area) look.current = { ...look.current, at: where.at };
    }
    return {
      values,
      belief: overlay ? beliefOf(feed.current, at) : null,
      look: look.current,
      following: following !== null,
    };
  };

  // Another area: its board, with the camera coming in over the portal from the last one, or, for
  // a visitor who asks for less motion, there at once.
  const drawn = useRef<AreaId | null>(null);
  useEffect(() => {
    if (state !== 'ready' || area === null || drawn.current === area) return;
    const spec = boardOf(first.current, area);
    if (spec?.track === undefined) return;
    const from = arrival(spec.track, drawn.current);
    drawn.current = area;
    setPicked(null);
    if (following === null) look.current = { ...look.current, zoom: 1, at: [0, 0] };
    else if (from !== null) look.current = { ...look.current, at: from.at };
    handle.current?.setBoard(spec, {
      from: following === null || from === null ? from : { ...from, zoom: look.current.zoom },
      cut: lessMotion().matches,
    });
  }, [state, area, following]);

  // A replay opens on its violation: its board, then the spot on it. This comes after the board's own
  // effect, which looks at the whole of a new one, so the spot stands. It waits for the scene, so a
  // link to a run opens on it however long the scene takes to load.
  const opened = useRef<ViolationPlace | null>(null);
  useEffect(() => {
    if (state !== 'ready' || opened.current === opening) return;
    if (opening === null) {
      opened.current = null;
      return;
    }
    const focus = focusOn(track, opening);
    if (focus.area !== area) {
      onArea(focus.area);
      return;
    }
    opened.current = opening;
    look.current = { ...look.current, ...focus.look };
  }, [state, area, opening]);

  // Following begins near the train, and ends where it is.
  useEffect(() => {
    if (following === null) return;
    look.current = { ...look.current, zoom: Math.min(look.current.zoom, FOLLOW_ZOOM) };
  }, [following]);

  useEffect(() => {
    const shown = first.current;
    const failed = (error: unknown) => {
      setState({ failed: error instanceof Error ? error.message : String(error) });
      now.current.onFailed();
    };
    const opening = now.current.area;
    const board = (opening === null ? null : boardOf(shown, opening)) ?? firstBoard(shown);
    if (board === null) {
      failed('the close-up has no boards');
      return;
    }
    let gone = false;
    const still = lessMotion();
    const onStill = () => handle.current?.setStill(still.matches);
    loadRender().then((render) => {
      if (gone || host.current === null) return;
      try {
        handle.current = render.mountScene(host.current, {
          quality: qualityOf(location.search),
          board,
          frame,
        });
      } catch (error) {
        failed(error);
        return;
      }
      drawn.current = board.track?.area ?? null;
      onStill();
      still.addEventListener('change', onStill);
      if (new URLSearchParams(location.search).has('scene-test')) {
        exposeProbe(handle.current, shown);
      }
      setState('ready');
    }, failed);
    return () => {
      gone = true;
      still.removeEventListener('change', onStill);
      handle.current?.dispose();
      handle.current = null;
    };
  }, [track]);

  // Each area's board, once it's on screen.
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    if (state !== 'ready' || host.current === null) return;
    const seen = new IntersectionObserver((entries) => {
      setOnScreen(entries.at(-1)?.isIntersecting === true);
    });
    seen.observe(host.current);
    return () => {
      seen.disconnect();
    };
  }, [state]);
  useEffect(() => {
    if (onScreen && area !== null) now.current.onSeen(area);
  }, [onScreen, area]);

  // ----- the pointer: hovering says what's there, a click picks out a train, a drag walks round -----
  const pointer = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const boardSize = (): BoardSpec['size'] =>
    first.current.track.boards.find((b) => b.area === now.current.area)?.board ?? [1, 1];
  const pick = (): Picked | null => {
    const board = first.current.track.boards.find((b) => b.area === now.current.area);
    const at = drawAt(feed.current, performance.now());
    if (pointer.current === null || board === undefined || at === null) return null;
    const ray = handle.current?.ray(pointer.current.x, pointer.current.y);
    return ray === undefined ? null : pickOn(board, sceneOf(track, feed.current, at), ray);
  };
  const point = (e: { clientX: number; clientY: number }) => {
    const box = host.current?.getBoundingClientRect();
    pointer.current = { x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) };
  };
  // What's under a still pointer changes as the railway moves.
  useEffect(() => {
    if (pointer.current !== null && press.current === null) setPicked(pick());
  }, [view]);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    press.current = { x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    point(e);
    const p = press.current;
    if (p === null) {
      setPicked(pick());
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < DRAG_FROM) return;
    press.current = { x: e.clientX, y: e.clientY, moved: true };
    look.current = dragged(look.current, dx, dy);
  };
  const onPointerUp = (e: PointerEvent) => {
    const p = press.current;
    press.current = null;
    if (p === null || p.moved) return;
    point(e);
    const on = pick();
    setPicked(on);
    props.onSelect(on?.kind === 'train' ? on.id : null);
  };

  const zoom = (factor: number) => {
    look.current = zoomed(look.current, factor, boardSize());
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const next = keyed(look.current, e.key, boardSize());
    if (next === null) return;
    e.preventDefault();
    look.current = next;
  };
  // A pinch comes as a wheel with Ctrl held, and so does Ctrl with a wheel. React's own wheel
  // listener can't stop the page zooming with it, so this is the element's.
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      point(e);
      const ray = handle.current?.ray(pointer.current?.x ?? 0, pointer.current?.y ?? 0);
      const to = ray === undefined ? null : (handle.current?.ground(ray) ?? null);
      const factor = Math.exp(Math.min(Math.max(e.deltaY, -60), 60) * 0.01);
      look.current = zoomed(look.current, factor, boardSize(), to);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
    };
  }, []);

  const name = layout.areas.find((a) => a.id === area)?.name ?? area ?? '';
  const headcode = (id: TrainId) => view?.trains.find((t) => t.id === id)?.headcode;
  const pickable = selected === null ? undefined : headcode(selected);
  const ready = state === 'ready';
  return (
    <section
      className="scene"
      aria-label="The railway up close"
      data-state={typeof state === 'string' ? state : 'failed'}
      data-area={area ?? undefined}
      data-following={following ?? undefined}
    >
      <div
        className={`scene-view${picked?.kind === 'train' ? ' on-train' : ''}`}
        ref={host}
        {...(ready
          ? {
              tabIndex: 0,
              role: 'application',
              'aria-label': `${name} in 3D. The arrow keys walk round it and tilt, plus and minus move nearer and further, and 0 shows it all.`,
              onKeyDown,
              onPointerDown,
              onPointerMove,
              onPointerUp,
              onPointerCancel: () => {
                press.current = null;
              },
              onPointerLeave: () => {
                pointer.current = null;
                setPicked(null);
              },
            }
          : {})}
      />
      {ready && (
        <div className="scene-bar">
          <h2>{name}</h2>
          {following !== null ? (
            <button
              type="button"
              data-follow="stop"
              onClick={() => {
                onFollow(null);
              }}
            >
              Stop following {headcode(following) ?? following}
            </button>
          ) : pickable === undefined || selected === null ? null : (
            <button
              type="button"
              data-follow="start"
              onClick={() => {
                onFollow(selected);
              }}
            >
              Follow {pickable}
            </button>
          )}
          <label>
            <input
              type="checkbox"
              role="switch"
              checked={overlay}
              onChange={(e) => {
                setOverlay(e.target.checked);
              }}
            />{' '}
            Show what the interlocking believes
          </label>
          <span className="scene-zoom">
            <button
              type="button"
              aria-label="Nearer"
              onClick={() => {
                zoom(ZOOM_STEP);
              }}
            >
              +
            </button>
            <button
              type="button"
              aria-label="Further"
              onClick={() => {
                zoom(1 / ZOOM_STEP);
              }}
            >
              −
            </button>
            <button
              type="button"
              onClick={() => {
                onFollow(null);
                look.current = { ...look.current, zoom: 1, at: [0, 0] };
              }}
            >
              Whole board
            </button>
          </span>
        </div>
      )}
      {ready && (
        <p className="scene-words" aria-live="polite">
          {(view === null || picked === null ? undefined : wordsFor(layout, view, picked)) ??
            'Hover over a train, a signal, points or anything on the line to read what’s there. Drag to walk round.'}
        </p>
      )}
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

/** What's under the pointer, in the panel's words, or nothing once it has gone. */
function wordsFor(layout: Layout, view: PanelView, picked: Picked): string | undefined {
  switch (picked.kind) {
    case 'train': {
      const train = view.trains.find((t) => t.id === picked.id);
      return train === undefined ? undefined : trainWords(layout, train);
    }
    case 'obstruction':
      return obstructionWords(view, picked.id);
    case 'signal':
      return signalWords(layout, view, picked.id);
    case 'points':
      return pointsWords(view, picked.id);
  }
}

/** Whether the visitor asks for less motion, and when that changes. */
const lessMotion = (): MediaQueryList => window.matchMedia('(prefers-reduced-motion: reduce)');

/** Hangs the scene's probe on `window`, for the e2e tests. */
function exposeProbe({ probe }: SceneHandle, shown: CloseUp): void {
  const specOf = (area: AreaId): BoardSpec => {
    const spec = boardOf(shown, area);
    if (spec === null) throw new Error(`No board for area ${area}`);
    return spec;
  };
  Object.assign(window, {
    signalBoxScene: {
      ...probe,
      areas: () => shown.track.boards.map((b) => b.area),
      buildArea: (area: AreaId) => {
        probe.build(specOf(area));
      },
      countArea: (area: AreaId, quality: Quality) => probe.countBoard(specOf(area), quality),
    },
  });
}
