// Cinematic post: MSAA HDR scene target -> soft golden-hour bloom -> ACES filmic tone map + sRGB (OutputPass) ->
// warm-highlight / cool-shadow split-tone grade, gentle filmic contrast + saturation, subtle edge vignette, dither.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import type { RenderQuality } from "./render-quality";

export const GRADE_SHADER = {
  name: "StockFarmGrade",
  uniforms: { tDiffuse: { value: null as THREE.Texture | null }, uAspect: { value: 1 }, uVignette: { value: 0.24 } },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: [
    "uniform sampler2D tDiffuse; uniform float uAspect; uniform float uVignette; varying vec2 vUv;",
    "float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }",
    "void main(){",
    " vec3 c = texture2D(tDiffuse, vUv).rgb;",
    " float l = dot(c, vec3(0.2126, 0.7152, 0.0722));",
    // split tone: cool blue-grey shadows, warm golden highlights
    " c += vec3(-0.010, 0.002, 0.022) * (1.0 - smoothstep(0.0, 0.42, l));",
    " c += vec3(0.020, 0.009, -0.016) * smoothstep(0.55, 1.0, l);",
    // gentle filmic S-curve + saturation
    " c = mix(c, c * c * (3.0 - 2.0 * c), 0.16);",
    " float l2 = dot(c, vec3(0.2126, 0.7152, 0.0722));",
    " c = mix(vec3(l2), c, 1.07);",
    // subtle edge vignette (aspect-correct so phones don't get a tunnel)
    " vec2 q = vUv - 0.5; q.x *= max(uAspect, 1.0); q.y *= max(1.0 / uAspect, 1.0) * 0.8;",
    " c *= 1.0 - smoothstep(0.42, 1.0, length(q)) * uVignette;",
    " c += (h(gl_FragCoord.xy) - 0.5) / 255.0;",
    " gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);",
    "}",
  ].join("\n"),
};

export class PostFX {
  readonly composer: EffectComposer;
  private bloom: UnrealBloomPass | null = null;
  private grade: ShaderPass;
  private w = 0; private h = 0; private pr = 0;
  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, private q: RenderQuality) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), { type: THREE.HalfFloatType, samples: q.samples });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    if (q.bloom) {
      // only genuinely hot pixels bloom: the sun disk, specular glints on the ball / water / dew, sunlit cloud edges
      this.bloom = new UnrealBloomPass(new THREE.Vector2(Math.max(1, size.x * q.bloomScale), Math.max(1, size.y * q.bloomScale)), 0.4, 0.55, 12.0);
      this.composer.addPass(this.bloom);
    }
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GRADE_SHADER);
    this.composer.addPass(this.grade);
  }
  setSize(w: number, h: number): void {
    const pr = this.renderer.getPixelRatio();
    if (w === this.w && h === this.h && pr === this.pr) return;
    this.w = w; this.h = h; this.pr = pr;
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    if (this.bloom) this.bloom.setSize(Math.max(1, w * pr * this.q.bloomScale), Math.max(1, h * pr * this.q.bloomScale));
    this.grade.uniforms.uAspect!.value = w / Math.max(1, h);
  }
  render(dt?: number): void { this.composer.render(dt); }
  dispose(): void { this.composer.dispose(); this.bloom?.dispose(); }
}
