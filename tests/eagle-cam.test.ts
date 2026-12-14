import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { EaglePair, eagleSite } from "../src/eagles";
import { ECAM, EagleCamLog, EagleCamRun, eagleCamPose, project, pickEagleCamClock, type CamPose } from "../src/eagle-cam";

const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
const manifest = load<{ holes: { data: string }[]; shared: string }>("course-manifest.json");
const c8 = new Course(load<HoleData>(manifest.holes[7]!.data), new SharedTerrain(load<SharedData>(manifest.shared)));
const pose: CamPose = { pos: { x: 1, y: 2, z: 3 }, look: { x: 4, y: 5, z: 6 } };
const q = (o: Partial<Parameters<EagleCamLog["shouldQueue"]>[0]> = {}) => ({ hole: 8, round: true, enabled: true, toPin: 12, holed: false, penalty: false, ...o });

describe("eagle cam trigger", () => {
  it("queues once per round, only on hole 8 in 18-hole play, near the green, when enabled", () => {
    const log = new EagleCamLog();
    expect(log.shouldQueue(q())).toBe(true);
    expect(log.shouldQueue(q({ hole: 7 }))).toBe(false);
    expect(log.shouldQueue(q({ round: false }))).toBe(false); // range / putting green
    expect(log.shouldQueue(q({ enabled: false }))).toBe(false); // Settings > Hole flyovers off
    expect(log.shouldQueue(q({ toPin: ECAM.near + 5 }))).toBe(false); // the tee shot / lay-up, not yet near the green
    expect(log.shouldQueue(q({ holed: true }))).toBe(false);
    expect(log.shouldQueue(q({ penalty: true }))).toBe(false);
    log.played = true;
    expect(log.shouldQueue(q())).toBe(false); // the next putt, a restart of the hole, a mulligan: not again this round
    log.reset(); expect(log.shouldQueue(q())).toBe(true);
  });
  it("starts only from the plain aim state: never at address mid-swing, in flight, settling, in a replay or a flyover", () => {
    for (const mode of ["swing", "flight", "settle", "fly", "intro", "loading", "done", "eagle"]) expect(EagleCamLog.canStart({ mode, replay: false, flyover: false, overlay: false })).toBe(false);
    expect(EagleCamLog.canStart({ mode: "aim", replay: false, flyover: false, overlay: false })).toBe(true);
    expect(EagleCamLog.canStart({ mode: "aim", replay: true, flyover: false, overlay: false })).toBe(false);
    expect(EagleCamLog.canStart({ mode: "aim", replay: false, flyover: true, overlay: false })).toBe(false);
    expect(EagleCamLog.canStart({ mode: "aim", replay: false, flyover: false, overlay: true })).toBe(false);
  });
});

const play = (r: EagleCamRun, skipAt = -1) => {
  let t = 0, cutIn = 0, cutBack = 0, prev = 0, last = r.step(0);
  for (let k = 0; k < 2000 && r.running; k++) {
    if (skipAt >= 0 && Math.abs(t - skipAt) < 1e-6 + 1 / 120) r.skip();
    const f = r.step(1 / 60); t += 1 / 60;
    expect(Math.abs(f.fade - prev)).toBeLessThan(0.12); // no flash
    if (f.cutIn || f.cutBack) expect(Math.max(prev, f.fade)).toBeGreaterThan(0.85); // the view only changes while dark
    if (f.cutIn) cutIn++; if (f.cutBack) cutBack++;
    if (f.phase === "in" || f.phase === "done") expect(f.pose).toBeNull(); // the game camera
    prev = f.fade; last = f;
  }
  return { t, cutIn, cutBack, last };
};
describe("eagle cam run", () => {
  const total = ECAM.fadeOut0 + ECAM.track + ECAM.fadeOut + ECAM.fadeIn;
  it("plays ~5 s, cuts in once and back once, ends on the game camera with no fade left", () => {
    const o = play(new EagleCamRun(() => pose));
    expect(o.cutIn).toBe(1); expect(o.cutBack).toBe(1); expect(o.last.phase).toBe("done"); expect(o.last.fade).toBe(0); expect(o.last.pose).toBeNull();
    expect(o.t).toBeGreaterThan(total - 0.05); expect(o.t).toBeLessThan(total + 0.1);
    expect(ECAM.track).toBeGreaterThanOrEqual(4); expect(ECAM.track).toBeLessThanOrEqual(5);
  });
  for (const at of [0.1, 0.5, 2.0, 4.5]) it("skip at " + at + " s goes straight back (cut back at most once), quickly", () => {
    const o = play(new EagleCamRun(() => pose), at);
    expect(o.last.phase).toBe("done"); expect(o.last.fade).toBe(0);
    expect(o.cutBack).toBe(o.cutIn); // skipped before the cut in: nothing to restore; after it: restored exactly once
    expect(o.t - at).toBeLessThanOrEqual(Math.max(ECAM.skipFade + ECAM.fadeIn, ECAM.fadeOut + ECAM.fadeIn) + 0.1);
  });
  it("abort and a second skip are harmless", () => {
    const r = new EagleCamRun(() => pose); r.step(1); r.skip(); r.skip(); r.abort(); expect(r.running).toBe(false); expect(r.step(0.1).pose).toBeNull();
  });
});

