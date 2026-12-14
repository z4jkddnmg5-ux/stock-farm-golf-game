// Native Montana vegetation on the real surface map: Big Sagebrush, mountain shrubs (bitterbrush / serviceberry scrub)
// and golden Idaho fescue bunchgrass. Placement is pure + deterministic (tested); rendering is volumetric crossed-card
// instancing over a 2048 px botanical alpha-cutout atlas (scripts/build-veg-atlas.py), chunked for frustum culling + distance LOD.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Course } from "./course";
import { SUN_DIR } from "./atmosphere";

export const VEG_KINDS = ["sageA", "sageB", "shrub", "fescue"] as const;
export type VegKind = 0 | 1 | 2 | 3;
/** surface classes no plant may ever touch: fairway, tee, green, fringe, bunker, cart path, water */
export const NO_PLANT = new Set([2, 3, 4, 5, 6, 8, 9]);
/** visible plant height as a fraction of its atlas tile (tile bottom = ground) */
export const TILE_FILL = [0.62, 0.66, 0.8, 0.86];
/** clearance (m) each kind keeps from any NO_PLANT cell edge (plus its own half-width) */
export const CLEARANCE = [1.6, 1.6, 2.2, 0.55];

export interface VegInstance { kind: VegKind; x: number; z: number; h: number; w: number; rot: number; tint: number }
export interface VegPlan { items: VegInstance[]; counts: number[] }
export interface VegInput {
  surface: { u0: number; v0: number; step: number; nu: number; nv: number };
  classes: Uint8Array;
  trees: { x: number; z: number; r: number; h: number }[];
  greenRing?: [number, number][];
  seed: number;
}

