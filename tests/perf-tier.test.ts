import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DynamicResolution, detectTier, renderQuality, startPixelRatio } from "../src/render-quality";
import { cullRing, decimateRing, type MountainMeta } from "../src/mountains";
import { updateHeroLod, type HeroChunk } from "../src/hero-assets";
import { stageMessage } from "../src/loading";
import * as THREE from "three";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const MAC = IPAD_MAC;
const ANDROID_PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const ANDROID_TAB = "Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

describe("device tier detection", () => {
  it("phones: iPhone Safari (portrait and landscape) and Android phones", () => {
    expect(detectTier({ w: 390, h: 844, ua: IPHONE, maxTouchPoints: 5, coarse: true, dpr: 3, cores: 6 })).toBe("phone");
    expect(detectTier({ w: 932, h: 430, ua: IPHONE, maxTouchPoints: 5, coarse: true, dpr: 3 })).toBe("phone");
    expect(detectTier({ w: 412, h: 915, ua: ANDROID_PHONE, maxTouchPoints: 5, coarse: true, dpr: 2.6, cores: 8, memGB: 8 })).toBe("phone");
  });
  it("tablets: iPadOS (desktop-class Mac UA + touch) and Android tablets, never the desktop budget", () => {
    expect(detectTier({ w: 1180, h: 820, ua: IPAD_MAC, maxTouchPoints: 5, coarse: true, dpr: 2 })).toBe("tablet");
    expect(detectTier({ w: 1280, h: 800, ua: ANDROID_TAB, maxTouchPoints: 10, coarse: true, dpr: 2, cores: 8, memGB: 8 })).toBe("tablet");
  });
  it("desktops stay desktop, even in a narrow window", () => {
    expect(detectTier({ w: 1440, h: 900, ua: MAC, maxTouchPoints: 0, coarse: false, dpr: 2 })).toBe("desktop");
    expect(detectTier({ w: 1920, h: 1080, ua: WIN, maxTouchPoints: 0, dpr: 1 })).toBe("desktop");
    expect(detectTier({ w: 500, h: 900, ua: WIN, maxTouchPoints: 0, coarse: false, dpr: 1 })).toBe("desktop");
  });
  it("old or memory-starved phones drop to the low tier", () => {
    expect(detectTier({ w: 360, h: 780, ua: ANDROID_PHONE, maxTouchPoints: 5, coarse: true, memGB: 2 })).toBe("low");
    expect(detectTier({ w: 360, h: 780, ua: ANDROID_PHONE, maxTouchPoints: 5, coarse: true, cores: 4, memGB: 4 })).toBe("low");
    expect(detectTier({ w: 375, h: 667, ua: IPHONE, maxTouchPoints: 5, coarse: true, gpu: "Apple A10 GPU" })).toBe("low");
    // a modern iPhone with a masked GPU string and 4 reported cores is not "low"
    expect(detectTier({ w: 390, h: 844, ua: IPHONE, maxTouchPoints: 5, coarse: true, cores: 4, gpu: "Apple GPU" })).toBe("phone");
  });
  it("viewport-only calls keep the old size heuristic", () => {
    expect(renderQuality(1280, 800).tier).toBe("desktop");
    expect(renderQuality(390, 844).tier).toBe("phone");
    expect(renderQuality(390, 844).mobile).toBe(true);
  });
});

