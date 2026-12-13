// 3D ground cover that follows the player / vehicle: a world-anchored jittered lattice of real grass tufts (Montana
// pasture grass, bluegrass rough, golden fescue wisps on the native ground, sparse shoulder / duff blades) re-packed
// as you move, wind-animated with travelling gusts, root-darkened / sun-tipped, fading out softly at the patch rim so
// there is never a visible ring. Ground classes come from a lazily cached 1 m raster of the open-world ground rules.
import * as THREE from "three";
import { OW_NOISE_GLSL, OW_PALETTE } from "./terrain-shader";

export const GrassCode = { None: 0, Meadow: 1, Rough: 2, Fescue: 3, Sparse: 4 } as const;
export type GrassCode = (typeof GrassCode)[keyof typeof GrassCode];
export interface GrassSpec { radius: number; spacing: number; cap: number; refill: number }
export function grassSpec(mobile: boolean): GrassSpec { return mobile ? { radius: 13, spacing: 0.42, cap: 4200, refill: 2 } : { radius: 24, spacing: 0.3, cap: 21000, refill: 2.5 }; }
const BLADES = 6;

function h2(x: number, y: number): number { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }

/** lattice points (world-anchored, so tufts never swim as the centre moves) within radius of (ce, cn) — pure / tested */
export function latticePoints(ce: number, cn: number, radius: number, spacing: number, visit: (e: number, n: number, i: number, j: number) => boolean | void): number {
  const i0 = Math.floor((ce - radius) / spacing), i1 = Math.ceil((ce + radius) / spacing);
  const j0 = Math.floor((cn - radius) / spacing), j1 = Math.ceil((cn + radius) / spacing);
  let n = 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const e = (i + h2(i, j) * 0.9) * spacing, nn = (j + h2(j + 0.5, i) * 0.9) * spacing;
    if ((e - ce) * (e - ce) + (nn - cn) * (nn - cn) > radius * radius) continue;
    if (visit(e, nn, i, j) === false) return n;
    n++;
  }
  return n;
}

/** lazily evaluated 1 m class raster (0 = not computed yet, else code + 1) */
export class CodeRaster {
  private a: Uint8Array;
  constructor(readonly eMin: number, readonly nMin: number, readonly w: number, readonly h: number, private fn: (e: number, n: number) => number) { this.a = new Uint8Array(w * h); }
  at(e: number, n: number): number {
    const i = Math.floor(e - this.eMin), j = Math.floor(n - this.nMin);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return 0;
    const k = j * this.w + i; let v = this.a[k]!;
    if (v === 0) { v = this.fn(this.eMin + i + 0.5, this.nMin + j + 0.5) + 1; this.a[k] = v; }
    return v - 1;
  }
}

function tuft(): THREE.InstancedBufferGeometry {
  const lv = [0, 0.35, 0.68, 1], wd = [1, 0.8, 0.5, 0];
  const pos: number[] = [], bl: number[] = [], idx: number[] = [];
  for (let b = 0; b < BLADES; b++) {
    const a = h2(b, 1.7) * Math.PI * 2, r = Math.sqrt(h2(b, 2.9));
    const bx = Math.cos(a) * r, bz = Math.sin(a) * r, yaw = h2(b, 3.3) * Math.PI * 2, hf = 0.62 + h2(b, 4.1) * 0.38;
    const o = pos.length / 3;
    for (let l = 0; l < 4; l++) for (const sd of l === 3 ? [0] : [-0.5, 0.5]) { pos.push(sd * wd[l]!, lv[l]!, 0); bl.push(bx, bz, yaw, hf); }
    idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4, o + 3, o + 5, o + 4, o + 4, o + 5, o + 6);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute("aBlade", new THREE.Float32BufferAttribute(bl, 4));
  g.setIndex(idx);
  return g;
}
const c3 = (c: readonly number[]) => "vec3(" + c.map((x) => x.toFixed(4)).join(",") + ")";

