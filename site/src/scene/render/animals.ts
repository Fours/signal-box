// The animals beside the line, from Little Railway's animals.ts (decision 0027): cows, sheep, pigs,
// ducks, rabbits, a dog, a fox and deer, built from blobs and baked, each with a little motion of
// its own on the scene's ambient time. Their coats are the panel's greys now. The birds wheeling
// overhead, the butterflies and the chickens are left behind with the sun.
import * as THREE from 'three';
import { at, blob, cone, cyl, frozen, grp, sph, type Kit } from './kit.ts';
import type { Ground } from './ground.ts';
import type { Pond } from './nature.ts';
import { mix, night, scale } from './palette.ts';

export class Animals {
  private readonly eye: THREE.MeshStandardMaterial;
  private readonly snout: THREE.MeshStandardMaterial;
  private readonly beak: THREE.MeshStandardMaterial;
  private readonly horn: THREE.MeshStandardMaterial;

  constructor(
    private readonly k: Kit,
    private readonly ground: Ground,
  ) {
    this.eye = k.mat(night.eye, { rough: 0.08, env: 1.5 });
    this.snout = k.mat(mix(night.furLight, night.furWarm, 0.5), { rough: 0.6 });
    this.beak = k.mat(night.hay, { rough: 0.5 });
    this.horn = k.mat(night.trim, { rough: 0.5 });
  }

  private fur(c: number): THREE.MeshStandardMaterial {
    return this.k.mat(c, { rough: 0.9 });
  }

  private eyes(g: THREE.Object3D, dx: number, y: number, z: number, r: number): void {
    for (const s of [-1, 1]) g.add(at(sph(r, this.eye, 12, 10), s * dx, y, z));
  }

  private legs(
    g: THREE.Object3D,
    dx: number,
    dz: number,
    h: number,
    r: number,
    m: THREE.Material,
    hoof?: THREE.Material,
  ): void {
    for (const x of [-dx, dx])
      for (const z of [-dz, dz]) {
        g.add(at(cyl(r, r * 0.9, h, m, 10), x, h / 2, z));
        if (hoof !== undefined)
          g.add(at(cyl(r * 1.05, r * 1.1, h * 0.22, hoof, 10), x, h * 0.11, z));
      }
  }

  private phase(): number {
    return this.k.rand() * 10;
  }

  cow(dark = night.furDark): THREE.Group {
    const w = this.fur(night.furLight);
    const dk = this.fur(dark);
    const g = grp(
      at(blob(0.52, 0.5, 0.82, w), 0, 0.98, 0),
      at(blob(0.2, 0.14, 0.2, this.snout), 0, 0.56, -0.32),
    );
    this.legs(g, 0.3, 0.48, 0.62, 0.115, w, dk);
    for (const [x, y, z, r] of [
      [0.36, 1.18, 0.2, 0.3],
      [-0.38, 1.1, -0.3, 0.28],
      [0.1, 1.4, -0.42, 0.26],
      [-0.2, 1.36, 0.42, 0.2],
    ] as const) {
      g.add(at(blob(r, r * 0.8, r * 1.1, dk), x * 0.86, y - 0.06, z));
    }
    const head = grp(
      at(blob(0.33, 0.32, 0.36, w), 0, 0, 0),
      at(blob(0.27, 0.2, 0.2, this.snout), 0, -0.12, 0.28),
      at(blob(0.2, 0.2, 0.2, dk), 0.2, 0.1, 0.12),
    );
    for (const s of [-1, 1]) {
      head.add(at(blob(0.16, 0.09, 0.07, s > 0 ? dk : w), s * 0.4, 0.14, -0.02, 0, 0, s * 0.4));
      head.add(at(cone(0.06, 0.22, this.horn, 8), s * 0.2, 0.36, -0.04, 0, 0, -s * 0.5));
    }
    this.eyes(head, 0.19, 0.08, 0.3, 0.075);
    frozen(head).position.set(0, 1.3, 0.86);
    const tail = frozen(
      grp(at(cyl(0.03, 0.03, 0.6, w, 6), 0, -0.3, 0), at(blob(0.08, 0.12, 0.08, dk), 0, -0.64, 0)),
    );
    tail.position.set(0, 1.25, -0.8);
    g.add(head, tail);
    const ph = this.phase();
    this.k.ticks.push((_, t) => {
      const graze = Math.sin(t * 0.35 + ph);
      head.rotation.x =
        graze > 0.2 ? 0.75 + Math.sin(t * 5 + ph) * 0.06 : 0.1 + Math.sin(t * 0.9 + ph) * 0.08;
      head.position.y = graze > 0.2 ? 1.02 : 1.3;
      head.rotation.y = Math.sin(t * 0.5 + ph) * 0.3;
      tail.rotation.z = Math.sin(t * 2.4 + ph) * 0.5;
      tail.rotation.x = 0.25;
    });
    return frozen(g);
  }