describe("tier budgets", () => {
  const meta = JSON.parse(readFileSync("public/terrain/mtn-ring.json", "utf8")) as MountainMeta;
  const tris = (n: number, rings: number, [sa, sr]: [number, number]) => Math.ceil(n / sa) * (Math.ceil((rings - 1) / sr)) * 2;
  const mtn = (t: "desktop" | "tablet" | "phone" | "low") => {
    const q = renderQuality(400, 800, t);
    return tris(meta.near.n, meta.near.radii.length, q.mtnNearStride) + tris(meta.far.n, meta.far.radii.length, q.mtnFarStride);
  };
  it("desktop keeps the ultra budget untouched", () => {
    const d = renderQuality(1280, 800, "desktop");
    expect(d.shadowSize).toBe(4096); expect(d.smaa && d.ao).toBe(true); expect(d.aoScale).toBe(1); expect(d.aoSamples).toBe(16);
    expect(d.mtnFarStride).toEqual([1, 1]); expect(d.mtnNearStride).toEqual([1, 1]); expect(d.mtnFarSmallTex).toBe(false);
    expect(d.prMax).toBe(2);
  });
  it("each step down the ladder is never more expensive", () => {
    const order = ["desktop", "tablet", "phone", "low"] as const;
    for (let i = 1; i < order.length; i++) {
      const a = renderQuality(400, 800, order[i - 1]), b = renderQuality(400, 800, order[i]);
      expect(b.shadowSize).toBeLessThanOrEqual(a.shadowSize);
      expect(b.turfDensity).toBeLessThanOrEqual(a.turfDensity);
      expect(b.patchCap).toBeLessThanOrEqual(a.patchCap);
      expect(b.aoSamples).toBeLessThanOrEqual(a.aoSamples);
      expect(b.pineLodDist).toBeLessThanOrEqual(a.pineLodDist);
      expect(b.vegDistK).toBeLessThanOrEqual(a.vegDistK);
      expect(mtn(order[i]!)).toBeLessThanOrEqual(mtn(order[i - 1]!));
    }
  });
  it("phone mountain mesh fits a mobile budget (whole ring, before view culling) and pixel ratio is capped at 2", () => {
    expect(mtn("desktop")).toBeGreaterThan(800000);
    expect(mtn("phone")).toBeLessThan(300000);
    expect(mtn("low")).toBeLessThan(150000);
    for (const t of ["phone", "tablet", "low"] as const) expect(renderQuality(400, 800, t).prMax).toBeLessThanOrEqual(2);
    expect(startPixelRatio(renderQuality(390, 844, "phone"), 3)).toBeLessThanOrEqual(2);
    expect(startPixelRatio(renderQuality(1280, 800, "desktop"), 1)).toBe(1);
    expect(startPixelRatio(renderQuality(1280, 800, "desktop"), 2)).toBe(2);
  });
});

describe("dynamic resolution", () => {
  const run = (d: DynamicResolution, ms: number, seconds: number) => { let changes = 0; for (let t = 0; t < seconds * 1000; t += ms) if (d.sample(ms)) changes++; return changes; };
  it("steps down fast when frames run over budget, and never below the floor", () => {
    const d = new DynamicResolution(2, 1, 2);
    run(d, 33, 1.2);
    expect(d.pr).toBeLessThan(2);
    run(d, 50, 20);
    expect(d.pr).toBe(1);
  });
  it("holds steady at 60 fps and when it is between thresholds", () => {
    const d = new DynamicResolution(1.75, 1, 1.75);
    expect(run(d, 16.7, 30)).toBe(0);
    const e = new DynamicResolution(1.5, 1, 2);
    expect(run(e, 19, 30)).toBe(0);
  });
  it("climbs back slowly with headroom, then backs off after an overshoot", () => {
    const d = new DynamicResolution(1, 1, 2);
    run(d, 10, 3); expect(d.pr).toBe(1); // needs a sustained good stretch
    run(d, 10, 10); expect(d.pr).toBeGreaterThan(1);
    const up = d.pr;
    run(d, 30, 1.1); expect(d.pr).toBeLessThan(up); // overshoot -> down
    const after = d.pr;
    run(d, 10, 8); expect(d.pr).toBe(after); // back-off doubled the wait
    run(d, 10, 10); expect(d.pr).toBeGreaterThan(after);
  });
  it("ignores pauses, tab switches and garbage samples", () => {
    const d = new DynamicResolution(2, 1, 2);
    for (let i = 0; i < 50; i++) d.sample(5000);
    d.sample(NaN); d.sample(-3); d.sample(0);
    expect(d.pr).toBe(2);
  });
});

