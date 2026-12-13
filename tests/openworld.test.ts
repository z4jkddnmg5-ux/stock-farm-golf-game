import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  Heightfield, Terrain, RoadCorridor, i16FromBuffer, buildZones, zoneAt, inZone, buildSpawns, parkedVehicles, buildGroundIndex, pointInPoly, headingOf, MI,
  type WorldData, type GroundIndex,
} from "../src/openworld/data";
import { SPECS, Vehicle, Walker, nearestVehicle, ENTER_RADIUS, type GroundProbe } from "../src/openworld/vehicle";
import { hitRangeBall, TennisScore, TennisRally, RANGE_CLUBS, type RangeTarget } from "../src/openworld/minigames";
import { interiorWalkable, interiorZone, DRINKS } from "../src/openworld/interior";
import { YD } from "../src/physics";

const dir = resolve(__dirname, "../public/openworld");
let d: WorldData, terrain: Terrain, road: RoadCorridor, ground: GroundIndex, probe: GroundProbe;
const buf = (f: string) => { const b = readFileSync(resolve(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
beforeAll(() => {
  d = JSON.parse(readFileSync(resolve(dir, "world.json"), "utf8")) as WorldData;
  terrain = new Terrain(new Heightfield(d.assets.propertyDem, i16FromBuffer(buf("property-dem-2m.i16"))), new Heightfield(d.assets.corridorDem, i16FromBuffer(buf("corridor-dem-4m.i16"))));
  road = new RoadCorridor(d.road);
  ground = buildGroundIndex(d, road);
  probe = { height: (e, n) => terrain.heightAt(e, n), ground: (e, n) => ground.classify(e, n) };
});

describe("open-world data loader (real OSM / 3DEP / NAIP)", () => {
  it("ships all 18 holes, every amenity and the lidar tree list", () => {
    expect(d.holes.map((h) => h.n)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    for (const h of d.holes) { expect(h.tees.length).toBeGreaterThan(0); expect(h.green.length).toBeGreaterThan(5); }
    expect(d.trees.length).toBeGreaterThan(10000);
    expect(d.clubhouse.buildings.length).toBe(3);
    expect(d.tennis.filter((t) => t.len > 30).length).toBe(2);
    expect(d.cartPaths.length).toBe(52);
    expect(d.range.targetBunkers.length).toBe(5);
    expect(d.range.shed.h).toBeCloseTo(4.5, 1);
  });
  it("decodes both DEMs at their stated sizes", () => {
    expect(terrain.property.h.length).toBe(668 * 687);
    expect(terrain.corridor.h.length).toBe(610 * 420);
    expect(() => new Heightfield({ cols: 3, rows: 3, e0: 0, n0: 0, step: 1 }, new Int16Array(4))).toThrow();
  });
  it("heights match the surveyed ground at landmarks (within 1.5 m)", () => {
    expect(terrain.heightAt(d.clubhouse.door[0], d.clubhouse.door[1])).toBeCloseTo(d.clubhouse.doorY, 0);
    expect(Math.abs(terrain.heightAt(d.range.north.c[0], d.range.north.c[1]) - d.range.north.y)).toBeLessThan(1.5);
    expect(Math.abs(terrain.heightAt(d.range.south.c[0], d.range.south.c[1]) - d.range.south.y)).toBeLessThan(1.5);
    expect(Math.abs(terrain.heightAt(d.road.entrance.EN[0], d.road.entrance.EN[1]) - d.road.entrance.y)).toBeLessThan(1.5);
    for (const h of d.holes) expect(Math.abs(terrain.heightAt(h.teeEN[0], h.teeEN[1]) - h.zTee)).toBeLessThan(1.5);
  });
  it("blends property into corridor DEM without a seam step", () => {
    const e = terrain.property.eMin + 0.5; // the west edge of the property raster
    for (const n of [100, 400, 800]) {
      const a = terrain.heightAt(e - 1, n), b = terrain.heightAt(e + 1, n);
      expect(Math.abs(a - b)).toBeLessThan(1.0);
    }
  });
});

describe("Stock Farm Rd corridor", () => {
  it("is the 3.03 mi (4.88 km) entrance-to-parking drive", () => {
    expect(road.length).toBeGreaterThan(4870); expect(road.length).toBeLessThan(4895);
    expect(road.lengthMi).toBeCloseTo(3.03, 1);
    expect(MI).toBeCloseTo(1609.344, 3);
  });
  it("starts north from Tammany Trail and turns right (east) at 0.44 mi", () => {
    expect(Math.abs(((road.pointAt(100).heading - 347.8 + 540) % 360) - 180)).toBeLessThan(15);
    const turn = road.turns(60).find((t) => Math.abs(t.along - d.road.junction.along) < 60);
    expect(turn).toBeTruthy();
    expect(turn!.delta).toBeGreaterThan(60); // right turn
    const after = road.pointAt(d.road.junction.along + 60).heading;
    expect(after).toBeGreaterThan(60); expect(after).toBeLessThan(130);
    expect(d.road.junction.along / MI).toBeCloseTo(0.44, 2);
  });
  it("crosses the District Canal bridge and ends in the clubhouse parking lot", () => {
    const b = road.project(d.road.bridge.EN[0], d.road.bridge.EN[1]);
    expect(b.dist).toBeLessThan(5); expect(Math.abs(b.along - 1695)).toBeLessThan(30);
    const end = road.pointAt(road.length);
    expect(Math.hypot(end.e - d.road.arrival[0], end.n - d.road.arrival[1])).toBeLessThan(1);
    const nearLot = Math.min(...d.parking.poly.map(([e, n]) => Math.hypot(e - end.e, n - end.n)));
    expect(nearLot).toBeLessThan(40);
  });
  it("tags surfaces and widths from OSM + NAIP", () => {
    expect(road.surfaceAt(100)).toBe("gravel");
    expect(road.widthAt(100)).toBe(5.5);
    expect(road.widthAt(2000)).toBe(7);
    expect(road.widthAt(road.length - 20)).toBe(6);
    const p = road.pointAt(1200);
    expect(road.onRoad(p.e, p.n)).toBe(true);
    expect(road.onRoad(p.e + 40, p.n + 40)).toBe(false);
    expect(ground.classify(p.e, p.n)).toMatch(/road|gravel/);
  });
  it("is drivable end to end: an autopilot pickup reaches the parking lot", () => {
    const s = road.pointAt(6);
    const v = new Vehicle("t", SPECS.truck, s.e, s.n, s.heading, probe);
    let t = 0, maxAlong = 0;
    const dt = 1 / 30;
    while (t < 600) {
      const pr = road.project(v.e, v.n);
      maxAlong = Math.max(maxAlong, pr.along);
      if (pr.along > road.length - 8) break;
      const look = road.pointAt(pr.along + Math.max(8, Math.abs(v.speed) * 1.2));
      let err = headingOf(look.e - v.e, look.n - v.n) - v.heading; err = ((err + 540) % 360) - 180;
      const corner = Math.abs(err) > 25;
      v.step({ throttle: corner && v.speed > 9 ? 0 : 1, brake: corner && v.speed > 11 ? 0.6 : 0, steer: Math.max(-1, Math.min(1, err / 18)) }, dt, probe);
      expect(Number.isFinite(v.y)).toBe(true);
      t += dt;
    }
    expect(maxAlong).toBeGreaterThan(road.length - 10);
    expect(t).toBeLessThan(600);
  });
});

describe("zones and walk-up triggers", () => {
  let zones: ReturnType<typeof buildZones>;
  beforeAll(() => { zones = buildZones(d); });
  it("walking onto any hole's Gold tee prompts Play Hole N", () => {
    for (const h of d.holes) {
      const z = zoneAt(zones, h.teeEN[0], h.teeEN[1]);
      expect(z?.kind).toBe("tee");
      expect(z?.hole).toBe(h.n);
      expect(z?.prompt).toMatch(new RegExp("^Play Hole " + h.n));
    }
  });
  it("every mapped tee pad is a trigger with a 3 m apron", () => {
    const h1 = d.holes[0]!;
    for (const t of h1.tees) expect(zoneAt(zones, t.c[0], t.c[1])?.hole).toBe(1);
    const z = zones.find((x) => x.id === "tee-1-" + h1.tees[0]!.id)!;
    const [e, n] = z.poly![0]!;
    const c = z.c, dx = e - c[0], dn = n - c[1], L = Math.hypot(dx, dn);
    expect(inZone(z, e + (dx / L) * 2.5, n + (dn / L) * 2.5)).toBe(true);
    expect(inZone(z, e + (dx / L) * 6, n + (dn / L) * 6)).toBe(false);
  });
  it("range, tennis, pool, spa and clubhouse door triggers", () => {
    expect(zoneAt(zones, d.range.north.strips[1]!.c[0], d.range.north.strips[1]!.c[1])?.kind).toBe("range");
    expect(zoneAt(zones, d.range.south.c[0], d.range.south.c[1])?.kind).toBe("range");
    expect(zoneAt(zones, d.tennis[0]!.c[0], d.tennis[0]!.c[1])?.kind).toBe("tennis");
    expect(zoneAt(zones, d.tennis[1]!.c[0], d.tennis[1]!.c[1])?.kind).toBe("tennis");
    expect(zoneAt(zones, d.pool.main.c[0], d.pool.main.c[1])?.kind).toBe("pool");
    expect(zoneAt(zones, d.pool.spa.c[0], d.pool.spa.c[1])?.kind).toBe("spa");
    expect(zoneAt(zones, d.clubhouse.door[0], d.clubhouse.door[1] + 1)?.prompt).toBe("Enter Clubhouse");
    expect(zoneAt(zones, d.road.entrance.EN[0], d.road.entrance.EN[1])).toBeNull();
  });
  it("spawn picker covers entrance, parking, clubhouse interior, range, tennis, pool and all 18 tees", () => {
    const s = buildSpawns(d, road), ids = s.map((x) => x.id);
    for (const id of ["entrance", "parking", "interior", "range", "tennis", "pool"]) expect(ids).toContain(id);
    for (let n = 1; n <= 18; n++) expect(ids).toContain("tee-" + n);
    expect(s.find((x) => x.id === "entrance")!.mode).toBe("truck");
    expect(s.find((x) => x.id === "interior")!.mode).toBe("interior");
    const pk = s.find((x) => x.id === "parking")!;
    expect(road.project(pk.e, pk.n).dist).toBeLessThan(2);
  });
  it("vehicles are parked at the entrance, clubhouse parking, clubhouse staging, first tee and range", () => {
    const p = parkedVehicles(d, road), ids = p.map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(["truck-entrance", "truck-parking", "cart-parking", "cart-clubhouse", "cart-tee1", "cart-range"]));
    const ent = p.find((x) => x.id === "truck-entrance")!;
    expect(Math.hypot(ent.e - d.road.entrance.EN[0], ent.n - d.road.entrance.EN[1])).toBeLessThan(10);
    expect(pointInPoly(d.parking.poly, p.find((x) => x.id === "cart-parking")!.e, p.find((x) => x.id === "cart-parking")!.n)).toBe(true);
  });
});

describe("vehicle physics + hop-in / hop-out", () => {
  const flat = (g: "road" | "turf" | "green" | "gravel" = "road"): GroundProbe => ({ height: () => 10, ground: () => g });
  const run = (v: Vehicle, s: number, inp: { throttle: number; brake: number; steer: number }, p: GroundProbe) => { for (let t = 0; t < s; t += 1 / 60) v.step(inp, 1 / 60, p); };
  it("truck tops out at 22 m/s on pavement, 12 on gravel, 8 on turf", () => {
    const a = new Vehicle("a", SPECS.truck, 0, 0, 0, flat()); run(a, 15, { throttle: 1, brake: 0, steer: 0 }, flat());
    expect(a.speed).toBeCloseTo(22, 0);
    const b = new Vehicle("b", SPECS.truck, 0, 0, 0, flat("gravel")); run(b, 15, { throttle: 1, brake: 0, steer: 0 }, flat("gravel"));
    expect(b.speed).toBeLessThanOrEqual(12.01);
    const c = new Vehicle("c", SPECS.truck, 0, 0, 0, flat("turf")); run(c, 15, { throttle: 1, brake: 0, steer: 0 }, flat("turf"));
    expect(c.speed).toBeLessThanOrEqual(8.01);
    expect(a.n).toBeGreaterThan(200); // heading 0 = north
  });
  it("accelerates at ~3 m/s2 and brakes at ~7 m/s2", () => {
    const v = new Vehicle("v", SPECS.truck, 0, 0, 0, flat()); run(v, 2, { throttle: 1, brake: 0, steer: 0 }, flat());
    expect(v.speed).toBeGreaterThan(5.5); expect(v.speed).toBeLessThan(6.5);
    const s0 = v.speed; run(v, 0.5, { throttle: 0, brake: 1, steer: 0 }, flat());
    expect(s0 - v.speed).toBeGreaterThan(3.2);
  });
  it("golf cart: 7 m/s on paths, 3.5 on turf, bumped to a crawl on greens", () => {
    const c = new Vehicle("c", SPECS.cart, 0, 0, 0, flat()); run(c, 10, { throttle: 1, brake: 0, steer: 0 }, flat());
    expect(c.speed).toBeCloseTo(7, 1);
    const t = new Vehicle("t", SPECS.cart, 0, 0, 0, flat("turf")); run(t, 10, { throttle: 1, brake: 0, steer: 0 }, flat("turf"));
    expect(t.speed).toBeLessThanOrEqual(3.51);
    run(t, 3, { throttle: 1, brake: 0, steer: 0 }, flat("green"));
    expect(t.speed).toBeLessThanOrEqual(1.3); expect(t.bumped).toBe(true);
  });
  it("steers right (clockwise heading) with speed-sensitive lock", () => {
    const v = new Vehicle("v", SPECS.truck, 0, 0, 0, flat()); run(v, 2, { throttle: 1, brake: 0, steer: 0 }, flat());
    const h0 = v.heading; run(v, 1, { throttle: 0.3, brake: 0, steer: 1 }, flat());
    expect(v.heading).toBeGreaterThan(h0 + 5);
    const slow = new Vehicle("s", SPECS.truck, 0, 0, 0, flat()); run(slow, 1, { throttle: 0, brake: 0, steer: 1 }, flat());
    expect(Math.abs(slow.steer)).toBeGreaterThan(30);
    const fast = new Vehicle("f", SPECS.truck, 0, 0, 0, flat()); run(fast, 10, { throttle: 1, brake: 0, steer: 0 }, flat()); run(fast, 1, { throttle: 1, brake: 0, steer: 1 }, flat());
    expect(Math.abs(fast.steer)).toBeLessThan(20);
  });
  it("suspension follows the real DEM: body height, pitch on a grade", () => {
    const slope: GroundProbe = { height: (_e, n) => n * 0.1, ground: () => "road" };
    const v = new Vehicle("v", SPECS.truck, 0, 50, 0, slope);
    expect(v.y).toBeCloseTo(5, 1);
    expect(v.pitch).toBeGreaterThan(0.08); // nose up climbing north
    run(v, 3, { throttle: 1, brake: 0, steer: 0 }, slope);
    expect(Math.abs(v.y - v.n * 0.1)).toBeLessThan(0.3);
    const real = road.pointAt(1200); const rv = new Vehicle("r", SPECS.truck, real.e, real.n, real.heading, probe);
    expect(Math.abs(rv.y - terrain.heightAt(real.e, real.n))).toBeLessThan(0.6);
  });
  it("hop in within 3 m, hop out beside the driver's door", () => {
    const v = new Vehicle("v", SPECS.truck, 0, 0, 90, flat());
    expect(ENTER_RADIUS).toBe(3);
    expect(v.canEnter(0, 3.5)).toBe(true); // beside the truck (east-facing, 2.1 m wide)
    expect(v.canEnter(0, 6)).toBe(false);
    expect(nearestVehicle([v], 0, 3.5)).toBe(v);
    v.occupied = true;
    expect(v.canEnter(0, 3.5)).toBe(false);
    const [e, n] = v.exitPoint();
    expect(n).toBeGreaterThan(1); expect(Math.abs(e)).toBeLessThan(0.01); // driver side = left of an east-facing truck = north
  });
});

describe("on-foot controller", () => {
  it("walks camera-relative and swims in the pool", () => {
    const w = new Walker(0, 0, 0);
    for (let i = 0; i < 60; i++) w.step({ fwd: 1, side: 0, sprint: false, walk: false, camHeading: 90 }, 1 / 60, () => 0);
    expect(w.e).toBeGreaterThan(1.5); expect(Math.abs(w.n)).toBeLessThan(0.5);
    expect(w.heading).toBeCloseTo(90, 0);
    const p = d.pool.main.c;
    const s = new Walker(p[0], p[1], 0);
    s.step({ fwd: 0, side: 0, sprint: false, walk: false, camHeading: 0 }, 1 / 60, () => 50.55 - 1.6, () => 50.55);
    expect(s.swimming).toBe(true); expect(s.y).toBeCloseTo(50.55 - 1.25, 2);
  });
  it("is stopped by building footprints", () => {
    const w = new Walker(0, 0, 0);
    for (let i = 0; i < 60; i++) w.step({ fwd: 1, side: 0, sprint: true, walk: false, camHeading: 0 }, 1 / 60, () => 0, undefined, (_e, n) => n > 1);
    expect(w.n).toBeLessThanOrEqual(1);
  });
});

describe("driving range", () => {
  const targets = (): RangeTarget[] => [...d.range.targetGreens.map((g, i) => ({ name: "G" + i, kind: "green" as const, c: g.c, r: 10 })), ...d.range.targetBunkers.map((b, i) => ({ name: "B" + i, kind: "bunker" as const, c: b.c, r: 6 }))];
  it("a pure driver carries its stock 265 yds down the 177.8 deg line", () => {
    const s = hitRangeBall("D", 1, 0, d.range.north.c, d.range.north.bearing, targets());
    expect(s.carryYd).toBe(265);
    expect(Math.abs(s.offlineM)).toBeLessThan(0.5);
    expect(s.landing[1]).toBeLessThan(d.range.north.c[1] - 230);
    expect(RANGE_CLUBS).toContain("PW");
  });
  it("scores a target green hit at its real distance", () => {
    const g = d.range.targetGreens[0]!, o = d.range.north.c;
    const dist = Math.hypot(g.c[0] - o[0], g.c[1] - o[1]) / YD;
    const bearing = headingOf(g.c[0] - o[0], g.c[1] - o[1]);
    // pick the power that carries a PW the green's distance
    const p = Math.pow(dist / 120, 1 / 1.1);
    const s = hitRangeBall("PW", p, 0, o, bearing, targets());
    expect(s.target?.kind).toBe("green");
    expect(s.label).toMatch(/target green/i);
  });
  it("mis-hits spray offline", () => {
    const s = hitRangeBall("7i", 1, 0.9, d.range.north.c, d.range.north.bearing, targets());
    expect(s.offlineM).toBeGreaterThan(5);
    expect(s.carryYd).toBeLessThan(165);
  });
});

describe("tennis", () => {
  it("scores 15-30-40, deuce, advantage, games and a set", () => {
    const s = new TennisScore(1);
    s.point(true); expect(s.label()).toBe("15 – 0");
    s.point(false); s.point(true); s.point(false); s.point(true); s.point(false);
    expect(s.label()).toBe("Deuce");
    s.point(true); expect(s.label()).toBe("Advantage You");
    s.point(true); expect(s.gamesYou).toBe(1); expect(s.setOver).toBe(true);
  });
  it("serve timing: swing at the top of the toss puts the ball in play", () => {
    const r = new TennisRally(() => 0.9);
    r.swing(); expect(r.phase).toBe("toss");
    r.update(0.55); expect(r.swing()).toBe("perfect");
    expect(r.phase).toBe("outgoing");
  });
  it("returns: a well-timed swing as the ball arrives keeps the rally going", () => {
    const r = new TennisRally(() => 0.99); // the pro always returns
    r.swing(); r.update(0.55); r.swing();
    for (let i = 0; i < 200 && r.phase !== "incoming"; i++) r.update(0.01);
    expect(r.phase).toBe("incoming");
    for (let i = 0; i < 400 && r.dur - r.t > 0.03; i++) r.update(0.01);
    expect(["perfect", "good"]).toContain(r.swing());
    expect(r.shots).toBe(2);
  });
  it("missing the ball loses the point", () => {
    const r = new TennisRally(() => 0.99);
    r.swing(); r.update(0.55); r.swing();
    for (let i = 0; i < 600; i++) r.update(0.01);
    expect(r.score.cpu).toBe(1);
  });
});

describe("clubhouse interior", () => {
  it("hallway + bar are walkable, the bar counter and banquettes are not", () => {
    expect(interiorWalkable(0, -5)).toBe(true);
    expect(interiorWalkable(0, -12)).toBe(true);
    expect(interiorWalkable(0, -15.2)).toBe(false);
    expect(interiorWalkable(3.5, -11)).toBe(false);
    expect(interiorWalkable(3.0, -5)).toBe(false);
  });
  it("zones: front door exit and the bar's Order a Drink moment", () => {
    expect(interiorZone(0, -0.8)).toBe("exit");
    expect(interiorZone(0, -14)).toBe("bar");
    expect(interiorZone(0, -6)).toBeNull();
    expect(DRINKS.length).toBeGreaterThanOrEqual(4);
  });
});
