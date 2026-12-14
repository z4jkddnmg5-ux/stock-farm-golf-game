import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { simulateShot, yawTo, recommendPower, autoSelectClub, clearLipClub } from "../src/physics";

const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
const manifest = load<{ holes: { data: string; hole: number }[]; shared: string }>("course-manifest.json");
const shared = new SharedTerrain(load<SharedData>(manifest.shared));
const calm = { x: 0, z: 0 };

describe("bunker lips (all 18 holes, real terrain)", () => {
  it("a well-struck sand wedge clears the lip from real bunker lies; the recommended club + power never dies at the face", () => {
    let n = 0, swFail = 0, anyDir = 0, anyDirFail = 0;
    const bad: string[] = [];
    for (const mh of manifest.holes) {
      const c = new Course(load<HoleData>(mh.data), shared);
      const spots: { x: number; z: number }[] = [];
      for (let z = -520; z < 60; z += 2) for (let x = -170; x < 170; x += 2) if (c.inBounds(x, z) && c.surfaceAt(x, z) === "bunker") spots.push({ x, z });
      const step = Math.max(1, Math.floor(spots.length / 18));
      for (let i = 0; i < spots.length; i += step) {
        const b = { x: spots[i]!.x, y: c.heightAt(spots[i]!.x, spots[i]!.z), z: spots[i]!.z };
        const d = Math.hypot(c.pin.x - b.x, c.pin.z - b.z);
        const yaw = yawTo(b, c.pin);
        n++;
        // full-power sand wedge toward the pin
        const sw = simulateShot(c, b, { club: "SW", power: 1, accuracy: 0, yaw, wind: calm, lie: "bunker" }, { stopAtLanding: true, noTrees: true, noCup: true });
        if (sw.carry < 6) swFail++;
        // the recommendation (club that clears the lip + the power for the pin)
        const cl = clearLipClub(c, b, autoSelectClub(d, "bunker", c.pin.y - b.y), yaw, "bunker");
        const pw = recommendPower(c, b, cl, yaw, "bunker");
        const r = simulateShot(c, b, { club: cl, power: pw, accuracy: 0, yaw, wind: calm, lie: "bunker" }, { stopAtLanding: true, noTrees: true, noCup: true });
        if (d > 15 && r.carry < 6) bad.push("h" + mh.hole + " d" + d.toFixed(0) + " " + cl + " carry " + r.carry.toFixed(1));
        // any direction: only a genuinely steep face may stop a full sand wedge
        for (let k = 1; k < 8; k++) {
          anyDir++;
          const o = simulateShot(c, b, { club: "SW", power: 1, accuracy: 0, yaw: (k * Math.PI) / 4, wind: calm, lie: "bunker" }, { stopAtLanding: true, noTrees: true, noCup: true });
          if (o.carry < 6) anyDirFail++;
        }
      }
    }
    expect(n).toBeGreaterThan(150);
    expect(swFail).toBe(0);
    expect(bad).toEqual([]);
    expect(anyDirFail / anyDir).toBeLessThan(0.02); // was ~3.5 % before the explosion-shot launch
  }, 60000);
  it("sand launches higher than the same club off turf, and a long iron off a steep face is swapped for a lofted club", () => {
    const c = new Course(load<HoleData>(manifest.holes[0]!.data), shared);
    const b = { x: 0, y: 0, z: -100 };
    const flat = (lie: "bunker" | "fairway") => simulateShot(Object.assign({}, c, { heightAt: () => 0, normalAt: () => ({ x: 0, y: 1, z: 0 }), surfaceAt: () => lie, inBounds: () => true }) as never, b, { club: "SW", power: 1, accuracy: 0, yaw: 0, wind: calm, lie }, { stopAtLanding: true, noTrees: true });
    expect(flat("bunker").launchDeg).toBeGreaterThan(flat("fairway").launchDeg);
    // a 0.8 m lip 1.4 m ahead of the ball stops a 5-iron but not a sand wedge
    const lipCourse = { heightAt: (_x: number, z: number) => (z < b.z - 1.4 && z > b.z - 2.2 ? 0.8 : 0), normalAt: () => ({ x: 0, y: 1, z: 0 }), surfaceAt: () => "bunker" as const, inBounds: () => true, treesNear: () => [], pin: { x: 0, y: 0, z: -180 } };
    const five = simulateShot(lipCourse, b, { club: "5i", power: 1, accuracy: 0, yaw: 0, wind: calm, lie: "bunker" }, { stopAtLanding: true, noTrees: true });
    expect(five.carry).toBeLessThan(6);
    const pick = clearLipClub(lipCourse, b, "5i", 0, "bunker");
    expect(["SW", "GW", "PW", "9i", "8i", "7i", "6i"]).toContain(pick);
    const r = simulateShot(lipCourse, b, { club: pick, power: 1, accuracy: 0, yaw: 0, wind: calm, lie: "bunker" }, { stopAtLanding: true, noTrees: true });
    expect(r.carry).toBeGreaterThan(6);
  });
});