describe("mountain decimation + view culling", () => {
  const meta = JSON.parse(readFileSync("public/terrain/mtn-ring.json", "utf8")) as MountainMeta;
  const h = new Int16Array(readFileSync("public/" + meta.bin).buffer.slice(0));
  const farOff = meta.near.n * meta.near.radii.length;
  it("max pooling never shaves the skyline seen from the course (per-azimuth max elevation angle)", () => {
    const full = decimateRing(h, farOff, meta.far.n, meta.far.radii, 1, 1);
    const dec = decimateRing(h, farOff, meta.far.n, meta.far.radii, 2, 2);
    expect(dec.cols).toBe(meta.far.n / 2);
    expect(dec.radii[0]).toBe(meta.far.radii[0]); expect(dec.radii[dec.radii.length - 1]).toBe(meta.far.radii[meta.far.radii.length - 1]);
    const sky = (d: typeof full, c: number) => { let best = -1; for (let k = 0; k < d.radii.length; k++) best = Math.max(best, Math.atan2(d.heights[k * d.cols + c]!, d.radii[k]!)); return best; };
    let worst = 0;
    for (let c = 0; c < dec.cols; c++) {
      const want = Math.max(sky(full, c * 2), sky(full, c * 2 + 1 < full.cols ? c * 2 + 1 : 0));
      // a coarse ring may stand a hair prouder but never lower than the real skyline by more than a radial-step's slant
      worst = Math.max(worst, want - sky(dec, c));
    }
    expect(worst).toBeLessThan(0.0006); // < 0.035 deg: well under a pixel on a phone
  });
  it("stride 1 is the exact grid (desktop unchanged)", () => {
    const d = decimateRing(h, 0, meta.near.n, meta.near.radii, 1, 1);
    for (let i = 0; i < 2000; i += 37) expect(d.heights[i]).toBeCloseTo(h[i]! / 10, 5);
  });
  it("culling keeps painter's order, keeps everything in view and drops what is behind", () => {
    const radii = [100, 200, 300, 400], cols = 64, m = radii.length;
    const xz = new Float32Array(m * cols * 2);
    for (let k = 0; k < m; k++) for (let c = 0; c < cols; c++) { const a = (c / cols) * Math.PI * 2; xz[(k * cols + c) * 2] = radii[k]! * Math.sin(a); xz[(k * cols + c) * 2 + 1] = -radii[k]! * Math.cos(a); }
    const full = new Uint32Array((m - 1) * cols * 6); let p = 0;
    for (let k = m - 2; k >= 0; k--) for (let c = 0; c < cols; c++) { const c1 = (c + 1) % cols; full.set([k * cols + c, k * cols + c1, (k + 1) * cols + c, k * cols + c1, (k + 1) * cols + c1, (k + 1) * cols + c], p); p += 6; }
    const dst = new Uint32Array(full.length);
    const n = cullRing(xz, m, cols, full, dst, 0, 0, 0, -1, 0.6, 10); // looking north (-z)
    expect(n).toBeGreaterThan(0); expect(n).toBeLessThan(full.length * 0.4);
    // painter's order: ring index of each kept quad never increases
    let lastK = 99;
    for (let i = 0; i < n; i += 6) { const k = Math.floor(Math.min(dst[i]!, dst[i + 2]!) / cols); expect(k).toBeLessThanOrEqual(lastK); lastK = k; }
    // the quad dead ahead is kept, the one straight behind is not
    const kept = new Set<number>(); for (let i = 0; i < n; i += 6) kept.add(dst[i]!);
    expect(kept.has(1 * cols + 0)).toBe(true); expect(kept.has(1 * cols + cols / 2)).toBe(false);
    // a wide view (overhead map) draws everything
    expect(cullRing(xz, m, cols, full, dst, 0, 0, 0, -1, Math.PI, 10)).toBe(full.length);
  });
});

