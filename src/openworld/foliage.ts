// Open-world forest: every one of the ~22,000 real lidar trees is a sculpted Draco ponderosa (the Hole 1 hero pines:
// LOD0 near, LOD1 mid) or, far out, an image-based pine card from the course atlas - no cone trees anywhere.
// Instances are re-packed per frame from precomputed matrices (distance bands + camera-frustum cull + a shadow ring
// around the player), so the whole property is 15 draw calls. Beyond the tight sun-shadow frustum, a baked crown-
// shadow map (each tree's long golden-hour shadow, cast along the real sun direction) darkens the ground's direct light
// so distant stands still sit in their own shade.
import * as THREE from "three";
import { bust } from "./net";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { configurePbrTexture, PBR_FILES, type PbrKey } from "../pbr";
import { heroMaterials, pineMatrix, pineVariant, type HeroLib, type HeroMaterials } from "../hero-assets";

export function hash2(x: number, y: number): number { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }

/** lazily loaded, shared PBR texture library (same files as the hero holes) */
export function pbrLib(base: string, renderer: THREE.WebGLRenderer): (key: PbrKey) => THREE.Texture {
  const cache = new Map<PbrKey, THREE.Texture>(), loader = new THREE.TextureLoader();
  const an = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return (key) => {
    let t = cache.get(key);
    if (!t) { t = loader.load(bust(base + PBR_FILES[key])); configurePbrTexture(t, key, an); cache.set(key, t); }
    return t;
  };
}

export interface OwTree { e: number; n: number; y: number; h: number; kind: number; variant: 0 | 1 | 2; m: Float32Array; cm: Float32Array; col: [number, number, number]; ccol: [number, number, number]; r: number }
export interface ForestLod { lod0: number; lod1: number }
export function forestLod(mobile: boolean): ForestLod { return mobile ? { lod0: 38, lod1: 115 } : { lod0: 62, lod1: 175 }; }
/** which band a tree at distance d renders in: 0 hero LOD0, 1 hero LOD1, 2 far card (pure; tested) */
export function lodBand(d: number, L: ForestLod): 0 | 1 | 2 { return d < L.lod0 ? 0 : d < L.lod1 ? 1 : 2; }

export function makeTrees(raw: [number, number, number, number][], ground: (e: number, n: number) => number, keep: (e: number, n: number) => boolean): OwTree[] {
  const out: OwTree[] = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), ax = new THREE.Vector3();
  const fam = [[0.86, 0.94, 0.9], [1.0, 1.0, 0.84], [1.08, 1.0, 0.86]];
  for (const [e, n, h0, kind] of raw) {
    if (!keep(e, n)) continue;
    const h = Math.max(4, h0), y = ground(e, n), x = e, z = -n;
    const variant = pineVariant({ x, z, h });
    const m = new Float32Array(16); pineMatrix({ x, z, y0: y, h, kind }, m4).toArray(m);
    q.setFromAxisAngle(up, hash2(x, z) * Math.PI * 2);
    ax.set(hash2(z, 1.3) - 0.5, 0, hash2(x, 2.7) - 0.5).normalize(); q2.setFromAxisAngle(ax, (hash2(x * 0.7, z * 1.9) - 0.5) * 0.06); q.premultiply(q2);
    const hh = h * 1.04, w = hh * (kind === 1 ? 1.3 : 0.88 + hash2(z, x) * 0.36);
    const cm = new Float32Array(16); m4.compose(p.set(x, y - 0.15, z), q, s.set(w, hh, w)).toArray(cm);
    const k = 0.82 + hash2(x * 3, z) * 0.3, f = hash2(x * 5.1, z * 2.3);
    const ff = fam[Math.floor(f * 3)]!, kc = 0.86 + hash2(x * 3, z) * 0.26;
    out.push({ e, n, y, h, kind, variant, m, cm, col: [k * (0.86 + f * 0.16), k * (0.95 + f * 0.04), k * (0.86 - f * 0.06)], ccol: [kc * ff[0]!, kc * ff[1]!, kc * ff[2]!], r: h * (kind === 1 ? 0.45 : 0.32) });
  }
  return out;
}

