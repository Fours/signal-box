// The two questions route picking asks: which of two routes that join the same pair to set, and
// whether to cancel the route set from an entrance; and the faults a section, a set of points and
// a train take: a track circuit failed or repaired, the lies, something on the line, a radio cut
// or restored. Plain HTML, so the panel places them over its drawing and the dev view shows them
// inline. Each takes the focus when it opens, so the keyboard goes on from it, and Escape drops it.
import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import type { Layout, PanelFaultKind, PointsView, Route, SectionView, SignalId } from 'signal-box';
import { routeVia } from './routes.ts';

const label = (layout: Layout, signal: SignalId | null): string =>
  signal === null ? '' : (layout.signals.find((s) => s.id === signal)?.label ?? signal);

/** Where the route goes to, in words: its exit signal, or the end of the track. */
const toWords = (layout: Layout, route: Route): string =>
  route.exit === null ? `the end of the track at ${route.end}` : label(layout, route.exit);

/** Focuses the popover's first button once it opens. */
function useFirstFocus() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
  }, []);
  return ref;
}

interface PopoverProps {
  readonly layout: Layout;
  readonly onDrop: () => void;
  readonly style?: CSSProperties;
}

const escape = (onDrop: () => void) => (e: KeyboardEvent) => {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  onDrop();
};

export function ChooseRoute(
  props: PopoverProps & {
    readonly routes: readonly Route[];
    readonly onChoose: (route: Route) => void;
  },
) {
  const { layout, routes, onChoose, onDrop } = props;
  const ref = useFirstFocus();
  const first = routes[0];
  const title = `${String(routes.length)} routes join ${label(layout, first?.entrance ?? null)} and ${first === undefined ? '' : toWords(layout, first)}. Which?`;
  return (
    <div
      ref={ref}
      className="popover"
      role="dialog"
      aria-label="Choose a route"
      style={props.style}
      onKeyDown={escape(onDrop)}
    >
      <p>{title}</p>
      {routes.map((route) => (
        <button
          key={route.id}
          type="button"
          data-choose={route.id}
          onClick={() => {
            onChoose(route);
          }}
        >
          By {routeVia(route, routes)}
        </button>
      ))}
      <button type="button" className="quiet" onClick={onDrop}>
        Neither
      </button>
    </div>
  );
}

export function ConfirmCancel(
  props: PopoverProps & {
    readonly routes: readonly Route[];
    readonly onConfirm: () => void;
  },
) {
  const { layout, routes, onConfirm, onDrop } = props;
  const ref = useFirstFocus();
  const names = routes.map((r) => r.id).join(' and ');
  return (
    <div
      ref={ref}
      className="popover"
      role="dialog"
      aria-label="Cancel a route"
      style={props.style}
      onKeyDown={escape(onDrop)}
    >
      <p>
        Cancel route {names}, from {label(layout, routes[0]?.entrance ?? null)} to{' '}
        {routes.map((r) => toWords(layout, r)).join(' and ')}?
      </p>
      <button type="button" data-confirm-cancel="" onClick={onConfirm}>
        Cancel the route
      </button>
      <button type="button" className="quiet" onClick={onDrop}>
        Keep it
      </button>
    </div>
  );
}

/** A fault the panel makes, with the words of its button to begin it and to end it. */
interface FaultButton {
  readonly kind: PanelFaultKind;
  readonly make: string;
  readonly end: string;
}

/** The lies and the obstruction a section takes, the axle counter's only where it has one. */
const SECTION_FAULTS: readonly (FaultButton & { readonly counted: boolean })[] = [
  {
    kind: 'trackCircuitClear',
    make: 'Make it read clear',
    end: 'Stop the track circuit lying',
    counted: false,
  },
  {
    kind: 'axleCounterClear',
    make: 'Make its axle counter read clear',
    end: 'Stop the axle counter lying',
    counted: true,
  },
  {
    kind: 'axleCounterDisturbed',
    make: 'Lose its count',
    end: 'Stop it losing its count',
    counted: true,
  },
  {
    kind: 'obstruction',
    make: 'Drop something on the line',
    end: 'Clear the line',
    counted: false,
  },
];

/** The lies a set of points' detection takes. */
const POINTS_FAULTS: readonly FaultButton[] = [
  { kind: 'detectionStuck', make: 'Stick detection', end: 'Free its detection' },
  { kind: 'detectionBypassed', make: 'Bypass detection', end: 'Stop bypassing it' },
];

/** A fault's button: begins it, or ends it if it's on. */
function FaultToggle(props: {
  readonly fault: FaultButton;
  readonly on: boolean;
  readonly disabled?: boolean;
  readonly onFault: (kind: PanelFaultKind, on: boolean) => void;
}) {
  const { fault, on, onFault } = props;
  return (
    <button
      type="button"
      data-fault={fault.kind}
      data-on={on ? '' : undefined}
      disabled={props.disabled === true}
      onClick={() => {
        onFault(fault.kind, !on);
      }}
    >
      {on ? fault.end : fault.make}
    </button>
  );
}

