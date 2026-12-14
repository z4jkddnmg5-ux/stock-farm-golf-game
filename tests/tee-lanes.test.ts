import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { simulateShot, yawTo, YD, CLUBS } from "../src/physics";

// Course accuracy: the mapped tee pads must have a real, open line to the fairway. Trees are the real 3DEP lidar canopy, so a driver
// aimed down the traced centerline (the game's default aim) must not hit one. (Hole 2 once started on a pad boxed in by pines.)
const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
const manifest = load<{ holes: { hole: number; data: string }[]; shared: string }>("course-manifest.json");
const shared = new SharedTerrain(load<SharedData>(manifest.shared));
const D = CLUBS.find((c) => c.id === "D")!;

describe("tee lanes are open (driver down the centerline, real lidar trees)", () => {
  for (const mh of manifest.holes) {
    it("hole " + mh.hole + (mh.hole === 2 ? ": all three tees" : ": the default (Gold) tee") + " has a tree-free default drive", () => {
      const data = load<HoleData>(mh.data);
      const c = new Course(data, shared);
      const cl = data.centerline.map(([u, v]) => ({ x: u, y: 0, z: -v }));
      cl[cl.length - 1] = { ...c.pin };
      for (const t of data.tees.filter((t) => mh.hole === 2 || t.default)) {
        const tee = c.teePos(t.id);
        const reach = D.carryYd * YD;
        let target: { x: number; y: number; z: number } = c.pin;
        if (Math.hypot(c.pin.x - tee.x, c.pin.z - tee.z) > reach * 1.1 && cl.length >= 3) {
          outer: for (let i = cl.length - 1; i > 0; i--) {
            const a = cl[i]!, b = cl[i - 1]!;
            for (let k = 0; k <= 40; k++) {
              const f = k / 40, p = { x: a.x + (b.x - a.x) * f, y: 0, z: a.z + (b.z - a.z) * f };
              if (Math.hypot(p.x - tee.x, p.z - tee.z) <= reach * 0.97 && -p.z > -tee.z + 20) { target = p; break outer; }
            }
          }
        }
        const r = simulateShot(c, tee, { club: "D", power: 1, accuracy: 0, yaw: yawTo(tee, target), wind: { x: 0, z: 0 }, lie: "tee" }, { seed: 3, noCup: true });
        const hits = r.events.filter((e) => e.type === "tree" || e.type === "trunk").length;
        expect(hits, "hole " + mh.hole + " " + t.id).toBe(0);
      }
    });
  }
});