export class GrassCarpet {
  readonly mesh: THREE.Mesh;
  private iP: THREE.InstancedBufferAttribute; private iK: THREE.InstancedBufferAttribute;
  private geo: THREE.InstancedBufferGeometry;
  private cx = 1e9; private cn = 1e9;
  readonly uCenter = { value: new THREE.Vector3() };
  count = 0;
  constructor(readonly spec: GrassSpec, private code: (e: number, n: number) => GrassCode, private height: (e: number, n: number) => number, time: { value: number }) {
    const g = tuft(); this.geo = g;
    this.iP = new THREE.InstancedBufferAttribute(new Float32Array(spec.cap * 4), 4); this.iP.setUsage(THREE.DynamicDrawUsage);
    this.iK = new THREE.InstancedBufferAttribute(new Float32Array(spec.cap * 4), 4); this.iK.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("iP", this.iP); g.setAttribute("iK", this.iK); g.instanceCount = 0;
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    mat.name = "ow-grass";
    const R = spec.radius;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = time; sh.uniforms.uCenter = this.uCenter;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", ["#include <common>", "attribute vec4 aBlade; attribute vec4 iP; attribute vec4 iK; uniform float uTime; uniform vec3 uCenter; varying vec3 vGCol; varying float vGT;", OW_NOISE_GLSL].join("\n"))
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
        .replace("#include <begin_vertex>", [
          "float kind = iK.x; float t = position.y;",
          "float d = length(iP.xz - uCenter.xz);",
          "float fade = 1.0 - smoothstep(" + (R * 0.62).toFixed(2) + ", " + (R * 0.98).toFixed(2) + ", d);",
          "float h = iP.w * aBlade.w * fade;",
          "float rot = iK.y + aBlade.z; float cs = cos(rot), sn = sin(rot);",
          "float wdt = (kind > 2.5 && kind < 3.5 ? 0.012 : 0.022) * iK.w;",
          "vec2 base = vec2(aBlade.x, aBlade.y) * (kind > 0.5 && kind < 1.5 ? 0.16 : 0.11);",
          "vec3 lp = vec3(position.x * wdt, t * h, 0.0);",
          "lp.xz = vec2(lp.x * cs, lp.x * sn);",
          // natural outward lean + travelling wind gusts (stronger on tall pasture grass)
          "vec2 lean = vec2(-sn, cs) * t * t * h * 0.32;",
          "vec2 wdir = normalize(vec2(0.86, 0.42)); float gust = owN(iP.xz * 0.06 + wdir * uTime * 0.9) * 0.7 + owN(iP.xz * 0.5 + uTime * 2.2) * 0.3;",
          "vec2 bend = wdir * t * t * h * (0.12 + 0.55 * gust);",
          "vec3 transformed = vec3(iP.x + base.x + lp.x + lean.x + bend.x, iP.y + lp.y - length(bend + lean) * t * 0.35, iP.z + base.y + lp.z + lean.y + bend.y);",
          "vGT = t;",
          "vec3 cm = kind < 1.5 ? mix(" + c3(OW_PALETTE.meadowLush) + ", " + c3(OW_PALETTE.meadowGold) + ", 0.3 + 0.7 * iK.z) * 1.22 : kind < 2.5 ? " + c3(OW_PALETTE.rough) + " * (1.1 + 0.3 * iK.z) + vec3(0.03, 0.025, 0.0) * iK.z : kind < 3.5 ? mix(vec3(0.3, 0.24, 0.1), vec3(0.42, 0.34, 0.16), iK.z) : mix(vec3(0.2, 0.2, 0.09), vec3(0.34, 0.28, 0.13), iK.z);",
          "vGCol = cm * mix(0.58, 1.28, smoothstep(0.0, 0.9, t)) * (0.9 + 0.2 * gust);",
        ].join("\n"));
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vGCol; varying float vGT;")
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = vGCol;");
    };
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.receiveShadow = true; this.mesh.name = "ow-grass";
  }
  /** re-pack around (e, n) when the focus moved more than the refill step */
  focus(e: number, n: number, y: number, force = false): void {
    this.uCenter.value.set(e, y, -n);
    if (!force && Math.hypot(e - this.cx, n - this.cn) < this.spec.refill) return;
    this.cx = e; this.cn = n;
    const P = this.iP.array as Float32Array, K = this.iK.array as Float32Array, cap = this.spec.cap;
    let k = 0;
    latticePoints(e, n, this.spec.radius, this.spec.spacing, (pe, pn, i, j) => {
      if (k >= cap) return false;
      const c = this.code(pe, pn);
      if (c === GrassCode.None) return;
      const r = h2(i * 0.37, j * 0.71);
      if (c === GrassCode.Fescue && r > 0.55) return;
      if (c === GrassCode.Sparse && r > 0.3) return;
      const hh = c === GrassCode.Meadow ? 0.32 + r * 0.3 : c === GrassCode.Rough ? 0.13 + r * 0.08 : c === GrassCode.Fescue ? 0.36 + r * 0.32 : 0.12 + r * 0.14;
      P[k * 4] = pe; P[k * 4 + 1] = this.height(pe, pn) - 0.02; P[k * 4 + 2] = -pn; P[k * 4 + 3] = hh;
      K[k * 4] = c; K[k * 4 + 1] = h2(j, i) * 6.283; K[k * 4 + 2] = h2(i * 1.3 + 0.2, j * 0.9); K[k * 4 + 3] = 0.8 + h2(j * 2.1, i) * 0.5;
      k++;
    });
    this.count = k; this.geo.instanceCount = k;
    this.iP.needsUpdate = true; this.iK.needsUpdate = true;
    this.iP.clearUpdateRanges(); this.iK.clearUpdateRanges();
    this.iP.addUpdateRange(0, k * 4); this.iK.addUpdateRange(0, k * 4);
  }
}
