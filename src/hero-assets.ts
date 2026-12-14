// Hero course assets (scripts/build-hero-pines.py -> Draco .glb in public/models/foliage/): three sculpted Montana
// ponderosa pine variants (plate-bark trunks, whorled upswept branches, crossed 3-needle bough cards with baked crown
// depth), weathered Bitterroot granite boulders and wood / brass Stock Farm tee markers. Instanced on the real lidar
// tree positions; the older pine cards stay as a synchronous fallback until (or if) the .glb files stream in.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { deadline } from "./net";
import type { Tree } from "./course";
import type { PbrKey } from "./pbr";

/** holes that get the full hero treatment (sculpted pines, boulders, wood / brass markers) */
export const HERO_HOLES: ReadonlySet<number> = new Set([1]);
export const PINE_FILES = ["models/foliage/pine-a.glb", "models/foliage/pine-b.glb", "models/foliage/pine-c.glb"] as const;
export const BOULDER_FILE = "models/foliage/boulders.glb";
export const SAGE_FILE = "models/foliage/sagebrush.glb";
/** sculpted sagebrush replaces the sage cards inside this distance (m) of a veg chunk centre */
export const SAGE_HERO_DIST = 140;
export const MARKER_FILE = "models/foliage/tee-marker.glb";
/** modelled unit-height crowns reach ~1.11 with the upswept leader; crown radius ~0.4 -> real ponderosa crown ~0.5 h */
const PINE_MODEL_H = 1.11;
const PINE_CROWN_XZ = 0.62;

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** which sculpted variant a real tree gets: short lidar crowns -> the young conical pine, tall ones mature / old crowns */
export function pineVariant(t: Pick<Tree, "x" | "z" | "h">): 0 | 1 | 2 {
  if (t.h < 13) return 1;
  const r = hash2(t.x * 0.37, t.z * 0.91);
  return t.h > 24 && r < 0.45 ? 2 : r < 0.72 ? 0 : 1;
}

/** instance transform for one real tree: base at the lidar ground height, crown height = lidar canopy height */
export function pineMatrix(t: Pick<Tree, "x" | "z" | "y0" | "h"> & { kind?: number }, out = new THREE.Matrix4()): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash2(t.x, t.z) * Math.PI * 2);
  const ax = new THREE.Vector3(hash2(t.z, 1.3) - 0.5, 0, hash2(t.x, 2.7) - 0.5).normalize();
  q.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, (hash2(t.x * 0.7, t.z * 1.9) - 0.5) * 0.05));
  const hh = (t.h * 1.02) / PINE_MODEL_H;
  // lidar kind 1 = broad merged crowns (tight ponderosa clumps): same pine, wider crown
  const w = hh * PINE_CROWN_XZ * (0.88 + hash2(t.z, t.x) * 0.26) * PINE_MODEL_H * (t.kind === 1 ? 1.45 : 1);
  return out.compose(new THREE.Vector3(t.x, t.y0 - 0.12, t.z), q, new THREE.Vector3(w, hh, w));
}

/** deterministic granite boulder spots: on real native ground, clear of every tee / green / bunker / cart path / tree */
export function boulderSpots(
  s: { u0: number; v0: number; step: number; nu: number; nv: number },
  classes: Uint8Array, trees: Pick<Tree, "x" | "z">[], max = 18, seed = 1,
): { x: number; z: number; size: number; kind: number; rot: number }[] {
  const out: { x: number; z: number; size: number; kind: number; rot: number }[] = [];
  const clearOf = (i: number, j: number, r: number) => {
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= s.nu || jj >= s.nv) return false;
      if (classes[jj * s.nu + ii] !== 0) return false; // native only
    }
    return true;
  };
  for (let k = 0; k < 4000 && out.length < max; k++) {
    const i = Math.floor(hash2(k * 1.7 + seed, 3.1) * s.nu), j = Math.floor(hash2(5.3, k * 2.3 + seed) * s.nv);
    if (!clearOf(i, j, 3)) continue;
    const x = s.u0 + (i + 0.5) * s.step, z = -(s.v0 + (j + 0.5) * s.step);
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.5)) continue;
    if (out.some((b) => Math.hypot(b.x - x, b.z - z) < 14)) continue;
    out.push({ x, z, size: 0.45 + hash2(x, z) * 0.9, kind: k % 3, rot: hash2(z, x) * Math.PI * 2 });
  }
  return out;
}

export interface HeroLib {
  /** per pine variant: its primitives (geometry + glTF material name) */
  pines: { geometry: THREE.BufferGeometry; material: string }[][];
  /** per pine variant: the lighter LOD1 (same silhouette, ~40 % of the needle tufts as larger cards) */
  pinesLod: { geometry: THREE.BufferGeometry; material: string }[][];
  boulders: THREE.BufferGeometry[];
  marker: { geometry: THREE.BufferGeometry; material: string }[];
  sage: { geometry: THREE.BufferGeometry; material: string }[];
}

