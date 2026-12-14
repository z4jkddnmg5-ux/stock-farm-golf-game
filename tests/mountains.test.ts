import { describe, expect, it } from "vitest";
import { readFileSync, statSync } from "node:fs";
import type { MountainMeta } from "../src/mountains";

const meta = JSON.parse(readFileSync("public/terrain/mtn-ring.json", "utf8")) as MountainMeta;
const h = new Int16Array(readFileSync("public/" + meta.bin).buffer.slice(0));

describe("real Bitterroot / Sapphire terrain rings", () => {
  it("bin holds exactly the near + far ring vertices, and the rings join", () => {
    expect(h.length).toBe(meta.near.n * meta.near.radii.length + meta.far.n * meta.far.radii.length);
    expect(meta.far.radii[0]).toBeCloseTo(meta.near.radii[meta.near.radii.length - 1]!, 1);
    expect(meta.far.n % meta.near.n).toBe(0);
  });
  it("heights are real valley / range elevations (ASL, curvature added back)", () => {
    let max = -1e9, maxR = 0;
    const off = meta.near.n * meta.near.radii.length;
    meta.far.radii.forEach((r, k) => {
      for (let i = 0; i < meta.far.n; i++) {
        const asl = h[off + k * meta.far.n + i]! / 10 + meta.z0 + (r * r) / (2 * 6371000) * 0.87;
        if (asl > max) { max = asl; maxR = r; }
      }
    });
    // Bitterroot crest / Trapper Peak (3096 m) region: highest point in range must be a real 2.9-3.3 km summit 20-50 km out
    expect(max).toBeGreaterThan(2900); expect(max).toBeLessThan(3300); expect(maxR).toBeGreaterThan(15000);
    // Bitterroot Range crest due west (Blodgett / Ward Mtn ~2.6 km ASL), open valley floor due north
    const az = (deg: number) => {
      let m = -1e9; const i = Math.round((deg / 360) * meta.far.n) % meta.far.n;
      meta.far.radii.forEach((r, k) => { if (r > 9000 && r < 32000) m = Math.max(m, h[off + k * meta.far.n + i]! / 10); });
      return m + meta.z0;
    };
    expect(az(270)).toBeGreaterThan(2450); expect(az(0)).toBeLessThan(1400);
  });
  it("assets stay small (heights + imagery under 6 MB)", () => {
    const bytes = statSync("public/" + meta.bin).size + statSync("public/" + meta.texNear.path).size + statSync("public/" + meta.texFar.path).size;
    expect(bytes).toBeLessThan(6 * 1024 * 1024);
  });
});
