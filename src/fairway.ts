// Real mown fairways on every hole: a per-hole fairway field (signed distance to the real fairway edge, lateral offset
// from the real centerline so mowing stripes follow the fairway through doglegs, along-hole distance for landing zones,
// tee mask) plus the shared GLSL that the terrain shader AND the 3D blade shader both use, so the close-up blade carpet
// and the fairway under it come out of the same palette / stripe / sheen maths and blend invisibly.
import * as THREE from "three";

export interface FwGrid { u0: number; v0: number; step: number; nu: number; nv: number }
export interface FairwayField {
  nu: number; nv: number;
  /** signed distance (m) to the real fairway edge: negative inside the fairway, clamped to +-FW_SDF_MAX */
  sdf: Float32Array;
  /** signed lateral offset (m) from the real centerline (u = right of the line of play), continuous through doglegs */
  lat: Float32Array;
  /** distance (m) along the centerline from its first point (the back tee) */
  along: Float32Array;
  /** 1 on tee boxes */
  tee: Float32Array;
}
export const FW_SDF_MAX = 8;
/** mower pass width (m): one light + one dark stripe = 2 passes */
export const FW_STRIPE_W = 4.5;

/** Pure, deterministic field from the real surface classes (2 = fairway, 3 = tee) and the real centerline in (u, v). */
export function fairwayField(s: FwGrid, classes: ArrayLike<number>, centerline: [number, number][]): FairwayField {
  const { nu, nv } = s, n = nu * nv;
  const inF = new Uint8Array(n);
  for (let k = 0; k < n; k++) inF[k] = classes[k] === 2 ? 1 : 0;
  // chamfer distance from the fairway boundary (edge sits half a cell from the boundary cell centres)
  const INF = 1e9, d = new Float32Array(n).fill(INF);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const k = j * nu + i, a = inF[k];
    if ((i > 0 && inF[k - 1] !== a) || (i < nu - 1 && inF[k + 1] !== a) || (j > 0 && inF[k - nu] !== a) || (j < nv - 1 && inF[k + nu] !== a)) d[k] = 0.5;
  }
  const D = Math.SQRT2;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const k = j * nu + i; let v = d[k]!;
    if (i > 0) v = Math.min(v, d[k - 1]! + 1);
    if (j > 0) { v = Math.min(v, d[k - nu]! + 1); if (i > 0) v = Math.min(v, d[k - nu - 1]! + D); if (i < nu - 1) v = Math.min(v, d[k - nu + 1]! + D); }
    d[k] = v;
  }
  for (let j = nv - 1; j >= 0; j--) for (let i = nu - 1; i >= 0; i--) {
    const k = j * nu + i; let v = d[k]!;
    if (i < nu - 1) v = Math.min(v, d[k + 1]! + 1);
    if (j < nv - 1) { v = Math.min(v, d[k + nu]! + 1); if (i < nu - 1) v = Math.min(v, d[k + nu + 1]! + D); if (i > 0) v = Math.min(v, d[k + nu - 1]! + D); }
    d[k] = v;
  }
  const sdf = new Float32Array(n), tee = new Float32Array(n), lat = new Float32Array(n), along = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const m = Math.min(FW_SDF_MAX, d[k]! * s.step);
    sdf[k] = inF[k] ? -m : m;
    tee[k] = classes[k] === 3 ? 1 : 0;
  }
  // centerline: nearest segment (end segments extend past the tee / green), signed lateral offset + arc length
  const cl = centerline.length >= 2 ? centerline : [[0, 0], [0, 1]] as [number, number][];
  const segs: { ax: number; ay: number; dx: number; dy: number; len: number; acc: number }[] = [];
  let acc = 0;
  for (let q = 1; q < cl.length; q++) {
    const [ax, ay] = cl[q - 1]!, [bx, by] = cl[q]!, len = Math.hypot(bx - ax, by - ay) || 1;
    segs.push({ ax, ay, dx: (bx - ax) / len, dy: (by - ay) / len, len, acc }); acc += len;
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const u = s.u0 + (i + 0.5) * s.step, v = s.v0 + (j + 0.5) * s.step;
    let best = Infinity, bl = 0, ba = 0;
    for (let q = 0; q < segs.length; q++) {
      const g = segs[q]!, px = u - g.ax, py = v - g.ay;
      let t = px * g.dx + py * g.dy;
      if (q > 0) t = Math.max(0, t);
      if (q < segs.length - 1) t = Math.min(g.len, t);
      const ex = px - g.dx * t, ey = py - g.dy * t, dd = Math.hypot(ex, ey);
      if (dd < best - 1e-9) { best = dd; bl = (g.dx * py - g.dy * px) >= 0 ? -dd : dd; ba = g.acc + t; }
    }
    lat[j * nu + i] = bl; along[j * nu + i] = ba;
  }
  return { nu, nv, sdf, lat, along, tee };
}

