// The trains on a board, drawn from the scene's values (milestone 6, T4, decision 0029): each car a
// box where the adapter puts it, two white headlights at the head and two red tail lights at the
// tail, glowing without lighting anything. T5 builds the units on these: driving cars, plain cars,
// the livery and the destination display. Nothing here knows where a train is but what it's
// handed each frame: a train with no car on this board is hidden, and one gone is dropped.
import * as THREE from 'three';
import type { AreaId, TrainId } from 'signal-box';
import type { SceneValues, Spot, TrainValue } from '../model/index.ts';
import { dyn, grp, type Kit } from './kit.ts';
import { night } from './palette.ts';
import { RAIL_Y } from './track.ts';

/** A car's width and height, and how high its floor rides over the rail top. */
const CAR_WIDTH = 1.25;
const CAR_HEIGHT = 1.4;
const FLOOR = 0.12;
/** A lamp's size, how far apart the pair stand across the car's end, and how high. */
const LAMP: readonly [number, number, number] = [0.16, 0.1, 0.04];
const LAMP_APART = 0.36;
const LAMP_Y = 0.42;
/** How bright the lamps glow, for bloom to carry. */
const GLOW = 4;

/** The yaw that turns an object's +z along a board bearing: 0 toward −z, 90 toward +x. */
const yawOf = (heading: number): number => {
  const r = (heading * Math.PI) / 180;
  return Math.atan2(Math.sin(r), -Math.cos(r));
};

/** What a board's trains drew, for the probe. */
export interface TrainsDrawn {
  readonly id: TrainId;
  readonly cars: number;
  readonly head: boolean;
  readonly tail: boolean;
}

export interface Trains {
  /** Puts every train with a car on this board where the values say. */
  show(values: SceneValues | null): void;
  drawn(): readonly TrainsDrawn[];
}

interface Drawn {
  readonly root: THREE.Group;
  readonly cars: THREE.Mesh[];
  readonly head: THREE.Group;
  readonly tail: THREE.Group;
}

export function buildTrains(k: Kit, root: THREE.Group, area: AreaId): Trains {
  const body = k.mat(night.unit, { rough: 0.45, clearcoat: 0.4 });
  const white = k.mat(night.headlight, { emissive: night.headlight, emissiveIntensity: GLOW });
  const red = k.mat(night.tailLight, { emissive: night.tailLight, emissiveIntensity: GLOW });
  const carShape = k.own(new THREE.BoxGeometry(CAR_WIDTH, CAR_HEIGHT, 1));
  const lampShape = k.own(new THREE.BoxGeometry(...LAMP));
  const trains = new Map<TrainId, Drawn>();

  const lamps = (material: THREE.Material): THREE.Group => {
    const g = grp(
      ...[-1, 1].map((s) => {
        const m = new THREE.Mesh(lampShape, material);
        m.position.set((s * LAMP_APART) / 2, 0, 0);
        return m;
      }),
    );
    root.add(g);
    return g;
  };

  const made = (id: TrainId): Drawn => {
    const known = trains.get(id);
    if (known !== undefined) return known;
    const t: Drawn = {
      root: dyn(grp()),
      cars: [],
      head: lamps(white),
      tail: lamps(red),
    };
    root.add(t.root);
    trains.set(id, t);
    return t;
  };

  /** Puts a pair of lamps at a spot on this board, facing its heading, or hides them. */
  const place = (g: THREE.Group, spot: Spot | null) => {
    g.visible = spot !== null && spot.area === area;
    if (spot === null || !g.visible) return;
    g.position.set(spot.at[0], RAIL_Y + FLOOR + LAMP_Y, spot.at[1]);
    g.rotation.set(0, yawOf(spot.heading), 0);
  };

  const showTrain = (t: Drawn, value: TrainValue) => {
    const here = value.cars.filter((c) => c.area === area);
    while (t.cars.length < here.length) {
      const car = new THREE.Mesh(carShape, body);
      car.castShadow = true;
      car.receiveShadow = true;
      t.root.add(car);
      t.cars.push(car);
    }
    for (const [i, mesh] of t.cars.entries()) {
      const c = here[i];
      mesh.visible = c !== undefined;
      if (c === undefined) continue;
      mesh.position.set(c.at[0], RAIL_Y + FLOOR + CAR_HEIGHT / 2, c.at[1]);
      mesh.rotation.set(0, yawOf(c.heading), 0);
      mesh.scale.set(1, 1, c.length);
    }
    t.root.visible = here.length > 0;
    place(t.head, value.head);
    place(t.tail, value.tail);
  };

  return {
    show(values) {
      const seen = new Set<TrainId>();
      for (const value of values?.trains ?? []) {
        const on = value.cars.some((c) => c.area === area);
        if (!on && !trains.has(value.id)) continue;
        seen.add(value.id);
        showTrain(made(value.id), value);
      }
      for (const [id, t] of trains) {
        if (seen.has(id)) continue;
        // Gone from the railway: dropped, its meshes' geometry shared and kept with the board.
        t.root.removeFromParent();
        t.head.removeFromParent();
        t.tail.removeFromParent();
        trains.delete(id);
      }
    },
    drawn: () =>
      [...trains].map(([id, t]) => ({
        id,
        cars: t.cars.filter((c) => c.visible).length,
        head: t.head.visible,
        tail: t.tail.visible,
      })),
  };
}
