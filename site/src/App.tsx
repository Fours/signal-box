// The demo site's page: starts the live run in its worker, draws what it posts on the panel, and
// sends the visitor's routes and switches back as commands. The timeline below asks the worker for
// views from its history, and the panel draws them, read only, until back to live. It imports only
// types from the app, since the railway runs in the worker.
import { useEffect, useRef, useState } from 'react';
import type { Command, FromWorker, Layout, PanelView, ToWorker } from 'signal-box';
import { Clock, Dispatcher, Incidents, NodeList, SpeedControl } from './panel/Controls.tsx';
import { Log, LOG_LENGTH } from './panel/Log.tsx';
import { Panel } from './panel/Panel.tsx';
import { useRoutePicking } from './panel/routes.ts';
import type { PageLogEntry } from './panel/text.ts';
import { marksOf, Timeline, type Mark } from './panel/Timeline.tsx';

/** The speed a visit starts at unless `?speed=` says otherwise: an hour's timetable in 15 minutes. */
const DEFAULT_SPEED = 4;

interface Ready {
  readonly layout: Layout;
  readonly seed: number;
  readonly speeds: readonly number[];
  readonly dayStartsAt: number;
  readonly keeps: number;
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
  // Every mark of the span kept, which the log, keeping its last lines only, may not have.
  const [marks, setMarks] = useState<readonly Mark[]>([]);
  // A view from the timeline, drawn instead of the live one until back to live.
  const [past, setPast] = useState<PanelView | null>(null);
  // The last `viewAt` asked, and the last answered and drawn: answers come in order, so a drag
  // draws each as it comes, and those still coming after back to live are dropped.
  const asked = useRef(0);
  const drawn = useRef(0);

  const send = (message: ToWorker) => {
    worker.current?.postMessage(message);
  };
  const command = (c: Command) => {
    send({ type: 'command', command: c });
  };
  const addLog = (entries: readonly PageLogEntry[]) => {
    setLog((old) => [...old, ...entries].slice(-LOG_LENGTH));
    const added = marksOf(entries, Number.NEGATIVE_INFINITY, readied.current?.layout);
    if (added.length > 0) setMarks((old) => [...old, ...added]);
  };
  // The run's ready message, for what the worker posts before React has rendered it.
  const readied = useRef<Ready | null>(null);
  const scrub = (at: number) => {
    asked.current += 1;
    send({ type: 'viewAt', at, ask: asked.current });
  };
  const goLive = () => {
    drawn.current = asked.current;
    setPast(null);
  };

  useEffect(() => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (event: MessageEvent<FromWorker>) => {
      const message = event.data;
      if (message.type === 'ready') {
        // A new run, the visitor's or a fresh one after a long visit: nothing of the last is kept.
        readied.current = message;
        setReady(message);
        setLog([]);
        setMarks([]);
        goLive();
      } else if (message.type === 'view') {
        const live = message.view;
        setView(live);
        const keeps = readied.current?.keeps ?? Number.POSITIVE_INFINITY;
        setMarks((old) => {
          const from = live.at - keeps;
          return (old[0]?.at ?? from) < from ? old.filter((m) => m.at >= from) : old;
        });
      } else if (message.type === 'past') {
        if (message.ask > drawn.current) {
          drawn.current = message.ask;
          setPast(message.view);
        }
      } else if (message.type === 'log') addLog(message.entries);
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
            <Clock view={past ?? view} dayStartsAt={ready.dayStartsAt} />
            <SpeedControl
              speeds={ready.speeds}
              speed={view.speed}
              onSpeed={(speed) => {
                // A speed picked while looking back goes back to live at it.
                goLive();
                send({ type: 'speed', speed });
              }}
            />
            <Dispatcher
              view={view}
              onDispatcher={(on) => {
                command({ type: 'dispatcher', on });
              }}
            />
            <Incidents view={past ?? view} />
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
        <>
          <Desk
            ready={ready}
            view={past ?? view}
            log={log}
            command={command}
            note={(text) => {
              addLog([{ at: view.at, kind: 'note', text }]);
            }}
          />
          <Timeline
            from={Math.max(0, view.at - ready.keeps)}
            to={view.at}
            at={past?.at ?? null}
            marks={marks.filter((m) => m.at >= view.at - ready.keeps)}
            dayStartsAt={ready.dayStartsAt}
            onScrub={scrub}
            onLive={() => {
              goLive();
              send({ type: 'live' });
            }}
          />
        </>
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
 * and the log beside it. A view from the past is drawn read only: nothing on it can be worked.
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
    <div className={`desk${view.live ? '' : ' past'}`}>
      {view.live ? (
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
      ) : (
        <Panel layout={layout} view={view} />
      )}
      <aside>
        <h2>Nodes</h2>
        <NodeList
          layout={layout}
          view={view}
          {...(view.live
            ? {
                onNode: (node: string, start: boolean) => {
                  command({ type: start ? 'startNode' : 'killNode', node });
                },
              }
            : {})}
        />
        <Log entries={log} dayStartsAt={ready.dayStartsAt} layout={layout} />
      </aside>
    </div>
  );
}
