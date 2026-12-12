// The demo site's page: starts the live run in its worker and draws what it posts on the panel.
// It imports only types from the app, since the railway runs in the worker.
import { useEffect, useRef, useState } from 'react';
import type { FromWorker, Layout, PanelView, ToWorker } from 'signal-box';
import { Clock, Dispatcher, NodeList, SpeedControl } from './panel/Controls.tsx';
import { Panel } from './panel/Panel.tsx';

/** The speed a visit starts at unless `?speed=` says otherwise: an hour's timetable in 15 minutes. */
const DEFAULT_SPEED = 4;

interface Ready {
  readonly layout: Layout;
  readonly seed: number;
  readonly speeds: readonly number[];
  readonly dayStartsAt: number;
}

/** `?seed=` and `?speed=`, for tests and measuring, else a fresh seed and the default speed. */
function fromUrl(): { seed: number; speed: number } {
  const params = new URLSearchParams(window.location.search);
  const seed = Number(params.get('seed') ?? Number.NaN);
  const speed = Number(params.get('speed') ?? DEFAULT_SPEED);
  return {
    seed: Number.isSafeInteger(seed) ? seed : (crypto.getRandomValues(new Uint32Array(1))[0] ?? 1),
    speed,
  };
}

export function App() {
  const worker = useRef<Worker | null>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  const [view, setView] = useState<PanelView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const send = (message: ToWorker) => {
    worker.current?.postMessage(message);
  };

  useEffect(() => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (event: MessageEvent<FromWorker>) => {
      const message = event.data;
      if (message.type === 'ready') setReady(message);
      else if (message.type === 'view') setView(message.view);
      else if (message.type === 'failed') setFailed(message.message);
    };
    w.postMessage({ type: 'start', ...fromUrl() } satisfies ToWorker);
    return () => {
      w.terminate();
      worker.current = null;
    };
  }, []);

  return (
    <main className="site">
      <header className="controls">
        <h1>Signal Box</h1>
        {view === null || ready === null ? null : (
          <>
            <Clock view={view} dayStartsAt={ready.dayStartsAt} />
            <SpeedControl
              speeds={ready.speeds}
              speed={view.speed}
              onSpeed={(speed) => {
                send({ type: 'speed', speed });
              }}
            />
            <Dispatcher view={view} />
          </>
        )}
        <span className="seed">
          Seed <output aria-label="Seed">{ready?.seed ?? ''}</output>
        </span>
      </header>
      {failed !== null && (
        <p role="alert">
          The run stopped: {failed}{' '}
          <button
            type="button"
            onClick={() => {
              setFailed(null);
              send({ type: 'start', seed: fromUrl().seed, speed: DEFAULT_SPEED });
            }}
          >
            Start a new run
          </button>
        </p>
      )}
      {view === null || ready === null ? (
        <p className="starting">Starting the railway…</p>
      ) : (
        <div className="desk">
          <Panel layout={ready.layout} view={view} />
          <aside>
            <h2>Nodes</h2>
            <NodeList layout={ready.layout} view={view} />
          </aside>
        </div>
      )}
    </main>
  );
}
