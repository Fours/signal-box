// Above the panel: the railway's clock and the rate it's running at, the speed control, the
// dispatcher and its switch, the plant's incidents, the seed, and the cluster's nodes with what each runs, each to kill
// or start again.
import { useEffect, useState } from 'react';
import type { Layout, NodeView, PanelView, RunCan } from 'signal-box';
import { clock, speedLabel } from './clock.ts';
import { incidentText } from './text.ts';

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

/**
 * What the plant has recorded going wrong, which should be nothing: the plant's record, not what
 * the control system believes, says whether two trains met.
 */
export function Incidents({ view }: { view: PanelView }) {
  const count = view.incidents.length;
  if (count === 0) {
    return (
      <span className="incidents" data-count="0">
        No incidents
      </span>
    );
  }
  return (
    <span className="incidents" role="alert" data-count={count}>
      {count} incident{count === 1 ? '' : 's'}: {view.incidents.map(incidentText).join('; ')}
    </span>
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

export interface NodeListProps {
  readonly layout: Layout;
  readonly view: PanelView;
  /** Kills a node, or starts it again. Without it, the list only says what each node runs. */
  readonly onNode?: (node: string, start: boolean) => void;
  /**
   * What the run can do. On a real cluster, the page can't kill or start a process, so the list has
   * the command that does, and a link to each process's own Backstage.
   */
  readonly can?: Pick<RunCan, 'nodes' | 'backstage'>;
}

/**
 * Why the last node running can't be killed: alone, the plant's member is a side of one, which
 * downs itself (Troupe's 0042), and the field with it.
 */
export const LAST_NODE_WORDS =
  "The last node running: alone, the plant's member would down itself, and the field with it.";

/** Backstage as a process of the cluster serves it, on this machine. */
function BackstageLink({ of, port }: { readonly of: string; readonly port: number | undefined }) {
  if (port === undefined) return null;
  return (
    <a
      className="backstage-link"
      href={`http://${window.location.hostname}:${String(port)}/`}
      target="_blank"
      rel="noreferrer"
      aria-label={`Backstage on ${of}`}
    >
      Backstage
    </a>
  );
}

/** What a node is doing, in words: what it runs, or that it isn't there. */
function nodeWords(layout: Layout, view: PanelView, node: NodeView): string {
  if (!node.alive) return 'dead';
  const runs = runsOn(layout, view, node.name).join(', ');
  if (node.unreachable === true) {
    return runs === ''
      ? 'unreachable'
      : `unreachable, and until it's given up for dead, has ${runs}`;
  }
  return runs === '' ? 'runs nothing yet' : runs;
}

export function NodeList({ layout, view, onNode, can }: NodeListProps) {
  const commands = can === undefined || can.nodes === true ? null : can.nodes;
  const ports = can === undefined || can.backstage === true ? null : can.backstage;
  const living = view.nodes.filter((n) => n.alive).length;
  return (
    <ul className="nodes" aria-label="Nodes">
      {view.nodes.map((n) => {
        const last = n.alive && living === 1;
        return (
          <li
            key={n.name}
            data-node={n.name}
            className={!n.alive ? 'dead' : n.unreachable === true ? 'unreachable' : 'alive'}
          >
            <strong>{n.name}</strong> <span className="runs">{nodeWords(layout, view, n)}</span>
            <BackstageLink of={n.name} port={n.alive ? ports?.[n.name] : undefined} />
            {commands === null ? null : (
              <code className="node-command">
                {n.alive ? commands.kill : commands.start} {n.name}
              </code>
            )}
            {onNode === undefined ? null : (
              <button
                type="button"
                className="node-action"
                aria-label={`${n.alive ? 'Kill' : 'Start'} ${n.name}`}
                disabled={last}
                title={last ? LAST_NODE_WORDS : undefined}
                onClick={() => {
                  onNode(n.name, !n.alive);
                }}
              >
                {n.alive ? 'Kill' : 'Start'}
              </button>
            )}
          </li>
        );
      })}
      {ports?.['plant'] === undefined ? null : (
        <li data-node="plant" className="alive">
          <strong>plant</strong> <span className="runs">the railway itself</span>
          <BackstageLink of="the plant" port={ports['plant']} />
        </li>
      )}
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
