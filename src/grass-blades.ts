// Real 3D turf: instanced, tapered, curved grass-blade tufts on the tee boxes, the green collar / fringe ring, every bunker
// lip (shaggy overhanging turf + golden Idaho fescue wisps over the sand) and a dense dynamic patch that follows the ball,
// so the camera always looks down at tactile blades around Tanner's shoes. Placement is pure + deterministic (tested);
// rendering is InstancedBufferGeometry chunks with a custom blade shader (root AO, sunlit tips, backlit SSS, multi-frequency
// wind gusts synced to World.setWind, smooth distance fade, per-device density budget).
import * as THREE from "three";
import type { Course } from "./course";
import { SUN_DIR } from "./atmosphere";
import { FAIRWAY_GLSL, fieldAt, type FairwayField } from "./fairway";

export const TURF_KINDS = ["tee", "fairway", "collar", "rough", "lip", "wisp", "cut"] as const;
export type TurfKind = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export interface TurfSpec { h: [number, number]; r: number; lean: number; col: [number, number, number]; naip: number; fade: number; width: number }
/** per-kind blade height range (m), tuft footprint radius (m), lean / flex, base albedo (linear), NAIP colour match, fade-out distance (m), blade width (m).
 *  naip >= 2 is a sentinel: the blade takes the exact shared fairway (2) / first-cut (3) albedo + mowing lean of the terrain under it. */
export const TURF_SPEC: TurfSpec[] = [
  { h: [0.026, 0.04], r: 0.06, lean: 0.3, col: [0.09, 0.14, 0.045], naip: 4, fade: 18, width: 0.0042 },   // tee: tight short cut (shared turf, no stripes)
  { h: [0.02, 0.034], r: 0.055, lean: 0.55, col: [0.09, 0.14, 0.045], naip: 2, fade: 18, width: 0.004 },  // fairway: tight, combed by the mower
  { h: [0.045, 0.07], r: 0.06, lean: 0.4, col: [0.075, 0.14, 0.045], naip: 0.6, fade: 24, width: 0.0036 },  // collar / fringe
  { h: [0.07, 0.13], r: 0.085, lean: 0.6, col: [0.11, 0.2, 0.05], naip: 0.72, fade: 26, width: 0.0042 },   // rough
  { h: [0.1, 0.22], r: 0.1, lean: 0.9, col: [0.12, 0.2, 0.05], naip: 0.55, fade: 55, width: 0.0048 },     // bunker lip shaggy turf
  { h: [0.22, 0.44], r: 0.09, lean: 1.0, col: [0.42, 0.33, 0.13], naip: 0.12, fade: 70, width: 0.0042 },    // golden fescue wisps
  { h: [0.05, 0.085], r: 0.07, lean: 0.55, col: [0.08, 0.13, 0.045], naip: 3, fade: 22, width: 0.004 },    // first cut / intermediate rough
];
/** first-cut band width (m) outside the real fairway edge */
export const FIRST_CUT_W = 1.8;
export const BLADES_PER_TUFT = 9;
export const BLADE_VERTS = 7;

export interface TurfInput {
  surface: { u0: number; v0: number; step: number; nu: number; nv: number };
  classes: Uint8Array;
  greenRing?: [number, number][];
  height: (x: number, z: number) => number;
  seed: number;
  /** 1 = desktop ultra density, ~0.4 = mobile */
  density: number;
  /** real fairway field: fairway blades + a first-cut fringe along every fairway edge */
  field?: FairwayField;
}
/** packed instances: pos xyz | par (h, r, yaw, lean) | dir (dx, dz, fade, naipMix) | col rgb */
export interface TurfPlan { n: number; pos: Float32Array; par: Float32Array; dir: Float32Array; col: Float32Array; kind: Uint8Array; counts: number[] }

