import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { planTurf, planPatch, tuftGeometry, ringSigned, bunkerWeightAt, TURF_SPEC, TURF_KINDS, BLADES_PER_TUFT, BLADE_VERTS, turfMaterial, type TurfInput } from "../src/grass-blades";
import { findBunkerBoxes, inBox } from "../src/bunkers";
import { fairwayField, fairwayTexture, fieldAt, FAIRWAY_GLSL, FW_SDF_MAX, FW_STRIPE_W } from "../src/fairway";
import { renderQuality } from "../src/render-quality";
import { GRADE_SHADER } from "../src/post";
import * as THREE from "three";

const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
const manifest = load<{ holes: { hole: number; data: string }[]; shared: string }>("course-manifest.json");
const shared = new SharedTerrain(load<SharedData>(manifest.shared));
const courses = new Map<number, Course>();
const course = (n: number) => { let c = courses.get(n); if (!c) { c = new Course(load<HoleData>(manifest.holes[n - 1]!.data), shared); courses.set(n, c); } return c; };
const input = (c: Course, density = 1): TurfInput => ({ surface: c.data.surface, classes: c.classes, greenRing: c.data.green.ring, height: (x, z) => c.heightAt(x, z), seed: c.data.hole * 7919, density });
const ALL = Array.from({ length: 18 }, (_, i) => i + 1);

describe("3D turf blades: geometry", () => {
  it("builds a tuft of tapered 3-segment blades with a single tip vertex each", () => {
    const g = tuftGeometry();
    expect(g.getAttribute("position").count).toBe(BLADES_PER_TUFT * BLADE_VERTS);
    expect(g.index!.count).toBe(BLADES_PER_TUFT * 5 * 3);
    const ah = g.getAttribute("aH").array as Float32Array, pos = g.getAttribute("position").array as Float32Array;
    expect(Math.min(...ah)).toBe(0); expect(Math.max(...ah)).toBe(1);
    // width tapers root -> tip
    for (let b = 0; b < BLADES_PER_TUFT; b++) {
      const o = b * BLADE_VERTS;
      const w0 = Math.abs(pos[(o + 1) * 3]! - pos[o * 3]!), w2 = Math.abs(pos[(o + 5) * 3]! - pos[(o + 4) * 3]!);
      expect(w2).toBeLessThan(w0);
      expect(pos[(o + 6) * 3]).toBe(0);
    }
    const base = g.getAttribute("aBase").array as Float32Array;
    for (let i = 0; i < base.length; i += 4) expect(Math.hypot(base[i]!, base[i + 1]!)).toBeLessThanOrEqual(1.0001);
  });
  it("blade shader keeps root AO, backlit SSS, wind and distance fade hooks", () => {
    const m = turfMaterial({ time: { value: 0 }, wind: { value: new THREE.Vector2() }, naip: new THREE.Texture(), surf: new THREE.Vector4(0, 0, 1, 1) });
    const sh = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    m.onBeforeCompile(sh as never, undefined as never);
    expect(sh.vertexShader).toContain("float gust"); expect(sh.vertexShader).toContain("float fade");
    expect(sh.vertexShader).toContain("textureLod(uNaip");
    expect(sh.fragmentShader).toContain("float back");
    expect(sh.fragmentShader).toContain("vec3(0.34, 0.3, 0.24)");
    expect(sh.uniforms.uWind).toBeDefined();
  });
  it("turf kinds go from tight tee cut to tall golden fescue wisps", () => {
    expect(TURF_SPEC[0]!.h[1]).toBeLessThan(TURF_SPEC[3]!.h[1]);
    expect(TURF_SPEC[2]!.h[0]).toBeGreaterThan(TURF_SPEC[1]!.h[0]); // collar steps up from the fairway cut
    expect(TURF_SPEC[5]!.h[0]).toBeGreaterThan(TURF_SPEC[4]!.h[0]);
    expect(TURF_SPEC[5]!.col[0]).toBeGreaterThan(TURF_SPEC[5]!.col[1] * 1.1); // golden
  });
});

