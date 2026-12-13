// Open-world multi-layer PBR ground. The real NAIP ortho is no longer pasted on the ground as a photo (that baked tree
// crowns and their shadows into the turf: the flat dark-green entrance and the dark blue-black blotches in the
// parking-lot shots). Instead it only guides *what* grows where at low frequency, and every surface is shaded from
// world-space PBR layers (tiling broken by two decorrelated scales + domain warp):
//   meadow  sunlit golden-green Montana pasture grass, micro-blade normals, clover / wildflower variation, wind sheen
//   mown    striped fairways / tees / greens from each hole's 1 m surface grid (splat-a / splat-b)
//   rough   denser bluegrass rough
//   native  dusty grey-tan decomposed-granite soil + silver sagebrush speckle
//   duff    ponderosa needle litter where the ortho shows canopy / tree shade (the real 3D pines now cast those shadows)
//   sand    bunkers + the riding-arena footing
// Far away (> ~300 m) the layers ease back toward the ortho's own colours so the valley keeps its real patchwork.
import * as THREE from "three";
import type { PbrKey } from "../pbr";

export const OW_NOISE_GLSL = [
  "float owH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
  "float owN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);",
  " return mix(mix(owH(i), owH(i + vec2(1.0, 0.0)), f.x), mix(owH(i + vec2(0.0, 1.0)), owH(i + vec2(1.0, 1.0)), f.x), f.y); }",
  "float owF(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * owN(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= 0.5; } return s / 0.9375; }",
].join("\n");

/** linear-space palette shared by the terrain shader and the 3D grass carpet (tested for sane ranges) */
export const OW_PALETTE = {
  meadowLush: [0.082, 0.128, 0.032], meadowGold: [0.205, 0.172, 0.07], meadowSun: [0.16, 0.17, 0.05],
  rough: [0.062, 0.112, 0.03], fairway: [0.06, 0.142, 0.034], green: [0.055, 0.15, 0.04],
  nativeA: [0.098, 0.086, 0.064], nativeB: [0.135, 0.118, 0.088], sage: [0.085, 0.096, 0.078],
  duff: [0.098, 0.074, 0.046], sand: [0.42, 0.37, 0.29], arena: [0.36, 0.28, 0.19],
} as const;
const v3 = (c: readonly number[]) => "vec3(" + c.map((x) => x.toFixed(4)).join(",") + ")";

