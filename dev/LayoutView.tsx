// One built-in layout on one system: set and cancel routes by clicking signals, place trains the
// lineside driver drives, restart an area, and watch the plant's record. For building and checking
// layouts, not the panel (decision 0007).
import type { Scheduler } from '@kylewillett/troupe';
import { useEffect, useRef, useState } from 'react';
import type { AreaId, AreaStatus, Layout, PlantState, SignalId } from 'signal-box';
import { Log, Notes, type Note } from './Log.tsx';
import { Railway } from './Railway.tsx';
import { ChooseRoute } from '../site/src/panel/Popovers.tsx';
import { routeHint, useRoutePicking } from '../site/src/panel/routes.ts';
import { askRoute, isSet } from './ask.ts';
import { startRuntime, type Runtime } from './runtime.ts';

export interface LayoutViewProps {
  readonly layout: Layout;
  readonly base: Scheduler;
  readonly random: () => number;
  /** How many times faster than the base clock the sim runs. */
  readonly speed: number;
}

/** What the view shows, read from the sim every refresh. */
interface View {
  readonly plant: PlantState;
  readonly statuses: Readonly<Record<AreaId, AreaStatus>>;
  readonly records: number;
}

/** How often the view reads the sim, in ms of the base clock. */
export const REFRESH_MS = 100;

export function LayoutView({ layout, base, random, speed }: LayoutViewProps) {
  // Read when the sim starts, so it runs at the speed picked; changes after go to its scheduler.
  const speedNow = useRef(speed);
  const [notes, setNotes] = useState<Note[]>([]);
  const [view, setView] = useState<View | null>(null);
  const [placeAt, setPlaceAt] = useState<SignalId>(layout.signals[0]?.id ?? '');
  const runtime = useRef<Runtime | null>(null);
  const trains = useRef(0);
  const noteIds = useRef(0);

  useEffect(() => {
    const rt = startRuntime(layout, base, speedNow.current, random);
    runtime.current = rt;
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

  useEffect(() => {
    speedNow.current = speed;
    runtime.current?.scheduler.setSpeed(speed);
  }, [speed]);

  const rt = runtime.current;
  /** A time on the sim's scheduler, in seconds since the sim started. */
  const seconds = (at: number) => `${((at - (rt?.startedAt ?? 0)) / 1_000).toFixed(1)} s`;
  const note = (text: string) => {
    const at = rt?.scheduler.now() ?? 0;
    setNotes((old) => [{ id: noteIds.current++, at, text }, ...old].slice(0, 20));
  };
  const picking = useRoutePicking(
    layout,
    (route) => isSet(layout, view?.statuses, route),
    rt === null ? null : askRoute(layout, rt.request, note),
    note,
  );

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

  const routes = Object.values(view?.statuses ?? {}).flatMap((s) =>
    Object.entries(s.routes).filter(([, r]) => r.phase !== 'unset'),
  );

  return (
    <>
      <div className="toolbar">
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
            statuses={view.statuses}
            entrance={picking.entrance}
            onSignal={picking.onSignal}
            onCancel={picking.onCancel}
            onEnd={picking.onEnd}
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
          <Notes title="Refusals" notes={notes} seconds={seconds} />
        </aside>
      </main>
      {view === null || rt === null ? null : (
        <Log record={rt.sim.plant.record} records={view.records} seconds={seconds} />
      )}
    </>
  );
}
