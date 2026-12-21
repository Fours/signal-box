// What a board is built with, from Little Railway's util.ts (decision 0027): a seeded stream, the
// board's materials and canvas textures, its geometry shorthands, the bake that merges static
// meshes, and the things that tick. Little Railway kept these in module globals; here each board
// has a kit of its own, which disposes everything it made when the board is dropped, so building
// and dropping boards leaves nothing behind on the GPU.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { css, grey, ink, light } from './palette.ts';

export const TAU = Math.PI * 2;
export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/** A seeded stream in [0, 1): Mulberry32, as Little Railway's. */
export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How much the scene draws: `low` is for software WebGL, as on CI, and never timed. */
export type Quality = 'full' | 'low';

/** Called each frame with the frame's step and the scene's own ambient time, in seconds. */
export type Tick = (dt: number, time: number) => void;

export interface MatOpts {
  readonly rough?: number;
  readonly metal?: number;
  readonly emissive?: number;
  readonly emissiveIntensity?: number;
  readonly clearcoat?: number;
  readonly map?: THREE.Texture;
  readonly side?: THREE.Side;
  readonly flat?: boolean;
  readonly env?: number;
}

interface Disposable {
  dispose(): void;
}

export class Kit {
  readonly rand: () => number;
  readonly ticks: Tick[] = [];
  /** The ambient time every swaying material reads, set by the scene each frame. */
  readonly wind = { value: 0 };
  private readonly mats = new Map<string, THREE.MeshStandardMaterial>();
  private readonly owned: Disposable[] = [];

  constructor(
    seed: number,
    readonly quality: Quality,
  ) {
    this.rand = mulberry(seed);
  }

  rr(a: number, b: number): number {
    return a + (b - a) * this.rand();
  }

  pick<T>(list: readonly T[]): T {
    const item = list[Math.floor(this.rand() * list.length)];
    if (item === undefined) throw new Error('Nothing to pick from');
    return item;
  }

  /** Something the board made that isn't in its scene graph, disposed with the board. */
  own<T extends Disposable>(thing: T): T {
    this.owned.push(thing);
    return thing;
  }

  canvasTexture(
    w: number,
    h: number,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
    opts: { readonly repeat?: readonly [number, number]; readonly srgb?: boolean } = {},
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('No 2D canvas for a texture');
    draw(ctx, w, h);
    const t = this.own(new THREE.CanvasTexture(canvas));
    t.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (opts.repeat !== undefined) t.repeat.set(opts.repeat[0], opts.repeat[1]);
    t.anisotropy = 8;
    return t;
  }

  /** Near-white detail textures, tinted by their material's colour. */
  readonly tex = {
    planks: (rx: number, ry: number) =>
      this.canvasTexture(
        256,
        256,
        (g, w, h) => {
          g.fillStyle = css(grey(0.96));
          g.fillRect(0, 0, w, h);
          const rows = 4;
          for (let i = 0; i < rows; i++) {
            const y = (i * h) / rows;
            g.fillStyle = css(ink, 0.03 + this.rand() * 0.07);
            g.fillRect(0, y, w, h / rows);
            for (let k = 0; k < 14; k++) {
              g.strokeStyle = css(ink, 0.03 + this.rand() * 0.06);
              g.lineWidth = 1 + this.rand() * 2;
              const yy = y + this.rand() * (h / rows);
              g.beginPath();
              g.moveTo(0, yy);
              g.bezierCurveTo(w * 0.3, yy + this.rr(-3, 3), w * 0.6, yy + this.rr(-3, 3), w, yy);
              g.stroke();
            }
            g.fillStyle = css(ink, 0.38);
            g.fillRect(0, y, w, 5);
            g.fillStyle = css(light, 0.35);
            g.fillRect(0, y + 5, w, 3);
          }
        },
        { repeat: [rx, ry] },
      ),
    shingles: (rx: number, ry: number) =>
      this.canvasTexture(
        256,
        256,
        (g, w, h) => {
          g.fillStyle = css(grey(0.92));
          g.fillRect(0, 0, w, h);
          const rows = 4;
          const cols = 4;
          const rh = h / rows;
          const cw = w / cols;
          for (let r = 0; r < rows; r++) {
            for (let c = -1; c <= cols; c++) {
              const x = c * cw + (r % 2 === 1 ? cw / 2 : 0);
              const y = r * rh;
              g.fillStyle = css(grey(0.84 + this.rand() * 0.16));
              g.beginPath();
              g.moveTo(x + 2, y);
              g.lineTo(x + cw - 2, y);
              g.lineTo(x + cw - 2, y + rh * 0.55);
              g.quadraticCurveTo(x + cw / 2, y + rh * 1.25, x + 2, y + rh * 0.55);
              g.closePath();
              g.fill();
              g.strokeStyle = css(ink, 0.35);
              g.lineWidth = 4;
              g.stroke();
            }
            const grad = g.createLinearGradient(0, r * rh, 0, r * rh + rh * 0.45);
            grad.addColorStop(0, css(ink, 0.4));
            grad.addColorStop(1, css(ink, 0));
            g.fillStyle = grad;
            g.fillRect(0, r * rh, w, rh * 0.45);
          }
        },
        { repeat: [rx, ry] },
      ),
    bricks: (rx: number, ry: number) =>
      this.canvasTexture(
        256,
        256,
        (g, w, h) => {
          g.fillStyle = css(grey(0.72));
          g.fillRect(0, 0, w, h);
          const rows = 6;
          const cols = 3;
          for (let r = 0; r < rows; r++)
            for (let c = -1; c <= cols; c++) {
              g.fillStyle = css(grey(0.8 + this.rand() * 0.2));
              const x = (c + (r % 2 === 1 ? 0.5 : 0)) * (w / cols);
              g.beginPath();
              g.roundRect(x + 4, (r * h) / rows + 4, w / cols - 8, h / rows - 8, 8);
              g.fill();
            }
        },
        { repeat: [rx, ry] },
      ),
    gravel: (rx: number, ry: number) =>
      this.canvasTexture(
        256,
        256,
        (g, w, h) => {
          g.fillStyle = css(grey(0.85));
          g.fillRect(0, 0, w, h);
          for (let i = 0; i < 1400; i++) {
            g.fillStyle = css(grey(0.58 + this.rand() * 0.42));
            g.beginPath();
            const rx2 = this.rr(3, 8);
            const ry2 = this.rr(2, 6);
            g.ellipse(this.rand() * w, this.rand() * h, rx2, ry2, this.rand() * 3, 0, TAU);
            g.fill();
          }
        },
        { repeat: [rx, ry] },
      ),
    wood: (rx: number, ry: number) =>
      this.canvasTexture(
        512,
        512,
        (g, w, h) => {
          g.fillStyle = css(grey(0.94));
          g.fillRect(0, 0, w, h);
          for (let i = 0; i < 260; i++) {
            g.strokeStyle = css(ink, 0.03 + this.rand() * 0.08);
            g.lineWidth = 1 + this.rand() * 3;
            const y = this.rand() * h;
            g.beginPath();
            g.moveTo(0, y);
            g.bezierCurveTo(w * 0.33, y + this.rr(-8, 8), w * 0.66, y + this.rr(-8, 8), w, y);
            g.stroke();
          }
        },
        { repeat: [rx, ry] },
      ),
  };

