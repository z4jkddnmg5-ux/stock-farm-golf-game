import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain } from "../src/course";
import { YD, simulateShot, yawTo } from "../src/physics";
import {
  DRILLS, DRILL_IDS, FT, PIN_RINGS, PIN_SCENARIOS, RANGE_ZONES, RANGE_RINGS, SAND_SCENARIOS, PUTT_LADDER_FT, CLUTCH_FT, STORE_KEY, SHOT_CLOCK_S,
  ClutchPuttingRun, PinSeekerRun, SandGauntletRun, TargetRangeRun, betterMedal, crossPanel, drillWind, loadRack, longDriveMult, medalCount,
  medalFor, mulberry32, newRun, pinRing, rangeZoneHit, recordResult, streakMult, windCap, type StoreLike,
} from "../src/minicamp/engine";
import { approachPoint, bunkerSpot, pointAlong, puttSpot } from "../src/minicamp/placement";

class MemStore implements StoreLike { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } }
const shared = new SharedTerrain(JSON.parse(readFileSync("public/holes/course-shared.json", "utf8")));
const hole = (n: number) => new Course(JSON.parse(readFileSync("public/holes/hole-" + n + ".json", "utf8")), shared);

describe("medals", () => {
  it("every drill has strictly increasing Bronze < Silver < Gold thresholds", () => {
    for (const id of DRILL_IDS) { const m = DRILLS[id].medals; expect(m.bronze).toBeGreaterThan(0); expect(m.silver).toBeGreaterThan(m.bronze); expect(m.gold).toBeGreaterThan(m.silver); }
  });
  it("medalFor hits each threshold exactly", () => {
    for (const id of DRILL_IDS) {
      const m = DRILLS[id].medals;
      expect(medalFor(id, m.bronze - 1)).toBeNull();
      expect(medalFor(id, m.bronze)).toBe("bronze");
      expect(medalFor(id, m.silver - 1)).toBe("bronze");
      expect(medalFor(id, m.silver)).toBe("silver");
      expect(medalFor(id, m.gold - 1)).toBe("silver");
      expect(medalFor(id, m.gold)).toBe("gold");
      expect(medalFor(id, 0)).toBeNull();
    }
  });
  it("betterMedal keeps the higher one", () => {
    expect(betterMedal("bronze", "gold")).toBe("gold");
    expect(betterMedal("silver", null)).toBe("silver");
    expect(betterMedal(null, null)).toBeNull();
  });
});

describe("streak multipliers & wind", () => {
  it("1x, 2x at two in a row, capped at 3x", () => {
    expect([0, 1, 2, 3, 4, 9].map(streakMult)).toEqual([1, 1, 2, 3, 3, 3]);
  });
  it("seeded PRNG is deterministic", () => {
    const a = mulberry32(42), b = mulberry32(42);
    for (let i = 0; i < 20; i++) expect(a()).toBe(b());
  });
  it("wind shifts between shots and builds as the drill escalates", () => {
    const r = mulberry32(7);
    const winds = [0, 1, 2, 3, 4].map((i) => drillWind(r, i));
    winds.forEach((w, i) => {
      expect(w.mph).toBeLessThanOrEqual(Math.ceil(windCap(i)));
      expect(w.mph).toBeGreaterThanOrEqual(Math.floor(2 + i * 1.5));
      expect(w.deg).toBeGreaterThanOrEqual(0); expect(w.deg).toBeLessThan(360);
      expect(Math.hypot(w.x, w.z)).toBeCloseTo(w.mph * 0.44704, 6);
    });
    expect(new Set(winds.map((w) => w.deg)).size).toBeGreaterThan(1);
    // over many samples, late shots average windier than the first
    const avg = (i: number) => { const rr = mulberry32(99); let s = 0; for (let k = 0; k < 400; k++) s += drillWind(rr, i).mph; return s / 400; };
    expect(avg(4)).toBeGreaterThan(avg(0) + 6);
    expect(windCap(10)).toBe(20);
  });
});

