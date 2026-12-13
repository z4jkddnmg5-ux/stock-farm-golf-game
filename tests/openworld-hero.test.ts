import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { Collider } from "../src/openworld/collision";
import { heroInteriorWalkable, heroInteriorZone } from "../src/openworld/interior";

const dir = resolve(__dirname, "../public/models/openworld");
function gltfJson(file: string): { nodes?: { name?: string }[] } {
  const b = readFileSync(resolve(dir, file));
  expect(b.readUInt32LE(0)).toBe(0x46546c67); // "glTF"
  const len = b.readUInt32LE(12);
  return JSON.parse(b.subarray(20, 20 + len).toString("utf8"));
}

describe("hero .glb set", () => {
  const manifest = JSON.parse(readFileSync(resolve(dir, "manifest.json"), "utf8"));
  const files: string[] = (Array.isArray(manifest) ? manifest : manifest.files ?? Object.values(manifest)).map((f: unknown) => (typeof f === "string" ? f : (f as { file: string }).file));
  it("ships all 12 hero models", () => {
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const f of files) expect(existsSync(resolve(dir, f)), f).toBe(true);
  });
  it.each(["pickup-truck.glb", "cybertruck.glb", "golf-cart.glb"])("%s has the four wheel nodes", (f) => {
    const names = new Set((gltfJson(f).nodes ?? []).map((n) => n.name));
    for (const w of ["wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"]) expect(names.has(w), f + " " + w).toBe(true);
  });
});

describe("collider disabled tags", () => {
  it("ignores solids whose tag is disabled (procedural clubhouse after the hero swap)", () => {
    const c = new Collider();
    c.addPoly([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], "club-fallback");
    expect(c.hit(5, 5, 0.4)).toBe(true);
    c.disabled.add("club-fallback");
    expect(c.hit(5, 5, 0.4)).toBe(false);
    c.addCircle(5, 5, 1, "club-hero");
    expect(c.hit(5, 5, 0.4)).toBe(true);
  });
});

describe("hero clubhouse interior", () => {
  it("hall, arch and bar are walkable; banquettes and walls are not", () => {
    expect(heroInteriorWalkable(0, -4)).toBe(true);
    expect(heroInteriorWalkable(0, -8.2)).toBe(true);
    expect(heroInteriorWalkable(-0.6, -10.6)).toBe(true);
    expect(heroInteriorWalkable(4.2, -11)).toBe(false);
    expect(heroInteriorWalkable(3.5, -4)).toBe(false);
    expect(heroInteriorWalkable(0, -14.2)).toBe(false);
  });
  it("zones: exit by the door, bar at the counter", () => {
    expect(heroInteriorZone(0, -0.9)).toBe("exit");
    expect(heroInteriorZone(0, -13)).toBe("bar");
    expect(heroInteriorZone(0, -5)).toBe(null);
  });
});
