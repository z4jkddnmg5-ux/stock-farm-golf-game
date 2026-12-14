import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { simulateShot, yawTo, YD, club, autoSelectClub, type ClubId } from "../src/physics";

// Course accuracy: every mapped tee pad (Copper / Gold / Silver, all 18 holes) must have a real, open line from the tee. Trees are the real
// 3DEP lidar canopy, so a shot struck the way the game aims it by default (the club the caddie picks for the tee; the pin, or on a long
// hole the mapped centerline about one club-length out) must clear every tree, also with the aim off by 1 degree either way.
// Every tee must also stand on traced tee turf (surface class tee), so the starting lie reads Tee. (Holes 14 and 18 Copper once sat on the edge of their pad.)
// History: hole 2 started all three tees on a pad boxed in by pines; hole 16 Copper sat on the east end of its pad among pines.
const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
const manifest = load<{ holes: { hole: number; data: string }[]; shared: string }>("course-manifest.json");
const shared = new SharedTerrain(load<SharedData>(manifest.shared));

describe("tee lanes are open (default aim, real lidar trees)", () => {
  for (const mh of manifest.holes) {
    it("hole " + mh.hole + ": Copper, Gold and Silver all have a tree-free default shot", () => {
      const data = load<HoleData>(mh.data);
      const c = new Course(data, shared);
      const cl = data.centerline.map(([u, v]) => ({ x: u, y: 0, z: -v }));
      cl[cl.length - 1] = { ...c.pin };
      for (const t of data.tees) {
        const tee = c.teePos(t.id);
        // the ball starts on the tee pad: the HUD lie ("Tee") is the surface under the ball
        expect(c.surfaceAt(tee.x, tee.z), "hole " + mh.hole + " " + t.id + " lie").toBe("tee");
        const d = Math.hypot(c.pin.x - tee.x, c.pin.z - tee.z);
        const clubId: ClubId = autoSelectClub(d, "tee", c.pin.y - tee.y);
        const reach = club(clubId).carryYd * YD;
        let target: { x: number; y: number; z: number } = c.pin;
        if (d > reach * 1.1 && cl.length >= 3) {
          outer: for (let i = cl.length - 1; i > 0; i--) {
            const a = cl[i]!, b = cl[i - 1]!;
            for (let k = 0; k <= 40; k++) {
              const f = k / 40, p = { x: a.x + (b.x - a.x) * f, y: 0, z: a.z + (b.z - a.z) * f };
              if (Math.hypot(p.x - tee.x, p.z - tee.z) <= reach * 0.97 && -p.z > -tee.z + 20) { target = p; break outer; }
            }
          }
        }
        for (const dy of [-1, 0, 1]) {
          const r = simulateShot(c, tee, { club: clubId, power: 1, accuracy: 0, yaw: yawTo(tee, target) + dy * Math.PI / 180, wind: { x: 0, z: 0 }, lie: "tee" }, { seed: 3, noCup: true });
          const hits = r.events.filter((e) => e.type === "tree" || e.type === "trunk").length;
          expect(hits, "hole " + mh.hole + " " + t.id + " (" + clubId + ", aim " + dy + " deg)").toBe(0);
        }
      }
    });
  }
});