function hash(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function smooth(e0: number, e1: number, x: number) { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }

class Builder {
  n = 0; pos: Float32Array; par: Float32Array; dir: Float32Array; col: Float32Array; kind: Uint8Array; counts = [0, 0, 0, 0, 0, 0, 0];
  constructor(readonly cap: number) {
    this.pos = new Float32Array(cap * 3); this.par = new Float32Array(cap * 4); this.dir = new Float32Array(cap * 4); this.col = new Float32Array(cap * 3); this.kind = new Uint8Array(cap);
  }
  add(k: TurfKind, x: number, y: number, z: number, r1: number, r2: number, r3: number, dx = 0, dz = 0, leanK = 1, hK = 1): boolean {
    if (this.n >= this.cap) return false;
    const s = TURF_SPEC[k]!, i = this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.par[i * 4] = (s.h[0] + (s.h[1] - s.h[0]) * r1) * hK; this.par[i * 4 + 1] = s.r * (0.8 + r2 * 0.4);
    this.par[i * 4 + 2] = r3 * Math.PI * 2; this.par[i * 4 + 3] = s.lean * leanK;
    const l = Math.hypot(dx, dz);
    // free lean: random direction; directed lean (bunker lip): toward the sand
    const a = r2 * Math.PI * 2;
    this.dir[i * 4] = l > 1e-6 ? dx / l : Math.cos(a); this.dir[i * 4 + 1] = l > 1e-6 ? dz / l : Math.sin(a);
    this.dir[i * 4 + 2] = s.fade; this.dir[i * 4 + 3] = s.naip;
    // subtle biological variation: brightness + a yellow / blue-green hue drift
    const matched = s.naip >= 2, v = matched ? 0.92 + r1 * 0.16 : 0.72 + r1 * 0.5, hue = (r3 - 0.5) * (matched ? 0.15 : 0.4);
    this.col[i * 3] = s.col[0] * v * (1 + hue); this.col[i * 3 + 1] = s.col[1] * v; this.col[i * 3 + 2] = s.col[2] * v * (1 - hue);
    this.kind[i] = k; this.counts[k]!++;
    return true;
  }
  done(): TurfPlan {
    const n = this.n;
    return { n, pos: this.pos.slice(0, n * 3), par: this.par.slice(0, n * 4), dir: this.dir.slice(0, n * 4), col: this.col.slice(0, n * 3), kind: this.kind.slice(0, n), counts: this.counts };
  }
}

/** signed distance (m) to a closed ring in (u, v): negative inside */
export function ringSigned(ring: [number, number][], u: number, v: number): number {
  let inside = false, d = Infinity;
  for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
    const [ua, va] = ring[a]!, [ub, vb] = ring[b]!;
    if ((va > v) !== (vb > v) && u < ((ub - ua) * (v - va)) / (vb - va) + ua) inside = !inside;
    const dx = ua - ub, dy = va - vb, l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((u - ub) * dx + (v - vb) * dy) / l2));
    d = Math.min(d, Math.hypot(u - ub - dx * t, v - vb - dy * t));
  }
  return inside ? -d : d;
}

