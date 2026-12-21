// Little Railway's trees (decision 0027): canopies built from real leaf-shaped polygons rather than
// alpha-tested cards, so shadows, ambient occlusion and depth of field all see true leaves, drawn
// in instanced batches. Moved with their geometry, their shader and their instancing as they were;
// the sun's warm translucency is the moon's cool one now, and the colours are the palette's.
import * as THREE from 'three';
import { mulberry, type Kit } from './kit.ts';
import { css, grey, ink, light } from './palette.ts';

const UP = new THREE.Vector3(0, 1, 0);

/** Many copies of one geometry, each placed and tinted, drawn in one call. */
export class Batch {
  private readonly items: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  private readonly d = new THREE.Object3D();

  constructor(
    private readonly geo: THREE.BufferGeometry,
    private readonly material: THREE.Material,
    private readonly cast = true,
  ) {}

  get count(): number {
    return this.items.length;
  }

  add(
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    color: THREE.ColorRepresentation,
    rx = 0,
    ry = 0,
    rz = 0,
  ): void {
    this.d.position.set(x, y, z);
    this.d.scale.set(sx, sy, sz);
    this.d.rotation.set(rx, ry, rz);
    this.d.updateMatrix();
    this.items.push({ m: this.d.matrix.clone(), c: new THREE.Color(color) });
  }

  /** Adds one with its local +y pointed along `dir`. */
  addAlong(
    pos: THREE.Vector3,
    dir: THREE.Vector3,
    sx: number,
    sy: number,
    sz: number,
    color: THREE.ColorRepresentation,
  ): void {
    this.d.position.copy(pos);
    this.d.scale.set(sx, sy, sz);
    this.d.quaternion.setFromUnitVectors(UP, dir.clone().normalize());
    this.d.updateMatrix();
    this.items.push({ m: this.d.matrix.clone(), c: new THREE.Color(color) });
    this.d.rotation.set(0, 0, 0);
  }

  /** Adds the batch to `root` as one instanced mesh, or disposes its geometry if it's empty. */
  build(root: THREE.Group): void {
    if (this.items.length === 0) {
      this.geo.dispose();
      return;
    }
    const im = new THREE.InstancedMesh(this.geo, this.material, this.items.length);
    this.items.forEach((it, i) => {
      im.setMatrixAt(i, it.m);
      im.setColorAt(i, it.c);
    });
    im.castShadow = this.cast;
    im.receiveShadow = true;
    im.frustumCulled = false;
    root.add(im);
  }
}

/** Toward the moon: the key light and the leaves' translucency both use it. */
export const MOON_DIR = new THREE.Vector3(30, 46, 26).normalize();

// ---------- leaf geometry ----------

interface LeafSpec {
  /** The leaf's centre. */
  readonly c: THREE.Vector3;
  /** Its soft shading normal, out of the canopy. */
  readonly soft: THREE.Vector3;
  /** Its own facing. */
  readonly face: THREE.Vector3;
  /** From its stem to its tip. */
  readonly tip: THREE.Vector3;
  readonly len: number;
  readonly width: number;
}

type Vertex = readonly [number, number, number, number, number, number];