/**
 * Fails a section's track circuit, or repairs it, and makes or ends a lie on it or something on
 * the line: from a click on the section.
 */
export function SectionFaults(
  props: Omit<PopoverProps, 'layout'> & {
    readonly section: string;
    readonly view: SectionView;
    readonly onFail: (failed: boolean) => void;
    readonly onFault: (kind: PanelFaultKind, on: boolean) => void;
  },
) {
  const { section, view, onFail, onFault, onDrop } = props;
  const { failed } = view;
  const ref = useFirstFocus();
  const on = (kind: PanelFaultKind) =>
    kind === 'obstruction'
      ? view.obstruction !== undefined
      : (view.faults ?? []).some((f) => f === kind);
  return (
    <div
      ref={ref}
      className="popover"
      role="dialog"
      aria-label="Section faults"
      style={props.style}
      onKeyDown={escape(onDrop)}
    >
      <p>
        {failed
          ? `${section}'s track circuit has failed: it reports occupied whatever is on it.`
          : `${section}'s track circuit reports what is on it.`}
      </p>
      <button
        type="button"
        data-track-circuit={failed ? 'repair' : 'fail'}
        onClick={() => {
          onFail(!failed);
        }}
      >
        {failed ? 'Repair the track circuit' : 'Fail the track circuit'}
      </button>
      {SECTION_FAULTS.filter((f) => !f.counted || view.axleCounter !== undefined).map((f) => (
        <FaultToggle key={f.kind} fault={f} on={on(f.kind)} onFault={onFault} />
      ))}
      <button type="button" className="quiet" onClick={onDrop}>
        Leave it
      </button>
    </div>
  );
}

/** Sticks or bypasses a set of points' detection, or ends it: from a click on the points. */
export function PointsFaults(
  props: Omit<PopoverProps, 'layout'> & {
    readonly points: string;
    readonly view: PointsView;
    readonly onFault: (kind: PanelFaultKind, on: boolean) => void;
  },
) {
  const { points, view, onFault, onDrop } = props;
  const ref = useFirstFocus();
  const moving = view.lying === 'moving';
  return (
    <div
      ref={ref}
      className="popover"
      role="dialog"
      aria-label="Points detection"
      style={props.style}
      onKeyDown={escape(onDrop)}
    >
      <p>
        {view.fault === undefined
          ? `${points}'s detection reports where they lie.`
          : view.fault.kind === 'detectionStuck'
            ? `${points}'s detection is stuck ${view.fault.position}, wherever they lie.`
            : `${points}'s detection is bypassed: it reports where working points would lie.`}
        {moving && view.fault?.kind !== 'detectionStuck'
          ? ' They are moving: detection sticks once they lie.'
          : ''}
      </p>
      {POINTS_FAULTS.map((f) => (
        <FaultToggle
          key={f.kind}
          fault={f}
          on={view.fault?.kind === f.kind}
          disabled={f.kind === 'detectionStuck' && moving && view.fault?.kind !== f.kind}
          onFault={onFault}
        />
      ))}
      <button type="button" className="quiet" onClick={onDrop}>
        Leave it
      </button>
    </div>
  );
}

/**
 * Cuts a train's radio, or restores it, and follows it in the close-up, if there is one: from a
 * click on the train.
 */
export function RadioFault(
  props: Omit<PopoverProps, 'layout'> & {
    readonly headcode: string;
    readonly cut: boolean;
    readonly onCut: (cut: boolean) => void;
    /** Whether the close-up's camera follows it. */
    readonly following?: boolean;
    /** Follows it in the close-up, or stops. Without it, there's no close-up to follow it in. */
    readonly onFollow?: (follow: boolean) => void;
  },
) {
  const { headcode, cut, onCut, onFollow, onDrop } = props;
  const following = props.following === true;
  const ref = useFirstFocus();
  return (
    <div
      ref={ref}
      className="popover"
      role="dialog"
      aria-label="Train radio"
      style={props.style}
      onKeyDown={escape(onDrop)}
    >
      <p>
        {cut
          ? `${headcode}'s radio is cut: its computer can't reach its cab, so it brakes before its authority runs out.`
          : `${headcode}'s radio is working.`}
      </p>
      <button
        type="button"
        data-radio={cut ? 'restore' : 'cut'}
        onClick={() => {
          onCut(!cut);
        }}
      >
        {cut ? 'Restore the radio' : 'Cut the radio'}
      </button>
      {onFollow === undefined ? null : (
        <button
          type="button"
          data-follow={following ? 'stop' : 'start'}
          onClick={() => {
            onFollow(!following);
          }}
        >
          {following ? 'Stop following it' : 'Follow it up close'}
        </button>
      )}
      <button type="button" className="quiet" onClick={onDrop}>
        Leave it
      </button>
    </div>
  );
}
