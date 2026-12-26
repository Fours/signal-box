// The demo site's page: starts the live run in its worker, draws what it posts on the panel, and
// sends the visitor's routes and switches back as commands. The timeline below asks the worker for
// views from its history, and the panel draws them, read only, until back to live. The 3D close-up
// sits under the panel, on the area picked there, and Backstage opens beside it as a tab, on a
// client over the worker, with the selection linked both ways. A replay line, pasted or in the
// link's fragment, or a recorded run, plays on the panel read only in the live run's place, until
// back to the live railway (milestone 4, T7). It imports only types from the app, since the railway
// runs in the worker. On a real cluster it runs in processes, and the app is the same, on a
// connection to the plant's (decision 0032): what such a run can't do, its `ready` says, and the page
// doesn't offer.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type {
  AreaId,
  CloseUp,
  Command,
  FromWorker,
  Layout,
  PanelView,
  RailwayName,
  Replayed,
  RunCan,
  ToWorker,
  TrainId,
  ViolationAbout,
} from 'signal-box';
import { eventOf, replayEventOf } from './analytics.ts';
import { analytics } from './browser-analytics.ts';
import type { Connect, Connection } from './connection.ts';
import { BackstagePane } from './panel/Backstage.tsx';
import { entityOf, workerBackstage, type EntityKind } from './panel/backstage-client.ts';
import { Clock, Dispatcher, Incidents, NodeList, SpeedControl } from './panel/Controls.tsx';
import { Log, LOG_LENGTH } from './panel/Log.tsx';
import { Panel, type PanelCloseUp, type PanelInspect } from './panel/Panel.tsx';
import { useRoutePicking } from './panel/routes.ts';
import { Space, type SpaceTab } from './panel/Space.tsx';
import type { PageLogEntry } from './panel/text.ts';
import {
  hashOf,
  ReplayForm,
  Replaying,
  replayFromHash,
  replayLog,
  replayMarks,
  usePlayback,
  violationAt,
  type ReplayAsk,
} from './panel/Replay.tsx';
import { marksOf, Timeline, type Mark } from './panel/Timeline.tsx';
import { Scene } from './scene/Scene.tsx';

/** The speed a visit starts at unless `?speed=` says otherwise: an hour's timetable in 15 minutes. */
const DEFAULT_SPEED = 4;

/** A replay: running in the worker, or ready to play. */
type ReplayState =
  | { readonly status: 'running'; readonly doneMs: number; readonly untilMs: number }
  | { readonly status: 'ready'; readonly replayed: Replayed };

interface Ready {
  readonly layout: Layout;
  readonly seed: number;
  readonly systems: readonly string[];
  readonly speeds: readonly number[];
  readonly dayStartsAt: number;
  readonly keeps: number;
  readonly closeUp: CloseUp | null;
  readonly can: RunCan;
}

/** The entity at an actor's path in Backstage, an area or a train, or null for neither. */
const entityAt = (path: string | undefined) => (path === undefined ? null : entityOf(path));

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

export interface AppProps {
  readonly railway: RailwayName;
  /** Connects to the page's railway: the same function for as long as the page lives. */
  readonly connect: Connect;
  readonly title: string;
  /** The site's other pages, to link to above the panel. The real cluster's page has none. */
  readonly pages?: readonly SitePage[];
}

/** A page of the site, and what its link says. */
export interface SitePage {
  readonly href: string;
  readonly name: string;
}

