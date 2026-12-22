// The scene's Three.js side, loaded by a dynamic import after the panel's first render, so the
// page's main chunk holds no Three.js (milestone 6, "Repo shape"). Only this folder imports three.
export { mountScene } from './scene.ts';
export type {
  BoardInfo,
  BoardSpec,
  Coming,
  Frame,
  SceneHandle,
  SceneInfo,
  SceneOptions,
  SceneProbe,
} from './scene.ts';
export type { Quality } from './kit.ts';
