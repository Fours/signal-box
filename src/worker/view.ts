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
import type { FaultPicture, RecordParts } from './record.js';

/** What the view says beside the record. */
export interface ViewContext {
  readonly at: number;
  readonly rate: number;
  readonly speed: number;
  readonly live: boolean;
  readonly nodes: readonly NodeView[];
  /** Every incident in the plant's record so far, at railway time. */
  readonly incidents: readonly (Incident & { readonly at: number })[];
}

/** The faults the panel draws on each section or set of points, in the order they began. */
function faultsOn(faults: readonly FaultPicture[]): Map<string, FaultPicture[]> {
  const on = new Map<string, FaultPicture[]>();
  for (const f of faults) {
    const id = 'section' in f.fault ? f.fault.section : f.fault.points;
    on.set(id, [...(on.get(id) ?? []), f]);
  }
  return on;
}

/** What the faults on a section add to its view: those that lie, an obstruction, what's hidden. */
function sectionFaults(
  here: readonly FaultPicture[],
): Pick<SectionView, 'faults' | 'obstruction' | 'hidden'> {
  const kinds: NonNullable<SectionView['faults']>[number][] = [];
  let obstruction: number | undefined;
  for (const { fault } of here) {
    if (fault.kind === 'obstruction') obstruction = fault.offset;
    else if ('section' in fault) kinds.push(fault.kind);
  }
  return {
    ...(kinds.length === 0 ? {} : { faults: kinds }),
    ...(obstruction === undefined ? {} : { obstruction }),
    ...(here.some((f) => f.hiding) ? { hidden: true } : {}),
  };
}

/** What a lie on a set of points' detection adds to their view. */
function pointsFault(lie: FaultPicture | undefined): Pick<PointsView, 'fault' | 'hidden'> {
  const f = lie?.fault;
  const fault: PointsView['fault'] =
    f?.kind === 'detectionStuck'
      ? { kind: 'detectionStuck', position: f.position }
      : f?.kind === 'detectionBypassed'
        ? { kind: 'detectionBypassed' }
        : undefined;
  return {
    ...(fault === undefined ? {} : { fault }),
    ...(lie?.hiding === true ? { hidden: true } : {}),
  };
}

function sectionsOf(layout: Layout, { plant, areas }: RecordParts): Record<string, SectionView> {
  const failed = new Set(plant.failedTrackCircuits);
  const on = faultsOn(plant.faults);
  const sections: Record<string, SectionView> = {};
  for (const s of layout.sections) {
    const known = areas[s.area]?.sections[s.id];
    const counter = plant.axleCounters[s.id];
    sections[s.id] = {
      occupied: plant.sections[s.id] ?? false,
      indication: known?.occupied ?? 'unknown',
      lockedBy: known?.lockedBy ?? [],
      failed: failed.has(s.id),
      ...(known?.suspect === undefined ? {} : { suspect: known.suspect }),
      ...(counter === undefined ? {} : { axleCounter: counter }),
      ...sectionFaults(on.get(s.id) ?? []),
    };
  }
  return sections;
}

function pointsOf(layout: Layout, { plant, areas }: RecordParts): Record<string, PointsView> {
  const sectionArea = new Map(layout.sections.map((s) => [s.id, s.area]));
  const on = faultsOn(plant.faults);
  const points: Record<string, PointsView> = {};
  for (const p of layout.points) {
    const known = areas[sectionArea.get(p.section) ?? '']?.points[p.id];
    points[p.id] = {
      lying: plant.points[p.id] ?? 'moving',
      detected: known?.detected ?? 'unknown',
      lockedBy: known?.lockedBy ?? [],
      wanted: known?.wanted ?? null,
      ...(known?.outOfCorrespondence === true ? { outOfCorrespondence: true } : {}),
      ...pointsFault(on.get(p.id)?.at(-1)),
    };
  }
  return points;
}

function signalsOf(layout: Layout, { plant, areas }: RecordParts): Record<string, SignalView> {
  const signals: Record<string, SignalView> = {};
  for (const s of layout.signals) {
    const area = layout.signalAreas[s.id] ?? '';
    signals[s.id] = {
      lamp: plant.signals[s.id] ?? 'danger',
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

function trainsOf({ plant, holders, areas }: RecordParts): TrainView[] {
  const cut = new Set(plant.cutRadios);
  const stops = new Map(
    Object.values(areas).flatMap((a) =>
      Object.entries(a.trains).flatMap(([id, t]) =>
        t.emergency === undefined ? [] : [[id, t.emergency.cause] as const],
      ),
    ),
  );
  return plant.trains.map((t) => {
    const emergency = stops.get(t.id);
    return {
      id: t.id,
      headcode: t.headcode,
      length: t.length,
      sections: t.steps.map((s) => s.section),
      direction: t.steps.at(-1)?.direction ?? 'up',
      offset: t.offset,
      speed: t.speed,
      authority: t.authority,
      radioCut: cut.has(t.id),
      node: holders.trains[t.id] ?? null,
      ...(emergency === undefined ? {} : { emergency }),
    };
  });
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
