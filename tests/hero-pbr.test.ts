import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { existsSync, readFileSync, statSync } from "node:fs";
import { configurePbrTexture, isColorMap, nativeStrength, PBR_FILES, PBR_TILE, TERRAIN_PBR_ALBEDO, TERRAIN_PBR_NORMAL, TERRAIN_PBR_PARS, TERRAIN_PBR_ROUGH, type PbrKey } from "../src/pbr";
import { boulderSpots, chunkTrees, HERO_HOLES, MARKER_FILE, PINE_FILES, PINE_LOD_DIST, pineMatrix, pineVariant, SAGE_FILE, BOULDER_FILE, updateHeroLod, type HeroChunk } from "../src/hero-assets";
import { buildSkyEnvironment, CUMULUS_GLSL, ENV_INTENSITY, GROUND_BOUNCE } from "../src/sky-ibl";
import { AO_PARAMS, ContactAOPass } from "../src/post";
import { renderQuality } from "../src/render-quality";

const pub = (p: string) => new URL("../public/" + p, import.meta.url).pathname;

describe("PBR texture sets", () => {
  it("every map exists, is a compact webp, and the set stays lean", () => {
    let total = 0;
    for (const f of Object.values(PBR_FILES)) {
      expect(existsSync(pub(f)), f).toBe(true);
      const b = readFileSync(pub(f));
      expect(b.subarray(0, 4).toString()).toBe("RIFF");
      expect(b.subarray(8, 12).toString()).toBe("WEBP");
      total += b.length;
    }
    expect(total).toBeLessThan(4.5 * 1024 * 1024);
  });
  it("albedo maps are sRGB, data maps linear; terrain sets repeat, cards clamp", () => {
    for (const k of Object.keys(PBR_FILES) as PbrKey[]) {
      const t = configurePbrTexture(new THREE.Texture(), k, 8);
      expect(t.colorSpace).toBe(isColorMap(k) ? THREE.SRGBColorSpace : THREE.NoColorSpace);
      expect(t.wrapS).toBe(k === "needles" || k === "sage" ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping);
      expect(t.anisotropy).toBe(8);
      expect(t.userData.shared).toBe(true);
    }
    expect(isColorMap("turfNormal")).toBe(false);
    expect(isColorMap("barkAlbedo")).toBe(true);
  });
  it("terrain GLSL wires turf / sand / native normal + packed rough/AO, organic native edges", () => {
    expect(TERRAIN_PBR_PARS).toContain("uniform sampler2D uPbrRA");
    expect(TERRAIN_PBR_NORMAL).toContain("pbrN(uTurfN");
    expect(TERRAIN_PBR_NORMAL).toContain("pbrN(uSandN");
    expect(TERRAIN_PBR_NORMAL).toContain("pbrN(uNatN");
    expect(TERRAIN_PBR_ROUGH).toContain("roughnessFactor");
    expect(TERRAIN_PBR_ALBEDO).toContain("nWarp");
    expect(PBR_TILE.turf).toBeLessThan(PBR_TILE.sand);
    expect(nativeStrength(1)).toBe(1);
    expect(nativeStrength(7)).toBeLessThan(1);
  });
});

