// A board's track, drawn from its sampled paths (milestone 6, T3, decision 0028): ballast, rails
// and sleepers swept along each section as Little Railway's tracks.ts swept them along its two
// loops; at points, the switch blades and a frog; at the diamond, a timber deck on a pad of
// ballast; buffer stops at the platform ends; a portal where the track leaves the board; and a
// signal at each signal, its lamps lit as the plant has them (T4). Nothing here lays the
// track out: the worker sends it laid and sampled, since the page imports only types from
// signal-box. A station stands beside each platform the timetable calls at, and a signal box by
// each area's points.
import * as THREE from 'three';
import type {
  Aspect,
  BoardTrack,
  JointTrack,
  PointsId,
  PointsTrack,
  SectionId,
  SectionTrack,
  SignalId,
  SignalTrack,
} from 'signal-box';
import { bridgesOf } from '../model/index.ts';
import { bankWidth, buildBanks, buildBridge } from './bridge.ts';
import type { Ground } from './ground.ts';
import { at, box, cyl, dyn, grp, mesh, type Kit } from './kit.ts';
import { night } from './palette.ts';
import type { Buildings } from './scenery.ts';

/** Little Railway's track: its gauge, the rail top, its sleepers and the ballast's shoulder. */
export const GAUGE = 1.1;
export const RAIL_Y = 0.36;
const SLEEPER_PITCH = 0.62;
const BALLAST = 1.22;
/** How far scenery keeps from a track's centre line. */
const CLEAR = 2.1;
/** How far a switch blade swings at its tip, and how long it is. */
const BLADE_THROW = 0.11;
const BLADE_LENGTH = 2.6;
/** A platform's edge, out from the track's centre line, and its width. */
const PLATFORM_EDGE = 1.0;
const PLATFORM_WIDTH = 2.2;

type Point = readonly [number, number];
export type Profile = [number, number][];

/** What the scene drives on the track: each turnout's blades and each signal's lamps. */
export interface TrackParts {
  /** Each turnout's blades, from 0 lying normal to 1 lying reverse. */
  readonly points: ReadonlyMap<PointsId, { set(blade: number): void; readonly blade: number }>;
  /** Each signal's lamps: the top one lit for proceed, the bottom one for danger. */
  readonly signals: ReadonlyMap<SignalId, { set(aspect: Aspect): void; readonly lit: Aspect }>;
  /** Each section drawn, by id, with how many samples its path had. */
  readonly sections: ReadonlyMap<SectionId, number>;
}

/**
 * A section's path as frames: a point, its height over the board, its unit tangent and its normal,
 * to the left of travel.
 */
export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly tx: number;
  readonly tz: number;
  readonly nx: number;
  readonly nz: number;
}

export function framesOf(samples: readonly Point[], heights?: readonly number[]): Frame[] {
  return samples.map(([x, z], i) => {
    const a = samples[Math.max(0, i - 1)] ?? [x, z];
    const b = samples[Math.min(samples.length - 1, i + 1)] ?? [x, z];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const tx = (b[0] - a[0]) / len;
    const tz = (b[1] - a[1]) / len;
    // Board y is three's z, south: the left of travel is (tz, −tx).
    return { x, y: heights?.[i] ?? 0, z, tx, tz, nx: tz, nz: -tx };
  });
}

/**
 * Sweeps a cross-section, across and up from the track, along a path's frames, as Little Railway's
 * `sweep`. A profile that changes along it is a function of the frame, with as many points at each.
 */