  sheep(): THREE.Group {
    const w = this.fur(night.furLight);
    const dk = this.fur(night.furDark);
    const g = grp();
    for (const [x, y, z, r] of [
      [0, 0.72, 0, 0.46],
      [0.22, 0.8, 0.28, 0.3],
      [-0.22, 0.8, 0.28, 0.3],
      [0.24, 0.82, -0.26, 0.31],
      [-0.24, 0.82, -0.26, 0.31],
      [0, 0.98, 0.05, 0.32],
      [0, 0.72, -0.45, 0.28],
      [0, 0.94, 0.38, 0.24],
      [0.3, 0.62, 0, 0.27],
      [-0.3, 0.62, 0, 0.27],
    ] as const) {
      g.add(at(sph(r, w, 12, 10), x, y, z));
    }
    this.legs(g, 0.2, 0.26, 0.42, 0.07, dk);
    const head = grp(
      at(blob(0.2, 0.22, 0.24, dk), 0, 0, 0),
      at(sph(0.17, w, 10, 8), 0, 0.16, -0.08),
    );
    for (const s of [-1, 1])
      head.add(at(blob(0.12, 0.05, 0.07, dk), s * 0.24, 0.04, -0.04, 0, 0, -s * 0.5));
    this.eyes(head, 0.11, 0.04, 0.18, 0.055);
    frozen(head).position.set(0, 0.86, 0.56);
    g.add(head);
    const ph = this.phase();
    this.k.ticks.push((_, t) => {
      head.rotation.x = 0.15 + Math.sin(t * 0.8 + ph) * 0.2;
      head.rotation.z = Math.sin(t * 0.6 + ph * 2) * 0.2;
    });
    return frozen(g);
  }

