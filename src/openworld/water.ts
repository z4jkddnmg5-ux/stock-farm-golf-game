// Real animated reflective water for the clubhouse pool, the District Canal and every course pond:
// Fresnel sky / sun reflections come from the PBR specular + the sky PMREM (roughness ~0.03), the surface normal is two
// scrolling multi-octave wave height fields (finite-difference normals), absorption darkens + opacifies with real depth
// (per-vertex: water level - lidar ground), a broken animated foam band hugs the shoreline (per-vertex distance to the
// bank) and the pool floor / walls get moving sunlight caustics.
import * as THREE from "three";
import { distToPoly, pointInPoly, polyBounds, type EN } from "./data";
import { OW_NOISE_GLSL } from "./terrain-shader";

export type WaterKind = "pond" | "pool" | "canal" | "spa";
export interface WaterLook { deep: [number, number, number]; shallow: [number, number, number]; absorb: number; minAlpha: number; foam: number; wave: number; speed: number }
export const WATER_LOOK: Record<WaterKind, WaterLook> = {
  pond: { deep: [0.006, 0.03, 0.035], shallow: [0.05, 0.1, 0.075], absorb: 0.9, minAlpha: 0.55, foam: 0.6, wave: 0.55, speed: 0.6 },
  canal: { deep: [0.01, 0.035, 0.04], shallow: [0.07, 0.11, 0.08], absorb: 1.1, minAlpha: 0.6, foam: 0.8, wave: 0.7, speed: 1.4 },
  pool: { deep: [0.0, 0.2, 0.33], shallow: [0.04, 0.52, 0.62], absorb: 0.55, minAlpha: 0.34, foam: 0.0, wave: 0.22, speed: 0.45 },
  spa: { deep: [0.0, 0.17, 0.27], shallow: [0.05, 0.42, 0.5], absorb: 0.8, minAlpha: 0.45, foam: 0.55, wave: 0.6, speed: 2.6 },
};

/** grid mesh over a water polygon (+ a 1.5 m skirt under the bank) with per-vertex depth + shore distance (pure) */
export function waterGeometry(poly: EN[], y: number, ground: (e: number, n: number) => number, cell = 1.5, skirt = 1.5): THREE.BufferGeometry {
  const b = polyBounds(poly);
  const e0 = b.eMin - skirt - cell, n0 = b.nMin - skirt - cell;
  const nu = Math.ceil((b.eMax - b.eMin + 2 * (skirt + cell)) / cell) + 1, nv = Math.ceil((b.nMax - b.nMin + 2 * (skirt + cell)) / cell) + 1;
  const pos: number[] = [], depth: number[] = [], shore: number[] = [], idx: number[] = [];
  const vid = new Map<number, number>();
  const sd = (e: number, n: number) => { const d = distToPoly(poly, e, n); return pointInPoly(poly, e, n) ? d : -d; };
  const v = (i: number, j: number) => {
    const k = j * nu + i; let id = vid.get(k);
    if (id === undefined) {
      const e = e0 + i * cell, n = n0 + j * cell;
      id = pos.length / 3; pos.push(e, y, -n);
      depth.push(Math.max(0, Math.min(6, y - ground(e, n)))); shore.push(sd(e, n)); vid.set(k, id);
    }
    return id;
  };
  for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++) {
    const ce = e0 + (i + 0.5) * cell, cn = n0 + (j + 0.5) * cell;
    if (sd(ce, cn) < -skirt) continue;
    const a = v(i, j), bb = v(i + 1, j), c = v(i, j + 1), d = v(i + 1, j + 1);
    idx.push(a, bb, c, bb, d, c); // CCW seen from above (x = e, z = -n)
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aDepth", new THREE.Float32BufferAttribute(depth, 1));
  g.setAttribute("aShore", new THREE.Float32BufferAttribute(shore, 1));
  g.setIndex(idx);
  const nrm = new Float32Array(pos.length); for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  g.computeBoundingSphere();
  return g;
}

export const WAVE_GLSL = [
  OW_NOISE_GLSL,
  "float wH(vec2 p, float t, float sp){ return owN(p * 0.9 + vec2(t * 0.31, t * 0.17) * sp) * 0.55 + owN(p * 2.3 - vec2(t * 0.23, -t * 0.29) * sp) * 0.3 + owN(p * 5.7 + vec2(-t * 0.4, t * 0.33) * sp) * 0.15; }",
  "vec3 wNormal(vec2 p, float t, float sp, float amp){ float e = 0.07; float h = wH(p, t, sp); float hx = wH(p + vec2(e, 0.0), t, sp), hz = wH(p + vec2(0.0, e), t, sp);",
  " float h2 = wH(p * 3.1 + 11.0, t * 1.3, sp), h2x = wH(p * 3.1 + 11.0 + vec2(e, 0.0), t * 1.3, sp), h2z = wH(p * 3.1 + 11.0 + vec2(0.0, e), t * 1.3, sp);",
  " vec2 g = vec2(hx - h, hz - h) / e * amp + vec2(h2x - h2, h2z - h2) / e * amp * 0.35; return normalize(vec3(-g.x, 1.0, -g.y)); }",
].join("\n");

