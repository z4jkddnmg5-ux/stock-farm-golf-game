import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ATMOS_GLSL, SUN_DIR, installAtmosphere } from "../src/atmosphere";

describe("golden-hour atmosphere", () => {
  it("installs aerial-perspective fog chunks once, keeping three's fog uniforms", () => {
    installAtmosphere(); installAtmosphere();
    const C = THREE.ShaderChunk as unknown as Record<string, string>;
    expect(C.fog_pars_fragment).toContain("uniform vec3 fogColor");
    expect(C.fog_pars_fragment).toContain("uniform float fogDensity");
    expect(C.fog_fragment).toContain("atmHaze(fDir)");
    expect(C.fog_vertex).toContain("vFogWorld");
    expect((C.fog_pars_fragment ?? "").match(/vec3 atmHaze/g)?.length).toBe(1);
  });
  it("sky + haze share one GLSL source and a normalised, above-horizon sun", () => {
    expect(ATMOS_GLSL).toContain("vec3 atmSky(vec3 d)");
    expect(SUN_DIR.length()).toBeCloseTo(1, 6);
    expect(SUN_DIR.y).toBeGreaterThan(0.2);
  });
});
