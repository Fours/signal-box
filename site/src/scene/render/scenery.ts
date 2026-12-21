// A board's buildings, from Little Railway's scenery.ts (decision 0027): houses, a barn, a silo, a
// windmill, a chapel, a well, haystacks, a tractor, a scarecrow, benches, lamp posts and fences,
// built in code with no models. Their geometry is Little Railway's; their colours are the panel's
// greys, and their windows are lit dimly from within, the one warm note (decision 0030). The
// chimneys smoke no more, and the tent, the campfire and the water tower are left behind with the
// smoke. The station and the signal box came with the track (milestone 6, T3): the track places
// them, beside a platform the timetable calls at and by an area's points.
import * as THREE from 'three';
import { at, blob, box, cone, cyl, dyn, grp, prism, sph, TAU, type Kit } from './kit.ts';
import type { Ground } from './ground.ts';
import { css, light, night, scale } from './palette.ts';

export interface HouseOpts {
  readonly w: number;
  readonly d: number;
  readonly h: number;
  readonly wall: number;
  readonly roof: number;
  readonly door: number;
  readonly shutter: number;
  readonly gableFront?: boolean;
  readonly chimney?: boolean;
  readonly porch?: boolean;
}

/** A soft round glow on the ground under a lamp, additive, lighting nothing. */
function glowTexture(k: Kit): THREE.CanvasTexture {
  return k.canvasTexture(64, 64, (g) => {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, css(light, 1));
    grad.addColorStop(0.35, css(light, 0.45));
    grad.addColorStop(1, css(light, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  });
}

export class Buildings {
  private readonly trim: THREE.MeshStandardMaterial;
  private readonly stone: THREE.MeshStandardMaterial;
  private readonly stoneDark: THREE.MeshStandardMaterial;
  private readonly brick: THREE.MeshStandardMaterial;
  private readonly timber: THREE.MeshStandardMaterial;
  private readonly timberLight: THREE.MeshStandardMaterial;
  private readonly iron: THREE.MeshStandardMaterial;
  private readonly metal: THREE.MeshStandardMaterial;
  private readonly litWin: THREE.MeshStandardMaterial;
  private readonly darkWin: THREE.MeshStandardMaterial;
  private readonly lantern: THREE.MeshStandardMaterial;
  private readonly hay: THREE.MeshStandardMaterial;
  private readonly planks: THREE.Texture;
  private readonly shingles: THREE.Texture;
  private readonly glow: THREE.MeshBasicMaterial;
  /** Real lights the lamps may carry: few, since each costs frame time (T5 caps them). */
  private lights = 2;

  constructor(
    private readonly k: Kit,
    private readonly ground: Ground,
  ) {
    this.trim = k.mat(night.trim, { rough: 0.6 });
    this.stone = k.mat(night.stone, { rough: 0.95, map: k.tex.bricks(2, 1) });
    this.stoneDark = k.mat(night.stoneDark, { rough: 0.95, map: k.tex.bricks(2, 2) });
    this.brick = k.mat(night.roofs[3], { rough: 0.9, map: k.tex.bricks(1, 3) });
    this.timber = k.mat(night.timber, { rough: 0.85, map: k.tex.wood(1, 1) });
    this.timberLight = k.mat(night.timberLight, { rough: 0.85, map: k.tex.planks(1, 2) });
    this.iron = k.mat(night.iron, { rough: 0.5 });
    this.metal = k.mat(night.stone, { rough: 0.3, metal: 0.7, env: 1.2 });
    this.litWin = k.mat(night.glass, {
      emissive: night.window,
      emissiveIntensity: 2.2,
      rough: 0.25,
    });
    this.darkWin = k.mat(night.glass, { rough: 0.15, env: 1.2 });
    this.lantern = k.mat(night.lamp, { emissive: night.lamp, emissiveIntensity: 4 });
    this.hay = k.mat(night.hay, { rough: 1, map: k.tex.wood(1, 3) });
    this.planks = k.tex.planks(1, 3);
    this.shingles = k.tex.shingles(4, 3);
    this.glow = k.own(
      new THREE.MeshBasicMaterial({
        map: glowTexture(k),
        color: night.lamp,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
  }

  private wallMat(c: number): THREE.MeshStandardMaterial {
    return this.k.mat(c, { rough: 0.82, map: this.planks });
  }

  private roofMat(c: number): THREE.MeshStandardMaterial {
    return this.k.mat(c, { rough: 0.78, map: this.shingles });
  }

  /** Glass lit from inside, or dark: most houses have a light on before dawn, but not every room. */
  private glass(lit = 0.6): THREE.MeshStandardMaterial {
    return this.k.rand() < lit ? this.litWin : this.darkWin;
  }

  /** A chunky window, facing +z, centred on the wall's surface. */
  private windowUnit(
    w: number,
    h: number,
    shutter?: THREE.Material,
    glass = this.glass(),
  ): THREE.Group {
    const { trim } = this;
    const g = grp(
      at(box(w + 0.2, h + 0.2, 0.1, trim, 0.05), 0, 0, 0.02),
      at(box(w, h, 0.1, glass, 0.03), 0, 0, 0.05),
      at(box(0.07, h, 0.06, trim, 0.02), 0, 0, 0.1),
      at(box(w, 0.07, 0.06, trim, 0.02), 0, 0, 0.1),
      at(box(w + 0.36, 0.1, 0.22, trim, 0.04), 0, -h / 2 - 0.12, 0.08),
    );
    if (shutter !== undefined) {
      for (const s of [-1, 1]) {
        g.add(at(box(w * 0.42, h + 0.1, 0.07, shutter, 0.03), s * (w * 0.72 + 0.12), 0, 0.03));
      }
    }
    return g;
  }

  private door(w: number, h: number, m: THREE.Material, arch = true): THREE.Group {
    const g = grp(
      at(box(w + 0.22, h + 0.14, 0.1, this.trim, 0.05), 0, h / 2 + 0.04, 0.01),
      at(box(w, h, 0.12, m, 0.06), 0, h / 2, 0.04),
      at(sph(0.06, this.metal, 10, 8), w * 0.3, h * 0.48, 0.12),
      at(box(w + 0.5, 0.14, 0.5, this.stone, 0.04), 0, -0.02, 0.2),
    );
    if (arch) g.add(at(box(w * 0.5, w * 0.36, 0.14, this.glass(0.8), 0.1), 0, h * 0.76, 0.05));
    return g;
  }

  /** A gable roof with its ridge along local x, its origin at the wall's top. */
  private gableRoof(
    L: number,
    W: number,
    rise: number,
    roof: THREE.Material,
    gable: THREE.Material,
    ov = 0.4,
  ): THREE.Group {
    const ang = Math.atan2(rise, W / 2);
    const run = W / 2 + ov;
    const sl = run / Math.cos(ang);
    const g = grp();
    for (const s of [-1, 1]) {
      const y = rise - (Math.tan(ang) * run) / 2;
      g.add(
        at(box(L + 0.85, 0.26, sl + 0.14, roof, 0.1), 0, y + 0.1, (s * run) / 2, s * ang, 0, 0),
      );
      for (const e of [-1, 1]) {
        g.add(
          at(
            box(0.1, 0.16, sl + 0.2, this.trim, 0.03),
            e * (L / 2 + 0.44),
            y + 0.02,
            (s * run) / 2,
            s * ang,
            0,
            0,
          ),
        );
      }
    }
    g.add(at(cyl(0.16, 0.16, L + 0.95, this.trim, 10), 0, rise + 0.2, 0, 0, 0, Math.PI / 2));
    const end: [number, number][] = [
      [-W / 2, 0],
      [W / 2, 0],
      [0, rise],
    ];
    g.add(at(prism(end, L - 0.03, gable), 0, 0, 0, 0, Math.PI / 2, 0));
    return g;
  }

  private chimney(g: THREE.Group, x: number, y: number, z: number, h: number): void {
    g.add(
      at(box(0.56, h, 0.56, this.brick, 0.05), x, y + h / 2, z),
      at(box(0.72, 0.16, 0.72, this.stone, 0.05), x, y + h, z),
      at(cyl(0.16, 0.18, 0.26, this.iron, 10), x, y + h + 0.18, z),
    );
  }

  /** A house with a door to its front, windows all round, a chimney, and perhaps a porch. */
  house(o: HouseOpts): THREE.Group {
    const { k, trim } = this;
    const g = grp();
    const base = 0.3;
    const top = base + o.h;
    const plain = k.mat(o.wall, { rough: 0.85 });
    const sh = k.paint(o.shutter);
    g.add(at(box(o.w + 0.25, base + 0.1, o.d + 0.25, this.stone, 0.08), 0, base / 2, 0));
    g.add(at(box(o.w, o.h, o.d, this.wallMat(o.wall), 0.1), 0, base + o.h / 2, 0));
    for (const x of [-1, 1]) {
      for (const z of [-1, 1])
        g.add(at(box(0.16, o.h, 0.16, trim, 0.04), (x * o.w) / 2, base + o.h / 2, (z * o.d) / 2));
    }
    const front = o.gableFront === true;
    const rise = (front ? o.w : o.d) * 0.52;
    const roof = front
      ? this.gableRoof(o.d, o.w, rise, this.roofMat(o.roof), plain)
      : this.gableRoof(o.w, o.d, rise, this.roofMat(o.roof), plain);
    roof.position.y = top;
    if (front) roof.rotation.y = Math.PI / 2;
    g.add(roof);

    const f = o.d / 2;
    const dx = front ? 0 : -o.w * 0.2;
    g.add(at(this.door(0.78, 1.32, k.paint(o.door)), dx, base, f));
    g.add(at(sph(0.1, this.lantern, 10, 8), dx + 0.62, base + 1.25, f + 0.12));
    if (front) {
      for (const s of [-1, 1])
        g.add(at(this.windowUnit(0.5, 0.7, sh), s * o.w * 0.33, base + o.h * 0.58, f));
      g.add(at(this.windowUnit(0.55, 0.55), 0, top + rise * 0.32, f));
    } else {
      g.add(at(this.windowUnit(0.78, 0.82, sh), o.w * 0.22, base + o.h * 0.56, f));
    }
    g.add(at(this.windowUnit(0.62, 0.78, sh), o.w / 2, base + o.h * 0.58, 0, 0, Math.PI / 2));
    g.add(at(this.windowUnit(0.62, 0.78, sh), -o.w / 2, base + o.h * 0.58, 0, 0, -Math.PI / 2));
    for (const s of [-1, 1]) {
      g.add(at(this.windowUnit(0.6, 0.72, sh), s * o.w * 0.24, base + o.h * 0.58, -f, 0, Math.PI));
    }
    if (!front) {
      g.add(at(this.windowUnit(0.45, 0.45), o.w / 2, top + rise * 0.3, 0, 0, Math.PI / 2));
      g.add(at(this.windowUnit(0.45, 0.45), -o.w / 2, top + rise * 0.3, 0, 0, -Math.PI / 2));
    }
    if (o.chimney !== false) {
      if (front) this.chimney(g, o.w * 0.24, top + rise * 0.3, -o.d * 0.22, rise * 0.7 + 0.75);
      else this.chimney(g, o.w * 0.26, top + rise * 0.35, -o.d * 0.18, rise * 0.65 + 0.75);
    }
    if (o.porch === true) {
      g.add(
        at(box(1.5, 0.12, 0.8, this.roofMat(o.roof), 0.04), dx, base + 1.72, f + 0.38, 0.3, 0, 0),
      );
      for (const s of [-1, 1])
        g.add(at(box(0.1, 1.6, 0.1, trim, 0.03), dx + s * 0.62, base + 0.8, f + 0.66));
    }
    return g;
  }

  /** A house in the village's colours, picked from the seed. */
  someHouse(): THREE.Group {
    const { k } = this;
    const front = k.rand() < 0.4;
    return this.house({
      w: k.rr(2.5, 3.1),
      d: k.rr(2.3, 2.8),
      h: k.rr(1.7, 2.3),
      wall: k.pick(night.walls),
      roof: k.pick(night.roofs),
      door: k.pick(night.roofs),
      shutter: k.pick(night.roofs),
      gableFront: front,
      porch: !front && k.rand() < 0.6,
    });
  }

  barn(): THREE.Group {
    const { k, trim } = this;
    const g = grp();
    const w = 4.4;
    const d = 5.0;
    const h = 2.5;
    const wall = night.walls[3];
    const roofColour = night.roofs[1];
    g.add(at(box(w + 0.25, 0.4, d + 0.25, this.stone, 0.08), 0, 0.15, 0));
    g.add(at(box(w, h, d, this.wallMat(wall), 0.1), 0, 0.3 + h / 2, 0));
    for (const x of [-1, 1]) {
      for (const z of [-1, 1])
        g.add(at(box(0.2, h, 0.2, trim, 0.04), (x * w) / 2, 0.3 + h / 2, (z * d) / 2));
    }
    const rise = 1.9;
    const roof = this.gableRoof(
      d,
      w,
      rise,
      this.roofMat(roofColour),
      k.mat(wall, { rough: 0.85 }),
      0.45,
    );
    roof.position.y = 0.3 + h;
    roof.rotation.y = Math.PI / 2;
    g.add(roof);
    // Big doors, braced with an X.
    const f = d / 2;
    const leafMat = k.mat(scale(wall, 0.85), { rough: 0.8, map: this.planks });
    for (const s of [-1, 1]) {
      const leaf = grp(
        at(box(1.0, 1.9, 0.1, leafMat, 0.04), 0, 0, 0),
        at(box(1.0, 0.12, 0.14, trim, 0.03), 0, 0.9, 0),
        at(box(1.0, 0.12, 0.14, trim, 0.03), 0, -0.9, 0),
        at(box(0.12, 1.9, 0.14, trim, 0.03), -0.45, 0, 0),
        at(box(0.12, 1.9, 0.14, trim, 0.03), 0.45, 0, 0),
        at(box(0.1, 2.05, 0.13, trim, 0.03), 0, 0, 0, 0, 0, 0.47),
        at(box(0.1, 2.05, 0.13, trim, 0.03), 0, 0, 0, 0, 0, -0.47),
      );
      g.add(at(leaf, s * 0.53, 0.3 + 0.98, f + 0.04));
    }
    // The hay loft.
    g.add(
      at(box(0.9, 0.8, 0.1, trim, 0.04), 0, 0.3 + h + 0.55, f + 0.02),
      at(box(0.72, 0.62, 0.12, this.iron, 0.03), 0, 0.3 + h + 0.55, f + 0.04),
      at(blob(0.42, 0.28, 0.3, this.hay), 0, 0.3 + h + 0.36, f + 0.1),
      at(box(0.1, 0.1, 0.7, this.timber, 0.02), 0, 0.3 + h + 1.25, f + 0.3),
    );
    for (const s of [-1, 1]) {
      g.add(
        at(
          this.windowUnit(0.6, 0.6, undefined, this.glass(0.3)),
          (s * w) / 2,
          0.3 + h * 0.6,
          1.2,
          0,
          (s * Math.PI) / 2,
        ),
      );
      g.add(
        at(
          this.windowUnit(0.6, 0.6, undefined, this.glass(0.3)),
          (s * w) / 2,
          0.3 + h * 0.6,
          -1.2,
          0,
          (s * Math.PI) / 2,
        ),
      );
    }
    // A cupola, and a weathervane turning in the breeze.
    const top = 0.3 + h + rise;
    g.add(
      at(box(0.8, 0.6, 0.8, trim, 0.06), 0, top + 0.25, 0),
      at(cone(0.72, 0.6, this.roofMat(roofColour), 4), 0, top + 0.82, 0, 0, Math.PI / 4, 0),
      at(cyl(0.03, 0.03, 0.7, this.iron, 6), 0, top + 1.4, 0),
    );
    const vane = dyn(
      grp(
        at(box(0.7, 0.05, 0.05, this.metal, 0.02), 0, 0, 0),
        at(cone(0.12, 0.26, this.metal, 4), 0.4, 0, 0, 0, 0, -Math.PI / 2),
        at(box(0.22, 0.2, 0.04, this.metal, 0.02), -0.34, 0, 0),
      ),
    );
    vane.position.set(0, top + 1.62, 0);
    k.ticks.push((_, t) => {
      vane.rotation.y = Math.sin(t * 0.6) * 0.8 + Math.sin(t * 1.7) * 0.2;
    });
    g.add(vane);
    return g;
  }

  silo(): THREE.Group {
    const { k } = this;
    const shell = k.mat(night.trim, { rough: 0.35, metal: 0.6, env: 1.1 });
    const g = grp(
      at(cyl(1.05, 1.05, 4.2, shell, 28), 0, 2.1, 0),
      at(cyl(1.15, 1.2, 0.3, this.stone, 28), 0, 0.15, 0),
    );
    const band = k.mat(night.stone, { metal: 0.7, rough: 0.4 });
    for (let i = 0; i < 5; i++) g.add(at(cyl(1.08, 1.08, 0.08, band, 28), 0, 0.7 + i * 0.85, 0));
    const cap = sph(1.08, k.paint(night.roofs[1]), 28, 14);
    cap.scale.y = 0.62;
    g.add(at(cap, 0, 4.2, 0), at(sph(0.14, this.metal, 10, 8), 0, 4.92, 0));
    for (let i = 0; i < 9; i++)
      g.add(at(box(0.36, 0.05, 0.05, this.iron, 0.02), 0, 0.5 + i * 0.42, 1.09));
    for (const x of [-0.18, 0.18]) g.add(at(box(0.05, 3.9, 0.05, this.iron, 0.02), x, 2.1, 1.09));
    return g;
  }

  windmill(): THREE.Group {
    const { k, trim, timber } = this;
    const body = k.mat(night.walls[0], { rough: 0.8, map: k.tex.planks(1, 6) });
    const g = grp(
      at(cyl(1.5, 1.62, 0.5, this.stone, 8), 0, 0.25, 0),
      at(cyl(0.92, 1.42, 4.3, body, 8), 0, 2.6, 0),
      at(cyl(1.3, 1.3, 0.12, timber, 8), 0, 2.5, 0),
    );
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + TAU / 16;
      g.add(at(box(0.07, 0.42, 0.07, trim, 0.02), Math.cos(a) * 1.24, 2.76, Math.sin(a) * 1.24));
    }
    const rail = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.04, 6, 8), trim);
    rail.castShadow = true;
    g.add(at(rail, 0, 2.98, 0, Math.PI / 2, 0, TAU / 16));
    g.add(
      at(cone(1.2, 1.25, this.roofMat(night.roofs[0]), 8), 0, 5.35, 0),
      at(sph(0.13, this.metal, 10, 8), 0, 6.02, 0),
    );
    g.add(at(this.door(0.7, 1.2, k.paint(night.roofs[2])), 0, 0.5, 1.38, -0.11, 0, 0));
    g.add(
      at(this.windowUnit(0.42, 0.5), 0, 3.5, 1.05, -0.11, 0, 0),
      at(this.windowUnit(0.42, 0.5), 1.08, 3.3, 0, -0.11, Math.PI / 2, 0),
    );
    // Its sails, turning slowly in the breeze.
    g.add(at(cyl(0.16, 0.16, 0.9, timber, 10), 0, 4.55, 1.05, Math.PI / 2));
    const sails = dyn(grp(at(sph(0.24, this.metal, 12, 10), 0, 0, 0.06)));
    const cloth = k.mat(night.walls[1], { rough: 0.9, side: THREE.DoubleSide });
    for (let i = 0; i < 4; i++) {
      const arm = grp(
        at(box(0.12, 3.1, 0.1, timber, 0.03), 0, 1.55, 0),
        at(box(0.62, 2.3, 0.04, cloth, 0.02), 0.36, 1.85, 0.02),
      );
      for (let s = 0; s < 6; s++)
        arm.add(at(box(0.66, 0.05, 0.07, timber, 0.02), 0.36, 0.78 + s * 0.43, 0.02));
      arm.add(at(box(0.05, 2.3, 0.07, timber, 0.02), 0.68, 1.85, 0.02));
      arm.rotation.z = (i * Math.PI) / 2;
      sails.add(arm);
    }
    sails.position.set(0, 4.55, 1.55);
    k.ticks.push((_, t) => {
      sails.rotation.z = -t * 0.55;
    });
    g.add(sails);
    return g;
  }

  private clock(r: number): THREE.Group {
    const { k } = this;
    const face = k.canvasTexture(128, 128, (c) => {
      c.fillStyle = css(night.trim);
      c.beginPath();
      c.arc(64, 64, 62, 0, TAU);
      c.fill();
      c.fillStyle = css(night.iron);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        c.beginPath();
        c.arc(64 + Math.cos(a) * 48, 64 + Math.sin(a) * 48, i % 3 === 0 ? 6 : 3, 0, TAU);
        c.fill();
      }
      c.lineCap = 'round';
      c.strokeStyle = css(night.iron);
      c.lineWidth = 8;
      c.beginPath();
      c.moveTo(64, 64);
      c.lineTo(64 + 24, 64 - 14);
      c.stroke();
      c.lineWidth = 5;
      c.beginPath();
      c.moveTo(64, 64);
      c.lineTo(64 - 8, 64 - 42);
      c.stroke();
    });
    const f = new THREE.Mesh(
      new THREE.CircleGeometry(r * 0.88, 24),
      k.own(
        new THREE.MeshStandardMaterial({
          map: face,
          roughness: 0.4,
          emissive: night.window,
          emissiveMap: face,
          emissiveIntensity: 0.25,
        }),
      ),
    );
    f.userData.keep = true;
    return grp(at(cyl(r, r, 0.12, this.metal, 24), 0, 0, 0, Math.PI / 2), at(f, 0, 0, 0.07));
  }

  chapel(): THREE.Group {
    const wall = night.walls[0];
    const roof = night.roofs[2];
    const g = this.house({
      w: 2.3,
      d: 3.2,
      h: 1.9,
      wall,
      roof,
      door: night.roofs[3],
      shutter: roof,
      gableFront: true,
      chimney: false,
    });
    g.add(at(box(1.15, 3.6, 1.15, this.wallMat(wall), 0.08), 0, 2.1, 0.9));
    g.add(at(cone(1.05, 1.7, this.roofMat(roof), 4), 0, 4.75, 0.9, 0, Math.PI / 4, 0));
    g.add(
      at(box(0.07, 0.6, 0.07, this.metal, 0.02), 0, 5.85, 0.9),
      at(box(0.34, 0.07, 0.07, this.metal, 0.02), 0, 5.95, 0.9),
    );
    g.add(at(this.clock(0.36), 0, 3.45, 1.5));
    return g;
  }

  well(): THREE.Group {
    const { k, timber } = this;
    const g = grp(
      at(cyl(0.72, 0.78, 0.7, this.stoneDark, 14), 0, 0.35, 0),
      at(cyl(0.6, 0.6, 0.05, k.mat(night.water, { rough: 0.1, metal: 0.2 }), 14), 0, 0.62, 0),
    );
    for (const x of [-0.62, 0.62]) g.add(at(box(0.12, 1.5, 0.12, timber, 0.03), x, 1.2, 0));
    g.add(at(cyl(0.06, 0.06, 1.4, timber, 8), 0, 1.55, 0, 0, 0, Math.PI / 2));
    const roof = this.gableRoof(1.5, 1.0, 0.45, this.roofMat(night.roofs[3]), timber, 0.2);
    roof.position.y = 1.9;
    g.add(roof);
    g.add(
      at(cyl(0.16, 0.13, 0.26, this.timberLight, 10), 0.2, 0.95, 0),
      at(cyl(0.015, 0.015, 0.5, this.iron, 4), 0.2, 1.3, 0),
    );
    return g;
  }

  haystack(r = 0.7): THREE.Group {
    const band = this.k.mat(scale(night.hay, 0.8), { rough: 1 });
    const g = grp(at(cyl(r, r, r * 1.1, this.hay, 18), 0, r, 0, Math.PI / 2, 0, 0));
    for (const z of [-0.35, 0.35])
      g.add(at(cyl(r * 1.02, r * 1.02, 0.06, band, 18), 0, r, z * r, Math.PI / 2));
    return g;
  }

  tractor(): THREE.Group {
    const { k, iron, trim } = this;
    const body = k.paint(night.roofs[2]);
    const tyre = k.mat(scale(night.iron, 0.8), { rough: 0.9 });
    const g = grp(
      at(box(0.8, 0.55, 1.5, body, 0.12), 0, 0.85, 0.35),
      at(box(0.95, 0.8, 0.9, body, 0.12), 0, 1.15, -0.55),
      at(box(1.1, 0.1, 1.05, trim, 0.04), 0, 1.95, -0.55),
      at(cyl(0.06, 0.06, 0.7, iron, 8), 0.2, 1.4, 0.8),
      at(box(0.5, 0.3, 0.06, iron, 0.03), 0, 0.85, 1.12),
    );
    for (const x of [-0.42, 0.42])
      for (const z of [-0.9, -0.2]) g.add(at(box(0.07, 0.72, 0.07, iron, 0.02), x, 1.55, z));
    for (const s of [-1, 1]) {
      g.add(
        at(cyl(0.62, 0.62, 0.36, tyre, 20), s * 0.62, 0.62, -0.55, 0, 0, Math.PI / 2),
        at(cyl(0.3, 0.3, 0.4, this.metal, 14), s * 0.62, 0.62, -0.55, 0, 0, Math.PI / 2),
      );
      g.add(
        at(cyl(0.34, 0.34, 0.26, tyre, 16), s * 0.5, 0.34, 0.85, 0, 0, Math.PI / 2),
        at(cyl(0.16, 0.16, 0.3, this.metal, 12), s * 0.5, 0.34, 0.85, 0, 0, Math.PI / 2),
      );
    }
    return g;
  }

  scarecrow(): THREE.Group {
    const { k, timber } = this;
    const cloth = k.mat(night.roofs[2], { rough: 0.9 });
    const sack = k.mat(night.hay, { rough: 1 });
    const hat = k.mat(night.timber, { rough: 1 });
    const g = dyn(
      grp(
        at(box(0.09, 1.9, 0.09, timber, 0.02), 0, 0.95, 0),
        at(box(1.3, 0.09, 0.09, timber, 0.02), 0, 1.35, 0),
        at(box(0.62, 0.7, 0.3, cloth, 0.1), 0, 1.25, 0),
        at(sph(0.26, sack, 12, 10), 0, 1.85, 0),
        at(cone(0.36, 0.4, hat, 12), 0, 2.17, 0),
        at(cyl(0.44, 0.44, 0.04, hat, 14), 0, 2.0, 0),
      ),
    );
    for (const s of [-1, 1]) g.add(at(blob(0.14, 0.1, 0.1, this.hay), s * 0.68, 1.35, 0));
    k.ticks.push((_, t) => {
      g.rotation.z = Math.sin(t * 1.1) * 0.05;
    });
    return g;
  }

  bench(): THREE.Group {
    const g = grp(
      at(box(1.2, 0.08, 0.4, this.timberLight, 0.03), 0, 0.42, 0),
      at(box(1.2, 0.34, 0.07, this.timberLight, 0.03), 0, 0.7, -0.19, -0.15, 0, 0),
    );
    for (const x of [-0.5, 0.5]) g.add(at(box(0.08, 0.42, 0.4, this.iron, 0.02), x, 0.21, 0));
    return g;
  }

  /** A lamp post, glowing, with a pool of light under it, and a real light while any are left. */
  lampPost(): THREE.Group {
    const { iron } = this;
    const g = grp(
      at(cyl(0.16, 0.2, 0.2, iron, 12), 0, 0.1, 0),
      at(cyl(0.055, 0.07, 2.1, iron, 10), 0, 1.15, 0),
      at(box(0.34, 0.06, 0.34, iron, 0.02), 0, 2.2, 0),
      at(box(0.26, 0.34, 0.26, this.lantern, 0.06), 0, 2.4, 0),
      at(cone(0.28, 0.24, iron, 4), 0, 2.68, 0, 0, Math.PI / 4, 0),
    );
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), this.glow);
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.03;
    pool.userData.keep = true;
    pool.renderOrder = 2;
    g.add(pool);
    if (this.lights > 0 && this.k.quality === 'full') {
      this.lights--;
      const l = new THREE.PointLight(night.lamp, 6, 8, 1.7);
      l.position.set(0, 2.4, 0);
      g.add(l);
    }
    return g;
  }

  /**
   * A country station's building, `w` long, with its front and a canopy facing +z, onto the
   * platform, and lit windows under the canopy.
   */
  station(w: number): THREE.Group {
    const { trim } = this;
    const d = 2.2;
    const h = 1.9;
    const wall = night.walls[1];
    const g = grp(
      at(box(w, h, d, this.wallMat(wall), 0.08), 0, h / 2 + 0.1, 0),
      at(box(w + 0.2, 0.2, d + 0.2, this.stone, 0.05), 0, 0.1, 0),
    );
    const roof = this.gableRoof(w, d, 0.9, this.roofMat(night.roofs[0]), this.wallMat(wall));
    roof.position.y = h + 0.1;
    g.add(roof);
    this.chimney(g, w * 0.3, h + 0.5, -0.3, 1.1);
    // The canopy over the platform, on iron posts, and the windows and doors under it.
    g.add(
      at(box(w * 0.8, 0.12, 1.5, this.roofMat(night.roofs[0]), 0.03), 0, 1.95, d / 2 + 0.72, 0.08),
    );
    const posts = Math.max(2, Math.round(w / 2.4));
    for (let i = 0; i < posts; i++) {
      const x = -w * 0.38 + (w * 0.76 * i) / (posts - 1);
      g.add(at(cyl(0.05, 0.06, 1.9, this.iron, 8), x, 0.95, d / 2 + 1.3));
    }
    const bays = Math.max(2, Math.floor(w / 1.4));
    for (let i = 0; i < bays; i++) {
      const x = -w / 2 + (w * (i + 0.5)) / bays;
      if (i === Math.floor(bays / 2))
        g.add(at(this.door(0.7, 1.3, this.k.paint(night.roofs[2]), false), x, 0.1, d / 2));
      else g.add(at(this.windowUnit(0.5, 0.75, undefined, this.litWin), x, 1.1, d / 2));
    }
    for (const s of [-1, 1])
      g.add(at(this.windowUnit(0.5, 0.7), s * (w / 2), 1.1, 0, 0, (s * Math.PI) / 2));
    g.add(at(box(1.4, 0.36, 0.08, trim, 0.03), 0, 1.72, d / 2 + 0.05));
    return g;
  }

  /**
   * A signal box: a brick locking room under a timber operating floor, windows lit all round, as
   * the signaller works through the night, and its steps up one end. It faces +z, onto the line.
   */
  signalBox(): THREE.Group {
    const w = 2.8;
    const d = 2.0;
    const g = grp(
      at(box(w, 1.3, d, this.brick, 0.06), 0, 0.65, 0),
      at(box(w + 0.15, 0.14, d + 0.15, this.stone, 0.04), 0, 1.34, 0),
      at(box(w, 1.25, d, this.wallMat(night.walls[0]), 0.06), 0, 2.04, 0),
    );
    // The windows: a band all round the operating floor.
    const glass = this.litWin;
    for (let i = 0; i < 4; i++) {
      const x = -w / 2 + (w * (i + 0.5)) / 4;
      g.add(at(this.windowUnit(0.5, 0.6, undefined, glass), x, 2.1, d / 2));
    }
    for (const s of [-1, 1]) {
      g.add(
        at(
          this.windowUnit(0.5, 0.6, undefined, glass),
          s * (w / 2),
          2.1,
          0.3,
          0,
          (s * Math.PI) / 2,
        ),
      );
      g.add(
        at(this.windowUnit(0.5, 0.6, undefined, glass), s * (w * 0.25), 2.1, -d / 2, 0, Math.PI),
      );
    }
    const roof = this.gableRoof(
      w,
      d,
      0.7,
      this.roofMat(night.roofs[1]),
      this.wallMat(night.walls[0]),
      0.5,
    );
    roof.position.y = 2.66;
    g.add(roof);
    this.chimney(g, -w * 0.3, 2.9, -0.3, 0.9);
    // The steps up the end, to a landing at the door.
    for (let i = 0; i < 6; i++) {
      g.add(
        at(
          box(0.6, 0.08, 0.3, this.timber, 0.02),
          w / 2 + 0.4,
          0.2 + i * 0.22,
          d / 2 - 0.2 - i * 0.26,
        ),
      );
    }
    g.add(at(box(0.7, 0.08, 0.7, this.timber, 0.02), w / 2 + 0.4, 1.4, -0.5));
    g.add(at(sph(0.08, this.lantern, 8, 6), w / 2 + 0.05, 1.9, -0.2));
    return g;
  }

  /** A fence of posts and two rails through points, closed or open, with an optional gate gap. */
  fence(
    root: THREE.Group,
    pts: readonly (readonly [number, number])[],
    closed: boolean,
    m: THREE.Material = this.trim,
    gapAfter = -1,
  ): void {
    const { k } = this;
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (a === undefined || b === undefined) continue;
      const [x1, z1] = a;
      const [x2, z2] = b;
      const len = Math.hypot(x2 - x1, z2 - z1);
      const steps = Math.max(1, Math.round(len / 0.95));
      const ry = Math.atan2(x2 - x1, z2 - z1);
      for (let s = 0; s < steps; s++) {
        const u = s / steps;
        const px = x1 + (x2 - x1) * u;
        const pz = z1 + (z2 - z1) * u;
        const y = this.ground.y(px, pz);
        root.add(
          at(
            box(0.15, 0.85, 0.15, m, 0.04),
            px,
            y + 0.42,
            pz,
            0,
            ry + k.rr(-0.06, 0.06),
            k.rr(-0.04, 0.04),
          ),
        );
        root.add(at(sph(0.1, m, 8, 6), px, y + 0.86, pz));
      }
      if (i === gapAfter) continue;
      const y = this.ground.y((x1 + x2) / 2, (z1 + z2) / 2);
      for (const h of [0.34, 0.64])
        root.add(at(box(0.07, 0.11, len, m, 0.02), (x1 + x2) / 2, y + h, (z1 + z2) / 2, 0, ry, 0));
    }
    const last = pts[pts.length - 1];
    if (!closed && last !== undefined) {
      root.add(
        at(
          box(0.15, 0.85, 0.15, m, 0.04),
          last[0],
          this.ground.y(last[0], last[1]) + 0.42,
          last[1],
        ),
      );
    }
  }

  /** The fence's wooden material, for pens. */
  get wood(): THREE.Material {
    return this.timber;
  }

  /** Puts a building on the ground, facing `ry`, and keeps anything else `r` away from it. */
  place(
    root: THREE.Group,
    g: THREE.Object3D,
    x: number,
    z: number,
    ry = 0,
    r = 0,
    y = this.ground.y(x, z),
  ): THREE.Object3D {
    g.position.set(x, y, z);
    g.rotation.y = ry;
    g.userData.y0 = y;
    root.add(g);
    if (r > 0) this.ground.block(x, z, r);
    return g;
  }
}
