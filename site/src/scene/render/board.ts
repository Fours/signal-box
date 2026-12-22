// A board, built from its size and seed. Little Railway placed its farm, village, pond, hills and
// hero trees by hand around its two loops; here nothing is placed in code for one board, and every
// board's scenery comes from its seed, in the same way: hills toward the edges, a pond, fields with
// hedges, a farm with its animals, a village round a well, woods, and trees, bushes, rocks and
// grass scattered over what's left (decision 0027). The track goes down first, if the board has
// any, and keeps the scenery off it, the hills too (milestone 6, T3). Totals stay near Little Railway's own, so a board twice its table's area has its scenery at
// about half the density, and draws about as many triangles (milestone 6, "Keeping the frame
// rate").
import * as THREE from 'three';
import type { SectionId } from 'signal-box';
import type { Belief, BoardSpec, SceneValues } from '../model/index.ts';
import { Animals } from './animals.ts';
import { buildFallen } from './fallen.ts';
import { Ground } from './ground.ts';
import { bake, grp, Kit, TAU, type Quality } from './kit.ts';
import { Nature, type Pond } from './nature.ts';
import { buildOverlay } from './overlay.ts';
import { night } from './palette.ts';
import { Buildings } from './scenery.ts';
import { buildTrack, type TrackParts } from './track.ts';
import { buildTrains, type TrainsDrawn } from './trains.ts';

/** A board built and ready to draw. */
export interface Board {
  readonly root: THREE.Group;
  readonly w: number;
  readonly d: number;
  /** Its track's parts, driven by the scene's values, or null if it has no track. */
  readonly track: TrackParts | null;
  /**
   * Draws the railway on it as the values have it: trains, blades, lamps, and what lies on the line
   * (decision 0029).
   */
  show(values: SceneValues | null): void;
  /** Tints its track as the interlocking believes it, or not at all for null (T6). */
  tint(belief: Readonly<Record<SectionId, Belief>> | null): void;
  /** The tints it drew last, for the probe. */
  tints(): Readonly<Record<SectionId, Belief>> | null;
  /** The trains it drew last, for the probe. */
  trains(): readonly TrainsDrawn[];
  /** The sections it drew something lying on last, for the probe. */
  fallen(): readonly SectionId[];
  /**
   * Where a real light may stand on it: its lamps', fixed, and its units' headlights', as last
   * drawn. The scene lights only the few nearest the camera (T5).
   */
  lightSpots(): {
    readonly lamps: readonly THREE.Vector3[];
    readonly heads: readonly THREE.Vector3[];
  };
  /**
   * Steps everything on the board that moves, to the scene's ambient time. `still` holds what
   * moves of itself, the trees and the animals, for a visitor who asks for less motion.
   */
  tick(dt: number, time: number, still?: boolean): void;
  /** Disposes every geometry, material and texture the board made. */
  dispose(): void;
}

/** Faces a building at (x, z) toward (tx, tz). */
const face = (x: number, z: number, tx: number, tz: number) => Math.atan2(tx - x, tz - z);

/** The scene's scale, metres to a unit, for a board whose spec doesn't say: the network's. */
const DEFAULT_SCALE = 8.5;

/** How much of Little Railway's scenery each quality draws. */
const SHARE: Record<Quality, number> = { full: 1, low: 0.3 };

