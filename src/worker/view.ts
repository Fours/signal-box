// The plant's part of the panel's view, read from what the plant has recorded and its state, never
// by asking the control system (decision 0017, from T4).
import type { Incident, Plant } from '../plant/index.js';
import type {
  NodeView,
  PanelView,
  PointsView,
  SectionView,
  SignalView,
  TrainView,
} from './protocol.js';

/** What the view says beside the plant. */
export interface ViewContext {
  readonly at: number;
  readonly rate: number;
  readonly speed: number;
  readonly nodes: readonly NodeView[];
  readonly dispatcherOn: boolean;
  /** Every incident in the plant's record so far. */
  readonly incidents: readonly (Incident & { readonly at: number })[];
}

/** The view of the plant as it is now. */
export function plantView(plant: Plant, context: ViewContext): PanelView {
  const state = plant.snapshot();
  const sections: Record<string, SectionView> = {};
  for (const [id, s] of Object.entries(state.sections)) sections[id] = { occupied: s.occupied };
  const points: Record<string, PointsView> = {};
  for (const [id, p] of Object.entries(state.points)) points[id] = { lying: p.lying };
  const signals: Record<string, SignalView> = {};
  for (const [id, s] of Object.entries(state.signals)) signals[id] = { lamp: s.lamp };
  const cut = new Set(state.cutRadios);
  const trains: TrainView[] = Object.values(state.trains).map((t) => ({
    id: t.id,
    headcode: t.headcode,
    sections: t.steps.map((s) => s.section),
    offset: t.offset,
    speed: t.speed,
    authority: t.driver.kind === 'cab' ? t.driver.display : null,
    radioCut: cut.has(t.id),
  }));
  return {
    at: context.at,
    rate: context.rate,
    speed: context.speed,
    live: true,
    sections,
    points,
    signals,
    trains,
    nodes: context.nodes,
    dispatcher: { on: context.dispatcherOn },
    incidents: context.incidents,
  };
}
