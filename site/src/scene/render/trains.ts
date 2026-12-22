// The trains on a board, as modern multiple units (milestone 6, T5, decision 0030), drawn from the
// scene's values (T4, decision 0029). Each unit is built in code, in Little Railway's way, with no
// models or texture files: a driving car at each end, with its cab's windscreen and its nose, and
// plain cars between, with doors, a band of the panel's authority blue along the windows, lit
// windows and bogies. Its cars and their details come from its id (model/unit.ts), so it looks the
// same wherever and whenever it's built. Its headcode is in the destination display over each
// windscreen, two white headlights at its head and two red tail lights at its tail, all glowing
// without lighting anything. Its wheels turn by how far the values say it has rolled, so a paused
// train's are still, and under an emergency stop sparks fly from them while the railway moves.
//
// The cost is kept low: each kind of car is one vertex-coloured mesh and one of lit windows, made
// once a board and shared by every unit on it, and every wheelset on the board is one instanced
// mesh. Nothing here knows where a train is but what it's handed each frame: a train with no car
// on this board is hidden, and one gone is dropped, with its display's texture.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AreaId, TrainId } from 'signal-box';
import {
  CAR_M,
  buildsOf,
  signatureOf,
  unitOf,
  type CarDesign,
  type Nose,
  type SceneValues,
  type Spot,
  type TrainValue,
  type UnitDesign,
} from '../model/index.ts';
import { dyn, grp, type Kit } from './kit.ts';
import { css, night } from './palette.ts';
import { Sparks } from './sparks.ts';
import { GAUGE, RAIL_Y } from './track.ts';

/** A car's width and its body's height, and how high the body rides over the rail top. */
const WIDTH = 1.25;
const HEIGHT = 1.22;
const BODY_Y = 0.3;
/** The wheels' radius, how far apart a bogie's two axles are, and a bogie's centre from its end. */
const WHEEL_R = 0.14;
const AXLES_APART = 0.36;
const BOGIE_IN = 0.5;
/** A lamp's size, how far apart the pair stand across the car's end, and how high over the rail. */
const LAMP: readonly [number, number, number] = [0.16, 0.1, 0.04];
const LAMP_APART = 0.62;
const LAMP_Y = BODY_Y + 0.3;
/** How bright the lamps glow, for bloom to carry, and the windows, which mustn't compete. */
const GLOW = 4;
const WINDOW_GLOW = 0.9;
/** How many sparks a braking train throws a second of real time, while the railway moves. */
const SPARKS_PER_S = 90;
/** How often a wrecked train's lights flash, a second: slow enough to be safe to watch. */
const FLASHES_PER_S = 1.2;

/** The yaw that turns an object's +z along a board bearing: 0 toward −z, 90 toward +x. */
const yawOf = (heading: number): number => {
  const r = (heading * Math.PI) / 180;
  return Math.atan2(Math.sin(r), -Math.cos(r));
};

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

// ---------- a car's shapes ----------

type Part = readonly [THREE.BufferGeometry, number];

/** Merges parts into one geometry, each painted its colour in a vertex colour. */
function painted(parts: readonly Part[]): THREE.BufferGeometry {
  const colour = new THREE.Color();
  const geos = parts.map(([g, c]) => {
    const flat = g.index === null ? g : g.toNonIndexed();
    if (flat !== g) g.dispose();
    for (const name of Object.keys(flat.attributes)) {
      if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name);
    }
    colour.set(c);
    const n = flat.getAttribute('position').count;
    const rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) rgb.set([colour.r, colour.g, colour.b], i * 3);
    flat.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    return flat;
  });
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

