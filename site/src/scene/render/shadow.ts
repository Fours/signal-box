// The moon's shadow camera, fitted to the part of the board in view (milestone 6, "Keeping the
// frame rate"). The shadow map is the largest part of the frame, and grows with what its camera
// takes in, so it takes in only what the camera sees of the board: the camera's view of the
// ground, and of the height the tallest things on it reach, clipped to the board. The light stands
// still and its bounds are snapped to the map's texels, so the shadows don't shimmer as the camera
// drifts.
import * as THREE from 'three';

/** How high the board's tallest things stand: the chapel's spire, the windmill, the hills' firs. */
export const TALLEST = 4.5;
/** How far past the board's edge something may still cast a shadow onto it. */
const MARGIN = 2;
/** How far the moon stands from the middle of what it lights. */
const DISTANCE = 160;

/** What the camera sees of a board `w` × `d`: its view's corners on the ground and at TALLEST. */
export function footprint(camera: THREE.Camera, w: number, d: number): THREE.Vector3[] {
  camera.updateMatrixWorld();
  const out: THREE.Vector3[] = [];
  const near = new THREE.Vector3();
  const far = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const xs = w / 2 + MARGIN;
  const zs = d / 2 + MARGIN;
  for (let i = 0; i <= 4; i++) {
    for (let j = 0; j <= 4; j++) {
      const x = -1 + i / 2;
      const y = -1 + j / 2;
      near.set(x, y, -1).unproject(camera);
      far.set(x, y, 1).unproject(camera);
      dir.subVectors(far, near);
      for (const h of [0, TALLEST]) {
        // Where the ray through this point of the screen meets the plane at height h, if it does
        // within the camera's reach, or else the far end of what it sees, in either case clipped.
        const t = Math.abs(dir.y) < 1e-9 ? Infinity : (h - near.y) / dir.y;
        const p = t >= 0 && t <= 1 ? near.clone().addScaledVector(dir, t) : far.clone();
        p.set(THREE.MathUtils.clamp(p.x, -xs, xs), h, THREE.MathUtils.clamp(p.z, -zs, zs));
        out.push(p);
      }
    }
  }
  return out;
}

/** The shadow camera's bounds, as `fitShadow` set them, in the light's view. */
export interface ShadowFit {
  readonly width: number;
  readonly height: number;
  /** The size of one of its map's texels, which its edges are whole multiples of. */
  readonly texel: number;
}

/**
 * Fits a directional light's shadow camera round `points`, the light coming from `toLight`, and
 * snaps it to its map's texels. Returns the fitted size.
 */
export function fitShadow(
  light: THREE.DirectionalLight,
  toLight: THREE.Vector3,
  points: readonly THREE.Vector3[],
): ShadowFit {
  // The light stands still over the board's middle, so its view doesn't move, and bounds
  // snapped in it stay put while the camera drifts.
  const middle = new THREE.Vector3();
  light.target.position.copy(middle);
  light.position.copy(middle).addScaledVector(toLight.clone().normalize(), DISTANCE);
  light.target.updateMatrixWorld();
  light.updateMatrixWorld();
  const view = new THREE.Matrix4().lookAt(light.position, middle, THREE.Object3D.DEFAULT_UP);
  view.setPosition(light.position);
  view.invert();
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  let nearest = Infinity;
  let farthest = -Infinity;
  const p = new THREE.Vector3();
  for (const point of points) {
    p.copy(point).applyMatrix4(view);
    left = Math.min(left, p.x);
    right = Math.max(right, p.x);
    bottom = Math.min(bottom, p.y);
    top = Math.max(top, p.y);
    nearest = Math.min(nearest, -p.z);
    farthest = Math.max(farthest, -p.z);
  }
  // Snapped to whole texels, from a size rounded up to a whole unit, so it moves in steps.
  const texel = Math.ceil(Math.max(right - left, top - bottom) + 1) / light.shadow.mapSize.x;
  const snap = (v: number, up: boolean) =>
    (up ? Math.ceil(v / texel) : Math.floor(v / texel)) * texel;
  const sc = light.shadow.camera;
  sc.left = snap(left, false);
  sc.right = snap(right, true);
  sc.bottom = snap(bottom, false);
  sc.top = snap(top, true);
  sc.near = Math.max(0.5, nearest - 10);
  sc.far = farthest + 10;
  sc.updateProjectionMatrix();
  return { width: sc.right - sc.left, height: sc.top - sc.bottom, texel };
}
