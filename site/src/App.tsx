// The demo site's page: starts the live run in its worker, draws what it posts on the panel, and
// sends the visitor's routes and switches back as commands. The timeline below asks the worker for
// views from its history, and the panel draws them, read only, until back to live. Backstage opens
// beside the panel, on a client over the worker, with the selection linked both ways. It imports
// only types from the app, since the railway runs in the worker.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { AreaId, Command, FromWorker, Layout, PanelView, ToWorker, TrainId } from 'signal-box';
import { eventOf } from './analytics.ts';
import { analytics } from './browser-analytics.ts';
import { BackstagePane } from './panel/Backstage.tsx';
import { entityOf, workerBackstage, type EntityKind } from './panel/backstage-client.ts';
import { Clock, Dispatcher, Incidents, NodeList, SpeedControl } from './panel/Controls.tsx';
import { Log, LOG_LENGTH } from './panel/Log.tsx';
import { Panel, type PanelInspect } from './panel/Panel.tsx';
import { useRoutePicking } from './panel/routes.ts';
import type { PageLogEntry } from './panel/text.ts';
import { marksOf, Timeline, type Mark } from './panel/Timeline.tsx';

/** The speed a visit starts at unless `?speed=` says otherwise: an hour's timetable in 15 minutes. */
const DEFAULT_SPEED = 4;

interface Ready {
  readonly layout: Layout;
  readonly seed: number;
  readonly systems: readonly string[];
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
  // Backstage: whether it's open, the system it shows, and what's selected in it. The panel asks
  // for an entity by kind and id, and its path is found once that system's hello has come.
  const [inspecting, setInspecting] = useState(false);
  const [system, setSystem] = useState('node-1');
  const [want, setWant] = useState<{ kind: EntityKind; id: string } | null>(null);
  const [path, setPath] = useState<string | undefined>(undefined);

  const send = (message: ToWorker) => {
    worker.current?.postMessage(message);
  };
  const hub = useMemo(
    () =>
      workerBackstage((request) => {
        worker.current?.postMessage({ type: 'backstage', request } satisfies ToWorker);
      }),
    [],
  );
  // A new client for each system picked, so Backstage starts over from its hello.
  const client = useMemo(() => hub.client(system), [hub, system]);
  const wanted = useSyncExternalStore(hub.subscribe, () =>
    want === null ? undefined : client.entityPath(want.kind, want.id),
  );
  const selected = want === null ? path : wanted;
  const onSelect = useCallback((picked: string) => {
    setWant(null);
    setPath(picked);
  }, []);
  const command = (c: Command) => {
    send({ type: 'command', command: c });
    const event = eventOf(c);
    if (event !== null) analytics.track(event);
  };
  const addLog = (entries: readonly PageLogEntry[]) => {
    setLog((old) => [...old, ...entries].slice(-LOG_LENGTH));
    const added = marksOf(entries, Number.NEGATIVE_INFINITY, readied.current?.layout);
    if (added.length > 0) setMarks((old) => [...old, ...added]);
  };
  // The run's ready message, for what the worker posts before React has rendered it.
  const readied = useRef<Ready | null>(null);
  // Whether the visitor has scrubbed since the panel was last live, so a drag counts once.
  const scrubbed = useRef(false);
  const scrub = (at: number) => {
    if (!scrubbed.current) analytics.track({ event: 'timeline_scrubbed' });
    scrubbed.current = true;
    asked.current += 1;
    send({ type: 'viewAt', at, ask: asked.current });
  };
  const goLive = () => {
    scrubbed.current = false;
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
        // Backstage's connection follows its system into the new run, but nothing selected does.
        setWant(null);
        setPath(undefined);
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
      else if (message.type === 'backstage') hub.receive(message.frame);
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
            <button
              type="button"
              className="open-backstage"
              aria-pressed={inspecting}
              onClick={() => {
                if (!inspecting) analytics.track({ event: 'backstage_opened' });
                setInspecting(!inspecting);
              }}
            >
              Backstage
            </button>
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
            {...(inspecting
              ? {
                  inspect: {
                    selected: want ?? (selected === undefined ? null : entityOf(selected)),
                    onArea: (area: AreaId) => {
                      const node = view.areas[area]?.node ?? null;
                      const name = ready.layout.areas.find((a) => a.id === area)?.name ?? area;
                      if (node === null) {
                        addLog([
                          {
                            at: view.at,
                            kind: 'note',
                            text: `No interlocking is running for ${name}, so Backstage has nothing to select.`,
                          },
                        ]);
                        return;
                      }
                      setSystem(node);
                      setWant({ kind: 'area', id: area });
                    },
                    onTrain: (train: TrainId) => {
                      const found = view.trains.find((t) => t.id === train);
                      if (found?.node == null) {
                        addLog([
                          {
                            at: view.at,
                            kind: 'note',
                            text: `${found?.headcode ?? train}'s computer isn't running on any node, so Backstage has nothing to select.`,
                          },
                        ]);
                        return;
                      }
                      setSystem(found.node);
                      setWant({ kind: 'train', id: train });
                    },
                  },
                  beside: (
                    <BackstagePane
                      hub={hub}
                      systems={ready.systems}
                      client={client}
                      onSystem={(picked) => {
                        setSystem(picked);
                        setWant(null);
                        setPath(undefined);
                      }}
                      selected={selected}
                      onSelect={onSelect}
                    />
                  ),
                }
              : {})}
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
  /** Backstage's selection, when it's open. */
  readonly inspect?: PanelInspect;
  /** Backstage, beside the panel and the log, when it's open. */
  readonly beside?: ReactNode;
}

/**
 * The panel, worked by clicks and the keyboard, with its faults, and the nodes, to kill and start,
 * and the log beside it. A view from the past is drawn read only: nothing on it can be worked.
 */
function Desk({ ready, view, log, command, note, inspect, beside }: DeskProps) {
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
    <div className={`desk${view.live ? '' : ' past'}${beside === undefined ? '' : ' inspecting'}`}>
      {view.live ? (
        <Panel
          layout={layout}
          view={view}
          picking={picking}
          {...(inspect === undefined ? {} : { inspect })}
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
      {beside}
    </div>
  );
}