export const OW_GROUND_PARS = [
  "uniform sampler2D uSplatA; uniform sampler2D uSplatB; uniform vec4 uSplatBox;",
  "uniform sampler2D uTurfN; uniform sampler2D uNatN; uniform sampler2D uNatA; uniform sampler2D uSandN; uniform sampler2D uPbrRA;",
  "uniform float uOwTime; uniform vec4 uArena; uniform vec2 uArenaHalf; uniform float uNaipFar; uniform sampler2D uTreeSh; uniform vec4 uShFocus;",
  "varying vec3 vOwW;",
  OW_NOISE_GLSL,
  "vec2 owUv(vec3 w, float tile, float off){ return vec2(w.x, -w.z) / tile + off; }",
  "vec3 owPbrN(sampler2D t, vec3 w, float tile){ vec3 a = texture2D(t, owUv(w, tile, 0.0)).xyz * 2.0 - 1.0; vec3 b = texture2D(t, owUv(w, tile * 4.3, 0.37)).xyz * 2.0 - 1.0; return vec3(a.xy * 0.7 + b.xy * 0.45, 1.0); }",
  // signed distance-ish weight inside the riding arena rectangle (soft 0.6 m edge)
  "float owArena(vec3 w){ vec2 d = vec2(w.x, -w.z) - uArena.xy; float c = cos(uArena.z), s = sin(uArena.z); vec2 l = vec2(d.x * c + d.y * s, -d.x * s + d.y * c); vec2 q = abs(l) - uArenaHalf; return 1.0 - smoothstep(-0.6, 0.4, max(q.x, q.y)); }",
  "struct OwW { float mown; float rough; float nat; float sand; float duff; float meadow; float arena; float stripe; float gold; float dist; };",
  "OwW owWeights(vec3 w, vec3 naipL, vec3 naipM){",
  " OwW o; o.dist = length(w - cameraPosition);",
  " vec2 warp = (vec2(owN(w.xz * 0.21), owN(w.xz * 0.21 + 7.7)) - 0.5) * 2.4;",
  " vec2 suv = (vec2(w.x, -w.z) + warp - uSplatBox.xy) / uSplatBox.zw;",
  " vec4 A = texture2D(uSplatA, suv); vec3 B = texture2D(uSplatB, suv).rgb;",
  " float lumL = dot(naipL, vec3(0.299, 0.587, 0.114)), lumM = dot(naipM, vec3(0.299, 0.587, 0.114));",
  " float lush = clamp((naipL.g - max(naipL.r, naipL.b)) / max(lumL, 0.004) * 1.6, 0.0, 1.0);",
  " float sat = (max(naipL.r, max(naipL.g, naipL.b)) - min(naipL.r, min(naipL.g, naipL.b))) / max(lumL, 0.004);",
  // canopy / tree shade in the ortho: much darker than its 20 m neighbourhood, or a dark neighbourhood (forest stands)
  " float shade = clamp(1.0 - lumM / max(lumL, 0.002), 0.0, 1.0);",
  " float canopy = max(smoothstep(0.32, 0.62, shade), smoothstep(0.045, 0.02, lumL) * 0.85);",
  " float cls = B.b;",
  " o.mown = A.r * cls; o.rough = A.g * cls; o.sand = A.a * cls;",
  // natural (unclassified) ground: grey / tan ortho -> native soil, green -> meadow
  " float natural = (1.0 - lush) * smoothstep(0.75, 0.25, sat);",
  " o.nat = mix(natural, A.b * (1.0 - lush * 0.55), cls) * (1.0 - B.g * 0.85);",
  " o.duff = canopy * (1.0 - o.mown) * (1.0 - o.sand) * 0.9;",
  " o.arena = owArena(w);",
  " o.stripe = B.r;",
  " o.gold = clamp((1.0 - lush) * 0.75 + (owF(w.xz * 0.012) - 0.5) * 0.9 + B.g * 0.1, 0.0, 1.0);",
  " float s = o.mown + o.rough + o.sand; if (s > 1.0) { o.mown /= s; o.rough /= s; o.sand /= s; s = 1.0; }",
  " o.nat = min(o.nat, 1.0 - s); o.duff = min(o.duff, 1.0 - s - o.nat * 0.5);",
  " o.meadow = max(0.0, 1.0 - s - o.nat - o.duff);",
  " return o;",
  "}",
  "vec3 owAlbedo(OwW o, vec3 w, vec3 naipL, vec3 naipM){",
  " float d = o.dist; float near = 1.0 - smoothstep(30.0, 140.0, d), close = 1.0 - smoothstep(6.0, 40.0, d);",
  " float clump = owN(w.xz * 0.7) * 0.6 + owN(w.xz * 2.9) * 0.4, macro = owF(w.xz * 0.045);",
  // meadow: lush green .. cured gold, sun-warmed clumps, clover pockets, wildflower flecks close up, wind sheen
  " vec3 meadow = mix(" + v3(OW_PALETTE.meadowLush) + ", " + v3(OW_PALETTE.meadowGold) + ", o.gold);",
  " meadow = mix(meadow, " + v3(OW_PALETTE.meadowSun) + ", smoothstep(0.55, 0.85, macro) * 0.5);",
  " meadow *= 0.86 + 0.28 * clump;",
  " meadow = mix(meadow, vec3(0.05, 0.1, 0.03), smoothstep(0.68, 0.8, owN(w.xz * 0.6 + 3.3)) * 0.45);",
  " { vec2 c = floor(w.xz * 3.2); float h = owH(c); vec2 f = fract(w.xz * 3.2) - 0.5; float dot0 = smoothstep(0.24, 0.12, length(f));",
  "   vec3 fl = h < 0.012 ? vec3(0.62, 0.48, 0.06) : h < 0.02 ? vec3(0.62, 0.6, 0.55) : h < 0.026 ? vec3(0.26, 0.14, 0.38) : vec3(-1.0);",
  "   if (fl.x >= 0.0) meadow = mix(meadow, fl, dot0 * close * (1.0 - o.gold * 0.4)); }",
  " float sheen = smoothstep(0.5, 0.86, owF(w.xz * 0.05 + uOwTime * vec2(0.32, 0.11)));",
  " meadow *= 1.0 + 0.2 * sheen;",
  " vec3 rough = " + v3(OW_PALETTE.rough) + " * (0.84 + 0.3 * clump);",
  " vec3 fair = mix(" + v3(OW_PALETTE.fairway) + ", " + v3(OW_PALETTE.green) + ", step(0.4, abs(o.stripe - 0.5) < 0.1 ? 1.0 : 0.0)) * mix(0.86, 1.13, o.stripe) * (0.94 + 0.12 * owN(w.xz * 1.3));",
  " vec3 nA = texture2D(uNatA, owUv(w, 1.8, 0.0)).rgb * 0.62 + texture2D(uNatA, owUv(w, 7.7, 0.37)).rgb * 0.38;",
  " vec3 nMean = textureLod(uNatA, vec2(0.5), 12.0).rgb; vec3 nDet = clamp(nA / max(nMean, vec3(0.02)), 0.5, 1.8);",
  " vec3 nat = mix(" + v3(OW_PALETTE.nativeA) + ", " + v3(OW_PALETTE.nativeB) + ", macro) * mix(vec3(1.0), nDet, 0.75 * (0.35 + 0.65 * near));",
  " float sg = owN(w.xz * 0.9 + 0.13); nat = mix(nat, " + v3(OW_PALETTE.sage) + " * (0.8 + sg * 0.5), smoothstep(0.6, 0.76, sg) * 0.55);",
  " nat = mix(nat, vec3(0.15, 0.125, 0.07), smoothstep(0.66, 0.8, owN(w.xz * 0.47 + 0.71)) * 0.35);",
  " vec3 duff = " + v3(OW_PALETTE.duff) + " * mix(vec3(1.0), nDet, 0.6) * (0.85 + 0.3 * owN(w.xz * 1.7));",
  " vec3 sand = " + v3(OW_PALETTE.sand) + " * (0.92 + 0.12 * owN(w.xz * 3.0));",
  " vec3 col = meadow * o.meadow + rough * o.rough + fair * o.mown + nat * o.nat + duff * o.duff + sand * o.sand;",
  // the ortho's mid-scale light (mowing patterns, swales) as a clamped luminance ratio, never its shadows
  " float lumL = dot(naipL, vec3(0.299, 0.587, 0.114)), lumM = dot(naipM, vec3(0.299, 0.587, 0.114));",
  " col *= mix(1.0, clamp(lumM / max(lumL, 0.002), 0.86, 1.14), (1.0 - o.duff) * 0.7);",
  " vec3 ar = " + v3(OW_PALETTE.arena) + " * (0.9 + 0.2 * owN(w.xz * 2.2)) * (1.0 - 0.1 * smoothstep(0.3, 0.9, owN(w.xz * 0.5)));",
  " col = mix(col, ar, o.arena);",
  // far: back toward the ortho's own patchwork (de-shadowed a little) so the valley reads like the real place
  " vec3 photo = naipM * 1.12; float pl = dot(photo, vec3(0.299, 0.587, 0.114)); photo = mix(vec3(pl), photo, 1.12);",
  " col = mix(col, photo, smoothstep(260.0, 1100.0, d) * uNaipFar);",
  " return col;",
  "}",
].join("\n");

