// A timetable on the network, on three nodes of a cluster in the page: trains labelled by headcode
// with their end of authority drawn, which node holds each area, train and the dispatcher, kill and
// restart buttons per node, and the dispatcher on or off. With it off, set routes by hand.
import type { Scheduler } from '@kylewillett/troupe';
import { useEffect, useRef, useState } from 'react';
import type { PlantState } from 'signal-box';
import { Log, Notes, type Note } from './Log.tsx';
import { REFRESH_MS } from './LayoutView.tsx';
import {
  startNetworkRuntime,
  type NetworkRuntime,
  type NetworkStatuses,
} from './network-runtime.ts';
import { Railway } from './Railway.tsx';
import { ChooseRoute } from '../site/src/panel/Popovers.tsx';
import { routeHint, useRoutePicking } from '../site/src/panel/routes.ts';
import { askRoute, isSet } from './ask.ts';
import { endText } from '../site/src/panel/text.ts';
import type { TimetablePlan } from 'signal-box';

export interface NetworkViewProps {
  readonly plan: TimetablePlan;
  readonly base: Scheduler;
  readonly random: () => number;
  /** How many times faster than the base clock the network runs. */
  readonly speed: number;
}

/** What the view shows, read from the network every refresh. */
interface View {
  readonly plant: PlantState;
  readonly statuses: NetworkStatuses;
  readonly up: boolean;
  readonly records: number;
}

