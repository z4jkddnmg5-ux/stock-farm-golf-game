import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { FORBIDDEN, SPECIES, Walker, WILD_HOLES, bodyPose, cartDistance, clearOf, elkPath, elkSpotInView, footTargets, greenDistance, grizzlyPath, headYawTo, lensHalf, mooseSpot, ndcX, teeCam } from "../src/wildlife";

const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../public/" + p, import.meta.url), "utf8")) as T;
const manifest = load<{ holes: { hole: number; par: number; data: string }[]; shared: string }>("course-manifest.json");
const shared = new SharedTerrain(load<SharedData>(manifest.shared));
const hole = (n: number) => new Course(load<HoleData>(manifest.holes[n - 1]!.data), shared);
const c15 = hole(15), c17 = hole(17), c11 = hole(11);
const ASPECTS = { desktop: 1280 / 720, phone: 390 / 844 };

describe("wildlife holes", () => {
  it("grizzly on a par 4 fairway (15), moose by the par-3 17th tee, elk round the 11th green; never hole 8 (eagles)", () => {
    expect(WILD_HOLES).toEqual({ grizzly: 15, moose: 17, elk: 11 });
    expect(c15.data.par).toBeGreaterThanOrEqual(4);
    expect(Object.values(WILD_HOLES)).not.toContain(8);
  });
});

describe("hole 15 grizzly", () => {
  const path = grizzlyPath();
  it("the whole loop (and the bear's footprint) stays off cart paths, bunkers, water, greens and tees", () => {
    for (let s = 0; s < path.len; s += 0.5) { const p = path.at(s); expect(clearOf(c15, p.x, p.z, SPECIES.grizzly.radius), "s=" + s).toBe(true); }
  });
  it("it really walks across the fairway (both directions), with gentle turns", () => {
    let fw = 0, n = 0; for (let s = 0; s < path.len; s += 1) { n++; if (c15.surfaceAt(path.at(s).x, path.at(s).z) === "fairway") fw++; }
    expect(fw / n).toBeGreaterThan(0.5);
    expect(path.minTurnRadius()).toBeGreaterThan(3);
    const xs = path.pts.map((p) => p.x); expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(40); // the full width of the fairway
  });
  it("feet are planted on the terrain and never slide while in stance", () => {
    const g = (x: number, z: number) => c15.heightAt(x, z), sp = SPECIES.grizzly;
    let prev = footTargets(path, 10, 0, sp, g);
    for (let s = 10.02; s < 40; s += 0.02) {
      const cur = footTargets(path, s, 0, sp, g);
      cur.forEach((f, i) => {
        const lg = sp.legs[i]!, ph = (s / sp.stride + lg.off) % 1, php = ((s - 0.02) / sp.stride + lg.off) % 1;
        if (ph < sp.duty && php < sp.duty && ph > php) { expect(Math.hypot(f.x - prev[i]!.x, f.z - prev[i]!.z)).toBeLessThan(1e-9); expect(Math.abs(f.y - g(f.x, f.z))).toBeLessThan(1e-9); }
        expect(f.y).toBeGreaterThanOrEqual(g(f.x, f.z) - 1e-9); // never under the ground
        expect(f.y - g(f.x, f.z)).toBeLessThanOrEqual(sp.lift + 1e-9);
      });
      prev = cur;
    }
  });
  it("the body follows the terrain, and the legs can always reach their feet", () => {
    const g = (x: number, z: number) => c15.heightAt(x, z), sp = SPECIES.grizzly;
    for (let s = 0; s < path.len; s += 0.7) {
      const b = bodyPose(path, s, sp, g);
      expect(Math.abs(b.y - g(b.x, b.z))).toBeLessThan(0.35);
      expect(Math.abs(b.pitch)).toBeLessThan(0.3);
      const c = Math.cos(b.yaw), sn = Math.sin(b.yaw);
      for (const [i, f] of footTargets(path, s, 0, sp, g).entries()) {
        const lg = sp.legs[i]!, hx = b.x + c * lg.fwd - sn * lg.side, hz = b.z + sn * lg.fwd + c * lg.side;
        const hy = b.y + (lg.front ? sp.shoulderH : sp.hipH) + Math.sin(b.pitch) * lg.fwd;
        const reach = Math.hypot(f.x - hx, f.y - hy, f.z - hz), [a1, a2] = lg.front ? sp.front : sp.hind;
        expect(reach).toBeLessThan((a1 + a2) * 1.04);
      }
    }
  });
  it("waits instead of walking at the golfer, then carries on", () => {
    const w = new Walker(path, SPECIES.grizzly, { keepAway: 16, walk: [1000, 1001], graze: [5, 6], seed: 3 }, 0);
    const ahead = path.at(18);
    for (let i = 0; i < 600; i++) w.update(1 / 30, { x: ahead.x, z: ahead.z });
    const p = path.at(w.s); expect(Math.hypot(p.x - ahead.x, p.z - ahead.z)).toBeGreaterThan(15);
    expect(w.activity).toBe("wait");
    for (let i = 0; i < 300; i++) w.update(1 / 30, null);
    expect(w.activity).toBe("walk"); expect(w.speed).toBeGreaterThan(0.5);
  });
});