describe("3D turf blades: placement on every real hole (1-18)", () => {
  for (const n of ALL) {
    it("hole " + n + ": collar ring, bunker lips + fescue wisps, never on the putting surface, cart paths or water", () => {
      const c = course(n), inp = input(c, 0.5), p = planTurf(inp);
      expect(p.n).toBeGreaterThan(500);
      expect(p.counts[2]).toBeGreaterThan(100); // collar
      const hasBunker = c.classes.some((k) => k === 6);
      if (hasBunker) { expect(p.counts[4]).toBeGreaterThan(50); expect(p.counts[5]).toBeGreaterThan(5); }
      const ring = c.data.green.ring, s = c.data.surface;
      for (let i = 0; i < p.n; i += 7) {
        const x = p.pos[i * 3]!, y = p.pos[i * 3 + 1]!, z = p.pos[i * 3 + 2]!, k = p.kind[i]!;
        expect(Math.abs(y - c.heightAt(x, z))).toBeLessThan(1e-3);
        expect(ringSigned(ring, x, -z)).toBeGreaterThan(0); // off the putting surface
        const ci = Math.floor((x - s.u0) / s.step), cj = Math.floor((-z - s.v0) / s.step), cl = c.classes[cj * s.nu + ci];
        expect(cl === 8 || cl === 9).toBe(false);
        if (k >= 4) expect(bunkerWeightAt(inp, x, z)).toBeGreaterThan(0.02);
      }
    });
  }
  it("bunker-lip blades lean out over the sand", () => {
    const c = course(18), inp = input(c, 0.5), p = planTurf(inp);
    let ok = 0, tot = 0;
    for (let i = 0; i < p.n; i++) {
      if (p.kind[i]! < 4) continue;
      const x = p.pos[i * 3]!, z = p.pos[i * 3 + 2]!, dx = p.dir[i * 4]!, dz = p.dir[i * 4 + 1]!;
      tot++; if (bunkerWeightAt(inp, x + dx * 0.4, z + dz * 0.4) >= bunkerWeightAt(inp, x, z)) ok++;
    }
    expect(tot).toBeGreaterThan(100);
    expect(ok / tot).toBeGreaterThan(0.9);
  });
  it("is deterministic and scales with the device density budget", () => {
    const c = course(7);
    const a = planTurf(input(c, 1)), b = planTurf(input(c, 1)), m = planTurf(input(c, 0.4));
    expect(a.n).toBe(b.n); expect(Array.from(a.pos.slice(0, 30))).toEqual(Array.from(b.pos.slice(0, 30)));
    expect(m.n).toBeLessThan(a.n * 0.6);
  });
});

describe("dynamic ball patch", () => {
  for (const n of [1, 7, 12, 18]) {
    it("hole " + n + ": dense blades around the tee ball, by real surface, within the radius and cap", () => {
      const c = course(n), t = c.teePos("gold"), p = planPatch(input(c, 1), t.x, t.z, 6, 20000);
      expect(p.n).toBeGreaterThan(1500);
      expect(p.n).toBeLessThanOrEqual(20000);
      for (let i = 0; i < p.n; i += 11) {
        const x = p.pos[i * 3]!, z = p.pos[i * 3 + 2]!;
        expect(Math.hypot(x - t.x, z - t.z)).toBeLessThanOrEqual(6.0001);
        expect(["green", "bunker", "cart", "water"]).not.toContain(c.surfaceAt(x, z));
      }
      expect(p.counts[0]).toBeGreaterThan(0); // tee-box carpet under Tanner's shoes
    });
  }
  it("is world-anchored: recentring keeps the same blades where the patches overlap", () => {
    const c = course(12), t = c.teePos("gold");
    const a = planPatch(input(c, 1), t.x, t.z, 5), b = planPatch(input(c, 1), t.x + 0.6, t.z, 5);
    const key = (p: typeof a, i: number) => p.pos[i * 3]!.toFixed(4) + "," + p.pos[i * 3 + 2]!.toFixed(4);
    const sa = new Set(Array.from({ length: a.n }, (_, i) => key(a, i)));
    let shared = 0; for (let i = 0; i < b.n; i++) if (sa.has(key(b, i))) shared++;
    expect(shared / b.n).toBeGreaterThan(0.6);
  });
});

describe("sculpted bunker meshes", () => {
  it("finds every real bunker on all 18 holes as non-overlapping padded boxes", () => {
    let total = 0;
    for (const n of ALL) {
      const c = course(n), s = c.data.surface, boxes = findBunkerBoxes(s, c.classes, 3);
      total += boxes.length;
      for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
        const A = boxes[a]!, B = boxes[b]!;
        expect(A.u0 <= B.u1 && B.u0 <= A.u1 && A.v0 <= B.v1 && B.v0 <= A.v1).toBe(false);
      }
      // every sand cell sits inside a box, at least the 3 m margin from its edge
      for (let j = 0; j < s.nv; j++) for (let i = 0; i < s.nu; i++) {
        if (c.classes[j * s.nu + i] !== 6) continue;
        const u = s.u0 + (i + 0.5) * s.step, v = s.v0 + (j + 0.5) * s.step;
        expect(boxes.some((b) => inBox(b, u, v, 2.4))).toBe(true);
      }
    }
    expect(total).toBeGreaterThan(18);
  });
});