  /** A material, shared by every mesh that asks for the same one, so baking merges them. */
  mat(color: number, o: MatOpts = {}): THREE.MeshStandardMaterial {
    const key = [
      color,
      o.rough,
      o.metal,
      o.emissive,
      o.emissiveIntensity,
      o.clearcoat,
      o.map?.uuid,
      o.side,
      o.flat,
      o.env,
    ].join('|');
    const hit = this.mats.get(key);
    if (hit !== undefined) return hit;
    const params: THREE.MeshPhysicalMaterialParameters = {
      color,
      roughness: o.rough ?? 0.72,
      metalness: o.metal ?? 0,
      map: o.map ?? null,
      side: o.side ?? THREE.FrontSide,
      flatShading: o.flat ?? false,
      envMapIntensity: o.env ?? 0.55,
    };
    if (o.emissive !== undefined) {
      params.emissive = o.emissive;
      params.emissiveIntensity = o.emissiveIntensity ?? 1;
    }
    const m =
      o.clearcoat !== undefined && o.clearcoat > 0
        ? new THREE.MeshPhysicalMaterial({
            ...params,
            clearcoat: o.clearcoat,
            clearcoatRoughness: 0.3,
          })
        : new THREE.MeshStandardMaterial(params);
    this.mats.set(key, this.own(m));
    return m;
  }

  /** Painted wood and metal: a little glossy, as a model's paint is. */
  paint(color: number): THREE.MeshStandardMaterial {
    return this.mat(color, { rough: 0.45, clearcoat: 0.5, env: 0.6 });
  }

  /** Disposes every geometry and material under `root`, and everything the kit made. */
  dispose(root: THREE.Object3D): void {
    const done = new Set<Disposable>();
    const free = (thing: Disposable) => {
      if (done.has(thing)) return;
      done.add(thing);
      thing.dispose();
    };
    root.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line) {
        const { geometry, material } = o as THREE.Mesh;
        free(geometry);
        for (const m of Array.isArray(material) ? material : [material]) {
          for (const value of Object.values(m)) if (value instanceof THREE.Texture) free(value);
          if (m instanceof THREE.ShaderMaterial) {
            for (const u of Object.values(m.uniforms)) {
              if (u.value instanceof THREE.Texture) free(u.value);
            }
          }
          free(m);
        }
      }
      if (o instanceof THREE.InstancedMesh) free(o);
      if (o instanceof THREE.Light) free(o);
    });
    for (const thing of this.owned) free(thing);
    this.owned.length = 0;
    this.mats.clear();
    this.ticks.length = 0;
  }
}

// ---------- mesh helpers ----------

function shadowed<T extends THREE.Mesh>(m: T): T {
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function box(w: number, h: number, d: number, m: THREE.Material, r = 0.06): THREE.Mesh {
  const rad = Math.min(r, Math.min(w, h, d) * 0.49);
  return shadowed(new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, rad), m));
}