/** The app, on one railway: its page's. */
export function App({ railway, connect, title, pages = [] }: AppProps) {
  const connection = useRef<Connection | null>(null);
  // Whether the railway can't be reached, which a worker always can.
  const [lost, setLost] = useState(false);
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
  // A replay, in the live run's place, and the form a line is pasted into.
  const [replay, setReplay] = useState<ReplayState | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(() => fromUrl().speed);
  const replaying = useRef(false);
  // The live run's speed as a replay took its place, to go back to.
  const liveSpeed = useRef(DEFAULT_SPEED);
  const replayed = replay?.status === 'ready' ? replay.replayed : null;
  const playback = usePlayback({ replayed, speed: playSpeed, onSpeed: setPlaySpeed });

  // The close-up under the panel (milestone 6): the area in view, null for its first, the train its
  // camera follows, the train picked out here or there, and the tab the space under the panel shows
  // with Backstage open.
  const [area, setArea] = useState<AreaId | null>(null);
  const [following, setFollowing] = useState<TrainId | null>(null);
  const [pickedTrain, setPickedTrain] = useState<TrainId | null>(null);
  const [sceneFailed, setSceneFailed] = useState(false);
  const [tab, setTab] = useState<SpaceTab>('scene');
  // The areas already seen up close, so each counts once a visit.
  const seenAreas = useRef(new Set<AreaId>());
  const onSeen = useCallback((seen: AreaId) => {
    if (seenAreas.current.has(seen)) return;
    seenAreas.current.add(seen);
    analytics.track({ event: 'scene_area_viewed', properties: { area: seen } });
  }, []);

  const send = (message: ToWorker) => {
    connection.current?.send(message);
  };
  const hub = useMemo(
    () =>
      workerBackstage((request) => {
        connection.current?.send({ type: 'backstage', request });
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
    setPickedTrain(null);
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
  /** Another run, live or a replay: the trains of the last are followed and picked out no more. */
  const letTrainsGo = () => {
    setFollowing(null);
    setPickedTrain(null);
  };
  // The live run's last view, for its speed as a replay takes its place.
  const lastView = useRef<PanelView | null>(null);
  const startReplay = (ask: ReplayAsk) => {
    if (!replaying.current) liveSpeed.current = lastView.current?.speed ?? DEFAULT_SPEED;
    replaying.current = true;
    goLive();
    letTrainsGo();
    setAsking(false);
    setReplayError(null);
    setReplay({ status: 'running', doneMs: 0, untilMs: 0 });
    analytics.track(replayEventOf(ask));
    window.history.replaceState(null, '', hashOf(ask));
    send(
      ask.kind === 'line'
        ? { type: 'replay', line: ask.line }
        : { type: 'recorded', url: new URL(`/runs/${ask.name}.json`, window.location.href).href },
    );
  };
  const leaveReplay = () => {
    replaying.current = false;
    goLive();
    letTrainsGo();
    setReplay(null);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    send({ type: 'speed', speed: liveSpeed.current });
  };

  useEffect(() => {
    const heard = (message: FromWorker) => {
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
        letTrainsGo();
      } else if (message.type === 'view') {
        const live = message.view;
        lastView.current = live;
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
      else if (message.type === 'replaying') {
        if (!replaying.current) return;
        const { doneMs, untilMs } = message;
        setReplay((old) =>
          old?.status === 'ready' ? old : { status: 'running', doneMs, untilMs },
        );
      } else if (message.type === 'replayed') {
        if (!replaying.current) return;
        goLive();
        setReplay({ status: 'ready', replayed: message });
        setPlaySpeed(fromUrl().speed);
      } else if (message.type === 'replayFailed') {
        if (!replaying.current) return;
        leaveReplay();
        setReplayError(message.message);
      } else setFailed(message.message);
    };
    const connected = connect({
      message: heard,
      lost: setLost,
      unsent: () => {
        const at = lastView.current?.at ?? 0;
        addLog([{ at, kind: 'note', text: "Not done: the railway can't be reached." }]);
      },
    });
    connection.current = connected;
    connected.send({ type: 'start', railway, ...fromUrl() });
    const linked = replayFromHash(window.location.hash);
    if (linked !== null) startReplay(linked);
    return () => {
      connected.close();
      connection.current = null;
    };
  }, []);

  // Each moment a replay plays, or is scrubbed to, asked of the worker, which answers `past`.
  useEffect(() => {
    if (replayed === null) return;
    asked.current += 1;
    send({ type: 'viewAt', at: playback.at, ask: asked.current });
  }, [replayed, playback.at]);

  const replayView = replayed === null ? null : past;
  const shown = replayView ?? past ?? view;

  // ----- what the panel and the close-up ask of each other, and of Backstage -----
  const selectTrain = (train: TrainId | null) => {
    setPickedTrain(train);
    if (train === null) return;
    setWant(null);
    setPath(undefined);
  };
  const follow = (train: TrainId | null) => {
    setFollowing(train);
    if (train === null || train === following) return;
    const on = shown?.trains.find((t) => t.id === train)?.sections.at(-1);
    const from = ready?.layout.sections.find((s) => s.id === on)?.area;
    if (from !== undefined) {
      analytics.track({ event: 'train_followed', properties: { area: from } });
    }
  };
  const nothingToSelect = (text: string) => {
    if (view !== null) {
      addLog([{ at: view.at, kind: 'note', text: `${text}, so Backstage has nothing to select.` }]);
    }
  };
  const inspectArea = (id: AreaId) => {
    const node = view?.areas[id]?.node ?? null;
    if (node === null) {
      const name = ready?.layout.areas.find((a) => a.id === id)?.name ?? id;
      nothingToSelect(`No interlocking is running for ${name}`);
      return;
    }
    setSystem(node);
    setWant({ kind: 'area', id });
  };
  const inspectTrain = (id: TrainId) => {
    const found = view?.trains.find((t) => t.id === id);
    if (found?.node == null) {
      nothingToSelect(`${found?.headcode ?? id}'s computer isn't running on any node`);
      return;
    }
    setSystem(found.node);
    setWant({ kind: 'train', id });
  };
  // Without a scene laid out, or without WebGL, there's no close-up for the panel to work.
  const panelCloseUp: PanelCloseUp | undefined =
    ready === null || ready.closeUp === null || sceneFailed
      ? undefined
      : {
          area: area ?? ready.closeUp.track.boards[0]?.area ?? null,
          onArea: (picked) => {
            setFollowing(null);
            setPickedTrain(null);
            setArea(picked);
          },
          following,
          onFollow: follow,
          selected: pickedTrain,
          onTrain: selectTrain,
        };

  return (
    <main className="site">
      <header className="controls">
        <h1>{title}</h1>
        {railway === 'network' ? null : <a href="/">← The demo network</a>}
        {view === null || ready === null || shown === null ? null : (
          <>
            <Clock view={shown} dayStartsAt={ready.dayStartsAt} />
            {!ready.can.speed ? null : (
              <SpeedControl
                speeds={ready.speeds}
                speed={replay === null ? view.speed : playSpeed}
                onSpeed={(speed) => {
                  if (replay !== null) {
                    setPlaySpeed(speed);
                    return;
                  }
                  // A speed picked while looking back goes back to live at it.
                  goLive();
                  send({ type: 'speed', speed });
                }}
              />
            )}
            {replay !== null ? null : (
              <Dispatcher
                view={view}
                onDispatcher={(on) => {
                  command({ type: 'dispatcher', on });
                }}
              />
            )}
            <Incidents view={shown} />
            {replay !== null || ready.can.backstage !== true ? null : (
              <button
                type="button"
                className="open-backstage"
                aria-pressed={inspecting}
                onClick={() => {
                  if (!inspecting) analytics.track({ event: 'backstage_opened' });
                  setInspecting(!inspecting);
                  setTab(inspecting ? 'scene' : 'backstage');
                }}
              >
                Backstage
              </button>
            )}
            {!ready.can.replay ? null : (
              <button
                type="button"
                className="open-replay"
                aria-expanded={asking}
                onClick={() => {
                  setAsking(!asking);
                }}
              >
                Replay a line
              </button>
            )}
          </>
        )}
        <span className="seed">
          {replayed === null ? 'Seed' : 'Replaying seed'}{' '}
          <output aria-label="Seed">{replayed?.seed ?? ready?.seed ?? ''}</output>
        </span>
        {pages.length === 0 ? null : (
          <nav className="pages" aria-label="About Signal Box">
            {pages.map(({ href, name }) => (
              <a key={href} href={href}>
                {name}
              </a>
            ))}
          </nav>
        )}
      </header>
      {!lost ? null : (
        <p role="status" className="lost">
          The railway can’t be reached. {view === null ? '' : 'This is how it last was. '}Trying
          again…
        </p>
      )}
      {asking ? (
        <ReplayForm
          onPlay={(line) => {
            startReplay({ kind: 'line', line });
          }}
          onCancel={() => {
            setAsking(false);
          }}
        />
      ) : null}
      {replayError === null ? null : (
        <p role="alert" className="replay-error">
          That couldn't be replayed: {replayError}
        </p>
      )}
      {replay?.status === 'running' ? (
        <Replaying doneMs={replay.doneMs} untilMs={replay.untilMs} />
      ) : null}
      {replayed?.otherCode == null ? null : (
        <p className="replay-notice" role="note">
          This line was printed by commit {replayed.otherCode}, not the one this site runs, so it
          may not play out the same.
        </p>
      )}
      {failed !== null && (
        <p role="alert">
          The run stopped: {failed}{' '}
          <button
            type="button"
            onClick={() => {
              setFailed(null);
              send({ type: 'start', railway, seed: fromUrl().seed, speed: DEFAULT_SPEED });
            }}
          >
            Start a new run
          </button>
        </p>
      )}
      {view === null || ready === null ? (
        <p className="starting">Starting the railway…</p>
      ) : replayed !== null ? (
        replayView === null ? (
          <p className="starting">Drawing the run…</p>
        ) : (
          <>
            <Desk
              ready={ready}
              view={replayView}
              log={replayLog(replayed, playback.at)}
              command={command}
              note={() => undefined}
              closeUp={panelCloseUp}
              violation={violationAt(replayed, playback.at)}
            />
            <Timeline
              from={replayed.from}
              to={replayed.to}
              at={playback.at}
              marks={replayMarks(replayed)}
              dayStartsAt={ready.dayStartsAt}
              onScrub={playback.scrub}
              onLive={leaveReplay}
              replay
            />
          </>
        )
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
                    selected: want ?? entityAt(selected),
                    onArea: inspectArea,
                    onTrain: inspectTrain,
                  },
                }
              : {})}
            closeUp={panelCloseUp}
          />
          {!ready.can.timeline ? null : (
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
          )}
        </>
      )}
      {/* The close-up, once the panel has drawn: it loads Three.js only then (milestone 6). */}
      {view !== null && ready !== null && (
        <Space
          tab={tab}
          onTab={setTab}
          scene={
            <Scene
              layout={ready.layout}
              closeUp={ready.closeUp}
              view={shown}
              area={area}
              following={following}
              selected={pickedTrain}
              opening={replayed?.where ?? null}
              onArea={setArea}
              onFollow={follow}
              onSelect={(train) => {
                selectTrain(train);
                if (inspecting && train !== null) inspectTrain(train);
              }}
              onSeen={onSeen}
              onFailed={() => {
                setSceneFailed(true);
              }}
            />
          }
          backstage={
            inspecting && replayed === null ? (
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
            ) : null
          }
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
  /** Backstage's selection, when it's open. */
  readonly inspect?: PanelInspect;
  /** The close-up, when there is one, for the panel to work. */
  readonly closeUp: PanelCloseUp | undefined;
  /** What a replayed run's violation is about, drawn on the panel. */
  readonly violation?: ViolationAbout | undefined;
}

/**
 * The panel, worked by clicks and the keyboard, with its faults, and the nodes, to kill and start,
 * and the log beside it. A view from the past is drawn read only: nothing on it can be worked.
 */
function Desk({ ready, view, log, command, note, inspect, closeUp, violation }: DeskProps) {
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
          {...(inspect === undefined ? {} : { inspect })}
          {...(closeUp === undefined ? {} : { closeUp })}
          faults={{
            onTrackCircuit: (section, failed) => {
              command({ type: 'failTrackCircuit', section, failed });
            },
            onRadio: (train, cut) => {
              command({ type: 'cutRadio', train, cut });
            },
            onFault: (fault, on) => {
              command({ type: 'fault', fault, on });
            },
          }}
        />
      ) : (
        <Panel
          layout={layout}
          view={view}
          {...(closeUp === undefined ? {} : { closeUp })}
          {...(violation === undefined ? {} : { violation })}
        />
      )}
      <aside>
        <h2>Nodes</h2>
        <NodeList
          layout={layout}
          view={view}
          can={ready.can}
          {...(view.live && ready.can.nodes === true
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