export function buildBoard(spec: BoardSpec, quality: Quality): Board {
  const { seed, size } = spec;
  const [w, d] = size;
  const k = new Kit(seed, quality);
  const ground = new Ground(w, d);
  const root = grp();
  const nature = new Nature(k, ground);
  const buildings = new Buildings(k, ground);
  const animals = new Animals(k, ground);
  const share = SHARE[quality];

  /** A free spot for something `r` across, or null if none turns up. */
  const spot = (r: number): [number, number] | null => {
    for (let i = 0; i < 400; i++) {
      const x = k.rr(-w / 2, w / 2);
      const z = k.rr(-d / 2, d / 2);
      if (ground.free(x, z, r)) return [x, z];
    }
    return null;
  };

  const scatter = (count: number, r: number, fn: (x: number, z: number) => void) => {
    let made = 0;
    for (let i = 0; i < count * 40 && made < count; i++) {
      const x = k.rr(-w / 2, w / 2);
      const z = k.rr(-d / 2, d / 2);
      if (!ground.free(x, z, r)) continue;
      fn(x, z);
      made++;
    }
  };

  // ----- the track, first, so everything else keeps off it -----
  const track =
    spec.track === undefined
      ? null
      : buildTrack(k, ground, buildings, root, spec.track, new Set(spec.platforms ?? []));

  // ----- hills, toward the board's edges, where trees grow on them, and never under the track -----
  const hills = Math.max(2, Math.round((w * d) / 1000));
  for (let i = 0, tries = 0; i < hills && tries < hills * 20; tries++) {
    const edge = k.rand() < 0.5;
    const x = edge
      ? Math.sign(k.rand() - 0.5) * k.rr(w * 0.3, w * 0.45)
      : k.rr(-w * 0.45, w * 0.45);
    const z = edge
      ? k.rr(-d * 0.45, d * 0.45)
      : Math.sign(k.rand() - 0.5) * k.rr(d * 0.3, d * 0.45);
    const r = k.rr(3.2, 5.8);
    const h = k.rr(1.2, 2.5);
    if (ground.nearTrack(x, z, r + 2.5) < r + 2.5) continue;
    ground.hills.push({ x, z, r, h });
    i++;
  }

  // ----- a pond -----
  const pondAt = spot(4.5);
  if (pondAt !== null) {
    const pond: Pond = { x: pondAt[0], z: pondAt[1], rx: k.rr(2.2, 3.2), rz: k.rr(1.6, 2.3) };
    nature.pond(root, pond);
    root.add(animals.duck(pond, night.furLight, 1.1, 0));
    for (let i = 1; i <= 2; i++) root.add(animals.duck(pond, night.furWarm, 0.6, 0.28 + i * 0.2));
  }

  // ----- the farm: a barn, a silo, hay, a tractor, a fenced pasture and a pig pen -----
  const farm = spot(9);
  if (farm !== null) {
    const [fx, fz] = farm;
    const yard = k.rand() * TAU;
    const ox = Math.cos(yard);
    const oz = Math.sin(yard);
    buildings.place(root, buildings.barn(), fx, fz, face(fx, fz, fx + ox * 6, fz + oz * 6), 3.3);
    buildings.place(root, buildings.silo(), fx - oz * 4, fz + ox * 4, k.rand() * TAU, 1.4);
    ground.patch(fx + ox * 3, fz + oz * 3, 3.4, 2.4, night.path, 0.8, yard);
    buildings.place(
      root,
      buildings.tractor(),
      fx + ox * 4 + oz * 1.5,
      fz + oz * 4 - ox * 1.5,
      k.rand() * TAU,
      1.2,
    );
    for (const [r, along] of [
      [0.72, 0],
      [0.62, 1.2],
      [0.55, 2.2],
    ] as const) {
      buildings.place(
        root,
        buildings.haystack(r),
        fx + oz * (4 + along),
        fz - ox * (4 + along),
        k.rand() * TAU,
        0.9,
      );
    }
    // The pasture, its fence open at a gate, with cows and sheep in it.
    const px = fx + ox * 9;
    const pz = fz + oz * 9;
    if (ground.free(px, pz, 3)) {
      const fence: [number, number][] = [];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + 0.2;
        fence.push([px + Math.cos(a) * 4.0, pz + Math.sin(a) * 2.7]);
      }
      buildings.fence(root, fence, true, undefined, 10);
      ground.patch(px, pz, 3.9, 2.6, night.turfLight, 0.5);
      ground.block(px, pz, 3.6);
      animals.put(root, animals.cow(), px - 1.6, pz - 0.6, k.rand() * TAU, 1.1);
      animals.put(root, animals.cow(night.furWarm), px + 1.8, pz + 1.1, k.rand() * TAU, 1.05);
      animals.put(root, animals.sheep(), px + 2.4, pz - 1.1, k.rand() * TAU);
      animals.put(root, animals.sheep(), px - 2.6, pz + 1.2, k.rand() * TAU, 0.9);
    }
    // The pig pen, on the barn's other side.
    const qx = fx - ox * 6;
    const qz = fz - oz * 6;
    if (ground.free(qx, qz, 1.8)) {
      const pen: [number, number][] = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        pen.push([qx + Math.cos(a) * 1.75, qz + Math.sin(a) * 1.55]);
      }
      buildings.fence(root, pen, true, buildings.wood);
      ground.patch(qx, qz, 1.9, 1.7, night.ploughed, 0.95);
      ground.block(qx, qz, 1.9);
      animals.put(root, animals.pig(), qx - 0.5, qz - 0.2, k.rand() * TAU);
      animals.put(root, animals.pig(), qx + 0.6, qz + 0.4, k.rand() * TAU, 0.8);
    }
  }

  // ----- the village: houses round a well, lamps, benches and a dog -----
  const village = spot(8);
  if (village !== null) {
    const [vx, vz] = village;
    ground.patch(vx, vz, 2.6, 2.4, night.path, 0.9);
    buildings.place(root, buildings.well(), vx, vz, k.rand() * TAU, 1.7);
    const houses = 4 + Math.floor(k.rand() * 2);
    const a0 = k.rand() * TAU;
    for (let i = 0; i < houses; i++) {
      const a = a0 + (i / houses) * TAU + k.rr(-0.2, 0.2);
      const r = k.rr(5.4, 6.6);
      const x = vx + Math.cos(a) * r;
      const z = vz + Math.sin(a) * r * 0.85;
      if (!ground.free(x, z, 1.6)) continue;
      const ry = face(x, z, vx, vz);
      buildings.place(root, buildings.someHouse(), x, z, ry, 2.25);
      ground.path(
        [
          [x + Math.sin(ry) * 1.3, z + Math.cos(ry) * 1.3],
          [(x + vx) / 2 + 0.3, (z + vz) / 2],
          [vx, vz],
        ],
        0.8,
      );
    }
    for (const a of [a0 + TAU / (houses * 2), a0 + TAU / (houses * 2) + Math.PI]) {
      const x = vx + Math.cos(a) * 2.6;
      const z = vz + Math.sin(a) * 2.4;
      buildings.place(root, buildings.lampPost(), x, z, 0, 0.3);
      buildings.place(
        root,
        buildings.bench(),
        x + Math.cos(a) * 0.9,
        z + Math.sin(a) * 0.9,
        face(x, z, vx, vz),
        0.6,
      );
    }
    animals.put(root, animals.dog(), vx + 1.4, vz - 1.2, k.rand() * TAU, 1.05);
    // The chapel stands a little apart, on rising ground if there is any.
    const hill = ground.hills.find(
      (h) => Math.hypot(h.x - vx, h.z - vz) < 22 && ground.free(h.x, h.z, 2.2),
    );
    const chapelAt: [number, number] | null = hill === undefined ? spot(2.6) : [hill.x, hill.z];
    if (chapelAt !== null) {
      const [cx, cz] = chapelAt;
      buildings.place(
        root,
        buildings.chapel(),
        cx,
        cz,
        face(cx, cz, vx, vz),
        2.3,
        ground.y(cx, cz) - 0.35,
      );
    }
  }

  // ----- fields, each with a hedge along its sides, a scarecrow in one, a windmill by them -----
  const fields = Math.max(2, Math.round((w * d) / 1600));
  let scarecrow = false;
  for (let i = 0; i < fields; i++) {
    const fw = k.rr(8, 14);
    const fd = k.rr(5, 8.5);
    const at = spot(Math.max(fw, fd) / 2);
    if (at === null) continue;
    const [x, z] = at;
    const rot = k.rr(-0.5, 0.5) + (k.rand() < 0.5 ? 0 : Math.PI / 2);
    const crop = k.rand() < 0.55;
    ground.field(x, z, fw, fd, rot, crop);
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    // In the texture's frame, x goes right and z goes down, so the rotation is the canvas's.
    const toBoard = (u: number, v: number): [number, number] => [
      x + u * cos - v * sin,
      z + u * sin + v * cos,
    ];
    for (let u = -fw / 2 + 1; u <= fw / 2 - 1; u += 2) {
      for (let v = -fd / 2 + 1; v <= fd / 2 - 1; v += 2) ground.block(...toBoard(u, v), 1.2);
    }
    // A hedge along a long side and a short one.
    for (let u = -fw / 2; u <= fw / 2; u += 1.3) {
      const [hx, hz] = toBoard(u, -fd / 2 - 0.8);
      if (ground.free(hx, hz, 0.2)) nature.bush(hx, hz, k.rr(0.55, 0.8));
    }
    for (let v = -fd / 2; v <= fd / 2; v += 1.3) {
      const [hx, hz] = toBoard(fw / 2 + 0.8, v);
      if (ground.free(hx, hz, 0.2)) nature.bush(hx, hz, k.rr(0.55, 0.8));
    }
    if (crop && !scarecrow) {
      scarecrow = true;
      buildings.place(root, buildings.scarecrow(), x, z, k.rand() * TAU);
    }
  }
  const mill = spot(2);
  if (mill !== null)
    buildings.place(root, buildings.windmill(), mill[0], mill[1], k.rand() * TAU, 1.9);

  // ----- a cottage or two on their own -----
  for (let i = 0; i < 2; i++) {
    const c = spot(2.6);
    if (c === null) continue;
    buildings.place(root, buildings.someHouse(), c[0], c[1], k.rand() * TAU, 2.2);
  }

  // ----- woods: clumps of firs and broadleaves, firs on the hills -----
  for (let i = 0; i < 3; i++) {
    const c = spot(4);
    if (c === null) continue;
    const firs = k.rand() < 0.5;
    for (let n = 0; n < Math.round(12 * share) + 2; n++) {
      const a = k.rand() * TAU;
      const r = Math.sqrt(k.rand()) * 6;
      const x = c[0] + Math.cos(a) * r;
      const z = c[1] + Math.sin(a) * r * 0.8;
      if (!ground.free(x, z, 0.6)) continue;
      if (firs || k.rand() < 0.3) nature.pine(x, z, k.rr(0.75, 1.3));
      else nature.tree(x, z, k.rr(0.8, 1.2));
    }
  }
  for (const h of ground.hills) {
    for (let n = 0; n < Math.round(3 * share) + 1; n++) {
      const a = k.rand() * TAU;
      const x = h.x + Math.cos(a) * h.r * 0.5 * k.rand();
      const z = h.z + Math.sin(a) * h.r * 0.5 * k.rand();
      if (ground.free(x, z, 0.7)) nature.pine(x, z, k.rr(0.9, 1.4));
    }
  }

  // ----- scattered over what's left, as many as Little Railway has on its table -----
  scatter(Math.round(26 * share), 1.0, (x, z) => {
    nature.tree(x, z, k.rr(0.7, 1.1));
  });
  scatter(Math.round(6 * share), 0.9, (x, z) => {
    nature.tree(x, z, 0.85, true);
  });
  scatter(Math.round(28 * share), 0.8, (x, z) => {
    nature.pine(x, z, k.rr(0.65, 1.0));
  });
  scatter(Math.round(80 * share), 0.45, (x, z) => {
    nature.bush(x, z, k.rr(0.6, 1.05));
  });
  scatter(Math.round(70 * share), 0.3, (x, z) => {
    nature.rock(x, z, k.rr(0.18, 0.42));
  });

  // ----- wild animals: rabbits, a fox, deer on the hills -----
  for (let i = 0; i < 4; i++) {
    const c = spot(1.2);
    if (c !== null)
      root.add(animals.bunny(c[0], c[1], i % 2 === 0 ? night.furWarm : night.furLight));
  }
  const fox = spot(0.8);
  if (fox !== null) animals.put(root, animals.dog(true), fox[0], fox[1], k.rand() * TAU);
  for (const h of ground.hills.slice(0, 3)) {
    const x = h.x + k.rr(-1, 1);
    const z = h.z + k.rr(-1, 1);
    if (ground.free(x, z, 0.6))
      animals.put(root, animals.deer(), x, z, k.rand() * TAU, k.rr(0.8, 1.05));
  }

  nature.grassOver(Math.round(8000 * share));
  nature.build(root);
  ground.build(k, root);
  bake(root);

  // ----- the trains, moved each frame, so after the bake -----
  const trains =
    spec.track === undefined
      ? null
      : buildTrains(k, root, spec.track.area, spec.metresPerUnit ?? DEFAULT_SCALE);

  // ----- what falls on the line -----
  const fallen = spec.track === undefined ? null : buildFallen(k, root, spec.track.area);

  // ----- the overlay, for what the interlocking believes, off until it's asked for -----
  const overlay = spec.track === undefined ? null : buildOverlay(k, root, spec.track);

  // ----- the lamps' places, left by the bake, where the scene may put a real light -----
  root.updateMatrixWorld(true);
  const lamps: THREE.Vector3[] = [];
  root.traverse((o) => {
    if (o.userData.lightSpot === true) lamps.push(o.getWorldPosition(new THREE.Vector3()));
  });

  return {
    root,
    w,
    d,
    track,
    show(values) {
      trains?.show(values);
      if (track === null || values === null) return;
      fallen?.show(values);
      for (const [id, blades] of track.points) {
        const blade = values.blades[id];
        if (blade !== undefined && blade !== blades.blade) blades.set(blade);
      }
      for (const [id, lamps] of track.signals) {
        const lamp = values.lamps[id] ?? 'danger';
        if (lamp !== lamps.lit) lamps.set(lamp);
      }
    },
    tint(belief) {
      overlay?.show(belief);
    },
    tints: () => overlay?.drawn() ?? null,
    trains: () => trains?.drawn() ?? [],
    fallen: () => fallen?.drawn() ?? [],
    lightSpots: () => ({ lamps, heads: trains?.headlights() ?? [] }),
    tick(dt, time, still = false) {
      trains?.tick(dt, time, still);
      if (still) return;
      k.wind.value = time;
      for (const f of k.ticks) f(dt, time);
    },
    dispose() {
      root.removeFromParent();
      k.dispose(root);
    },
  };
}