describe("render budget + cinematic grade", () => {
  it("desktop: 4096 tight-frustum shadows + ultra turf; mobile: 1024 + lighter budget", () => {
    const d = renderQuality(1280, 800), m = renderQuality(390, 844);
    expect(d.shadowSize).toBe(4096); expect(m.shadowSize).toBe(1024);
    expect(d.shadowHalf).toBeLessThanOrEqual(30); expect(m.shadowHalf).toBeLessThanOrEqual(d.shadowHalf);
    expect(Math.abs(d.shadowBias)).toBeLessThan(0.001);
    expect(m.turfDensity).toBeLessThan(d.turfDensity); expect(m.patchCap).toBeLessThan(d.patchCap);
  });
  it("grade: split-tone, vignette, dither", () => {
    expect(GRADE_SHADER.fragmentShader).toContain("smoothstep(0.42, 1.0, length(q))");
    expect(GRADE_SHADER.fragmentShader).toContain("/ 255.0");
  });
});

describe("real mown fairways: distance field + centerline stripes (all 18 holes)", () => {
  for (const n of ALL) {
    it("hole " + n + ": fairway SDF is negative inside the real fairway, positive outside, edge on the real boundary", () => {
      const c = course(n), s = c.data.surface;
      const f = fairwayField(s, c.classes, c.data.centerline as [number, number][]);
      expect(f.sdf.length).toBe(s.nu * s.nv);
      let inOk = 0, inN = 0, outOk = 0, outN = 0;
      for (let j = 1; j < s.nv - 1; j++) for (let i = 1; i < s.nu - 1; i++) {
        const k = j * s.nu + i, cl = c.classes[k]!;
        // interior cells (all 4 neighbours same class) away from the boundary
        const nb = [c.classes[k - 1]!, c.classes[k + 1]!, c.classes[k - s.nu]!, c.classes[k + s.nu]!];
        if (!nb.every((x) => (x === 2) === (cl === 2))) continue;
        if (cl === 2) { inN++; if (f.sdf[k]! < 0) inOk++; }
        else if (cl !== 3 && cl !== 4 && cl !== 5) { outN++; if (f.sdf[k]! > 0) outOk++; }
      }
      expect(inN).toBeGreaterThan(500);
      expect(inOk / inN).toBeGreaterThan(0.98);
      expect(outOk / outN).toBeGreaterThan(0.98);
      for (let k = 0; k < f.sdf.length; k++) { expect(Math.abs(f.sdf[k]!)).toBeLessThanOrEqual(FW_SDF_MAX); expect(f.tee[k]).toBe(c.classes[k] === 3 ? 1 : 0); }
    });
  }
  it("centerline lateral offset is ~0 on the real centerline and grows to either side; 'along' increases toward the pin", () => {
    for (const n of [1, 7, 14, 18]) {
      const c = course(n), s = c.data.surface;
      const f = fairwayField(s, c.classes, c.data.centerline as [number, number][]);
      const cl = c.data.centerline as [number, number][];
      for (let q = 1; q < cl.length; q++) {
        const [au, av] = cl[q - 1]!, [bu, bv] = cl[q]!;
        const mu = (au + bu) / 2, mv = (av + bv) / 2;
        expect(Math.abs(fieldAt(s, f.lat, mu, -mv))).toBeLessThan(1.2);
      }
      const [tu, tv] = cl[0]!, [pu, pv] = cl[cl.length - 1]!;
      expect(fieldAt(s, f.along, pu, -pv)).toBeGreaterThan(fieldAt(s, f.along, tu, -tv) + 50);
    }
  });
  it("stripes follow each hole's centerline: the gradient of the lateral field is perpendicular to the line of play", () => {
    const c = course(1), s = c.data.surface;
    const f = fairwayField(s, c.classes, c.data.centerline as [number, number][]);
    const cl = c.data.centerline as [number, number][];
    const [au, av] = cl[0]!, [bu, bv] = cl[1]!;
    const l = Math.hypot(bu - au, bv - av), tx = (bu - au) / l, tz = -(bv - av) / l;
    const mu = au + (bu - au) * 0.55, mv = av + (bv - av) * 0.55;
    // step along the line of play: lateral offset barely changes; step sideways: it changes ~1:1
    const a0 = fieldAt(s, f.lat, mu - tx * 3, -mv - tz * 3), a1 = fieldAt(s, f.lat, mu + tx * 3, -mv + tz * 3);
    expect(Math.abs(a1 - a0)).toBeLessThan(1.5);
    const b0 = fieldAt(s, f.lat, mu + tz * 3, -mv - tx * 3), b1 = fieldAt(s, f.lat, mu - tz * 3, -mv + tx * 3);
    expect(Math.abs(b1 - b0)).toBeGreaterThan(4.5);
    expect(FW_STRIPE_W).toBeGreaterThan(3); expect(FW_STRIPE_W).toBeLessThan(6);
    expect(FAIRWAY_GLSL).toContain("fwSheen"); expect(FAIRWAY_GLSL).toContain("fwAlbedo");
  });
  it("field texture is half-float RGBA on the surface grid", () => {
    const c = course(18), s = c.data.surface;
    const t = fairwayTexture(fairwayField(s, c.classes, c.data.centerline as [number, number][]));
    expect(t.image.width).toBe(s.nu); expect(t.image.height).toBe(s.nv);
    expect(t.type).toBe(THREE.HalfFloatType);
    t.dispose();
  });
});