function hash(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function smooth(e0: number, e1: number, x: number) { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }
function vnoise(x: number, y: number, s: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Chamfer distance (metres) from every surface cell to the nearest cell whose class is in the set. */
export function distanceTo(classes: Uint8Array, nu: number, nv: number, step: number, set: Set<number>): Float32Array {
  const INF = 1e6, d = new Float32Array(nu * nv);
  for (let k = 0; k < d.length; k++) d[k] = set.has(classes[k]!) ? 0 : INF;
  const a = step, b = step * Math.SQRT2;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const k = j * nu + i; let v = d[k]!;
    if (i > 0) v = Math.min(v, d[k - 1]! + a);
    if (j > 0) { v = Math.min(v, d[k - nu]! + a); if (i > 0) v = Math.min(v, d[k - nu - 1]! + b); if (i < nu - 1) v = Math.min(v, d[k - nu + 1]! + b); }
    d[k] = v;
  }
  for (let j = nv - 1; j >= 0; j--) for (let i = nu - 1; i >= 0; i--) {
    const k = j * nu + i; let v = d[k]!;
    if (i < nu - 1) v = Math.min(v, d[k + 1]! + a);
    if (j < nv - 1) { v = Math.min(v, d[k + nu]! + a); if (i < nu - 1) v = Math.min(v, d[k + nu + 1]! + b); if (i > 0) v = Math.min(v, d[k + nu - 1]! + b); }
    d[k] = v;
  }
  return d;
}

export const VEG_CAPS = [7000, 7000, 4000, 40000];

/** Ecological placement on the real surface classes (0 native, 1 rough, 7 fescue). Game frame: x = u, z = -v. */
export function planVegetation(inp: VegInput): VegPlan {
  const { surface: s, classes, seed } = inp;
  const nu = s.nu, nv = s.nv, st = s.step;
  const dPlay = distanceTo(classes, nu, nv, st, NO_PLANT);
  const dBunker = distanceTo(classes, nu, nv, st, new Set([6]));
  const dTee = distanceTo(classes, nu, nv, st, new Set([3]));
  const items: VegInstance[] = [];
  const counts = [0, 0, 0, 0];
  const add = (kind: VegKind, x: number, z: number, h: number, w: number, r: number) => {
    items.push({ kind, x, z, h, w, rot: r * Math.PI * 2, tint: hash(Math.round(x * 10), Math.round(z * 10), seed + 77) });
    counts[kind]!++;
  };
  const cellAt = (x: number, z: number) => {
    const i = Math.floor((x - s.u0) / st), j = Math.floor((-z - s.v0) / st);
    return i < 0 || j < 0 || i >= nu || j >= nv ? -1 : j * nu + i;
  };
  for (let j = 1; j < nv - 1; j++) for (let i = 1; i < nu - 1; i++) {
    const k = j * nu + i, cl = classes[k]!;
    if (cl !== 0 && cl !== 1 && cl !== 7) continue;
    const d = dPlay[k]!;
    const u = s.u0 + (i + 0.5) * st, v = s.v0 + (j + 0.5) * st;
    // patchiness: sage and scrub grow in loose colonies, fescue in sweeping banks
    const patch = vnoise(u * 0.045, v * 0.045, seed) * 0.65 + vnoise(u * 0.16, v * 0.16, seed + 9) * 0.35;
    const r0 = hash(i, j, seed), r1 = hash(i, j, seed + 1), r2 = hash(i, j, seed + 2), r3 = hash(i, j, seed + 3);
    const jx = (hash(i, j, seed + 4) - 0.5) * st * 0.9, jz = (hash(i, j, seed + 5) - 0.5) * st * 0.9;
    const x = u + jx, z = -(v + jz);
    if (cl === 7 || cl === 0) {
      // tall golden fescue bank: densest in mapped fescue, thinning toward the playing edge
      const pF = (cl === 7 ? 0.85 : 0.55) * smooth(CLEARANCE[3]!, CLEARANCE[3]! + 2.2, d) * (0.55 + 0.45 * patch);
      if (r0 < pF) {
        const h = (cl === 7 ? 0.8 : 0.55) + r1 * 0.4 + smooth(3, 12, d) * 0.22;
        add(3, x, z, h, 1.5 + r2 * 0.8, r3);
      }
      // Big Sagebrush colonies along the native slopes and draws
      const pS = (cl === 0 ? 0.14 : 0.04) * smooth(0.42, 0.72, patch) * 2.2 * smooth(CLEARANCE[0]!, CLEARANCE[0]! + 3, d);
      if (r2 < pS) {
        const h = 0.55 + r3 * 0.75 + smooth(4, 20, d) * 0.25;
        add(r1 < 0.5 ? 0 : 1, x, z, h, h * (1.25 + r0 * 0.45), r1);
      }
      // darker bitterbrush / serviceberry scrub mixed into the sage
      const pB = (cl === 0 ? 0.035 : 0.012) * smooth(0.5, 0.8, 1 - patch) * 2.5 * smooth(CLEARANCE[2]!, CLEARANCE[2]! + 3, d);
      if (r3 < pB) {
        const h = 0.9 + r0 * 1.0;
        add(2, x, z, h, h * (0.95 + r1 * 0.4), r2);
      }
    } else {
      // rough: clean, except light fescue wisps on bunker lips and tee banks
      const lip = dBunker[k]! > 0.7 && dBunker[k]! < 2.6 ? 1 : 0;
      const bank = dTee[k]! > 1.2 && dTee[k]! < 3.5 ? 0.6 : 0;
      const p = Math.max(lip * 0.28, bank * 0.22) * smooth(0.5, 1.4, d);
      if (r0 < p) { const h = 0.3 + r1 * 0.22; add(3, x, z, h, 0.7 + r2 * 0.3, r2); }
    }
  }
  // understory framing the real lidar ponderosa bases: scrub + fescue in a loose ring
  for (const t of inp.trees) {
    const n = 2 + Math.floor(hash(Math.round(t.x * 7), Math.round(t.z * 7), seed + 11) * 3);
    for (let q = 0; q < n; q++) {
      const a = hash(Math.round(t.x * 3), q, seed + 12) * Math.PI * 2, rr = t.r * (0.55 + hash(Math.round(t.z * 3), q, seed + 13) * 0.6);
      const x = t.x + Math.cos(a) * rr, z = t.z + Math.sin(a) * rr, k = cellAt(x, z);
      if (k < 0) continue;
      const cl = classes[k]!;
      if (cl !== 0 && cl !== 1 && cl !== 7) continue;
      const kind: VegKind = q % 2 === 0 ? 2 : 3;
      if (dPlay[k]! < CLEARANCE[kind]! + 0.6) continue;
      const h = kind === 2 ? 0.8 + hash(q, Math.round(t.x), seed + 14) * 0.9 : 0.5 + hash(q, Math.round(t.z), seed + 15) * 0.3;
      add(kind, x, z, h, kind === 2 ? h * 1.1 : 1.3, hash(q, Math.round(t.x * 5), seed + 16));
    }
  }
  // final guard: nothing may overlap a no-plant cell (fairway / green / tee / bunker / cart / water) or the mapped green outline
  const ring = inp.greenRing;
  const out: VegInstance[] = [];
  const kept = [0, 0, 0, 0];
  const keepP = counts.map((c, kk) => Math.min(1, VEG_CAPS[kk]! / Math.max(1, c)));
  for (const it of items) {
    const k = cellAt(it.x, it.z);
    if (k < 0) continue;
    if (dPlay[k]! < (it.kind === 3 ? Math.max(CLEARANCE[3]!, it.w * 0.42) : Math.min(CLEARANCE[it.kind]!, 0.45 + it.w * 0.35))) continue;
    if (ring && nearRing(ring, it.x, -it.z, 2.5)) continue;
    if (hash(Math.round(it.x * 13), Math.round(it.z * 13), seed + 99) > keepP[it.kind]!) continue;
    out.push(it); kept[it.kind]!++;
  }
  return { items: out, counts: kept };
}
function nearRing(ring: [number, number][], u: number, v: number, m: number): boolean {
  let inside = false, d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ui, vi] = ring[i]!, [uj, vj] = ring[j]!;
    if ((vi > v) !== (vj > v) && u < ((uj - ui) * (v - vi)) / (vj - vi) + ui) inside = !inside;
    const dx = ui - uj, dy = vi - vj, l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((u - uj) * dx + (v - vj) * dy) / l2));
    d = Math.min(d, Math.hypot(u - uj - dx * t, v - vj - dy * t));
  }
  return inside || d < m;
}

