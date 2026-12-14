import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { FLY, FLY_VIEWS, TreeIndex, canopyFraction, canopyViews, valleyShare, pitchDeg, FlyoverLog, FlyoverRun, KEY_FLYOVER, buildFlyPath, envelope, flyInputFor, loadFlyoverPref, saveFlyoverPref, type FlyPose } from "../src/flyover";

const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
const manifest = load<{ holes: { hole: number; par: number; data: string }[]; shared: string }>("course-manifest.json");
const shared = new SharedTerrain(load<SharedData>(manifest.shared));
const courses = manifest.holes.map((h) => new Course(load<HoleData>(h.data), shared));
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };
const tee: FlyPose = { pos: { x: 1, y: 2, z: 3 }, look: { x: 4, y: 5, z: -60 } };

describe("flyover path (real hole data)", () => {
  for (const c of courses) for (const teeId of ["gold", "copper", "silver"]) {
    it("hole " + c.data.hole + " " + teeId + ": stays on the hole, clears terrain + pines, follows the line tee -> pin", () => {
      const inp = flyInputFor(c, teeId);
      const p = buildFlyPath(inp);
      const extra = c.data.hole === 8 ? FLY.beatExtra : 0; // hole 8: the eagle beat (<= ~11 s in all)
      expect(!!p.beat).toBe(c.data.hole === 8);
      expect(p.flyDur).toBeGreaterThanOrEqual(5.2); expect(p.flyDur).toBeLessThanOrEqual(7.6 + extra);
      expect(p.total).toBeLessThanOrEqual(9.1 + extra); expect(p.total).toBeGreaterThanOrEqual(6.5);
      let prev = p.sample(0), maxJump = 0;
      const pinD0 = Math.hypot(prev.pos.x - inp.pin.x, prev.pos.z - inp.pin.z);
      for (let t = 0; t <= p.flyDur + 1e-9; t += 1 / 60) {
        const f = p.sample(t);
        for (const q of [f.pos, f.look]) expect(c.inBounds(q.x, q.z)).toBe(true);
        const g = c.heightAt(f.pos.x, f.pos.z);
        expect(f.pos.y - g).toBeGreaterThanOrEqual(FLY.minAgl - 0.6);
        for (const tr of inp.trees) { const hd = Math.hypot(tr.x - f.pos.x, tr.z - f.pos.z); if (hd < tr.r + 1) expect(f.pos.y).toBeGreaterThan(tr.y0 + tr.h + 1); else if (hd < tr.r + 10) expect(f.pos.y).toBeGreaterThan(tr.y0 + tr.h); } // never among the pines
        expect(f.pos.y - g).toBeLessThan(75); // a fly-in, not a satellite view
        // sight line to the look point never passes under the terrain
        for (let k = 1; k < 20; k++) { const u = k / 20, x = f.pos.x + (f.look.x - f.pos.x) * u, z = f.pos.z + (f.look.z - f.pos.z) * u, y = f.pos.y + (f.look.y - f.pos.y) * u; expect(y).toBeGreaterThan(c.heightAt(x, z) - 0.5); }
        // the camera looks forward (down the hole), never back at the tee
        const fwd = { x: f.look.x - f.pos.x, z: f.look.z - f.pos.z }, toPin = { x: inp.pin.x - f.pos.x, z: inp.pin.z - f.pos.z };
        expect(fwd.x * toPin.x + fwd.z * toPin.z).toBeGreaterThan(0);
        maxJump = Math.max(maxJump, Math.hypot(f.pos.x - prev.pos.x, f.pos.y - prev.pos.y, f.pos.z - prev.pos.z));
        prev = f;
      }
      expect(maxJump).toBeLessThan(3.5); // < ~210 m/s at 60 fps: no teleports
      const end = p.sample(p.flyDur);
      expect(Math.hypot(end.look.x - inp.pin.x, end.look.z - inp.pin.z)).toBeLessThan(0.5); // ends looking at the pin
      expect(end.look.y).toBeGreaterThanOrEqual(inp.pin.y + 1.3); // (from the pin up: a high rest point aims over the pin, never below it)
      expect(Math.hypot(end.pos.x - inp.pin.x, end.pos.z - inp.pin.z)).toBeLessThan(Math.min(72, pinD0)); // and arrives near the green
      // closing view: flat (horizon in the upper part of the frame, crisp mountains, not the near valley), green in frame, no close pines in it
      expect(pitchDeg(end)).toBeLessThanOrEqual(c.data.hole === 12 ? 52 : 18); // (hole 12: a plateau green, closes in looking down onto it so no valley shows) expect(pitchDeg(end)).toBeGreaterThanOrEqual(8);
      expect(p.report.pinBelowAxis).toBeLessThanOrEqual(12); // the pin stays inside the lower part of the 50 deg view
      // the smeared low-detail valley beyond the traced hole stays a small part of the closing frame (hole 12's green sits on the edge of the property: it looks down onto the green instead)
      for (const v of FLY_VIEWS) expect(valleyShare(end, inp, v.fov, v.aspect)).toBeLessThanOrEqual(c.data.hole === 12 ? 0.06 : 0.19);
      const idx = new TreeIndex(inp.trees);
      for (const v of FLY_VIEWS) {
        expect(canopyFraction(end, idx, v.fov, v.aspect)).toBeLessThanOrEqual(0.1); // nothing near the lens (40 m)
        expect(canopyFraction(end, idx, v.fov, v.aspect, 50)).toBeLessThanOrEqual(0.15); // and no big pine just beyond that
        expect(canopyFraction(p.sample(0), idx, v.fov, v.aspect)).toBeLessThanOrEqual(0.1); // opening frame: no wall of canopy beside the lens
        expect(canopyFraction(p.sample(0.8), idx, v.fov, v.aspect)).toBeLessThanOrEqual(0.15);
      }
      // starts behind / at the tee
      const s0 = p.sample(0).pos; expect(Math.hypot(s0.x - inp.tee.x, s0.z - inp.tee.z)).toBeLessThanOrEqual(FLY.back + 0.5);
      // stays near the traced centreline (never invents a line across the property)
      const cl = inp.centerline;
      for (let i = 0; i < p.xs.length; i += 5) {
        let dmin = Infinity;
        for (let k = 1; k < cl.length; k++) { const a = cl[k - 1]!, b = cl[k]!, vx = b.x - a.x, vz = b.z - a.z, l2 = vx * vx + vz * vz || 1; const u = Math.max(0, Math.min(1, ((p.xs[i]! - a.x) * vx + (p.zs[i]! - a.z) * vz) / l2)); dmin = Math.min(dmin, Math.hypot(a.x + vx * u - p.xs[i]!, a.z + vz * u - p.zs[i]!)); }
        dmin = Math.min(dmin, Math.hypot(p.xs[i]! - inp.tee.x, p.zs[i]! - inp.tee.z) - FLY.back, Math.hypot(p.xs[i]! - inp.pin.x, p.zs[i]! - inp.pin.z));
        expect(dmin).toBeLessThan(40);
      }
    });
  }
  for (const teeId of ["gold", "copper", "silver"]) it("hole 8 " + teeId + ": the eagle beat swings past the pair gliding near their tree, close and in frame", () => {
    const c = courses.find((cc) => cc.data.hole === 8)!, inp = flyInputFor(c, teeId), p = buildFlyPath(inp), b = p.beat!;
    expect(b).toBeTruthy();
    expect(b.tC).toBeGreaterThan(1.5); expect(b.tC).toBeLessThan(p.flyDur - 1.5);
    let inFrame = 0, closest = Infinity;
    for (let t = b.tC - 1.2; t <= b.tC + 1.2; t += 0.1) {
      const f = p.sample(t), e = inp.beat!.track(b.clock0 + t);
      const fx = f.look.x - f.pos.x, fy = f.look.y - f.pos.y, fz = f.look.z - f.pos.z, ex = e.x - f.pos.x, ey = e.y - f.pos.y, ez = e.z - f.pos.z;
      const cos = (fx * ex + fy * ey + fz * ez) / (Math.hypot(fx, fy, fz) * Math.hypot(ex, ey, ez));
      if (Math.acos(cos) < (25 * Math.PI) / 180) inFrame++; // inside the 50 deg (16:9) frame, well clear of its edges
      closest = Math.min(closest, Math.hypot(ex, ey, ez));
      if (Math.abs(t - b.tC) < 0.8) expect(Math.atan2(fy, Math.hypot(fx, fz))).toBeLessThan(0.12); // around the pass the lens is level or looking down on them, never up into empty sky
    }
    expect(inFrame).toBeGreaterThanOrEqual(20); // the pair stays near the middle of the frame through the beat
    expect(closest).toBeLessThan(22); expect(closest).toBeGreaterThan(6); // close enough to read the birds; they pass under the lens, never through it
    console.log("beat", teeId, "tC", b.tC.toFixed(2), "closest", closest.toFixed(1), "total", p.total.toFixed(2));
  });
  it("builds fast enough to start with no frame hitch (all holes and tees, worst case)", () => {
    let worst = 0;
    for (const c of courses) for (const teeId of ["gold", "copper", "silver"]) { const inp = flyInputFor(c, teeId), t0 = performance.now(); buildFlyPath(inp); worst = Math.max(worst, performance.now() - t0); }
    expect(worst).toBeLessThan(120);
  });
  it("the canopy check sees a wall of pines (and an open sky)", () => {
    const c = courses[17]!, inp = flyInputFor(c, "gold"), idx = new TreeIndex(inp.trees), p = buildFlyPath(inp), a = p.sample(0);
    const low = { pos: { ...a.pos, y: c.heightAt(a.pos.x, a.pos.z) + 14 }, look: a.look }; // the old opening on hole 18: inside the trees
    expect(canopyViews(low, idx)).toBeGreaterThan(0.3);
    expect(canopyViews(a, idx)).toBeLessThanOrEqual(0.1);
    const sky = { pos: { x: 0, y: 500, z: 0 }, look: { x: 0, y: 499, z: -100 } };
    expect(canopyViews(sky, idx)).toBe(0);
  });
  it("envelope never dips below its input", () => {
    const v = new Float64Array(200).map((_, i) => Math.sin(i * 0.3) * 10 + (i % 17 === 0 ? 30 : 0));
    const e = envelope(v, 6); v.forEach((x, i) => expect(e[i]!).toBeGreaterThanOrEqual(x - 1e-9));
  });
});

