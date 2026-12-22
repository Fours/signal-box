// What lies on the line (milestone 6, T7): a tree, brought down across the track by the wind, drawn
// with Little Railway's trunk and leaves. The plant says only that something lies there and where,
// so every obstruction is a tree. Its shaders are in use from the board's first frame, as a unit's
// are (trains.ts), so the first tree to fall costs no compile.
import * as THREE from 'three';
import type { AreaId, SectionId } from 'signal-box';
import type { SceneValues } from '../model/index.ts';
import { dyn, grp, type Kit } from './kit.ts';
import { night } from './palette.ts';
import { RAIL_Y } from './track.ts';
import { barkTexture, leafClump, leafMaterial, trunkGeometry } from './trees.ts';

/** The trunk: its length across the track, how thick it is, and how far its root lies out. */
const TRUNK = { long: 4.6, thick: 0.34, root: -1.7 } as const;
/** Its canopy: each clump's place along the trunk and off it, and its size. */
const CLUMPS = [
  [1.5, 0.35, 0.3, 0.75],
  [2.2, 0.15, -0.45, 0.85],
  [2.7, 0.55, 0.35, 0.8],
  [3.2, 0.2, 0, 0.65],
] as const;
/** How far round from square across the track it lies, in radians. */
const ASKEW = 0.28;
/** The top of a car's roof, and how far inside its ends a tree is on it, not in front of it. */
const ROOF_Y = RAIL_Y + 1.56;
const CLEAR = 0.6;

export interface Fallen {
  /** Lays a tree at each obstruction on this board, and clears away the rest. */
  show(values: SceneValues): void;
  /** The sections with one, as last drawn, for the probe. */
  drawn(): readonly SectionId[];
}

export function buildFallen(k: Kit, root: THREE.Group, area: AreaId): Fallen {
  const bark = k.own(
    new THREE.MeshStandardMaterial({
      color: night.bark,
      roughness: 0.92,
      map: barkTexture(k, false),
    }),
  );
  const leaves = leafMaterial(k, { sway: 0.01, flutter: 0.03 });
  leaves.color.set(night.leaves[1]);
  const trunk = k.own(trunkGeometry(8));
  const clump = k.own(leafClump(83, 150, 0.4));
  const cast = (m: THREE.Mesh) => {
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  // Draw nothing, and keep the shaders in use.
  const leaf = k.own(leafClump(84, 1, 0.4));
  for (const m of [new THREE.Mesh(leaf, leaves), new THREE.Mesh(leaf, bark)]) {
    cast(m).scale.setScalar(0);
    m.frustumCulled = false;
    root.add(dyn(m));
  }

  /** A tree lying along +x, its middle over the origin at the height of the rails. */
  const tree = (): THREE.Group => {
    const log = cast(new THREE.Mesh(trunk, bark));
    log.scale.set(TRUNK.thick, TRUNK.long, TRUNK.thick);
    log.rotation.z = -Math.PI / 2;
    log.position.set(TRUNK.root, TRUNK.thick * 0.5, 0);
    const canopy = CLUMPS.map(([x, y, z, r], i) => {
      const m = cast(new THREE.Mesh(clump, leaves));
      m.position.set(TRUNK.root + x, TRUNK.thick * 0.5 + y, z);
      m.scale.setScalar(r);
      m.rotation.y = i * 1.9;
      return m;
    });
    const g = dyn(grp(log, ...canopy));
    root.add(g);
    return g;
  };

  const trees = new Map<SectionId, THREE.Group>();
  return {
    show(values) {
      for (const g of trees.values()) g.visible = false;
      for (const o of values.obstructions) {
        if (o.area !== area) continue;
        const g = trees.get(o.section) ?? tree();
        trees.set(o.section, g);
        g.visible = true;
        // Come down on a train, it lies over the roof of the car it hit.
        const on = values.trains.some((t) =>
          t.cars.some(
            (c) =>
              c.area === area &&
              // On the same track, not over it or under it on a bridge.
              Math.abs(c.up - o.up) < ROOF_Y &&
              Math.hypot(c.at[0] - o.at[0], c.at[1] - o.at[1]) < c.length / 2 - CLEAR,
          ),
        );
        g.position.set(o.at[0], o.up + (on ? ROOF_Y : RAIL_Y), o.at[1]);
        g.rotation.y = (-o.heading * Math.PI) / 180 + ASKEW;
      }
    },
    drawn: () => [...trees].flatMap(([id, g]) => (g.visible ? [id] : [])),
  };
}
