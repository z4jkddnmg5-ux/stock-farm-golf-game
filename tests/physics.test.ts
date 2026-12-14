import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { simulateShot, autoSelectClub, recommendPower, club, YD, flatCourse, yawTo, CLUBS, stimpMu, CUP_R, type CourseLike } from "../src/physics";

const data = JSON.parse(readFileSync(new URL("../public/holes/hole-1.json", import.meta.url), "utf8")) as HoleData;
const shared = new SharedTerrain(JSON.parse(readFileSync(new URL("../public/holes/course-shared.json", import.meta.url), "utf8")) as SharedData);
const course = new Course(data, shared);
const tee = course.teePos("gold");
const calm = { x: 0, z: 0 };

describe("real Hole 1 terrain", () => {
  it("is a 375-yard Gold-tee par 4 that plays downhill to the green", () => {
    const d = Math.hypot(course.pin.x - tee.x, course.pin.z - tee.z) / YD;
    expect(d).toBeGreaterThan(365); expect(d).toBeLessThan(380);
    expect(data.par).toBe(4);
    expect(course.pin.y).toBeLessThan(tee.y - 4); // real 3DEP drop of ~6 m (19 ft), cross-checked against the lidar green + 10 m 3DEP grid
    expect(course.pin.y).toBeGreaterThan(tee.y - 8);
    expect(tee.y).toBeCloseTo(0, 0);
  });
  it("classifies the real surfaces", () => {
    expect(course.surfaceAt(tee.x, tee.z)).toBe("tee");
    expect(course.surfaceAt(course.pin.x, course.pin.z)).toBe("green");
    expect(course.surfaceAt(0, -250)).toBe("fairway");
  });
  it("has smooth, finite heights and normals everywhere in the corridor", () => {
    for (let z = -470; z < 60; z += 13) for (let x = -160; x < 160; x += 17) {
      const h = course.heightAt(x, z);
      expect(Number.isFinite(h)).toBe(true);
      expect(Math.abs(h)).toBeLessThan(60);
      expect(course.normalAt(x, z).y).toBeGreaterThan(0.3);
    }
  });
  it("uses the lidar green surface with real slope", () => {
    const n = course.normalAt(course.pin.x, course.pin.z);
    const slopePct = (Math.hypot(n.x, n.z) / n.y) * 100;
    expect(slopePct).toBeGreaterThan(0.2); expect(slopePct).toBeLessThan(15);
    expect(course.trees.length).toBeGreaterThan(100);
  });
});

describe("ball flight", () => {
  it("calibrates club carries to the card on flat ground", () => {
    for (const c of CLUBS.filter((c) => c.id !== "P")) {
      const r = simulateShot(flatCourse, { x: 0, y: 0, z: 0 }, { club: c.id, power: 1, accuracy: 0, yaw: 0, wind: calm, lie: "fairway" }, { stopAtLanding: true });
      expect(Math.abs(r.carry / YD - c.carryYd)).toBeLessThan(2);
    }
  });
  it("a pure driver off the real Gold tee finds the fairway and rolls out", () => {
    const r = simulateShot(course, tee, { club: "D", power: 1, accuracy: 0, yaw: yawTo(tee, course.pin), wind: calm, lie: "tee" });
    expect(r.penalty).toBeNull();
    expect(r.carry / YD).toBeGreaterThan(255);
    expect(r.total).toBeGreaterThan(r.carry);
    expect(["fairway", "rough", "bunker"]).toContain(r.finalSurface); // the real fairway bunker sits in the landing zone
  });
  it("headwind knocks it down, tailwind carries further, crosswind drifts", () => {
    const base = { club: "7i" as const, power: 1, accuracy: 0, yaw: 0, lie: "fairway" as const };
    const o = { stopAtLanding: true };
    const still = simulateShot(flatCourse, { x: 0, y: 0, z: 0 }, { ...base, wind: calm }, o).carry;
    const head = simulateShot(flatCourse, { x: 0, y: 0, z: 0 }, { ...base, wind: { x: 0, z: 6 } }, o).carry;
    const tail = simulateShot(flatCourse, { x: 0, y: 0, z: 0 }, { ...base, wind: { x: 0, z: -6 } }, o).carry;
    const cross = simulateShot(flatCourse, { x: 0, y: 0, z: 0 }, { ...base, wind: { x: 6, z: 0 } }, o);
    expect(head).toBeLessThan(still - 5); expect(tail).toBeGreaterThan(still + 3);
    expect(cross.path.at(-1)!.x).toBeGreaterThan(3);
  });
  it("early contact fades/slices right, late contact draws/hooks left", () => {
    const go = (a: number) => simulateShot(flatCourse, { x: 0, y: 0, z: 0 }, { club: "D", power: 1, accuracy: a, yaw: 0, wind: calm, lie: "tee" }, { stopAtLanding: true }).path.at(-1)!.x;
    expect(go(0.3)).toBeGreaterThan(5); expect(go(-0.3)).toBeLessThan(-5); expect(Math.abs(go(0))).toBeLessThan(0.5);
    expect(go(1)).toBeGreaterThan(go(0.3) + 10);
  });
  it("rough stops the ball sooner than fairway; bunkers stop it dead", () => {
    const roll = (s: "fairway" | "rough" | "bunker") => {
      const c: CourseLike = { ...flatCourse, surfaceAt: () => s };
      return simulateShot(c, { x: 0, y: 0, z: 0 }, { club: "P", power: 1, accuracy: 0, yaw: 0, wind: calm, lie: s }).total;
    };
    expect(roll("rough")).toBeLessThan(roll("fairway") * 0.5);
    expect(roll("bunker")).toBeLessThan(2);
  });
});

