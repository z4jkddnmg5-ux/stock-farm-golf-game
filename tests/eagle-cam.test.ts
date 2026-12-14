import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { EaglePair, eagleSite } from "../src/eagles";
import { ECAM, EagleCamLog, EagleCamRun, crownMid, eagleCamPose, overTree, project, pickEagleCamClock, treeBox, treeInView, underCaption, type CamPose } from "../src/eagle-cam";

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
  const H = crownMid(site.tree), water = c8.heightAt(site.center.x, site.center.z);
  for (const portrait of [false, true]) it((portrait ? "portrait" : "landscape") + ": the chosen shot is the pair flying home over the pond, the crown beyond them mid-frame (never foreground), both wings readable, peaks in shot", () => {
    const fov = portrait ? ECAM.fovP : ECAM.fov, asp = portrait ? 0.46 : 16 / 9, tv = Math.tan((fov * Math.PI) / 360);
    const c = pickEagleCamClock(pair, site.tree, site.center, gr, portrait);
    let n = 0, bg = 0, mid = 0, home = 0, gliding = 0, pond = 0, leadIn = 0; let prev: CamPose | null = null;
    for (let t = 0; t <= ECAM.track + 1e-9; t += 1 / 30) {
      const sA = pair.state(0, c + t), sB = pair.state(1, c + t), p = eagleCamPose(sA.pos, sB.pos, pair.yaw(c + t), site.center, gr, t, portrait, H);
      n++;
      expect(["soar", "land"]).toContain(sA.mode); expect(["soar", "land"]).toContain(sB.mode);
      if (prev) expect(Math.hypot(p.pos.x - prev.pos.x, p.pos.y - prev.pos.y, p.pos.z - prev.pos.z)).toBeLessThan(0.6); // smooth: never a jump / flip
      prev = p;
      const v = treeInView(p, site.tree, fov, asp);
      expect(v).not.toBe("fg"); // portrait: hard-rejected; landscape: never either
      if (v === "bg") bg++;
      const pc = project(p, H, fov, asp); if (pc && Math.abs(pc.x) < 0.75 && pc.y > -0.55 && pc.y < 0.65) mid++;
      const nb = project(p, sB.pos, fov, asp)!;
      expect(nb).not.toBeNull(); expect(Math.abs(nb.x)).toBeLessThan(0.8); expect(Math.abs(nb.y)).toBeLessThan(0.8);
      const frac = SPAN / (2 * nb.d * tv * asp);
      if (portrait) { expect(frac).toBeGreaterThan(0.35); expect(frac).toBeLessThan(0.75); } else { expect(frac).toBeGreaterThan(0.18); expect(frac).toBeLessThan(0.36); }
      expect(overTree(nb, treeBox(p, site.tree, fov, asp), asp)).toBe(false); // the near bird never in front of its tree
      expect(underCaption(nb, portrait)).toBe(false); // ...nor under the caption card
      const la = project(p, sA.pos, fov, asp); if (la && Math.abs(la.x) < 0.9 && Math.abs(la.y) < 0.9) leadIn++;
      // both wings in planform: the lens well off the near bird's wing plane (its glide pitch included)
      const el = Math.atan2(p.pos.y - sB.pos.y, Math.hypot(p.pos.x - sB.pos.x, p.pos.z - sB.pos.z)) + sB.pitch;
      expect(Math.abs(el) * 180 / Math.PI).toBeGreaterThan(20); // (from above or below; either way well off the wing plane)
      // the horizon (the Bitterroots) in the top of the frame
      const fh = Math.hypot(p.look.x - p.pos.x, p.look.z - p.pos.z); expect(Math.atan2(p.look.y - p.pos.y, fh) * 180 / Math.PI).toBeGreaterThan(-(portrait ? ECAM.maxDownP : ECAM.maxDown) - 1e-6);
      const dx = H.x - sA.pos.x, dz = H.z - sA.pos.z; if ((Math.cos(sA.yaw) * dx + Math.sin(sA.yaw) * dz) / (Math.hypot(dx, dz) || 1) > 0.6) home++;
      if (sA.mode === "land") gliding++;
      const mx = (p.pos.x + H.x) / 2, mz = (p.pos.z + H.z) / 2; if (gr(mx, mz) < water + 0.5) pond++;
      expect(c8.inBounds(p.pos.x, p.pos.z)).toBe(true);
      expect(p.pos.y - gr(p.pos.x, p.pos.z)).toBeGreaterThanOrEqual(ECAM.minAgl - 1e-6);
      for (const tr of site.trees) if (Math.hypot(tr.x - p.pos.x, tr.z - p.pos.z) < tr.r + 1) expect(p.pos.y).toBeGreaterThan(tr.y0 + tr.h + 1);
      for (let k = 1; k < 10; k++) { const u = k / 10; const x = p.pos.x + (sB.pos.x - p.pos.x) * u, y = p.pos.y + (sB.pos.y - p.pos.y) * u, z = p.pos.z + (sB.pos.z - p.pos.z) * u; expect(y).toBeGreaterThan(gr(x, z)); }
    }
    expect(bg / n).toBeGreaterThan(0.95); // the crown behind them the whole shot
    expect(mid / n).toBeGreaterThan(0.9); // ...mid-frame
    expect(home / n).toBeGreaterThan(0.7); // the lead heading for the tree
    expect(gliding / n).toBeGreaterThan(0.6); // on the glide home
    expect(pond / n).toBeGreaterThan(0.6); // the pond between the lens and the tree
    expect(leadIn / n).toBeGreaterThan(0.7); // its partner in shot ahead of it
    console.log((portrait ? "portrait" : "landscape") + " cut-in", c.toFixed(2));
  });
  it("the cut-in moment has the pair gliding in toward their tree", () => {
    const c = pair.clockApproaching({ x: site.tree.x, z: site.tree.z });
    expect(pair.soaring(c)).toBe(true);
    const m = pair.centroid(c), y = pair.yaw(c), d = Math.hypot(site.tree.x - m.x, site.tree.z - m.z);
    expect((Math.cos(y) * (site.tree.x - m.x) + Math.sin(y) * (site.tree.z - m.z)) / d).toBeGreaterThan(0.8);
  });
});