/** bilinear bunker weight (same sampling as Course.bunkerWeight / the terrain mask) */
export function bunkerWeightAt(inp: Pick<TurfInput, "surface" | "classes">, x: number, z: number): number {
  const s = inp.surface, fu = (x - s.u0) / s.step - 0.5, fv = (-z - s.v0) / s.step - 0.5;
  const i = Math.floor(fu), j = Math.floor(fv), tx = fu - i, ty = fv - j;
  const at = (ii: number, jj: number) => (ii < 0 || jj < 0 || ii >= s.nu || jj >= s.nv ? 0 : inp.classes[jj * s.nu + ii] === 6 ? 1 : 0);
  return (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - ty) + (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * ty;
}
function classAt(inp: Pick<TurfInput, "surface" | "classes">, x: number, z: number): number {
  const s = inp.surface, i = Math.floor((x - s.u0) / s.step), j = Math.floor((-z - s.v0) / s.step);
  return i < 0 || j < 0 || i >= s.nu || j >= s.nv ? -1 : inp.classes[j * s.nu + i]!;
}

export const TURF_CAP = 90000;
/** Static turf for a hole: tee boxes, collar / fringe ring around the real green outline, every bunker lip. Game frame x = u, z = -v. */
export function planTurf(inp: TurfInput, cap = TURF_CAP): TurfPlan {
  const { surface: s, classes, seed, density } = inp;
  const B = new Builder(Math.round(cap * Math.min(1, Math.max(0.15, density))));
  const st = s.step;
  const ring = inp.greenRing;
  // ring bbox for the collar pass
  let ru0 = Infinity, ru1 = -Infinity, rv0 = Infinity, rv1 = -Infinity;
  if (ring) for (const [u, v] of ring) { ru0 = Math.min(ru0, u); ru1 = Math.max(ru1, u); rv0 = Math.min(rv0, v); rv1 = Math.max(rv1, v); }
  const onGreen = (x: number, z: number) => !!ring && x > ru0 - 2 && x < ru1 + 2 && -z > rv0 - 2 && -z < rv1 + 2 && ringSigned(ring, x, -z) < 0.02;
  const nTee = Math.round(10 * density), nCol = Math.round(130 * density), nLip = Math.round(56 * density);
  for (let j = 0; j < s.nv; j++) for (let i = 0; i < s.nu; i++) {
    const k = j * s.nu + i, cl = classes[k]!;
    const u = s.u0 + i * st, v = s.v0 + j * st;
    // 1) tee boxes: dense tight-cut carpet
    if (cl === 3) {
      for (let q = 0; q < nTee; q++) {
        const x = u + hash(i, j * 64 + q, seed) * st, z = -(v + hash(i, j * 64 + q, seed + 1) * st);
        if (bunkerWeightAt(inp, x, z) > 0.02) continue;
        B.add(0, x, inp.height(x, z), z, hash(i, j * 64 + q, seed + 2), hash(i, j * 64 + q, seed + 3), hash(i, j * 64 + q, seed + 4));
      }
      continue;
    }
    if (cl === 8 || cl === 9) continue;
    // 2) collar / fringe ring: a crisp, slightly taller step out of the bentgrass
    const nearRingBox = ring && u > ru0 - 2.5 && u < ru1 + 2.5 && v > rv0 - 2.5 && v < rv1 + 2.5;
    if (ring && nearRingBox && cl !== 6) {
      const dc = ringSigned(ring, u + st / 2, v + st / 2);
      if (dc > -1.2 && dc < 2.2) {
        for (let q = 0; q < nCol; q++) {
          const h1 = hash(i * 7 + q, j, seed + 10), h2 = hash(i, j * 7 + q, seed + 11);
          const x = u + h1 * st, vv = v + h2 * st, z = -vv;
          const d = ringSigned(ring, x, vv);
          if (d < 0.03 || d > 1.5) continue;
          if (bunkerWeightAt(inp, x, z) > 0.02) continue;
          const c2 = classAt(inp, x, z); if (c2 === 8 || c2 === 9) continue;
          // collar band 0..0.9 m, feathering out into the apron
          if (d > 0.9 && hash(i * 7 + q, j, seed + 12) < smooth(0.9, 1.5, d)) continue;
          B.add(d < 0.9 ? 2 : 1, x, inp.height(x, z), z, hash(i * 7 + q, j, seed + 13), hash(i * 7 + q, j, seed + 14), hash(i * 7 + q, j, seed + 15), 0, 0, 1, d < 0.12 ? 0.8 : 1);
        }
      }
    }
    // 3) bunker lips: shaggy overhanging turf + golden fescue wisps leaning out over the sand
    if (cl !== 6) {
      let nb = false;
      for (let dj = -2; dj <= 2 && !nb; dj++) for (let di = -2; di <= 2 && !nb; di++) {
        const ii = i + di, jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < s.nu && jj < s.nv && classes[jj * s.nu + ii] === 6) nb = true;
      }
      if (!nb) continue;
    } else {
      // only the outermost bunker cells (overhang zone)
      let edge = false;
      for (let dj = -1; dj <= 1 && !edge; dj++) for (let di = -1; di <= 1 && !edge; di++) {
        const ii = i + di, jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < s.nu && jj < s.nv && classes[jj * s.nu + ii] !== 6) edge = true;
      }
      if (!edge) continue;
    }
    for (let q = 0; q < nLip; q++) {
      const h1 = hash(i * 5 + q, j, seed + 20), h2 = hash(i, j * 5 + q, seed + 21);
      const x = u + h1 * st, z = -(v + h2 * st);
      const bw = bunkerWeightAt(inp, x, z);
      if (bw < 0.025 || bw > 0.6) continue;
      if (onGreen(x, z)) continue;
      // lean toward the sand: gradient of the bunker weight
      const e = 0.3;
      const gx = bunkerWeightAt(inp, x + e, z) - bunkerWeightAt(inp, x - e, z), gz = bunkerWeightAt(inp, x, z + e) - bunkerWeightAt(inp, x, z - e);
      const r = hash(i * 5 + q, j, seed + 22);
      const over = bw > 0.42; // already over the sand face: fewer, longer, strongly leaning blades
      if (over && r > 0.6) continue;
      const wisp = hash(i * 5 + q, j, seed + 23) < 0.16;
      // a little taller toward the sand where the turf face hangs over
      B.add(wisp ? 5 : 4, x, inp.height(x, z), z, hash(i * 5 + q, j, seed + 24), hash(i * 5 + q, j, seed + 25), hash(i * 5 + q, j, seed + 26), gx, gz, over ? 1.3 : 0.9 + bw, 0.75 + bw * 0.8);
    }
  }
  return B.done();
}

