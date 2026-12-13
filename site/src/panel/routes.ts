// Setting and cancelling routes from clicks on the drawing, the same on the panel and the dev view:
// click an entrance signal, then an exit signal or the end of the track a route runs to, choosing
// between two routes where both join the pair. On the panel, click a set route's entrance and
// confirm to cancel it; on the dev view, right-click it. Where the request goes, and how its reply
// comes back, is the caller's: an ask on the dev view, a command to the worker on the panel.
import { useState } from 'react';
import type { AreaId, JointId, Layout, Route, RouteId, SignalId } from 'signal-box';

/** Sends a request to set or cancel a route. */
export type RouteRequest = (type: 'setRoute' | 'cancelRoute', route: Route) => void;

/** The routes set from an entrance, waiting for the visitor to confirm they're to be cancelled. */
export interface Cancelling {
  readonly signal: SignalId;
  readonly routes: readonly Route[];
}

export interface RoutePicking {
  /** The entrance signal picked, waiting for an exit or a choice. */
  readonly entrance: SignalId | null;
  /** The exit signals a route from the entrance reaches: the candidates. */
  readonly exits: ReadonlySet<SignalId>;
  /** The ends of the track a route from the entrance runs to. */
  readonly ends: readonly JointId[];
  /** The routes that join the entrance to the exit picked, when there's more than one. */
  readonly choices: readonly Route[] | null;
  readonly cancelling: Cancelling | null;
  readonly onSignal: (signal: SignalId) => void;
  readonly onEnd: (joint: JointId) => void;
  /** Cancels the routes set from an entrance at once, as the dev view's right-click does. */
  readonly onCancel: (signal: SignalId) => void;
  /** Sets one of the choices. */
  readonly choose: (route: Route) => void;
  /** Cancels the routes waiting for confirmation. */
  readonly confirmCancel: () => void;
  /** Drops the entrance, the choices and any cancel waiting: Escape, or a click elsewhere. */
  readonly drop: () => void;
}

export interface PickingOptions {
  /**
   * Whether a click on a set route's entrance, with no entrance picked, asks to cancel it, as on
   * the panel. Default false: it picks the signal as an entrance, and right-click cancels.
   */
  readonly cancelByClick?: boolean;
}

/** The area a route belongs to: the area of the track it runs over. */
export function areaOf(layout: Layout, route: Route): AreaId {
  return layout.sections.find((s) => s.id === route.steps[0]?.section)?.area ?? '';
}

/**
 * How each of `routes`, which join the same pair, goes: by the points where they differ, or all
 * their points if none do.
 */
export function routeVia(route: Route, routes: readonly Route[]): string {
  const all = Object.entries(route.points).sort(([a], [b]) => a.localeCompare(b));
  const differ = all.filter(([points, lying]) => routes.some((r) => r.points[points] !== lying));
  const shown = differ.length === 0 ? all : differ;
  if (shown.length === 0) return 'with no points';
  return `points ${shown.map(([points, lying]) => `${points} ${lying}`).join(', ')}`;
}

/**
 * Route picking on `layout`. `isSet` says whether a route is set now; `note` tells the visitor
 * what a click didn't do.
 */
export function useRoutePicking(
  layout: Layout,
  isSet: (route: RouteId) => boolean,
  request: RouteRequest | null,
  note: (text: string) => void,
  options: PickingOptions = {},
): RoutePicking {
  const [entrance, setEntrance] = useState<SignalId | null>(null);
  const [choices, setChoices] = useState<readonly Route[] | null>(null);
  const [cancelling, setCancelling] = useState<Cancelling | null>(null);

  const fromEntrance = layout.routeTable.filter((r) => r.entrance === entrance);
  const drop = () => {
    setEntrance(null);
    setChoices(null);
    setCancelling(null);
  };
  const setFrom = (routes: readonly Route[], to: string) => {
    drop();
    if (routes.length === 0) note(`No route from ${entrance ?? ''} to ${to}`);
    else if (routes.length === 1 && routes[0] !== undefined) request?.('setRoute', routes[0]);
    else {
      setEntrance(entrance);
      setChoices(routes);
    }
  };
  const setRoutes = (signal: SignalId) =>
    layout.routeTable.filter((r) => r.entrance === signal && isSet(r.id));

  return {
    entrance,
    exits: new Set(fromEntrance.flatMap((r) => (r.exit === null ? [] : [r.exit]))),
    ends: [...new Set(fromEntrance.filter((r) => r.exit === null).map((r) => r.end))],
    choices,
    cancelling,
    onSignal(signal) {
      if (entrance === null || choices !== null || cancelling !== null) {
        const set = options.cancelByClick === true ? setRoutes(signal) : [];
        const from = layout.routeTable.some((r) => r.entrance === signal);
        drop();
        if (set.length > 0) setCancelling({ signal, routes: set });
        else if (from) setEntrance(signal);
        else note(`No route starts at ${signal}`);
        return;
      }
      if (signal === entrance) {
        drop();
        return;
      }
      setFrom(
        fromEntrance.filter((r) => r.exit === signal),
        signal,
      );
    },
    onEnd(joint) {
      if (entrance === null) return;
      setFrom(
        fromEntrance.filter((r) => r.exit === null && r.end === joint),
        `the end of the track at ${joint}`,
      );
    },
    onCancel(signal) {
      drop();
      const set = setRoutes(signal);
      if (set.length === 0) note(`No route from ${signal} is set`);
      for (const route of set) request?.('cancelRoute', route);
    },
    choose(route) {
      drop();
      request?.('setRoute', route);
    },
    confirmCancel() {
      const routes = cancelling?.routes ?? [];
      drop();
      for (const route of routes) request?.('cancelRoute', route);
    },
    drop,
  };
}

/** The hint above the drawing, for the entrance picked or none. */
export function routeHint(entrance: SignalId | null, cancelByClick = false): string {
  if (entrance !== null) {
    return `Entrance ${entrance}: click an exit. Click ${entrance} again, or press Escape, to drop it.`;
  }
  return cancelByClick
    ? 'Click an entrance signal, then an exit signal or an end of the track, to set a route. Click a set route’s entrance to cancel it.'
    : 'Click an entrance signal, then an exit signal or an end of the track, to set a route. Right-click an entrance to cancel.';
}