// ---------------- rendering ----------------
/** star-tuft card cluster: n intersecting cards (varied yaw / outward pitch / scale), atlas tile UVs, bowed crown normals */
export function vegGeometry(kind: VegKind): THREE.BufferGeometry {
  const tile = kind, col = tile % 2, row = Math.floor(tile / 2);
  const ua = col / 2, va = 1 - (row + 1) / 2;
  const n = kind === 3 ? 3 : 4;
  const parts: THREE.BufferGeometry[] = [];
  for (let c = 0; c < n; c++) {
    const yaw = (c / n) * Math.PI + (c % 2 ? 0.17 : -0.11);
    const pitch = (kind === 3 ? 0.16 : 0.12) * (c % 2 ? 1 : -1);
    const sc = 1 - c * 0.06;
    const p = new THREE.PlaneGeometry(1, 1, 1, 2).translate(0, 0.5, 0).rotateX(pitch).scale(sc, 1, sc).rotateY(yaw);
    const uv = p.attributes.uv!.array as Float32Array;
    for (let i = 0; i < uv.length; i += 2) {
      let uu = uv[i]!; if (c % 2) uu = 1 - uu; // mirrored on alternate cards: no two faces repeat
      uv[i] = ua + uu * 0.5; uv[i + 1] = va + uv[i + 1]! * 0.5;
    }
    const ps = p.attributes.position!.array as Float32Array, nm = p.attributes.normal!.array as Float32Array;
    const fill = TILE_FILL[kind]!;
    for (let i = 0; i < nm.length; i += 3) {
      const x = ps[i]!, y = ps[i + 1]!, z = ps[i + 2]!;
      // crown normals: dome for shrubs (lit top, shaded underside), mostly-up for grass
      const k = kind === 3 ? 0.55 : 1.6;
      const nx = x * k, ny = kind === 3 ? 1 : (y - fill * 0.35) * 1.4 + 0.25, nz = z * k;
      const l = Math.hypot(nx, ny, nz) || 1; nm[i] = nx / l; nm[i + 1] = ny / l; nm[i + 2] = nz / l;
    }
    parts.push(p);
  }
  const g = mergeGeometries(parts)!;
  // per-vertex normalised height in the plant (0 ground .. 1 crown top) for contact AO + wind bend
  const pos = g.attributes.position!.array as Float32Array, hh = new Float32Array(pos.length / 3);
  for (let i = 0; i < hh.length; i++) hh[i] = Math.max(0, pos[i * 3 + 1]!) / TILE_FILL[kind]!;
  g.setAttribute("aH", new THREE.BufferAttribute(hh, 1));
  return g;
}

