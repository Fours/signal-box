// What the scene draws, as plain values, with no Three.js: from T4, the adapter from a view to the
// scene (decision 0029). Until each area has its board laid out as data (T3), the scene draws one
// board with no track, of the size the spec's example gives the junction, from a fixed seed.

/** The board drawn before any layout has a scene block: its seed, and its width and depth. */
export const DEFAULT_BOARD = { seed: 7, size: [110, 70] } as const;