function cardGeometry(variant: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const p = new THREE.PlaneGeometry(0.5, 1).translate(0, 0.5, 0).rotateY((k * Math.PI) / 3);
    const uv = p.attributes.uv!.array as Float32Array;
    for (let i = 0; i < uv.length; i += 2) uv[i] = (uv[i]! + variant) / 3;
    const ps = p.attributes.position!.array as Float32Array, nn = p.attributes.normal!.array as Float32Array;
    for (let i = 0; i < nn.length; i += 3) { const x = ps[i]! * 2.2, z = ps[i + 2]! * 2.2, y = 0.5 + (ps[i + 1]! - 0.55) * 0.4; const l = Math.hypot(x, y, z); nn[i] = x / l; nn[i + 1] = y / l; nn[i + 2] = z / l; }
    parts.push(p);
  }
  return mergeGeometries(parts)!;
}
function cardMaterial(atlas: THREE.Texture, time: { value: number }): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map: atlas, alphaTest: 0.45, side: THREE.DoubleSide, alphaToCoverage: true, color: new THREE.Color(0.9, 0.9, 0.88) });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime; varying float vTreeY;")
      .replace("#include <begin_vertex>", ["#include <begin_vertex>", "float tH = transformed.y; vTreeY = tH; vec2 ip = vec2(0.0);", "#ifdef USE_INSTANCING", "ip = instanceMatrix[3].xz;", "#endif",
        "float ph = dot(ip, vec2(0.13, 0.17)); float sway = sin(uTime * 1.1 + ph) * 0.6 + sin(uTime * 2.6 + ph * 1.7) * 0.25;", "transformed.x += sway * 0.016 * tH * tH; transformed.z += cos(uTime * 0.85 + ph) * 0.009 * tH * tH;"].join("\n"));
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vTreeY;")
      .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(0.5, 0.56, 0.52), vec3(1.1, 1.06, 0.92), smoothstep(0.04, 0.85, vTreeY));");
  };
  return mat;
}

interface Slot { im: THREE.InstancedMesh; n: number; variant: number; lod: 0 | 1 | 2 }
export class OwForest {
  readonly group = new THREE.Group();
  private slots: Slot[] = [];
  private cards: Slot[] = [];
  private grid = new Map<number, OwTree[]>();
  private frustum = new THREE.Frustum();
  private pm = new THREE.Matrix4();
  private sphere = new THREE.Sphere();
  private last = new THREE.Vector3(1e9, 0, 0); private lastQ = new THREE.Quaternion();
  hidden = new Set<OwTree>();
  mats: HeroMaterials | null = null;
  stats = { lod0: 0, lod1: 0, cards: 0, hero: false };
  readonly lodSpec: ForestLod;
  constructor(readonly trees: OwTree[], atlas: THREE.Texture, private time: { value: number }, mobile: boolean) {
    this.group.name = "ow-forest";
    this.lodSpec = forestLod(mobile);
    for (const t of trees) { const k = Math.floor(t.e / 48) * 100003 + Math.floor(t.n / 48); let l = this.grid.get(k); if (!l) this.grid.set(k, (l = [])); l.push(t); }
    const cmat = cardMaterial(atlas, time);
    for (let v = 0; v < 3; v++) {
      const cap = trees.filter((t) => t.variant === v).length || 1;
      const im = new THREE.InstancedMesh(cardGeometry(v), cmat, cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.setColorAt(0, new THREE.Color(1, 1, 1));
      im.castShadow = false; im.receiveShadow = false; im.frustumCulled = false; im.count = 0; im.name = "ow-pine-cards-" + v; // far crowns: baked shadow map
      this.group.add(im); this.cards.push({ im, n: 0, variant: v, lod: 2 });
    }
  }
  /** swap in the sculpted pines once the Draco library has streamed in */
  attachHero(lib: HeroLib, tex: (k: PbrKey) => THREE.Texture): void {
    this.mats = heroMaterials(tex, this.time);
    for (const p of [...lib.pines, ...lib.pinesLod]) for (const part of p) if (part.geometry.attributes.uv && !part.geometry.attributes.uv1) part.geometry.setAttribute("uv1", part.geometry.attributes.uv);
    for (let v = 0; v < 3; v++) {
      const all = this.trees.filter((t) => t.variant === v).length;
      for (const [lod, parts] of [[0, lib.pines[v]!], [1, lib.pinesLod[v]!]] as const) for (const part of parts) {
        const cap = Math.max(1, Math.min(all, lod === 0 ? 900 : 5000));
        const im = new THREE.InstancedMesh(part.geometry, part.material === "PineNeedles" ? this.mats.needles : this.mats.bark, cap);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.setColorAt(0, new THREE.Color(1, 1, 1));
        im.castShadow = lod === 0; im.receiveShadow = true; im.frustumCulled = false; im.count = 0; im.name = "ow-pine-" + v + "-lod" + lod + "-" + part.material; // only the near ring casts into the tight sun frustum
        this.group.add(im); this.slots.push({ im, n: 0, variant: v, lod });
      }
    }
    this.stats.hero = true;
    this.last.set(1e9, 0, 0);
  }
  /** repack visible instances (cheap: only when the camera moved / turned) */
  update(cam: THREE.PerspectiveCamera, focus: THREE.Vector3, shadowHalf: number, force = false): void {
    const moved = cam.position.distanceToSquared(this.last) > 0.36 || cam.quaternion.angleTo(this.lastQ) > 0.03;
    if (!moved && !force) return;
    this.last.copy(cam.position); this.lastQ.copy(cam.quaternion);
    cam.updateMatrixWorld();
    this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pm);
    const L = this.lodSpec, hero = this.slots.length > 0;
    for (const s of this.slots) s.n = 0;
    for (const s of this.cards) s.n = 0;
    const ce = cam.position.x, cn = -cam.position.z, fe = focus.x, fn = -focus.z;
    const put = (s: Slot, t: OwTree, card: boolean) => {
      if (s.n >= s.im.instanceMatrix.count) return;
      (s.im.instanceMatrix.array as Float32Array).set(card ? t.cm : t.m, s.n * 16);
      const c = card ? t.ccol : t.col, ca = s.im.instanceColor!.array as Float32Array; ca[s.n * 3] = c[0]; ca[s.n * 3 + 1] = c[1]; ca[s.n * 3 + 2] = c[2];
      s.n++;
    };
    let n0 = 0, n1 = 0, n2 = 0;
    for (const t of this.trees) {
      if (this.hidden.has(t)) continue;
      const d = Math.hypot(t.e - ce, t.n - cn);
      const band = hero ? lodBand(d, L) : 2;
      if (band === 2) { put(this.cards[t.variant]!, t, true); n2++; continue; }
      // frustum cull, but keep everything that can throw a shadow into the tight sun frustum around the player
      const inShadow = Math.abs(t.e - fe) < shadowHalf + t.h * 2.6 && Math.abs(t.n - fn) < shadowHalf + t.h * 2.6;
      this.sphere.center.set(t.e, t.y + t.h * 0.5, -t.n); this.sphere.radius = t.h * 0.75;
      if (!inShadow && !this.frustum.intersectsSphere(this.sphere)) continue;
      for (const s of this.slots) if (s.variant === t.variant && s.lod === band) put(s, t, false);
      if (band === 0) n0++; else n1++;
    }
    for (const s of [...this.slots, ...this.cards]) { s.im.count = s.n; s.im.instanceMatrix.needsUpdate = true; if (s.im.instanceColor) s.im.instanceColor.needsUpdate = true; }
    this.stats = { lod0: n0, lod1: n1, cards: n2, hero };
  }
  /** trees whose trunk is within r of a point (for collision) */
  near(e: number, n: number, r: number): OwTree[] {
    const out: OwTree[] = [];
    for (let gx = Math.floor((e - r) / 48); gx <= Math.floor((e + r) / 48); gx++) for (let gy = Math.floor((n - r) / 48); gy <= Math.floor((n + r) / 48); gy++) {
      const l = this.grid.get(gx * 100003 + gy); if (!l) continue;
      for (const t of l) if (Math.hypot(t.e - e, t.n - n) < r) out.push(t);
    }
    return out;
  }
}

