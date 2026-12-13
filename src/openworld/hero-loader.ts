// Async .glb hero-asset layer for Explore Stock Farm. Blender assets (Y-up, front +Z, ground at y = 0, wheels named
// wheel_fl / wheel_fr / wheel_rl / wheel_rr) are listed in public/models/openworld/manifest.json as they land; only
// listed files are requested (no 404 noise), each decodes once (Draco via the shared decoder) and is cloned per use.
// Anything missing or failing keeps the upgraded procedural model, so the world is always complete.
import * as THREE from "three";
import { bust, deadline } from "./net";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

export const OW_HERO_FILES = {
  pickupTruck: "pickup-truck.glb", cybertruck: "cybertruck.glb", golfCart: "golf-cart.glb",
  clubhouseExterior: "clubhouse-exterior.glb", clubhouseInterior: "clubhouse-interior.glb", bartender: "bartender.glb",
  pineHeroA: "pine-hero-a.glb", pineHeroB: "pine-hero-b.glb", horse: "horse.glb", ranchBarn: "ranch-barn.glb",
  tennisRacket: "tennis-racket.glb", loungeChair: "lounge-chair.glb",
} as const;
export type OwHeroId = keyof typeof OW_HERO_FILES;
export const OW_HERO_DIR = "models/openworld/";
export const WHEEL_NAMES = ["wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"] as const;

/** which hero ids a manifest makes available (pure; tested) */
export function availableHeroes(manifest: { files?: unknown } | null): Set<OwHeroId> {
  const out = new Set<OwHeroId>();
  const files = manifest && Array.isArray(manifest.files) ? (manifest.files as unknown[]).filter((f): f is string => typeof f === "string") : [];
  for (const [id, f] of Object.entries(OW_HERO_FILES) as [OwHeroId, string][]) if (files.includes(f)) out.add(id);
  return out;
}

/** the four named wheel nodes of a vehicle .glb (null when absent) */
export function findWheels(root: THREE.Object3D): Record<(typeof WHEEL_NAMES)[number], THREE.Object3D | null> {
  const out = { wheel_fl: null, wheel_fr: null, wheel_rl: null, wheel_rr: null } as Record<(typeof WHEEL_NAMES)[number], THREE.Object3D | null>;
  root.traverse((o) => { const k = o.name.toLowerCase() as (typeof WHEEL_NAMES)[number]; if ((WHEEL_NAMES as readonly string[]).includes(k) && !out[k]) out[k] = o; });
  return out;
}

/**
 * Blender exports face +Z; the open-world vehicle / prop convention is nose toward -Z (north at heading 0).
 * Wraps the asset so its front points -Z, sits on y = 0, and (optionally) scales to a target length (m).
 */
export function conformHero(root: THREE.Object3D, opts: { length?: number; faceMinusZ?: boolean } = {}): THREE.Group {
  const g = new THREE.Group();
  const inner = new THREE.Group(); inner.add(root); g.add(inner);
  if (opts.faceMinusZ !== false) inner.rotation.y = Math.PI;
  g.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  if (opts.length && box.max.z - box.min.z > 1e-3) { const s = opts.length / (box.max.z - box.min.z); inner.scale.setScalar(s); g.updateMatrixWorld(true); box.setFromObject(inner); }
  inner.position.y -= box.min.y;
  inner.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

/**
 * Real-time tuning of Blender materials: KHR transmission (glass, glassware) would force three's extra transmission
 * render pass every frame, so glass becomes a cheap tinted transparent surface; every mesh casts + receives shadows.
 */
export function tuneHeroMaterials<T extends THREE.Object3D>(root: T): T {
  const seen = new Set<THREE.Material>();
  root.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    m.castShadow = true; m.receiveShadow = true;
    for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshPhysicalMaterial[]) {
      if (!mat || seen.has(mat)) continue; seen.add(mat);
      if (mat.transmission > 0) {
        mat.transmission = 0; mat.transparent = true; mat.opacity = 0.32; mat.depthWrite = false;
        mat.roughness = Math.min(mat.roughness, 0.08); mat.metalness = 0; mat.envMapIntensity = 1.6;
        if ((mat.name || "").includes("glow")) { mat.opacity = 1; mat.transparent = false; mat.depthWrite = true; }
      }
      if (mat.emissiveIntensity > 4) mat.emissiveIntensity = 4; // Cycles-strength emitters -> real-time bloom range
    }
  });
  return root;
}
/** meshes of a hero asset whose material name matches (for assets that ship several props in one file) */
export function meshesByMaterial(root: THREE.Object3D, test: (name: string) => boolean): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !Array.isArray(m.material) && test(m.material.name || "")) out.push(m); });
  return out;
}
/** merge-free prop extraction: clones the given meshes with their world transforms baked, re-centred on x/z, ground at 0 */
export function extractProp(meshes: THREE.Mesh[]): { group: THREE.Group; size: THREE.Vector3 } {
  const group = new THREE.Group(), box = new THREE.Box3();
  for (const m of meshes) { const c = new THREE.Mesh(m.geometry.clone().applyMatrix4(m.matrixWorld), m.material); c.castShadow = true; c.receiveShadow = true; group.add(c); c.geometry.computeBoundingBox(); box.union(c.geometry.boundingBox!); }
  const ctr = box.getCenter(new THREE.Vector3());
  for (const c of group.children as THREE.Mesh[]) c.geometry.translate(-ctr.x, -box.min.y, -ctr.z);
  return { group, size: box.getSize(new THREE.Vector3()) };
}

export class HeroLoader {
  private avail: Promise<Set<OwHeroId>>;
  private cache = new Map<OwHeroId, Promise<THREE.Group | null>>();
  private loader: GLTFLoader;
  private draco: DRACOLoader | null = null;
  constructor(private base: string) {
    this.loader = this.makeLoader();
    this.avail = fetch(bust(base + OW_HERO_DIR + "manifest.json")).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((m) => availableHeroes(m as { files?: unknown } | null));
  }
  private makeLoader(): GLTFLoader {
    const l = new GLTFLoader();
    const draco = new DRACOLoader(); draco.setDecoderPath(this.base + "models/draco/"); l.setDRACOLoader(draco); this.draco = draco;
    return l;
  }
  available(): Promise<Set<OwHeroId>> { return this.avail; }
  /** a fresh clone of the hero asset, or null (not shipped yet / failed) */
  async load(id: OwHeroId): Promise<THREE.Group | null> {
    if (!(await this.avail).has(id)) return null;
    let p = this.cache.get(id);
    if (!p) {
      p = (async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          try { return tuneHeroMaterials((await deadline(this.loader.loadAsync(bust(this.base + OW_HERO_DIR + OW_HERO_FILES[id])), 30000, "hero asset " + id)).scene as THREE.Group); }
          catch (e) {
            if (attempt === 2) { console.warn("hero asset " + id + " unavailable, keeping the procedural model", e); return null; }
            this.draco?.dispose(); this.loader = this.makeLoader(); // a failed decoder / wasm fetch is cached inside the old DRACOLoader
            await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          }
        }
        return null;
      })();
      this.cache.set(id, p);
    }
    const src = await p;
    return src ? (src.clone(true) as THREE.Group) : null;
  }
  /** replace a fallback group's children with the hero asset once (and if) it loads */
  async swapInto(target: THREE.Group, id: OwHeroId, opts: { length?: number; faceMinusZ?: boolean } = {}): Promise<THREE.Group | null> {
    const g = await this.load(id);
    if (!g) return null;
    const c = conformHero(g, opts);
    for (const ch of [...target.children]) ch.visible = false;
    target.add(c);
    return c;
  }
}