export const PATCH_SPEC = { radius: 8, perM2: 180 };
/** Dense dynamic turf around the ball (and back toward the camera), by real surface: never on the green, sand, cart path or water. */
export function planPatch(inp: TurfInput, cx: number, cz: number, radius = PATCH_SPEC.radius, cap = 16000): TurfPlan {
  const B = new Builder(cap);
  const ring = inp.greenRing;
  let ru0 = Infinity, ru1 = -Infinity, rv0 = Infinity, rv1 = -Infinity;
  if (ring) for (const [u, v] of ring) { ru0 = Math.min(ru0, u); ru1 = Math.max(ru1, u); rv0 = Math.min(rv0, v); rv1 = Math.max(rv1, v); }
  const cell = 0.5, per = Math.max(1, Math.round(PATCH_SPEC.perM2 * inp.density * cell * cell));
  // budget: full density inside 0.4 R, thinning + shortening smoothly to the rim (expected ~0.66 of the full disk); thin
  // uniformly if that would overrun the cap so the patch never truncates into a hard straight row
  const expected = (per / (cell * cell)) * Math.PI * radius * radius * 0.664;
  const budget = Math.min(1, (cap * 0.93) / Math.max(1, expected));
  const gi0 = Math.floor((cx - radius) / cell), gi1 = Math.ceil((cx + radius) / cell), gj0 = Math.floor((cz - radius) / cell), gj1 = Math.ceil((cz + radius) / cell);
  for (let gj = gj0; gj <= gj1; gj++) for (let gi = gi0; gi <= gi1; gi++) {
    for (let q = 0; q < per; q++) {
      // world-anchored hashing: blades never "swim" as the patch recentres
      const x = (gi + hash(gi, gj * 32 + q, inp.seed + 40)) * cell, z = (gj + hash(gi, gj * 32 + q, inp.seed + 41)) * cell;
      const d = Math.hypot(x - cx, z - cz);
      if (d > radius) continue;
      const rim = smooth(radius * 0.4, radius, d);
      if (hash(gi, gj * 32 + q, inp.seed + 42) < rim * 0.8) continue;
      if (budget < 1 && hash(gi, gj * 32 + q, inp.seed + 46) > budget) continue;
      const cl = classAt(inp, x, z);
      let k: TurfKind, hK = 1;
      if (cl === 3) k = 0; else if (cl === 2) k = 1; else if (cl === 5) k = 2;
      else if (cl === 1) k = inp.field && fieldAt(inp.surface, inp.field.sdf, x, z) < FIRST_CUT_W ? 6 : 3;
      else if (cl === 0 || cl === 7) { k = 3; hK = 1.35; }
      else continue; // green, bunker, cart, water, outside
      if (bunkerWeightAt(inp, x, z) > 0.02) continue;
      if (ring && x > ru0 - 2 && x < ru1 + 2 && -z > rv0 - 2 && -z < rv1 + 2 && ringSigned(ring, x, -z) < 1.5) continue; // collar ring is static
      hK *= 1 - rim * 0.55; // blades melt down toward the rim: no visible cutoff ring
      if (!B.add(k, x, inp.height(x, z), z, hash(gi, gj * 32 + q, inp.seed + 43), hash(gi, gj * 32 + q, inp.seed + 44), hash(gi, gj * 32 + q, inp.seed + 45), 0, 0, 1, hK)) return B.done();
    }
  }
  return B.done();
}

