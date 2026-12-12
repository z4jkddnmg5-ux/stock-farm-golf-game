import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, pointInRing, type HoleData, type SharedData } from "../src/course";
import { simulateShot, autoSelectClub, yawTo, YD } from "../src/physics";

const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
interface MH { hole: number; par: number; strokeIndex: number; data: string; naip: string; tees: { copper: number; gold: number; silver: number }; elevChangeFt: number }
const manifest = load<{ holes: MH[]; shared: string }>("course-manifest.json");
const shared = new SharedTerrain(load<SharedData>(manifest.shared));
const calm = { x: 0, z: 0 };

describe("18-hole manifest", () => {
  it("lists holes 1-18 with the real Stock Farm pars (36 out, 36 in, par 72) and distinct stroke indexes 1-18", () => {
    expect(manifest.holes.map((h) => h.hole)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    expect(manifest.holes.slice(0, 9).map((h) => h.par)).toEqual([4, 4, 4, 4, 3, 5, 3, 5, 4]);
    expect(manifest.holes.slice(9).map((h) => h.par)).toEqual([4, 4, 3, 5, 4, 4, 5, 3, 4]);
    expect(manifest.holes.reduce((a, h) => a + h.par, 0)).toBe(72);
    expect(new Set(manifest.holes.map((h) => h.strokeIndex)).size).toBe(18);
    expect([...manifest.holes.map((h) => h.strokeIndex)].sort((a, b) => a - b)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
  });
  it("has card yardages per tee that add up to the published Front 9 / Back 9 totals", () => {
    const sum = (t: "copper" | "gold" | "silver", a: number, b: number) => manifest.holes.slice(a, b).reduce((s, h) => s + h.tees[t], 0);
    expect(sum("copper", 0, 9)).toBe(3420); expect(sum("gold", 0, 9)).toBe(3170); expect(sum("silver", 0, 9)).toBe(3005);
    expect(sum("gold", 9, 18)).toBe(3070);
    expect(manifest.holes.slice(9).map((h) => h.tees.gold)).toEqual([385, 340, 145, 470, 385, 330, 460, 150, 405]);
  });
  it("Back 9 green elevations match the verified 3DEP extraction (feet vs the Gold tee)", () => {
    expect(manifest.holes.slice(9).map((h) => Math.round(h.elevChangeFt))).toEqual([-45, -41, -33, 37, 29, 12, 46, 12, -50]);
  });
});

for (const mh of manifest.holes) {
  const data = load<HoleData>(mh.data);
  const c = new Course(data, shared);
  const tee = c.teePos("gold");
  describe("Hole " + mh.hole + " (par " + mh.par + ", " + mh.tees.gold + " yds Gold)", () => {
    it("has valid tees with Gold as the default at the frame origin", () => {
      expect(data.hole).toBe(mh.hole); expect(data.par).toBe(mh.par);
      expect(data.tees.map((t) => t.id)).toEqual(["copper", "gold", "silver"]);
      expect(data.tees.filter((t) => t.default).map((t) => t.id)).toEqual(["gold"]);
      expect(Math.hypot(tee.x, tee.z)).toBeLessThan(0.01);
      expect(tee.y).toBeCloseTo(0, 0);
      const cy = (id: string) => data.tees.find((t) => t.id === id)!.cardYards;
      expect(cy("copper")).toBeGreaterThanOrEqual(cy("gold")); expect(cy("gold")).toBeGreaterThanOrEqual(cy("silver"));
      for (const t of data.tees) {
        let near = false;
        for (let a = 0; a < 6.3 && !near; a += 0.3) for (let r = 0; r <= 8 && !near; r += 1) near = c.surfaceAt(t.u + Math.cos(a) * r, -t.v + Math.sin(a) * r) === "tee";
        expect(near).toBe(true);
      }
    });
    it("sits on the real 3DEP ground (Gold tee 1,100-1,300 m ASL, lidar green within ~1 m of the DEM)", () => {
      const fr = data.frame as unknown as { goldTeeElevM: number };
      expect(fr.goldTeeElevM).toBeGreaterThan(1100); expect(fr.goldTeeElevM).toBeLessThan(1300);
    });
    it("has a realistic par for its real length", () => {
      const d = Math.hypot(c.pin.x - tee.x, c.pin.z - tee.z) / YD;
      expect(d).toBeGreaterThan(0);
      expect(Math.abs(d - mh.tees.gold)).toBeLessThan(Math.max(25, mh.tees.gold * 0.08));
      if (mh.par === 3) expect(d).toBeLessThan(250);
      if (mh.par === 4) { expect(d).toBeGreaterThan(250); expect(d).toBeLessThan(480); }
      if (mh.par === 5) expect(d).toBeGreaterThan(430);
    });
    it("puts the pin on the real green", () => {
      expect(pointInRing(data.green.ring, data.pin.u, data.pin.v)).toBe(true);
      expect(c.surfaceAt(c.pin.x, c.pin.z)).toBe("green");
      expect(Math.abs(c.pin.y / 0.3048 - mh.elevChangeFt)).toBeLessThan(1);
    });
    it("has mapped fairway / green / bunker surfaces and lidar trees", () => {
      const cnt = new Array(10).fill(0) as number[];
      for (const k of c.classes) cnt[k]!++;
      if (mh.par > 3) expect(cnt[2]).toBeGreaterThan(8000); else expect(cnt[2]! + cnt[1]!).toBeGreaterThan(5000);
      expect(cnt[4]).toBeGreaterThan(300);
      expect(cnt[6]).toBeGreaterThan(50);
      expect(c.trees.length).toBeGreaterThan(100);
      expect(c.farTrees.length).toBeGreaterThan(500);
    });
    it("has finite terrain, a lidar green that sits on the DEM, and consistent shared surroundings", () => {
      const b = c.bounds;
      for (let z = b.minZ + 1; z < b.maxZ; z += 23) for (let x = b.minX + 1; x < b.maxX; x += 19) {
        const h = c.heightAt(x, z);
        expect(Number.isFinite(h)).toBe(true);
        expect(Math.abs(h)).toBeLessThan(120);
        const s = c.surfaceAt(x, z);
        if (s === "fairway" || s === "green" || s === "tee") expect(c.normalAt(x, z, 1).y).toBeGreaterThan(0.6); // playable turf is never a cliff
      }
      for (const [u, v] of data.green.ring.filter((_, i) => i % 5 === 0)) expect(Math.abs(c.greenHeight(u, -v) - c.baseHeight(u, -v))).toBeLessThan(1.5);
      // the shared 10 m surroundings grid agrees with the 2 m hole terrain across the corridor
      const diffs: number[] = [];
      for (let z = b.minZ + 5; z < b.maxZ; z += 29) for (let x = b.minX + 5; x < b.maxX; x += 31) diffs.push(Math.abs(c.midAt(x, z) - c.baseHeight(x, z)));
      diffs.sort((a, b2) => a - b2);
      expect(diffs[diffs.length >> 1]!).toBeLessThan(1);
      expect(Number.isFinite(c.backdropAt(8000, -8000))).toBe(true);
      const en = c.toEN(37, -211), back = c.fromEN(en.e, en.n);
      expect(back.x).toBeCloseTo(37, 6); expect(back.z).toBeCloseTo(-211, 6);
    });
    it("plays: a pure tee shot flies finite and lands toward the pin", () => {
      const d = Math.hypot(c.pin.x, c.pin.z);
      const clubId = autoSelectClub(d, "tee", c.pin.y - tee.y);
      if (mh.par > 3) expect(clubId).toBe("D");
      const withTrees = simulateShot(c, tee, { club: clubId, power: 1, accuracy: 0, yaw: yawTo(tee, c.pin), wind: { x: 2, z: 1 }, lie: "tee" }, { seed: mh.hole });
      for (const p of withTrees.path) expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
      expect(Number.isFinite(withTrees.total)).toBe(true);
      const r = simulateShot(c, tee, { club: clubId, power: 1, accuracy: 0, yaw: yawTo(tee, c.pin), wind: calm, lie: "tee" }, { seed: mh.hole, noTrees: true });
      for (const p of r.path) expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
      expect(r.carry / YD).toBeGreaterThan(mh.par === 3 ? 90 : 230);
      const land = r.path.at(-1)!;
      expect(Math.abs(land.x)).toBeLessThan(40);
      expect(-land.z).toBeLessThan(d + 60);
    });
  });
}
