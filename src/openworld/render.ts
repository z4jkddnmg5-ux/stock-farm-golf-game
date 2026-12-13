// Explore Stock Farm AAA render pipeline: the same cinematic chain as the hero holes (HDR HalfFloat MSAA target ->
// GTAO contact shadows from the resolved depth -> restrained golden-hour bloom -> ACES filmic + sRGB -> split-tone
// grade / vignette / dither -> SMAA), one composer per scene (open world + clubhouse interior), plus a player-following
// tight-frustum PCF sun shadow that is snapped to whole shadow texels in light space so it never shimmers while
// walking or driving.
import * as THREE from "three";
import { PostFX } from "../post";
import { renderQuality, type RenderQuality } from "../render-quality";

/** open-world shadow budget: wider than the golf framing (a truck at speed needs shadows well ahead) */
export interface OwShadowSpec { size: number; halfFoot: number; halfDrive: number; radius: number; bias: number; normalBias: number }
export function owShadowSpec(q: Pick<RenderQuality, "mobile">): OwShadowSpec {
  return q.mobile
    ? { size: 2048, halfFoot: 30, halfDrive: 44, radius: 2, bias: -0.0003, normalBias: 0.03 }
    : { size: 4096, halfFoot: 40, halfDrive: 62, radius: 2.5, bias: -0.00025, normalBias: 0.025 };
}

/**
 * Light-space texel snap: the shadow camera centre moves in whole shadow-map texels along the light's own right / up
 * axes (not world X/Z), so rasterised shadow edges stay locked to the ground as the focus point slides.
 * Returns the snapped world-space focus point (pure; tested).
 */
export function snapShadowFocus(p: THREE.Vector3, sunDir: THREE.Vector3, half: number, size: number, out = new THREE.Vector3()): THREE.Vector3 {
  const d = sunDir.clone().normalize();
  const up0 = Math.abs(d.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(up0, d).normalize();
  const up = new THREE.Vector3().crossVectors(d, right).normalize();
  const texel = (half * 2) / size;
  const a = Math.round(p.dot(right) / texel) * texel, b = Math.round(p.dot(up) / texel) * texel, c = p.dot(d);
  return out.copy(right).multiplyScalar(a).addScaledVector(up, b).addScaledVector(d, c);
}

export class OwRenderer {
  readonly quality: RenderQuality;
  readonly shadow: OwShadowSpec;
  private posts = new Map<THREE.Scene, PostFX>();
  private half = 0;
  constructor(private renderer: THREE.WebGLRenderer) {
    this.quality = renderQuality(window.innerWidth, window.innerHeight);
    this.shadow = owShadowSpec(this.quality);
  }
  /** configure the scene's sun for the open-world shadow budget */
  setupSun(sun: THREE.DirectionalLight): void {
    const s = this.shadow;
    sun.castShadow = true;
    sun.shadow.mapSize.set(s.size, s.size);
    sun.shadow.bias = s.bias; sun.shadow.normalBias = s.normalBias; sun.shadow.radius = s.radius;
    this.setHalf(sun, s.halfFoot);
  }
  setHalf(sun: THREE.DirectionalLight, half: number): void {
    if (Math.abs(half - this.half) < 0.01) return;
    this.half = half;
    const sc = sun.shadow.camera;
    sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.near = 20; sc.far = 900;
    sc.updateProjectionMatrix();
  }
  get shadowHalf(): number { return this.half; }
  /** follow the player with a texel-snapped frustum (lead it a little ahead when driving) */
  focus(sun: THREE.DirectionalLight, p: THREE.Vector3, sunDir: THREE.Vector3, driving: boolean): void {
    this.setHalf(sun, driving ? this.shadow.halfDrive : this.shadow.halfFoot);
    const f = snapShadowFocus(p, sunDir, this.half, this.shadow.size);
    const d = sunDir.clone().normalize();
    sun.position.copy(f).addScaledVector(d, 400);
    sun.target.position.copy(f);
    sun.target.updateMatrixWorld();
  }
  post(scene: THREE.Scene, camera: THREE.PerspectiveCamera): PostFX {
    let p = this.posts.get(scene);
    if (!p) { p = new PostFX(this.renderer, scene, camera, this.quality); this.posts.set(scene, p); }
    return p;
  }
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number, exposure: number): void {
    const r = this.renderer, cv = r.domElement;
    const w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height;
    if (Math.abs(camera.aspect - w / h) > 1e-3) { camera.aspect = w / h; camera.updateProjectionMatrix(); }
    const prevExp = r.toneMappingExposure;
    r.toneMappingExposure = exposure;
    r.info.autoReset = false; r.info.reset();
    const p = this.post(scene, camera);
    p.setSize(w, h);
    p.render(dt);
    r.toneMappingExposure = prevExp;
  }
}