/** One tuft: BLADES_PER_TUFT tapered 3-segment blades (6 side verts + tip), unit height, footprint in the unit disk. */
export function tuftGeometry(blades = BLADES_PER_TUFT, seed = 7): THREE.BufferGeometry {
  const nV = blades * BLADE_VERTS;
  const pos = new Float32Array(nV * 3), base = new Float32Array(nV * 4), ah = new Float32Array(nV);
  const idx: number[] = [];
  const lv = [0, 0.42, 0.78];
  const wid = [1, 0.78, 0.48];
  for (let b = 0; b < blades; b++) {
    const a = hash(b, 1, seed) * Math.PI * 2, r = Math.sqrt(hash(b, 2, seed));
    const bx = Math.cos(a) * r, bz = Math.sin(a) * r;
    const yaw = hash(b, 3, seed) * Math.PI * 2, hf = 0.6 + hash(b, 4, seed) * 0.4;
    const o = b * BLADE_VERTS;
    for (let l = 0; l < 3; l++) for (let sd = 0; sd < 2; sd++) {
      const vi = o + l * 2 + sd;
      pos[vi * 3] = (sd ? 0.5 : -0.5) * wid[l]!; pos[vi * 3 + 1] = lv[l]!; pos[vi * 3 + 2] = 0;
      base[vi * 4] = bx; base[vi * 4 + 1] = bz; base[vi * 4 + 2] = yaw; base[vi * 4 + 3] = hf; ah[vi] = lv[l]!;
    }
    const t = o + 6;
    pos[t * 3] = 0; pos[t * 3 + 1] = 1; pos[t * 3 + 2] = 0;
    base[t * 4] = bx; base[t * 4 + 1] = bz; base[t * 4 + 2] = yaw; base[t * 4 + 3] = hf; ah[t] = 1;
    idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4, o + 3, o + 5, o + 4, o + 4, o + 5, o + 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(nV * 3).fill(0), 3));
  g.setAttribute("aBase", new THREE.BufferAttribute(base, 4));
  g.setAttribute("aH", new THREE.BufferAttribute(ah, 1));
  g.setIndex(idx);
  return g;
}