export function vegMaterial(atlas: THREE.Texture, time: { value: number }, wind: { value: THREE.Vector2 }): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map: atlas, alphaTest: 0.42, side: THREE.DoubleSide, alphaToCoverage: true, color: new THREE.Color(0.58, 0.58, 0.56) });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time; sh.uniforms.uWind = wind;
    sh.uniforms.uSun = { value: SUN_DIR.clone() };
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float aH; uniform float uTime; uniform vec2 uWind; varying float vH; varying vec3 vVW;")
      .replace("#include <begin_vertex>", [
        "#include <begin_vertex>",
        "vH = aH;",
        "vec2 ip = vec2(0.0);",
        "#ifdef USE_INSTANCING", "ip = instanceMatrix[3].xz;", "#endif",
        "float ph = dot(ip, vec2(0.31, 0.23));",
        "float gust = 0.6 + 0.4 * sin(uTime * 0.7 + ip.x * 0.02 + ip.y * 0.015);",
        "float bend = aH * aH * gust * (0.035 + length(uWind) * 0.006);",
        "transformed.x += (sin(uTime * 1.9 + ph) * 0.6 + sin(uTime * 3.7 + ph * 1.3) * 0.25) * bend;",
        "transformed.z += cos(uTime * 1.5 + ph * 0.8) * bend * 0.6;",
      ].join("\n"))
      .replace("#include <project_vertex>", "#include <project_vertex>\nvVW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vH; varying vec3 vVW; uniform vec3 uSun;")
      .replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("normal *= faceDirection;", "").replace("normal = normal * faceDirection;", ""))
      .replace("#include <map_fragment>", [
        "#include <map_fragment>",
        // dark ground-contact occlusion so every plant sits in the soil, never pasted on
        "diffuseColor.rgb *= mix(0.5, 1.0, smoothstep(0.0, 0.45, vH));\n  diffuseColor.rgb *= 1.0 + (diffuseColor.g - dot(diffuseColor.rgb, vec3(0.333))) * 0.0;",
      ].join("\n"))
      .replace("#include <opaque_fragment>", [
        // translucent rim / backlight when looking toward the low sun through the foliage
        "vec3 vdir = normalize(vVW - cameraPosition);",
        "float back = pow(clamp(dot(vdir, uSun), 0.0, 1.0), 3.0) * smoothstep(0.15, 0.9, vH);",
        "outgoingLight += diffuseColor.rgb * vec3(1.0, 0.92, 0.7) * back * 0.75;",
        "#include <opaque_fragment>",
      ].join("\n"));
  };
  return mat;
}

let contactTex: THREE.Texture | null = null;
function contactTexture(): THREE.Texture {
  if (contactTex) return contactTex;
  const cv = document.createElement("canvas"); cv.width = cv.height = 128;
  const x = cv.getContext("2d")!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 63);
  g.addColorStop(0, "rgba(22,18,10,0.7)"); g.addColorStop(0.45, "rgba(36,30,16,0.42)"); g.addColorStop(0.8, "rgba(60,50,30,0.12)"); g.addColorStop(1, "rgba(60,50,30,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 160; i++) { // litter: fallen leaves + twigs under the crown
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 46;
    x.fillStyle = "rgba(" + (70 + Math.random() * 50 | 0) + "," + (62 + Math.random() * 40 | 0) + ",40," + (0.2 + Math.random() * 0.25) + ")";
    x.fillRect(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 2, 1);
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.userData.shared = true;
  contactTex = t; return t;
}

export interface VegChunk { mesh: THREE.Object3D; kind: number; cx: number; cz: number; r: number; maxDist: number; hero?: THREE.Object3D[]; items: VegInstance[] }
const MAX_DIST = [560, 560, 640, 300];
const TINTS: [number, number, number][][] = [
  [[1.04, 1.0, 0.84], [1.1, 1.03, 0.8], [0.98, 1.0, 0.86]],      // sage: neutral / sun-warmed / cool silver (offsets the blue sky fill)
  [[1.04, 1.0, 0.84], [1.08, 1.02, 0.8], [0.98, 1.0, 0.86]],
  [[1.0, 1.0, 1.0], [1.1, 0.98, 0.8], [0.86, 0.95, 0.86]],       // scrub: olive / bronze / deep pine
  [[1.0, 1.0, 1.0], [1.08, 1.0, 0.9], [0.95, 0.92, 0.88]],       // fescue: gold / straw / rose-tan
];