function primitives(root: THREE.Object3D): { name: string; parts: { geometry: THREE.BufferGeometry; material: string }[] }[] {
  const out: { name: string; parts: { geometry: THREE.BufferGeometry; material: string }[] }[] = [];
  root.updateMatrixWorld(true);
  for (const node of root.children) {
    const parts: { geometry: THREE.BufferGeometry; material: string }[] = [];
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
      parts.push({ geometry: g, material: (m.material as THREE.Material).name });
    });
    out.push({ name: node.name, parts });
  }
  return out;
}

let libPromise: Promise<HeroLib | null> | null = null;
/** one full attempt with a fresh Draco loader (a failed decoder / wasm fetch is cached forever inside a DRACOLoader) */
async function loadHeroLibOnce(base: string): Promise<HeroLib> {
  const loader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath(base + "models/draco/");
  loader.setDRACOLoader(draco);
  try {
    const one = (f: string) => loader.loadAsync(base + f).then((g) => primitives(g.scene));
    const r = await deadline(Promise.all([...PINE_FILES.map(one), one(BOULDER_FILE), one(MARKER_FILE), one(SAGE_FILE)]), 30000, "hero foliage");
    return {
      pines: r.slice(0, 3).map((x) => x[0]!.parts),
      pinesLod: r.slice(0, 3).map((x) => (x[1] ?? x[0]!).parts),
      boulders: r[3]!.map((x) => x.parts[0]!.geometry),
      marker: r[4]![0]!.parts,
      sage: r[5]![0]!.parts,
    };
  } finally { draco.dispose(); }
}
/** load (once per session) and decode every hero .glb, retrying transient network / empty-body failures; resolves null if it still fails so the card fallback stays */
export function loadHeroLib(base: string): Promise<HeroLib | null> {
  if (libPromise) return libPromise;
  libPromise = (async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await loadHeroLibOnce(base); }
      catch (e) { console.warn("hero assets attempt " + (attempt + 1) + " failed", e); await new Promise((r) => setTimeout(r, 600 * (attempt + 1))); }
    }
    console.warn("hero assets unavailable, keeping pine cards");
    libPromise = null;
    return null;
  })();
  return libPromise;
}

/** gentle multi-frequency crown sway (same wind clock as the pine cards / native shrubs) */
function addSway(mat: THREE.Material, time: { value: number }, k: number, coverage = false): void {
  mat.onBeforeCompile = (sh) => {
    // alpha-tested needles keep their coverage down the mip chain (otherwise distant crowns thin to bare branches)
    if (coverage) sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>", [
      "#include <map_fragment>",
      "{ vec2 tsz = vec2(textureSize(map, 0)); vec2 du = dFdx(vMapUv) * tsz, dv = dFdy(vMapUv) * tsz;",
      "  float lod = max(0.0, 0.5 * log2(max(dot(du, du), dot(dv, dv))));",
      "  diffuseColor.a *= 1.0 + lod * 0.32; }",
    ].join("\n"));
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace("#include <begin_vertex>", [
        "#include <begin_vertex>",
        "{ float tH = max(transformed.y, 0.0); vec2 ip = vec2(0.0);",
        "#ifdef USE_INSTANCING", "ip = instanceMatrix[3].xz;", "#endif",
        "float ph = dot(ip, vec2(0.13, 0.17)) + dot(transformed.xz, vec2(9.0, 7.0)) * " + (k * 0.6).toFixed(2) + ";",
        "float sway = sin(uTime * 1.1 + ph) * 0.6 + sin(uTime * 2.6 + ph * 1.7) * 0.25;",
        "transformed.x += sway * 0.014 * tH * tH * " + k.toFixed(2) + ";",
        "transformed.z += cos(uTime * 0.85 + ph) * 0.008 * tH * tH * " + k.toFixed(2) + "; }",
      ].join("\n"));
  };
}