export interface TurfUniforms {
  time: { value: number }; wind: { value: THREE.Vector2 }; naip: THREE.Texture; surf: THREE.Vector4; densityFade?: number;
  /** shared fairway inputs (src/fairway.ts): turf grain, fairway field texture + texel, live patch info, CPU field */
  grain?: THREE.Texture; cut?: THREE.Texture; cutTexel?: THREE.Vector2; patch?: THREE.Vector4; field?: FairwayField;
}
/** Blade shader on MeshLambert (receives the sun shadow + aerial-perspective fog): instance transform, curvature, wind, fade, colour. */
export function turfMaterial(u: TurfUniforms): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = u.time; sh.uniforms.uWind = u.wind; sh.uniforms.uNaip = { value: u.naip }; sh.uniforms.uSurf = { value: u.surf };
    sh.uniforms.uSun = { value: SUN_DIR.clone() }; sh.uniforms.uFadeK = { value: u.densityFade ?? 1 };
    sh.uniforms.uGrain = { value: u.grain ?? null }; sh.uniforms.uCut = { value: u.cut ?? null }; sh.uniforms.uCutTexel = { value: u.cutTexel ?? new THREE.Vector2(1, 1) };
    sh.uniforms.uFw = { value: u.cut && u.grain ? 1 : 0 };
    sh.uniforms.uSunXZ = { value: new THREE.Vector2(SUN_DIR.x, SUN_DIR.z).normalize() };
    sh.vertexShader = sh.vertexShader.replace("#include <common>", [
      "#include <common>",
      "attribute vec4 aBase; attribute float aH;",
      "attribute vec3 iPos; attribute vec4 iPar; attribute vec4 iDir; attribute vec3 iCol;",
      "uniform float uTime; uniform vec2 uWind; uniform sampler2D uNaip; uniform vec4 uSurf; uniform float uFadeK;",
      "uniform sampler2D uGrain; uniform sampler2D uCut; uniform vec2 uCutTexel; uniform float uFw; uniform vec2 uSunXZ;",
      "varying float vH; varying vec3 vCol; varying vec3 vBW; varying float vMatch;",
      FAIRWAY_GLSL,
    ].join("\n"))
      .replace("#include <beginnormal_vertex>", [
        "float bYaw = aBase.z + iPar.z;",
        "vec2 bf = vec2(cos(bYaw), sin(bYaw));",
        // blades lit mostly like the ground they grow from (no dark edge-on faces), a little from their own face
        "float nTilt = iDir.w > 1.5 ? 0.2 : 0.45;",
        "vec3 objectNormal = normalize(vec3(-bf.y * nTilt, 1.0, bf.x * nTilt));",
      ].join("\n"))
      .replace("#include <begin_vertex>", [
        "vH = aH;",
        "float camD = distance(cameraPosition.xz, iPos.xz) + abs(cameraPosition.y - iPos.y) * 0.3;",
        "float fade = 1.0 - smoothstep(iDir.z * 0.55 * uFadeK, iDir.z * uFadeK, camD);",
        "float hh = iPar.x * aBase.w * fade;",
        "float wdt = max(0.0034, iPar.x * 0.07) * mix(1.0, 1.7, smoothstep(3.0, 14.0, camD));",
        // curved lean: free blades bend away in a random direction, lip blades out over the sand
        "vec2 ld = normalize(iDir.xy + vec2(sin(aBase.z * 3.1), cos(aBase.z * 2.3)) * 0.35);",
        // fairway / first cut: the exact shared fairway albedo + mowing stripe of the ground under the tuft, blades combed
        // along (light stripe) or against (dark stripe) the mowing direction so the carpet carries the stripes in 3D
        "vec2 nuv = vec2((iPos.x - uSurf.x) / uSurf.z, (-iPos.z - uSurf.y) / uSurf.w);",
        "vMatch = 0.0; vec3 fwCol = vec3(0.0);",
        "if (iDir.w > 1.5 && uFw > 0.5) {",
        "  vec3 loc = textureLod(uNaip, nuv, 2.0).rgb * 0.6, avg = textureLod(uNaip, nuv, 6.0).rgb * 0.6;",
        "  float mac = fwMacro(uGrain, iPos.xz);",
        "  float clump = textureLod(uGrain, iPos.xz * 0.31 + 0.4, 3.0).r * 0.55 + textureLod(uGrain, iPos.xz * 0.83 + 0.2, 3.0).r * 0.45;",
        "  fwCol = fwAlbedo(loc, avg, mac, clump);",
        "  vec2 fT = fwTangent(uCut, nuv, uCutTexel);",
        "  float st = fwStripe(fwLat(textureLod(uCut, nuv, 0.0).g, uGrain, iPos.xz), 0.0);",
        "  vec3 vd = normalize(iPos - cameraPosition);",
        "  if (iDir.w > 3.5) { fwCol *= 1.03; }",
        "  else if (iDir.w > 2.5) { fwCol *= vec3(0.8, 0.86, 0.9) * (0.88 + textureLod(uGrain, iPos.xz * 1.7 + 0.9, 1.0).r * 0.22); }",
        "  else { fwCol = fwSheen(fwCol, st, fwLean(st, vd, fT), vd, fT, uSunXZ); ld = normalize(fT * (st >= 0.0 ? 1.0 : -1.0) * (0.55 + abs(st) * 0.45) + vec2(sin(aBase.z * 3.1), cos(aBase.z * 2.3)) * 0.3); }",
        "  vMatch = 1.0;",
        "}",
        // multi-frequency wind: slow gust fronts rolling downwind, a mid wave and a fast flutter
        "float ws = length(uWind); vec2 wd = ws > 0.01 ? uWind / ws : vec2(0.7, 0.7);",
        "float along = dot(iPos.xz, wd);",
        "float gust = sin(along * 0.09 - uTime * (0.9 + ws * 0.08)) * 0.5 + 0.5;",
        "float wave = sin(along * 0.55 - uTime * 2.6 + iPos.x * 0.3) * 0.5 + 0.5;",
        "float flut = sin(uTime * 8.0 + aBase.z * 5.0 + iPos.x * 4.1 + iPos.z * 3.3);",
        "float wb = (0.05 + ws * 0.03) * (0.35 + gust * 0.65) * (0.5 + wave * 0.5) * (0.35 + iPar.w) + flut * 0.03 * iPar.w;",
        "float bend = aH * aH;",
        "vec2 off = (ld * iPar.w * 0.45 + wd * wb) * bend * hh;",
        "float droop = 1.0 - min(0.35, dot(off, off) / max(hh * hh, 1e-6) * 0.5);",
        "vec3 transformed = vec3(iPos.x + aBase.x * iPar.y + (-bf.y) * position.x * wdt + off.x, iPos.y - 0.004 + aH * hh * droop, iPos.z + aBase.y * iPar.y + bf.x * position.x * wdt + off.y);",
        // colour: match the real NAIP ground under each tuft, then the turf's own albedo
        "vec3 ground = textureLod(uNaip, nuv, 2.0).rgb * 0.62;",
        "float hs = (fract(iPos.x * 13.71 + iPos.z * 7.13) - 0.5) * 0.07;",
        "vCol = vMatch > 0.5 ? fwCol * vec3(1.0 + hs, 1.0, 1.0 - hs) : mix(iCol, ground * 1.18, iDir.w);",
        "vCol *= (vMatch > 0.5 ? 0.95 + 0.1 * fract(aBase.z * 7.31) : 0.9 + 0.2 * fract(aBase.z * 7.31));",
        "vBW = vec3(iPos.x, iPos.y, iPos.z);",
      ].join("\n"))
      .replace("#include <worldpos_vertex>", "vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);\nvBW = worldPosition.xyz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vH; varying vec3 vCol; varying vec3 vBW; varying float vMatch; uniform vec3 uSun;")
      .replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("normal *= faceDirection;", "").replace("normal = normal * faceDirection;", ""))
      .replace("#include <color_fragment>", [
        "#include <color_fragment>",
        // root-to-tip: dark moist thatch at the base, brighter sun-bleached tips
        "diffuseColor.rgb = vCol * mix(mix(vec3(0.34, 0.3, 0.24), vec3(0.72, 0.7, 0.62), vMatch), mix(vec3(1.0, 1.0, 0.9), vec3(1.28, 1.25, 1.1), vMatch), smoothstep(0.0, 0.95, vH));",
      ].join("\n"))
      .replace("#include <opaque_fragment>", [
        // backlit subsurface scattering looking toward the low golden-hour sun
        "vec3 vdir = normalize(vBW - cameraPosition);",
        "float back = pow(clamp(dot(vdir, uSun), 0.0, 1.0), 4.0) * smoothstep(0.2, 1.0, vH);",
        "outgoingLight += diffuseColor.rgb * vec3(1.0, 0.9, 0.55) * (back * 1.4);",
        "#include <opaque_fragment>",
      ].join("\n"));
  };
  mat.customProgramCacheKey = () => "turf-blades-v2";
  return mat;
}

