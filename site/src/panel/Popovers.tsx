// The two questions route picking asks: which of two routes that join the same pair to set, and
// whether to cancel the route set from an entrance. Plain HTML, so the panel places them over its
// drawing and the dev view shows them inline. Each takes the focus when it opens, so the keyboard
// goes on from it, and Escape drops it.
import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import type { Layout, Route, SignalId } from 'signal-box';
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
