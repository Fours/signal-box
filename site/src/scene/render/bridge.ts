// A bridge (milestone 6, T8), from Little Railway's tracks.ts, in the night's colours: a bank of
// turf under the track as it climbs, a plank deck between girders with their posts and bracing, and
// stone piers and abutments, clear of the track that passes under. Where it goes is worked out from
// the track (model/bridge.ts).
import type * as THREE from 'three';
import type { Bridge } from '../model/index.ts';
import { at, box, grp, mesh, type Kit } from './kit.ts';
import { night } from './palette.ts';
import { rect, sweep, yaw, type Frame, type Profile } from './track.ts';

/** A bank's top, either side of its track, and how far out it runs for each unit of height. */
const BANK_TOP = 1.35;
const BANK_SLOPE = 0.75;
/** A bank lower than this is only ballast, in units. */
const FLAT = 0.02;
/** The girders, either side of the deck, and how many bays of bracing each has. */
const GIRDER = 1.48;
const BAYS = 13;
/** How high a bay's bracing is. */
const BRACE = 0.8;
/** The two piers' places along the deck, either side of the track below. */
const PIER = 2.1;

/** How far either side of its track a bank `h` high reaches at its foot. */
export const bankWidth = (h: number): number => BANK_TOP + h * BANK_SLOPE;

/** Turf banked up under a run of track, where it's off the board. */
export function buildBanks(k: Kit, root: THREE.Group, run: readonly Frame[]): void {
  const raised = run.filter((f) => f.y > FLAT);
  if (raised.length < 2) return;
  const turf = k.mat(night.turf, { rough: 1, map: k.tex.gravel(0.3, 0.3), env: 0.3 });
  const bank = ({ y }: Frame): Profile => [
    [bankWidth(y), -y - 0.02],
    [BANK_TOP, 0.02],
    [-BANK_TOP, 0.02],
    [-bankWidth(y), -y - 0.02],
  ];
  root.add(mesh(sweep(raised, bank), turf));
}

/** The deck, its girders and its piers, along a raised section's frames. */
export function buildBridge(k: Kit, root: THREE.Group, frames: readonly Frame[], b: Bridge): void {
  const planks = k.mat(night.timber, { rough: 0.85, map: k.tex.planks(1, 4) });
  const girder = k.mat(night.girder, { rough: 0.45, metal: 0.3 });
  const stone = k.mat(night.stone, { rough: 0.95, map: k.tex.bricks(2, 2) });
  const deck = frames.slice(b.from, b.to + 1);
  if (deck.length < 2) return;
  root.add(mesh(sweep(deck, rect(0, -0.34, 2.9, 0.36), true), planks));
  for (const side of [-1, 1]) {
    root.add(
      mesh(sweep(deck, rect(side * GIRDER, -0.5, 0.16, 0.3), true), girder),
      mesh(sweep(deck, rect(side * GIRDER, 0.62, 0.2, 0.16), true), girder),
    );
    const posts = Array.from({ length: BAYS + 1 }, (_, i) => {
      const f = along(deck, i / BAYS);
      return { x: f.x + f.nx * side * GIRDER, y: f.y, z: f.z + f.nz * side * GIRDER, f };
    });
    for (const [i, p] of posts.entries()) {
      root.add(
        at(box(0.14, 0.95, 0.14, girder, 0.03), p.x, p.y + 0.2, p.z, 0, yaw(p.f.tx, p.f.tz)),
      );
      const next = posts[i + 1];
      if (next === undefined) continue;
      const long = Math.hypot(next.x - p.x, next.z - p.z);
      const slope = Math.atan2(next.y - p.y, long);
      for (const d of [-1, 1]) {
        const brace = box(0.07, 0.07, Math.hypot(long, BRACE), girder, 0.02);
        brace.position.set((p.x + next.x) / 2, (p.y + next.y) / 2 + 0.2, (p.z + next.z) / 2);
        brace.rotation.set(
          d * Math.atan2(BRACE, long) - slope,
          yaw(next.x - p.x, next.z - p.z),
          0,
          'YXZ',
        );
        root.add(brace);
      }
    }
  }
  // An abutment at each end of the deck, and a pier either side of the track below.
  const step = lengthOf(deck) / (deck.length - 1);
  const off = Math.round(PIER / step);
  for (const [i, w] of [
    [b.from, 3.9],
    [b.middle - off, 3.1],
    [b.middle + off, 3.1],
    [b.to, 3.9],
  ] as const) {
    const f = frames[i];
    if (f === undefined || f.y < 0.8) continue;
    const high = f.y - 0.3;
    const pier = grp(
      at(box(w, high, 0.9, stone, 0.12), 0, high / 2, 0),
      at(box(w + 0.3, 0.26, 1.15, stone, 0.1), 0, f.y - 0.42, 0),
      at(box(w + 0.3, 0.3, 1.15, stone, 0.1), 0, 0.15, 0),
    );
    pier.position.set(f.x, 0, f.z);
    pier.rotation.y = yaw(f.tx, f.tz);
    root.add(pier);
  }
}

const lengthOf = (frames: readonly Frame[]): number =>
  frames.reduce((sum, f, i) => {
    const before = frames[i - 1] ?? f;
    return sum + Math.hypot(f.x - before.x, f.z - before.z);
  }, 0);

/** The frame a fraction of the way along a path, its point between the two either side. */
function along(frames: readonly Frame[], fraction: number): Frame {
  const last = frames.length - 1;
  const i = Math.min(Math.floor(fraction * last), last - 1);
  const [a, b] = [frames[i] as Frame, frames[i + 1] as Frame];
  const t = fraction * last - i;
  const mid = (p: number, q: number) => p + (q - p) * t;
  return { ...a, x: mid(a.x, b.x), y: mid(a.y, b.y), z: mid(a.z, b.z) };
}