/** shadow-direction footprint of one tree (EN offsets of the crown shadow centre + semi axes), pure / tested */
export function crownShadow(h: number, sun: THREE.Vector3): { de: number; dn: number; along: number; across: number; ang: number } {
  const d = sun.clone().normalize();
  const horiz = Math.hypot(d.x, d.z) || 1;
  const L = h * (horiz / Math.max(0.08, d.y)); // full shadow length on flat ground
  const se = -d.x / horiz, sn = d.z / horiz; // away from the sun, in E/N (three z = -N)
  return { de: se * L * 0.62, dn: sn * L * 0.62, along: L * 0.4, across: h * 0.26, ang: Math.atan2(sn, se) };
}

/** bake every tree's long crown shadow into a 2 m/px map over the splat box (white = lit, dark = shade) */
export function bakeTreeShadows(trees: OwTree[], sun: THREE.Vector3, box: { eMin: number; nMin: number; w: number; h: number }, mpp = 2): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const W = Math.round(box.w / mpp), H = Math.round(box.h / mpp);
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d"); if (!g) return null;
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);

  for (const t of trees) {
    const s = crownShadow(t.h, sun);
    const x = (t.e + s.de - box.eMin) / mpp, y = (box.nMin + box.h - (t.n + s.dn)) / mpp;
    g.fillStyle = "rgba(0,0,0," + (t.kind === 1 ? 0.5 : 0.42) + ")";
    g.beginPath(); g.ellipse(x, y, s.along / mpp, Math.max(0.8, s.across / mpp), -s.ang, 0, Math.PI * 2); g.fill();
  }
  // one soft blur pass over the whole map (a per-ellipse canvas filter is far too slow on software rasterisers)
  const cv2 = document.createElement("canvas"); cv2.width = W; cv2.height = H;
  const g2 = cv2.getContext("2d");
  if (g2) { g2.filter = "blur(1.2px)"; g2.drawImage(cv, 0, 0); }
  const tex = new THREE.CanvasTexture(g2 ? cv2 : cv);
  tex.colorSpace = THREE.NoColorSpace; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true;
  return tex;
}
