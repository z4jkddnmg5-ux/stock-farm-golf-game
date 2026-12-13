// Stock Farm Rd + clubhouse hardscape PBR shaders (world-space, no canvas tiling):
//   gravel   South Stock Farm Rd: compacted tan crusher-fines with two darker polished tire ruts, a loose pebble crown
//            and pebble normal / roughness detail (native-soil + sand normals at two scales, voronoi pebbles up close)
//   shoulder dusty, sparse grass shoulder that feathers (alpha) from the gravel edge into the meadow
//   asphalt  dark weathered asphalt: exposed aggregate speckle, sun-bleached wheel paths, tar-sealed cracks
//   lot      the clubhouse parking lot (same asphalt, world-space, oil stains in the stall centres)
//   path     brushed concrete cart paths with saw-cut joints
import * as THREE from "three";
import { OW_NOISE_GLSL } from "./terrain-shader";

export type RoadKind = "gravel" | "shoulder" | "asphalt" | "lot" | "path";
export interface RoadUniforms { uNatN: { value: THREE.Texture | null }; uSandN: { value: THREE.Texture | null }; uNatA: { value: THREE.Texture | null } }

const PARS = [
  "uniform sampler2D uNatN; uniform sampler2D uSandN; uniform sampler2D uNatA; varying vec3 vRw; varying vec2 vRuv;",
  OW_NOISE_GLSL,
  "vec2 rUv(vec3 w, float t, float o){ return vec2(w.x, -w.z) / t + o; }",
  // cellular pebbles: distance to the nearest jittered cell point (F1) + its id
  "vec2 pebble(vec2 p){ vec2 i = floor(p), f = fract(p); float m = 9.0; float id = 0.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 o = vec2(owH(i + g), owH(i + g + 17.3)); float d = length(g + o - f); if (d < m) { m = d; id = owH(i + g + 3.1); } } return vec2(m, id); }",
].join("\n");

function albedo(kind: RoadKind): string {
  if (kind === "gravel") return [
    "float x = vRuv.x; float rut = exp(-pow((x - 0.3) / 0.075, 2.0)) + exp(-pow((x - 0.7) / 0.075, 2.0));",
    "float crown = exp(-pow((x - 0.5) / 0.09, 2.0)), edge = smoothstep(0.12, 0.0, x) + smoothstep(0.88, 1.0, x);",
    "vec2 pb = pebble(vRw.xz * 5.5); float peb = smoothstep(0.55, 0.2, pb.x);",
    "base = mix(vec3(0.27, 0.225, 0.165), vec3(0.34, 0.29, 0.215), owF(vRw.xz * 0.35));",
    "base *= 0.9 + 0.2 * owN(vRw.xz * 1.7);",
    "vec3 stone = mix(vec3(0.2, 0.18, 0.15), vec3(0.42, 0.38, 0.31), pb.y);",
    "base = mix(base, stone, peb * (0.35 + 0.45 * (crown + edge)) * (1.0 - rut * 0.7));",
    "base *= 1.0 - rut * 0.16; base = mix(base, base * vec3(0.9, 0.93, 0.85), edge * 0.5);",
    "rRough = mix(0.97, 0.86, rut);",
  ].join("\n");
  if (kind === "shoulder") return [
    "float x = vRuv.x; float e = min(x, 1.0 - x) * 2.0;",
    "vec3 dirt = vec3(0.24, 0.2, 0.145) * (0.85 + 0.3 * owN(vRw.xz * 1.3));",
    "vec3 gr = mix(vec3(0.1, 0.13, 0.045), vec3(0.2, 0.17, 0.08), owN(vRw.xz * 0.4));",
    "float tuft = smoothstep(0.45, 0.75, owN(vRw.xz * 2.6) + (1.0 - e) * 0.25);",
    "base = mix(dirt, gr, tuft);",
    "rAlpha = smoothstep(0.0, 0.45, e) * (0.65 + 0.35 * owN(vRw.xz * 0.8));",
    "rRough = 0.96;",
  ].join("\n");
  if (kind === "path") return [
    "vec3 c = vec3(0.47, 0.45, 0.41) * (0.92 + 0.12 * owN(vRw.xz * 2.0)) * (0.96 + 0.06 * owN(vRw.xz * 30.0));",
    "float j = smoothstep(0.03, 0.0, abs(fract(vRuv.y * 1.6) - 0.5) - 0.48);",
    "base = c * (1.0 - j * 0.35) * (1.0 - 0.18 * smoothstep(0.62, 0.9, owN(vRw.xz * 0.5)));",
    "rRough = 0.88;",
  ].join("\n");
  return [
    "vec2 pb = pebble(vRw.xz * 14.0); float agg = smoothstep(0.42, 0.18, pb.x) * pb.y;",
    "vec3 tar = mix(vec3(0.036, 0.036, 0.038), vec3(0.06, 0.059, 0.057), owF(vRw.xz * 0.25));",
    "base = tar + agg * 0.05;",
    kind === "asphalt"
      ? "float x = vRuv.x; float wp = exp(-pow((x - 0.3) / 0.09, 2.0)) + exp(-pow((x - 0.7) / 0.09, 2.0)); base = mix(base, base * 1.35 + 0.01, wp * 0.5);"
      : "float oil = smoothstep(0.62, 0.85, owN(vRw.xz * 0.45)) * 0.5; base *= 1.0 - oil * 0.35;",
    "float cr = smoothstep(0.012, 0.0, abs(owN(vRw.xz * 0.9) - 0.5)) * smoothstep(0.5, 0.7, owN(vRw.xz * 0.11 + 4.0));",
    "base = mix(base, vec3(0.012), cr * 0.8);",
    "rRough = mix(0.82, 0.62, cr) - agg * 0.05;",
  ].join("\n");
}