export function sweep(
  frames: readonly Frame[],
  profile: Profile | ((f: Frame) => Profile),
  closed = false,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const at = typeof profile === 'function' ? profile : () => profile;
  let along = 0;
  for (let i = 0; i < frames.length - 1; i++) {
    const f0 = frames[i];
    const f1 = frames[i + 1];
    if (f0 === undefined || f1 === undefined) continue;
    const step = Math.hypot(f1.x - f0.x, f1.z - f0.z);
    const [here, there] = [at(f0), at(f1)];
    const m = here.length;
    let across = 0;
    for (let k = 0; k < (closed ? m : m - 1); k++) {
      const p = here[k];
      const q = here[(k + 1) % m];
      const p1 = there[k];
      const q1 = there[(k + 1) % m];
      if (p === undefined || q === undefined || p1 === undefined || q1 === undefined) continue;
      const v = (f: Frame, [x, y]: readonly [number, number]) =>
        [f.x + f.nx * x, f.y + y, f.z + f.nz * x] as const;
      const a = v(f0, p);
      const b = v(f0, q);
      const c = v(f1, q1);
      const d = v(f1, p1);
      const next = across + Math.hypot(q[0] - p[0], q[1] - p[1]);
      // Wound so a profile from right to left of travel faces up.
      pos.push(...a, ...b, ...d, ...b, ...c, ...d);
      uv.push(across, along, next, along, across, along + step);
      uv.push(next, along, next, along + step, across, along + step);
      across = next;
    }
    along += step;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

export const rect = (x: number, y: number, w: number, h: number): Profile => [
  [x + w / 2, y],
  [x + w / 2, y + h],
  [x - w / 2, y + h],
  [x - w / 2, y],
];

/** The yaw that turns an object's +z toward (dx, dz). */
export const yaw = (dx: number, dz: number) => Math.atan2(dx, dz);

/** The stretches of a path's frames that `keep` keeps, by index. */
function runsOf(frames: readonly Frame[], keep: (i: number) => boolean): Frame[][] {
  const runs: Frame[][] = [[]];
  frames.forEach((f, i) => {
    if (keep(i)) runs.at(-1)?.push(f);
    else if ((runs.at(-1)?.length ?? 0) > 0) runs.push([]);
  });
  return runs.filter((r) => r.length > 1);
}

/** A bearing's direction on the board: 0 toward −z, 90 toward +x. */
const toward = (bearing: number): Point => {
  const r = (bearing * Math.PI) / 180;
  return [Math.sin(r), -Math.cos(r)];
};

export function buildTrack(
  k: Kit,
  ground: Ground,
  buildings: Buildings,
  root: THREE.Group,
  track: BoardTrack,
  platforms: ReadonlySet<SectionId>,
): TrackParts {
  const ballast = k.mat(night.ballast, { rough: 1, map: k.tex.gravel(0.6, 0.6) });
  const rail = k.mat(night.rail, { rough: 0.42, metal: 0.75, env: 0.7 });
  const sleeper = k.mat(night.sleeper, { rough: 0.85, map: k.tex.wood(1, 0.3) });
  const stone = k.mat(night.stone, { rough: 0.95, map: k.tex.bricks(2, 2) });
  const dark = k.mat(night.tunnel, { rough: 1 });
  const planks = k.mat(night.timber, { rough: 0.85, map: k.tex.planks(1, 4) });
  const iron = k.mat(night.iron, { rough: 0.5, metal: 0.3 });
  const lamp = k.mat(night.glass, { rough: 0.2, env: 1.2 });
  const white = k.paint(night.trim);
  const red = k.paint(night.buffers);

  const frames = new Map<SectionId, Frame[]>();
  for (const s of track.sections) frames.set(s.id, framesOf(s.samples, s.heights));
  const all = track.sections.flatMap((s) => s.samples);
  ground.keepClear(all, CLEAR);
  for (const s of track.sections) {
    const onBoard = (_: Point, i: number) => (s.heights?.[i] ?? 0) < 0.3;
    if (s.heights === undefined) ground.path(s.samples, BALLAST * 2 + 0.5);
    else {
      // Bare earth shows only where the track is on the board, either side of a bridge's banks.
      const up = s.samples.findIndex((p, i) => !onBoard(p, i));
      const down = s.samples.findLastIndex((p, i) => !onBoard(p, i));
      ground.path(s.samples.slice(0, up), BALLAST * 2 + 0.5);
      ground.path(s.samples.slice(down + 1), BALLAST * 2 + 0.5);
      // The banks are wider than the track, so scenery keeps off them too.
      s.samples.forEach(([x, z], i) => {
        const h = s.heights?.[i] ?? 0;
        if (h > 0.3 && i % 3 === 0) ground.block(x, z, bankWidth(h));
      });
    }
  }

  // ----- ballast and rails, swept; sleepers, instanced across the whole board -----
  const ballastProfile: Profile = [
    [BALLAST, 0],
    [0.95, 0.16],
    [-0.95, 0.16],
    [-BALLAST, 0],
  ];
  const bridges = bridgesOf(track);
  const onDeck = (s: SectionTrack, i: number) =>
    bridges.some((b) => b.section === s.id && i > b.from && i < b.to);
  let sleepers = 0;
  for (const s of track.sections) {
    const f = frames.get(s.id) ?? [];
    // Ballast everywhere but on a bridge's deck, and a bank of earth under what's raised.
    for (const run of runsOf(f, (i) => !onDeck(s, i))) {
      root.add(mesh(sweep(run, ballastProfile), ballast));
      if (s.heights !== undefined) buildBanks(k, root, run);
    }
    for (const side of [-1, 1]) {
      root.add(mesh(sweep(f, rect((side * GAUGE) / 2, 0.22, 0.1, RAIL_Y - 0.22), true), rail));
    }
    sleepers += Math.floor(s.length / SLEEPER_PITCH);
  }
  // Plain boxes, a thousand and more of them: rounding they're too small to show costs a lot.
  const sleeperGeo = new THREE.BoxGeometry(1.72, 0.14, 0.3);
  const ties = new THREE.InstancedMesh(sleeperGeo, sleeper, Math.max(1, sleepers));
  ties.castShadow = true;
  ties.receiveShadow = true;
  const dummy = new THREE.Object3D();
  let n = 0;
  for (const s of track.sections) {
    const count = Math.floor(s.length / SLEEPER_PITCH);
    for (let i = 0; i < count; i++) {
      const d = ((i + 0.5) / count) * s.length;
      const [x, z, tx, tz] = along(s, d);
      const [y, slope] = heightAlong(s, d);
      dummy.position.set(
        x,
        y + (onDeck(s, (d / s.length) * (s.samples.length - 1)) ? 0.12 : 0.19),
        z,
      );
      dummy.rotation.set(-Math.atan(slope), yaw(tx, tz) + k.rr(-0.05, 0.05), 0, 'YXZ');
      dummy.updateMatrix();
      ties.setMatrixAt(n++, dummy.matrix);
    }
  }
  ties.count = n;
  root.add(ties);

  // ----- the bridges, where one track passes over another with no crossing -----
  for (const b of bridges) buildBridge(k, root, frames.get(b.section) ?? [], b);

  // ----- points: blades at the toe, drawn at normal, and a frog where the inner rails cross -----
  const points = new Map<PointsId, { set(blade: number): void; readonly blade: number }>();
  for (const p of track.points) points.set(p.id, turnout(p));

  // ----- the diamond: a timber deck between the rails on a pad of ballast -----
  for (const c of track.crossings) {
    const [x, z] = c.at;
    const pad = cyl(2.5, 2.8, 0.17, ballast, 28);
    pad.position.set(x, 0.085, z);
    root.add(pad);
    for (const id of c.sections) {
      const s = track.sections.find((t) => t.id === id);
      if (s === undefined) continue;
      const [, , tx, tz] = along(s, nearestAlong(s, c.at));
      root.add(at(box(0.78, 0.1, 2.9, planks, 0.03), x, 0.27, z, 0, yaw(tx, tz) + Math.PI / 2, 0));
    }
  }

  // ----- the ends: buffer stops at the platforms, a portal where the track leaves the board -----
  for (const j of track.joints) {
    if (j.end === null) continue;
    if (j.end.kind === 'buffers') bufferStop(j);
    else portal(j);
  }

  // ----- signals: a mast to the left of the line, its head facing the trains it speaks to -----
  const proceed = k.mat(night.lampProceed, { emissive: night.lampProceed, emissiveIntensity: 4 });
  const danger = k.mat(night.lampDanger, { emissive: night.lampDanger, emissiveIntensity: 4 });
  const signals = new Map<SignalId, { set(aspect: Aspect): void; readonly lit: Aspect }>();
  for (const s of track.signals) signals.set(s.id, signal(s));

  // ----- a station beside each platform, and a signal box by the area's points -----
  const taken: Point[] = [];
  for (const s of track.sections.filter((t) => platforms.has(t.id))) station(s);
  signalBox();

  return {
    points,
    signals,
    sections: new Map(track.sections.map((s) => [s.id, s.samples.length])),
  };

  // ---------- the pieces ----------

  /** A point `d` along a section's path, and its unit tangent there. */
  function along(s: SectionTrack, d: number): [number, number, number, number] {
    const f = frames.get(s.id) ?? [];
    const step = s.length / Math.max(1, f.length - 1);
    const i = Math.max(0, Math.min(f.length - 2, Math.floor(d / step)));
    const a = f[i];
    const b = f[i + 1] ?? a;
    if (a === undefined || b === undefined) return [0, 0, 1, 0];
    const t = Math.max(0, Math.min(1, d / step - i));
    const tx = b.x - a.x;
    const tz = b.z - a.z;
    const len = Math.hypot(tx, tz) || 1;
    return [a.x + tx * t, a.z + tz * t, tx / len, tz / len];
  }

  /** How high a section's track is `d` along its path, and how steeply it climbs there. */
  function heightAlong(s: SectionTrack, d: number): [number, number] {
    const { heights } = s;
    if (heights === undefined) return [0, 0];
    const step = s.length / Math.max(1, heights.length - 1);
    const i = Math.max(0, Math.min(heights.length - 2, Math.floor(d / step)));
    const [a, b] = [heights[i] ?? 0, heights[i + 1] ?? 0];
    return [a + (b - a) * (d / step - i), (b - a) / step];
  }

  function nearestAlong(s: SectionTrack, [x, z]: Point): number {
    let best = 0;
    let near = Infinity;
    const step = s.length / Math.max(1, s.samples.length - 1);
    s.samples.forEach(([px, pz], i) => {
      const d = Math.hypot(px - x, pz - z);
      if (d < near) {
        near = d;
        best = i * step;
      }
    });
    return best;
  }

  /** A section's samples, in order, out from one of its ends. */
  function outFrom(s: SectionTrack, joint: string): readonly Point[] {
    return s.ends[0] === joint ? s.samples : [...s.samples].reverse();
  }

  function turnout(p: PointsTrack): { set(blade: number): void; readonly blade: number } {
    const [x, z] = p.at;
    const [lx, lz] = toward(p.legs);
    const ry = yaw(lx, lz);
    // To the reverse leg's side, across the line: the left of travel is (lz, −lx).
    const side = p.side === 'left' ? 1 : -1;
    const blades = dyn(grp());
    blades.position.set(x, 0, z);
    blades.rotation.y = ry;
    // The group's +z runs along the legs, and its +x to their left: a blade on each side.
    const pair = [-1, 1].map((s) => {
      const blade = at(box(0.08, 0.12, BLADE_LENGTH, rail, 0.02), 0, 0, BLADE_LENGTH / 2);
      const pivot = grp(blade);
      // Pivoting at its heel, the blade's tip lies against its stock rail or stands off it.
      pivot.position.set((s * GAUGE) / 2 - s * 0.06, 0.3, BLADE_LENGTH);
      pivot.rotation.y = Math.PI;
      blades.add(pivot);
      return { pivot, s };
    });
    root.add(blades);
    // The frog: where the legs' centre lines are a gauge apart, their inner rails cross.
    const normal = track.sections.find((t) => t.id === p.normal);
    const reverse = track.sections.find((t) => t.id === p.reverse);
    if (normal !== undefined && reverse !== undefined) {
      const out = outFrom(reverse, p.joint);
      const straight = outFrom(normal, p.joint);
      const at0 = out.findIndex(([rx, rz], i) => {
        const [nx, nz] = straight[Math.min(i, straight.length - 1)] ?? [rx, rz];
        return Math.hypot(rx - nx, rz - nz) >= GAUGE;
      });
      const r = out[at0];
      const s = straight[Math.min(at0, straight.length - 1)];
      if (r !== undefined && s !== undefined) {
        const frog = box(0.32, 0.1, 1.2, iron, 0.03);
        frog.position.set((r[0] + s[0]) / 2, 0.31, (r[1] + s[1]) / 2);
        frog.rotation.y = ry;
        root.add(frog);
      }
    }
    const open = Math.atan2(BLADE_THROW, BLADE_LENGTH);
    const parts = {
      blade: 0,
      set(blade: number) {
        // A closed blade turns the wheels away from its side: at normal, the one on the reverse
        // leg's side lies closed, and at reverse, the other one does. Between, both swing across.
        parts.blade = blade;
        for (const { pivot, s } of pair) {
          const atNormal = s === side ? 0 : s * open;
          const atReverse = s === -side ? 0 : s * open;
          pivot.rotation.y = Math.PI + atNormal + (atReverse - atNormal) * blade;
        }
      },
    };
    parts.set(0);
    return parts;
  }

  function bufferStop(j: JointTrack): void {
    const [fx, fz] = toward(j.end?.facing ?? 0);
    const [x, z] = j.at;
    const g = grp(
      at(box(2.0, 0.5, 0.36, red, 0.05), 0, 0.72, 0),
      at(box(0.22, 0.9, 0.22, iron, 0.03), -0.8, 0.45, -0.15),
      at(box(0.22, 0.9, 0.22, iron, 0.03), 0.8, 0.45, -0.15),
      at(box(0.12, 0.12, 1.4, iron, 0.02), -0.8, 0.5, 0.6, 0.55, 0, 0),
      at(box(0.12, 0.12, 1.4, iron, 0.02), 0.8, 0.5, 0.6, 0.55, 0, 0),
      at(box(0.3, 0.18, 0.04, white, 0.02), 0, 0.98, -0.2),
    );
    for (const s of [-1, 1]) {
      g.add(at(cyl(0.16, 0.16, 0.3, iron, 14), s * (GAUGE / 2), 0.72, -0.3, Math.PI / 2, 0, 0));
    }
    // Its face toward the platform, back from the end of the track.
    g.position.set(x - fx * 0.4, 0, z - fz * 0.4);
    g.rotation.y = yaw(-fx, -fz);
    root.add(g);
  }

  function portal(j: JointTrack): void {
    const [fx, fz] = toward(j.end?.facing ?? 0);
    const [x, z] = j.at;
    const g = grp(
      at(box(0.8, 3.0, 1.2, stone, 0.08), -1.75, 1.5, 0),
      at(box(0.8, 3.0, 1.2, stone, 0.08), 1.75, 1.5, 0),
      at(box(4.4, 0.9, 1.3, stone, 0.08), 0, 3.3, 0),
      at(box(4.8, 0.2, 1.45, stone, 0.05), 0, 3.8, 0),
      // The dark beyond the mouth, where the railway goes on.
      at(box(2.7, 2.95, 0.3, dark, 0.02), 0, 1.5, 0.45),
    );
    for (const s of [-1, 1]) {
      g.add(at(box(1.8, 2.4, 1.1, stone, 0.1), s * 3.0, 1.2, 0.05, 0, s * 0.35, 0));
    }
    // Its back on the board's edge, its mouth toward the board.
    g.position.set(x - fx * 0.7, 0, z - fz * 0.7);
    g.rotation.y = yaw(fx, fz);
    root.add(g);
    ground.block(x - fx * 1.5, z - fz * 1.5, 3.4);
  }

  function signal(s: SignalTrack): { set(aspect: Aspect): void; readonly lit: Aspect } {
    const [fx, fz] = toward(s.facing);
    const [x, z] = s.at;
    const lamps = [0, 1].map((i) => at(cyl(0.11, 0.11, 0.06, lamp, 14), 0, 2.55 - i * 0.32, 0.17));
    for (const l of lamps) {
      l.rotation.x = Math.PI / 2;
      l.userData.keep = true;
    }
    const g = grp(
      at(box(0.42, 0.14, 0.42, stone, 0.03), 0, 0.07, 0),
      at(cyl(0.05, 0.06, 2.3, iron, 10), 0, 1.2, 0),
      at(box(0.34, 0.78, 0.22, iron, 0.06), 0, 2.4, 0),
      at(box(0.42, 0.06, 0.28, iron, 0.02), 0, 2.81, 0),
      ...lamps,
    );
    for (const i of [0, 1]) g.add(at(box(0.3, 0.05, 0.14, iron, 0.02), 0, 2.72 - i * 0.32, 0.2));
    g.position.set(x, 0, z);
    g.rotation.y = yaw(fx, fz);
    // Baked with the rest but for its lamps, lit as the plant has them.
    root.add(g);
    ground.block(x, z, 0.4);
    const [top, bottom] = lamps as [THREE.Mesh, THREE.Mesh];
    const parts = {
      lit: 'danger' as Aspect,
      set(aspect: Aspect) {
        parts.lit = aspect;
        top.material = aspect === 'proceed' ? proceed : lamp;
        bottom.material = aspect === 'danger' ? danger : lamp;
      },
    };
    // Every signal the scene isn't told of is at danger (decision 0010).
    parts.set('danger');
    return parts;
  }

  /**
   * A platform beside a section, on the side with the longest stretch clear of the other track,
   * up to 22 units of it and against the buffers if it ends at them, and its station behind it.
   * Where the lines are too close for a platform between them, as on the terminus's approach, it
   * takes what's left beyond the ends of the others' platforms, as a real terminus does.
   */
  function station(s: SectionTrack): void {
    const f = frames.get(s.id) ?? [];
    const offset = (p: Frame, side: number, d: number): Point => [
      p.x + p.nx * side * d,
      p.z + p.nz * side * d,
    ];
    const clear = (q: Point) =>
      ground.nearTrack(q[0], q[1], 1.5) === Infinity &&
      !taken.some(([tx, tz]) => Math.hypot(tx - q[0], tz - q[1]) < 1.4) &&
      ground.onBoard(q[0], q[1], 0.8);
    const buffered = s.ends.findIndex((id) =>
      track.joints.some((j) => j.id === id && j.end?.kind === 'buffers'),
    );
    let best: { side: number; from: number; to: number } | null = null;
    for (const side of [1, -1]) {
      let from = 0;
      for (let i = 0; i <= f.length; i++) {
        const p = f[i];
        const ok =
          p !== undefined &&
          clear(offset(p, side, PLATFORM_EDGE + PLATFORM_WIDTH / 2)) &&
          clear(offset(p, side, PLATFORM_EDGE + PLATFORM_WIDTH));
        if (ok) continue;
        if (best === null || i - from > best.to - best.from) best = { side, from, to: i };
        from = i + 1;
      }
    }
    const step = s.length / Math.max(1, f.length - 1);
    if (best === null || (best.to - best.from) * step < 5) return;
    const most = Math.round(22 / step);
    let { from, to } = best;
    if (to - from > most) {
      // Against the buffers, if they're at an end of the stretch, or else in its middle.
      if (buffered === 0) to = from + most;
      else if (buffered === 1) from = to - most;
      else {
        from += Math.floor((to - from - most) / 2);
        to = from + most;
      }
    }
    const { side } = best;
    const run = f.slice(from, to);
    const mid = run[Math.floor(run.length / 2)];
    if (mid === undefined || run.length < 2) return;
    root.add(
      mesh(
        sweep(
          run,
          rect(side * (PLATFORM_EDGE + PLATFORM_WIDTH / 2), 0, PLATFORM_WIDTH, 0.42),
          true,
        ),
        stone,
      ),
      mesh(sweep(run, rect(side * (PLATFORM_EDGE + 0.12), 0.4, 0.26, 0.06), true), white),
    );
    for (const p of run) {
      taken.push(offset(p, side, PLATFORM_EDGE + PLATFORM_WIDTH / 2));
      if (taken.length % 3 === 0)
        ground.block(...offset(p, side, PLATFORM_EDGE + PLATFORM_WIDTH / 2), 1.3);
    }
    for (const t of [0.15, 0.85]) {
      const p = run[Math.floor((run.length - 1) * t)];
      if (p === undefined) continue;
      const lampPost = buildings.lampPost();
      lampPost.scale.setScalar(0.8);
      buildings.place(
        root,
        lampPost,
        ...offset(p, side, PLATFORM_EDGE + PLATFORM_WIDTH - 0.3),
        0,
        0,
        0.42,
      );
    }
    const long = run.length * step;
    const [bx, bz] = offset(mid, side, PLATFORM_EDGE + PLATFORM_WIDTH + 1.4);
    const r = Math.min(7, long * 0.45) / 2 + 0.4;
    if (!ground.free(bx, bz, 1.0) || !ground.onBoard(bx, bz, r)) return;
    const building = buildings.station(Math.min(7, long * 0.45));
    buildings.place(root, building, bx, bz, yaw(-mid.nx * side, -mid.nz * side));
    ground.block(bx, bz, r);
  }

  /**
   * The signal box, beside the line, near the middle of the area's points, or of its crossings if
   * it has none, where it's free.
   */
  function signalBox(): void {
    const worked = track.points.length > 0 ? track.points : track.crossings;
    const near = worked.length > 0 ? worked.map((p) => p.at) : [[0, 0] as Point];
    const cx = near.reduce((a, p) => a + p[0], 0) / near.length;
    const cz = near.reduce((a, p) => a + p[1], 0) / near.length;
    for (let ring = 4; ring < 40; ring += 1.5) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const x = cx + Math.cos(a) * ring;
        const z = cz + Math.sin(a) * ring;
        if (!ground.free(x, z, 2.2)) continue;
        // It faces the nearest track, a little way off it.
        let best: Point = [x, z + 1];
        let d = Infinity;
        for (const [px, pz] of all) {
          const e = Math.hypot(px - x, pz - z);
          if (e < d) {
            d = e;
            best = [px, pz];
          }
        }
        buildings.place(root, buildings.signalBox(), x, z, yaw(best[0] - x, best[1] - z), 2.6);
        return;
      }
    }
  }
}