describe("hero .glb assets", () => {
  it("Draco-compressed glTF binaries, lean total", () => {
    let total = 0;
    for (const f of [...PINE_FILES, BOULDER_FILE, MARKER_FILE, SAGE_FILE]) {
      const b = readFileSync(pub(f));
      expect(b.readUInt32LE(0)).toBe(0x46546c67); // "glTF"
      const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
      expect(json.extensionsUsed).toContain("KHR_draco_mesh_compression");
      total += statSync(pub(f)).size;
    }
    expect(total).toBeLessThan(2 * 1024 * 1024);
  });
  it("pines carry LOD0 + LOD1 and named PBR materials", () => {
    for (const f of PINE_FILES) {
      const b = readFileSync(pub(f));
      const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
      expect(json.meshes.map((m: { name: string }) => m.name).some((n: string) => n.endsWith("-lod1"))).toBe(true);
      expect(json.materials.map((m: { name: string }) => m.name).sort()).toEqual(["PineBark", "PineNeedles"]);
    }
  });
  it("Hole 1 is a hero hole; variants + transforms follow the real lidar tree", () => {
    expect(HERO_HOLES.has(1)).toBe(true);
    expect(pineVariant({ x: 3, z: 4, h: 8 })).toBe(1);
    const t = { x: 12, z: -40, y0: 3.5, h: 20, kind: 0 };
    const m = pineMatrix(t), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    m.decompose(p, q, s);
    expect(p.x).toBeCloseTo(12); expect(p.z).toBeCloseTo(-40); expect(p.y).toBeLessThan(3.5);
    expect(s.y * 1.11).toBeCloseTo(20 * 1.02, 1);
    expect(s.x).toBeLessThan(s.y * 0.85);
    const broad = new THREE.Vector3(); pineMatrix({ ...t, kind: 1 }).decompose(p, q, broad);
    expect(broad.x).toBeGreaterThan(s.x);
  });
  it("forest chunks + distance LOD", () => {
    const trees = Array.from({ length: 200 }, (_, i) => ({ x: (i % 20) * 13, z: Math.floor(i / 20) * 13 }));
    const ch = chunkTrees(trees, 64);
    expect([...ch.values()].reduce((a, b) => a + b.length, 0)).toBe(200);
    expect(ch.size).toBeGreaterThan(4);
    const hi = new THREE.Object3D() as THREE.InstancedMesh, lo = new THREE.Object3D() as THREE.InstancedMesh;
    const chunks: HeroChunk[] = [{ cx: 0, cz: 0, hi: [hi], lo: [lo] }];
    updateHeroLod(chunks, { x: 10, z: 0 }); expect(hi.visible).toBe(true); expect(lo.visible).toBe(false);
    updateHeroLod(chunks, { x: PINE_LOD_DIST + 5, z: 0 }); expect(hi.visible).toBe(false); expect(lo.visible).toBe(true);
  });
  it("boulders only on native ground, spaced, clear of trees", () => {
    const s = { u0: 0, v0: 0, step: 1, nu: 120, nv: 120 };
    const cl = new Uint8Array(120 * 120);
    for (let k = 0; k < cl.length; k++) if ((k % 120) < 40) cl[k] = 2; // fairway strip on the left
    const trees = [{ x: 80, z: -80 }];
    const b = boulderSpots(s, cl, trees, 12, 3);
    expect(b.length).toBeGreaterThan(3);
    for (const p of b) {
      expect(p.x).toBeGreaterThan(40);
      expect(Math.hypot(p.x - 80, p.z + 80)).toBeGreaterThan(2.5);
      for (const o of b) if (o !== p) expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThanOrEqual(14);
    }
    expect(boulderSpots(s, cl, trees, 12, 3)).toEqual(b); // deterministic
  });
});

describe("sky IBL + post", () => {
  it("cumulus GLSL + ground-bounce PMREM environment", () => {
    expect(CUMULUS_GLSL).toContain("vec3 cumulus(vec3 d, vec3 c)");
    expect(GROUND_BOUNCE.r).toBeLessThan(0.2);
    expect(ENV_INTENSITY).toBeGreaterThan(0.42);
    expect(typeof buildSkyEnvironment).toBe("function");
  });
  it("GTAO contact shadows + SMAA on desktop, half-res GTAO on phones", () => {
    const d = renderQuality(1280, 800), m = renderQuality(390, 844);
    expect(d.ao && d.smaa).toBe(true);
    expect(m.ao).toBe(true); expect(m.aoScale).toBeLessThan(d.aoScale);
    expect(AO_PARAMS.radius).toBeGreaterThan(0.5); expect(AO_PARAMS.radius).toBeLessThan(4);
    expect(typeof ContactAOPass).toBe("function");
  });
});

describe("Hole 1 tee complex (aerial-matched)", () => {
  it("five separate oval tee pads separated by native ground, real fairway untouched", async () => {
    const d = JSON.parse(readFileSync(pub("holes/hole-1.json"), "utf8"));
    const s = d.surface, raw = Buffer.from(s.rle, "base64");
    const cl = new Uint8Array(s.nu * s.nv); let o = 0;
    for (let i = 0; i + 1 < raw.length; i += 2) { cl.fill(raw[i]!, o, o + raw[i + 1]!); o += raw[i + 1]!; }
    expect(o).toBe(s.nu * s.nv);
    const at = (u: number, v: number) => cl[Math.floor(v - s.v0) * s.nu + Math.floor(u - s.u0)]!;
    // between the gold pad (v ~0) and the silver pad (v ~22) the ground is native or a tight rough collar, never fairway
    let fw = 0; for (let v = 12; v <= 16; v++) for (let u = -40; u <= 10; u++) if (at(u, v) === 2) fw++;
    expect(fw).toBe(0);
    expect(at(0, 0)).toBe(3); // gold tee pad
    expect(at(-10, 150)).toBe(2); // the real fairway is still fairway
    expect(d.sources.join(" ")).toContain("Satellite-traced fairways, rough, bunkers, tees");
  });
});
