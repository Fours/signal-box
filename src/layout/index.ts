// The layout format: types, schema, checks and loading (decision 0005).
export { areaOfSignal, fringes, sectionsBeyond, signalAreas } from './areas.js';
export { checkLayout, type LayoutProblem } from './checks.js';
export { layoutJsonSchema } from './json-schema.js';
export { LayoutError, loadLayout } from './load.js';
export { conflictTable, deriveRoutes, routesConflict, shortestOverlap } from './routes.js';
export {
  BRIDGE_CLEARANCE,
  checkScene,
  HEADING_TOLERANCE,
  layScene,
  LENGTH_TOLERANCE,
  MAX_GRADIENT,
  SAMPLE_STEP,
  sceneTrack,
  SIGNAL_PLACE,
  TRACK_WIDTH,
  TURNOUT_ANGLE,
  TURNOUT_LENGTH,
  type BoardTrack,
  type CrossingTrack,
  type JointTrack,
  type PointsTrack,
  type SceneTrack,
  type SectionTrack,
  type SignalTrack,
  type TrackEnd,
} from './scene.js';
export { layoutSchema, MIN_SECTION_LENGTH } from './schema.js';
export type * from './types.js';