describe("far hero pines swap to the existing pine cards", () => {
  const mk = () => ({ hi: new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 1), lo: new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 1), card: new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 1) });
  it("hi -> lo -> card by distance, exactly one visible at any range", () => {
    const m = mk(); const ch: HeroChunk[] = [{ cx: 0, cz: 0, hi: [m.hi], lo: [m.lo], card: [m.card] }];
    for (const [d, want] of [[10, "hi"], [89, "hi"], [120, "lo"], [189, "lo"], [190, "card"], [600, "card"]] as const) {
      updateHeroLod(ch, { x: d, z: 0 }, 90, 190);
      const vis = (["hi", "lo", "card"] as const).filter((k) => m[k].visible);
      expect(vis).toEqual([want]);
    }
  });
  it("no card meshes (or an infinite card distance) keeps LOD1 as the far model: trees never vanish", () => {
    const m = mk();
    updateHeroLod([{ cx: 0, cz: 0, hi: [m.hi], lo: [m.lo] }], { x: 900, z: 0 }, 90, 190);
    expect(m.lo.visible).toBe(true);
    updateHeroLod([{ cx: 0, cz: 0, hi: [m.hi], lo: [m.lo], card: [m.card] }], { x: 900, z: 0 }, 90, Infinity);
    expect(m.lo.visible).toBe(true); expect(m.card.visible).toBe(false);
    updateHeroLod([{ cx: 0, cz: 0, hi: [m.hi], lo: [m.lo], card: [] }], { x: 900, z: 0 }, 90, 190);
    expect(m.lo.visible).toBe(true);
  });
  it("desktop never swaps; every other tier does, and the card distance is beyond its LOD1 distance", () => {
    expect(renderQuality(1280, 800, "desktop").pineCardDist).toBe(Infinity);
    for (const t of ["tablet", "phone", "low"] as const) { const q = renderQuality(400, 800, t); expect(Number.isFinite(q.pineCardDist)).toBe(true); expect(q.pineCardDist).toBeGreaterThan(q.pineLodDist * 1.4); }
    expect(renderQuality(400, 800, "phone").pineCardDist).toBeLessThanOrEqual(renderQuality(400, 800, "tablet").pineCardDist);
  });
});

describe("loading card copy", () => {
  it("stage messages follow progress", () => {
    expect(stageMessage(0)).toMatch(/terrain/); expect(stageMessage(0.5)).toMatch(/turf/); expect(stageMessage(0.8)).toMatch(/pines/); expect(stageMessage(1)).toMatch(/bunkers/);
  });
});

describe("phone shadow budget (GA-50 round 2)", () => {
  it("only phone/low use shadow proxies, with a smaller map and a tighter frustum than tablet and desktop", () => {
    const d = renderQuality(1280, 800, "desktop"), t = renderQuality(800, 1100, "tablet"), p = renderQuality(390, 844, "phone"), l = renderQuality(390, 844, "low");
    expect(d.shadowProxy).toBe(false); expect(t.shadowProxy).toBe(false); expect(p.shadowProxy && l.shadowProxy).toBe(true);
    expect(p.shadowSize).toBeLessThanOrEqual(1024); expect(l.shadowSize).toBeLessThanOrEqual(p.shadowSize);
    expect(p.shadowHalf).toBeLessThan(t.shadowHalf); expect(l.shadowHalf).toBeLessThanOrEqual(p.shadowHalf);
    expect(p.shadowReach).toBeGreaterThan(0); expect(d.shadowReach).toBe(0);
    // texel density stays within ~25% of the old phone map (44 m over 1536 px) so shadow edges stay crisp
    expect((p.shadowHalf * 2) / p.shadowSize).toBeLessThan(0.036);
  });
  it("proxy cards: shadow-only (layer 1) inside the reach, normal card when far, hidden between", () => {
    const mk = () => new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1);
    const hi = mk(), lo = mk(), card = mk();
    const ch: HeroChunk = { cx: 0, cz: 0, hi: [hi], lo: [lo], card: [card] };
    updateHeroLod([ch], { x: 30, z: 0 }, 70, 230, 80);
    expect(card.visible).toBe(true); expect(card.layers.test(new THREE.Layers())).toBe(false); // layer 1 only: the main camera (layer 0) skips it
    expect(hi.visible).toBe(true); expect(lo.visible).toBe(false);
    updateHeroLod([ch], { x: 150, z: 0 }, 70, 230, 80);
    expect(card.visible).toBe(false); expect(lo.visible).toBe(true);
    updateHeroLod([ch], { x: 300, z: 0 }, 70, 230, 80);
    expect(card.visible).toBe(true); expect(card.layers.test(new THREE.Layers())).toBe(true); expect(lo.visible).toBe(false);
    updateHeroLod([ch], { x: 30, z: 0 }, 70, 230, 0); // desktop path: no proxies
    expect(card.visible).toBe(false);
  });
});
