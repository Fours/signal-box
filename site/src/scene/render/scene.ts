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
import type { BoardSpec, SceneValues } from '../model/index.ts';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildBoard, type Board } from './board.ts';
import type { TrainsDrawn } from './trains.ts';
import { clamp, type Quality } from './kit.ts';
import { night } from './palette.ts';
import { createPost } from './post.ts';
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
  /** Each set of points' blades, and each signal's lit lamp, as drawn last frame. */
  readonly blades: Readonly<Record<PointsId, number>>;
  readonly lamps: Readonly<Record<SignalId, Aspect>>;
}

export interface SceneOptions {
  readonly quality: Quality;
  readonly board: BoardSpec;
  /**
   * What the railway looks like now, asked each frame: the adapter's values, from the views
   * (decision 0029), or null before there are any. The scene keeps nothing of the railway's own.
   */
  readonly values?: () => SceneValues | null;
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
  /** The values the last frame drew, as the adapter gave them. */
  values(): SceneValues | null;
}

export interface SceneHandle {
  setBoard(spec: BoardSpec): void;
  readonly probe: SceneProbe;
  dispose(): void;
}

/** The camera's heights over the board, from low to high, as Little Railway's. */
const ELEVATIONS = [0.42, 0.62, 0.9] as const;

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

  const camera = new THREE.PerspectiveCamera(24, 1, 10, 700);
  const rig = { side: 0, tilt: 1, az: Math.PI / 4, el: ELEVATIONS[1] as number, dist: 0 };
  const target = new THREE.Vector3(0, 1.0, 0.5);
  const post = createPost(renderer, scene, camera, quality);

  let board: Board | null = null;
  let spec: BoardSpec | null = null;
  const setBoard = (next: BoardSpec) => {
    board?.dispose();
    board = buildBoard(next, quality);
    spec = next;
    scene.add(board.root);
    fitMoon(next.size);
  };
  const dropBoard = () => {
    board?.dispose();
    board = null;
    spec = null;
  };
  /** The moon's shadow camera over the whole board, until T5 fits it to the view. */
  const fitMoon = ([w, d]: readonly [number, number]) => {
    const r = Math.hypot(w, d) / 2 + 4;
    const sc = moon.shadow.camera;
    sc.left = -r;
    sc.right = r;
    sc.top = r;
    sc.bottom = -r;
    sc.near = 5;
    sc.far = r * 4;
    sc.updateProjectionMatrix();
    moon.position.copy(MOON_DIR).multiplyScalar(r * 1.8);
  };

  // ---------- size, and the camera's distance to fit the board ----------
  let width = 1;
  let height = 1;
  let scale = 1;
  const resize = () => {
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

  const fitDistance = () => {
    const [w, d] = spec?.size ?? [58, 45];
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    return Math.max((w + 8) / (2 * t * camera.aspect), (d * 0.9) / (2 * t));
  };

  /** Moves the camera toward where the rig wants it, by `k` of the way: 1 snaps it there. */
  const aim = (time: number, k: number) => {
    rig.az += (Math.PI / 4 + (rig.side * Math.PI) / 2 + Math.sin(time * 0.17) * 0.035 - rig.az) * k;
    const el = ELEVATIONS[rig.tilt] ?? ELEVATIONS[1];
    rig.el += (el + Math.sin(time * 0.23) * 0.012 - rig.el) * k;
    const want = fitDistance();
    if (Number.isFinite(want))
      rig.dist =
        rig.dist > 0 && Number.isFinite(rig.dist) ? rig.dist + (want - rig.dist) * k : want;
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
  const draw = (dt: number, k: number) => {
    shown = options.values?.() ?? null;
    board?.show(shown);
    board?.tick(dt, ambient);
    aim(ambient, k);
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
    ambient += dt;
    draw(dt, 1 - Math.exp(-dt * 3.2));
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
              blades: Object.fromEntries(
                [...(board?.track?.points ?? [])].map(([id, p]) => [id, p.blade]),
              ),
              lamps: Object.fromEntries(
                [...(board?.track?.signals ?? [])].map(([id, s]) => [id, s.lit]),
              ),
            },
    }),
    build: setBoard,
    drop: dropBoard,
    values: () => shown,
    hold(time) {
      held = time !== null;
      if (time !== null) ambient = time;
      run();
    },
    snapshot() {
      draw(0, 1);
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
      renderer.dispose();
      canvas.remove();
    },
  };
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
