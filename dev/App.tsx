// The dev view: pick a built-in layout, to set routes and place trains on it, or a timetable, to
// run it on three nodes and kill and restart them. For building and checking, not the panel
// (decision 0007).
import { realScheduler, type Scheduler } from '@kylewillett/troupe';
import { useState } from 'react';
import type { Layout, SceneSpec, TimetablePlan } from 'signal-box';
import { LayoutView } from './LayoutView.tsx';
import { NetworkView } from './NetworkView.tsx';
import { ScenePlan } from './ScenePlan.tsx';

export interface AppProps {
  readonly layouts: readonly Layout[];
  /** The timetables to offer, each run on three nodes. Default none. */
  readonly timetables?: readonly TimetablePlan[];
  /** The clock the sim's time is scaled from. Default the real one; a test hands in its own. */
  readonly base?: Scheduler;
  /** The plant's random stream. Default `Math.random`: the dev view needn't repeat. */
  readonly random?: () => number;
  /** Scene blocks that failed their checks, by layout, for the scene plan. Default none. */
  readonly drafts?: ReadonlyMap<string, SceneSpec>;
}

const SPEEDS = [1, 2, 5, 10, 20];
/** How a timetable's choice is told from a layout's in the picker. */
const TIMETABLE = 'timetable:';

export function App({
  layouts,
  timetables = noTimetables,
  base = defaultBase,
  random = Math.random,
  drafts = noDrafts,
}: AppProps) {
  const [choice, setChoice] = useState(layouts[0]?.id ?? '');
  const [speed, setSpeed] = useState(1);
  const plan = timetables.find((t) => `${TIMETABLE}${t.timetable.id}` === choice);
  const layout = layouts.find((l) => l.id === choice) ?? layouts[0];
  if (plan === undefined && layout === undefined) return <p>No layouts.</p>;

  return (
    <div className="app">
      <header>
        <h1>Signal Box: dev view</h1>
        <label>
          Layout{' '}
          <select
            aria-label="Layout"
            value={plan === undefined ? layout?.id : choice}
            onChange={(e) => {
              setChoice(e.target.value);
            }}
          >
            {layouts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
            {timetables.map((t) => (
              <option key={t.timetable.id} value={`${TIMETABLE}${t.timetable.id}`}>
                {`${t.layout.name}, timetable ${t.timetable.id}, on three nodes`}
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
              setSpeed(Number(e.target.value));
            }}
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
      </header>
      {plan !== undefined ? (
        <NetworkView key={choice} plan={plan} base={base} random={random} speed={speed} />
      ) : layout !== undefined ? (
        <>
          <LayoutView key={layout.id} layout={layout} base={base} random={random} speed={speed} />
          <ScenePlan layout={layout} draft={drafts.get(layout.id)} />
        </>
      ) : null}
    </div>
  );
}

const noTimetables: readonly TimetablePlan[] = [];
const noDrafts: ReadonlyMap<string, SceneSpec> = new Map();
const defaultBase = realScheduler();
