// The scene: one renderer, its light, its camera, its post-processing and its loop, made once
// when the scene opens, and a board in it that can be built and dropped (decision 0027). From
// Little Railway's main.ts, without its globals or the hooks it hung on `window`: the scene
// sizes itself to its container, not the window, and draws only while it's on screen and the
// page is visible, so a visitor reading the panel pays nothing for it.
//
// The light is the blue hour before dawn (decision 0030): a cool sky over a dark ground, a faint
// moon for the key, so there's still a shadow to read the board by, and a rim of sky behind.
import * as THREE from 'three';
import type { AreaId, Aspect, PointsId, SectionId, SignalId } from 'signal-box';
import {
  WHOLE,
  wholeDistance,
  type Belief,
  type BoardSpec,
  type CameraView,
  type Point3,
  type Ray,
  type SceneValues,
} from '../model/index.ts';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildBoard, type Board } from './board.ts';
import { clamp, type Quality } from './kit.ts';
import { night } from './palette.ts';
import { createPost } from './post.ts';
import { fitShadow, footprint, type ShadowFit } from './shadow.ts';
import type { TrainsDrawn } from './trains.ts';
import { MOON_DIR } from './trees.ts';

export type { BoardSpec };

/** What a board drew: its seed and size, and, if it has track, its area and what's on it. */
export interface BoardInfo {
  readonly seed: number;
  readonly size: readonly [number, number];
  readonly area: AreaId | null;
  /** Each section drawn, with how many points its path was swept through. */
  readonly sections: readonly (readonly [SectionId, number])[];
  readonly points: number;
  readonly signals: number;
  /** Each train drawn on it last frame: its cars on the board, and whether its lights are. */
  readonly trains: readonly TrainsDrawn[];
  /** The sections with something lying on them, as drawn last frame. */
  readonly fallen: readonly SectionId[];
  /** Each set of points' blades, and each signal's lit lamp, as drawn last frame. */
  readonly blades: Readonly<Record<PointsId, number>>;
  readonly lamps: Readonly<Record<SignalId, Aspect>>;
  /** What each section is tinted, as drawn last frame, or null with the overlay off. */
  readonly tints: Readonly<Record<SectionId, Belief>> | null;
  /** What it draws, counted over its meshes: in one pass, and of that what casts shadows. */
  readonly count: BoardCount;
}

/** What a board draws in one pass: its triangles, those casting shadows, and its meshes. */
export interface BoardCount {
  readonly triangles: number;
  readonly shadows: number;
  readonly meshes: number;
  /** Of its triangles, the units': cars, wheels, displays and lamps. */
  readonly units: number;
}

/** A board kept once built, and roughly what it holds on the GPU, in bytes. */
export interface KeptBoard {
  readonly area: AreaId;
  readonly bytes: number;
}

export interface SceneOptions {
  readonly quality: Quality;
  readonly board: BoardSpec;
  /** What to draw now, asked each frame. The scene keeps nothing of the railway's own. */
  readonly frame?: () => Frame;
}

/** What one frame draws, and from where. */
export interface Frame {
  /** The adapter's values, from the views (decision 0029), or null before there are any. */
  readonly values: SceneValues | null;
  /** What the overlay tints the track, or null with it off. */
  readonly belief: Readonly<Record<SectionId, Belief>> | null;
  /** Where to look from. The camera eases there. */
  readonly look: CameraView;
  /** Whether it's following a train, so keeps up with it rather than drifting after it. */
  readonly following: boolean;
}

/** How the camera comes to a board: from over a portal, or, for `cut`, by being there already. */
export interface Coming {
  readonly from: Pick<CameraView, 'at' | 'zoom'> | null;
  readonly cut: boolean;
}

/** What a renderer has on the GPU, by its own counts, and what its last frame drew. */
export interface SceneInfo {
  readonly geometries: number;
  readonly textures: number;
  readonly programs: number;
  readonly triangles: number;
  readonly calls: number;
  readonly frames: number;
  readonly board: BoardInfo | null;
  /** How many real lights are lit, of the pool's, where they might be, and the shadows' fit. */
  readonly lights: number;
  readonly lightSpots: number;
  readonly shadow: ShadowFit;
  /** The areas' boards kept once built, how many boards have been built, and the last's cost. */
  readonly kept: readonly KeptBoard[];
  readonly builds: number;
  readonly buildMs: number;
}

