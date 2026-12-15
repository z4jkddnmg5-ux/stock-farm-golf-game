import { describe, it, expect } from "vitest";
import { ELK_NECK, grazePose, neckWeight } from "../src/wildlife-neck";

describe("elk grazing neck", () => {
  it("head up: the muzzle is high; fully lowered it is in the grass (under ~0.5 m, a grazing elk's muzzle)", () => {
    expect(grazePose(0).muzzle[0]).toBeGreaterThan(1.6);
    expect(grazePose(ELK_NECK.maxPitch).muzzle[0]).toBeLessThan(0.5);
    expect(grazePose(ELK_NECK.maxPitch).muzzle[0]).toBeGreaterThan(0.1); // not through the ground
  });
  it("the muzzle drops steadily as the neck pitches", () => {
    let prev = Infinity;
    for (let t = 0; t <= ELK_NECK.maxPitch + 1e-9; t += 0.1) { const y = grazePose(t).muzzle[0]; expect(y).toBeLessThan(prev); prev = y; }
  });
  it("the muzzle stays in front of the chest (never inside the body)", () => {
    for (let t = 0; t <= ELK_NECK.maxPitch; t += 0.1) expect(grazePose(t).muzzle[1]).toBeGreaterThan(0.7);
  });
  it("the bend weight is 0 on the body, 1 at the head, and smooth in between (no seam)", () => {
    expect(neckWeight(1.0, -0.3)).toBe(0);
    expect(neckWeight(ELK_NECK.head[1], ELK_NECK.head[2])).toBeCloseTo(1, 5);
    let prev = 0; for (let k = 0; k <= 20; k++) { const w = neckWeight(1.3 + (0.64 * k) / 20, 0.3 + (0.58 * k) / 20); expect(w).toBeGreaterThanOrEqual(prev - 1e-9); prev = w; }
  });
});
