// The dev view's side of route picking: it asks the area straight away, on the main thread, and
// notes a refusal with its reason. The panel sends commands to the worker instead.
import type { AreaId, AreaStatus, Layout, RouteId, RouteReply } from 'signal-box';
import { areaOf, type RouteRequest } from '../site/src/panel/routes.ts';
import { refusalText } from '../site/src/panel/text.ts';

/** Asks an area to set or cancel one of its routes. */
export type AreaAsk = (
  type: 'setRoute' | 'cancelRoute',
  area: AreaId,
  route: RouteId,
) => Promise<RouteReply>;

/** A route request that asks the route's area, and notes what it refused and why. */
export function askRoute(layout: Layout, ask: AreaAsk, note: (text: string) => void): RouteRequest {
  return (type, route) => {
    ask(type, areaOf(layout, route), route.id).then(
      (reply) => {
        if (!reply.ok) {
          note(
            `${type === 'setRoute' ? 'Set' : 'Cancel'} ${route.id} refused: ${refusalText(reply.refusal)}`,
          );
        }
      },
      (error: unknown) => {
        note(`${route.id}: ${error instanceof Error ? error.message : String(error)}`);
      },
    );
  };
}

/** Whether a route is set, as its area's status says. */
export function isSet(
  layout: Layout,
  statuses: Readonly<Record<AreaId, AreaStatus>> | undefined,
  route: RouteId,
): boolean {
  const found = layout.routeTable.find((r) => r.id === route);
  const phase =
    found === undefined ? undefined : statuses?.[areaOf(layout, found)]?.routes[route]?.phase;
  return phase !== undefined && phase !== 'unset';
}