describe("fairway 3D blade carpet + first cut", () => {
  it("fairway blades are a tight, short cut that takes the shared fairway colour (sentinel >= 2); first-cut blades are taller", () => {
    expect(TURF_KINDS.length).toBe(7);
    expect(TURF_SPEC[1]!.naip).toBe(2); expect(TURF_SPEC[6]!.naip).toBe(3);
    expect(TURF_SPEC[1]!.h[1]).toBeLessThan(TURF_SPEC[6]!.h[0]);
    expect(TURF_SPEC[0]!.naip).toBeGreaterThanOrEqual(2); // tee shares the fairway turf palette
  });
  it("blade shader shares the fairway palette / mowing sheen GLSL with the terrain", () => {
    const m = turfMaterial({ time: { value: 0 }, wind: { value: new THREE.Vector2() }, naip: new THREE.Texture(), surf: new THREE.Vector4(0, 0, 1, 1) });
    const sh = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    m.onBeforeCompile(sh as never, undefined as never);
    expect(sh.vertexShader).toContain("fwAlbedo"); expect(sh.vertexShader).toContain("fwSheen");
  });
  for (const n of [1, 7, 14, 18]) {
    it("hole " + n + ": fairway lie gets a dense short blade carpet matching the fairway, first-cut fringe along the edge, within the cap", () => {
      const c = course(n), s = c.data.surface;
      const f = fairwayField(s, c.classes, c.data.centerline as [number, number][]);
      const cl = c.data.centerline as [number, number][];
      // find a fairway point near the middle of the hole
      let pt: { x: number; z: number } | null = null;
      for (let q = 1; q < cl.length && !pt; q++) for (let t = 0.2; t < 0.9 && !pt; t += 0.05) {
        const u = cl[q - 1]![0] + (cl[q]![0] - cl[q - 1]![0]) * t, v = cl[q - 1]![1] + (cl[q]![1] - cl[q - 1]![1]) * t;
        if (c.surfaceAt(u, -v) === "fairway") pt = { x: u, z: -v };
      }
      expect(pt).not.toBeNull();
      const inp = { ...input(c, 1), field: f };
      const p = planPatch(inp, pt!.x, pt!.z, 8, 24000);
      expect(p.counts[1]).toBeGreaterThan(1500);
      expect(p.n).toBeLessThanOrEqual(24000);
      for (let i = 0; i < p.n; i++) if (p.kind[i] === 1) expect(p.par[i * 4]!).toBeLessThanOrEqual(0.0341);
      // first cut appears on at least one of the fairway edges of the hole
      let cut = 0;
      for (let q = 1; q < cl.length; q++) for (let t = 0.2; t < 0.9; t += 0.1) {
        const u = cl[q - 1]![0] + (cl[q]![0] - cl[q - 1]![0]) * t, v = cl[q - 1]![1] + (cl[q]![1] - cl[q - 1]![1]) * t;
        cut += planPatch(inp, u + 12, -v, 8, 24000).counts[6]! + planPatch(inp, u - 12, -v, 8, 24000).counts[6]!;
      }
      expect(cut).toBeGreaterThan(0);
      // fairway carpet blades shorten toward the rim (no cutoff ring). Rough at the patch edge is taller on purpose.
      let rimSum = 0, rimN = 0, midSum = 0, midN = 0;
      for (let i = 0; i < p.n; i++) {
        if (p.kind[i] !== 1) continue;
        const d = Math.hypot(p.pos[i * 3]! - pt!.x, p.pos[i * 3 + 2]! - pt!.z);
        if (d > 7) { rimSum += p.par[i * 4]!; rimN++; } else if (d < 3) { midSum += p.par[i * 4]!; midN++; }
      }
      if (rimN > 5 && midN > 5) expect(rimSum / rimN).toBeLessThan(midSum / midN);
    });
  }
});