describe("hole 11 elk", () => {
  const path = elkPath(c11);
  it("a full loop round the green, never on the putting surface (or within 3.5 m of it), off bunkers / cart path / tees", () => {
    let ang = 0, prev: number | null = null;
    const ring = c11.data.green.ring; const cu = ring.reduce((a, p) => a + p[0], 0) / ring.length, cv = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    for (let s = 0; s < path.len; s += 0.5) {
      const p = path.at(s);
      expect(greenDistance(c11, p.x, p.z), "s=" + s).toBeGreaterThan(3.5);
      expect(clearOf(c11, p.x, p.z, SPECIES.elk.radius), "s=" + s).toBe(true);
      const a = Math.atan2(-p.z - cv, p.x - cu);
      if (prev !== null) { let d = a - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; ang += d; }
      prev = a;
    }
    expect(Math.abs(ang)).toBeGreaterThan(Math.PI * 1.9); // it goes all the way round
    expect(path.len).toBeLessThan(260);
  });
  it("its feet never touch the green either", () => {
    const g = (x: number, z: number) => c11.heightAt(x, z);
    for (let s = 0; s < path.len; s += 0.1) for (const f of footTargets(path, s, 0, SPECIES.elk, g)) {
      expect(c11.onGreenRing(f.x, f.z)).toBe(false);
      expect(FORBIDDEN).not.toContain(c11.surfaceAt(f.x, f.z));
    }
  });
  it("for a putt it can be placed in the putting camera's view (off to one side, never by the golfer)", () => {
    const { h } = lensHalf(ASPECTS.phone);
    for (const [bx, bz] of [[c11.pin.x - 6, c11.pin.z + 4], [c11.pin.x + 5, c11.pin.z - 3], [c11.pin.x, c11.pin.z + 9]] as const) {
      const dx = c11.pin.x - bx, dz = c11.pin.z - bz, l = Math.hypot(dx, dz), dir = { x: dx / l, z: dz / l }, cam = { x: bx - dir.x * 3.9, z: bz - dir.z * 3.9 };
      const s = elkSpotInView(path, cam, dir, h, { x: bx, z: bz }, 7), p = path.at(s), n = ndcX(p, cam, dir, h);
      expect(Math.abs(n)).toBeLessThan(0.9); expect(Math.hypot(p.x - bx, p.z - bz)).toBeGreaterThan(8);
    }
  });
});

describe("hole 17 moose", () => {
  for (const [name, aspect] of Object.entries(ASPECTS)) {
    it(name + ": stands 25-45 m from the tee, off forbidden surfaces, in the address camera's right third", () => {
      const m = mooseSpot(c17, aspect)!; expect(m).not.toBeNull();
      const tee = c17.teePos("gold"), d = Math.hypot(m.x - tee.x, m.z - tee.z);
      expect(d).toBeGreaterThan(25); expect(d).toBeLessThan(45);
      expect(clearOf(c17, m.x, m.z, SPECIES.moose.radius)).toBe(true);
      expect(cartDistance(c17, m.x, m.z)).toBeGreaterThan(SPECIES.moose.radius);
      const { cam, dir } = teeCam(tee, c17.pin), { h } = lensHalf(aspect), n = ndcX(m, cam, dir, h);
      expect(n).toBeGreaterThan(1 / 3); expect(n).toBeLessThan(0.85);
      if (aspect < 1) expect(n).toBeLessThan(0.58); // clear of the phone HUD button column at the right edge
      // and still in the frame with the aim turned the full +-8 deg on a wide screen
      if (aspect > 1) for (const yy of [-8, 8]) { const a = (yy * Math.PI) / 180, d2 = { x: dir.x * Math.cos(a) - dir.z * Math.sin(a), z: dir.x * Math.sin(a) + dir.z * Math.cos(a) }; expect(Math.abs(ndcX(m, cam, d2, h))).toBeLessThan(0.95); }
    });
  }
  it("turns its head to follow the golfer (clamped to a real neck's reach)", () => {
    const m = mooseSpot(c17, ASPECTS.desktop)!, tee = c17.teePos("gold");
    const hy = headYawTo({ x: m.x, z: m.z, yaw: m.face }, tee);
    expect(Math.abs(hy)).toBeLessThanOrEqual(1.25); expect(Math.abs(hy)).toBeGreaterThan(0.6);
  });
});