describe("Pin Seeker", () => {
  it("ring radii are 5 / 12 / 20 / 30 ft and score 500 / 300 / 150 / 60", () => {
    expect(PIN_RINGS.map((r) => Math.round(r.r / FT))).toEqual([5, 12, 20, 30]);
    expect(pinRing(1.0)!.name).toBe("BULLSEYE");
    expect(pinRing(5 * FT)!.name).toBe("BULLSEYE");
    expect(pinRing(5 * FT + 0.01)!.name).toBe("INNER");
    expect(pinRing(15 * FT)!.name).toBe("MID");
    expect(pinRing(25 * FT)!.pts).toBe(60);
    expect(pinRing(31 * FT)).toBeNull();
  });
  it("uses five escalating real Stock Farm shots", () => {
    expect(PIN_SCENARIOS.map((s) => s.hole)).toEqual([7, 12, 3, 17, 18]);
    expect(PIN_SCENARIOS.length).toBe(5);
  });
  it("Inner-or-better shots build 2x then 3x; anything worse resets", () => {
    const r = new PinSeekerRun();
    const a = r.record({ distM: 1, holed: false, onGreen: true });
    expect([a.points, a.mult]).toEqual([500, 1]);
    expect(a.popups[0]!.text).toBe("+500 BULLSEYE!");
    const b = r.record({ distM: 3, holed: false, onGreen: true }); // inner, 2nd in a row
    expect([b.points, b.mult]).toEqual([600, 2]);
    expect(b.popups.some((p) => p.text === "2× STREAK!")).toBe(true);
    const c = r.record({ distM: 0, holed: true, onGreen: true }); // ace, 3rd in a row
    expect([c.points, c.mult]).toEqual([3000, 3]);
    const d = r.record({ distM: 5, holed: false, onGreen: true }); // mid ring: points but streak resets
    expect([d.points, d.mult]).toEqual([150, 1]);
    expect(r.streak).toBe(0);
    const e = r.record({ distM: 40, holed: false, onGreen: false });
    expect(e.points).toBe(0);
    expect(r.done).toBe(true);
    expect(r.total).toBe(500 + 600 + 3000 + 150);
    expect(r.bestStreak).toBe(3);
    expect(r.medal).toBe("gold");
    expect(() => r.record({ distM: 1, holed: false, onGreen: true })).toThrow();
  });
  it("on the green but outside the rings is worth 25", () => {
    const r = new PinSeekerRun();
    expect(r.record({ distM: 15, holed: false, onGreen: true }).points).toBe(25);
    expect(r.shotLabel).toBe("Shot 2 / 5");
  });
});