/** Merges plain parts into one geometry, for a single material. */
function merged(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geos = parts.map((g) => {
    const flat = g.index === null ? g : g.toNonIndexed();
    if (flat !== g) g.dispose();
    for (const name of Object.keys(flat.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') flat.deleteAttribute(name);
    }
    return flat;
  });
  const out = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return out;
}

const boxAt = (w: number, h: number, d: number, x: number, y: number, z: number) =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** A plane facing out of a car's side (`side` ±1), its middle at (y, z). */
const sidePlane = (w: number, h: number, side: number, y: number, z: number, out: number) =>
  new THREE.PlaneGeometry(w, h).rotateY((side * Math.PI) / 2).translate(side * out, y, z);

/** Where a cab's destination display stands, at the +z end: its middle, and its tilt back. */
interface DisplayPose {
  readonly y: number;
  readonly z: number;
  readonly tilt: number;
}

/** A cab's slope, from the top of its nose to the roof: how far it runs back, and how high. */
function slopeOf(nose: Nose): { readonly run: number; readonly from: number } {
  return nose === 'sloped' ? { run: 0.34, from: 0.42 * HEIGHT } : { run: 0.1, from: 0.86 * HEIGHT };
}

/** The car's side profile, from its rear at −L/2 to its front at +L/2, extruded across it. */
function bodyShell(L: number, nose: Nose, front: boolean, back: boolean): THREE.BufferGeometry {
  const f = L / 2;
  const { run, from } = slopeOf(nose);
  const end = (sign: number, cab: boolean): [number, number][] =>
    cab
      ? [
          [sign * f, 0],
          [sign * f, from],
          [sign * (f - run), HEIGHT * 0.94],
          [sign * (f - run - 0.12), HEIGHT],
        ]
      : [
          [sign * f, 0],
          [sign * f, HEIGHT],
        ];
  const outline = [...end(1, front), ...end(-1, back).reverse()];
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const bevel = 0.04;
  const depth = WIDTH - 2 * bevel;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    curveSegments: 1,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 1,
  });
  // The profile's x runs along the car, its extrusion across it.
  g.translate(0, BODY_Y, -depth / 2);
  g.rotateY(-Math.PI / 2);
  return g;
}

/** A cab at the +z end of a car `L` long: its glass, its gangway, and where its display goes. */
function cab(L: number, nose: Nose): { readonly parts: Part[]; readonly display: DisplayPose } {
  const f = L / 2;
  const { run, from } = slopeOf(nose);
  const parts: Part[] = [];
  if (nose === 'sloped') {
    const rise = HEIGHT * 0.94 - from;
    const tilt = Math.atan2(run, rise);
    const along = Math.hypot(run, rise);
    const glass = new THREE.PlaneGeometry(WIDTH * 0.78, along * 0.52)
      .rotateX(-tilt)
      .translate(0, BODY_Y + from + rise * 0.42, f - run * 0.42 + 0.045);
    parts.push([glass, night.cabGlass]);
    return {
      parts,
      display: { y: BODY_Y + from + rise * 0.84, z: f - run * 0.84 + 0.05, tilt },
    };
  }
  for (const s of [-1, 1]) {
    parts.push([
      new THREE.PlaneGeometry(0.36, 0.3).translate(s * 0.34, BODY_Y + HEIGHT * 0.66, f + 0.045),
      night.cabGlass,
    ]);
  }
  parts.push([
    new THREE.PlaneGeometry(0.26, HEIGHT * 0.72).translate(0, BODY_Y + HEIGHT * 0.4, f + 0.044),
    night.unitDoor,
  ]);
  return { parts, display: { y: BODY_Y + HEIGHT * 0.88, z: f + 0.046, tilt: 0 } };
}

/** A car's shapes: its painted body, its lit windows, where its displays and axles are. */
export interface CarShape {
  readonly body: THREE.BufferGeometry;
  readonly windows: THREE.BufferGeometry;
  /** Each cab's display, at +z, or at −z turned round. */
  readonly displays: readonly (DisplayPose & { readonly back: boolean })[];
  /** Its axles' places along it, from its middle. */
  readonly axles: readonly number[];
}