/** Build every instanced chunk for the current hole into group; returns chunks for distance LOD. */
export function buildVegetation(course: Course, group: THREE.Group, mat: THREE.Material, castShadow: boolean): { chunks: VegChunk[]; counts: number[]; decals: { mesh: THREE.InstancedMesh; items: VegInstance[] } | null } {
  const d = course.data;
  const plan = planVegetation({ surface: d.surface, classes: course.classes, trees: course.trees.filter((t) => course.inBounds(t.x, t.z)), greenRing: d.green.ring, seed: d.hole * 1009 });
  const geos = ([0, 1, 2, 3] as VegKind[]).map(vegGeometry);
  const CH = 70;
  const buckets = new Map<string, VegInstance[]>();
  for (const it of plan.items) {
    const key = it.kind + ":" + Math.floor(it.x / CH) + ":" + Math.floor(it.z / CH);
    let b = buckets.get(key); if (!b) { b = []; buckets.set(key, b); } b.push(it);
  }
  const chunks: VegChunk[] = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0), nv = new THREE.Vector3();
  const qa = new THREE.Quaternion();
  const decals: VegInstance[] = [];
  let decalMesh: { mesh: THREE.InstancedMesh; items: VegInstance[] } | null = null;
  for (const [key, list] of buckets) {
    const kind = Number(key.split(":")[0]) as VegKind;
    const im = new THREE.InstancedMesh(geos[kind]!, mat, list.length);
    let sx = 0, sz = 0;
    list.forEach((it, i) => {
      const n = course.normalAt(it.x, it.z, 0.6);
      const slope = Math.sqrt(Math.max(0, 1 - n.y * n.y)) / Math.max(0.3, n.y);
      const H = it.h / TILE_FILL[kind]!;
      // organic snapping: sink by the slope across the crown so no edge ever floats on the real 3DEP ground
      const y = course.heightAt(it.x, it.z) - (kind === 3 ? 0.06 : 0.025) * H - slope * it.w * 0.42;
      q.setFromAxisAngle(up, it.rot);
      nv.set(n.x, 1, n.z).normalize(); qa.setFromUnitVectors(up, nv); // lean a little with the hillside
      q.premultiply(qa.slerp(new THREE.Quaternion(), 0.55));
      p.set(it.x, y, it.z); sc.set(it.w, H, it.w);
      m4.compose(p, q, sc); im.setMatrixAt(i, m4);
      const tt = TINTS[kind]!, f = tt[Math.floor(it.tint * 3) % 3]!, k = 0.88 + ((it.tint * 7.3) % 1) * 0.22;
      im.setColorAt(i, col.setRGB(f[0] * k, f[1] * k, f[2] * k));
      sx += it.x; sz += it.z;
      if (kind !== 3) decals.push(it);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = castShadow && kind !== 3;
    im.receiveShadow = true;
    group.add(im);
    chunks.push({ mesh: im, kind, cx: sx / list.length, cz: sz / list.length, r: CH, maxDist: MAX_DIST[kind]!, items: list });
  }
  for (const g of geos) if (!plan.counts[geos.indexOf(g)]) g.dispose();
  if (decals.length) {
    const dm = new THREE.MeshBasicMaterial({ map: contactTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const di = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), dm, decals.length);
    decals.forEach((it, i) => {
      const n = course.normalAt(it.x, it.z, 0.6); nv.set(n.x, n.y, n.z); q.setFromUnitVectors(up, nv);
      const r = it.w * 1.25;
      p.set(it.x - SUN_DIR.x * r * 0.18, course.heightAt(it.x, it.z) + 0.04, it.z - SUN_DIR.z * r * 0.18); sc.set(r, 1, r);
      m4.compose(p, q, sc); di.setMatrixAt(i, m4);
    });
    di.renderOrder = 1;
    di.computeBoundingSphere();
    group.add(di);
    decalMesh = { mesh: di, items: decals };
  }
  return { chunks, counts: plan.counts, decals: decalMesh };
}