export type PbrTexFn = (key: PbrKey) => THREE.Texture;
export interface HeroMaterials { sageWood: THREE.MeshStandardMaterial; sageLeaves: THREE.MeshStandardMaterial; bark: THREE.MeshStandardMaterial; needles: THREE.MeshStandardMaterial; granite: THREE.MeshStandardMaterial; wood: THREE.MeshStandardMaterial; brass: THREE.MeshStandardMaterial }
export function heroMaterials(tex: PbrTexFn, time: { value: number }): HeroMaterials {
  const bark = new THREE.MeshStandardMaterial({ name: "PineBark", map: tex("barkAlbedo"), normalMap: tex("barkNormal"), normalScale: new THREE.Vector2(1.3, 1.3), roughnessMap: tex("barkRough"), roughness: 1, metalness: 0, envMapIntensity: 0.7, vertexColors: true });
  const needles = new THREE.MeshStandardMaterial({
    name: "PineNeedles", map: tex("needles"), alphaTest: 0.42, alphaToCoverage: true, side: THREE.DoubleSide, vertexColors: true,
    roughness: 0.78, metalness: 0, envMapIntensity: 0.55, color: new THREE.Color(0.92, 0.96, 0.9),
  });
  const granite = new THREE.MeshStandardMaterial({ name: "Granite", map: tex("graniteAlbedo"), normalMap: tex("graniteNormal"), roughnessMap: tex("graniteRough"), aoMap: tex("graniteAO"), roughness: 1, metalness: 0, vertexColors: true, envMapIntensity: 0.8 });
  // weathered cedar boards: grain from the granite normal (fine, linear-ish at this scale), warm silvered-tan tone
  const wood = new THREE.MeshStandardMaterial({ name: "MarkerWood", color: new THREE.Color("#8a6a4a"), normalMap: tex("graniteNormal"), normalScale: new THREE.Vector2(0.25, 0.25), roughness: 0.82, side: THREE.DoubleSide });
  const brass = new THREE.MeshStandardMaterial({ name: "MarkerBrass", color: new THREE.Color(0.86, 0.66, 0.32), metalness: 1, roughness: 0.3, envMapIntensity: 1.4 });
  // Big Sagebrush: silvery grey-green felted leaves (high roughness, faint sky sheen), shreddy grey bark stems
  const sageLeaves = new THREE.MeshStandardMaterial({ name: "SageLeaves", map: tex("sage"), alphaTest: 0.4, alphaToCoverage: true, side: THREE.DoubleSide, vertexColors: true, roughness: 0.86, metalness: 0, envMapIntensity: 0.9, color: new THREE.Color(1.18, 1.2, 1.12) });
  const sageWood = new THREE.MeshStandardMaterial({ name: "SageWood", color: new THREE.Color(0.2, 0.18, 0.15), roughness: 0.95, vertexColors: true });
  addSway(sageLeaves, time, 0.5, true);
  addSway(bark, time, 0.45);
  addSway(needles, time, 1.0, true);
  return { sageWood, sageLeaves, bark, needles, granite, wood, brass };
}

/** one wooden A-frame tee marker (painted ridge cap in the tee colour) as a group */
export function teeMarker(lib: HeroLib, mats: HeroMaterials, color: string): THREE.Group {
  const g = new THREE.Group();
  for (const part of lib.marker) {
    const mat = part.material === "MarkerBrass" ? mats.brass : part.material === "MarkerPaint"
      ? new THREE.MeshStandardMaterial({ name: "MarkerPaint", color: new THREE.Color(color), roughness: 0.45, metalness: part.material === "MarkerPaint" && color !== "#c8ccd2" ? 0.2 : 0.7 })
      : mats.wood;
    const m = new THREE.Mesh(part.geometry, mat);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
  }
  g.name = "hero-tee-marker";
  return g;
}

/** instanced weathered granite boulders bedded into the real native ground */
export function buildBoulders(lib: HeroLib, mats: HeroMaterials, spots: { x: number; z: number; size: number; kind: number; rot: number }[], heightAt: (x: number, z: number) => number): THREE.InstancedMesh[] {
  const out: THREE.InstancedMesh[] = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3();
  lib.boulders.forEach((geo, k) => {
    const list = spots.filter((b) => b.kind === k);
    if (!list.length) return;
    if (geo.attributes.uv && !geo.attributes.uv1) geo.setAttribute("uv1", geo.attributes.uv);
    const im = new THREE.InstancedMesh(geo, mats.granite, list.length);
    list.forEach((b, i) => {
      q.setFromAxisAngle(up, b.rot);
      p.set(b.x, heightAt(b.x, b.z) - b.size * 0.12, b.z); sc.setScalar(b.size);
      im.setMatrixAt(i, m4.compose(p, q, sc));
    });
    im.instanceMatrix.needsUpdate = true; im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere();
    im.name = "hero-boulders-" + k;
    out.push(im);
  });
  return out;
}

export interface HeroChunk {
  cx: number; cz: number; hi: THREE.InstancedMesh[]; lo: THREE.InstancedMesh[];
  /** the real trees of this chunk (so far-distance pine cards can be built from them) */
  trees?: Tree[];
  /** the existing pine cards for this chunk's trees, shown beyond the tier's card distance instead of LOD1 */
  card?: THREE.InstancedMesh[];
}
/** distance (m) where a chunk swaps hero LOD0 -> LOD1 */
export const PINE_LOD_DIST = 150;
const CHUNK = 64;

/** group real trees into ~64 m cells so the main + shadow passes frustum-cull the forest per chunk */
export function chunkTrees<T extends { x: number; z: number }>(trees: T[], size = CHUNK): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const t of trees) {
    const k = Math.floor(t.x / size) + ":" + Math.floor(t.z / size);
    let a = m.get(k); if (!a) m.set(k, (a = [])); a.push(t);
  }
  return m;
}