/** The shapes of a car `L` units long, with a cab at its front (+z), its back, both or neither. */
export function carShape(
  car: CarDesign,
  nose: Nose,
  front: boolean,
  back: boolean,
  L: number,
): CarShape {
  const f = L / 2;
  const parts: Part[] = [[bodyShell(L, nose, front, back), night.unit]];
  const displays: (DisplayPose & { back: boolean })[] = [];
  const turned = new THREE.Matrix4().makeRotationY(Math.PI);
  for (const [cabbed, isBack] of [
    [front, false],
    [back, true],
  ] as const) {
    if (!cabbed) continue;
    const c = cab(L, nose);
    for (const [g, colour] of c.parts) parts.push([isBack ? g.applyMatrix4(turned) : g, colour]);
    displays.push({ ...c.display, back: isBack });
  }
  // The band along the windows, either side, short of the cabs' slopes.
  const inFront = front ? slopeOf(nose).run + 0.2 : 0.04;
  const inBack = back ? slopeOf(nose).run + 0.2 : 0.04;
  const bandL = L - inFront - inBack;
  const bandZ = (inBack - inFront) / 2;
  const bandY = BODY_Y + HEIGHT * 0.62;
  const out = WIDTH / 2 + 0.006;
  for (const s of [-1, 1])
    parts.push([sidePlane(bandL, 0.34, s, bandY, bandZ, out), night.unitBand]);
  // Doors: two pairs near the ends, or three.
  const doorAt = (car.doors === 3 ? [-0.36, 0, 0.36] : [-0.36, 0.36]).map((u) => bandZ + u * bandL);
  for (const s of [-1, 1]) {
    for (const z of doorAt) {
      parts.push([
        sidePlane(0.3, HEIGHT * 0.74, s, BODY_Y + HEIGHT * 0.42, z, out + 0.002),
        night.unitDoor,
      ]);
    }
  }
  // The roof, its equipment, the underframe and the bogies' frames.
  const roofL =
    L - (front ? slopeOf(nose).run + 0.2 : 0.1) - (back ? slopeOf(nose).run + 0.2 : 0.1);
  parts.push([boxAt(WIDTH * 0.78, 0.03, roofL, 0, BODY_Y + HEIGHT + 0.03, bandZ), night.unitRoof]);
  if (car.roof === 'vents') {
    for (const u of [-0.25, 0, 0.25]) {
      parts.push([
        boxAt(0.34, 0.07, 0.22, 0, BODY_Y + HEIGHT + 0.07, bandZ + u * roofL),
        night.unitRoof,
      ]);
    }
  } else if (car.roof === 'exhaust') {
    parts.push([
      boxAt(0.4, 0.09, 0.5, 0.12, BODY_Y + HEIGHT + 0.08, bandZ - 0.15 * roofL),
      night.underframe,
    ]);
    parts.push([
      new THREE.CylinderGeometry(0.05, 0.05, 0.14, 8).translate(
        -0.2,
        BODY_Y + HEIGHT + 0.1,
        bandZ - 0.15 * roofL,
      ),
      night.underframe,
    ]);
  }
  parts.push([
    boxAt(WIDTH * 0.84, 0.14, L - 2 * BOGIE_IN - 0.4, 0, BODY_Y - 0.06, 0),
    night.underframe,
  ]);
  const axles: number[] = [];
  for (const s of [-1, 1]) {
    const z = s * (f - BOGIE_IN);
    parts.push([
      boxAt(GAUGE + 0.12, 0.1, AXLES_APART + 0.36, 0, WHEEL_R + 0.02, z),
      night.underframe,
    ]);
    axles.push(z - AXLES_APART / 2, z + AXLES_APART / 2);
  }
  // The windows, lit, between the doors and short of the cab's.
  const windows: THREE.BufferGeometry[] = [];
  const gaps: [number, number][] = [];
  const edges = [bandZ - bandL / 2, ...doorAt, bandZ + bandL / 2];
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = (edges[i] as number) + (i === 0 ? 0.08 : 0.2);
    const b = (edges[i + 1] as number) - (i + 2 === edges.length ? 0.08 : 0.2);
    if (b - a > 0.2) gaps.push([a, b]);
  }
  const total = gaps.reduce((n, [a, b]) => n + b - a, 0);
  for (const [a, b] of gaps) {
    const each = Math.max(1, Math.round((car.bays * gaps.length * (b - a)) / (2 * total)));
    const span = (b - a) / each;
    for (let k = 0; k < each; k++) {
      const z = a + span * (k + 0.5);
      for (const s of [-1, 1])
        windows.push(sidePlane(span * 0.82, 0.24, s, bandY + 0.02, z, out + 0.004));
    }
  }
  return { body: painted(parts), windows: merged(windows), displays, axles };
}