export function NetworkView({ plan, base, random, speed }: NetworkViewProps) {
  const { layout } = plan;
  const speedNow = useRef(speed);
  const [notes, setNotes] = useState<Note[]>([]);
  const [view, setView] = useState<View | null>(null);
  const runtime = useRef<NetworkRuntime | null>(null);
  const noteIds = useRef(0);

  useEffect(() => {
    const rt = startNetworkRuntime(plan, base, speedNow.current, random);
    runtime.current = rt;
    let live = true;
    let up = false;
    // A network stopped before it's up, as StrictMode's first mount is, never comes up.
    rt.net.whenUp.then(
      () => {
        up = true;
      },
      () => undefined,
    );
    let cancel = () => {};
    const refresh = async () => {
      const statuses = await rt.statuses();
      if (!live) return;
      setView({
        plant: rt.net.plant.snapshot(),
        statuses,
        up,
        records: rt.net.plant.record.length,
      });
      cancel = base.setTimer(() => void refresh(), REFRESH_MS);
    };
    void refresh();
    return () => {
      live = false;
      cancel();
      if (runtime.current === rt) runtime.current = null;
      void rt.stop();
    };
  }, [plan, base, random]);

  useEffect(() => {
    speedNow.current = speed;
    runtime.current?.scheduler.setSpeed(speed);
  }, [speed]);

  const rt = runtime.current;
  /** A time on the network's scheduler, in seconds since the timetable's time 0. */
  const seconds = (at: number) => {
    const zero = rt?.net.timetableStartsAt() ?? rt?.startedAt ?? 0;
    return `${((at - zero) / 1_000).toFixed(1)} s`;
  };
  const note = (text: string) => {
    const at = rt?.scheduler.now() ?? 0;
    setNotes((old) => [{ id: noteIds.current++, at, text }, ...old].slice(0, 20));
  };
  const picking = useRoutePicking(
    layout,
    (route) => isSet(layout, view?.statuses.areas, route),
    rt === null ? null : askRoute(layout, rt.request, note),
    note,
  );

  const statuses = view?.statuses;
  const dispatcher = statuses?.dispatcher ?? null;
  /** What each node holds, from what each area, train and the dispatcher says of itself. */
  const holds = (node: string): string[] => [
    ...Object.values(statuses?.areas ?? {})
      .filter((s) => s.node === node)
      .map((s) => `area ${s.area}`),
    ...Object.values(statuses?.trains ?? {})
      .filter((s) => s.node === node)
      .map((s) => `train ${s.train}`),
    ...(dispatcher?.node === node ? ['dispatcher'] : []),
  ];

  const kill = (node: string) => {
    rt?.net.killNode(node);
    note(`Killed ${node}`);
  };
  const restart = (node: string) => {
    if (rt === null) return;
    note(`Starting ${node} again`);
    rt.net.startNode(node).then(
      () => {
        note(`${node} is back in the cluster`);
      },
      (error: unknown) => {
        note(`${node}: ${error instanceof Error ? error.message : String(error)}`);
      },
    );
  };

  const ends = Object.fromEntries(
    Object.values(statuses?.trains ?? {}).map((s) => [s.train, s.end]),
  );
  const routes = Object.values(statuses?.areas ?? {}).flatMap((s) =>
    Object.entries(s.routes).filter(([, r]) => r.phase !== 'unset'),
  );

  return (
    <>
      <div className="toolbar">
        <button
          type="button"
          aria-label="Dispatcher"
          aria-pressed={dispatcher !== null && !dispatcher.paused}
          disabled={dispatcher === null}
          onClick={() => {
            if (dispatcher === null) return;
            rt?.dispatch(dispatcher.paused);
            note(`Dispatcher ${dispatcher.paused ? 'on' : 'off'}`);
          }}
        >
          Dispatcher: {dispatcher === null ? 'not answering' : dispatcher.paused ? 'off' : 'on'}
        </button>
        <span className="hint">
          {view?.up === true ? `Timetable ${plan.timetable.id}` : 'The cluster is forming…'}
        </span>
        <span className="clock">t = {seconds(rt?.scheduler.now() ?? 0)}</span>
      </div>
      <p className="hint">{routeHint(picking.entrance)}</p>
      {picking.choices === null ? null : (
        <ChooseRoute
          layout={layout}
          routes={picking.choices}
          onChoose={picking.choose}
          onDrop={picking.drop}
        />
      )}
      <main>
        {view === null ? (
          <p>Starting…</p>
        ) : (
          <Railway
            layout={layout}
            plant={view.plant}
            statuses={view.statuses.areas}
            entrance={picking.entrance}
            onSignal={picking.onSignal}
            onCancel={picking.onCancel}
            onEnd={picking.onEnd}
            ends={ends}
          />
        )}
        <aside>
          <h2>Nodes</h2>
          <ul className="nodes">
            {/* Read at render, not refresh, so a kill shows at once. */}
            {(rt?.net.names ?? [])
              .map((name) => rt?.net.node(name) ?? { name, alive: false })
              .map((n) => (
                <li key={n.name} data-node={n.name} className={n.alive ? '' : 'dead'}>
                  <strong>{n.name}</strong>{' '}
                  {n.alive ? `holds ${holds(n.name).join(', ') || 'nothing'}` : 'dead'}
                  {n.alive ? (
                    <button
                      type="button"
                      aria-label={`Kill ${n.name}`}
                      onClick={() => {
                        kill(n.name);
                      }}
                    >
                      Kill
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Restart ${n.name}`}
                      onClick={() => {
                        restart(n.name);
                      }}
                    >
                      Restart
                    </button>
                  )}
                </li>
              ))}
          </ul>
          <h2>Trains</h2>
          <ul className="trains">
            {Object.keys(view?.plant.trains ?? {}).length === 0 ? <li>None</li> : null}
            {Object.values(view?.plant.trains ?? {}).map((t) => {
              const status = statuses?.trains[t.id];
              return (
                <li key={t.id} data-train-row={t.id}>
                  <strong>{t.headcode}</strong> ({t.id}), {t.speed.toFixed(1)} m/s,{' '}
                  {status === undefined
                    ? 'computer not answering'
                    : `on ${status.node ?? '?'}, authority to ${status.end === null ? 'nowhere' : endText(status.end)}`}
                </li>
              );
            })}
          </ul>
          <h2>Routes set</h2>
          <ul className="routes">
            {routes.length === 0 ? <li>None</li> : null}
            {routes.map(([id, r]) => (
              <li key={id} data-route={id}>
                {id}: {r.phase}
              </li>
            ))}
          </ul>
          <Notes title="Notes" notes={notes} seconds={seconds} />
        </aside>
      </main>
      {view === null || rt === null ? null : (
        <Log record={rt.net.plant.record} records={view.records} seconds={seconds} />
      )}
    </>
  );
}