describe("Bitterroot Target Range", () => {
  const centers = RANGE_ZONES.map((_, i) => ({ x: 0, z: -200 - i * 40 }));
  it("finds the best ring among the tiered zones", () => {
    expect(rangeZoneHit({ x: 2, z: -280 }, centers)).toEqual({ zone: 2, ring: 0 });
    expect(rangeZoneHit({ x: 10, z: -240 }, centers)).toEqual({ zone: 1, ring: 1 });
    expect(rangeZoneHit({ x: 0, z: -219 }, centers)).toEqual({ zone: 0, ring: 2 }); // 19 m short of zone 2 is still the 215 zone's edge
    expect(rangeZoneHit({ x: 60, z: -240 }, centers)).toBeNull();
  });
  it("long-drive multiplier: 1x, 1.5x at 275, 2x at 300 yds", () => {
    expect([250, 274.9, 275, 299, 300, 330].map(longDriveMult)).toEqual([1, 1, 1.5, 1.5, 2, 2]);
  });
  it("crossPanel detects the flight passing through a gate / board rectangle", () => {
    const path = Array.from({ length: 101 }, (_, i) => ({ t: i * 0.05, x: 0.5, y: 20 * Math.sin((i / 100) * Math.PI), z: -i * 2.5 }));
    const gate = { x: 0, y: 14, z: -50, yaw: 0, halfW: 5, halfH: 4 };
    const t = crossPanel(path, gate);
    expect(t).toBeGreaterThan(0.95); expect(t).toBeLessThan(1.05);
    expect(crossPanel(path, { ...gate, y: 2 })).toBe(-1); // ball flies over
    expect(crossPanel(path, { ...gate, x: 8 })).toBe(-1); // off to the side
    expect(crossPanel(path, { ...gate, yaw: Math.PI })).toBe(-1); // facing backwards: must be crossed tee -> target
  });
  it("scores zones x ring multiplier + gates + boards, times the long-drive multiplier", () => {
    const r = new TargetRangeRun();
    const a = r.record({ zoneHit: { zone: 2, ring: 0 }, gates: 1, boards: 1, carryYd: 305, penalty: false });
    expect(a.points).toBe((350 * 3 + 150 + 400) * 2);
    expect(a.popups.map((p) => p.text)).toContain("+400 SMASH!");
    expect(a.popups.some((p) => p.text.startsWith("2× LONG DRIVE"))).toBe(true);
    const b = r.record({ zoneHit: { zone: 0, ring: 2 }, gates: 0, boards: 0, carryYd: 240, penalty: false });
    expect(b.points).toBe(100);
    const c = r.record({ zoneHit: null, gates: 0, boards: 0, carryYd: 310, penalty: false });
    expect(c.points).toBe(0); // no long-drive bonus on nothing
    const d = r.record({ zoneHit: { zone: 1, ring: 1 }, gates: 2, boards: 0, carryYd: 280, penalty: false });
    expect(d.points).toBe(Math.round((400 + 300) * 1.5));
    const e = r.record({ zoneHit: { zone: 2, ring: 0 }, gates: 2, boards: 2, carryYd: 320, penalty: true });
    expect(e.points).toBe(0);
    expect(r.done).toBe(true);
    expect(r.boardsSmashed).toBe(1);
    expect(r.longest).toBe(310);
    expect(r.total).toBe(3200 + 100 + 1050);
    expect(r.medal).toBe("silver");
  });
  it("ring multipliers are 3 / 2 / 1", () => { expect(RANGE_RINGS.map((r) => r.k)).toEqual([3, 2, 1]); });
});

describe("Sand & Flop Gauntlet", () => {
  it("five escalating real greenside bunkers", () => {
    expect(SAND_SCENARIOS.map((s) => s.rank)).toEqual([0, 1, 2, 3, 4]);
  });
  it("hole-out, stick-it, up-and-down and the save streak", () => {
    const r = new SandGauntletRun();
    const a = r.recordSand({ holed: true, distM: 0, onGreen: true });
    expect(a.points).toBe(1000); expect(r.awaitingPutt).toBe(false); expect(r.idx).toBe(1);
    const b = r.recordSand({ holed: false, distM: 1.2, onGreen: true }); // inside 5 ft, 2nd save in a row
    expect([b.points, b.mult]).toEqual([800, 2]); expect(r.awaitingPutt).toBe(true);
    expect(r.shotLabel).toContain("putt");
    expect(() => r.recordSand({ holed: false, distM: 1, onGreen: true })).toThrow();
    const bp = r.recordPutt({ holed: true });
    expect(bp.label).toBe("UP & DOWN!"); expect(bp.points).toBe(250 * 2);
    const c = r.recordSand({ holed: false, distM: 6, onGreen: true }); // long on the green: 100, no streak break
    expect(c.points).toBe(100);
    const cp = r.recordPutt({ holed: false });
    expect(cp.points).toBe(0); expect(r.streak).toBe(0);
    const d = r.recordSand({ holed: false, distM: 20, onGreen: false }); // still in the trap
    expect(d.points).toBe(0); expect(r.awaitingPutt).toBe(false);
    const e = r.recordSand({ holed: false, distM: 2.5, onGreen: true }); // inside 10 ft
    expect(e.points).toBe(250);
    r.recordPutt({ holed: true });
    expect(r.done).toBe(true);
    expect(r.saves).toBe(3);
    expect(r.total).toBe(1000 + 800 + 500 + 100 + 0 + 0 + 250 + 250);
    expect(() => r.recordPutt({ holed: true })).toThrow();
  });
});

