// The dev view: pick a layout, set and cancel routes by clicking signals, place trains, and
// watch the plant's record. For building and checking layouts, not the panel (decision 0007).
import { realScheduler, type Scheduler } from '@kylewillett/troupe';
import { useEffect, useRef, useState } from 'react';
import type { AreaId, AreaStatus, JointId, Layout, PlantState, Route, SignalId } from 'signal-box';
import { Railway } from './Railway.tsx';
import { startRuntime, type Runtime } from './runtime.ts';
import { recordText, refusalText } from './text.ts';

export interface AppProps {
  readonly layouts: readonly Layout[];
  /** The clock the sim's time is scaled from. Default the real one; a test hands in its own. */
  readonly base?: Scheduler;
  /** The plant's random stream. Default `Math.random`: the dev view needn't repeat. */
  readonly random?: () => number;
}

/** What the view shows, read from the sim every refresh. */
interface View {
  readonly plant: PlantState;
  readonly statuses: Readonly<Record<AreaId, AreaStatus>>;
  readonly records: number;
}

interface Note {
  readonly id: number;
  readonly at: number;
  readonly text: string;
}

/** How often the view reads the sim, in ms of the base clock. */
const REFRESH_MS = 100;
const SPEEDS = [1, 2, 5, 10, 20];
/** How much of the plant's record the log keeps. */
const LOG_LENGTH = 300;

