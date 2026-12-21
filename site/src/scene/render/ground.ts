// A board's ground, from Little Railway's world.ts, nature.ts and tracks.ts (decision 0027): its
// rounded top painted as one texture, so scenery can paint paths, fields and worn patches exactly
// where it stands; its hills; its plinth; the table it stands on; and the bookkeeping that keeps
// one thing from being placed on another. Little Railway kept these in module globals, for its one
// table; here each board has its own, of any size.
import * as THREE from 'three';
import { mesh, TAU, type Kit } from './kit.ts';
import { css, grey, ink, light, mix, night, scale } from './palette.ts';

type Painter = (
  g: CanvasRenderingContext2D,
  X: (x: number) => number,
  Z: (z: number) => number,
  px: number,
) => void;

export interface Hill {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly h: number;
}

/** The board's corner radius, in units, as Little Railway's table's. */
const CORNER = 3.6;

/** The size of the grid the track's points are kept in, in units. */
const TRACK_CELL = 2;
const cellKey = (x: number, z: number) =>
  `${String(Math.floor(x / TRACK_CELL))},${String(Math.floor(z / TRACK_CELL))}`;

export class Ground {
  readonly hills: Hill[] = [];
  private readonly blockers: { x: number; z: number; r: number }[] = [];
  private readonly painters: Painter[] = [];
  /** The track's points, by grid cell, each kept clear of scenery by `kept`. */
  private readonly track = new Map<string, [number, number][]>();
  private kept = 0;

  constructor(
    readonly w: number,
    readonly d: number,
  ) {}

  /** The ground's height at a point: the board is flat but for its hills. */
  y(x: number, z: number): number {
    let y = 0;
    for (const h of this.hills) {
      const d = Math.hypot(x - h.x, z - h.z) / h.r;
      if (d < 1) y = Math.max(y, h.h * (1 - d * d) ** 2);
    }
    return y;
  }

  /** Keeps anything else from being placed within `r` of a point. */
  block(x: number, z: number, r: number): void {
    this.blockers.push({ x, z, r });
  }

  /**
   * Keeps scenery `r` clear of the track through `points`: thousands of them, so they're kept by
   * grid cell, not with the other blockers, which `free` reads one by one.
   */
  keepClear(points: readonly (readonly [number, number])[], r: number): void {
    this.kept = Math.max(this.kept, r);
    for (const [x, z] of points) {
      const key = cellKey(x, z);
      const cell = this.track.get(key);
      if (cell === undefined) this.track.set(key, [[x, z]]);
      else cell.push([x, z]);
    }
  }

  /** How near the track comes to a point, out to `within`, or Infinity if it's no nearer. */
  nearTrack(x: number, z: number, within: number): number {
    let near = Infinity;
    const reach = Math.ceil(within / TRACK_CELL);
    const cx = Math.floor(x / TRACK_CELL);
    const cz = Math.floor(z / TRACK_CELL);
    for (let i = -reach; i <= reach; i++) {
      for (let j = -reach; j <= reach; j++) {
        for (const [px, pz] of this.track.get(`${String(cx + i)},${String(cz + j)}`) ?? []) {
          near = Math.min(near, Math.hypot(px - x, pz - z));
        }
      }
    }
    return near <= within ? near : Infinity;
  }

  /** Whether a point is on the board's rounded top, inset by `m`. */
  onBoard(x: number, z: number, m = 0.6): boolean {
    const hw = this.w / 2 - m;
    const hd = this.d / 2 - m;
    const dx = Math.max(0, Math.abs(x) - (hw - CORNER));
    const dz = Math.max(0, Math.abs(z) - (hd - CORNER));
    return Math.abs(x) < hw && Math.abs(z) < hd && dx * dx + dz * dz < CORNER * CORNER;
  }

