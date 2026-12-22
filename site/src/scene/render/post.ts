// The post-processing chain, from Little Railway's post.ts (decision 0027): the scene drawn into
// its own multisampled HDR target, ambient occlusion at half resolution, tilt-shift depth of field
// so the board looks like a model you could lean over, bloom to carry the lamps' glow, tone
// mapping, and a colour grade. The grade is retuned for the blue hour: a touch less saturated, the
// highlights toward the moon and the shadows toward the sky, both from the palette (decision 0030).
// At `low` quality, for software WebGL, it draws without multisampling, occlusion or tilt-shift.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import type { Quality } from './kit.ts';
import { LUMA, night, unit } from './palette.ts';

const v3 = (c: readonly [number, number, number]) => new THREE.Vector3(c[0], c[1], c[2]);

/** The last pass: runs after tone mapping, in display space. */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uLuma: { value: v3(LUMA) },
    uHigh: { value: v3(unit(night.gradeHighlight)) },
    uShadow: { value: v3(unit(night.gradeShadow)) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec3 uLuma;
    uniform vec3 uHigh;
    uniform vec3 uShadow;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      // A whisper of lens fringing toward the corners.
      vec2 off = c * r2 * 0.010;
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      float l = dot(col, uLuma);
      col = mix(vec3(l), col, 0.96);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.16);
      // Highlights toward the moon, shadows toward the sky: each tint's hue, not its brightness.
      col += (uHigh - vec3(dot(uHigh, uLuma))) * 0.12 * smoothstep(0.35, 1.0, l);
      col += (uShadow - vec3(dot(uShadow, uLuma))) * 0.1 * (1.0 - smoothstep(0.0, 0.4, l));
      col *= 1.0 - 0.5 * smoothstep(0.1, 0.6, r2);
      col += (hash(vUv * 937.0 + uTime) - 0.5) * 0.018;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/**
 * Draws the scene into its own multisampled HDR target and copies the resolved image into the
 * composer, so the composer's ping-pong buffers stay single-sampled.
 */
class ScenePass extends Pass {
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly quad: FullScreenQuad;
  private readonly copy: THREE.ShaderMaterial;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    samples: number,
  ) {
    super();
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples });
    this.needsSwap = false;
    this.copy = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms),
      vertexShader: CopyShader.vertexShader,
      fragmentShader: CopyShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    (this.copy.uniforms.tDiffuse as THREE.IUniform).value = this.rt.texture;
    this.quad = new FullScreenQuad(this.copy);
  }

  override setSize(w: number, h: number): void {
    this.rt.setSize(w, h);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _write: THREE.WebGLRenderTarget,
    read: THREE.WebGLRenderTarget,
  ): void {
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(read);
    this.quad.render(renderer);
  }

  /** Compiles every material in the scene for this pass's target, the hidden ones too. */
  warm(renderer: THREE.WebGLRenderer): void {
    renderer.setRenderTarget(this.rt);
    renderer.compile(this.scene, this.camera);
    renderer.setRenderTarget(null);
    // Three.js reads a shader's log the first time it's drawn with, which waits for every frame
    // the GPU has queued. Asked for now, it waits once, while the board is being built.
    for (const program of renderer.info.programs ?? []) program.getUniforms();
  }

  override dispose(): void {
    this.rt.dispose();
    this.copy.dispose();
    this.quad.dispose();
  }
}

/**
 * Miniature-style depth of field. Reuses the depth the occlusion pass drew, blurs at half
 * resolution with a radius per pixel, then blends the blur back over the sharp image, so the band
 * in focus stays pin sharp.
 */
class TiltShiftPass extends Pass {
  focus = 80;
  private readonly a = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  private readonly b = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  private readonly blur: THREE.ShaderMaterial;
  private readonly mix: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private w = 1;
  private h = 1;

