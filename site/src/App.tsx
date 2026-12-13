// The demo site's page: starts the live run in its worker, draws what it posts on the panel, and
// sends the visitor's routes and switches back as commands. It imports only types from the app,
// since the railway runs in the worker.
import { useEffect, useRef, useState } from 'react';
import type { Command, FromWorker, Layout, PanelView, ToWorker } from 'signal-box';
import { Clock, Dispatcher, Incidents, NodeList, SpeedControl } from './panel/Controls.tsx';
import { Log, LOG_LENGTH } from './panel/Log.tsx';
import { Panel } from './panel/Panel.tsx';
import { useRoutePicking } from './panel/routes.ts';
import type { PageLogEntry } from './panel/text.ts';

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
  const [log, setLog] = useState<readonly PageLogEntry[]>([]);

  const send = (message: ToWorker) => {
    worker.current?.postMessage(message);
  };
  const command = (c: Command) => {
    send({ type: 'command', command: c });
  };
  const addLog = (entries: readonly PageLogEntry[]) => {
    setLog((old) => [...old, ...entries].slice(-LOG_LENGTH));
  };

  useEffect(() => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (event: MessageEvent<FromWorker>) => {
      const message = event.data;
      if (message.type === 'ready') setReady(message);
      else if (message.type === 'view') setView(message.view);
      else if (message.type === 'log') addLog(message.entries);
      else setFailed(message.message);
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
            <Dispatcher
              view={view}
              onDispatcher={(on) => {
                command({ type: 'dispatcher', on });
              }}
            />
            <Incidents view={view} />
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
              setLog([]);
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
        <Desk
          ready={ready}
          view={view}
          log={log}
          command={command}
          note={(text) => {
            addLog([{ at: view.at, kind: 'note', text }]);
          }}
        />
      )}
    </main>
  );
}

interface DeskProps {
  readonly ready: Ready;
  readonly view: PanelView;
  readonly log: readonly PageLogEntry[];
  readonly command: (command: Command) => void;
  readonly note: (text: string) => void;
}

/**
 * The panel, worked by clicks and the keyboard, with its faults, and the nodes, to kill and start,
 * and the log beside it.
 */
function Desk({ ready, view, log, command, note }: DeskProps) {
  const { layout } = ready;
  const picking = useRoutePicking(
    layout,
    (route) => (view.routes[route]?.phase ?? 'unset') !== 'unset',
    (type, route) => {
      command({ type, route: route.id });
    },
    note,
    { cancelByClick: true },
  );
  return (
    <div className="desk">
      <Panel
        layout={layout}
        view={view}
        picking={picking}
        faults={{
          onTrackCircuit: (section, failed) => {
            command({ type: 'failTrackCircuit', section, failed });
          },
          onRadio: (train, cut) => {
            command({ type: 'cutRadio', train, cut });
          },
        }}
      />
      <aside>
        <h2>Nodes</h2>
        <NodeList
          layout={layout}
          view={view}
          onNode={(node, start) => {
            command({ type: start ? 'startNode' : 'killNode', node });
          }}
        />
        <Log entries={log} dayStartsAt={ready.dayStartsAt} layout={layout} />
      </aside>
    </div>
  );
}