/** instanced sculpted pines for the given real trees: per chunk, LOD0 + LOD1 InstancedMeshes per variant primitive */
export function buildHeroPines(lib: HeroLib, mats: HeroMaterials, trees: Tree[]): HeroChunk[] {
  const out: HeroChunk[] = [];
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  for (const p of [...lib.pines, ...lib.pinesLod]) for (const part of p) if (part.geometry.attributes.uv && !part.geometry.attributes.uv1) part.geometry.setAttribute("uv1", part.geometry.attributes.uv);
  for (const list0 of chunkTrees(trees).values()) {
    const ch: HeroChunk = { cx: 0, cz: 0, hi: [], lo: [], trees: list0 };
    for (const t of list0) { ch.cx += t.x / list0.length; ch.cz += t.z / list0.length; }
    for (let v = 0; v < 3; v++) {
      const list = list0.filter((t) => pineVariant(t) === v);
      if (!list.length) continue;
      for (const [lod, parts] of [[0, lib.pines[v]!], [1, lib.pinesLod[v]!]] as const) {
        for (const part of parts) {
          const isNeedle = part.material === "PineNeedles";
          const im = new THREE.InstancedMesh(part.geometry, isNeedle ? mats.needles : mats.bark, list.length);
          list.forEach((t, i) => {
            im.setMatrixAt(i, pineMatrix(t, m4));
            // per-tree needle colour: dark blue-green ponderosa .. sun-warmed olive, like the real stands on the range
            const k = 0.82 + hash2(t.x * 3, t.z) * 0.3, f = hash2(t.x * 5.1, t.z * 2.3);
            if (isNeedle) col.setRGB(k * (0.86 + f * 0.16), k * (0.95 + f * 0.04), k * (0.86 - f * 0.06)); else col.setRGB(k, k, k);
            im.setColorAt(i, col);
          });
          im.instanceMatrix.needsUpdate = true;
          im.castShadow = true; im.receiveShadow = true;
          im.computeBoundingSphere();
          im.name = "hero-pine-" + v + "-lod" + lod + "-" + part.material;
          im.visible = lod === 1;
          (lod === 0 ? ch.hi : ch.lo).push(im);
        }
      }
    }
    out.push(ch);
  }
  return out;
}

/**
 * per-frame LOD: full hero pines near the camera, LOD1 beyond `dist`, the flat pine cards beyond `cardDist` (when the chunk has cards).
 * With `shadowReach` > 0 (phone tiers) the sculpted meshes cast no shadow; within that range the chunk's cards stay in the shadow pass only
 * (layer 1: the sun's shadow camera renders layers 0+1, the main camera layer 0) so near pines still drop their shadows for ~6 triangles a tree.
 */
export function updateHeroLod(chunks: HeroChunk[], cam: { x: number; z: number }, dist = PINE_LOD_DIST, cardDist = Infinity, shadowReach = 0): void {
  for (const c of chunks) {
    const d = Math.hypot(c.cx - cam.x, c.cz - cam.z);
    const near = d < dist, far = d >= cardDist && !!c.card && c.card.length > 0;
    for (const m of c.hi) m.visible = near;
    for (const m of c.lo) m.visible = !near && !far;
    if (c.card) for (const m of c.card) {
      if (far) { m.visible = true; m.layers.set(0); } // seen (and shadowing) as flat cards
      else if (shadowReach > 0 && d < shadowReach) { m.visible = true; m.layers.set(1); } // shadow-only proxy for the sculpted pines
      else m.visible = false;
    }
  }
}

/** sculpted sagebrush for one veg chunk of card sage: same real placements / transforms (veg matrix x tile fill) */
export function buildHeroSage(lib: HeroLib, mats: HeroMaterials, cards: THREE.InstancedMesh, fill: number): THREE.InstancedMesh[] {
  const out: THREE.InstancedMesh[] = [];
  const m4 = new THREE.Matrix4(), adj = new THREE.Matrix4().makeScale(1.05, fill * 1.05, 1.05), col = new THREE.Color();
  for (const part of lib.sage) {
    const im = new THREE.InstancedMesh(part.geometry, part.material === "SageLeaves" ? mats.sageLeaves : mats.sageWood, cards.count);
    for (let i = 0; i < cards.count; i++) {
      cards.getMatrixAt(i, m4); im.setMatrixAt(i, m4.multiply(adj));
      if (cards.instanceColor) { cards.getColorAt(i, col); im.setColorAt(i, col); }
    }
    im.instanceMatrix.needsUpdate = true; im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere();
    im.visible = false; im.name = "hero-sage-" + part.material;
    out.push(im);
  }
  return out;
}
