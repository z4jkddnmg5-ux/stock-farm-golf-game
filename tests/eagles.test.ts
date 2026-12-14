import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { EAGLE, EaglePair, eagleSite, isDeciduous, markDeciduous } from "../src/eagles";

const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
const manifest = load<{ holes: { hole: number; par: number; data: string }[]; shared: string }>("course-manifest.json");
const shared = new SharedTerrain(load<SharedData>(manifest.shared));
const hole = (n: number) => new Course(load<HoleData>(manifest.holes[n - 1]!.data), shared);
const c8 = hole(8);

describe("hole 8 eagles", () => {
  it("only hole 8 has the cottonwood clump and the eagles", () => {
    expect(eagleSite(hole(7))).toBeNull();
    expect(markDeciduous(hole(1))).toEqual([]);
    const d = markDeciduous(c8);
    expect(d.filter((t) => t.big).length).toBe(1);
    expect(d.filter((t) => !t.big).length).toBe(3);
    expect(markDeciduous(c8)).toEqual(d); // idempotent: the cottonwood is not scaled twice
    expect(c8.trees.filter(isDeciduous).length).toBe(8);
    const big = d.find((t) => t.big)!;
    expect(big.h).toBeGreaterThan(14); expect(big.h).toBeLessThan(22); // the dominant tree: a mature cottonwood, clearly taller than the ~12-16 m pines beside it
  });
  const site = eagleSite(c8)!;
  const pair = new EaglePair(site);
  it("a 2 m wingspan, an unhurried cycle", () => {
    expect(EAGLE.span).toBe(2);
    expect(pair.period).toBeGreaterThan(60); expect(pair.period).toBeLessThan(110);
    for (const b of pair.birds) expect(b.tLand - b.tSoar).toBeGreaterThan(30);
  });
  for (const i of [0, 1] as const) it("bird " + i + ": clear of the terrain and every tree for the whole cycle, smooth, back on its perch", () => {
    const b = pair.birds[i], tr = site.tree, top = tr.y0 + tr.h;
    let prev = b.position(0), maxStep = 0, minAgl = Infinity, minTree = Infinity;
    for (let t = 0; t <= b.period; t += 0.02) {
      const p = b.position(t), s = b.state(t);
      maxStep = Math.max(maxStep, Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z)); prev = p;
      const dTree = Math.hypot(p.x - tr.x, p.z - tr.z);
      if (s.mode === "perch") { expect(p.y).toBeGreaterThan(top - 1); expect(dTree).toBeLessThan(2); continue; }
      // own tree: anywhere over its crown the bird is in the very top (perching) or above it, never through the crown
      if (dTree < tr.r + 1) expect(p.y).toBeGreaterThan(top - 1 - Math.max(0, (dTree - tr.r * 0.45)) * 1.6);
      else { const agl = p.y - c8.heightAt(p.x, p.z); minAgl = Math.min(minAgl, agl); expect(agl).toBeGreaterThan(EAGLE.minAgl); }
      for (const o of site.trees) {
        if (Math.hypot(o.x - tr.x, o.z - tr.z) < 0.5) continue;
        const hd = Math.hypot(o.x - p.x, o.z - p.z);
        if (hd < o.r + 1.5) { minTree = Math.min(minTree, p.y - (o.y0 + o.h)); expect(p.y).toBeGreaterThan(o.y0 + o.h + (dTree < tr.r + 4 ? 0.5 : EAGLE.treeClear)); }
      }
      expect(c8.inBounds(p.x, p.z)).toBe(true);
    }
    expect(maxStep).toBeLessThan(0.02 * 14); // never faster than ~14 m/s: no pops
    const end = b.position(b.period - 1e-6), start = b.position(0);
    expect(Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z)).toBeLessThan(0.05); // lands back where it took off
    expect(minAgl).toBeGreaterThan(EAGLE.minAgl);
    console.log("bird", i, "period", b.period.toFixed(1), "minAgl", minAgl.toFixed(1), "minTreeClear", minTree.toFixed(1));
  });
  it("the pair flies together and never collides; banks are gentle", () => {
    let minD = Infinity, maxD = 0;
    for (let c = 0; c < pair.period; c += 0.05) {
      const a = pair.state(0, c), b = pair.state(1, c);
      for (const s of [a, b]) { expect(Math.abs(s.bank)).toBeLessThanOrEqual(0.61); expect(s.flapAmp).toBeGreaterThanOrEqual(0); expect(s.flapAmp).toBeLessThanOrEqual(1); }
      if (a.mode === "perch" || b.mode === "perch") continue;
      const d = Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z); minD = Math.min(minD, d);
      if (pair.soaring(c)) maxD = Math.max(maxD, d);
    }
    expect(minD).toBeGreaterThan(2.5);
    expect(maxD).toBeLessThan(30);
  });
  it("clockNear finds a soaring moment", () => {
    const c = pair.clockNear({ x: site.tree.x, y: site.alt, z: site.tree.z });
    expect(pair.soaring(c)).toBe(true);
  });
});