describe("Stimp 11 Clutch Putting", () => {
  it("ladder 10 -> 28 ft then sudden-death clutch putts, 15 s clock", () => {
    expect(PUTT_LADDER_FT).toEqual([10, 14, 18, 22, 28]);
    expect(CLUTCH_FT.length).toBe(5);
    expect(SHOT_CLOCK_S).toBe(15);
    const r = new ClutchPuttingRun();
    expect(r.spec).toMatchObject({ ft: 10, clutch: false, downhill: false });
    const a = r.record({ holed: true, leaveM: 0, timeLeft: 10.4 });
    expect(a.points).toBe(200 + 50);
    const b = r.record({ holed: true, leaveM: 0, timeLeft: 9 }); // 14 ft, 2x
    expect(b.points).toBe(240 * 2 + 45);
    const c = r.record({ holed: false, leaveM: 0.5, timeLeft: 4 }); // good lag inside 3 ft
    expect([c.points, c.label]).toEqual([25, "GOOD LAG"]);
    expect(r.streak).toBe(0);
    expect(r.spec).toMatchObject({ ft: 22, downhill: true });
    const d = r.record({ holed: false, leaveM: 3, timeLeft: 0, timedOut: true });
    expect([d.points, d.label]).toEqual([0, "SHOT CLOCK!"]);
    r.record({ holed: true, leaveM: 0, timeLeft: 2 }); // 28 ft slider
    expect(r.inClutch).toBe(true);
    expect(r.shotLabel).toBe("Sudden Death · 12 ft");
    const e = r.record({ holed: true, leaveM: 0, timeLeft: 8 }); // clutch 12 ft, 2 in a row
    expect(e.points).toBe((250 + 120) * 2 + 40);
    expect(e.label).toBe("CLUTCH");
    r.record({ holed: false, leaveM: 0.4, timeLeft: 5 }); // sudden death miss ends it
    expect(r.done).toBe(true);
    expect(r.made).toBe(4);
  });
  it("making every putt runs all ten and ends", () => {
    const r = new ClutchPuttingRun();
    let n = 0;
    while (!r.done) { r.record({ holed: true, leaveM: 0, timeLeft: 10 }); n++; }
    expect(n).toBe(PUTT_LADDER_FT.length + CLUTCH_FT.length);
    expect(r.medal).toBe("gold");
  });
});

describe("personal bests & medal rack (localStorage)", () => {
  it("records, keeps the best, counts plays and medals", () => {
    const s = new MemStore();
    expect(loadRack(s)).toEqual({});
    const a = recordResult(s, "pin", 1500, new Date("2026-12-12T12:00:00Z"));
    expect(a.isNewBest).toBe(true); expect(a.medal).toBe("silver"); expect(a.prevBest).toBeNull();
    const b = recordResult(s, "pin", 900);
    expect(b.isNewBest).toBe(false); expect(b.best.score).toBe(1500); expect(b.best.plays).toBe(2); expect(b.medal).toBe("bronze");
    const c = recordResult(s, "pin", 3100);
    expect(c.isNewBest).toBe(true); expect(c.prevBest).toBe(1500); expect(c.best.medal).toBe("gold"); expect(c.best.plays).toBe(3);
    recordResult(s, "putt", 2100);
    const rack = loadRack(s);
    expect(rack.pin!.score).toBe(3100);
    expect(medalCount(rack)).toEqual({ gold: 1, silver: 1, bronze: 0 });
    expect(JSON.parse(s.getItem(STORE_KEY)!).pin.score).toBe(3100);
  });
  it("survives corrupt / missing storage", () => {
    const s = new MemStore(); s.setItem(STORE_KEY, "{not json");
    expect(loadRack(s)).toEqual({});
    expect(loadRack(null)).toEqual({});
    const bad = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
    expect(recordResult(bad, "sand", 700).medal).toBe("bronze");
    s.setItem(STORE_KEY, JSON.stringify({ range: { score: "x" }, sand: { score: 3000, medal: "bronze", plays: 2 } }));
    const r = loadRack(s);
    expect(r.range).toBeUndefined();
    expect(r.sand!.medal).toBe("gold"); // medal re-derived from the score
  });
  it("newRun builds each drill", () => {
    expect(DRILL_IDS.map((id) => newRun(id).id)).toEqual(DRILL_IDS);
  });
});

