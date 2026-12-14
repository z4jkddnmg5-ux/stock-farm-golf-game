import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { CUP_R, GREEN_STIMP, G, PUTT_MAX, SURF, flatCourse, recommendPower, simulateShot, yawTo, type CourseLike } from "../src/physics";
import { PuttDots } from "../src/putt-dots";
import {
  DOT_SPACING, FT, PREVIEW_DEFAULT, PREVIEW_FRACTION, PREVIEW_KEY, flatRollFt, loadPreviewMode, meterAtPower, meterScaleFt, nextPreviewMode,
  powerAtMeter, powerForFlatM, puttPreview, savePreviewMode, slopeRead, slopeText, stimpAt,
} from "../src/putting";

const shared = new SharedTerrain(JSON.parse(readFileSync(new URL("../public/holes/course-shared.json", import.meta.url), "utf8")) as SharedData);
const load = (h: number) => new Course(JSON.parse(readFileSync(new URL("../public/holes/hole-" + h + ".json", import.meta.url), "utf8")) as HoleData, shared);
const calm = { x: 0, z: 0 };
const flatGreen: CourseLike = { ...flatCourse, surfaceAt: () => "green", pin: { x: 0, y: 0, z: -4 } };
/** a plane that falls toward +x at the given grade (and rises toward -z by the second grade) */
function plane(fallX: number, riseAway: number, pin = { x: 0, y: 0, z: -4 }): CourseLike {
  const h = (x: number, z: number) => -fallX * x - riseAway * z;
  const n = (() => { const gx = -fallX, gz = -riseAway; const l = Math.hypot(gx, 1, gz); return { x: -gx / l, y: 1 / l, z: -gz / l }; })();
  return { heightAt: h, normalAt: () => n, surfaceAt: () => "green", inBounds: () => true, treesNear: () => [], pin: { ...pin, y: h(pin.x, pin.z) } };
}
const greens = [1, 7, 12].map(load);

describe("green speed", () => {
  it("is built for a Stimp 11 green", () => {
    expect(GREEN_STIMP).toBe(11);
    expect(stimpAt(flatGreen, 0, 0)).toBeGreaterThan(10.7);
    expect(stimpAt(flatGreen, 0, 0)).toBeLessThan(11.3);
  });
  it("rolls Stimp 11 on the green surface of three real greens (slope taken out, as a level Stimp test would be)", () => {
    // the lidar greens carry 2-5 % of real slope everywhere, so a USGA test on a truly level spot is not possible on them;
    // this keeps their real surface map (green vs fringe / cart / native) and removes only the tilt
    for (const c of greens) {
      const level: CourseLike = { heightAt: () => 0, normalAt: () => ({ x: 0, y: 1, z: 0 }), surfaceAt: (x, z) => c.surfaceAt(x, z), inBounds: (x, z) => c.inBounds(x, z), treesNear: () => [], pin: { x: 9999, y: 0, z: 9999 } };
      let tested = 0;
      for (let r = 2; r <= 8; r += 2) for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2, x = c.pin.x + Math.sin(a) * r, z = c.pin.z + Math.cos(a) * r;
        let ok = true;
        for (let d = -3.8; d <= 3.8; d += 0.6) { const px = x + Math.sin(0.7) * d, pz = z - Math.cos(0.7) * d; if (c.surfaceAt(px, pz) !== "green") ok = false; }
        if (!ok) continue;
        const st = stimpAt(level, x, z, 0.7);
        expect(st).toBeGreaterThan(10.7); expect(st).toBeLessThan(11.3);
        tested++;
      }
      expect(tested).toBeGreaterThan(3);
    }
  });
  it("decelerates steadily (constant rolling resistance) and stops", () => {
    const r = simulateShot(flatGreen, { x: 0, y: 0, z: 0 }, { club: "P", power: 0.35, accuracy: 0, yaw: 0, wind: calm, lie: "green" }, { noCup: true });
    const sp: number[] = [];
    for (let i = 5; i < r.path.length - 3; i++) { const a = r.path[i - 1]!, b = r.path[i]!; sp.push(Math.hypot(b.x - a.x, b.z - a.z) / (b.t - a.t)); }
    for (let i = 1; i < sp.length; i++) expect(sp[i]!).toBeLessThanOrEqual(sp[i - 1]! + 1e-3);
    const decel = (sp[0]! - sp[sp.length - 1]!) / (r.path[r.path.length - 4]!.t - r.path[5]!.t);
    expect(decel).toBeGreaterThan(0.45); expect(decel).toBeLessThan(0.55); // mu * g at Stimp 11 = 0.50 m/s^2
    expect(sp[sp.length - 1]!).toBeLessThan(0.25);
  });
  it("breaks late: sideways drift grows faster as the ball slows", () => {
    const c = plane(0.03, 0); // 3 % side slope falling to the right
    const r = simulateShot(c, { x: 0, y: 0, z: 0 }, { club: "P", power: powerForFlatM(8), accuracy: 0, yaw: 0, wind: calm, lie: "green" }, { noCup: true });
    const total = r.path[r.path.length - 1]!;
    // the first half of the forward distance carries less than a quarter of the break: it falls off late
    const half = r.path.find((q) => -q.z >= -total.z / 2)!;
    expect(half.x / total.x).toBeLessThan(0.3);
    expect(total.x).toBeGreaterThan(0.25);
  });
  it("a ball uphill needs more pace than a flat one, downhill less", () => {
    const up = plane(0, 0.03), dn = plane(0, -0.03); // -z is the line of play: riseAway > 0 means the ground rises toward -z (uphill)
    const need = (c: CourseLike) => recommendPower(c, { x: 0, y: 0, z: 0 }, "P", 0, "green");
    expect(need(up)).toBeGreaterThan(need(flatGreen));
    expect(need(dn)).toBeLessThan(need(flatGreen));
  });
});