/** per-layer roughness (inside roughnessmap_fragment) */
export const OW_GROUND_ROUGH = [
  "{ float rt = texture2D(uPbrRA, owUv(vOwW, 0.55, 0.0)).r;",
  "  roughnessFactor = owWt.meadow * (0.9 - 0.14 * owSheen) + owWt.rough * 0.88 + owWt.mown * (0.74 + (rt - 0.83) * 0.4) + owWt.nat * 0.95 + owWt.duff * 0.93 + owWt.sand * 0.9;",
  "  roughnessFactor = mix(roughnessFactor, 0.92, owWt.arena); roughnessFactor = clamp(roughnessFactor, 0.5, 1.0); }",
].join("\n");

/** micro-normal detail (after normal_fragment_maps; view-space normal -> world, perturb, back) */
export const OW_GROUND_NORMAL = [
  "{ vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz);",
  "  float pF = 1.0 - smoothstep(16.0, 90.0, owWt.dist);",
  "  vec3 pT = owPbrN(uTurfN, vOwW, 0.38), pN = owPbrN(uNatN, vOwW, 1.8), pS = owPbrN(uSandN, vOwW, 1.4);",
  "  float grass = owWt.meadow + owWt.rough + owWt.mown * 0.6;",
  "  vec2 pp = pT.xy * grass * 0.42 + pN.xy * (owWt.nat + owWt.duff) * 0.6 + pS.xy * (owWt.sand + owWt.arena) * 0.5;",
  "  nW = normalize(nW + vec3(pp.x, 0.0, -pp.y) * pF);",
  "  normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz); }",
].join("\n");

