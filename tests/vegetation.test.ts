import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, pointInRing, type HoleData, type SharedData } from "../src/course";
import { planVegetation, vegGeometry, distanceTo, NO_PLANT, CLEARANCE, VEG_CAPS } from "../src/vegetation";

const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
const manifest = load<{ holes: { hole: number; data: string }[]; shared: string }>("course-manifest.json");
const shared = new SharedTerrain(load<SharedData>(manifest.shared));

describe("vegetation geometry", () => {
  it("is volumetric star-tuft cards (3-4 intersecting planes) with UVs inside each plant's own atlas tile", () => {
    for (const k of [0, 1, 2, 3] as const) {
      const g = vegGeometry(k);
      const pos = g.attributes.position!.array as Float32Array, uv = g.attributes.uv!.array as Float32Array;
      const cards = pos.length / 3 / 6; // 1x2 segment plane = 6 vertices
      expect(cards).toBe(k === 3 ? 3 : 4);
      const col = k % 2, row = Math.floor(k / 2);
      for (let i = 0; i < uv.length; i += 2) {
        expect(uv[i]!).toBeGreaterThanOrEqual(col / 2 - 1e-6); expect(uv[i]!).toBeLessThanOrEqual(col / 2 + 0.5 + 1e-6);
        expect(uv[i + 1]!).toBeGreaterThanOrEqual(1 - (row + 1) / 2 - 1e-6); expect(uv[i + 1]!).toBeLessThanOrEqual(1 - row / 2 + 1e-6);
      }
      // cards face different directions (not a single billboard)
      const nm = g.attributes.normal!.array as Float32Array;
      const dirs = new Set<string>();
      for (let i = 0; i < nm.length; i += 18) dirs.add(Math.round(Math.atan2(pos[i + 2]! - pos[i + 5]!, pos[i]! - pos[i + 3]!) * 4) + "");
      expect(dirs.size).toBeGreaterThanOrEqual(3);
      expect(g.attributes.aH).toBeDefined();
    }
  });
  it("chamfer distance is 0 on the set and grows by one cell per metre", () => {
    const cls = new Uint8Array(25).fill(0); cls[12] = 2;
    const d = distanceTo(cls, 5, 5, 1, NO_PLANT);
    expect(d[12]).toBe(0); expect(d[13]).toBe(1); expect(d[14]).toBe(2); expect(d[18]).toBeCloseTo(Math.SQRT2, 5);
  });
});

for (const mh of manifest.holes) {
  describe("Hole " + mh.hole + " native vegetation", () => {
    const data = load<HoleData>(mh.data);
    const c = new Course(data, shared);
    const s = data.surface;
    const plan = planVegetation({ surface: s, classes: c.classes, trees: c.trees.filter((t) => c.inBounds(t.x, t.z)), greenRing: data.green.ring, seed: mh.hole * 1009 });
    it("places sagebrush, mountain scrub and golden fescue, within the performance caps", () => {
      expect(plan.counts[0]! + plan.counts[1]!).toBeGreaterThan(150);
      expect(plan.counts[2]).toBeGreaterThan(40);
      expect(plan.counts[3]).toBeGreaterThan(2000);
      plan.counts.forEach((n, k) => expect(n).toBeLessThanOrEqual(VEG_CAPS[k]! * 1.08));
    });
    it("never clips into fairways, greens, tees, bunkers, cart paths or water", () => {
      const d = distanceTo(c.classes, s.nu, s.nv, s.step, NO_PLANT);
      for (const it of plan.items) {
        const i = Math.floor((it.x - s.u0) / s.step), j = Math.floor((-it.z - s.v0) / s.step);
        const cl = c.classes[j * s.nu + i]!;
        expect([0, 1, 7]).toContain(cl);
        expect(d[j * s.nu + i]!).toBeGreaterThanOrEqual((it.kind === 3 ? Math.max(CLEARANCE[3]!, it.w * 0.42) : Math.min(CLEARANCE[it.kind]!, 0.45 + it.w * 0.35)) - 1e-6);
        expect(pointInRing(data.green.ring, it.x, -it.z)).toBe(false);
        expect(it.h).toBeGreaterThan(0.2); expect(it.h).toBeLessThan(2.3);
      }
    });
    it("is ecological: dense fescue banks in native / fescue, rough kept clean, shrubs off the rough", () => {
      const byCls = new Map<number, number[]>();
      for (const it of plan.items) {
        const i = Math.floor((it.x - s.u0) / s.step), j = Math.floor((-it.z - s.v0) / s.step);
        const cl = c.classes[j * s.nu + i]!; const a = byCls.get(cl) ?? [0, 0, 0, 0]; a[it.kind]!++; byCls.set(cl, a);
      }
      const area = (cl: number) => c.classes.reduce((a, x) => a + (x === cl ? 1 : 0), 0);
      const fesWild = ((byCls.get(0)?.[3] ?? 0) + (byCls.get(7)?.[3] ?? 0)) / Math.max(1, area(0) + area(7));
      const fesRough = (byCls.get(1)?.[3] ?? 0) / Math.max(1, area(1));
      expect(fesWild).toBeGreaterThan(fesRough * 3);
      const rough = byCls.get(1) ?? [0, 0, 0, 0];
      expect(rough[0]! + rough[1]!).toBe(0); // sagebrush only in native / fescue
    });
    it("is deterministic per hole", () => {
      const again = planVegetation({ surface: s, classes: c.classes, trees: c.trees.filter((t) => c.inBounds(t.x, t.z)), greenRing: data.green.ring, seed: mh.hole * 1009 });
      expect(again.counts).toEqual(plan.counts);
      expect(again.items[17]).toEqual(plan.items[17]);
    });
  });
}