describe("the cup", () => {
  const cupCourse: CourseLike = { ...flatGreen, pin: { x: 0, y: 0, z: -3 } };
  const putt = (offset: number, speedAtCup: number) => {
    // choose the launch speed so the ball arrives at the cup with speedAtCup
    const d = 3 - 0.3, v0 = Math.sqrt(speedAtCup * speedAtCup + 2 * SURF.green.mu * G * d);
    return simulateShot(cupCourse, { x: offset, y: 0, z: -0.3 }, { club: "P", power: v0 / PUTT_MAX, accuracy: 0, yaw: 0, wind: calm, lie: "green" });
  };
  it("drops a putt hit up to ~1.5 m/s over the middle and skips a firm one", () => {
    expect(putt(0, 0.4).holed).toBe(true);
    expect(putt(0, 1.4).holed).toBe(true);
    expect(putt(0, 2.2).holed).toBe(false);
  });
  it("an edge putt only drops when it is nearly dead", () => {
    expect(putt(CUP_R * 0.9, 0.2).holed).toBe(true);
    expect(putt(CUP_R * 0.9, 1.2).holed).toBe(false);
    expect(putt(CUP_R * 0.9, 1.2).events.some((e) => e.type === "lipout")).toBe(true);
  });
  it("a lip-out bends the ball round toward the cup, deterministically", () => {
    const a = putt(CUP_R * 0.8, 1.0), b = putt(CUP_R * 0.8, 1.0);
    expect(a.holed).toBe(false);
    expect(a.final).toEqual(b.final);
    const f = a.final; // missed on the +x side of the cup: it is pulled back toward x = 0 relative to a straight skip
    expect(f.x).toBeLessThan(CUP_R * 0.8);
    const left = putt(-CUP_R * 0.8, 1.0).final;
    expect(left.x).toBeGreaterThan(-CUP_R * 0.8);
  });
  it("the ball drops into the cup over ~0.1 s, ending below the lip at the cup centre", () => {
    const r = putt(0, 0.6);
    const ev = r.events.find((e) => e.type === "cup")!;
    expect(ev.v).toBeGreaterThan(0.3);
    const tail = r.path.filter((q) => q.t >= ev.t);
    expect(tail.length).toBeGreaterThan(4);
    for (let i = 1; i < tail.length; i++) { expect(tail[i]!.t).toBeGreaterThanOrEqual(tail[i - 1]!.t); expect(tail[i]!.y).toBeLessThanOrEqual(tail[i - 1]!.y + 1e-9); }
    const last = r.path[r.path.length - 1]!;
    expect(last.x).toBeCloseTo(0, 3); expect(last.z).toBeCloseTo(-3, 3); expect(last.y).toBeLessThan(-0.05);
    expect(last.t - ev.t).toBeGreaterThan(0.05); expect(last.t - ev.t).toBeLessThan(0.25);
  });
});