/** A wheelset: two wheels and their axle, each wheel with a mark on its face that shows it turn. */
export function wheelsetShape(): THREE.BufferGeometry {
  const parts: Part[] = [];
  for (const s of [-1, 1]) {
    parts.push([
      new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.06, 12)
        .rotateZ(Math.PI / 2)
        .translate((s * GAUGE) / 2, 0, 0),
      night.wheel,
    ]);
    parts.push([
      boxAt(0.012, WHEEL_R * 0.9, 0.05, s * (GAUGE / 2 + 0.032), WHEEL_R * 0.4, 0),
      night.underframe,
    ]);
  }
  parts.push([
    new THREE.CylinderGeometry(0.03, 0.03, GAUGE, 6).rotateZ(Math.PI / 2),
    night.underframe,
  ]);
  return painted(parts);
}

/** How many triangles a geometry draws. */
export const trianglesOf = (g: THREE.BufferGeometry): number =>
  (g.index === null ? g.getAttribute('position').count : g.index.count) / 3;

/** A unit's cars' shapes, in order from one end to the other, with a cab at each end. */
export function unitShapes(design: UnitDesign, L: number): CarShape[] {
  return buildsOf(design).map((b) => carShape(b.car, b.nose, b.front, b.back, L));
}

/** How many triangles a unit draws: its cars, its wheelsets and its displays, and its lamps. */
export function unitTriangles(design: UnitDesign, L: number): number {
  const shapes = unitShapes(design, L);
  const wheelset = wheelsetShape();
  let n = 0;
  for (const s of shapes) {
    n += trianglesOf(s.body) + trianglesOf(s.windows) + s.axles.length * trianglesOf(wheelset);
    n += s.displays.length * 2;
    s.body.dispose();
    s.windows.dispose();
  }
  wheelset.dispose();
  // Four lamps, boxes of 12 triangles.
  return n + 4 * 12;
}

// ---------- the trains on a board ----------

/** What a board's trains drew, for the probe. */
export interface TrainsDrawn {
  readonly id: TrainId;
  readonly cars: number;
  readonly head: boolean;
  readonly tail: boolean;
  /** Its unit's design, as `signatureOf` writes it. */
  readonly signature: string;
  /** What its destination displays show. */
  readonly display: string;
  /** How far its wheels are turned, in radians. */
  readonly turn: number;
  /** Sparks flying on the board. */
  readonly sparks: number;
  /** How far each of its cars on the board leans, in degrees, from the tail. */
  readonly leans: readonly number[];
  /** Whether its lights flash, as they do once it has met another train. */
  readonly flashing: boolean;
}

export interface Trains {
  /** Puts every train with a car on this board where the values say. */
  show(values: SceneValues | null): void;
  /**
   * Steps the sparks by `dt` seconds of real time, and flashes the lights of trains that met, by
   * the scene's ambient `time`. `still` holds those lit, for a visitor who asks for less motion.
   */
  tick(dt: number, time: number, still: boolean): void;
  /** Where each train on this board has its headlights, for the scene's few real lights. */
  headlights(): readonly THREE.Vector3[];
  drawn(): readonly TrainsDrawn[];
}

interface Drawn {
  readonly design: UnitDesign;
  readonly headcode: string;
  readonly root: THREE.Group;
  /** Each car of the unit, from its tail, built once the train first has a car here. */
  readonly cars: THREE.Group[];
  readonly head: THREE.Group;
  readonly tail: THREE.Group;
  readonly display: { readonly texture: THREE.Texture; readonly material: THREE.Material };
  value: TrainValue | null;
}

