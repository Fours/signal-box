// A board's growing things, from Little Railway's nature.ts (decision 0027): broadleaf trees,
// birches and firs, bushes, rocks, grass and a pond, each drawn in instanced batches. Little Railway
// placed its hero trees by hand around its loops; here the board says where each one stands, from
// its seed. Its blossom, fruit, flowers, mushrooms, sunflowers, pumpkins and clouds are left
// behind: they're a sunlit toy's, and nothing in the night's scenery is saturated (decision 0030).
import * as THREE from 'three';
import { at, cyl, dyn, lumpy, mulberry, TAU, type Kit } from './kit.ts';
import type { Ground } from './ground.ts';
import { night, scale } from './palette.ts';
import {
  Batch,
  barkTexture,
  fallenLeaf,
  firTier,
  leafClump,
  leafMaterial,
  trunkGeometry,
} from './trees.ts';

/** Grass, bushes' cores and firs' cones: lit and swayed like the leaves, in instanced batches. */
function foliage(k: Kit, amp: number, grass: boolean): THREE.MeshStandardMaterial {
  const m = k.own(
    new THREE.MeshStandardMaterial({
      roughness: grass ? 1 : 0.85,
      envMapIntensity: 0.35,
      side: grass ? THREE.DoubleSide : THREE.FrontSide,
    }),
  );
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = k.wind;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nvarying float vShade;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vShade = ${grass ? 'position.y * 2.0 - 0.6' : 'normal.y'};
        #ifdef USE_INSTANCING
          vec3 wp = (instanceMatrix * vec4(position, 1.0)).xyz;
          float w1 = sin(uTime * 1.5 + wp.x * 0.42 + wp.z * 0.36);
          float w2 = sin(uTime * 2.9 + wp.x * 0.9 - wp.z * 0.7);
          float k = ${grass ? 'position.y * position.y * 1.2' : '(position.y + 1.2) * 0.5'};
          transformed.x += (w1 + 0.4 * w2) * ${amp.toFixed(3)} * k;
          transformed.z += (w2 * 0.7 + 0.3 * w1) * ${(amp * 0.6).toFixed(3)} * k;
        #endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vShade;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n diffuseColor.rgb *= mix(0.55, 1.16, smoothstep(-0.9, 0.95, vShade));',
      );
    // Blades are lit like the turf they grow from, whichever way they face.
    if (grass) {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n normal = normalize(vNormal);',
      );
    }
  };
  return m;
}

