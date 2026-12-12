// Setting and cancelling routes from clicks on the drawing, the same on the panel and the dev view:
// click an entrance signal, then an exit signal or the end of the track a route runs to; ask to
// cancel at an entrance to cancel the routes set from it. Where the request goes, and how its
// reply comes back, is the caller's: an ask on the dev view, a command to the worker on the panel.
import { useState } from 'react';
import type { AreaId, JointId, Layout, Route, RouteId, SignalId } from 'signal-box';

/** Sends a request to set or cancel a route. */
export type RouteRequest = (type: 'setRoute' | 'cancelRoute', route: Route) => void;

export interface RoutePicking {
  /** The entrance signal picked, waiting for an exit. */
  readonly entrance: SignalId | null;
  readonly onSignal: (signal: SignalId) => void;
  readonly onEnd: (joint: JointId) => void;
  readonly onCancel: (signal: SignalId) => void;
}

/** The area a route belongs to: the area of the track it runs over. */
export function areaOf(layout: Layout, route: Route): AreaId {
  return layout.sections.find((s) => s.id === route.steps[0]?.section)?.area ?? '';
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
): RoutePicking {
  const [entrance, setEntrance] = useState<SignalId | null>(null);

  return {
    entrance,
    onSignal(signal) {
      if (entrance === null || signal === entrance) {
        const from = layout.routeTable.some((r) => r.entrance === signal);
        if (entrance === null && !from) note(`No route starts at ${signal}`);
        setEntrance(entrance === null && from ? signal : null);
        return;
      }
      const route = layout.routeTable.find((r) => r.entrance === entrance && r.exit === signal);
      setEntrance(null);
      if (route === undefined) note(`No route from ${entrance} to ${signal}`);
      else request?.('setRoute', route);
    },
    onEnd(joint) {
      const route = layout.routeTable.find(
        (r) => r.entrance === entrance && r.exit === null && r.end === joint,
      );
      setEntrance(null);
      if (route !== undefined) request?.('setRoute', route);
    },
    onCancel(signal) {
      setEntrance(null);
      const set = layout.routeTable.filter((r) => r.entrance === signal && isSet(r.id));
      if (set.length === 0) note(`No route from ${signal} is set`);
      for (const route of set) request?.('cancelRoute', route);
    },
  };
}

/** The hint above the drawing, for the entrance picked or none. */
export function routeHint(entrance: SignalId | null): string {
  return entrance === null
    ? 'Click an entrance signal, then an exit signal or an end of the track, to set a route. Right-click an entrance to cancel.'
    : `Entrance ${entrance}: click an exit. Click ${entrance} again to drop it.`;
}