describe("putt meter in feet", () => {
  it("is linear in feet and round-trips", () => {
    for (const scale of [25, 40, 100]) for (const v of [0.1, 0.37, 0.8, 1]) {
      const p = powerAtMeter(v, scale);
      expect(flatRollFt(p)).toBeCloseTo(v * scale, 3);
      expect(meterAtPower(p, scale)).toBeCloseTo(v, 6);
    }
  });
  it("gives short putts a fine scale and long lag putts a long one, in 5 ft steps", () => {
    const need = (ft: number) => powerForFlatM(ft * FT);
    expect(meterScaleFt(need(4))).toBe(10);
    expect(meterScaleFt(need(8))).toBe(15);
    expect(meterScaleFt(need(15))).toBe(25);
    expect(meterScaleFt(need(30))).toBe(50);
    expect(meterScaleFt(need(90))).toBe(100);
    expect(meterScaleFt(need(30)) % 5).toBe(0);
  });
  it("the caddie's pace sits mid-bar so there is room to hit it firmer or softer", () => {
    for (const ft of [4, 6, 12, 20, 35, 55]) {
      const p = powerForFlatM(ft * FT);
      const f = meterAtPower(p, meterScaleFt(p));
      expect(f).toBeGreaterThan(0.35); expect(f).toBeLessThanOrEqual(0.64);
    }
  });
  it("a foot of pace is at least 4 % of the bar for any putt up to 15 ft", () => {
    for (const ft of [3, 6, 10, 15]) expect(1 / meterScaleFt(powerForFlatM(ft * FT))).toBeGreaterThanOrEqual(0.04);
  });
});

describe("slope readout", () => {
  it("reads uphill / downhill and which way the putt falls", () => {
    const from = { x: 0, y: 0, z: 0 };
    const s = slopeRead(plane(0.02, 0.03), from, { x: 0, y: 0, z: -5 }); // cup is toward -z
    expect(s.alongPct).toBeCloseTo(3, 0); expect(s.along).toBe("uphill");
    expect(s.crossPct).toBeCloseTo(2, 0); expect(s.cross).toBe("right");
    const t = slopeText(s);
    expect(t.along).toContain("uphill"); expect(t.cross).toContain("right");
    const d = slopeRead(plane(-0.02, -0.025), from, { x: 0, y: 0, z: -5 });
    expect(d.along).toBe("downhill"); expect(d.cross).toBe("left");
    expect(slopeRead(plane(0.001, 0), from, { x: 0, y: 0, z: -5 }).along).toBe("flat");
  });
});

describe("break-read setting", () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };
  it("defaults to Partial, persists in localStorage under sf-putt-preview, ignores junk", () => {
    const s = mem();
    expect(loadPreviewMode(s)).toBe(PREVIEW_DEFAULT); expect(PREVIEW_DEFAULT).toBe("partial");
    savePreviewMode("full", s); expect(s.m.get(PREVIEW_KEY)).toBe("full"); expect(loadPreviewMode(s)).toBe("full");
    savePreviewMode("off", s); expect(loadPreviewMode(s)).toBe("off");
    s.m.set(PREVIEW_KEY, "bogus"); expect(loadPreviewMode(s)).toBe("partial");
    expect(loadPreviewMode(null)).toBe("partial");
  });
  it("cycles Full -> Partial -> Off", () => {
    expect(nextPreviewMode("full")).toBe("partial"); expect(nextPreviewMode("partial")).toBe("off"); expect(nextPreviewMode("off")).toBe("full");
  });
});