export interface TurfChunk { mesh: THREE.Mesh; cx: number; cz: number; r: number; maxDist: number }
function instGeometry(base: THREE.BufferGeometry, cap: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(base.index);
  for (const k of ["position", "normal", "aBase", "aH"]) g.setAttribute(k, base.getAttribute(k));
  g.setAttribute("iPos", new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
  g.setAttribute("iPar", new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
  g.setAttribute("iDir", new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
  g.setAttribute("iCol", new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
  g.instanceCount = 0;
  return g;
}
function fill(g: THREE.InstancedBufferGeometry, p: TurfPlan, ids: ArrayLike<number> | null): void {
  const n = ids ? ids.length : p.n;
  const P = g.getAttribute("iPos") as THREE.InstancedBufferAttribute, R = g.getAttribute("iPar") as THREE.InstancedBufferAttribute, D = g.getAttribute("iDir") as THREE.InstancedBufferAttribute, C = g.getAttribute("iCol") as THREE.InstancedBufferAttribute;
  const pa = P.array as Float32Array, ra = R.array as Float32Array, da = D.array as Float32Array, ca = C.array as Float32Array;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let q = 0; q < n; q++) {
    const i = ids ? ids[q]! : q;
    for (let c = 0; c < 3; c++) { pa[q * 3 + c] = p.pos[i * 3 + c]!; ca[q * 3 + c] = p.col[i * 3 + c]!; }
    for (let c = 0; c < 4; c++) { ra[q * 4 + c] = p.par[i * 4 + c]!; da[q * 4 + c] = p.dir[i * 4 + c]!; }
    const x = p.pos[i * 3]!, y = p.pos[i * 3 + 1]!, z = p.pos[i * 3 + 2]!;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  g.instanceCount = n;
  P.needsUpdate = R.needsUpdate = D.needsUpdate = C.needsUpdate = true;
  P.addUpdateRange(0, n * 3); R.addUpdateRange(0, n * 4); D.addUpdateRange(0, n * 4); C.addUpdateRange(0, n * 3);
  if (n) {
    const c = new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    g.boundingSphere = new THREE.Sphere(c, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + 1);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(x0 - 1, y0 - 1, z0 - 1), new THREE.Vector3(x1 + 1, y1 + 1, z1 + 1));
  }
}

export interface TurfField { chunks: TurfChunk[]; counts: number[]; patch: THREE.Mesh; focus(x: number, z: number): void; update(cam: THREE.Vector3): void; patchCount(): number }
/** Build static chunks + the dynamic ball patch into group. */
export function buildTurf(course: Course, group: THREE.Group, u: TurfUniforms, density: number, patchCap: number, patchDensity = 1, patchRadius = PATCH_SPEC.radius): TurfField {
  const d = course.data;
  const inp: TurfInput = { surface: d.surface, classes: course.classes, greenRing: d.green.ring, height: (x, z) => course.heightAt(x, z), seed: d.hole * 7919, density, field: u.field };
  const plan = planTurf(inp);
  const base = tuftGeometry();
  const mat = turfMaterial(u);
  const CH = 18;
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < plan.n; i++) {
    const key = Math.floor(plan.pos[i * 3]! / CH) + ":" + Math.floor(plan.pos[i * 3 + 2]! / CH) + ":" + (plan.kind[i]! >= 4 ? 1 : 0);
    let b = buckets.get(key); if (!b) { b = []; buckets.set(key, b); } b.push(i);
  }
  const chunks: TurfChunk[] = [];
  for (const ids of buckets.values()) {
    const g = instGeometry(base, ids.length);
    fill(g, plan, ids);
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true; m.castShadow = false;
    group.add(m);
    let maxF = 0; for (const i of ids) maxF = Math.max(maxF, plan.dir[i * 4 + 2]!);
    const bs = g.boundingSphere!;
    chunks.push({ mesh: m, cx: bs.center.x, cz: bs.center.z, r: bs.radius, maxDist: maxF });
  }
  const pg = instGeometry(base, patchCap);
  const patch = new THREE.Mesh(pg, mat);
  patch.receiveShadow = true; patch.castShadow = false;
  group.add(patch);
  let fx = 1e9, fz = 1e9, last = -1e9;
  return {
    chunks, counts: plan.counts, patch,
    patchCount: () => pg.instanceCount,
    focus(x: number, z: number) {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (Math.hypot(x - fx, z - fz) < 1.2 || now - last < 250) return;
      fx = x; fz = z; last = now;
      // the 3rd-person camera sits behind the ball on the line to the pin: extend the patch back under it
      const dx = course.pin.x - x, dz = course.pin.z - z, l = Math.hypot(dx, dz) || 1;
      const cx = x - (dx / l) * 2.2, cz = z - (dz / l) * 2.2;
      fill(pg, planPatch({ ...inp, density: patchDensity }, cx, cz, patchRadius, patchCap), null);
      if (u.patch) u.patch.set(cx, cz, patchRadius, 1);
    },
    update(cam: THREE.Vector3) {
      for (const ch of chunks) ch.mesh.visible = Math.hypot(ch.cx - cam.x, ch.cz - cam.z) < ch.maxDist + ch.r;
    },
  };
}
