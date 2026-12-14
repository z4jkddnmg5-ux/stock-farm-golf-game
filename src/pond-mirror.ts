// Hole 8 pond mirror: the still pond short-left of the green mirrors the golden cottonwood, the far-bank pines, the eagles and the sky
// (the user's photo). A planar reflection (three's Reflector) at reduced resolution, rendering only REFLECT_LAYER (sky, mountains, terrain,
// trees, eagles: never the turf blades or the vegetation fields), blended with the deep water by Fresnel with a faint ripple wobble.
// Desktop / tablet only; phones get a calm, sky-tinted standard water instead (no second render).
import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";

export const REFLECT_LAYER = 5;

const SHADER = {
  name: "PondMirror",
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, tRipple: { value: null }, uTime: { value: 0 }, uDeep: { value: new THREE.Color("#1d3a40") } },
  vertexShader: [
    "uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vWorld;",
    "#include <common>", "#include <logdepthbuf_pars_vertex>",
    "void main() { vUv = textureMatrix * vec4(position, 1.0); vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w;", "#include <logdepthbuf_vertex>", "}",
  ].join("\n"),
  fragmentShader: [
    "uniform vec3 color; uniform sampler2D tDiffuse; uniform sampler2D tRipple; uniform float uTime; uniform vec3 uDeep; varying vec4 vUv; varying vec3 vWorld;",
    "#include <common>", "#include <logdepthbuf_pars_fragment>",
    "void main() {", "#include <logdepthbuf_fragment>",
    "  vec2 rp = texture2D(tRipple, vWorld.xz * 0.035 + vec2(uTime * 0.004, uTime * 0.003)).xy * 2.0 - 1.0;",
    "  vec4 uv = vUv; uv.xy += rp * 0.006 * uv.w;", // the faintest breath of wind: glassy, not static
    "  vec3 refl = texture2DProj(tDiffuse, uv).rgb;",
    "  vec3 V = normalize(cameraPosition - vWorld); float c = clamp(V.y, 0.0, 1.0);",
    "  float fres = 0.02 + 0.98 * pow(1.0 - c, 5.0);",
    "  float k = mix(0.62, 0.97, fres);", // a still pond is a mirror even when you look a little down into it
    "  vec3 col = mix(uDeep, refl * color, k);",
    "  gl_FragColor = vec4(col, 1.0);",
    "  #include <tonemapping_fragment>", "  #include <colorspace_fragment>",
    "}",
  ].join("\n"),
};

/** flat pond geometry (local XY plane, the mirror's normal is local +Z) from the traced water cells */
export function pondMirror(cells: { u: number; v: number; e: number }[], level: number, ripple: THREE.Texture, res: [number, number]): Reflector {
  const pos: number[] = [];
  for (const c of cells) { const { u, v, e } = c; pos.push(u, v, 0, u + e, v, 0, u, v + e, 0, u + e, v, 0, u + e, v + e, 0, u, v + e, 0); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  const m = new Reflector(g, { textureWidth: res[0], textureHeight: res[1], clipBias: 0.02, multisample: 0, color: new THREE.Color(0.92, 0.95, 0.97), shader: SHADER });
  // local (u, v, 0) -> world (u, level, -v), normal +Y
  m.rotation.x = -Math.PI / 2; m.position.y = level;
  const mat = m.material as THREE.ShaderMaterial;
  mat.uniforms.tRipple!.value = ripple;
  return m;
}
/** per frame: only the reflect layer is drawn into the mirror */
export function mirrorLayers(m: Reflector, cam: THREE.Camera, time: number): void {
  const rc = m.getReflectionCamera(cam);
  rc.layers.set(REFLECT_LAYER);
  (m.material as THREE.ShaderMaterial).uniforms.uTime!.value = time;
}