/** RGBA half-float texture on the surface grid (same uv as the NAIP / mask): R sdf, G lateral, B tee, A along. */
export function fairwayTexture(f: FairwayField): THREE.DataTexture {
  const n = f.nu * f.nv, data = new Uint16Array(n * 4), h = THREE.DataUtils.toHalfFloat;
  for (let k = 0; k < n; k++) { data[k * 4] = h(f.sdf[k]!); data[k * 4 + 1] = h(f.lat[k]!); data[k * 4 + 2] = h(f.tee[k]!); data[k * 4 + 3] = h(f.along[k]!); }
  const t = new THREE.DataTexture(data, f.nu, f.nv, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/** bilinear sample of a field channel at game coords (x, z = -v) */
export function fieldAt(s: FwGrid, arr: Float32Array, x: number, z: number): number {
  const fu = (x - s.u0) / s.step - 0.5, fv = (-z - s.v0) / s.step - 0.5;
  const i = Math.max(0, Math.min(s.nu - 2, Math.floor(fu))), j = Math.max(0, Math.min(s.nv - 2, Math.floor(fv)));
  const a = Math.max(0, Math.min(1, fu - i)), b = Math.max(0, Math.min(1, fv - j)), k = j * s.nu + i;
  return (arr[k]! * (1 - a) + arr[k + 1]! * a) * (1 - b) + (arr[k + s.nu]! * (1 - a) + arr[k + s.nu + 1]! * a) * b;
}

/** Montana high-elevation bentgrass / bluegrass fairway palette (linear albedo): lush olive-emerald, sun-cured straw
 *  undertone, deeper moist hollows. Nudged toward the emerald of the club drone footage / VR flyovers, still short of "videogame green". */
export const FW_PALETTE = { lush: [0.062, 0.15, 0.04], straw: [0.094, 0.15, 0.042], deep: [0.046, 0.128, 0.04] } as const;
/** reference fairway luminance (linear albedo) = mean of the real NAIP fairway pixels over all 18 holes x 0.6 */
export const FW_REF_L = 0.13; // +15 % over the NAIP mean: the lighter, sunlit emerald of the drone footage
const v3 = (a: readonly number[]) => "vec3(" + a.map((x) => x.toFixed(4)).join(", ") + ")";

/** Shared GLSL (vertex + fragment safe: explicit LODs only). */
export const FAIRWAY_GLSL = [
  "const vec3 FW_LW = vec3(0.2126, 0.7152, 0.0722);",
  "const float FW_PERIOD = " + (FW_STRIPE_W * 2).toFixed(2) + ";",
  "const float FW_REFL = " + FW_REF_L.toFixed(4) + ";",
  // mowing direction (unit xz) = along the centerline offset field's iso-lines
  "vec2 fwTangent(sampler2D cut, vec2 uv, vec2 tx) {",
  " float gx = textureLod(cut, uv + vec2(tx.x, 0.0), 0.0).g - textureLod(cut, uv - vec2(tx.x, 0.0), 0.0).g;",
  " float gz = -(textureLod(cut, uv + vec2(0.0, tx.y), 0.0).g - textureLod(cut, uv - vec2(0.0, tx.y), 0.0).g);",
  " vec2 p = normalize(vec2(gx, gz) + vec2(1e-5, 0.0));",
  " return vec2(-p.y, p.x);",
  "}",
  // lateral offset with a slow organic wobble (real mower lines are never ruler-straight)
  "float fwLat(float lat, sampler2D g, vec2 wp) { return lat + (textureLod(g, wp * 0.009 + 0.37, 3.0).r - 0.57) * 0.9; }",
  // stripe sign (+1 blades lean along +T, -1 against), soft natural edge, anti-aliased by the phase footprint sw
  "float fwStripe(float lat, float sw) { float ph = lat * 6.2831853 / FW_PERIOD; return clamp(sin(ph) / max(0.12, sw * 1.6), -1.0, 1.0) * (1.0 - smoothstep(0.9, 2.4, sw)); }",
  // view + sun dependent mowing sheen: blades leaning away from the eye show their glossy sky-lit faces (light stripe),
  // leaning toward it show dark blade sides + thatch; strongest at grazing angles, faint looking straight down
  "float fwLean(float stripe, vec3 vd, vec2 T) { return stripe * dot(normalize(vd.xz + vec2(1e-5, 0.0)), T); }",
  "vec3 fwSheen(vec3 c, float stripe, float lean, vec3 vd, vec2 T, vec2 sunXZ) {",
  " float graz = 1.0 - abs(vd.y);",
  " c *= 1.0 + lean * (0.075 + 0.2 * graz * graz) + stripe * dot(sunXZ, T) * 0.03;",
  " c *= mix(vec3(1.0), vec3(1.035, 1.02, 0.93), clamp(lean, 0.0, 1.0) * 0.7);",
  " c *= mix(vec3(1.0), vec3(0.965, 1.0, 1.05), clamp(-lean, 0.0, 1.0) * 0.7);",
  " return c;",
  "}",
  // multi-scale albedo: macro moisture / soil patches (mac, 15-50 m), turf clumps (clump, 1-5 m), the real NAIP only as
  // gentle low-frequency variation (baked aerial tree shadows + blurry pixels can't smear across the cut)
  "vec3 fwAlbedo(vec3 loc, vec3 avg, float mac, float clump) {",
  " float lL = dot(loc, FW_LW), aL = max(dot(avg, FW_LW), 1e-3);",
  " float det = clamp(lL / aL, 0.86, 1.14);",
  " float tgt = mix(clamp(aL, FW_REFL * 0.82, FW_REFL * 1.18), FW_REFL, 0.72) * mix(1.0, det, 0.3) * (0.83 + mac * 0.31) * (0.88 + clump * 0.24);",
  " vec3 pal = mix(" + v3(FW_PALETTE.lush) + ", " + v3(FW_PALETTE.straw) + ", smoothstep(0.56, 0.74, mac) * 0.8);",
  " pal = mix(pal, " + v3(FW_PALETTE.deep) + ", (1.0 - smoothstep(0.38, 0.52, mac)) * 0.5);",
  " return pal / dot(pal, FW_LW) * tgt;",
  "}",
  "float fwMacro(sampler2D g, vec2 wp) { return textureLod(g, wp * 0.019 + 0.13, 4.0).r * 0.6 + textureLod(g, wp * 0.047 + 0.71, 4.0).r * 0.4; }",
].join("\n");