  /** Whether something of radius `r` fits at a point, on the board and clear of the rest. */
  free(x: number, z: number, r: number): boolean {
    if (!this.onBoard(x, z, r * 0.5 + 0.5)) return false;
    if (this.kept > 0 && this.nearTrack(x, z, this.kept + r) < this.kept + r) return false;
    for (const b of this.blockers) if (Math.hypot(x - b.x, z - b.z) < b.r + r) return false;
    return true;
  }

  /** A soft oval of colour painted on the ground. */
  patch(x: number, z: number, rx: number, rz: number, color: number, alpha = 0.8, rot = 0): void {
    this.painters.push((g, X, Z, px) => {
      g.save();
      g.translate(X(x), Z(z));
      g.rotate(rot);
      g.scale(rx * px, rz * px);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      grad.addColorStop(0, css(color));
      grad.addColorStop(0.72, css(color));
      grad.addColorStop(1, css(color, 0));
      g.globalAlpha = alpha;
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 1, 0, TAU);
      g.fill();
      g.restore();
    });
  }

  /** A worn path through points on the ground. */
  path(points: readonly (readonly [number, number])[], width: number): void {
    this.painters.push((g, X, Z, px) => {
      g.lineCap = 'round';
      g.lineJoin = 'round';
      const stroke = (w: number, style: string, alpha: number) => {
        g.globalAlpha = alpha;
        g.strokeStyle = style;
        g.lineWidth = w * px;
        g.beginPath();
        let prev: readonly [number, number] | undefined;
        for (const p of points) {
          if (prev === undefined) g.moveTo(X(p[0]), Z(p[1]));
          else
            g.quadraticCurveTo(
              X(prev[0]),
              Z(prev[1]),
              X((prev[0] + p[0]) / 2),
              Z((prev[1] + p[1]) / 2),
            );
          prev = p;
        }
        if (prev !== undefined) g.lineTo(X(prev[0]), Z(prev[1]));
        g.stroke();
      };
      stroke(width + 0.7, css(night.turfDark), 0.35);
      stroke(width + 0.3, css(scale(night.path, 0.85)), 0.6);
      stroke(width, css(night.path), 1);
      stroke(width * 0.5, css(mix(night.path, light, 0.12)), 0.5);
      g.globalAlpha = 1;
    });
  }

  /**
   * A field: a rotated rectangle of furrows, ploughed or under a crop, with a darker margin where
   * its hedge stands. New here: Little Railway had one round patch of wheat.
   */
  field(x: number, z: number, w: number, d: number, rot: number, crop: boolean): void {
    this.painters.push((g, X, Z, px) => {
      g.save();
      g.translate(X(x), Z(z));
      g.rotate(rot);
      const hw = (w / 2) * px;
      const hd = (d / 2) * px;
      g.globalAlpha = 0.9;
      g.fillStyle = css(night.turfDark);
      g.beginPath();
      g.roundRect(-hw - 0.5 * px, -hd - 0.5 * px, 2 * hw + px, 2 * hd + px, 0.8 * px);
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = css(crop ? night.field : night.ploughed);
      g.beginPath();
      g.roundRect(-hw, -hd, 2 * hw, 2 * hd, 0.4 * px);
      g.fill();
      // Furrows along the field's length.
      const step = 0.55 * px;
      for (let y = -hd + step / 2; y < hd; y += step) {
        g.fillStyle = css(crop ? night.fieldLight : ink, crop ? 0.5 : 0.28);
        g.fillRect(-hw + 0.2 * px, y, 2 * hw - 0.4 * px, step * 0.38);
      }
      g.restore();
    });
  }

  /** Builds the ground under `root`: hills, the painted top, its lip, soil, plinth and table. */
  build(k: Kit, root: THREE.Group): void {
    for (const h of this.hills) this.hillMesh(k, root, h);
    const { w, d } = this;
    const top = new THREE.ShapeGeometry(roundedRect(w, d, CORNER), 20);
    const uv = top.getAttribute('uv');
    const pos = top.getAttribute('position');
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (pos.getX(i) + w / 2) / w, 1 - (pos.getY(i) + d / 2) / d);
    }
    top.rotateX(-Math.PI / 2);
    const painted = this.paint(k);
    painted.wrapS = painted.wrapT = THREE.ClampToEdgeWrapping;
    painted.flipY = false;
    const turf = k.own(
      new THREE.MeshStandardMaterial({ map: painted, roughness: 1, envMapIntensity: 0.35 }),
    );
    const ground = new THREE.Mesh(top, turf);
    ground.receiveShadow = true;
    ground.position.y = 0.004;
    ground.userData.keep = true;
    root.add(ground);

    root.add(
      slab(w + 0.16, d + 0.16, CORNER + 0.08, 0.34, 0.1, 0, k.mat(night.turfDark, { rough: 1 })),
    );
    root.add(
      slab(
        w - 0.1,
        d - 0.1,
        CORNER,
        0.75,
        0,
        -0.3,
        k.mat(night.soil, { rough: 1, map: k.tex.gravel(0.08, 0.5) }),
      ),
    );
    root.add(
      slab(
        w + 1.5,
        d + 1.5,
        CORNER + 0.7,
        0.62,
        0.14,
        -1.0,
        k.mat(night.plinth, { rough: 0.45, clearcoat: 0.35, map: k.tex.wood(0.02, 0.2) }),
      ),
    );
    root.add(this.table(k));
  }

  private hillMesh(k: Kit, root: THREE.Group, h: Hill): void {
    const rings = 14;
    const seg = 44;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= rings; i++)
      for (let s = 0; s <= seg; s++) {
        const rad = (i / rings) * h.r;
        const a = (s / seg) * TAU;
        const x = h.x + Math.cos(a) * rad;
        const z = h.z + Math.sin(a) * rad;
        pos.push(x, this.y(x, z) + 0.006, z);
        uv.push(x, z);
      }
    for (let i = 0; i < rings; i++)
      for (let s = 0; s < seg; s++) {
        const a = i * (seg + 1) + s;
        const b = a + seg + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = mesh(g, turfMaterial(k));
    m.castShadow = false;
    m.userData.keep = true;
    root.add(m);
    this.patch(h.x, h.z, h.r * 1.08, h.r * 1.08, night.turf, 0.9);
  }

  /** The board's top, painted: mottled turf, then everything scenery asked for, then a speckle. */
  private paint(k: Kit): THREE.CanvasTexture {
    const most = k.quality === 'low' ? 1024 : 4096;
    const px = Math.min(48, most / Math.max(this.w, this.d));
    const W = Math.round(this.w * px);
    const H = Math.round(this.d * px);
    const area = this.w * this.d;
    return k.canvasTexture(W, H, (g) => {
      const X = (x: number) => (x + this.w / 2) * px;
      const Z = (z: number) => (z + this.d / 2) * px;
      g.fillStyle = css(night.turf);
      g.fillRect(0, 0, W, H);
      const mottle = [
        night.turfLight,
        night.turfDark,
        night.turf,
        mix(night.turf, night.field, 0.4),
      ];
      for (let i = 0; i < area * 1.5; i++) {
        const x = k.rand() * W;
        const y = k.rand() * H;
        const r = k.rr(0.5, 3.2) * px;
        const grad = g.createRadialGradient(x, y, 0, x, y, r);
        const c = k.pick(mottle);
        grad.addColorStop(0, css(c));
        grad.addColorStop(1, css(c, 0));
        g.globalAlpha = k.rr(0.1, 0.32);
        g.fillStyle = grad;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
      g.globalAlpha = 1;
      for (const p of this.painters) p(g, X, Z, px);
      g.globalAlpha = 1;
      // A fine speckle of blades, scaled from Little Railway's 64 pixels a unit.
      const blade = px / 64;
      for (let i = 0; i < W * H * 0.012; i++) {
        g.fillStyle = k.rand() > 0.5 ? css(light, 0.07) : css(ink, 0.14);
        g.fillRect(k.rand() * W, k.rand() * H, k.rr(1.5, 3) * blade, k.rr(3, 8) * blade);
      }
    });
  }

  /** The table the board stands on: dark planks, fading to nothing. */
  private table(k: Kit): THREE.Mesh {
    const tex = k.canvasTexture(
      k.quality === 'low' ? 512 : 2048,
      k.quality === 'low' ? 512 : 2048,
      (g, tw, th) => {
        const rows = 64;
        for (let i = 0; i < rows; i++) {
          const y = (i * th) / rows;
          g.fillStyle = css(scale(night.table, 1 + k.rand() * 0.5));
          g.fillRect(0, y, tw, th / rows + 1);
          for (let s = 0; s < 10; s++) {
            g.strokeStyle = css(ink, 0.08 + k.rand() * 0.14);
            g.lineWidth = 1 + k.rand() * 2;
            const yy = y + k.rand() * (th / rows);
            g.beginPath();
            g.moveTo(0, yy);
            g.bezierCurveTo(tw * 0.3, yy + k.rr(-6, 6), tw * 0.7, yy + k.rr(-6, 6), tw, yy);
            g.stroke();
          }
          g.fillStyle = css(ink, 0.55);
          g.fillRect(0, y, tw, 3);
          const off = k.rand() * tw;
          g.fillRect(off, y, 3, th / rows);
          g.fillRect((off + tw * 0.55) % tw, y, 3, th / rows);
        }
        const grad = g.createRadialGradient(tw / 2, th / 2, tw * 0.1, tw / 2, th / 2, tw * 0.5);
        grad.addColorStop(0, css(ink, 0));
        grad.addColorStop(0.55, css(ink, 0.55));
        grad.addColorStop(1, css(ink, 0.97));
        g.fillStyle = grad;
        g.fillRect(0, 0, tw, th);
      },
    );
    const radius = Math.max(this.w, this.d) * 1.5;
    const table = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 64),
      k.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, envMapIntensity: 0.4 })),
    );
    table.rotation.x = -Math.PI / 2;
    table.position.y = -1.62;
    table.receiveShadow = true;
    table.userData.keep = true;
    return table;
  }
}