describe("green and cup", () => {
  it("rolls true Stimp distance on a flat green", () => {
    const c: CourseLike = { ...flatCourse, surfaceAt: () => "green" };
    const r = simulateShot(c, { x: 0, y: 0, z: 0 }, { club: "P", power: 1.83 / club("P").speed, accuracy: 0, yaw: 0, wind: calm, lie: "green" });
    expect(r.total / 0.3048).toBeGreaterThan(10.3); expect(r.total / 0.3048).toBeLessThan(11.7);
    expect(stimpMu(11)).toBeCloseTo(0.0509, 3);
  });
  it("a putt breaks downhill on the real green", () => {
    const start = { x: course.pin.x + 6, y: 0, z: course.pin.z + 0.5 };
    start.y = course.heightAt(start.x, start.z);
    const yaw = yawTo(start, course.pin);
    const r = simulateShot(course, start, { club: "P", power: 0.25, accuracy: 0, yaw, wind: calm, lie: "green" }, { noCup: true });
    // ball drifts toward the fall line (the downhill side of the aim line)
    const dx = r.final.x - start.x, dz = r.final.z - start.z;
    const aim = { x: Math.sin(yaw), z: -Math.cos(yaw) };
    const side = { x: -aim.z, z: aim.x };
    const lateral = dx * side.x + dz * side.z;
    // average downhill direction along the roll
    let nx = 0, nz = 0;
    for (const q of r.path) { const n = course.normalAt(q.x, q.z); nx += n.x; nz += n.z; }
    const downhillSide = nx * side.x + nz * side.z;
    expect(Math.sign(lateral)).toBe(Math.sign(downhillSide));
  });
  it("captures a firm-enough putt and lips out a charged one", () => {
    const c: CourseLike = { ...flatCourse, surfaceAt: () => "green", pin: { x: 0, y: 0, z: -3 } };
    const good = simulateShot(c, { x: 0, y: 0, z: 0 }, { club: "P", power: 0.4, accuracy: 0, yaw: 0, wind: calm, lie: "green" });
    expect(good.holed).toBe(true);
    const charged = simulateShot(c, { x: CUP_R * 0.85, y: 0, z: 0 }, { club: "P", power: 1, accuracy: 0, yaw: 0, wind: calm, lie: "green" });
    expect(charged.holed).toBe(false); // a 5 m/s putt just skips across the cup
    const edge = simulateShot(c, { x: CUP_R * 0.85, y: 0, z: 0 }, { club: "P", power: 0.5, accuracy: 0, yaw: 0, wind: calm, lie: "green" });
    expect(edge.holed).toBe(false);
    expect(edge.events.some((e) => e.type === "lipout")).toBe(true);
    const short = simulateShot(c, { x: 0, y: 0, z: 0 }, { club: "P", power: 0.15, accuracy: 0, yaw: 0, wind: calm, lie: "green" });
    expect(short.holed).toBe(false);
  });
  it("recommended putter power holes a straight flat putt", () => {
    const c: CourseLike = { ...flatCourse, surfaceAt: () => "green", pin: { x: 0, y: 0, z: -8 } };
    const p = recommendPower(c, { x: 0, y: 0, z: 0 }, "P", 0, "green");
    const r = simulateShot(c, { x: 0, y: 0, z: 0 }, { club: "P", power: p, accuracy: 0, yaw: 0, wind: calm, lie: "green" });
    expect(r.holed).toBe(true);
  });
});

describe("club auto-selection", () => {
  it("picks the right stick", () => {
    expect(autoSelectClub(372 * YD, "tee", -16)).toBe("D");
    expect(autoSelectClub(150 * YD, "fairway")).toBe("9i");
    expect(autoSelectClub(185 * YD, "fairway")).toBe("6i");
    expect(autoSelectClub(245 * YD, "fairway")).toBe("3W");
    expect(autoSelectClub(40 * YD, "rough")).toBe("LW");
    expect(autoSelectClub(20, "bunker")).toBe("SW");
    expect(autoSelectClub(9, "green")).toBe("P");
    expect(autoSelectClub(8, "fringe")).toBe("P");
    expect(autoSelectClub(160 * YD, "fairway", -15)).toBe("9i"); // downhill plays shorter
  });
});