export function cyl(rt: number, rb: number, h: number, m: THREE.Material, seg = 20): THREE.Mesh {
  return shadowed(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m));
}

export function sph(r: number, m: THREE.Material, ws = 20, hs = 14): THREE.Mesh {
  return shadowed(new THREE.Mesh(new THREE.SphereGeometry(r, ws, hs), m));
}

export function cone(r: number, h: number, m: THREE.Material, seg = 16): THREE.Mesh {
  return shadowed(new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), m));
}

export function mesh(g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh {
  return shadowed(new THREE.Mesh(g, m));
}

/** Capsule-ish blob: a sphere stretched per axis. */
export function blob(rx: number, ry: number, rz: number, m: THREE.Material): THREE.Mesh {
  const s = sph(1, m, 20, 14);
  s.scale.set(rx, ry, rz);
  return s;
}

export function at<T extends THREE.Object3D>(
  o: T,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): T {
  o.position.set(x, y, z);
  o.rotation.set(rx, ry, rz);
  return o;
}

export function grp(...children: THREE.Object3D[]): THREE.Group {
  const g = new THREE.Group();
  if (children.length > 0) g.add(...children);
  return g;
}

/** Marks a subtree as animated, so `bake` leaves it alone. */
export function dyn<T extends THREE.Object3D>(o: T): T {
  o.userData.dynamic = true;
  return o;
}

/** Extruded 2D outline (x, y) with depth along z, centred on z. */
export function prism(
  points: readonly (readonly [number, number])[],
  depth: number,
  m: THREE.Material,
  bevel = 0,
): THREE.Mesh {
  const s = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
  });
  g.translate(0, 0, -depth / 2);
  return mesh(g, m);
}

/** A lumpy icosphere: canopies' cores, rocks and clouds. */
export function lumpy(
  detail: number,
  amount: number,
  seed: number,
  flat = false,
): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  const r = mulberry(seed);
  const dirs = Array.from({ length: 7 }, () =>
    new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
  );
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let n = 0;
    dirs.forEach((d, k) => {
      n += Math.sin(v.dot(d) * (3 + k * 0.9) + k) / dirs.length;
    });
    v.multiplyScalar(1 + n * amount);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  if (flat) g.computeVertexNormals();
  else {
    // The icosahedron isn't indexed: smooth normals come from the near-spherical position.
    const nrm = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).normalize();
      nrm.setXYZ(i, v.x, v.y, v.z);
    }
  }
  return g;
}

// ---------- baking ----------

/**
 * Merges every static mesh under `root` into one mesh per material, cutting draw calls from
 * thousands to dozens. Subtrees marked with `dyn()`, instanced meshes, and meshes marked
 * `userData.keep` are left in place.
 */
export function bake(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map<
    THREE.Material,
    { geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }
  >();
  const remove: THREE.Mesh[] = [];

  const visit = (o: THREE.Object3D) => {
    if (o !== root && o.userData.dynamic === true) return;
    if (
      o instanceof THREE.Mesh &&
      !(o instanceof THREE.InstancedMesh) &&
      !Array.isArray(o.material) &&
      o.userData.keep !== true
    ) {
      const source = o.geometry as THREE.BufferGeometry;
      let g = source.index === null ? source.clone() : source.toNonIndexed();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      if (o.matrixWorld.determinant() < 0) {
        // A mirrored transform: flip the winding.
        const p = g.getAttribute('position');
        const idx: number[] = [];
        for (let i = 0; i < p.count; i += 3) idx.push(i, i + 2, i + 1);
        g.setIndex(idx);
        const flipped = g.toNonIndexed();
        g.dispose();
        g = flipped;
      }
      const clean = new THREE.BufferGeometry();
      clean.setAttribute('position', g.getAttribute('position'));
      clean.setAttribute('normal', g.getAttribute('normal'));
      const uv = g.hasAttribute('uv')
        ? g.getAttribute('uv')
        : new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2);
      clean.setAttribute('uv', uv);
      const material = o.material as THREE.Material;
      let b = buckets.get(material);
      if (b === undefined) {
        b = { geos: [], cast: o.castShadow, receive: o.receiveShadow };
        buckets.set(material, b);
      }
      b.geos.push(clean);
      remove.push(o as THREE.Mesh);
    }
    for (const c of [...o.children]) visit(c);
  };
  visit(root);

  for (const m of remove) {
    m.geometry.dispose();
    // Keep any children attached to the scene graph.
    if (m.children.length === 0) m.removeFromParent();
    else m.geometry = new THREE.BufferGeometry();
  }
  for (const [material, b] of buckets) {
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    const out = new THREE.Mesh(merged, material);
    out.castShadow = b.cast;
    out.receiveShadow = b.receive;
    root.add(out);
  }
}

/** Collapses an animated part into one mesh per material, then marks it as animated. */
export function frozen<T extends THREE.Object3D>(o: T): T {
  bake(o);
  return dyn(o);
}