function grassTuft(blades: number, seed: number): THREE.BufferGeometry {
  const r = mulberry(seed);
  const pos: number[] = [];
  const nrm: number[] = [];
  for (let b = 0; b < blades; b++) {
    const a = r() * TAU;
    const bx = Math.cos(a) * r() * 0.22;
    const bz = Math.sin(a) * r() * 0.22;
    const h = 0.42 + r() * 0.4;
    const w = 0.065 + r() * 0.03;
    const lean = 0.1 + r() * 0.25;
    const la = r() * TAU;
    const dx = Math.cos(la);
    const dz = Math.sin(la);
    const pt = (t: number, s: number): [number, number, number] => [
      bx + dx * lean * t * t - dz * w * s * (1 - t * 0.8),
      h * t,
      bz + dz * lean * t * t + dx * w * s * (1 - t * 0.8),
    ];
    for (const [t0, t1] of [
      [0, 0.5],
      [0.5, 1],
    ] as const) {
      const a0 = pt(t0, -1);
      const b0 = pt(t0, 1);
      const a1 = pt(t1, -1);
      const b1 = pt(t1, 1);
      pos.push(...a0, ...b0, ...a1, ...b0, ...b1, ...a1);
      for (let i = 0; i < 6; i++) nrm.push(0, 1, 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return g;
}

/** A pond: an oval of still water, with its rocks, reeds and pads. */
export interface Pond {
  readonly x: number;
  readonly z: number;
  readonly rx: number;
  readonly rz: number;
}

export class Nature {
  private readonly leaves: THREE.MeshStandardMaterial;
  private readonly clumps: Batch;
  private readonly airy: Batch;
  private readonly shrub: Batch;
  private readonly boughs: Batch;
  private readonly cores: Batch;
  private readonly litter: Batch;
  private readonly cones: Batch;
  private readonly trunks: Batch;
  private readonly birchTrunks: Batch;
  private readonly limbs: Batch;
  private readonly rocks: Batch;
  private readonly grass: Batch;
  private readonly p0 = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();

  constructor(
    private readonly k: Kit,
    private readonly ground: Ground,
  ) {
    this.leaves = leafMaterial(k, { sway: 0.03, flutter: 0.04 });
    this.clumps = new Batch(leafClump(31, 150, 0.4), this.leaves);
    this.airy = new Batch(leafClump(47, 105, 0.32, 0.8), this.leaves);
    this.shrub = new Batch(leafClump(59, 68, 0.48), this.leaves);
    this.boughs = new Batch(
      firTier(71, 185),
      leafMaterial(k, { sway: 0.015, flutter: 0.02, tips: 0.26 }),
    );
    this.cores = new Batch(lumpy(2, 0.14, 12), foliage(k, 0.02, false));
    this.litter = new Batch(
      fallenLeaf(),
      k.own(new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide })),
      false,
    );
    this.cones = new Batch(firCone(), foliage(k, 0.02, false));
    const trunkGeo = trunkGeometry(8);
    this.trunks = new Batch(
      trunkGeo,
      k.own(new THREE.MeshStandardMaterial({ roughness: 0.92, map: barkTexture(k, false) })),
    );
    this.birchTrunks = new Batch(
      trunkGeo,
      k.own(new THREE.MeshStandardMaterial({ roughness: 0.7, map: barkTexture(k, true) })),
    );
    this.limbs = new Batch(
      new THREE.CylinderGeometry(0.55, 1, 1, 7).translate(0, 0.5, 0),
      k.own(new THREE.MeshStandardMaterial({ roughness: 0.92 })),
    );
    this.rocks = new Batch(
      lumpy(1, 0.28, 3, true),
      k.own(new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true })),
    );
    this.grass = new Batch(grassTuft(7, 21), foliage(k, 0.12, true), false);
  }

  private jitter(hex: number, dh = 0.03, ds = 0.08, dl = 0.07): THREE.Color {
    const { k } = this;
    return new THREE.Color(hex).offsetHSL(k.rr(-dh, dh), k.rr(-ds, ds), k.rr(-dl, dl));
  }

  private canopy(
    x: number,
    y: number,
    z: number,
    r: number,
    squash: number,
    color: THREE.Color,
    batch = this.clumps,
    core = 0.7,
  ): void {
    const { k } = this;
    batch.add(x, y, z, r, r * squash, r, color, 0, k.rand() * TAU, 0);
    this.cores.add(
      x,
      y,
      z,
      r * core,
      r * squash * core * 0.97,
      r * core,
      color.clone().multiplyScalar(0.68),
      k.rand() * 6,
      k.rand() * 6,
      k.rand() * 6,
    );
  }

  private scatterLitter(
    x: number,
    z: number,
    radius: number,
    count: number,
    color: THREE.Color,
  ): void {
    const { k } = this;
    for (let i = 0; i < count; i++) {
      const a = k.rand() * TAU;
      const d = Math.sqrt(k.rand()) * radius;
      const lx = x + Math.cos(a) * d;
      const lz = z + Math.sin(a) * d;
      const sz = k.rr(0.2, 0.32);
      this.litter.add(
        lx,
        this.ground.y(lx, lz) + k.rr(0.03, 0.07),
        lz,
        sz,
        sz,
        sz,
        color.clone().offsetHSL(0, 0, k.rr(-0.06, 0.06)),
        k.rr(-0.3, 0.3),
        k.rand() * TAU,
        k.rr(-0.3, 0.3),
      );
    }
  }

  /** Limbs fan out from the top of the trunk, each carrying a clump of leaves at its end. */
  private crown(
    x: number,
    y: number,
    z: number,
    s: number,
    count: number,
    reach: number,
    lift: readonly [number, number],
    size: readonly [number, number],
    base: THREE.Color,
    bark: THREE.ColorRepresentation,
    batch = this.clumps,
    core = 0.7,
  ): void {
    const { k, dir } = this;
    const a0 = k.rand() * TAU;
    for (let i = 0; i < count; i++) {
      const a = a0 + (i / count) * TAU + k.rr(-0.35, 0.35);
      const el = k.rr(lift[0], lift[1]);
      dir.set(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
      const len = reach * k.rr(0.85, 1.15);
      this.p0.set(x, y, z);
      this.limbs.addAlong(this.p0, dir, 0.1 * s, len, 0.1 * s, bark);
      const r = s * k.rr(size[0], size[1]);
      const tint = base
        .clone()
        .offsetHSL(k.rr(-0.02, 0.02), k.rr(-0.04, 0.03), k.rr(-0.05, 0.04) + (el - 0.6) * 0.04);
      this.canopy(
        x + dir.x * len,
        y + dir.y * len + r * 0.25,
        z + dir.z * len,
        r,
        0.88,
        tint,
        batch,
        core,
      );
    }
  }

  /** A broadleaf tree, tall and narrow or broad and spreading, or a birch. */
  tree(x: number, z: number, s: number, birch = false): void {
    const { k } = this;
    const y = this.ground.y(x, z);
    const base = new THREE.Color(birch ? night.birchLeaves : k.pick(night.leaves));
    if (!birch) this.scatterLitter(x, z, 1.9 * s, 7, base.clone().multiplyScalar(0.8));
    const tilt = [k.rr(-0.05, 0.05), k.rand() * TAU, k.rr(-0.05, 0.05)] as const;
    if (birch) {
      // A slender pale stem, steep limbs, and small airy sprays of pale leaves.
      const th = 2.9 * s;
      const bark = night.birchBark;
      this.birchTrunks.add(x, y - 0.05, z, 0.17 * s, th, 0.17 * s, bark, ...tilt);
      this.crown(
        x,
        y + th * 0.62,
        z,
        s,
        3,
        1.0 * s,
        [0.55, 1.0],
        [0.6, 0.76],
        base,
        bark,
        this.airy,
        0.52,
      );
      this.crown(
        x,
        y + th * 0.9,
        z,
        s,
        3,
        0.8 * s,
        [0.2, 0.7],
        [0.56, 0.7],
        base,
        bark,
        this.airy,
        0.52,
      );
      this.canopy(
        x,
        y + th + 0.45 * s,
        z,
        0.78 * s,
        1.05,
        base.clone().offsetHSL(0, 0, 0.04),
        this.airy,
        0.52,
      );
    } else if (k.rand() < 0.3) {
      // A tall, narrow tree: clumps stacked up a straight leader.
      const bark = this.jitter(night.bark, 0.01, 0.03, 0.04);
      const th = 2.2 * s;
      this.trunks.add(x, y - 0.05, z, 0.26 * s, th + 1.6 * s, 0.26 * s, bark, ...tilt);
      this.crown(x, y + th * 0.75, z, s, 4, 0.8 * s, [0.1, 0.45], [0.74, 0.92], base, bark);
      this.crown(x, y + th + 0.7 * s, z, s, 3, 0.62 * s, [0.3, 0.7], [0.66, 0.82], base, bark);
      this.canopy(x, y + th + 2.05 * s, z, 0.86 * s, 1.25, base.clone().offsetHSL(0, 0, 0.04));
    } else {
      // A broad spreading crown, wider than it is tall.
      const bark = this.jitter(night.bark, 0.01, 0.03, 0.04);
      const th = 1.75 * s;
      this.trunks.add(x, y - 0.05, z, 0.32 * s, th + 0.5 * s, 0.32 * s, bark, ...tilt);
      this.crown(x, y + th * 0.82, z, s, 5, 1.32 * s, [0.25, 0.6], [0.86, 1.06], base, bark);
      this.crown(x, y + th, z, s, 3, 1.0 * s, [0.8, 1.15], [0.8, 0.98], base, bark);
      this.canopy(x, y + th + 1.45 * s, z, 1.12 * s, 0.86, base.clone().offsetHSL(0, 0, 0.04));
      // A heart of foliage that fuses the limbs' clumps into one crown.
      this.canopy(x, y + th + 0.75 * s, z, 1.3 * s, 0.7, base.clone().offsetHSL(0, 0, -0.03));
    }
    this.ground.block(x, z, 0.75 * s);
  }

  /** A fir: a trunk under six tiers of drooping boughs. */
  pine(x: number, z: number, s: number): void {
    const { k } = this;
    const y = this.ground.y(x, z);
    const hex = k.pick(night.firs);
    this.trunks.add(
      x,
      y - 0.05,
      z,
      0.21 * s,
      1.5 * s,
      0.21 * s,
      this.jitter(night.bark, 0.01, 0.03, 0.04),
      0,
      k.rand() * TAU,
      0,
    );
    const tiers = 6;
    for (let i = 0; i < tiers; i++) {
      const u = i / (tiers - 1);
      const r = (1.26 - u * 0.92) * s;
      const h = (1.2 - u * 0.25) * s;
      const yy = y + (0.62 + i * 0.56) * s;
      const col = new THREE.Color(hex).offsetHSL(
        k.rr(-0.01, 0.01),
        0,
        u * 0.05 + k.rr(-0.02, 0.02),
      );
      this.boughs.add(x, yy, z, r, h, r, col, 0, k.rand() * 6, 0);
      this.cones.add(
        x,
        yy + h * 0.03,
        z,
        r * 0.84,
        h * 0.92,
        r * 0.84,
        col.clone().multiplyScalar(0.72),
        0,
        k.rand() * 6,
        0,
      );
    }
    this.ground.block(x, z, 0.7 * s);
  }

  /** A bush of three or four clumps. */
  bush(x: number, z: number, s: number): void {
    const { k } = this;
    const y = this.ground.y(x, z);
    const base = new THREE.Color(k.pick(night.leaves));
    const n = 3 + Math.floor(k.rand() * 2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + k.rand();
      const r = s * k.rr(0.42, 0.62);
      const d = i === 0 ? 0 : s * 0.42;
      this.canopy(
        x + Math.cos(a) * d,
        y + r * 0.62,
        z + Math.sin(a) * d,
        r,
        0.82,
        base.clone().offsetHSL(k.rr(-0.02, 0.02), 0, k.rr(-0.04, 0.05)),
        this.shrub,
      );
    }
    this.ground.block(x, z, 0.5 * s);
  }

  rock(x: number, z: number, s: number): void {
    const { k } = this;
    this.rocks.add(
      x,
      this.ground.y(x, z) + s * 0.3,
      z,
      s,
      s * k.rr(0.55, 0.8),
      s * k.rr(0.7, 1.1),
      this.jitter(night.rock, 0.01, 0.02, 0.06),
      k.rand(),
      k.rand() * 6,
      k.rand(),
    );
  }

  /** Grass tufts over the board, crowding right up against everything but buildings. */
  grassOver(count: number): void {
    const { k, ground } = this;
    for (let i = 0, made = 0; i < count * 8 && made < count; i++) {
      const x = k.rr(-ground.w / 2, ground.w / 2);
      const z = k.rr(-ground.d / 2, ground.d / 2);
      if (!ground.onBoard(x, z, 0.35) || !ground.free(x, z, -0.25)) continue;
      const s = k.rr(0.55, 1.15);
      this.grass.add(
        x,
        ground.y(x, z),
        z,
        s,
        s * k.rr(0.7, 1.25),
        s,
        this.jitter(k.pick(night.grassTufts), 0.01, 0.03, 0.04),
        0,
        k.rand() * TAU,
        0,
      );
      made++;
    }
  }

  /** A pond, with stones round it, reeds, pads and ripples. */
  pond(root: THREE.Group, p: Pond): void {
    const { k, ground } = this;
    ground.patch(p.x, p.z, p.rx + 1.0, p.rz + 1.0, night.turfDark, 0.7);
    ground.patch(p.x, p.z, p.rx + 0.45, p.rz + 0.45, night.path, 1);
    ground.block(p.x - 0.7, p.z, Math.max(p.rx, p.rz) * 0.85);
    ground.block(p.x + 0.7, p.z, Math.max(p.rx, p.rz) * 0.85);
    const water = new THREE.Mesh(
      new THREE.CircleGeometry(1, 56),
      k.own(
        new THREE.MeshPhysicalMaterial({
          color: night.water,
          roughness: 0.05,
          metalness: 0.1,
          clearcoat: 1,
          clearcoatRoughness: 0.05,
          envMapIntensity: 1.6,
        }),
      ),
    );
    water.rotation.x = -Math.PI / 2;
    water.scale.set(p.rx, p.rz, 1);
    water.position.set(p.x, 0.075, p.z);
    water.receiveShadow = true;
    water.userData.keep = true;
    root.add(water);
    const bed = cyl(1, 1, 0.05, k.mat(night.path, { rough: 1 }), 48);
    bed.scale.set(p.rx + 0.14, 1, p.rz + 0.14);
    root.add(at(bed, p.x, 0.012, p.z));
    // Rings spreading where something stirs the water.
    const rippleMat = k.own(
      new THREE.MeshBasicMaterial({
        color: night.skyLight,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
      }),
    );
    const ripples = Array.from({ length: 3 }, (_, i) => {
      const m = k.own(rippleMat.clone());
      const ring = dyn(new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 40), m));
      ring.rotation.x = -Math.PI / 2;
      root.add(ring);
      return { ring, m, ph: i / 3, x: p.x, z: p.z };
    });
    k.ticks.push((_, t) => {
      for (const r of ripples) {
        const u = (t * 0.18 + r.ph) % 1;
        const cycle = Math.floor(t * 0.18 + r.ph);
        // Where each ring starts comes from its cycle, so a paused board is the same each time.
        const rand = mulberry(cycle * 7 + Math.round(r.ph * 3));
        r.x = p.x + (rand() * 2 - 1) * p.rx * 0.5;
        r.z = p.z + (rand() * 2 - 1) * p.rz * 0.5;
        r.ring.position.set(r.x, 0.085, r.z);
        r.ring.scale.setScalar(0.15 + u * 0.75);
        r.m.opacity = 0.35 * (1 - u) * Math.min(1, u * 8);
      }
    });
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * TAU + k.rr(-0.1, 0.1);
      this.rock(
        p.x + Math.cos(a) * (p.rx + 0.2),
        p.z + Math.sin(a) * (p.rz + 0.2),
        k.rr(0.2, 0.38),
      );
    }
    const stem = k.mat(scale(night.leaves[0], 0.9), { rough: 0.9 });
    const head = k.mat(night.timber, { rough: 1 });
    for (let i = 0; i < 16; i++) {
      const a = k.rr(2.2, 5.2);
      const x = p.x + Math.cos(a) * (p.rx - 0.15);
      const z = p.z + Math.sin(a) * (p.rz - 0.15);
      const h = k.rr(0.8, 1.4);
      root.add(at(cyl(0.025, 0.035, h, stem, 5), x, h / 2, z, k.rr(-0.1, 0.1), 0, k.rr(-0.1, 0.1)));
      root.add(at(cyl(0.06, 0.06, 0.26, head, 6), x, h, z));
    }
    const pad = k.mat(night.leaves[1], { rough: 0.5 });
    for (let i = 0; i < 7; i++) {
      const a = k.rand() * TAU;
      const d = k.rr(0.2, 0.75);
      const r = k.rr(0.18, 0.3);
      root.add(
        at(
          cyl(r, r, 0.03, pad, 12),
          p.x + Math.cos(a) * p.rx * d,
          0.09,
          p.z + Math.sin(a) * p.rz * d,
        ),
      );
    }
  }

  /** How many trees, bushes and tufts the board has, for its triangle budget. */
  counts(): Record<string, number> {
    return { clumps: this.clumps.count, boughs: this.boughs.count, grass: this.grass.count };
  }

  /** Adds every batch to `root`. */
  build(root: THREE.Group): void {
    for (const b of [
      this.clumps,
      this.litter,
      this.airy,
      this.shrub,
      this.boughs,
      this.cores,
      this.limbs,
      this.birchTrunks,
      this.cones,
      this.trunks,
      this.rocks,
      this.grass,
    ]) {
      b.build(root);
    }
  }
}

/** A fir's dark core: a cone with its skirt drooped outward, for a chunky silhouette. */
function firCone(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(1, 1, 10, 3);
  const p = g.getAttribute('position');
  const r = mulberry(5);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const k = y < -0.45 ? 1.0 : 1 + (0.5 - y) * 0.12;
    p.setXYZ(
      i,
      p.getX(i) * k + (r() - 0.5) * 0.04,
      y + (y < -0.45 ? -0.04 : 0),
      p.getZ(i) * k + (r() - 0.5) * 0.04,
    );
  }
  g.translate(0, 0.5, 0);
  g.computeVertexNormals();
  return g;
}
