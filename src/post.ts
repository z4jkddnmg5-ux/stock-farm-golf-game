// Cinematic post: MSAA HDR scene target (with resolved depth) -> GTAO contact shadows (trees, shrubs, bunker lips,
// Tanner and the ball grounded into the turf) -> restrained highlight-only bloom -> ACES filmic tone map + sRGB
// (OutputPass) -> warm-highlight / cool-shadow split-tone grade, filmic contrast, subtle vignette, dither -> SMAA.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import type { RenderQuality } from "./render-quality";

export const GRADE_SHADER = {
  name: "StockFarmGrade",
  uniforms: { tDiffuse: { value: null as THREE.Texture | null }, uAspect: { value: 1 }, uVignette: { value: 0.2 }, uTexel: { value: new THREE.Vector2(1, 1) }, uSharp: { value: 0 } },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: [
    "uniform sampler2D tDiffuse; uniform float uAspect; uniform float uVignette; uniform vec2 uTexel; uniform float uSharp; varying vec2 vUv;",
    "float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }",
    "void main(){",
    " vec3 c = texture2D(tDiffuse, vUv).rgb;",
    // light unsharp mask (desktop tier only): the crisp, detailed read of the VR flyovers' ffmpeg finish
    " if (uSharp > 0.0) { vec3 bl = texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb + texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb + texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb + texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb; c = max(c + (c - bl * 0.25) * uSharp, 0.0); }",
    " float l = dot(c, vec3(0.2126, 0.7152, 0.0722));",
    // split tone: cool blue-grey shadows, warm golden highlights
    " c += vec3(-0.008, 0.002, 0.018) * (1.0 - smoothstep(0.0, 0.42, l));",
    " c += vec3(0.014, 0.007, -0.012) * smoothstep(0.55, 1.0, l);",
    // gentle filmic S-curve + saturation (crisp, clear Montana air rather than haze)
    " c = mix(c, c * c * (3.0 - 2.0 * c), 0.36);",
    " c = pow(max(c, 0.0), vec3(1.05));", // a touch denser mids (the flyover finish: gamma 0.94)
    " float l2 = dot(c, vec3(0.2126, 0.7152, 0.0722));",
    " c = mix(vec3(l2), c, 1.18);", // the palette itself is emerald now: keep the near tee turf off neon
    // subtle edge vignette (aspect-correct so phones don't get a tunnel)
    " vec2 q = vUv - 0.5; q.x *= max(uAspect, 1.0); q.y *= max(1.0 / uAspect, 1.0) * 0.8;",
    " c *= 1.0 - smoothstep(0.42, 1.0, length(q)) * uVignette;",
    " c += (h(gl_FragCoord.xy) - 0.5) / 255.0;",
    " gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);",
    "}",
  ].join("\n"),
};

/** GTAO tuned for an 18-hole outdoor scene: ~1.6 m world radius contact occlusion, fading out by ~120 m */
export const AO_PARAMS = { radius: 1.6, distanceExponent: 1.6, thickness: 1.4, scale: 1.15, samples: 16, distanceFallOff: 1.0 } as const;
export const AO_DENOISE = { lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 7, rings: 2, samples: 16 } as const;

/**
 * GTAO reading the scene pass's own MSAA-resolved depth (so alpha-tested pine needles, sage and blade cards occlude
 * exactly as they render, with no second geometry pass). The composer ping-pongs its two targets, so the depth texture
 * is re-pointed at whichever one the scene was just drawn into.
 */
export class ContactAOPass extends GTAOPass {
  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, w: number, h: number, depth: THREE.DepthTexture, private scaleK: number, samples: number = AO_PARAMS.samples, denoiseSamples: number = AO_DENOISE.samples) {
    super(scene, camera, Math.max(1, Math.round(w * scaleK)), Math.max(1, Math.round(h * scaleK)), { depthTexture: depth });
    this.updateGtaoMaterial({ ...AO_PARAMS, samples });
    this.updatePdMaterial({ lumaPhi: AO_DENOISE.lumaPhi, depthPhi: AO_DENOISE.depthPhi, normalPhi: AO_DENOISE.normalPhi, radius: AO_DENOISE.radius, rings: AO_DENOISE.rings, samples: denoiseSamples });
    this.blendIntensity = 0.82;
  }
  override setSize(w: number, h: number): void { super.setSize(Math.max(1, Math.round(w * this.scaleK)), Math.max(1, Math.round(h * this.scaleK))); }
  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, dt: number, mask: boolean): void {
    const d = readBuffer.depthTexture;
    if (d && d !== this.depthTexture) {
      this.depthTexture = d;
      this.gtaoMaterial.uniforms.tDepth!.value = d;
      this.pdMaterial.uniforms.tDepth!.value = d;
      (this as unknown as { depthRenderMaterial: THREE.ShaderMaterial }).depthRenderMaterial.uniforms.tDepth!.value = d;
    }
    super.render(renderer, writeBuffer, readBuffer, dt, mask);
  }
}

export class PostFX {
  readonly composer: EffectComposer;
  private bloom: UnrealBloomPass | null = null;
  private grade: ShaderPass;
  readonly ao: ContactAOPass | null = null;
  readonly smaa: SMAAPass | null = null;
  private w = 0; private h = 0; private pr = 0;
  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, private q: RenderQuality) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const W = Math.max(1, size.x), H = Math.max(1, size.y);
    const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: q.samples });
    if (q.ao) { rt.depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType); rt.depthTexture.format = THREE.DepthFormat; }
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    if (q.ao && rt.depthTexture) {
      this.ao = new ContactAOPass(scene, camera, W, H, rt.depthTexture, q.aoScale, q.aoSamples, q.aoDenoiseSamples);
      this.composer.addPass(this.ao);
    }
    if (q.bloom) {
      // only genuinely hot pixels bloom (sun disk, specular glints on ball / water / dew): no muddy haze over the course
      this.bloom = new UnrealBloomPass(new THREE.Vector2(Math.max(1, W * q.bloomScale), Math.max(1, H * q.bloomScale)), 0.22, 0.4, 14.0);
      this.composer.addPass(this.bloom);
    }
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GRADE_SHADER);
    this.composer.addPass(this.grade);
    if (q.smaa) { this.smaa = new SMAAPass(); this.composer.addPass(this.smaa); }
  }
  setSize(w: number, h: number): void {
    const pr = this.renderer.getPixelRatio();
    if (w === this.w && h === this.h && pr === this.pr) return;
    this.w = w; this.h = h; this.pr = pr;
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    if (this.bloom) this.bloom.setSize(Math.max(1, w * pr * this.q.bloomScale), Math.max(1, h * pr * this.q.bloomScale));
    this.grade.uniforms.uAspect!.value = w / Math.max(1, h);
    (this.grade.uniforms.uTexel!.value as THREE.Vector2).set(1 / Math.max(1, w * pr), 1 / Math.max(1, h * pr));
    this.grade.uniforms.uSharp!.value = this.q.mobile ? 0 : 0.35;
  }
  render(dt?: number): void { this.composer.render(dt); }
  dispose(): void { this.composer.dispose(); this.bloom?.dispose(); this.ao?.dispose(); this.smaa?.dispose(); }
}