/** Little Railway's turf, for hills: mottled, tinted by the material. */
function turfMaterial(k: Kit): THREE.MeshStandardMaterial {
  const map = k.canvasTexture(
    512,
    512,
    (g, w, h) => {
      g.fillStyle = css(grey(1));
      g.fillRect(0, 0, w, h);
      const cols = [grey(0.86), grey(0.74), grey(0.95), grey(0.68)];
      for (let i = 0; i < 500; i++) {
        const x = k.rand() * w;
        const y = k.rand() * h;
        const r = k.rr(14, 60);
        const grad = g.createRadialGradient(x, y, 0, x, y, r);
        const c = k.pick(cols);
        grad.addColorStop(0, css(c));
        grad.addColorStop(1, css(c, 0));
        g.globalAlpha = 0.35;
        g.fillStyle = grad;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    },
    { repeat: [0.14, 0.14] },
  );
  return k.mat(night.turf, { rough: 1, map, env: 0.3 });
}

function roundedRect(w: number, d: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -d / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + d - r);
  s.absarc(x + w - r, y + d - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + d);
  s.absarc(x + r, y + d - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

function slab(
  w: number,
  d: number,
  r: number,
  depth: number,
  bevel: number,
  top: number,
  m: THREE.Material,
): THREE.Mesh {
  const g = new THREE.ExtrudeGeometry(roundedRect(w, d, r), {
    depth: depth - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 4,
    curveSegments: 20,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, top - depth + bevel, 0);
  const o = mesh(g, m);
  o.userData.keep = true;
  return o;
}