describe("eagle cam pose on the real hole 8 flight", () => {
  const site = eagleSite(c8)!, pair = new EaglePair(site), b = pair.birds[0];
  const SPAN = 2.0; // m, a bald eagle's wingspan
  const gr = (x: number, z: number) => c8.heightAt(x, z);
  it("portrait phones: the lead bird large, its partner in frame behind it", () => {
    for (let c = b.tSoar + 2; c < b.tLand - 6; c += 1) {
      if (!pair.soaring(c) || !pair.soaring(c + ECAM.track)) continue;
      for (let t = 0; t <= ECAM.track; t += 0.5) {
        const A = pair.state(0, c + t).pos, B = pair.state(1, c + t).pos, p = eagleCamPose(A, B, pair.yaw(c + t), site.center, gr, t, true);
        const a = project(p, A, 62, 0.46)!, q = project(p, B, 62, 0.46);
        expect(Math.abs(a.x)).toBeLessThan(0.5); expect(a.d).toBeGreaterThan(2.5); expect(a.d).toBeLessThan(7);
        expect(p.pos.y - gr(p.pos.x, p.pos.z)).toBeGreaterThanOrEqual(ECAM.minAgl - 1e-6);
        if (q) expect(q.d).toBeGreaterThan(a.d);
        expect(c8.inBounds(p.pos.x, p.pos.z)).toBe(true);
        for (const tr of site.trees) if (Math.hypot(tr.x - p.pos.x, tr.z - p.pos.z) < tr.r + 1) expect(p.pos.y).toBeGreaterThan(tr.y0 + tr.h + 1);
      }
    }
  });
  for (const portrait of [false, true]) it((portrait ? "portrait" : "landscape") + ": the chosen cut-in keeps the cottonwood behind the birds or out of shot, never a foreground blob", () => {
    const c = pickEagleCamClock(pair, site.tree, site.center, gr, portrait), top = { x: site.tree.x, y: site.tree.y0 + site.tree.h * 0.75, z: site.tree.z };
    let bad = 0, inShot = 0;
    for (let t = 0; t <= ECAM.track; t += 0.25) {
      expect(pair.soaring(c + t)).toBe(true);
      const A = pair.state(0, c + t).pos, B = pair.state(1, c + t).pos, p = eagleCamPose(A, B, pair.yaw(c + t), site.center, gr, t, portrait);
      const s = project(p, top, portrait ? 62 : 50, portrait ? 0.46 : 16 / 9);
      if (s && Math.abs(s.x) < 1.05 && s.y > -1.15 && s.y < 1.05) { inShot++; if (s.d < 25 || s.y < -0.35) bad++; }
      for (const q of [A, B]) { const w = project(p, q, portrait ? 62 : 50, portrait ? 0.46 : 16 / 9); if (q === (portrait ? A : B)) { expect(w).not.toBeNull(); expect(Math.abs(w!.x)).toBeLessThan(0.9); } }
    }
    expect(bad).toBeLessThanOrEqual(1);
    console.log((portrait ? "portrait" : "landscape") + " cut-in", c.toFixed(2), "tree in shot", inShot, "frames");
  });
  
  it("the cut-in moment has the pair gliding in toward their tree", () => {
    const c = pair.clockApproaching({ x: site.tree.x, z: site.tree.z });
    expect(pair.soaring(c)).toBe(true);
    const m = pair.centroid(c), y = pair.yaw(c), d = Math.hypot(site.tree.x - m.x, site.tree.z - m.z);
    expect((Math.cos(y) * (site.tree.x - m.x) + Math.sin(y) * (site.tree.z - m.z)) / d).toBeGreaterThan(0.8);
  });
  it("a close shot of the gliding pair: clear of the ground and every crown, both birds in frame, sight line over the terrain", () => {
    for (let c = b.tSoar + 2; c < b.tLand - 6; c += 0.5) {
      if (!pair.soaring(c)) continue;
      for (let t = 0; t <= ECAM.track; t += 0.5) {
        const mid = pair.state(1, c + t).pos, p = eagleCamPose(pair.state(0, c + t).pos, mid, pair.yaw(c + t), site.center, (x, z) => c8.heightAt(x, z), t);
        expect(c8.inBounds(p.pos.x, p.pos.z)).toBe(true);
        expect(p.pos.y - c8.heightAt(p.pos.x, p.pos.z)).toBeGreaterThanOrEqual(ECAM.minAgl - 1e-6);
        for (const tr of site.trees) if (Math.hypot(tr.x - p.pos.x, tr.z - p.pos.z) < tr.r + 1) expect(p.pos.y).toBeGreaterThan(tr.y0 + tr.h + 1);
        const d = Math.hypot(mid.x - p.pos.x, mid.y - p.pos.y, mid.z - p.pos.z); const frac = SPAN / (2 * d * Math.tan(25 * Math.PI / 180) * 16 / 9); expect(frac).toBeGreaterThan(0.18); expect(frac).toBeLessThan(0.36); // the near bird ~20-30 % of a landscape frame
        for (let k = 1; k < 10; k++) { const u = k / 10; const x = p.pos.x + (mid.x - p.pos.x) * u, y = p.pos.y + (mid.y - p.pos.y) * u, z = p.pos.z + (mid.z - p.pos.z) * u; expect(y).toBeGreaterThan(c8.heightAt(x, z)); }
        const fx = p.look.x - p.pos.x, fy = p.look.y - p.pos.y, fz = p.look.z - p.pos.z;
        for (const i of [0, 1] as const) { const e = b.position(0) && pair.birds[i].position(pair.tOf(i, c + t)); const ex = e.x - p.pos.x, ey = e.y - p.pos.y, ez = e.z - p.pos.z;
          const ang = Math.acos((fx * ex + fy * ey + fz * ez) / (Math.hypot(fx, fy, fz) * Math.hypot(ex, ey, ez))) * 180 / Math.PI; expect(ang).toBeLessThan(36); } // both birds inside the 50 deg landscape frame (half-width ~39 deg) // inside the 50 deg landscape frame with room to spare
      }
    }
  });
});