describe("drill placement on the real Stock Farm holes", () => {
  it("Pin Seeker approaches sit on short grass at the right distance", () => {
    for (const s of PIN_SCENARIOS.filter((x) => x.kind === "approach")) {
      const c = hole(s.hole);
      const p = approachPoint(c, s.yards * YD);
      const d = Math.hypot(p.x - c.pin.x, p.z - c.pin.z) / YD;
      expect(Math.abs(d - s.yards)).toBeLessThan(12);
      expect(["fairway", "rough"]).toContain(c.surfaceAt(p.x, p.z));
    }
  });
  it("every Sand scenario lands in a real greenside bunker within 30 m, escalating", () => {
    for (const s of SAND_SCENARIOS) {
      const c = hole(s.hole);
      const p = bunkerSpot(c, s.rank);
      expect(c.surfaceAt(p.x, p.z)).toBe("bunker");
      const d = Math.hypot(p.x - c.pin.x, p.z - c.pin.z);
      expect(d).toBeGreaterThan(5); expect(d).toBeLessThan(31);
    }
    const c3 = hole(3);
    const near = bunkerSpot(c3, 0), far = bunkerSpot(c3, 4);
    expect(Math.hypot(far.x - c3.pin.x, far.z - c3.pin.z)).toBeGreaterThanOrEqual(Math.hypot(near.x - c3.pin.x, near.z - c3.pin.z) - 0.5);
  });
  it("putts sit on the 18th green at the ladder distances; sliders are above the hole", () => {
    const c = hole(18), r = mulberry32(3);
    for (const ft of [...PUTT_LADDER_FT, ...CLUTCH_FT]) {
      const p = puttSpot(c, ft * FT, ft >= 22, r);
      expect(c.surfaceAt(p.x, p.z)).toBe("green");
      expect(Math.abs(Math.hypot(p.x - c.pin.x, p.z - c.pin.z) / FT - ft)).toBeLessThan(0.5);
    }
    const down = puttSpot(c, 28 * FT, true, mulberry32(1)), up = puttSpot(c, 28 * FT, false, mulberry32(1));
    expect(down.y).toBeGreaterThan(up.y);
    expect(down.y).toBeGreaterThan(c.pin.y);
  });
  it("Target Range zones run down the 18th fairway and a pure drive threads the line", () => {
    const c = hole(18), tee = c.teePos("gold");
    const zs = RANGE_ZONES.map((z) => pointAlong(c, tee, z.yd * YD));
    zs.forEach((z, i) => expect(Math.abs(Math.hypot(z.x - tee.x, z.z - tee.z) / YD - RANGE_ZONES[i]!.yd)).toBeLessThan(1));
    expect(zs[2]!.y).toBeLessThan(tee.y); // elevated tee vista: the fairway sits below
    const yaw = yawTo(tee, zs[1]!);
    const ref = simulateShot(c, tee, { club: "D", power: 1, accuracy: 0, yaw, wind: { x: 0, z: 0 }, lie: "tee" }, { stopAtLanding: true, noTrees: true, noCup: true });
    const land = ref.path[ref.path.length - 1]!;
    const carry = Math.hypot(land.x - tee.x, land.z - tee.z) / YD;
    expect(carry).toBeGreaterThan(230);
    const mid = ref.path[Math.floor(ref.path.length * 0.5)]!;
    expect(crossPanel(ref.path, { x: mid.x, y: mid.y, z: mid.z, yaw, halfW: 6, halfH: 4.5 })).toBeGreaterThan(0);
  });
});
