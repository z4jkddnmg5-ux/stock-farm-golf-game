// Golden-hour atmosphere shared by the sky dome and every fogged material:
// aerial perspective with height falloff, warm sun-side scattering and a Belt-of-Venus band opposite the sun,
// so the real Bitterroot / Sapphire backdrop melts into the same sky colour it sits against.
import * as THREE from "three";

// ~33 deg sun (late-morning Montana light, as in the VR flyovers / club drone footage): bright, clear turf with short crisp shadows
export const SUN_DIR = new THREE.Vector3(0.62, 0.6, 0.7).normalize();
const v = (c: THREE.Vector3) => "vec3(" + c.x.toFixed(4) + "," + c.y.toFixed(4) + "," + c.z.toFixed(4) + ")";
const lin = (hex: string) => { const c = new THREE.Color(hex); return "vec3(" + c.r.toFixed(4) + "," + c.g.toFixed(4) + "," + c.b.toFixed(4) + ")"; };

/** GLSL (linear colours): horizon haze for a view direction, and the full sky. */
export const ATMOS_GLSL = [
  "const vec3 ATM_SUN = " + v(SUN_DIR) + ";",
  "const vec3 ATM_HAZE = " + lin("#a9bfe0") + ";", // clean, dry Montana horizon (clear blue, not grey overcast or pink)
  "const vec3 ATM_SUNHAZE = " + lin("#f2e6cf") + ";",
  "const vec3 ATM_BELT = " + lin("#bccbe2") + ";",
  "const vec3 ATM_ZENITH = " + lin("#1a4ea6") + ";",
  "const vec3 ATM_MID = " + lin("#6296da") + ";",
  "const vec3 ATM_SUNCOL = " + lin("#fff0d2") + ";",
  "vec3 atmHaze(vec3 d){",
  " float s = pow(max(dot(d, ATM_SUN), 0.0), 5.0);",
  " float anti = max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), -normalize(vec3(ATM_SUN.x, 0.0, ATM_SUN.z))), 0.0);",
  " return mix(ATM_HAZE, ATM_SUNHAZE, s) + (ATM_BELT - ATM_HAZE) * anti * 0.28;",
  "}",
  "vec3 atmSky(vec3 d){",
  " float y = d.y;",
  " float s = max(dot(d, ATM_SUN), 0.0);",
  " float anti = max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), -normalize(vec3(ATM_SUN.x, 0.0, ATM_SUN.z))), 0.0);",
  " vec3 hz = atmHaze(d);",
  " float t = clamp(y, 0.0, 1.0);",
  " vec3 c = mix(hz, ATM_MID, smoothstep(0.0, 0.16, t));", // clear, dry Montana air: the blue comes down close to the ridgelines
  " c = mix(c, ATM_ZENITH, smoothstep(0.12, 0.85, t));",
  " c += (ATM_BELT - hz) * anti * exp(-abs(y - 0.07) * 18.0) * 0.25;",
  " c += ATM_SUNCOL * (pow(s, 1400.0) * 30.0 + pow(s, 60.0) * 0.7 + pow(s, 7.0) * 0.28);",
  " c = mix(c, hz * 0.92, smoothstep(0.0, -0.12, y));",
  " return c;",
  "}",
].join("\n");

let installed = false;
/** Swap three's fog chunks for aerial perspective (call once before any material compiles). */
export function installAtmosphere(): void {
  if (installed) return;
  installed = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  C.fog_pars_vertex = "#ifdef USE_FOG\nvarying float vFogDepth;\nvarying vec3 vFogWorld;\n#endif";
  C.fog_vertex = "#ifdef USE_FOG\nvFogDepth = - mvPosition.z;\nvFogWorld = mat3(transpose(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);\n#endif";
  C.fog_pars_fragment = [
    "#ifdef USE_FOG",
    "uniform vec3 fogColor; varying float vFogDepth; varying vec3 vFogWorld;",
    "#ifdef FOG_EXP2", "uniform float fogDensity;", "#else", "uniform float fogNear; uniform float fogFar;", "#endif",
    ATMOS_GLSL,
    "#endif",
  ].join("\n");
  C.fog_fragment = [
    "#ifdef USE_FOG",
    "#ifdef FOG_EXP2",
    " vec3 fRay = vFogWorld - cameraPosition;",
    " float fDist = length(fRay);",
    " vec3 fDir = fRay / max(fDist, 1e-3);",
    // thicker valley haze, crisper peaks (heights are metres above the Gold tee)
    " float fH = max(0.5 * (vFogWorld.y + cameraPosition.y) + 60.0, 0.0);",
    " float fK = mix(0.6, 1.0, exp(-fH / 900.0));",
    " float fD = fogDensity * fDist;",
    " float fogFactor = clamp((1.0 - exp(-(fD * fD * 0.6 + fD * 0.35))) * fK, 0.0, 0.93);",
    " gl_FragColor.rgb = mix(gl_FragColor.rgb, atmHaze(fDir), fogFactor);",
    "#else",
    " float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);",
    " gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);",
    "#endif",
    "#endif",
  ].join("\n");
}
