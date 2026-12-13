// Above the panel: the railway's clock and the rate it's running at, the speed control, the
// dispatcher and its switch, the seed, and the cluster's nodes with what each runs.
import { useEffect, useState } from 'react';
import type { Layout, PanelView } from 'signal-box';
import { clock, speedLabel } from './clock.ts';

export function Clock({ view, dayStartsAt }: { view: PanelView; dayStartsAt: number }) {
  return (
    <div className="clock">
      <time aria-label="Railway time">{clock(dayStartsAt + view.at)}</time>
      <span className="rate">
        <output aria-label="Rate">{view.rate.toFixed(1)}</output>×
      </span>
    </div>
  );
}

export interface SpeedControlProps {
  readonly speeds: readonly number[];
  readonly speed: number;
  readonly onSpeed: (speed: number) => void;
}

export function SpeedControl({ speeds, speed, onSpeed }: SpeedControlProps) {
  return (
    <div className="speeds" role="group" aria-label="Speed">
      {speeds.map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={speed === s}
          onClick={() => {
            onSpeed(s);
          }}
        >
          {speedLabel(s)}
        </button>
      ))}
    </div>
  );
}

/** What a node runs, as the view has it: its areas, how many trains' computers, the dispatcher. */
export function runsOn(layout: Layout, view: PanelView, node: string): string[] {
  const areas = layout.areas.filter((a) => view.areas[a.id]?.node === node).map((a) => a.name);
  const trains = view.trains.filter((t) => t.node === node).length;
  return [
    ...areas,
    ...(trains === 0 ? [] : [`${String(trains)} train${trains === 1 ? '' : 's'}`]),
    ...(view.dispatcher.node === node ? ['the dispatcher'] : []),
  ];
}

export function NodeList({ layout, view }: { layout: Layout; view: PanelView }) {
  return (
    <ul className="nodes" aria-label="Nodes">
      {view.nodes.map((n) => {
        const runs = runsOn(layout, view, n.name);
        return (
          <li key={n.name} data-node={n.name} className={n.alive ? 'alive' : 'dead'}>
            <strong>{n.name}</strong>{' '}
            <span className="runs">
              {n.alive ? (runs.length === 0 ? 'runs nothing yet' : runs.join(', ')) : 'dead'}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export interface DispatcherProps {
  readonly view: PanelView;
  /** Turns the dispatcher on or off. Without it, the panel only says which it is. */
  readonly onDispatcher?: (on: boolean) => void;
}

/**
 * The dispatcher, on or off, and where it runs: a switch, when it can be turned. The view reads
 * it from the dispatcher's journal, so the switch shows what was asked until the journal agrees:
 * paused, or before the dispatcher has started, that's a while.
 */
export function Dispatcher({ view, onDispatcher }: DispatcherProps) {
  const { on, node } = view.dispatcher;
  const [asked, setAsked] = useState<boolean | null>(null);
  useEffect(() => {
    if (asked === on) setAsked(null);
  }, [asked, on]);
  const where = node === null ? ', not running' : `, on ${node}`;
  if (onDispatcher === undefined) {
    return (
      <span className="dispatcher" data-on={on ? '' : undefined}>
        Dispatcher {on ? 'on' : 'off'}
        {where}
      </span>
    );
  }
  const shown = asked ?? on;
  return (
    <span className="dispatcher" data-on={on ? '' : undefined}>
      <button
        type="button"
        role="switch"
        aria-checked={shown}
        aria-label="Dispatcher"
        onClick={() => {
          setAsked(!shown);
          onDispatcher(!shown);
        }}
      >
        Dispatcher {shown ? 'on' : 'off'}
      </button>
      <span className="where">
        {asked !== null && asked !== on ? 'waiting for the dispatcher' : where.slice(2)}
      </span>
    </span>
  );
}