export function waterMaterial(kind: WaterKind, time: { value: number }): THREE.MeshStandardMaterial {
  const L = WATER_LOOK[kind];
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.035, metalness: 0, transparent: true, depthWrite: true, envMapIntensity: 1.25 });
  m.name = "ow-water-" + kind;
  m.customProgramCacheKey = () => "ow-water-" + kind;
  const f = (x: number) => x.toFixed(4), c3 = (c: number[]) => "vec3(" + c.map(f).join(",") + ")";
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWTime = time;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float aDepth; attribute float aShore; varying float vDepth; varying float vShore; varying vec3 vWw;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvDepth = aDepth; vShore = aShore;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvWw = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uWTime; varying float vDepth; varying float vShore; varying vec3 vWw;\n" + WAVE_GLSL)
      .replace("#include <map_fragment>", [
        "#include <map_fragment>",
        "float wAbs = 1.0 - exp(-vDepth * " + f(L.absorb) + ");",
        "vec3 wCol = mix(" + c3(L.shallow) + ", " + c3(L.deep) + ", wAbs);",
        "float wFoam = 0.0;",
        L.foam > 0 ? "{ float band = smoothstep(1.4, 0.0, vShore) * smoothstep(-0.6, 0.15, vShore); float n = owN(vWw.xz * 1.6 + vec2(uWTime * 0.2, -uWTime * 0.13)) * 0.6 + owN(vWw.xz * 5.0 - uWTime * 0.3) * 0.4; float pulse = 0.5 + 0.5 * sin(uWTime * 1.1 + vShore * 4.0 + n * 3.0); wFoam = smoothstep(0.42, 0.75, n * band + band * 0.35 * pulse) * " + f(L.foam) + "; }" : "",
        "diffuseColor.rgb = mix(wCol, vec3(0.62, 0.64, 0.6), wFoam);",
        "diffuseColor.a = clamp(mix(" + f(L.minAlpha) + ", 0.985, wAbs) + wFoam * 0.6, 0.0, 1.0) * smoothstep(-0.9, 0.05, vShore + 0.45);",
      ].join("\n"))
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(0.035, 0.7, wFoam);")
      .replace("#include <normal_fragment_maps>", [
        "#include <normal_fragment_maps>",
        "{ float wd = length(vWw - cameraPosition); float amp = " + f(L.wave) + " * mix(1.0, 0.25, smoothstep(30.0, 400.0, wd));",
        "  vec3 nW = wNormal(vWw.xz, uWTime, " + f(L.speed) + ", amp * 0.12);",
        "  normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz); }",
      ].join("\n"));
  };
  return m;
}

/** animated sunlight caustics on a pool floor / wall material (adds to the lit colour) */
export const CAUSTIC_GLSL = [
  "float cauCell(vec2 p){ vec2 i = floor(p), f = fract(p); float f1 = 9.0, f2 = 9.0;",
  " for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 o = vec2(fract(sin(dot(i + g, vec2(127.1, 311.7))) * 43758.5), fract(sin(dot(i + g, vec2(269.5, 183.3))) * 43758.5));",
  "  o = 0.5 + 0.45 * sin(uCTime * 0.9 + 6.2831 * o); float d = length(g + o - f); if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d; }",
  " return f2 - f1; }",
  "float caustic(vec2 p){ float a = cauCell(p * 1.6), b = cauCell(p * 2.3 + 5.1); return pow(smoothstep(0.22, 0.0, a), 2.0) * 0.6 + pow(smoothstep(0.18, 0.0, b), 2.0) * 0.4; }",
].join("\n");
export function addCaustics(m: THREE.MeshStandardMaterial, time: { value: number }, below: number, strength = 1.4): void {
  m.customProgramCacheKey = () => "ow-caustic";
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uCTime = time; sh.uniforms.uCBelow = { value: below };
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vCw;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvCw = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uCTime; uniform float uCBelow; varying vec3 vCw;\n" + CAUSTIC_GLSL)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n{ float under = smoothstep(0.0, 0.15, uCBelow - vCw.y); totalEmissiveRadiance += vec3(0.75, 0.95, 1.0) * caustic(vCw.xz) * " + strength.toFixed(2) + " * under * diffuseColor.rgb; }");
  };
}
