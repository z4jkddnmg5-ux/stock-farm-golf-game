// Real tileable PBR texture sets (scripts/build-pbr.py -> public/textures/pbr/): turf blade micro-normals, raked quartz
// bunker sand, dusty Montana high-desert native soil, ponderosa plate bark and Bitterroot granite. The terrain shader
// samples them in world space (no UV seams across the 2 m DEM grid) with two scales each to break up tiling.
import * as THREE from "three";

/** world-space tile sizes (m) for each terrain set: one near scale + one ~4.3x macro scale against repetition */
export const PBR_TILE = { turf: 0.55, sand: 1.4, native: 1.8 } as const;

export const PBR_FILES = {
  turfNormal: "textures/pbr/turf_normal.webp",
  sandNormal: "textures/pbr/sand_normal.webp",
  nativeNormal: "textures/pbr/native_normal.webp",
  nativeAlbedo: "textures/pbr/native_albedo.webp",
  /** R turf roughness, G turf AO, B bunker-sand roughness, A native roughness */
  terrainRA: "textures/pbr/terrain_ra.webp",
  barkAlbedo: "textures/pbr/bark_albedo.webp",
  barkNormal: "textures/pbr/bark_normal.webp",
  barkRough: "textures/pbr/bark_rough.webp",
  graniteAlbedo: "textures/pbr/granite_albedo.webp",
  graniteNormal: "textures/pbr/granite_normal.webp",
  graniteRough: "textures/pbr/granite_rough.webp",
  graniteAO: "textures/pbr/granite_ao.webp",
  needles: "textures/pbr/needles.webp",
  sage: "textures/pbr/sage.webp",
} as const;
export type PbrKey = keyof typeof PBR_FILES;

/** only albedo maps are sRGB; normal / roughness / AO data stays linear */
export function isColorMap(key: PbrKey): boolean {
  return key === "nativeAlbedo" || key === "barkAlbedo" || key === "graniteAlbedo" || key === "needles" || key === "sage";
}

/** configure a loaded PBR texture: seamless repeat, trilinear + max anisotropy, correct colour space */
export function configurePbrTexture(t: THREE.Texture, key: PbrKey, anisotropy: number): THREE.Texture {
  t.wrapS = t.wrapT = key === "needles" || key === "sage" ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.colorSpace = isColorMap(key) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  t.userData.shared = true; // cached for the whole round, never disposed with a hole
  return t;
}

/** uniforms the terrain material binds (5 samplers; rough + AO are packed so the terrain stays under 16 texture units) */
export interface TerrainPbrUniforms {
  uTurfN: { value: THREE.Texture | null };
  uSandN: { value: THREE.Texture | null };
  uNatN: { value: THREE.Texture | null };
  uNatA: { value: THREE.Texture | null };
  uPbrRA: { value: THREE.Texture | null };
  /** overall PBR detail strength (0 disables: e.g. unit tests / very low-end) */
  uPbrK: { value: number };
  /** how strongly native ground is pushed to dusty grey-tan high-desert soil (Hole 1 hero = full) */
  uNativeK: { value: number };
}

export const TERRAIN_PBR_PARS = [
  "uniform sampler2D uTurfN; uniform sampler2D uSandN; uniform sampler2D uNatN; uniform sampler2D uNatA; uniform sampler2D uPbrRA;",
  "uniform float uPbrK; uniform float uNativeK;",
  // world XZ -> texture uv (v runs north = -z) ; two decorrelated scales per set
  "vec2 pbrUv(vec3 w, float tile, float off) { return vec2(w.x, -w.z) / tile + off; }",
  "vec3 pbrN(sampler2D t, vec3 w, float tile) {",
  "  vec3 a = texture2D(t, pbrUv(w, tile, 0.0)).xyz * 2.0 - 1.0;",
  "  vec3 b = texture2D(t, pbrUv(w, tile * 4.3, 0.37)).xyz * 2.0 - 1.0;",
  "  return vec3(a.xy * 0.7 + b.xy * 0.45, 1.0);",
  "}",
].join("\n");

/** inside map_fragment, after the surface weights exist: native high-desert soil albedo + turf AO.
 *  needs: col, wild, inner, isGreen, isCollar, mown, gDist, vGW, uGrain */