/** For tests: build and drop boards, hold the scene's own time, and read what it drew. */
export interface SceneProbe {
  info(): SceneInfo;
  build(spec: BoardSpec): void;
  drop(): void;
  /** Stops the loop and holds the scene's ambient time at `time`, or lets it run again with null. */
  hold(time: number | null): void;
  /** Draws one frame now, and returns a hash of its pixels and how much they vary. */
  snapshot(): { readonly hash: string; readonly spread: number };
  /** Where the camera is, as it eases: how far off, and the point of the board it looks at. */
  camera(): {
    readonly distance: number;
    readonly whole: number;
    readonly at: readonly [number, number];
    readonly round: number;
    readonly tilt: number;
  };
  /** Where a point of the scene is on the page, in CSS pixels from the canvas's top left. */
  onPage(point: Point3): readonly [number, number];
  /** The values the last frame drew, as the adapter gave them. */
  values(): SceneValues | null;
  /** Builds a board at `quality`, apart from the scene, counts what it would draw, and drops it. */
  countBoard(spec: BoardSpec, quality: Quality): BoardCount;
}

export interface SceneHandle {
  /** Draws a board from now on, kept from before or built, with the camera coming to it. */
  setBoard(spec: BoardSpec, coming?: Coming): void;
  /** The ray from the camera through a point of the canvas, in CSS pixels from its top left. */
  ray(x: number, y: number): Ray;
  /** Where a ray meets the ground, on the board, or null if it doesn't. */
  ground(ray: Ray): readonly [number, number] | null;
  /** Holds what moves of itself, the trees, the animals and the camera's sway, or lets it go. */
  setStill(still: boolean): void;
  readonly probe: SceneProbe;
  dispose(): void;
}

/**
 * How many real lights light the ground at once (milestone 6, "Keeping the frame rate"): each
 * costs 0.3 to 0.6 ms at this size, so the few nearest the camera are lit, from the lamps and the
 * units' headlights. There are always this many in the scene, unlit when there's nothing to light,
 * so a change in how many are needed never recompiles a shader.
 */
export const REAL_LIGHTS = 4;

/** How fast the camera eases to where it should be, a second, and to a train it's following. */
const EASE = 3.2;
const KEEP_UP = 10;
/** How many pixels off a thing the pointer may be, and still be on it. */
const SPARE_PX = 7;
/** The height of the point the camera looks at. */
const LOOK_UP = 1;
/** What a scene with nothing to ask draws: a board on its own. */
const NOTHING: Frame = { values: null, belief: null, look: WHOLE, following: false };