export function buildTrains(
  k: Kit,
  root: THREE.Group,
  area: AreaId,
  metresPerUnit: number,
): Trains {
  /** A car's length on the board at the scene's scale: its drawn length is scaled to this. */
  const L = CAR_M / metresPerUnit;
  const body = k.own(
    new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.45,
      clearcoat: 0.4,
      clearcoatRoughness: 0.3,
      envMapIntensity: 0.55,
    }),
  );
  const lit = k.mat(night.unitWindow, {
    emissive: night.unitWindow,
    emissiveIntensity: WINDOW_GLOW,
  });
  const white = k.mat(night.headlight, { emissive: night.headlight, emissiveIntensity: GLOW });
  const red = k.mat(night.tailLight, { emissive: night.tailLight, emissiveIntensity: GLOW });
  const lampShape = k.own(new THREE.BoxGeometry(...LAMP));
  const displayShape = k.own(new THREE.PlaneGeometry(0.5, 0.09));
  const shapes = new Map<string, CarShape>();
  const shapeOf = (car: CarDesign, nose: Nose, front: boolean, back: boolean): CarShape => {
    const key = `${car.kind}${String(car.bays)}${String(car.doors)}${car.roof}:${nose}:${String(front)}${String(back)}`;
    const known = shapes.get(key);
    if (known !== undefined) return known;
    const made = carShape(car, nose, front, back, L);
    k.own(made.body);
    k.own(made.windows);
    shapes.set(key, made);
    return made;
  };

  // Every wheelset on the board, in one instanced mesh, grown as the board needs more.
  const wheelset = k.own(wheelsetShape());
  let wheels = new THREE.InstancedMesh(wheelset, body, 0);
  const growWheels = (n: number) => {
    if (n <= wheels.instanceMatrix.count) return;
    const next = dyn(new THREE.InstancedMesh(wheelset, body, Math.max(64, n * 2)));
    next.castShadow = true;
    next.receiveShadow = true;
    next.frustumCulled = false;
    next.userData.unit = true;
    // What this frame has placed so far comes with it.
    next.instanceMatrix.array.set(wheels.instanceMatrix.array);
    next.count = 0;
    wheels.removeFromParent();
    wheels.dispose();
    wheels = next;
    root.add(wheels);
  };
  growWheels(1);

  const sparks = new Sparks(k, 400);
  root.add(sparks.mesh);

  // Three.js drops a shader once nothing uses it, and a display's goes with its train. So with no
  // train on the railway the next one compiled it again, a frame of about 95 ms (decision 0008,
  // T6). These keep each of a unit's shaders in use from the board's first frame to its last, and
  // draw nothing: each is a point, scaled to nothing.
  const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  blank.colorSpace = THREE.SRGBColorSpace;
  blank.needsUpdate = true;
  const spare = k.own(new THREE.MeshBasicMaterial({ map: k.own(blank) }));
  const point = k.own(boxAt(1, 1, 1, 0, 0, 0));
  const painting = k.own(painted([[point.clone(), night.unit]]));
  const kept = [
    new THREE.Mesh(displayShape, spare),
    new THREE.Mesh(painting, body),
    new THREE.Mesh(point, lit),
    new THREE.Mesh(point, white),
    new THREE.Mesh(point, red),
  ];
  for (const m of kept) {
    m.scale.setScalar(0);
    m.frustumCulled = false;
    m.castShadow = m.material === body;
    m.receiveShadow = m.material === body;
    root.add(dyn(m));
  }
  const nowhere = new THREE.Matrix4().makeScale(0, 0, 0);

  const trains = new Map<TrainId, Drawn>();

  const lamps = (material: THREE.Material): THREE.Group => {
    const g = dyn(
      grp(
        ...[-1, 1].map((s) => {
          const m = new THREE.Mesh(lampShape, material);
          m.position.set((s * LAMP_APART) / 2, 0, 0.03);
          return m;
        }),
      ),
    );
    g.userData.unit = true;
    root.add(g);
    return g;
  };

  const displayOf = (headcode: string) => {
    // Not the kit's: a train's display goes with the train, not the board.
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 48;
    const g = canvas.getContext('2d');
    if (g === null) throw new Error('No 2D canvas for a display');
    g.fillStyle = css(night.displayInk);
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = css(night.displayText);
    g.font = 'bold 34px ui-monospace, Menlo, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(headcode, canvas.width / 2, canvas.height / 2 + 1);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map: texture });
    return { texture, material };
  };

  const made = (value: TrainValue): Drawn => {
    const known = trains.get(value.id);
    if (known !== undefined) return known;
    const design = unitOf(value.id, value.length);
    const display = displayOf(value.headcode);
    const t: Drawn = {
      design,
      headcode: value.headcode,
      root: dyn(grp()),
      cars: [],
      head: lamps(white),
      tail: lamps(red),
      display,
      value: null,
    };
    for (const b of buildsOf(design)) {
      const shape = shapeOf(b.car, b.nose, b.front, b.back);
      const g = grp();
      const shell = new THREE.Mesh(shape.body, body);
      shell.castShadow = true;
      shell.receiveShadow = true;
      g.add(shell, new THREE.Mesh(shape.windows, lit));
      for (const d of shape.displays) {
        const m = new THREE.Mesh(displayShape, display.material);
        m.position.set(0, d.y, d.back ? -d.z : d.z);
        m.rotation.set(-d.tilt, d.back ? Math.PI : 0, 0, 'YXZ');
        g.add(m);
      }
      g.userData.axles = shape.axles;
      g.visible = false;
      t.root.add(g);
      t.cars.push(g);
    }
    t.root.userData.unit = true;
    root.add(t.root);
    trains.set(value.id, t);
    return t;
  };

  /**
   * A car's frame: its track, tipped `lean` degrees over the rail on the side it leans to, so it
   * stands on its wheels there and doesn't sink into the ballast. On a bridge's banks it's pitched
   * with the track: turned to its heading, then up, then over.
   */
  const standing = new THREE.Euler(0, 0, 0, 'YXZ');
  const lifted = (lean: number) => RAIL_Y + (Math.abs(Math.sin(radians(lean))) * GAUGE) / 2;
  const stood = ({ heading, pitch }: Spot, lean: number) =>
    standing.set(-radians(pitch), yawOf(heading), radians(lean));

  /** Puts a pair of lamps at a spot on this board, on a car leaning `lean`, or hides them. */
  const place = (g: THREE.Group, spot: Spot | null, lean: number) => {
    g.visible = spot !== null && spot.area === area;
    if (spot === null || !g.visible) return;
    g.rotation.copy(stood(spot, lean));
    g.position.set(0, LAMP_Y, 0).applyEuler(g.rotation);
    g.position.x += spot.at[0];
    g.position.y += lifted(lean) + spot.up;
    g.position.z += spot.at[1];
  };

  const m4 = new THREE.Matrix4();
  const spin = new THREE.Matrix4();
  const shift = new THREE.Matrix4();
  let axleCount = 0;
  const showTrain = (t: Drawn, value: TrainValue) => {
    t.value = value;
    for (const g of t.cars) g.visible = false;
    let here = 0;
    for (const c of value.cars) {
      if (c.area !== area) continue;
      const g = t.cars[c.index];
      if (g === undefined) continue;
      here++;
      g.visible = true;
      g.position.set(c.at[0], lifted(c.lean) + c.up, c.at[1]);
      g.rotation.copy(stood(c, c.lean));
      const stretch = c.length / L;
      g.scale.set(1, 1, stretch);
      g.updateMatrix();
      // Each axle where the stretched car has it, turned by how far the train has rolled.
      spin.makeRotationX(value.wheels / WHEEL_R);
      for (const z of g.userData.axles as number[]) {
        growWheels(axleCount + 1);
        shift.makeTranslation(0, WHEEL_R, z * stretch);
        m4.makeRotationFromEuler(g.rotation).setPosition(g.position);
        m4.multiply(shift).multiply(spin);
        wheels.setMatrixAt(axleCount++, m4);
      }
    }
    t.root.visible = here > 0;
    // The tail's lamps face back, so lean the other way as they see it.
    place(t.head, value.head, value.cars.at(-1)?.lean ?? 0);
    place(t.tail, value.tail, -(value.cars[0]?.lean ?? 0));
  };

  let lastAt: number | null = null;
  let moving = false;
  const at = new THREE.Vector3();
  const fling = new THREE.Vector3();

  return {
    show(values) {
      moving = values !== null && lastAt !== null && values.at > lastAt;
      lastAt = values?.at ?? lastAt;
      axleCount = 0;
      const seen = new Set<TrainId>();
      for (const value of values?.trains ?? []) {
        const on = value.cars.some((c) => c.area === area);
        if (!on && !trains.has(value.id)) continue;
        seen.add(value.id);
        showTrain(made(value), value);
      }
      if (axleCount === 0) wheels.setMatrixAt(axleCount++, nowhere);
      wheels.count = axleCount;
      wheels.instanceMatrix.needsUpdate = true;
      for (const [id, t] of trains) {
        if (seen.has(id)) continue;
        // Gone from the railway: dropped, with its display. Its cars' shapes are the board's.
        t.root.removeFromParent();
        t.head.removeFromParent();
        t.tail.removeFromParent();
        t.display.material.dispose();
        t.display.texture.dispose();
        trains.delete(id);
      }
    },
    tick(dt, time, still) {
      sparks.update(dt);
      const lit = still || (time * FLASHES_PER_S) % 1 < 0.5;
      for (const t of trains.values()) {
        const on = lit || t.value?.flashing !== true;
        for (const lamp of [...t.head.children, ...t.tail.children]) lamp.visible = on;
      }
      if (!moving) return;
      for (const t of trains.values()) {
        const v = t.value;
        if (v === null || !v.emergency || v.speed <= 0) continue;
        const cars = v.cars.filter((c) => c.area === area);
        for (let i = Math.round(SPARKS_PER_S * dt * k.rr(0.6, 1.4)); i > 0; i--) {
          const c = cars[Math.floor(k.rand() * cars.length)];
          if (c === undefined) break;
          const yaw = yawOf(c.heading);
          const side = k.rand() < 0.5 ? -1 : 1;
          const along = (k.rand() - 0.5) * c.length * 0.8;
          at.set((side * GAUGE) / 2, RAIL_Y + 0.02, along).applyAxisAngle(
            THREE.Object3D.DEFAULT_UP,
            yaw,
          );
          at.x += c.at[0];
          at.y += c.up + Math.tan(radians(c.pitch)) * along;
          at.z += c.at[1];
          fling
            .set(side * k.rr(0.6, 1.6), k.rr(0.4, 1.3), -k.rr(0.2, 1.2))
            .applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
          sparks.spark(at, fling, 0.5, 0.06);
        }
      }
    },
    headlights() {
      const out: THREE.Vector3[] = [];
      for (const t of trains.values()) {
        const head = t.value?.head;
        if (head === undefined || head === null || head.area !== area) continue;
        const r = (head.heading * Math.PI) / 180;
        out.push(
          new THREE.Vector3(
            head.at[0] + Math.sin(r) * 1.2,
            RAIL_Y + 0.8 + head.up,
            head.at[1] - Math.cos(r) * 1.2,
          ),
        );
      }
      return out;
    },
    drawn: () =>
      [...trains].map(([id, t]) => ({
        id,
        cars: t.cars.filter((c) => c.visible).length,
        head: t.head.visible,
        tail: t.tail.visible,
        signature: signatureOf(t.design),
        display: t.headcode,
        turn: (t.value?.wheels ?? 0) / WHEEL_R,
        sparks: sparks.count,
        leans: (t.value?.cars ?? []).filter((c) => c.area === area).map((c) => c.lean),
        flashing: t.value?.flashing ?? false,
      })),
  };
}
