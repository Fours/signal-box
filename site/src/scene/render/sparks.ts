// Sparks, from Little Railway's smoke.ts (decision 0027): tiny additive glints, flung out, cooling
// from white-hot to red as they fall, simulated on the CPU and drawn as camera-facing quads in one
// instanced call. Little Railway's embers rose from its chimneys and its campfire; here they fly
// from a unit's wheels under an emergency stop (T5). The smoke they came with is left behind.
import * as THREE from 'three';
import type { Kit } from './kit.ts';
import { night, unit } from './palette.ts';

interface Spark {
  readonly pos: THREE.Vector3;
  readonly vel: THREE.Vector3;
  age: number;
  readonly life: number;
  readonly size: number;
  readonly seed: number;
}

export class Sparks {
  readonly mesh: THREE.Mesh;
  private readonly embers: Spark[] = [];
  private readonly pos: THREE.InstancedBufferAttribute;
  private readonly data: THREE.InstancedBufferAttribute;
  private readonly geometry: THREE.InstancedBufferGeometry;

  constructor(
    private readonly k: Kit,
    private readonly max = 220,
  ) {
    const g = new THREE.InstancedBufferGeometry();
    this.geometry = g;
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
    );
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.pos = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.data = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    this.data.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.pos);
    g.setAttribute('iData', this.data);
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uHot: { value: new THREE.Vector3(...unit(night.sparkHot)) },
          uCool: { value: new THREE.Vector3(...unit(night.sparkCool)) },
        },
        vertexShader: /* glsl */ `
          attribute vec3 iPos;
          attribute vec2 iData; // size, heat 0..1
          varying vec2 vUv;
          varying float vHeat;
          void main() {
            vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
            mv.xy += position.xy * iData.x;
            gl_Position = projectionMatrix * mv;
            vUv = position.xy * 2.0;
            vHeat = iData.y;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uHot;
          uniform vec3 uCool;
          varying vec2 vUv;
          varying float vHeat;
          void main() {
            float d = 1.0 - smoothstep(0.0, 1.0, length(vUv));
            vec3 col = mix(uCool, uHot, vHeat);
            gl_FragColor = vec4(col * d * d * vHeat * 9.0, 1.0);
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.userData.dynamic = true;
    this.mesh.renderOrder = 6;
    this.mesh.onBeforeRender = () => {
      this.upload();
    };
  }

  /** Flings a spark from `pos` at `vel`, to live about `life` seconds. */
  spark(pos: THREE.Vector3, vel: THREE.Vector3, life = 1.4, size = 0.09): void {
    if (this.embers.length >= this.max) this.embers.shift();
    const { k } = this;
    this.embers.push({
      pos: pos.clone(),
      vel: vel.clone(),
      age: 0,
      life: life * k.rr(0.7, 1.3),
      size: size * k.rr(0.7, 1.3),
      seed: k.rand() * 100,
    });
  }

  /** Steps every spark by `dt` seconds: drag, a little lift, and a flutter. */
  update(dt: number): void {
    let alive = 0;
    for (const e of this.embers) {
      e.age += dt;
      if (e.age >= e.life) continue;
      e.vel.multiplyScalar(Math.max(0, 1 - 0.8 * dt));
      e.vel.y -= 2.5 * dt;
      e.vel.x += Math.sin(e.seed + e.age * 9) * 1.6 * dt;
      e.vel.z += Math.cos(e.seed * 1.3 + e.age * 8) * 1.6 * dt;
      e.pos.addScaledVector(e.vel, dt);
      this.embers[alive++] = e;
    }
    this.embers.length = alive;
  }

  get count(): number {
    return this.embers.length;
  }

  private upload(): void {
    const sp = this.pos.array as Float32Array;
    const sd = this.data.array as Float32Array;
    this.embers.forEach((s, i) => {
      const u = s.age / s.life;
      sp[i * 3] = s.pos.x;
      sp[i * 3 + 1] = s.pos.y;
      sp[i * 3 + 2] = s.pos.z;
      sd[i * 2] = s.size;
      // They gutter as they cool.
      sd[i * 2 + 1] = (1 - u) * (0.65 + 0.35 * Math.sin(s.seed + s.age * 30));
    });
    this.geometry.instanceCount = this.embers.length;
    this.pos.needsUpdate = this.data.needsUpdate = true;
  }
}
