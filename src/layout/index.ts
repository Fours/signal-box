// The layout format: types, schema, checks and loading (decision 0005).
export { areaOfSignal, fringes, sectionsBeyond, signalAreas } from './areas.js';
export { checkLayout, type LayoutProblem } from './checks.js';
export { layoutJsonSchema } from './json-schema.js';
export { LayoutError, loadLayout } from './load.js';
export { conflictTable, deriveRoutes, routesConflict, shortestOverlap } from './routes.js';
export { layoutSchema, MIN_SECTION_LENGTH } from './schema.js';
export type * from './types.js';