export const TERRAIN_PBR_ALBEDO = [
  "vec2 nWarp = vec2(texture2D(uGrain, vGW.xz * 0.11 + 0.31).r, texture2D(uGrain, vGW.xz * 0.11 + 0.77).r) - 0.55;",
  // domain-warped (~1.6 m) + noisy threshold: organic native edges instead of the 1 m surface-map stair steps
  "float natB = texture2D(uMask, vMapUv + nWarp * uMaskTexel * 3.2).b;",
  "float natW = smoothstep(0.6, 0.92, natB + (texture2D(uGrain, vGW.xz * 0.23 + 0.17).r - 0.55) * 0.5) * (1.0 - inner) * (1.0 - isGreen) * (1.0 - isCollar);",
  "{",
  " vec3 nA = texture2D(uNatA, pbrUv(vGW, PBR_NAT, 0.0)).rgb * 0.62 + texture2D(uNatA, pbrUv(vGW, PBR_NAT * 4.3, 0.37)).rgb * 0.38;",
  " vec3 nMean = textureLod(uNatA, vec2(0.5), 12.0).rgb;",
  " vec3 nDet = clamp(nA / max(nMean, vec3(0.02)), 0.4, 2.2);",
  " float nL = dot(col, vec3(0.3, 0.59, 0.11));",
  " float nMac = texture2D(uGrain, vGW.xz * 0.019).r * 0.6 + texture2D(uGrain, vGW.xz * 0.071 + 0.4).r * 0.4;",
  // dusty grey-tan decomposed-granite soil; keeps the ortho's macro light (tree shade, swales) as a luminance ratio
  " vec3 dusty = mix(vec3(0.1, 0.084, 0.058), vec3(0.135, 0.114, 0.08), nMac) * clamp(nL / 0.08, 0.8, 1.12);",
  // cured golden bunchgrass / fescue straw over most of it, soil only in the gaps (as in the club drone footage)
  " float nStraw = smoothstep(0.3, 0.62, texture2D(uGrain, vGW.xz * 0.33 + 0.52).r * 0.6 + nMac * 0.4);",
  " dusty = mix(dusty, mix(vec3(0.19, 0.15, 0.072), vec3(0.25, 0.198, 0.095), nMac) * clamp(nL / 0.08, 0.85, 1.12), 0.45 + 0.5 * nStraw);",
  // silver-green sagebrush + cured bunchgrass speckle that stays when the 3D shrubs fade out with distance
  " float sg = texture2D(uGrain, vGW.xz * 0.9 + 0.13).r;",
  " dusty = mix(dusty, vec3(0.075, 0.085, 0.07) * (0.8 + sg * 0.5), smoothstep(0.6, 0.76, sg) * 0.6);",
  " dusty = mix(dusty, vec3(0.14, 0.115, 0.07), smoothstep(0.66, 0.8, texture2D(uGrain, vGW.xz * 0.47 + 0.71).r) * 0.35);",
  " float nNear = 1.0 - smoothstep(25.0, 90.0, gDist);",
  " col = mix(col, dusty * mix(vec3(1.0), min(nDet, vec3(1.45)), 0.7 * (0.35 + 0.65 * nNear)), natW * uNativeK);",
  // tight turf cavity AO between the blades (mown surfaces, near the camera)
  " float tAO = texture2D(uPbrRA, pbrUv(vGW, PBR_TURF, 0.0)).g;",
  " col *= mix(1.0, tAO, clamp(mown + isGreen + isCollar, 0.0, 1.0) * (1.0 - inner) * (1.0 - smoothstep(8.0, 30.0, gDist)) * 0.45 * uPbrK);",
  "}",
].join("\n");

/** inside roughnessmap_fragment */
export const TERRAIN_PBR_ROUGH = [
  "{",
  " vec4 ra = texture2D(uPbrRA, pbrUv(vGW, PBR_TURF, 0.0));",
  " float turfW = clamp(mown + isGreen + isCollar, 0.0, 1.0) * (1.0 - inner);",
  " float rs = texture2D(uPbrRA, pbrUv(vGW, PBR_SAND, 0.11)).b, rn = texture2D(uPbrRA, pbrUv(vGW, PBR_NAT, 0.23)).a;",
  " float rT = roughnessFactor + (ra.r - 0.83) * 0.5;",
  " roughnessFactor = mix(roughnessFactor, rT, turfW * uPbrK);",
  " roughnessFactor = mix(roughnessFactor, mix(0.8, 0.97, rs), inner * uPbrK);",
  " roughnessFactor = mix(roughnessFactor, mix(0.78, 0.98, rn), natW * uPbrK);",
  " roughnessFactor = clamp(roughnessFactor, 0.45, 1.0);",
  "}",
].join("\n");

/** inside normal_fragment_maps, operating on the world normal nW before it goes back to view space */
export const TERRAIN_PBR_NORMAL = [
  " {",
  "  float pF = (1.0 - smoothstep(14.0, 70.0, gDist)) * uPbrK;",
  "  float turfW = clamp(mown + isGreen * 0.6 + isCollar, 0.0, 1.0) * (1.0 - inner);",
  "  vec3 pT = pbrN(uTurfN, vGW, PBR_TURF), pS = pbrN(uSandN, vGW, PBR_SAND), pN = pbrN(uNatN, vGW, PBR_NAT);",
  "  vec2 pp = pT.xy * turfW * 0.32 + pS.xy * inner * 0.42 + pN.xy * natW * 0.55;",
  "  nW = normalize(nW + vec3(pp.x, 0.0, -pp.y) * pF);",
  " }",
].join("\n");

export const TERRAIN_PBR_DEFINES = "#define PBR_TURF " + PBR_TILE.turf.toFixed(3) + "\n#define PBR_SAND " + PBR_TILE.sand.toFixed(3) + "\n#define PBR_NAT " + PBR_TILE.native.toFixed(3) + "\n";

/** the hero holes get the full dry high-desert native treatment; the rest of the course keeps a lighter touch */
export function nativeStrength(hole: number): number {
  return hole === 1 ? 1.0 : 0.55;
}
