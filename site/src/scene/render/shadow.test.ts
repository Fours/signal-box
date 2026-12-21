// Milestone 6, T5: the moon's shadow camera fitted to what the camera sees of the board. Every
// point of the board in view is inside it, it takes in less as the camera moves in, never more
// than the board, and it moves in whole texels, so its shadows don't shimmer.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TALLEST, fitShadow, footprint } from './shadow.ts';
import { MOON_DIR } from './trees.ts';

const W = 168;
const D = 61;

function camera(at: THREE.Vector3, look: THREE.Vector3): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(24, 1600 / 560, 10, 700);
  c.position.copy(at);
  c.lookAt(look);
  c.updateMatrixWorld();
  return c;
}

function moon(): THREE.DirectionalLight {
  const l = new THREE.DirectionalLight();
  l.shadow.mapSize.set(4096, 4096);
  return l;
}

/** Where a world point falls in the light's shadow camera, from −1 to 1 inside it. */
function inShadow(light: THREE.DirectionalLight, p: THREE.Vector3): THREE.Vector3 {
  const sc = light.shadow.camera;
  sc.position.copy(light.position);
  sc.lookAt(light.target.position);
  sc.updateMatrixWorld();
  return p.clone().project(sc);
}

describe("the moon's shadow camera", () => {
  const whole = camera(new THREE.Vector3(150, 150, 150), new THREE.Vector3(0, 0, 0));
  const close = camera(new THREE.Vector3(60, 18, 30), new THREE.Vector3(55, 0, 10));

  it('takes in every point of the board the camera sees, ground and tops', () => {
    for (const cam of [whole, close]) {
      const light = moon();
      const points = footprint(cam, W, D);
      fitShadow(light, MOON_DIR, points);
      for (const p of points) {
        const s = inShadow(light, p);
        expect(Math.abs(s.x)).toBeLessThanOrEqual(1.0001);
        expect(Math.abs(s.y)).toBeLessThanOrEqual(1.0001);
        expect(Math.abs(s.z)).toBeLessThan(1);
      }
      expect(points.every((p) => p.y === 0 || p.y === TALLEST)).toBe(true);
    }
  });

  it('takes in less as the camera moves in, and never much more than the board', () => {
    const light = moon();
    const all = fitShadow(light, MOON_DIR, footprint(whole, W, D));
    const near = fitShadow(light, MOON_DIR, footprint(close, W, D));
    expect(near.width * near.height).toBeLessThan((all.width * all.height) / 4);
    // The board's diagonal, with room at the edges and for the tallest things' shadows.
    const most = Math.hypot(W, D) + 30;
    expect(all.width).toBeLessThan(most);
    expect(all.height).toBeLessThan(most);
  });

  it('moves in whole texels', () => {
    const light = moon();
    const fit = fitShadow(light, MOON_DIR, footprint(close, W, D));
    const sc = light.shadow.camera;
    expect(fit.texel).toBeGreaterThan(0);
    for (const edge of [sc.left, sc.right, sc.top, sc.bottom]) {
      expect(Math.abs(edge / fit.texel - Math.round(edge / fit.texel))).toBeLessThan(1e-6);
    }
  });
});