  pig(): THREE.Group {
    const p = this.fur(night.furWarm);
    const dkp = this.fur(scale(night.furWarm, 0.85));
    const g = grp(at(blob(0.4, 0.38, 0.58, p), 0, 0.52, 0));
    this.legs(g, 0.22, 0.32, 0.26, 0.085, p, dkp);
    const head = grp(
      at(blob(0.3, 0.29, 0.3, p), 0, 0, 0),
      at(cyl(0.13, 0.14, 0.14, dkp, 12), 0, -0.04, 0.3, Math.PI / 2),
    );
    for (const s of [-1, 1])
      head.add(at(cone(0.1, 0.18, dkp, 4), s * 0.19, 0.27, 0.02, 0.3, 0, -s * 0.3));
    this.eyes(head, 0.14, 0.08, 0.24, 0.05);
    frozen(head).position.set(0, 0.62, 0.52);
    const tail = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.025, 6, 12, 5), dkp);
    tail.castShadow = true;
    g.add(head, at(tail, 0, 0.66, -0.58, 0, Math.PI / 2, 0));
    const ph = this.phase();
    this.k.ticks.push((_, t) => {
      g.rotation.z = Math.sin(t * 2.2 + ph) * 0.05;
      head.rotation.x = 0.3 + Math.sin(t * 3.1 + ph) * 0.14;
      head.rotation.y = Math.sin(t * 0.7 + ph) * 0.4;
    });
    return frozen(g);
  }

  /** A duck, paddling round a pond, `lag` behind the one it follows. */
  duck(pond: Pond, col: number, s: number, lag: number): THREE.Group {
    const m = this.fur(col);
    const g = grp(
      at(blob(0.24 * s, 0.18 * s, 0.34 * s, m), 0, 0.12 * s, 0),
      at(blob(0.1 * s, 0.12 * s, 0.12 * s, m), 0, 0.26 * s, -0.3 * s, -0.7, 0, 0),
      at(sph(0.15 * s, m, 12, 10), 0, 0.42 * s, 0.2 * s),
      at(blob(0.09 * s, 0.035 * s, 0.11 * s, this.beak), 0, 0.39 * s, 0.36 * s),
    );
    for (const x of [-1, 1])
      g.add(at(blob(0.05 * s, 0.11 * s, 0.2 * s, m), x * 0.22 * s, 0.16 * s, -0.04 * s));
    this.eyes(g, 0.1 * s, 0.46 * s, 0.3 * s, 0.035 * s);
    const rx = Math.max(0.3, pond.rx - 0.85);
    const rz = Math.max(0.3, pond.rz - 0.75);
    this.k.ticks.push((_, t) => {
      const a = t * 0.32 - lag;
      g.position.set(
        pond.x + Math.cos(a) * rx + Math.sin(a * 2.3) * 0.15,
        0.075 + Math.sin(t * 2.4 + lag * 9) * 0.015,
        pond.z + Math.sin(a) * rz,
      );
      g.rotation.y = Math.atan2(-Math.sin(a) * rx, Math.cos(a) * rz);
      g.rotation.z = Math.sin(t * 3 + lag * 5) * 0.06;
    });
    return frozen(g);
  }

  /** A rabbit, hopping round a little circle about a point, pausing between hops. */
  bunny(cx: number, cz: number, col = night.furWarm): THREE.Group {
    const m = this.fur(col);
    const g = grp(
      at(blob(0.2, 0.2, 0.27, m), 0, 0.22, 0),
      at(sph(0.16, m, 12, 10), 0, 0.44, 0.2),
      at(sph(0.09, this.fur(night.furLight), 8, 6), 0, 0.24, -0.27),
    );
    for (const s of [-1, 1]) {
      g.add(at(blob(0.05, 0.2, 0.035, m), s * 0.07, 0.72, 0.16, -0.15, 0, s * 0.18));
      g.add(at(blob(0.07, 0.05, 0.12, m), s * 0.14, 0.06, 0.05));
    }
    this.eyes(g, 0.11, 0.48, 0.3, 0.035);
    const ph = this.phase();
    const rad = this.k.rr(0.8, 1.5);
    this.k.ticks.push((_, t) => {
      // It travels only while airborne.
      const beat = t * 1.6 + ph;
      const n = Math.floor(beat);
      const f = beat - n;
      const hop = f < 0.5 ? Math.sin((f / 0.5) * Math.PI) : 0;
      const prog = (n + Math.min(1, f / 0.5)) * 0.35;
      const x = cx + Math.cos(prog) * rad;
      const z = cz + Math.sin(prog) * rad;
      g.position.set(x, this.ground.y(x, z) + hop * 0.35, z);
      g.rotation.y = Math.atan2(-Math.sin(prog), Math.cos(prog));
      g.rotation.x = -hop * 0.3;
    });
    return frozen(g);
  }

  /** A dog, or with `fox`, a fox: pointed ears and a brush. */
  dog(fox = false): THREE.Group {
    const m = this.fur(fox ? night.furWarm : night.stone);
    const a = this.fur(night.furLight);
    const g = grp(
      at(blob(0.22, 0.24, 0.4, m), 0, 0.42, 0),
      at(blob(0.16, 0.16, 0.2, a), 0, 0.36, 0.22),
    );
    this.legs(g, 0.13, 0.24, 0.26, 0.055, m, a);
    const head = grp(
      at(sph(0.2, m, 12, 10), 0, 0, 0),
      at(blob(0.11, 0.09, 0.15, a), 0, -0.05, 0.19),
      at(sph(0.04, this.eye, 8, 6), 0, -0.02, 0.33),
    );
    for (const s of [-1, 1]) {
      head.add(
        fox
          ? at(cone(0.08, 0.2, m, 4), s * 0.12, 0.22, -0.02, 0, 0, -s * 0.2)
          : at(blob(0.07, 0.14, 0.05, a), s * 0.2, -0.02, -0.02, 0, 0, s * 0.3),
      );
    }
    this.eyes(head, 0.09, 0.05, 0.16, 0.04);
    frozen(head).position.set(0, 0.68, 0.36);
    const tail = frozen(
      fox
        ? grp(at(blob(0.09, 0.09, 0.26, m), 0, 0, -0.22), at(blob(0.07, 0.07, 0.1, a), 0, 0, -0.44))
        : grp(at(blob(0.045, 0.045, 0.2, a), 0, 0, -0.18)),
    );
    tail.position.set(0, 0.52, -0.36);
    tail.rotation.x = fox ? -0.2 : -0.9;
    g.add(head, tail);
    const ph = this.phase();
    this.k.ticks.push((_, t) => {
      tail.rotation.y = Math.sin(t * (fox ? 2 : 11) + ph) * (fox ? 0.3 : 0.6);
      head.rotation.z = Math.sin(t * 0.7 + ph) * 0.25;
      head.rotation.y = Math.sin(t * 0.45 + ph) * 0.5;
    });
    return frozen(g);
  }

  deer(): THREE.Group {
    const m = this.fur(night.furWarm);
    const lt = this.fur(night.furLight);
    const g = grp(
      at(blob(0.3, 0.32, 0.58, m), 0, 1.0, 0),
      at(blob(0.2, 0.2, 0.3, lt), 0, 0.88, 0.05),
      at(sph(0.1, lt, 8, 6), 0, 1.1, -0.56),
    );
    this.legs(g, 0.17, 0.36, 0.78, 0.055, m, this.fur(night.furDark));
    const head = grp(
      at(cyl(0.11, 0.14, 0.5, m, 10), 0, -0.2, -0.08, 0.35),
      at(blob(0.16, 0.16, 0.2, m), 0, 0.1, 0.04),
      at(blob(0.09, 0.08, 0.12, lt), 0, 0.05, 0.2),
      at(sph(0.035, this.eye, 6, 5), 0, 0.07, 0.31),
    );
    for (const s of [-1, 1]) {
      head.add(at(blob(0.09, 0.04, 0.05, m), s * 0.2, 0.18, -0.04, 0, 0, s * 0.5));
      head.add(
        at(cyl(0.02, 0.025, 0.34, this.horn, 5), s * 0.1, 0.4, -0.04, 0, 0, -s * 0.3),
        at(cyl(0.015, 0.02, 0.18, this.horn, 5), s * 0.19, 0.5, -0.04, 0, 0, -s * 1.0),
        at(cyl(0.015, 0.02, 0.16, this.horn, 5), s * 0.1, 0.52, 0.02, 0.7, 0, 0),
      );
    }
    this.eyes(head, 0.12, 0.13, 0.12, 0.04);
    frozen(head).position.set(0, 1.55, 0.5);
    g.add(head);
    const ph = this.phase();
    this.k.ticks.push((_, t) => {
      head.rotation.y = Math.sin(t * 0.4 + ph) * 0.8;
      head.rotation.x = Math.max(0, Math.sin(t * 0.23 + ph)) * 0.3;
    });
    return frozen(g);
  }

  /** Puts an animal on the ground. */
  put(root: THREE.Group, g: THREE.Object3D, x: number, z: number, ry: number, s = 1): void {
    const y = this.ground.y(x, z);
    g.position.set(x, y, z);
    g.rotation.y = ry;
    g.scale.setScalar(s);
    g.userData.y0 = y;
    root.add(g);
  }
}