describe("dotted break read matches the roll", () => {
  /** break putts on three real lidar greens, 4-7 m out */
  const cases: { c: Course; ball: { x: number; y: number; z: number } }[] = [];
  for (const c of greens) for (const [r, a] of [[4.5, 0.4], [6, 2.2], [5, 4.1], [6.5, 5.3]] as const) {
    const x = c.pin.x + Math.sin(a) * r, z = c.pin.z + Math.cos(a) * r;
    if (c.surfaceAt(x, z) === "green" && c.onGreenRing(x, z)) cases.push({ c, ball: { x, y: c.heightAt(x, z), z } });
  }
  const dist2 = (px: number, pz: number, a: { x: number; z: number }, b: { x: number; z: number }) => {
    const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / l2));
    return Math.hypot(px - a.x - dx * t, pz - a.z - dz * t);
  };
  const toPath = (path: { x: number; z: number }[], x: number, z: number) => { let m = Infinity; for (let i = 1; i < path.length; i++) m = Math.min(m, dist2(x, z, path[i - 1]!, path[i]!)); return m; };
  it("has real break cases to test", () => { expect(cases.length).toBeGreaterThanOrEqual(6); });
  it("every dot lies on the roll the ball takes at that pace (< 1 cm), and Full/Partial/Off show 100 % / 65 % / none of it", () => {
    for (const { c, ball } of cases) {
      const yaw = yawTo(ball, c.pin), pw = recommendPower(c, ball, "P", yaw, "green");
      const real = simulateShot(c, ball, { club: "P", power: pw, accuracy: 0, yaw, wind: calm, lie: "green" }, { seed: 123 });
      const full = puttPreview(c, ball, yaw, pw, "full"), part = puttPreview(c, ball, yaw, pw, "partial"), off = puttPreview(c, ball, yaw, pw, "off");
      expect(full.holed).toBe(real.holed);
      expect(off.dots.length).toBe(0);
      for (const d of full.dots) expect(toPath(real.path, d.x, d.z)).toBeLessThan(0.01);
      expect(part.shownM).toBeCloseTo(full.rollM * PREVIEW_FRACTION.partial, 6);
      expect(part.dots.length).toBeLessThanOrEqual(full.dots.length);
      expect(part.dots.length).toBeGreaterThan(full.dots.length * 0.5 - 2);
      expect(part.dots.length).toBeLessThan(full.dots.length * 0.75 + 2);
      // dots are on the lidar surface and spaced like a dotted line
      for (let i = 0; i < full.dots.length; i++) {
        expect(full.dots[i]!.y).toBeCloseTo(c.heightAt(full.dots[i]!.x, full.dots[i]!.z), 6);
        if (i) expect(Math.hypot(full.dots[i]!.x - full.dots[i - 1]!.x, full.dots[i]!.z - full.dots[i - 1]!.z)).toBeLessThanOrEqual(DOT_SPACING + 1e-6);
      }
    }
  });
  it("the same pace always gives the same roll (no random lip-outs): the preview IS the shot", () => {
    for (const { c, ball } of cases) {
      const yaw = yawTo(ball, c.pin), pw = recommendPower(c, ball, "P", yaw, "green");
      const a = simulateShot(c, ball, { club: "P", power: pw, accuracy: 0, yaw, wind: calm, lie: "green" }, { seed: 1 });
      const b = simulateShot(c, ball, { club: "P", power: pw, accuracy: 0, yaw, wind: calm, lie: "green" }, { seed: 99999 });
      expect(a.path.length).toBe(b.path.length);
      for (let i = 0; i < a.path.length; i++) { expect(a.path[i]!.x).toBe(b.path[i]!.x); expect(a.path[i]!.z).toBe(b.path[i]!.z); }
    }
  });
  it("the dotted line stays within a few cm of the actual roll for a 1 ft/2 % pace error over the part Partial shows", () => {
    let worst = 0;
    for (const { c, ball } of cases) {
      const yaw = yawTo(ball, c.pin), pw = recommendPower(c, ball, "P", yaw, "green");
      const part = puttPreview(c, ball, yaw, pw, "partial");
      const real = simulateShot(c, ball, { club: "P", power: pw * 1.02, accuracy: 0, yaw, wind: calm, lie: "green" }, { seed: 5 });
      for (const d of part.dots) worst = Math.max(worst, toPath(real.path, d.x, d.z));
    }
    expect(worst).toBeLessThan(0.05);
  });
});

describe("dots are drawn flat on the green", () => {
  it("each dot lies in the surface plane (normal from the lidar), a hair above it, nothing else drawn", () => {
    const sf = plane(0.03, 0.02);
    const scene = new THREE.Scene();
    const dots = new PuttDots(scene, () => sf);
    const pts = [0, 1, 2, 3, 4].map((i) => ({ x: 0.2 * i, y: sf.heightAt(0.2 * i, -i * 0.3), z: -i * 0.3 }));
    dots.set(pts, false);
    expect(dots.count).toBe(5); expect(dots.visible).toBe(true);
    const cam = new THREE.PerspectiveCamera(50, 16 / 9); cam.position.set(0, 1.1, 2); dots.update(0.016, cam);
    const light = dots.group.children[1] as THREE.InstancedMesh;
    expect(light.count).toBe(5);
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (let i = 0; i < 5; i++) {
      light.getMatrixAt(i, m); m.decompose(p, q, s);
      const n = sf.normalAt(pts[i]!.x, pts[i]!.z), nv = new THREE.Vector3(n.x, n.y, n.z).normalize();
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      expect(up.distanceTo(nv)).toBeLessThan(1e-5);
      const above = p.clone().sub(new THREE.Vector3(pts[i]!.x, sf.heightAt(pts[i]!.x, pts[i]!.z), pts[i]!.z)).dot(nv);
      expect(above).toBeGreaterThan(0.005); expect(above).toBeLessThan(0.03);
      expect(s.x).toBeGreaterThan(0.01); expect(s.x).toBeLessThan(0.11);
    }
    dots.set(null); expect(dots.visible).toBe(false);
  });
});