export function App({ layouts, base = defaultBase, random = Math.random }: AppProps) {
  const [layoutId, setLayoutId] = useState(layouts[0]?.id ?? '');
  const [speed, setSpeed] = useState(1);
  // Read when a sim starts, so a new layout runs at the speed picked, without a restart per change.
  const speedNow = useRef(speed);
  const [entrance, setEntrance] = useState<SignalId | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [view, setView] = useState<View | null>(null);
  const [placeAt, setPlaceAt] = useState<SignalId>('');
  const runtime = useRef<Runtime | null>(null);
  const trains = useRef(0);
  const noteIds = useRef(0);
  const layout = layouts.find((l) => l.id === layoutId) ?? layouts[0];

  // A sim per layout, read every REFRESH_MS of the base clock.
  useEffect(() => {
    if (layout === undefined) return;
    const rt = startRuntime(layout, base, speedNow.current, random);
    runtime.current = rt;
    setView(null);
    setEntrance(null);
    setNotes([]);
    setPlaceAt(layout.signals[0]?.id ?? '');
    trains.current = 0;
    let live = true;
    let cancel = () => {};
    const refresh = async () => {
      const statuses = await rt.statuses();
      if (!live) return;
      setView({ plant: rt.sim.plant.snapshot(), statuses, records: rt.sim.plant.record.length });
      cancel = base.setTimer(() => void refresh(), REFRESH_MS);
    };
    void refresh();
    return () => {
      live = false;
      cancel();
      if (runtime.current === rt) runtime.current = null;
      void rt.stop();
    };
  }, [layout, base, random]);

  if (layout === undefined) return <p>No layouts.</p>;
  const rt = runtime.current;

  /** A time on the sim's scheduler, in seconds since the sim started. */
  const seconds = (at: number) => `${((at - (rt?.startedAt ?? 0)) / 1_000).toFixed(1)} s`;
  const note = (text: string) => {
    const at = rt?.scheduler.now() ?? 0;
    setNotes((old) => [{ id: noteIds.current++, at, text }, ...old].slice(0, 20));
  };
  const areaOf = (route: Route): AreaId =>
    layout.sections.find((s) => s.id === route.steps[0]?.section)?.area ?? '';

  const request = async (type: 'setRoute' | 'cancelRoute', route: Route) => {
    if (rt === null) return;
    try {
      const reply = await rt.request(type, areaOf(route), route.id);
      if (!reply.ok) {
        note(
          `${type === 'setRoute' ? 'Set' : 'Cancel'} ${route.id} refused: ${refusalText(reply.refusal)}`,
        );
      }
    } catch (error) {
      note(`${route.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const onSignal = (signal: SignalId) => {
    if (entrance === null || signal === entrance) {
      const from = layout.routeTable.some((r) => r.entrance === signal);
      if (entrance === null && !from) note(`No route starts at ${signal}`);
      setEntrance(entrance === null && from ? signal : null);
      return;
    }
    const route = layout.routeTable.find((r) => r.entrance === entrance && r.exit === signal);
    setEntrance(null);
    if (route === undefined) note(`No route from ${entrance} to ${signal}`);
    else void request('setRoute', route);
  };

  const onEnd = (joint: JointId) => {
    const route = layout.routeTable.find(
      (r) => r.entrance === entrance && r.exit === null && r.end === joint,
    );
    setEntrance(null);
    if (route !== undefined) void request('setRoute', route);
  };

  const onCancel = (signal: SignalId) => {
    setEntrance(null);
    const set = layout.routeTable.filter((r) => {
      const phase = view?.statuses[areaOf(r)]?.routes[r.id]?.phase;
      return r.entrance === signal && phase !== undefined && phase !== 'unset';
    });
    if (set.length === 0) note(`No route from ${signal} is set`);
    for (const route of set) void request('cancelRoute', route);
  };

  const placeTrain = () => {
    const signal = layout.signals.find((s) => s.id === placeAt);
    const section = layout.sections.find((s) => s.id === signal?.section);
    if (rt === null || signal === undefined || section === undefined) return;
    const n = ++trains.current;
    try {
      rt.sim.plant.placeTrain({
        id: `T${String(n)}`,
        headcode: `1D${String(n).padStart(2, '0')}`,
        length: 50,
        maxSpeed: layout.lineSpeed,
        acceleration: 1,
        braking: 1,
        head: {
          section: section.id,
          offset: Math.max(1, section.length - 40),
          direction: section.ends[1] === signal.end ? 'up' : 'down',
        },
      });
    } catch (error) {
      note(
        `Can't place a train at ${signal.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  const changeSpeed = (next: number) => {
    setSpeed(next);
    speedNow.current = next;
    rt?.scheduler.setSpeed(next);
  };

  const routes = Object.values(view?.statuses ?? {}).flatMap((s) =>
    Object.entries(s.routes).filter(([, r]) => r.phase !== 'unset'),
  );

  return (
    <div className="app">
      <header>
        <h1>Signal Box: dev view</h1>
        <label>
          Layout{' '}
          <select
            aria-label="Layout"
            value={layout.id}
            onChange={(e) => {
              setLayoutId(e.target.value);
            }}
          >
            {layouts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Speed{' '}
          <select
            aria-label="Speed"
            value={speed}
            onChange={(e) => {
              changeSpeed(Number(e.target.value));
            }}
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        <label>
          Train at{' '}
          <select
            aria-label="Train at"
            value={placeAt}
            onChange={(e) => {
              setPlaceAt(e.target.value);
            }}
          >
            {layout.signals.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id}
              </option>
            ))}
          </select>{' '}
          <button type="button" onClick={placeTrain}>
            Place train
          </button>
        </label>
        {layout.areas.map((area) => (
          <button
            key={area.id}
            type="button"
            onClick={() => {
              rt?.sim.restartArea(area.id);
              note(`Restarted area ${area.id}`);
            }}
          >
            Restart {area.name}
          </button>
        ))}
        <span className="clock">t = {seconds(rt?.scheduler.now() ?? 0)}</span>
      </header>
      <p className="hint">
        {entrance === null
          ? 'Click an entrance signal, then an exit signal or an end of the track, to set a route. Right-click an entrance to cancel.'
          : `Entrance ${entrance}: click an exit. Click ${entrance} again to drop it.`}
      </p>
      <main>
        {view === null ? (
          <p>Starting…</p>
        ) : (
          <Railway
            layout={layout}
            plant={view.plant}
            statuses={view.statuses}
            entrance={entrance}
            onSignal={onSignal}
            onCancel={onCancel}
            onEnd={onEnd}
          />
        )}
        <aside>
          <h2>Routes set</h2>
          <ul className="routes">
            {routes.length === 0 ? <li>None</li> : null}
            {routes.map(([id, r]) => (
              <li key={id} data-route={id}>
                {id}: {r.phase}
              </li>
            ))}
          </ul>
          <h2>Refusals</h2>
          <ul className="notes">
            {notes.map((n) => (
              <li key={n.id}>
                <span className="at">{seconds(n.at)}</span> {n.text}
              </li>
            ))}
          </ul>
        </aside>
      </main>
      {view === null || rt === null ? null : (
        <Log runtime={rt} records={view.records} seconds={seconds} />
      )}
    </div>
  );
}

/** The plant's record, newest at the bottom, with incidents in red. */
function Log(props: {
  readonly runtime: Runtime;
  readonly records: number;
  readonly seconds: (at: number) => string;
}) {
  const { runtime, records, seconds } = props;
  const list = useRef<HTMLOListElement>(null);
  // Keeps the newest entry in view, scrolling the log alone, not the page.
  useEffect(() => {
    if (list.current !== null) list.current.scrollTop = list.current.scrollHeight;
  }, [records]);
  const record = runtime.sim.plant.record;
  const shown = record.slice(Math.max(0, records - LOG_LENGTH), records);
  return (
    <section className="log">
      <h2>The plant&apos;s record</h2>
      <ol ref={list}>
        {shown.map((r, i) => (
          <li key={records - shown.length + i} className={r.type === 'incident' ? 'incident' : ''}>
            <span className="at">{seconds(r.at)}</span> {recordText(r)}
          </li>
        ))}
      </ol>
    </section>
  );
}

const defaultBase = realScheduler();
