// Setting and cancelling routes from clicks on the drawing, the same in either view: click an
// entrance signal, then an exit signal or the end of the track a route runs to; right-click an
// entrance to cancel its route.
import { useState } from 'react';
import type {
  AreaId,
  AreaStatus,
  JointId,
  Layout,
  Route,
  RouteId,
  RouteReply,
  SignalId,
} from 'signal-box';
import { refusalText } from './text.ts';

export type RouteRequest = (
  type: 'setRoute' | 'cancelRoute',
  area: AreaId,
  route: RouteId,
) => Promise<RouteReply>;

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

export function useRoutePicking(
  layout: Layout,
  statuses: Readonly<Record<AreaId, AreaStatus>> | undefined,
  request: RouteRequest | null,
  note: (text: string) => void,
): RoutePicking {
  const [entrance, setEntrance] = useState<SignalId | null>(null);

  const ask = async (type: 'setRoute' | 'cancelRoute', route: Route) => {
    if (request === null) return;
    try {
      const reply = await request(type, areaOf(layout, route), route.id);
      if (!reply.ok) {
        note(
          `${type === 'setRoute' ? 'Set' : 'Cancel'} ${route.id} refused: ${refusalText(reply.refusal)}`,
        );
      }
    } catch (error) {
      note(`${route.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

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
      else void ask('setRoute', route);
    },
    onEnd(joint) {
      const route = layout.routeTable.find(
        (r) => r.entrance === entrance && r.exit === null && r.end === joint,
      );
      setEntrance(null);
      if (route !== undefined) void ask('setRoute', route);
    },
    onCancel(signal) {
      setEntrance(null);
      const set = layout.routeTable.filter((r) => {
        const phase = statuses?.[areaOf(layout, r)]?.routes[r.id]?.phase;
        return r.entrance === signal && phase !== undefined && phase !== 'unset';
      });
      if (set.length === 0) note(`No route from ${signal} is set`);
      for (const route of set) void ask('cancelRoute', route);
    },
  };
}

/** The hint above the drawing, for the entrance picked or none. */
export function routeHint(entrance: SignalId | null): string {
  return entrance === null
    ? 'Click an entrance signal, then an exit signal or an end of the track, to set a route. Right-click an entrance to cancel.'
    : `Entrance ${entrance}: click an exit. Click ${entrance} again to drop it.`;
}