describe("flyover run: skip and hand-off", () => {
  const path = buildFlyPath(flyInputFor(courses[4]!, "gold"));
  const run = (skipAt: number | null) => {
    const r = new FlyoverRun(path, tee); let cuts = 0, t = 0, last = r.step(0);
    while (r.running && t < 20) { if (skipAt !== null && t >= skipAt && t - 1 / 60 < skipAt) r.skip(); last = r.step(1 / 60); t += 1 / 60; if (last.cut) cuts++; }
    return { r, last, cuts, t };
  };
  it("plays through to the tee camera exactly, cutting once, inside ~9 s", () => {
    const o = run(null);
    expect(o.r.phase).toBe("done"); expect(o.cuts).toBe(1); expect(o.last.pose).toEqual(tee); expect(o.last.fade).toBe(0);
    expect(o.t).toBeGreaterThan(path.total - 0.05); expect(o.t).toBeLessThan(path.total + 0.1);
  });
  for (const at of [0, 0.4, 2.5, path.flyDur - 0.01, path.flyDur + 0.3, path.flyDur + FLY.hold + 0.2]) it("skip at " + at.toFixed(2) + " s restores the tee pose exactly, quickly, with one cut", () => {
    const o = run(at);
    expect(o.r.phase).toBe("done"); expect(o.cuts).toBe(1); expect(o.last.pose).toEqual(tee); expect(o.last.fade).toBe(0);
    expect(o.t - at).toBeLessThanOrEqual(FLY.skipFade + FLY.fadeIn + 0.05);
  });
  it("the fade is continuous (no flash) and the view only changes to the tee pose while fully dark", () => {
    const r = new FlyoverRun(path, tee); let prev = r.step(0);
    for (let k = 0; k < 900 && r.running; k++) { if (k === 100) r.skip(); const f = r.step(1 / 60); expect(Math.abs(f.fade - prev.fade)).toBeLessThan(0.12); if (f.cut) expect(prev.fade).toBeGreaterThan(0.85); prev = f; }
  });
  it("a second skip and abort are harmless", () => {
    const r = new FlyoverRun(path, tee); r.step(1); r.skip(); r.step(0.1); r.skip(); r.skip();
    let f = r.step(0.05); while (r.running) f = r.step(0.05); expect(f.pose).toEqual(tee);
    const a = new FlyoverRun(path, tee); a.step(2); a.abort(); expect(a.running).toBe(false); expect(a.step(0.1).pose).toEqual(tee);
  });
});