/** far crown shadows: dim the sun's direct light outside the live shadow-map frustum (after lights_fragment_end) */
export const OW_FAR_SHADOW = [
  "{ vec2 tsuv = (vec2(vOwW.x, -vOwW.z) - uSplatBox.xy) / uSplatBox.zw; float ts = texture2D(uTreeSh, tsuv).r;",
  "  vec2 dd = abs(vOwW.xz - uShFocus.xy); float fade = smoothstep(uShFocus.z * 0.62, uShFocus.z * 0.92, max(dd.x, dd.y));",
  "  float k = mix(1.0, mix(0.22, 1.0, ts), fade); reflectedLight.directDiffuse *= k; reflectedLight.directSpecular *= k; }",
].join("\n");

export interface OwGroundUniforms {
  uSplatA: { value: THREE.Texture | null }; uSplatB: { value: THREE.Texture | null }; uSplatBox: { value: THREE.Vector4 };
  uTurfN: { value: THREE.Texture | null }; uNatN: { value: THREE.Texture | null }; uNatA: { value: THREE.Texture | null }; uSandN: { value: THREE.Texture | null }; uPbrRA: { value: THREE.Texture | null };
  uOwTime: { value: number }; uArena: { value: THREE.Vector4 }; uArenaHalf: { value: THREE.Vector2 }; uNaipFar: { value: number };
  /** baked far crown shadows (white = lit) + the live sun-shadow frustum (x, z, half) they fade in beyond */
  uTreeSh: { value: THREE.Texture }; uShFocus: { value: THREE.Vector4 };
}
const WHITE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); WHITE.needsUpdate = true;
export function groundUniforms(): OwGroundUniforms {
  return {
    uSplatA: { value: null }, uSplatB: { value: null }, uSplatBox: { value: new THREE.Vector4(-2560, -340, 2856, 1680) },
    uTurfN: { value: null }, uNatN: { value: null }, uNatA: { value: null }, uSandN: { value: null }, uPbrRA: { value: null },
    uOwTime: { value: 0 }, uArena: { value: new THREE.Vector4(1e6, 1e6, 0, 0) }, uArenaHalf: { value: new THREE.Vector2(0, 0) }, uNaipFar: { value: 0.7 },
    uTreeSh: { value: WHITE }, uShFocus: { value: new THREE.Vector4(0, 0, 40, 0) },
  };
}

/** the open-world ground material over an NAIP-mapped DEM mesh (map = that mesh's ortho) */
export function groundMaterial(u: OwGroundUniforms, map: THREE.Texture | null, naipFar = 0.7): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, map });
  m.name = "ow-ground";
  m.customProgramCacheKey = () => "ow-ground";
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, { uNaipFar: { value: naipFar } });
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vOwW;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvOwW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\n" + OW_GROUND_PARS)
      .replace("#include <map_fragment>", [
        "vec3 owNaipM = vec3(0.12, 0.13, 0.08), owNaipL = owNaipM;",
        "#ifdef USE_MAP",
        "owNaipM = texture2D(map, vMapUv).rgb; owNaipL = textureLod(map, vMapUv, 4.5).rgb;",
        "#endif",
        "OwW owWt = owWeights(vOwW, owNaipL, owNaipM);",
        "float owSheen = smoothstep(0.5, 0.86, owF(vOwW.xz * 0.05 + uOwTime * vec2(0.32, 0.11))) * owWt.meadow;",
        "diffuseColor.rgb = owAlbedo(owWt, vOwW, owNaipL, owNaipM);",
      ].join("\n"))
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + OW_GROUND_ROUGH)
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + OW_GROUND_NORMAL)
      .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n" + OW_FAR_SHADOW);
  };
  return m;
}

/** PBR sets the ground needs (loaded once, shared with the hero holes' library files) */
export const GROUND_PBR: Record<"uTurfN" | "uNatN" | "uNatA" | "uSandN" | "uPbrRA", PbrKey> = {
  uTurfN: "turfNormal", uNatN: "nativeNormal", uNatA: "nativeAlbedo", uSandN: "sandNormal", uPbrRA: "terrainRA",
};
