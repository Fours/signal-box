// The panel's view, built from what the railway recorded, never by asking the control system
// (decision 0017): the plant's state for the truth, each area's folded journal for what its
// interlocking knows and decided, the dispatcher's for whether it's on, and the shard store for
// which node runs what. One pure function, so a view from history and a live one can't drift.
import type { Incident } from '../plant/index.js';
import type { Layout } from '../layout/index.js';
import type {
  AreaView,
  NodeView,
  PanelView,
  PointsView,
  RouteView,
  SectionView,
  SignalView,
  TrainView,
} from './protocol.js';
import type { RecordParts } from './record.js';

/** What the view says beside the record. */
export interface ViewContext {
  readonly at: number;
  readonly rate: number;
  readonly speed: number;
  readonly live: boolean;
  readonly nodes: readonly NodeView[];
  /** Every incident in the plant's record so far. */
  readonly incidents: readonly (Incident & { readonly at: number })[];
}

function sectionsOf(layout: Layout, { plant, areas }: RecordParts): Record<string, SectionView> {
  const failed = new Set(plant.failedTrackCircuits);
  const sections: Record<string, SectionView> = {};
  for (const s of layout.sections) {
    const known = areas[s.area]?.sections[s.id];
    sections[s.id] = {
      occupied: plant.sections[s.id]?.occupied ?? false,
      indication: known?.occupied ?? 'unknown',
      lockedBy: known?.lockedBy ?? [],
      failed: failed.has(s.id),
    };
  }
  return sections;
}

function pointsOf(layout: Layout, { plant, areas }: RecordParts): Record<string, PointsView> {
  const sectionArea = new Map(layout.sections.map((s) => [s.id, s.area]));
  const points: Record<string, PointsView> = {};
  for (const p of layout.points) {
    const known = areas[sectionArea.get(p.section) ?? '']?.points[p.id];
    points[p.id] = {
      lying: plant.points[p.id]?.lying ?? 'moving',
      detected: known?.detected ?? 'unknown',
      lockedBy: known?.lockedBy ?? [],
      wanted: known?.wanted ?? null,
    };
  }
  return points;
}

function signalsOf(layout: Layout, { plant, areas }: RecordParts): Record<string, SignalView> {
  const signals: Record<string, SignalView> = {};
  for (const s of layout.signals) {
    const area = layout.signalAreas[s.id] ?? '';
    signals[s.id] = {
      lamp: plant.signals[s.id]?.lamp ?? 'danger',
      aspect: areas[area]?.signals[s.id]?.aspect ?? 'danger',
    };
  }
  return signals;
}

function routesOf(layout: Layout, { areas }: RecordParts): Record<string, RouteView> {
  const routes: Record<string, RouteView> = {};
  for (const r of layout.routeTable) {
    const area = layout.signalAreas[r.entrance] ?? '';
    routes[r.id] = { phase: areas[area]?.routes[r.id]?.phase ?? 'unset' };
  }
  return routes;
}

function trainsOf({ plant, holders }: RecordParts): TrainView[] {
  const cut = new Set(plant.cutRadios);
  return Object.values(plant.trains).map((t) => ({
    id: t.id,
    headcode: t.headcode,
    sections: t.steps.map((s) => s.section),
    direction: t.steps.at(-1)?.direction ?? 'up',
    offset: t.offset,
    speed: t.speed,
    authority: t.driver.kind === 'cab' ? t.driver.display : null,
    radioCut: cut.has(t.id),
    node: holders.trains[t.id] ?? null,
  }));
}

/**
 * The view of `parts`. Anything an area hasn't journaled counts as unknown, every signal it
 * commands nothing for as at danger, and every route as unset (decision 0010).
 */
export function buildView(layout: Layout, parts: RecordParts, context: ViewContext): PanelView {
  const { holders } = parts;
  const areas: Record<string, AreaView> = {};
  for (const a of layout.areas) areas[a.id] = { node: holders.areas[a.id] ?? null };
  return {
    at: context.at,
    rate: context.rate,
    speed: context.speed,
    live: context.live,
    sections: sectionsOf(layout, parts),
    points: pointsOf(layout, parts),
    signals: signalsOf(layout, parts),
    routes: routesOf(layout, parts),
    trains: trainsOf(parts),
    areas,
    nodes: context.nodes,
    dispatcher: { on: !parts.dispatcher.paused, node: holders.dispatcher },
    incidents: context.incidents,
  };
}