  constructor(
    depth: THREE.Texture,
    camera: THREE.PerspectiveCamera,
    opts: { readonly dead: number; readonly range: number },
    private readonly radius: number,
  ) {
    super();
    const coc = /* glsl */ `
      uniform sampler2D tDepth;
      uniform float uNear, uFar, uFocus, uDead, uRange;
      float coc(vec2 uv) {
        float d = texture2D(tDepth, uv).x;
        float z = (uNear * uFar) / ((uFar - uNear) * d - uFar);
        return smoothstep(0.0, 1.0, clamp((abs(-z - uFocus) - uDead) / uRange, 0.0, 1.0));
      }`;
    const shared = () => ({
      tDiffuse: { value: null as THREE.Texture | null },
      tDepth: { value: depth },
      uNear: { value: camera.near },
      uFar: { value: camera.far },
      uFocus: { value: 80 },
      uDead: { value: opts.dead },
      uRange: { value: opts.range },
    });
    const vertexShader = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
    this.blur = new THREE.ShaderMaterial({
      uniforms: { ...shared(), uDir: { value: new THREE.Vector2() } },
      vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D tDiffuse;
        uniform vec2 uDir;
        ${coc}
        void main() {
          float c = coc(vUv);
          vec3 sum = vec3(0.0);
          float wsum = 0.0;
          for (int i = -6; i <= 6; i++) {
            float f = float(i) / 6.0;
            vec2 uv = vUv + uDir * f * c;
            // Taps out of focus count fully, those in focus barely, so sharp edges don't smear.
            float w = exp(-2.2 * f * f) * (0.06 + coc(uv));
            sum += texture2D(tDiffuse, uv).rgb * w;
            wsum += w;
          }
          gl_FragColor = vec4(sum / wsum, 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.mix = new THREE.ShaderMaterial({
      uniforms: { ...shared(), tBlur: { value: this.b.texture } },
      vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D tDiffuse, tBlur;
        ${coc}
        void main() {
          float c = coc(vUv);
          gl_FragColor = vec4(mix(texture2D(tDiffuse, vUv).rgb, texture2D(tBlur, vUv).rgb, smoothstep(0.0, 0.3, c)), 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    });
  }

  override setSize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.a.setSize(Math.round(w / 2), Math.round(h / 2));
    this.b.setSize(Math.round(w / 2), Math.round(h / 2));
  }

  override render(
    renderer: THREE.WebGLRenderer,
    write: THREE.WebGLRenderTarget,
    read: THREE.WebGLRenderTarget,
  ): void {
    // The radius is relative to a frame 1080 pixels tall, so the look doesn't depend on resolution.
    const px = (this.radius * this.h) / 1080;
    const u = (m: THREE.ShaderMaterial, name: string) => m.uniforms[name] as THREE.IUniform;
    for (const m of [this.blur, this.mix]) u(m, 'uFocus').value = this.focus;
    this.quad.material = this.blur;
    u(this.blur, 'tDiffuse').value = read.texture;
    (u(this.blur, 'uDir').value as THREE.Vector2).set(px / this.w, 0);
    renderer.setRenderTarget(this.a);
    this.quad.render(renderer);
    u(this.blur, 'tDiffuse').value = this.a.texture;
    (u(this.blur, 'uDir').value as THREE.Vector2).set(0, px / this.h);
    renderer.setRenderTarget(this.b);
    this.quad.render(renderer);
    this.quad.material = this.mix;
    u(this.mix, 'tDiffuse').value = read.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : write);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.a.dispose();
    this.b.dispose();
    this.blur.dispose();
    this.mix.dispose();
    this.quad.dispose();
  }
}

/** Runs a callback at a fixed point in the chain. */
class HookPass extends Pass {
  constructor(private readonly fn: () => void) {
    super();
    this.needsSwap = false;
  }

  override render(): void {
    this.fn();
  }
}

export interface Post {
  /** Translucent things, kept out of the occlusion pass's depth and normals. */
  readonly excludeFromAO: THREE.Object3D[];
  render(time: number, focus: number): void;
  resize(w: number, h: number, pixelRatio: number): void;
  /**
   * Compiles every shader the scene can draw with, what's hidden or out of view now included, and
   * waits for them, so no later frame does, which would take it about 95 ms (decision 0008).
   */
  warm(): void;
  dispose(): void;
}

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  quality: Quality,
): Post {
  const full = quality === 'full';
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
  const composer = new EffectComposer(renderer, target);
  const passes: Pass[] = [];
  const add = <P extends Pass>(pass: P): P => {
    composer.addPass(pass);
    passes.push(pass);
    return pass;
  };

  const main = add(new ScenePass(scene, camera, full ? 4 : 0));
  const excludeFromAO: THREE.Object3D[] = [];
  let gtao: GTAOPass | null = null;
  let tiltShift: TiltShiftPass | null = null;
  if (full) {
    add(
      new HookPass(() => {
        for (const o of excludeFromAO) o.visible = false;
      }),
    );
    gtao = add(new GTAOPass(scene, camera, size.x, size.y));
    gtao.updateGtaoMaterial({
      radius: 1.1,
      distanceExponent: 1.4,
      thickness: 1.2,
      scale: 1.3,
      samples: 10,
    });
    gtao.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 8,
      rings: 2,
      samples: 8,
    });
    gtao.blendIntensity = 0.9;
    add(
      new HookPass(() => {
        for (const o of excludeFromAO) o.visible = true;
      }),
    );
    tiltShift = add(new TiltShiftPass(gtao.depthTexture, camera, { dead: 14, range: 70 }, 18));
  }
  // Only what's brighter than the scenery ever is blooms: the lamps, the lights and the sparks.
  add(new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.55, 0.6, 1.1));
  add(new OutputPass());
  const grade = add(new ShaderPass(GradeShader));

  return {
    excludeFromAO,
    render(time, focus) {
      if (tiltShift !== null) tiltShift.focus = focus;
      (grade.uniforms.uTime as THREE.IUniform).value = time % 10;
      composer.render();
    },
    resize(w, h, pixelRatio) {
      composer.setPixelRatio(pixelRatio);
      composer.setSize(w, h);
      // Occlusion is the dearest pass, and at half resolution looks the same once denoised.
      gtao?.setSize(Math.round(w * pixelRatio * 0.5), Math.round(h * pixelRatio * 0.5));
    },
    warm() {
      main.warm(renderer);
    },
    dispose() {
      for (const pass of passes) pass.dispose();
      composer.dispose();
      target.dispose();
    },
  };
}