export function roadMaterial(kind: RoadKind, u: RoadUniforms, worldUv = false): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.9, metalness: 0, transparent: kind === "shoulder", depthWrite: kind !== "shoulder",
    polygonOffset: true, polygonOffsetFactor: kind === "shoulder" ? -1 : kind === "lot" ? -3 : -4, polygonOffsetUnits: kind === "shoulder" ? -1 : kind === "lot" ? -3 : -4,
  });
  m.name = "ow-road-" + kind;
  m.customProgramCacheKey = () => "ow-road-" + kind + (worldUv ? "-w" : "");
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vRw; varying vec2 vRuv;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRuv = " + (worldUv ? "vec2(0.5)" : "uv") + ";")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvRw = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\n" + PARS)
      .replace("#include <map_fragment>", "#include <map_fragment>\nvec3 base = vec3(0.3); float rRough = 0.9; float rAlpha = 1.0;\n{\n" + albedo(kind) + "\n}\ndiffuseColor.rgb = base; diffuseColor.a *= rAlpha;")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = rRough;")
      .replace("#include <normal_fragment_maps>", [
        "#include <normal_fragment_maps>",
        "{ vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz); float d = length(vRw - cameraPosition); float k = 1.0 - smoothstep(10.0, 70.0, d);",
        "  vec3 a = texture2D(uNatN, rUv(vRw, 1.3, 0.0)).xyz * 2.0 - 1.0, b = texture2D(uSandN, rUv(vRw, 0.6, 0.21)).xyz * 2.0 - 1.0;",
        "  vec2 pp = a.xy * " + (kind === "gravel" ? "0.55" : kind === "path" ? "0.12" : kind === "shoulder" ? "0.4" : "0.22") + " + b.xy * " + (kind === "gravel" ? "0.35" : "0.12") + ";",
        "  nW = normalize(nW + vec3(pp.x, 0.0, -pp.y) * k); normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz); }",
      ].join("\n"));
  };
  return m;
}
