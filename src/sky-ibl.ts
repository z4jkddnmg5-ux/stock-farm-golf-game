// Montana sky + image-based lighting. The sky dome (atmosphere.ts gradient + fair-weather cumulus + cirrus) is baked,
// together with a dusty sage / turf ground hemisphere, into a PMREM cube-UV HDR environment, so every PBR material
// (turf sheen, bunker sand, pine bark, Tanner's buckle / club, the ball, water) gets real directional sky light from
// above, warm sun-side horizon fill and earthy ground bounce from below instead of a flat hemisphere tint.
import * as THREE from "three";

/** sparse fair-weather cumulus (a few puffs in a clear sky) (GLSL; needs d = view direction, c = sky colour, ATM_SUN). Lit tops, grey flat bases. */
export const CUMULUS_GLSL = [
  "float cuH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
  "float cuN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);",
  " return mix(mix(cuH(i), cuH(i + vec2(1.0, 0.0)), f.x), mix(cuH(i + vec2(0.0, 1.0)), cuH(i + vec2(1.0, 1.0)), f.x), f.y); }",
  "float cuF(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * cuN(p); p = mat2(1.7, 1.1, -1.1, 1.7) * p + 7.3; a *= 0.5; } return s; }",
  "vec3 cumulus(vec3 d, vec3 c){",
  " if (d.y < 0.012) return c;",
  " vec2 p = d.xz / (d.y + 0.07) * 1.15 + vec2(3.7, 1.9);",
  " float base = cuF(p * 0.55);",
  " float cov = smoothstep(0.64, 0.73, base + cuF(p * 1.9 + 4.0) * 0.28 - 0.1);", // crisp billow edges
  // clear Montana day: only a few scattered fair-weather puffs (a low-frequency mask keeps most of the sky open blue)
  " cov *= smoothstep(0.5, 0.64, cuF(p * 0.16 + vec2(11.3, 4.1)));",
  // cauliflower billows: brighter toward the sun-facing side, flat grey-blue undersides
  " vec2 sxz = normalize(ATM_SUN.xz);",
  " float lit = clamp(0.5 + (cuF(p * 0.55 - sxz * 0.12) - base) * -6.0, 0.0, 1.0);",
  " float dens = smoothstep(0.5, 0.95, base + cuF(p * 3.1) * 0.18);",
  " vec3 top = vec3(1.0, 0.985, 0.95) * 1.3, under = vec3(0.5, 0.55, 0.64);",
  " vec3 cc = mix(under, top, clamp(lit * 0.75 + (1.0 - dens) * 0.45, 0.0, 1.0));",
  " cc += vec3(1.0, 0.92, 0.75) * pow(max(dot(d, ATM_SUN), 0.0), 12.0) * (1.0 - dens) * 0.9;", // silver lining
  " float hz = smoothstep(0.012, 0.12, d.y) * (1.0 - smoothstep(0.62, 0.95, d.y) * 0.6);",
  " return mix(c, cc, cov * hz * 0.9);",
  "}",
].join("\n");

/** ground bounce colour seen by the IBL below the horizon (linear): dusty sage / dry soil / turf mix */
export const GROUND_BOUNCE = new THREE.Color().setRGB(0.105, 0.11, 0.075);
export const ENV_INTENSITY = 0.62;

/** bake sky dome + ground hemisphere into a PMREM environment (call once; dispose the generator after) */
export function buildSkyEnvironment(renderer: THREE.WebGLRenderer, sky: THREE.Mesh): THREE.Texture {
  const env = new THREE.Scene();
  env.add(sky.clone());
  const ground = new THREE.Mesh(
    new THREE.SphereGeometry(50000, 32, 12, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.48),
    new THREE.MeshBasicMaterial({ color: GROUND_BOUNCE, side: THREE.BackSide, fog: false, depthWrite: false }),
  );
  env.add(ground);
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(env, 0.012, 1, 100000).texture;
  pm.dispose();
  (ground.material as THREE.Material).dispose(); ground.geometry.dispose();
  return tex;
}