describe("flyover: once per hole per round + the setting", () => {
  it("plays once per hole, only in 18-hole play, only when enabled", () => {
    const log = new FlyoverLog();
    expect(log.shouldPlay(1, { enabled: true, round: true })).toBe(true);
    log.mark(1);
    expect(log.shouldPlay(1, { enabled: true, round: true })).toBe(false); // restart hole / mulligan / resume: not again
    expect(log.shouldPlay(2, { enabled: false, round: true })).toBe(false);
    expect(log.shouldPlay(2, { enabled: true, round: false })).toBe(false); // range / putting green
    log.mark(10); log.mark(11); log.forget([10, 11, 12]); expect(log.has(10)).toBe(false); expect(log.has(1)).toBe(true);
    log.reset(); expect(log.shouldPlay(1, { enabled: true, round: true })).toBe(true);
  });
  it("Hole flyovers defaults on and persists in sf-flyover", () => {
    const st = mem(); expect(loadFlyoverPref(st)).toBe(true);
    saveFlyoverPref(false, st); expect(st.m.get(KEY_FLYOVER)).toBe("0"); expect(loadFlyoverPref(st)).toBe(false);
    saveFlyoverPref(true, st); expect(loadFlyoverPref(st)).toBe(true);
    expect(loadFlyoverPref(null)).toBe(true);
    const bad = { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); } };
    expect(loadFlyoverPref(bad)).toBe(true); expect(() => saveFlyoverPref(false, bad)).not.toThrow();
  });
});