export function mountScene(container: HTMLElement, options: SceneOptions): SceneHandle {
  const { quality } = options;
  const full = quality === 'full';
  const canvas = document.createElement('canvas');
  canvas.className = 'scene-canvas';
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
  });
  container.append(canvas);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.info.autoReset = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(night.sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  pmrem.dispose();
  scene.environment = environment;
  scene.environmentIntensity = 0.12;

  scene.add(new THREE.HemisphereLight(night.skyLight, night.bounce, 0.5));
  const moon = new THREE.DirectionalLight(night.moon, 2.1);
  moon.castShadow = true;
  moon.shadow.mapSize.set(full ? 4096 : 1024, full ? 4096 : 1024);
  moon.shadow.bias = -0.0003;
  moon.shadow.normalBias = 0.05;
  moon.shadow.radius = 3;
  scene.add(moon, moon.target);
  const rim = new THREE.DirectionalLight(night.skyLight, 0.4);
  rim.position.set(-24, 14, -30);
  scene.add(rim);
  const pool = Array.from({ length: REAL_LIGHTS }, () => {
    const l = new THREE.PointLight(night.lamp, 0, 8, 1.7);
    scene.add(l);
    return l;
  });

  const camera = new THREE.PerspectiveCamera(24, 1, 10, 700);
  /** Where the camera is, easing to where the frame looks from. A distance of 0 is not yet set. */
  const rig = { az: WHOLE.round, el: WHOLE.tilt, dist: 0 };
  const target = new THREE.Vector3(0, LOOK_UP, 0);
  const post = createPost(renderer, scene, camera, quality);

  // Each area's board is kept once built, so moving back to it is instant. A board with no track
  // isn't an area's, and goes when another is drawn.
  let board: Board | null = null;
  let spec: BoardSpec | null = null;
  const kept = new Map<AreaId, Board>();
  let builds = 0;
  let buildMs = 0;
  const setBoard = (next: BoardSpec, coming?: Coming) => {
    if (board !== null) {
      if ([...kept.values()].includes(board)) board.root.removeFromParent();
      else board.dispose();
    }
    const area = next.track?.area;
    let b = area === undefined ? undefined : kept.get(area);
    const fresh = b === undefined;
    if (b === undefined) {
      const started = performance.now();
      b = buildBoard(next, quality);
      buildMs = performance.now() - started;
      builds++;
      if (area !== undefined) kept.set(area, b);
    }
    board = b;
    spec = next;
    scene.add(b.root);
    if (fresh) post.warm();
    if (coming === undefined) return;
    if (coming.cut) rig.dist = 0;
    else if (coming.from !== null) {
      target.set(coming.from.at[0], LOOK_UP, coming.from.at[1]);
      rig.dist = wholeOff() * coming.from.zoom;
    }
  };
  const dropBoard = () => {
    if (board !== null && ![...kept.values()].includes(board)) board.dispose();
    for (const b of kept.values()) b.dispose();
    kept.clear();
    board = null;
    spec = null;
  };

  // ---------- the moon's shadows, fitted to the view, and the few real lights ----------
  let shadowFit: ShadowFit = { width: 0, height: 0, texel: 0 };
  const fitMoon = () => {
    const [w, d] = spec?.size ?? [58, 45];
    shadowFit = fitShadow(moon, MOON_DIR, footprint(camera, w, d));
  };
  const near = (a: THREE.Vector3, b: THREE.Vector3) =>
    a.distanceToSquared(camera.position) - b.distanceToSquared(camera.position);
  let lit = 0;
  let spotCount = 0;
  const light = () => {
    const spots = board?.lightSpots() ?? { lamps: [], heads: [] };
    spotCount = spots.lamps.length + spots.heads.length;
    const wanted = [
      ...spots.lamps.map((at) => ({ at, lamp: true })),
      ...spots.heads.map((at) => ({ at, lamp: false })),
    ].sort((a, b) => near(a.at, b.at));
    lit = 0;
    for (const [i, l] of pool.entries()) {
      const w = wanted[i];
      l.intensity = w === undefined ? 0 : w.lamp ? 6 : 5;
      if (w === undefined) continue;
      lit++;
      l.position.copy(w.at);
      l.color.set(w.lamp ? night.lamp : night.headlight);
      l.distance = w.lamp ? 8 : 7;
    }
  };

  // ---------- size, and the camera's distance to fit the board ----------
  let width = 1;
  let height = 1;
  let scale = 1;
  const resize = () => {
    // Behind Backstage's tab it has no size, and keeps the one it had.
    if (container.clientWidth === 0 || container.clientHeight === 0) return;
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const ratio = full ? Math.max(0.75, Math.min(window.devicePixelRatio, 2) * scale) : 1;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    post.resize(width, height, ratio);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  /** How far off the whole of the board drawn is. */
  const wholeOff = () =>
    wholeDistance(spec?.size ?? [58, 45], THREE.MathUtils.degToRad(camera.fov), camera.aspect);

  /**
   * Moves the camera toward where the frame looks from, over `dt` seconds, or straight there for
   * null. It sways a little, less the nearer it is.
   */
  const aim = (time: number, look: CameraView, following: boolean, dt: number | null) => {
    const ease = (rate: number) => (dt === null || rig.dist <= 0 ? 1 : 1 - Math.exp(-dt * rate));
    const k = ease(EASE);
    const keep = ease(following ? KEEP_UP : EASE);
    rig.az += (look.round + Math.sin(time * 0.17) * 0.035 * look.zoom - rig.az) * k;
    rig.el += (look.tilt + Math.sin(time * 0.23) * 0.012 * look.zoom - rig.el) * k;
    target.x += (look.at[0] - target.x) * keep;
    target.z += (look.at[1] - target.z) * keep;
    rig.dist += (wholeOff() * look.zoom - rig.dist) * k;
    camera.position.set(
      target.x + Math.sin(rig.az) * Math.cos(rig.el) * rig.dist,
      target.y + Math.sin(rig.el) * rig.dist,
      target.z + Math.cos(rig.az) * Math.cos(rig.el) * rig.dist,
    );
    camera.lookAt(target);
  };

  let ambient = 0;
  let frames = 0;
  let shown: SceneValues | null = null;
  let still = false;
  const draw = (dt: number, snap = false) => {
    const { values, belief, look, following } = options.frame?.() ?? NOTHING;
    shown = values;
    board?.show(values);
    board?.tint(belief);
    board?.tick(dt, ambient, still);
    aim(ambient, look, following, snap ? null : dt);
    fitMoon();
    light();
    renderer.info.reset();
    post.render(ambient, rig.dist);
    frames++;
  };

  // ---------- the loop: only while on screen, the page is visible, and time isn't held ----------
  const timer = new THREE.Timer();
  let slow = 0;
  let held = false;
  let onScreen = false;
  const frame = (now: number) => {
    timer.update(now);
    const raw = timer.getDelta();
    const dt = Math.min(raw, 0.05);
    // Looks come first, but a machine that can't hold about 30 fps steps its resolution down.
    if (full && frames > 120 && raw < 0.5) {
      slow = raw > 1 / 26 ? slow + 1 : Math.max(0, slow - 2);
      if (slow > 90 && scale > 0.5) {
        scale -= 0.125;
        slow = 0;
        resize();
      }
    }
    if (!still) ambient += dt;
    draw(dt);
  };
  const run = () => {
    const go = onScreen && !held && document.visibilityState === 'visible';
    if (go) timer.reset();
    renderer.setAnimationLoop(go ? frame : null);
  };
  const seen = new IntersectionObserver((entries) => {
    onScreen = entries.some((e) => e.isIntersecting);
    run();
  });
  seen.observe(container);
  document.addEventListener('visibilitychange', run);

  setBoard(options.board);

  const probe: SceneProbe = {
    info: () => ({
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs?.length ?? 0,
      triangles: renderer.info.render.triangles,
      calls: renderer.info.render.calls,
      frames,
      board:
        spec === null
          ? null
          : {
              seed: spec.seed,
              size: spec.size,
              area: spec.track?.area ?? null,
              sections: [...(board?.track?.sections ?? [])],
              points: board?.track?.points.size ?? 0,
              signals: board?.track?.signals.size ?? 0,
              trains: board?.trains() ?? [],
              fallen: board?.fallen() ?? [],
              blades: Object.fromEntries(
                [...(board?.track?.points ?? [])].map(([id, p]) => [id, p.blade]),
              ),
              lamps: Object.fromEntries(
                [...(board?.track?.signals ?? [])].map(([id, s]) => [id, s.lit]),
              ),
              tints: board?.tints() ?? null,
              count: board === null ? EMPTY_COUNT : countOf(board.root),
            },
      lights: lit,
      lightSpots: spotCount,
      shadow: shadowFit,
      kept: [...kept].map(([area, b]) => ({ area, bytes: bytesOf(b.root) })),
      builds,
      buildMs,
    }),
    build: setBoard,
    drop: dropBoard,
    values: () => shown,
    camera: () => ({
      distance: rig.dist,
      whole: wholeOff(),
      at: [target.x, target.z],
      round: rig.az,
      tilt: rig.el,
    }),
    onPage([x, up, y]) {
      camera.updateMatrixWorld();
      const p = new THREE.Vector3(x, up, y).project(camera);
      return [((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height];
    },
    countBoard(spec, q) {
      const b = buildBoard(spec, q);
      const count = countOf(b.root);
      b.dispose();
      return count;
    },
    hold(time) {
      held = time !== null;
      if (time !== null) ambient = time;
      run();
    },
    snapshot() {
      draw(0, true);
      const gl = renderer.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const pixels = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return { hash: fnv(pixels), spread: spreadOf(pixels) };
    },
  };

  return {
    setBoard,
    ray(x, y) {
      camera.updateMatrixWorld();
      const from = camera.position;
      const p = new THREE.Vector3((x / width) * 2 - 1, 1 - (y / height) * 2, 0.5);
      p.unproject(camera).sub(from).normalize();
      const pixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / height;
      return {
        from: [from.x, from.y, from.z],
        toward: [p.x, p.y, p.z],
        spread: pixel * SPARE_PX,
      };
    },
    ground({ from, toward }) {
      if (toward[1] >= -1e-6) return null;
      const t = -from[1] / toward[1];
      return [from[0] + toward[0] * t, from[2] + toward[2] * t];
    },
    setStill(on) {
      still = on;
    },
    probe,
    dispose() {
      renderer.setAnimationLoop(null);
      seen.disconnect();
      observer.disconnect();
      document.removeEventListener('visibilitychange', run);
      dropBoard();
      post.dispose();
      environment.dispose();
      moon.dispose();
      for (const l of pool) l.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}

const EMPTY_COUNT: BoardCount = { triangles: 0, shadows: 0, meshes: 0, units: 0 };

/** What a board draws in one pass, counted over its visible meshes, instances included. */
export function countOf(root: THREE.Object3D): BoardCount {
  let triangles = 0;
  let shadows = 0;
  let meshes = 0;
  let units = 0;
  const visit = (o: THREE.Object3D, unit: boolean) => {
    if (!o.visible) return;
    const isUnit = unit || o.userData.unit === true;
    if (o instanceof THREE.Mesh) {
      const g = o.geometry as THREE.BufferGeometry;
      const drawn = g.index === null ? g.getAttribute('position').count : g.index.count;
      let n = Math.min(drawn, g.drawRange.count) / 3;
      if (o instanceof THREE.InstancedMesh) n *= o.count;
      else if (g instanceof THREE.InstancedBufferGeometry) n *= g.instanceCount;
      triangles += n;
      if (o.castShadow) shadows += n;
      if (isUnit) units += n;
      meshes++;
    }
    for (const c of o.children) visit(c, isUnit);
  };
  visit(root, false);
  return { triangles: Math.round(triangles), shadows: Math.round(shadows), meshes, units };
}

/** Roughly what a board holds on the GPU, in bytes: its geometries' buffers and its textures. */
function bytesOf(root: THREE.Object3D): number {
  const seen = new Set<unknown>();
  let bytes = 0;
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    for (const a of [...Object.values(g.attributes), g.index]) {
      if (a === null || seen.has(a)) continue;
      seen.add(a);
      if ('array' in a) bytes += (a.array as ArrayLike<number> & { byteLength: number }).byteLength;
    }
    if (o instanceof THREE.InstancedMesh && !seen.has(o.instanceMatrix)) {
      seen.add(o.instanceMatrix);
      bytes += o.instanceMatrix.array.byteLength;
    }
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      for (const v of Object.values(m as object)) {
        if (!(v instanceof THREE.Texture) || seen.has(v)) continue;
        seen.add(v);
        const image = v.image as { width?: number; height?: number } | null;
        bytes += (image?.width ?? 0) * (image?.height ?? 0) * 4 * 1.33;
      }
    }
  });
  return Math.round(bytes);
}

/** FNV-1a over a frame's pixels: equal frames hash equal. */
function fnv(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** How much a frame's brightness varies, from 0 for a flat colour: a board isn't flat. */
function spreadOf(pixels: Uint8Array): number {
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let i = 0; i < pixels.length; i += 4 * 7) {
    const l = ((pixels[i] ?? 0) + (pixels[i + 1] ?? 0) + (pixels[i + 2] ?? 0)) / 3;
    sum += l;
    sq += l * l;
    n++;
  }
  const mean = sum / Math.max(1, n);
  return Math.sqrt(clamp(sq / Math.max(1, n) - mean * mean, 0, Infinity));
}