function leafGeometry(
  specs: readonly LeafSpec[],
  seed: number,
  softness = 0.72,
): THREE.BufferGeometry {
  const r = mulberry(seed);
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const leaf: number[] = [];
  const side = new THREE.Vector3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const s of specs) {
    side.crossVectors(s.face, s.tip).normalize();
    const phase = r();
    const tint = r() * 2 - 1;
    const P = (along: number, across: number, lift: number): Vertex => {
      v.copy(s.c)
        .addScaledVector(s.tip, along * s.len)
        .addScaledVector(side, across * s.width)
        .addScaledVector(s.face, lift * s.width);
      n.copy(s.soft)
        .multiplyScalar(softness)
        .addScaledVector(s.face, 1 - softness)
        .addScaledVector(side, across * 0.5)
        .normalize();
      return [v.x, v.y, v.z, n.x, n.y, n.z];
    };
    // A rounded, pointed blade fanned around a raised midrib.
    const ridge: [Vertex, number, number] = [P(0, 0, 0.17), 0.5, 0.5];
    const rim: [Vertex, number, number][] = [
      [P(-0.5, 0, 0), 0, 0.5],
      [P(-0.27, 0.4, 0.02), 0.23, 0.9],
      [P(0.12, 0.47, 0), 0.62, 0.97],
      [P(0.5, 0, -0.07), 1, 0.5],
      [P(0.12, -0.47, 0), 0.62, 0.03],
      [P(-0.27, -0.4, 0.02), 0.23, 0.1],
    ];
    rim.forEach((a, i) => {
      const b = rim[(i + 1) % rim.length] ?? a;
      for (const [p, u, w] of [a, b, ridge]) {
        pos.push(p[0], p[1], p[2]);
        nrm.push(p[3], p[4], p[5]);
        uv.push(u, w);
        leaf.push(phase, tint);
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(leaf, 2));
  return g;
}

function randomUnit(r: () => number, out = new THREE.Vector3()): THREE.Vector3 {
  const y = r() * 2 - 1;
  const a = r() * Math.PI * 2;
  const k = Math.sqrt(1 - y * y);
  return out.set(Math.cos(a) * k, y, Math.sin(a) * k);
}

/** A ball of leaves: the building block of every broadleaf canopy and bush. */
export function leafClump(
  seed: number,
  count: number,
  leafLen: number,
  droop = 0.35,
): THREE.BufferGeometry {
  const r = mulberry(seed);
  const specs: LeafSpec[] = [];
  const tmp = new THREE.Vector3();
  while (specs.length < count) {
    const d = randomUnit(r);
    // Thin out the underside, so branches show through.
    if (d.y < -0.35 && r() < 0.6) continue;
    const rad = 0.74 + r() * 0.3;
    const c = d.clone().multiplyScalar(rad);
    const face = d.clone().addScaledVector(randomUnit(r, tmp), 0.55).normalize();
    // Leaves hang: the tip heads along the surface, down and out.
    const tip = randomUnit(r, tmp).clone();
    tip.y -= droop;
    tip.addScaledVector(d, 0.25);
    tip.addScaledVector(face, -tip.dot(face)).normalize();
    const len = leafLen * (0.75 + r() * 0.5);
    specs.push({ c, soft: d, face, tip, len, width: len * (0.62 + r() * 0.14) });
  }
  return leafGeometry(specs, seed + 1);
}

/** One tier of a fir: needle sprays laid down a cone, hanging past its rim as a ragged skirt. */
export function firTier(seed: number, count: number): THREE.BufferGeometry {
  const r = mulberry(seed);
  const specs: LeafSpec[] = [];
  const tmp = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const t = Math.pow(r(), 1.7);
    const a = r() * Math.PI * 2;
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const c = out.clone().multiplyScalar((1 - t) * (0.96 + r() * 0.1));
    c.y = t * 0.94 + (r() - 0.5) * 0.04;
    const soft = out
      .clone()
      .add(new THREE.Vector3(0, 0.75, 0))
      .normalize();
    const face = soft.clone().addScaledVector(randomUnit(r, tmp), 0.35).normalize();
    // Boughs sweep out and down, drooping hardest at the rim.
    const tip = out
      .clone()
      .add(new THREE.Vector3(0, -0.55 - (1 - t) * 0.45, 0))
      .addScaledVector(randomUnit(r, tmp), 0.3);
    tip.addScaledVector(face, -tip.dot(face)).normalize();
    const len = (0.34 + (1 - t) * 0.26) * (0.8 + r() * 0.45);
    specs.push({ c, soft, face, tip, len, width: len * (0.4 + r() * 0.12) });
  }
  return leafGeometry(specs, seed + 1, 0.6);
}

/** A single leaf lying flat, for litter under the trees. */
export function fallenLeaf(): THREE.BufferGeometry {
  return leafGeometry(
    [
      {
        c: new THREE.Vector3(),
        soft: UP.clone(),
        face: UP.clone(),
        tip: new THREE.Vector3(1, 0, 0),
        len: 1,
        width: 0.66,
      },
    ],
    5,
    1,
  );
}

// ---------- leaf material ----------

export interface LeafMatOpts {
  /** The whole clump's sway, in local units. */
  readonly sway: number;
  /** Each leaf's flutter. */
  readonly flutter: number;
  /** How much lighter a leaf's tip is than its stem. */
  readonly tips?: number;
}

/** Leaves lit by their canopy's soft normal, swaying in the board's breeze. */
export function leafMaterial(k: Kit, o: LeafMatOpts): THREE.MeshStandardMaterial {
  const m = k.own(
    new THREE.MeshStandardMaterial({
      roughness: 0.72,
      envMapIntensity: 0.3,
      side: THREE.DoubleSide,
    }),
  );
  const tips = o.tips ?? 0.1;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = k.wind;
    sh.uniforms.uMoon = { value: MOON_DIR };
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uMoon;
        attribute vec2 aLeaf;
        varying float vShade;
        varying float vTint;
        varying float vTip;
        varying float vBack;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 wn = normal;
        vec3 wp = position;
        #ifdef USE_INSTANCING
          wn = normalize(mat3(instanceMatrix) * normal);
          wp = (instanceMatrix * vec4(position, 1.0)).xyz;
        #endif
        vShade = wn.y;
        vTint = aLeaf.y;
        vTip = uv.x;
        float w1 = sin(uTime * 1.5 + wp.x * 0.42 + wp.z * 0.36);
        float w2 = sin(uTime * 2.9 + wp.x * 0.9 - wp.z * 0.7);
        // Each leaf trembles on its stem, most at the tip.
        float fl = sin(uTime * (4.5 + aLeaf.x * 4.0) + aLeaf.x * 40.0) * (0.6 + 0.4 * w2);
        transformed += normal * fl * ${o.flutter.toFixed(4)} * uv.x;
        transformed.x += (w1 + 0.4 * w2) * ${o.sway.toFixed(4)};
        transformed.z += (w2 * 0.7 + 0.3 * w1) * ${(o.sway * 0.6).toFixed(4)};
        // The moon shining through the canopy toward the viewer.
        vBack = clamp(-dot(normalize(cameraPosition - wp), uMoon), 0.0, 1.0);`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vShade;
        varying float vTint;
        varying float vTip;
        varying float vBack;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float lit = smoothstep(-0.85, 0.9, vShade);
        diffuseColor.rgb *= mix(0.62, 1.2, lit) * (1.0 + vTint * 0.16) * mix(${(1 - tips).toFixed(2)}, ${(1 + tips).toFixed(2)}, vTip);`,
      )
      // Leaves are lit by the canopy's soft normal, whichever way the polygon faces.
      .replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n normal = normalize(vNormal);',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.5);
        totalEmissiveRadiance += diffuseColor.rgb * (vBack * vBack * 0.25 + rim * 0.06);`,
      );
  };
  return m;
}

// ---------- trunks ----------

/** A unit trunk, 1 high and about 1 across at its base: flared roots, an S-curve and a taper. */
export function trunkGeometry(seed: number): THREE.BufferGeometry {
  const r = mulberry(seed);
  const rings = 10;
  const seg = 12;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const ph = [r() * 6, r() * 6, r() * 6] as const;
  for (let i = 0; i <= rings; i++) {
    const y = i / rings;
    const taper = 0.6 + 0.4 * (1 - y) ** 2;
    const flare = 0.75 * Math.exp(-y * 13);
    const ox = 0.1 * Math.sin(y * 4.2 + ph[0]);
    const oz = 0.08 * Math.sin(y * 3.1 + ph[1]);
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      // Buttress roots: lobes that fade out up the trunk.
      const lobes = 1 + 0.28 * Math.sin(a * 4 + ph[2]) * Math.exp(-y * 9);
      const rad = (taper + flare) * lobes;
      pos.push(Math.cos(a) * rad + ox, y, Math.sin(a) * rad + oz);
      uv.push((k / seg) * 2, y * 2.5);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let k = 0; k < seg; k++) {
      const a = i * (seg + 1) + k;
      const b = a + seg + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Bark, near white, tinted by each trunk's colour: furrowed, or a birch's dark marks. */
export function barkTexture(k: Kit, birch: boolean): THREE.CanvasTexture {
  const r = mulberry(birch ? 9 : 4);
  return k.canvasTexture(256, 256, (g) => {
    g.fillStyle = css(grey(birch ? 0.97 : 0.86));
    g.fillRect(0, 0, 256, 256);
    if (birch) {
      for (let i = 0; i < 46; i++) {
        g.fillStyle = css(ink, 0.45 + r() * 0.45);
        const w = 14 + r() * 60;
        g.beginPath();
        g.ellipse(r() * 256, r() * 256, w / 2, 2 + r() * 4, 0, 0, Math.PI * 2);
        g.fill();
      }
      return;
    }
    for (let i = 0; i < 90; i++) {
      const x = r() * 256;
      g.strokeStyle = css(ink, 0.18 + r() * 0.34);
      g.lineWidth = 2 + r() * 7;
      g.beginPath();
      g.moveTo(x, -10);
      g.bezierCurveTo(
        x + (r() - 0.5) * 30,
        80,
        x + (r() - 0.5) * 30,
        170,
        x + (r() - 0.5) * 16,
        266,
      );
      g.stroke();
    }
    for (let i = 0; i < 40; i++) {
      g.strokeStyle = css(light, 0.12 + r() * 0.2);
      g.lineWidth = 1 + r() * 3;
      const x = r() * 256;
      g.beginPath();
      g.moveTo(x, r() * 256);
      g.lineTo(x + (r() - 0.5) * 8, r() * 256);
      g.stroke();
    }
  });
}
