import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { Course, SharedTerrain, type HoleData, type SharedData } from "../src/course";
import { buildCartPaths, cartGroundSampler } from "../src/cartpaths";

class Ctx {
  createImageData(w: number, h: number) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; }
  putImageData() { /* concrete texture is procedural; the test only needs the geometry */ }
}
(globalThis as unknown as { document: { createElement: () => { width: number; height: number; getContext: () => Ctx } } }).document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => new Ctx() }),
};

const load = <T>(p: string) => JSON.parse(readFileSync(new URL("../" + p, import.meta.url), "utf8")) as T;
const shared = new SharedTerrain(load<SharedData>("public/holes/course-shared.json"));
function hole(n: number): Course {
  return new Course(load<HoleData>(`public/holes/hole-${n}.json`), shared);
}

function clearance(course: Course) {
  const mesh = buildCartPaths(course)!;
  const ground = cartGroundSampler(course);
  const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const idx = mesh.geometry.getIndex()!;
  let minV = Infinity, maxV = -Infinity, buried = 0, back = 0, bad = 0;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (!Number.isFinite(y)) bad++;
    const c = y - ground(pos.getX(i), -pos.getZ(i));
    if (c < minV) minV = c;
    if (c > maxV) maxV = c;
  }
  let minC = Infinity, nTri = 0;
  for (let k = 0; k < idx.count; k += 3) {
    const ia = idx.getX(k), ib = idx.getX(k + 1), ic = idx.getX(k + 2);
    if (ia < 0 || ib < 0 || ic < 0 || ia >= pos.count || ib >= pos.count || ic >= pos.count) bad++;
    const x = (pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3;
    const y = (pos.getY(ia) + pos.getY(ib) + pos.getY(ic)) / 3;
    const z = (pos.getZ(ia) + pos.getZ(ib) + pos.getZ(ic)) / 3;
    const c = y - ground(x, -z);
    if (c < minC) minC = c;
    if (c < -0.015) buried++;
    const abx = pos.getX(ib) - pos.getX(ia), abz = pos.getZ(ib) - pos.getZ(ia);
    const adx = pos.getX(ic) - pos.getX(ia), adz = pos.getZ(ic) - pos.getZ(ia);
    const faceUp = abz * adx - abx * adz;
    if (faceUp < -0.02) back++;
    nTri++;
  }
  mesh.geometry.computeBoundingSphere();
  return { mesh, minV, maxV, minC, buried, back, bad, nTri, verts: pos.count, radius: mesh.geometry.boundingSphere!.radius };
}

describe("cart paths", () => {
  it("seats every Hole 1 ribbon on the visible ground, facing up, with a real bounding sphere", () => {
    const s = clearance(hole(1));
    expect(s.bad).toBe(0);
    expect(s.verts).toBeGreaterThan(1000);
    expect(s.minV).toBeGreaterThan(0.03);
    expect(s.maxV).toBeLessThan(0.25);
    expect(s.minC).toBeGreaterThan(-0.015);
    expect(s.buried).toBe(0);
    expect(s.back).toBe(0);
    expect(s.radius).toBeGreaterThan(50);
    // the ribbon beside the Hole 1 green stays a curb, not a float and not a tunnel
    const pin = hole(1).pin;
    const pos = s.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const ground = cartGroundSampler(hole(1));
    let near = 0, nearMin = Infinity, nearMax = -Infinity;
    for (let i = 0; i < pos.count; i += 3) {
      if (Math.hypot(pos.getX(i) - pin.x, pos.getZ(i) - pin.z) > 40) continue;
      const c = pos.getY(i) - ground(pos.getX(i), -pos.getZ(i));
      near++; if (c < nearMin) nearMin = c; if (c > nearMax) nearMax = c;
    }
    expect(near).toBeGreaterThan(20);
    expect(nearMin).toBeGreaterThan(0.03);
    expect(nearMax).toBeLessThan(0.07);
    expect(s.mesh.name).toBe("cart-paths");
    expect(s.mesh.frustumCulled).toBe(true);
  });

  it("does not bury ribbons on the steeper holes (6, 8, 13)", () => {
    for (const n of [6, 8, 13]) {
      const s = clearance(hole(n));
      expect(s.bad, "hole " + n).toBe(0);
      expect(s.buried, "hole " + n).toBe(0);
      expect(s.minC, "hole " + n).toBeGreaterThan(-0.015);
      expect(s.back, "hole " + n).toBe(0);
      expect(s.minV, "hole " + n).toBeGreaterThan(0.03);
      expect(s.maxV, "hole " + n).toBeLessThan(0.25);
    }
  });
});
