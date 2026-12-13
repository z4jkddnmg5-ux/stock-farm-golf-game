// Explore Stock Farm: the unified open-world Three.js scene. Real ground everywhere: USGS 3DEP DEMs (2 m property,
// corridor) + NAIP aerial drape, the course 10 m mid ring + 300 m Bitterroot backdrop, OSM roads / cart paths /
// buildings / water / tennis / pool / parking, the game's per-hole lidar trees, NAIP-derived sagebrush.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ATMOS_GLSL, SUN_DIR } from "../atmosphere";
import { CUMULUS_GLSL, buildSkyEnvironment, ENV_INTENSITY } from "../sky-ibl";
import type { SharedTerrain } from "../course";
import { Heightfield, RoadCorridor, Terrain, i16FromBuffer, pointInPoly, polyBounds, segDist, headingVec, buildGroundIndex, type EN, type GroundIndex, type OwBuilding, type WorldData } from "./data";
import * as T from "./textures";
import { groundUniforms, groundMaterial, GROUND_PBR, type OwGroundUniforms } from "./terrain-shader";
import { roadMaterial, type RoadUniforms } from "./road-shader";
import { waterGeometry, waterMaterial } from "./water";
import { OwForest, makeTrees, pbrLib, bakeTreeShadows, hash2, type OwTree } from "./foliage";
import { GrassCarpet, GrassCode, CodeRaster, grassSpec } from "./grass";
import { HeroLoader } from "./hero-loader";
import { buildHorseFarm, horseFarmLayout, inRect, type HorseFarm, type HorseFarmLayout } from "./horse-farm";
import { Collider } from "./collision";
import { buildPoolClub, poolLayout, type PoolClub, type PoolLayout } from "./pool";
import { loadHeroLib, type HeroLib } from "../hero-assets";
import { renderQuality } from "../render-quality";
import { bust } from "./net";
import type { PbrKey } from "../pbr";

/** 1 m/px ground-class splat (course surfaces + OSM meadows) for the terrain shader and the CPU grass / sage classifier */
export interface OwSplat { eMin: number; nMin: number; w: number; h: number; imgA: HTMLImageElement; imgB: HTMLImageElement; pa: Uint8ClampedArray; pb: Uint8ClampedArray }
export interface OwLoaded { data: WorldData; terrain: Terrain; road: RoadCorridor; splat?: OwSplat | null }
async function loadSplat(base: string): Promise<OwSplat | null> {
  if (typeof document === "undefined") return null;
  const r = await fetch(bust(base + "openworld/splat.json")); if (!r.ok) return null;
  const meta = (await r.json()) as { eMin: number; eMax: number; nMin: number; nMax: number; mpp: number; a: string; b: string };
  const img = (f: string) => new Promise<HTMLImageElement>((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = bust(base + "openworld/" + f.replace(/^.*\//, "")); });
  const [imgA, imgB] = await Promise.all([img(meta.a), img(meta.b)]);
  const w = imgA.width, h = imgA.height;
  const px = (im: HTMLImageElement) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d", { willReadFrequently: true })!; g.drawImage(im, 0, 0); return g.getImageData(0, 0, w, h).data; };
  return { eMin: meta.eMin, nMin: meta.nMin, w: meta.eMax - meta.eMin, h: meta.nMax - meta.nMin, imgA, imgB, pa: px(imgA), pb: px(imgB) };
}
export async function loadOpenWorld(base: string): Promise<OwLoaded> {
  const get = async (p: string) => { const r = await fetch(bust(base + p)); if (!r.ok) throw new Error(p + " " + r.status); return r; };
  const data = (await (await get("openworld/world.json")).json()) as WorldData;
  const [pb, cb] = await Promise.all([get(data.assets.propertyDem.file).then((r) => r.arrayBuffer()), get(data.assets.corridorDem.file).then((r) => r.arrayBuffer())]);
  const terrain = new Terrain(new Heightfield(data.assets.propertyDem, i16FromBuffer(pb)), new Heightfield(data.assets.corridorDem, i16FromBuffer(cb)));
  const splat = await loadSplat(base).catch((e) => { console.warn("open-world splat unavailable", e); return null; });
  return { data, terrain, road: new RoadCorridor(data.road), splat };
}

const FOG = new THREE.Color("#b9cbd6");
const W = (e: number, n: number, y: number) => new THREE.Vector3(e, y, -n);
const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
interface Platform { kind: "flat" | "rect"; y: number; poly?: EN[]; c?: EN; ang?: number; hl?: number; hw?: number; b?: ReturnType<typeof polyBounds> }

export class OwScene {
  readonly scene = new THREE.Scene();
  readonly sun: THREE.DirectionalLight;
  readonly data: WorldData; readonly terrain: Terrain; readonly road: RoadCorridor; readonly ground: GroundIndex;
  readonly poolY: number; readonly poolFloor: number;
  private platforms: Platform[] = [];
  private blockers: { poly: EN[]; b: ReturnType<typeof polyBounds>; tag?: string; off?: boolean }[] = [];
  private waterTex: THREE.Texture | null = null;
  private poolMat: THREE.MeshStandardMaterial | null = null;
  private flags: THREE.Mesh[] = [];
  readonly ready: Promise<void>;
  readonly bridge: { a0: number; a1: number; y0: number; y1: number };
  stats = { trees: 0, sage: 0, buildings: 0, fencePosts: 0, boulders: 0, heroPines: 0 };
  readonly col = new Collider();
  /** construction cost per build phase (ms) for the perf HUD / harness */
  readonly timings: Record<string, number> = {};
  readonly loader: HeroLoader;
  readonly mobile: boolean;
  readonly time = { value: 0 };
  readonly gu: OwGroundUniforms;
  private ru: RoadUniforms;
  private pbr: (k: PbrKey) => THREE.Texture;
  readonly poolL: PoolLayout; readonly horseL: HorseFarmLayout;
  poolClub!: PoolClub; horse!: HorseFarm; forest!: OwForest; grass: GrassCarpet | null = null;
  private splat: OwSplat | null;
  private waterMeshes: THREE.Mesh[] = [];
  private poolBox = { eMin: 0, eMax: 0, nMin: 0, nMax: 0 };
  constructor(L: OwLoaded, private renderer: THREE.WebGLRenderer, private shared: SharedTerrain | null, private base: string) {
    this.data = L.data; this.terrain = L.terrain; this.road = L.road; this.splat = L.splat ?? null;
    this.mobile = typeof window !== "undefined" ? renderQuality(window.innerWidth, window.innerHeight).mobile : false;
    this.loader = new HeroLoader(base);
    this.pbr = pbrLib(base, renderer);
    this.gu = groundUniforms();
    for (const k of Object.keys(GROUND_PBR) as (keyof typeof GROUND_PBR)[]) this.gu[k].value = this.pbr(GROUND_PBR[k]);
    this.gu.uOwTime = this.time;
    this.ru = { uNatN: this.gu.uNatN, uSandN: this.gu.uSandN, uNatA: this.gu.uNatA };
    if (this.splat) {
      const mk = (im: HTMLImageElement) => { const t = new THREE.Texture(im); t.colorSpace = THREE.NoColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; };
      this.gu.uSplatA.value = mk(this.splat.imgA); this.gu.uSplatB.value = mk(this.splat.imgB);
      this.gu.uSplatBox.value.set(this.splat.eMin, this.splat.nMin, this.splat.w, this.splat.h);
    }
    this.poolL = poolLayout(this.data);
    { const d = this.poolL.deck; let a = Infinity, b = -Infinity, c = Infinity, e = -Infinity; for (const [x, y] of d) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); e = Math.max(e, y); } this.poolBox = { eMin: a, eMax: b, nMin: c, nMax: e }; }
    this.horseL = horseFarmLayout(this.data.road.entrance);
    const ar = this.horseL.arena; this.gu.uArena.value.set(ar.c[0], ar.c[1], ar.ang, 0); this.gu.uArenaHalf.value.set(ar.hl, ar.hw);
    this.ground = buildGroundIndex(this.data, this.road);
    this.poolY = this.data.pool.main.y; this.poolFloor = this.poolY - 1.6;
    const ba = this.data.road.bridge.along;
    this.bridge = { a0: ba - 16, a1: ba + 16, y0: 0, y1: 0 };
    const p0 = this.road.pointAt(this.bridge.a0), p1 = this.road.pointAt(this.bridge.a1);
    this.bridge.y0 = this.terrain.heightAt(p0.e, p0.n); this.bridge.y1 = this.terrain.heightAt(p1.e, p1.n);
    this.scene.fog = new THREE.FogExp2(FOG, 0.00011);
    this.scene.background = FOG.clone();
    const hemi = new THREE.HemisphereLight(new THREE.Color("#dfe6ee"), new THREE.Color("#7a6845"), 1.15);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(new THREE.Color("#fff1d8"), 2.7);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 600;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun, this.sun.target);
    const sky = this.buildSky();
    this.scene.environment = buildSkyEnvironment(renderer, sky);
    this.scene.environmentIntensity = ENV_INTENSITY;
    const loads: Promise<unknown>[] = [];
    let tm = performance.now();
    const mark = (k: string) => { const t = performance.now(); this.timings[k] = Math.round(t - tm); tm = t; };
    loads.push(this.buildTerrain());
    mark("buildTerrain");
    this.safe("buildFar", () => this.buildFar());
    mark("buildFar");
    this.buildRoad();
    mark("buildRoad");
    this.safe("buildCartPaths", () => this.buildCartPaths());
    mark("buildCartPaths");
    this.safe("buildWater", () => this.buildWater());
    mark("buildWater");
    this.safe("buildHoles", () => this.buildHoles());
    mark("buildHoles");
    this.buildBuildings();
    mark("buildBuildings");
    this.buildClubhouseEntry();
    mark("buildClubhouseEntry");
    this.buildPool();
    mark("buildPool");
    this.buildTennis();
    mark("buildTennis");
    this.buildParking();
    mark("buildParking");
    this.buildRange();
    mark("buildRange");
    this.buildHorseFarm();
    mark("buildHorseFarm");
    loads.push(this.buildTrees()); // after decks / courts / lot exist so landscaping lidar returns on hardscape are dropped
    mark("buildTrees");
    this.safe("buildFences", () => this.buildFences());
    mark("buildFences");
    this.safe("buildEntranceSign", () => this.buildEntranceSign());
    mark("buildEntranceSign");
    this.safe("buildGrass", () => this.buildGrass());
    mark("buildGrass");
    void this.heroPines();
    const skip = new Set<THREE.Object3D>([...this.flags, ...this.waterMeshes, this.poolClub.group, this.horse.group, this.forest.group, this.clubFallback]);
    if (this.grass) skip.add(this.grass.mesh);
    this.batchStatic(skip);
    // a failed texture / data load must degrade (flat colours) rather than reject the whole world
    this.ready = Promise.all(loads.map((p) => p.catch((e) => console.warn("[open world] a world layer failed to load, continuing", e)))).then(() => undefined);
  }
  /** decorative layers must never take the whole world down: log and carry on without them */
  private safe(name: string, fn: () => void): void { try { fn(); } catch (e) { console.warn("[open world] " + name + " failed, continuing without it", e); } }
  // ---------------- queries ----------------
  /** walkable / drivable ground height incl. the bridge deck, pool floor, pool deck and tennis plateaus */
  groundAt(e: number, n: number): number {
    for (const p of this.platforms) {
      if (p.kind === "flat") { if (p.b && (e < p.b.eMin || e > p.b.eMax || n < p.b.nMin || n > p.b.nMax)) continue; if (pointInPoly(p.poly!, e, n)) return p.y; }
      else {
        const de = e - p.c![0], dn = n - p.c![1], ca = Math.cos(p.ang!), sa = Math.sin(p.ang!);
        if (Math.abs(de * ca + dn * sa) <= p.hl! && Math.abs(-de * sa + dn * ca) <= p.hw!) return p.y;
      }
    }
    const bp = this.bridgeY(e, n);
    if (bp !== null) return bp;
    return this.terrain.heightAt(e, n) + this.surfaceLift(e, n);
  }
  /** the draped road ribbon (+0.24 m) and parking-lot skin (+0.1 m) sit above the DEM: tyres and boots ride on top of them */
  private surfaceLift(e: number, n: number): number {
    const rn = this.road.near(e, n, 12);
    if (rn) { const k = (this.road.widthAt(rn.along) / 2 + 0.2 - rn.dist) / 0.7; if (k > 0) return 0.24 * Math.min(1, k) + 0.02; }
    if (pointInPoly(this.data.parking.poly, e, n)) return 0.1 + 0.02;
    return 0;
  }
  private bridgeY(e: number, n: number): number | null {
    const be = this.data.road.bridge.EN;
    if (Math.abs(e - be[0]) > 30 || Math.abs(n - be[1]) > 30) return null;
    const p = this.road.project(e, n);
    if (p.along < this.bridge.a0 || p.along > this.bridge.a1 || p.dist > this.road.widthAt(p.along) / 2 + 0.6) return null;
    const t = (p.along - this.bridge.a0) / (this.bridge.a1 - this.bridge.a0);
    return this.bridge.y0 + (this.bridge.y1 - this.bridge.y0) * t + 0.35;
  }
  /** water surface where a walker can swim (pool / spa), else null */
  waterAt(e: number, n: number): number | null {
    if (pointInPoly(this.data.pool.main.poly, e, n)) return this.poolY;
    if (pointInPoly(this.data.pool.spa.poly, e, n)) return this.poolY + 0.05;
    return null;
  }
  inPool(e: number, n: number): boolean { return pointInPoly(this.data.pool.main.poly, e, n); }
  /** push a circle of radius r out of every solid (buildings, trunks, fences, loungers, bar, walls) */
  collide(e: number, n: number, r: number, ignore?: (tag: string) => boolean): EN { return this.col.resolve(e, n, r, ignore); }
  inPoolClub(e: number, n: number, pad = 0): boolean { const b = this.poolBox; return e > b.eMin - pad && e < b.eMax + pad && n > b.nMin - pad && n < b.nMax + pad; }
  blocked(e: number, n: number): boolean {
    for (const b of this.blockers) { if (b.off || e < b.b.eMin || e > b.b.eMax || n < b.b.nMin || n > b.b.nMax) continue; if (pointInPoly(b.poly, e, n)) return true; }
    return false;
  }
  /** the live sun-shadow frustum (centre + half size): baked far crown shadows fade in beyond it */
  shadowFocus(p: THREE.Vector3, half: number): void { this.gu.uShFocus.value.set(p.x, p.z, half, 1); }
  /** per-frame view work: forest LOD repack, grass carpet refill around the player */
  view(cam: THREE.PerspectiveCamera, player: THREE.Vector3, shadowHalf: number): void {
    this.forest.update(cam, player, shadowHalf);
    this.grass?.focus(player.x, -player.z, player.y);
  }
  update(dt: number, t: number): void {
    this.time.value = t;
    for (let i = 0; i < this.flags.length; i++) { const f = this.flags[i]!; f.rotation.y = Math.sin(t * 2.1 + i) * 0.25; f.scale.x = 1 + Math.sin(t * 6 + i) * 0.05; }
    this.poolClub.update(dt, t);
    this.horse.update(dt, t);
  }
  /** GTA-style see-through: trees between the camera and the player (or hugging the camera) fold away */
  occludeTrees(cam: THREE.Vector3, target: THREE.Vector3): void {
    if (!this.forest) return;
    const ce = cam.x, cn = -cam.z, pe = target.x, pn = -target.z;
    const L = Math.hypot(pe - ce, pn - cn), hid = new Set<OwTree>();
    for (let k = 0; k <= Math.ceil(L / 4); k++) {
      const u = L > 0 ? Math.min(1, (k * 4) / L) : 0, e = ce + (pe - ce) * u, n = cn + (pn - cn) * u;
      for (const t of this.forest.near(e, n, 9)) {
        if (hid.has(t)) continue;
        const d = segDist([pe, pn], [ce, cn], t.e, t.n);
        const crown = Math.max(1.6, t.r);
        if ((d.d < crown && d.t > 0.04 && t.y + t.h > Math.min(cam.y, target.y)) || Math.hypot(t.e - ce, t.n - cn) < crown + 1.5) hid.add(t);
      }
    }
    const old = this.forest.hidden;
    let same = old.size === hid.size; if (same) for (const t of hid) if (!old.has(t)) { same = false; break; }
    if (!same) { this.forest.hidden = hid; this.forestDirty = true; }
  }
  forestDirty = false;
  /** merge every static mesh by material (windows, signs, props, courts...) to keep draw calls low */
  batchStatic(skip: Set<THREE.Object3D>): number {
    this.scene.updateMatrixWorld(true);
    const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const remove: THREE.Mesh[] = [];
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || Array.isArray(m.material) || skip.has(m) || m.name.startsWith("terrain") || m.renderOrder !== 0 || (m.material as THREE.Material).transparent || m.geometry.getAttribute("aDepth")) return;
      let a: THREE.Object3D | null = m; let ok = true; while (a) { if (skip.has(a)) { ok = false; break; } a = a.parent; } if (!ok) return;
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrixWorld);
      if (!g.getAttribute("uv")) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute("position").count * 2), 2));
      for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal" && k !== "uv") g.deleteAttribute(k);
      if (!g.getAttribute("normal")) g.computeVertexNormals();
      let list = groups.get(m.material); if (!list) { list = []; groups.set(m.material, list); }
      list.push(g); remove.push(m);
    });
    let n = 0;
    for (const [mat, list] of groups) {
      if (list.length < 2) { continue; }
      const merged = mergeGeometries(list);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat); mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = "batch"; this.scene.add(mesh); n++;
      for (const g of list) g.dispose();
    }
    const merged = new Set([...groups].filter(([, l]) => l.length >= 2).map(([m]) => m));
    for (const m of remove) if (merged.has(m.material as THREE.Material)) m.removeFromParent();
    return n;
  }
  // ---------------- sky ----------------
  private buildSky(): THREE.Mesh {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }",
      fragmentShader: [ATMOS_GLSL, CUMULUS_GLSL, "varying vec3 vDir;",
        "float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }",
        "void main(){ vec3 d = normalize(vDir); vec3 c = atmSky(d); c = cumulus(d, c); gl_FragColor = vec4(c, 1.0);",
        " #include <tonemapping_fragment>", " #include <colorspace_fragment>", " gl_FragColor.rgb += (hash(gl_FragCoord.xy) - 0.5) / 255.0; }"].join("\n"),
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(60000, 48, 24), mat);
    sky.renderOrder = -10; sky.frustumCulled = false;
    sky.onBeforeRender = (_r, _s, cam) => { sky.position.copy(cam.position); };
    this.scene.add(sky);
    return sky;
  }
  // ---------------- terrain ----------------
  private texLoader = new THREE.TextureLoader();
  private loadTex(file: string): Promise<THREE.Texture> {
    return new Promise((res, rej) => this.texLoader.load(bust(this.base + file), (t) => { this.shrinkForMobile(t); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy()); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; res(t); }, undefined, rej));
  }
  /** phones: halve the big NAIP aerials (~40 MB of GPU memory each at 0.5 m/px); iOS Safari kills tabs that run out */
  private shrinkForMobile(t: THREE.Texture): void {
    const im = t.image as HTMLImageElement | undefined;
    if (!this.mobile || !im || !im.width || im.width < 1800 || typeof document === "undefined") return;
    try {
      const cv = document.createElement("canvas"); cv.width = Math.round(im.width / 2); cv.height = Math.round(im.height / 2);
      const g = cv.getContext("2d"); if (!g) return;
      g.drawImage(im, 0, 0, cv.width, cv.height); t.image = cv; t.needsUpdate = true;
    } catch { /* keep the full-size image */ }
  }
  private grid(nu: number, nv: number, at: (i: number, j: number) => { e: number; n: number; y: number; u: number; v: number }, keep?: (i: number, j: number) => boolean): THREE.BufferGeometry {
    const pos = new Float32Array(nu * nv * 3), uv = new Float32Array(nu * nv * 2);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const k = j * nu + i, p = at(i, j);
      pos[k * 3] = p.e; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = -p.n; uv[k * 2] = p.u; uv[k * 2 + 1] = p.v;
    }
    const idx: number[] = [];
    for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++) {
      if (keep && !keep(i, j)) continue;
      const a = j * nu + i, b = a + 1, c = a + nu, d = c + 1;
      // rows advance north->south or south->north depending on caller; keep both windings consistent by checking later
      idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
  private naipMat(tex: THREE.Texture | null, tint = 0.62): THREE.MeshStandardMaterial {
    const m = std({ color: new THREE.Color(tint, tint, tint * 0.97), roughness: 0.93, metalness: 0 });
    if (tex) m.map = tex;
    // NAIP is ~0.6 m and photo-flat: lift its saturation a touch and add world-space micro variation (turf clumps / soil)
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vOwW;").replace("#include <project_vertex>", "#include <project_vertex>\nvOwW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vOwW;\nfloat owH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat owN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(owH(i), owH(i + vec2(1, 0)), f.x), mix(owH(i + vec2(0, 1)), owH(i + vec2(1, 1)), f.x), f.y); }")
        .replace("#include <map_fragment>", "#include <map_fragment>\n{ vec3 c = diffuseColor.rgb; float l = dot(c, vec3(0.299, 0.587, 0.114)); c = mix(vec3(l), c, 1.16) * 1.1;\n  float dd = length(vOwW - cameraPosition); float k = 1.0 - smoothstep(25.0, 140.0, dd);\n  float n = owN(vOwW.xz * 1.7) * 0.6 + owN(vOwW.xz * 0.37) * 0.4; float g = owN(vOwW.xz * 6.0), f = owN(vOwW.xz * 19.0);\n  float kn = 1.0 - smoothstep(6.0, 45.0, dd);\n  c *= mix(1.0, 0.84 + 0.28 * n + 0.1 * g, k) * mix(1.0, 0.88 + 0.24 * f, kn); diffuseColor.rgb = c; }");
    };
    return m;
  }
  private async buildTerrain(): Promise<void> {
    const d = this.data, tr = this.terrain;
    const pa = d.assets.propertyNaip, ca = d.assets.corridorNaip;
    const pool = d.pool.main.poly;
    // property: 2 m lidar DEM meshed at 2 m near the clubhouse / range core is too heavy for phones; 4 m everywhere, 2 m sampled heights
    const P = tr.property, st = this.mobile ? 4 : 2;
    const nu = Math.floor((P.eMax - P.eMin) / st) + 1, nv = Math.floor((P.nMax - P.nMin) / st) + 1;
    const poolB = polyBounds([...pool, ...d.pool.spa.poly]);
    const pg = this.grid(nu, nv, (i, j) => {
      const e = P.eMin + i * st, n = P.nMin + j * st;
      let y = tr.heightAt(e, n);
      if (e > poolB.eMin - st && e < poolB.eMax + st && n > poolB.nMin - st && n < poolB.nMax + st) y = Math.min(y, this.poolFloor - 0.6);
      else if (this.inPoolClub(e, n, -0.5)) y = Math.min(y, this.poolL.deckY - 0.15);
      return { e, n, y, u: (e - pa.eMin) / (pa.eMax - pa.eMin), v: (n - pa.nMin) / (pa.nMax - pa.nMin) };
    });
    const pm = new THREE.Mesh(pg, groundMaterial(this.gu, null, 0.62)); pm.receiveShadow = true; pm.name = "terrain-property";
    this.scene.add(pm);
    // corridor: 8 m mesh over the wider DEM, holes where the property mesh already is
    const C = tr.corridor, cs = 8;
    const cu = Math.floor((C.eMax - C.eMin) / cs) + 1, cv = Math.floor((C.nMax - C.nMin) / cs) + 1;
    const ce = (i: number) => C.eMin + i * cs, cn = (j: number) => C.nMin + j * cs;
    const cg = this.grid(cu, cv, (i, j) => {
      const e = ce(i), n = cn(j), ins = P.inset(e, n);
      return { e, n, y: tr.heightAt(e, n) - (ins > -2 ? 0.7 : 0), u: (e - ca.eMin) / (ca.eMax - ca.eMin), v: (n - ca.nMin) / (ca.nMax - ca.nMin) };
    }, (i, j) => Math.min(P.inset(ce(i), cn(j)), P.inset(ce(i + 1), cn(j + 1)), P.inset(ce(i), cn(j + 1)), P.inset(ce(i + 1), cn(j))) < 10);
    const cm = new THREE.Mesh(cg, groundMaterial(this.gu, null, 0.72)); cm.receiveShadow = true; cm.name = "terrain-corridor";
    this.scene.add(cm);
    const [pt, ct] = await Promise.all([this.loadTex(pa.file), this.loadTex(ca.file)]);
    (pm.material as THREE.MeshStandardMaterial).map = pt; (pm.material as THREE.MeshStandardMaterial).needsUpdate = true;
    (cm.material as THREE.MeshStandardMaterial).map = ct; (cm.material as THREE.MeshStandardMaterial).needsUpdate = true;
    this.sageSpots = this.findSage(pt);
    if (this.heroLib) this.buildSage(this.heroLib);
  }
  private sageSpots: [number, number][] = [];
  private sageBuilt = false;
  private heroLib: HeroLib | null = null;
  /** the course's 10 m mid ring and the 300 m Bitterroot / Sapphire backdrop (from course-shared.json) */
  private buildFar(): void {
    const s = this.shared; if (!s) return;
    const tr = this.terrain;
    const inDem = (e: number, n: number, m: number) => tr.property.inset(e, n) > m || tr.corridor.inset(e, n) > m;
    const md = s.data.mid, bd = s.data.backdrop;
    const midAt = (e: number, n: number) => {
      const fu = (e - md.e0) / md.step, fv = (n - md.n0) / md.step;
      const cu = Math.max(0, Math.min(md.nu - 1.001, fu)), cv = Math.max(0, Math.min(md.nv - 1.001, fv));
      const i = Math.floor(cu), j = Math.floor(cv), a = cu - i, b = cv - j, h = s.midH, p = j * md.nu + i;
      return (h[p]! * (1 - a) + h[p + 1]! * a) * (1 - b) + (h[p + md.nu]! * (1 - a) + h[p + md.nu + 1]! * a) * b;
    };
    const inMid = (e: number, n: number, m: number) => e > md.e0 + m && e < md.e0 + (md.nu - 1) * md.step - m && n > md.n0 + m && n < md.n0 + (md.nv - 1) * md.step - m;
    const midTex = this.texLoader.load(bust(this.base + md.tex), (t) => { t.colorSpace = THREE.SRGBColorSpace; });
    const mg = this.grid(md.nu, md.nv, (i, j) => { const e = md.e0 + i * md.step, n = md.n0 + j * md.step; return { e, n, y: midAt(e, n) - (inDem(e, n, -12) ? 2.5 : 0.3), u: i / (md.nu - 1), v: j / (md.nv - 1) }; },
      (i, j) => !inDem(md.e0 + (i + 0.5) * md.step, md.n0 + (j + 0.5) * md.step, 14));
    const mm = new THREE.Mesh(mg, this.naipMat(midTex, 0.58)); mm.receiveShadow = true; this.scene.add(mm);
    const bTex = this.texLoader.load(bust(this.base + bd.tex), (t) => { t.colorSpace = THREE.SRGBColorSpace; });
    const bg = this.grid(bd.nu, bd.nv, (i, j) => {
      const e = bd.e0 + i * bd.step, n = bd.n0 + j * bd.step;
      let y = inMid(e, n, 20) ? midAt(e, n) - 12 : s.backdropH[j * bd.nu + i]!;
      // the coarse 300 m backdrop must never poke through the lidar property / corridor DEM (it buried Stock Farm Rd)
      if (inDem(e, n, -bd.step)) y = Math.min(y, (inMid(e, n, 0) ? midAt(e, n) : tr.heightAt(e, n)) - 18);
      return { e, n, y, u: i / (bd.nu - 1), v: j / (bd.nv - 1) };
    }, (i, j) => {
      const e0 = bd.e0 + i * bd.step, n0 = bd.n0 + j * bd.step, e1 = e0 + bd.step, n1 = n0 + bd.step;
      if (inDem(e0, n0, 0) && inDem(e1, n0, 0) && inDem(e0, n1, 0) && inDem(e1, n1, 0) && inDem((e0 + e1) / 2, (n0 + n1) / 2, 0)) return false; // fully under the DEM: cut
      return !inMid(e1, n1, 0) || !inMid(e0, n0, 0);
    });
    const bmat = new THREE.MeshLambertMaterial({ map: bTex, color: new THREE.Color(0.58, 0.58, 0.58) });
    bmat.onBeforeCompile = (sh) => {
      sh.uniforms.uSnow = { value: 1150 };
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vSW; varying vec3 vSN;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvSW = (modelMatrix * vec4(transformed, 1.0)).xyz; vSN = normalize(mat3(modelMatrix) * objectNormal);");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vSW; varying vec3 vSN; uniform float uSnow;")
        .replace("#include <map_fragment>", "#include <map_fragment>\nfloat sn = smoothstep(uSnow, uSnow + 380.0, vSW.y + sin(vSW.x * 0.004) * 90.0 + sin(vSW.z * 0.006) * 70.0) * smoothstep(0.45, 0.8, vSN.y);\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.45, 1.48, 1.55), sn * 0.85);");
    };
    this.scene.add(new THREE.Mesh(bg, bmat));
  }
  // ---------------- ribbons ----------------
  private ribbon(pts: EN[], width: (along: number) => number, lift: number, step: number, texLen: number, yAt?: (e: number, n: number, along: number) => number): THREE.BufferGeometry {
    // resample
    const s: { e: number; n: number; a: number }[] = [];
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const k = Math.max(1, Math.ceil(L / step));
      for (let q = 0; q < k; q++) s.push({ e: a[0] + ((b[0] - a[0]) * q) / k, n: a[1] + ((b[1] - a[1]) * q) / k, a: acc + (L * q) / k });
      acc += L;
    }
    const last = pts[pts.length - 1]!; s.push({ e: last[0], n: last[1], a: acc });
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i < s.length; i++) {
      const p = s[i]!, p0 = s[Math.max(0, i - 1)]!, p1 = s[Math.min(s.length - 1, i + 1)]!;
      let te = p1.e - p0.e, tn = p1.n - p0.n; const tl = Math.hypot(te, tn) || 1; te /= tl; tn /= tl;
      const w = width(p.a) / 2, re = tn, rn = -te;
      for (const sd of [-1, 1]) {
        const e = p.e + re * w * sd, n = p.n + rn * w * sd;
        const y = (yAt ? yAt(e, n, p.a) : this.terrain.heightAt(e, n)) + lift;
        pos.push(e, y, -n); uv.push(sd < 0 ? 0 : 1, p.a / texLen);
      }
      if (i > 0) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    // ensure normals face up (winding depends on travel direction)
    const nrm = g.getAttribute("normal") as THREE.BufferAttribute;
    if (nrm.count && nrm.getY(0) < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]!; idx[i + 1] = idx[i + 2]!; idx[i + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
    return g;
  }
  private buildRoad(): void {
    const r = this.road, pts = r.pts;
    const yAt = (e: number, n: number, a: number) => {
      if (a >= this.bridge.a0 && a <= this.bridge.a1) { const t = (a - this.bridge.a0) / (this.bridge.a1 - this.bridge.a0); return this.bridge.y0 + (this.bridge.y1 - this.bridge.y0) * t + 0.35; }
      return this.terrain.heightAt(e, n);
    };
    const off = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
    void off;
    const shoulder = new THREE.Mesh(this.ribbon(pts, (a) => r.widthAt(a) + 3.6, 0.16, 3, 6, yAt), roadMaterial("shoulder", this.ru));
    shoulder.receiveShadow = true; shoulder.name = "road-shoulder"; this.scene.add(shoulder);
    // split into gravel / asphalt spans by OSM surface
    const spans: { from: number; to: number; gravel: boolean }[] = [];
    for (let a = 0; a < r.length; a += 10) { const g = r.surfaceAt(a) === "gravel"; const l = spans[spans.length - 1]; if (l && l.gravel === g) l.to = a + 10; else spans.push({ from: a, to: a + 10, gravel: g }); }
    for (const sp of spans) {
      const sub: EN[] = [];
      for (let a = sp.from; a <= Math.min(r.length, sp.to); a += 3) { const p = r.pointAt(a); sub.push([p.e, p.n]); }
      if (sub.length < 2) continue;
      const g = this.ribbon(sub, (a) => r.widthAt(a + sp.from), 0.24, 3, sp.gravel ? 7 : 10, (e, n, a) => yAt(e, n, a + sp.from));
      const m = new THREE.Mesh(g, roadMaterial(sp.gravel ? "gravel" : "asphalt", this.ru));
      m.receiveShadow = true; m.name = sp.gravel ? "road-gravel" : "road-asphalt"; this.scene.add(m);
    }
    // District Canal bridge: concrete deck + timber rails + abutments
    const b0 = r.pointAt(this.bridge.a0), b1 = r.pointAt(this.bridge.a1);
    const mid = r.pointAt((this.bridge.a0 + this.bridge.a1) / 2);
    const L = this.bridge.a1 - this.bridge.a0, wv = r.widthAt((this.bridge.a0 + this.bridge.a1) / 2) + 1.6, y = (this.bridge.y0 + this.bridge.y1) / 2 + 0.35;
    const grp = new THREE.Group(); grp.position.set(mid.e, y, -mid.n); grp.rotation.y = -mid.heading * Math.PI / 180;
    const conc = std({ color: "#b9b3a6", roughness: 0.9, map: T.concreteTex() }), timber = std({ color: "#6b4a2e", roughness: 0.85 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(wv, 0.6, L), conc); deck.position.y = -0.32; deck.castShadow = deck.receiveShadow = true; grp.add(deck);
    for (const sd of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, L), timber); rail.position.set(sd * (wv / 2 - 0.1), 0.85, 0); rail.castShadow = true; grp.add(rail);
      for (let z = -L / 2; z <= L / 2; z += 2.4) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.95, 0.2), timber); p.position.set(sd * (wv / 2 - 0.1), 0.45, z); p.castShadow = true; grp.add(p); }
    }
    for (const z of [-L / 2, L / 2]) { const ab = new THREE.Mesh(new THREE.BoxGeometry(wv + 1, 4, 1.2), conc); ab.position.set(0, -2.3, z); grp.add(ab); }
    this.scene.add(grp);
    void b0; void b1;
  }
  private buildCartPaths(): void {
    const gs: THREE.BufferGeometry[] = [];
    for (const c of this.data.cartPaths) if (c.pts.length >= 2) gs.push(this.ribbon(c.pts, () => 2.4, 0.14, 2.5, 4));
    if (!gs.length) return;
    const m = new THREE.Mesh(mergeGeometries(gs), roadMaterial("path", this.ru));
    m.receiveShadow = true; m.name = "cart-paths"; this.scene.add(m);
  }
  // ---------------- polygons ----------------
  private shape(poly: EN[]): THREE.Shape { const s = new THREE.Shape(); poly.forEach(([e, n], i) => (i ? s.lineTo(e, n) : s.moveTo(e, n))); return s; }
  /** flat polygon mesh at height y (shape in E/N rotated into the x/-z plane) */
  private flatPoly(poly: EN[], y: number, mat: THREE.Material): THREE.Mesh {
    const g = new THREE.ShapeGeometry(this.shape(poly)); g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; return m;
  }
  /** polygon draped on the DEM on a cell grid (for stripes / parking / overlays) */
  private drapedPoly(poly: EN[], cell: number, lift: number, mat: THREE.Material, uvOf: (e: number, n: number) => [number, number]): THREE.Mesh {
    const b = polyBounds(poly), pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const nu = Math.ceil((b.eMax - b.eMin) / cell) + 1, nv = Math.ceil((b.nMax - b.nMin) / cell) + 1;
    const vid = new Map<number, number>();
    const v = (i: number, j: number) => {
      const k = j * nu + i; let id = vid.get(k);
      if (id === undefined) { const e = b.eMin + i * cell, n = b.nMin + j * cell; id = pos.length / 3; pos.push(e, this.terrain.heightAt(e, n) + lift, -n); uv.push(...uvOf(e, n)); vid.set(k, id); }
      return id;
    };
    for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++) {
      if (!pointInPoly(poly, b.eMin + (i + 0.5) * cell, b.nMin + (j + 0.5) * cell)) continue;
      const a = v(i, j), bb = v(i + 1, j), c = v(i, j + 1), d = v(i + 1, j + 1);
      idx.push(a, bb, c, bb, d, c);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; return m;
  }
  private polyMinY(poly: EN[]): number { const b = polyBounds(poly); let y = Infinity; for (let e = b.eMin; e <= b.eMax; e += 2) for (let n = b.nMin; n <= b.nMax; n += 2) if (pointInPoly(poly, e, n)) y = Math.min(y, this.terrain.heightAt(e, n)); return Number.isFinite(y) ? y : this.terrain.heightAt(...polyCenter(poly)); }
  private polyMaxY(poly: EN[], pad = 0): number { const b = polyBounds(poly); let y = -Infinity; for (let e = b.eMin - pad; e <= b.eMax + pad; e += 1.5) for (let n = b.nMin - pad; n <= b.nMax + pad; n += 1.5) y = Math.max(y, this.terrain.heightAt(e, n)); return y; }
  private buildWater(): void {
    const time = this.time;
    for (const w of this.data.water) {
      if (w.poly.length < 3) continue;
      const b = polyBounds(w.poly), area = Math.abs(signedArea(w.poly));
      let per = 0; for (let i = 1; i < w.poly.length; i++) per += Math.hypot(w.poly[i]![0] - w.poly[i - 1]![0], w.poly[i]![1] - w.poly[i - 1]![1]);
      const canal = (w.id ?? "").toLowerCase().includes("canal") || area / (per * per + 1e-6) < 0.012;
      const y = (w.y ?? this.polyMinY(w.poly)) + 0.3;
      const cell = Math.max(1.5, Math.min(6, Math.sqrt(((b.eMax - b.eMin) * (b.nMax - b.nMin)) / 60000)));
      const m = new THREE.Mesh(waterGeometry(w.poly, y, (e, n) => this.terrain.heightAt(e, n), cell, 1.5), waterMaterial(canal ? "canal" : "pond", time));
      m.name = canal ? "water-canal" : "water-pond"; m.receiveShadow = true; m.renderOrder = 1;
      this.scene.add(m); this.waterMeshes.push(m);
    }
  }
  // ---------------- holes: pins, A-frame tee markers, hole signs ----------------
  private buildHoles(): void {
    const pole = std({ color: "#f3efe6", roughness: 0.4 }), flagM = std({ color: "#b8693d", roughness: 0.6, side: THREE.DoubleSide }), wood = std({ color: "#7a5332", roughness: 0.85 }), brassM = std({ color: "#c9a45c", roughness: 0.35, metalness: 1 });
    const aframe = (() => { const a = new THREE.BoxGeometry(0.08, 0.5, 0.5); const g1 = a.clone(); g1.rotateX(0.5); g1.translate(0, 0.22, 0.1); const g2 = a.clone(); g2.rotateX(-0.5); g2.translate(0, 0.22, -0.1); return mergeGeometries([g1, g2]); })();
    for (const h of this.data.holes) {
      const py = this.terrain.heightAt(h.pinEN[0], h.pinEN[1]);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.3, 6), pole); p.position.copy(W(h.pinEN[0], h.pinEN[1], py + 1.15)); p.castShadow = true; this.scene.add(p);
      const fg = new THREE.PlaneGeometry(0.75, 0.5); fg.translate(0.375, 0, 0);
      const f = new THREE.Mesh(fg, flagM); f.position.copy(W(h.pinEN[0], h.pinEN[1], py + 2.0)); f.castShadow = true; this.scene.add(f); this.flags.push(f);
      const cup = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.054, 16), std({ color: "#fff" })); cup.rotation.x = -Math.PI / 2; cup.position.copy(W(h.pinEN[0], h.pinEN[1], py + 0.03)); this.scene.add(cup);
      // wooden A-frame tee markers either side of the Gold tee + a brass-on-pine hole sign
      const [re, rn] = h.right, [fe, fn] = h.fwd;
      for (const s of [-1, 1]) {
        const e = h.teeEN[0] + re * s * 3.5, n = h.teeEN[1] + rn * s * 3.5;
        const m = new THREE.Mesh(aframe, wood); m.position.copy(W(e, n, this.terrain.heightAt(e, n))); m.rotation.y = -Math.atan2(fe, fn); m.castShadow = true; this.scene.add(m);
      }
      const se = h.teeEN[0] - fe * 4 + re * 6, sn = h.teeEN[1] - fn * 4 + rn * 6, sy = this.terrain.heightAt(se, sn);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.3, 0.14), wood); post.position.copy(W(se, sn, sy + 0.65)); this.scene.add(post);
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.06), [wood, wood, wood, wood, new THREE.MeshStandardMaterial({ map: T.signTex(["HOLE " + h.n, "PAR " + h.par + " · " + (h.yards.gold ?? "") + " YDS"], 256, 160), roughness: 0.6 }), wood]);
      board.position.copy(W(se, sn, sy + 1.3)); board.rotation.y = -Math.atan2(fe, fn) + Math.PI; board.castShadow = true; this.scene.add(board);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.04, 0.1), brassM); cap.position.copy(W(se, sn, sy + 1.6)); cap.rotation.y = board.rotation.y; this.scene.add(cap);
    }
  }
  // ---------------- lidar trees: hero ponderosa LODs up close, pine cards far out (one repacked instanced set) ----------------
  private buildTrees(): Promise<void> {
    const tr = this.terrain, H = this.horseL;
    const keep = (e: number, n: number) => {
      if (e < tr.eMin + 5 || e > tr.eMax - 5 || n < tr.nMin + 5 || n > tr.nMax - 5) return false;
      if (this.road.onRoad(e, n, 1.5) || this.hardscape(e, n)) return false;
      if (inRect(H.arena, e, n, 5) || inRect(H.barn, e, n, 5) || inRect(H.paddock, e, n, 1.5)) return false;
      return !this.inPoolClub(e, n, 1.5);
    };
    const trees = makeTrees(this.data.trees as [number, number, number, number][], (e, n) => tr.heightAt(e, n), keep);
    const atlas = this.texLoader.load(bust(this.base + "tex/pines.webp"));
    atlas.colorSpace = THREE.SRGBColorSpace; atlas.generateMipmaps = true; atlas.anisotropy = 4;
    this.forest = new OwForest(trees, atlas, this.time, this.mobile);
    this.scene.add(this.forest.group);
    for (const t of trees) this.col.addCircle(t.e, t.n, Math.min(0.75, 0.22 + t.h * 0.014), "tree");
    this.stats.trees = trees.length;
    if (this.splat) {
      const sh = bakeTreeShadows(trees, new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z), { eMin: this.splat.eMin, nMin: this.splat.nMin, w: this.splat.w, h: this.splat.h }, 2);
      if (sh) this.gu.uTreeSh.value = sh;
    }
    // the sculpted pines / sage / boulders stream in AFTER the world is playable (card trees are already placed): never block \`ready\` on them
    void loadHeroLib(this.base).then((lib) => {
      if (!lib) return;
      this.forest.attachHero(lib, this.pbr);
      this.heroLib = lib; this.buildSage(lib); // no-op until the NAIP sage scan lands (whichever finishes last builds)
    }).catch((e) => console.warn("hero foliage unavailable", e));
    return Promise.resolve();
  }
  /** NAIP-derived Big Sagebrush: silvery low-saturation pixels on the 0.5 m property imagery outside fairways / roads */
  /** decks, courts, the lot and building pads: nothing grows there */
  private hardscape(e: number, n: number): boolean {
    if (pointInPoly(this.data.parking.poly, e, n)) return true;
    if (Math.abs(this.groundAt(e, n) - this.terrain.heightAt(e, n)) > 0.25) return true;
    return this.blocked(e, n);
  }
  /** Blender hero ponderosas as landmark specimens: entrance, clubhouse lawns, parking edge, range */
  private async heroPines(): Promise<void> {
    const [a, b] = await Promise.all([this.loader.load("pineHeroA"), this.loader.load("pineHeroB")]);
    if (!a && !b) return;
    const ent = this.data.road.entrance, [fe, fn] = headingVec(ent.heading), re = fn, rn = -fe;
    const cand: EN[] = [[26, -16], [34, 15], [48, -21], [18, 23], [62, 19]].map(([u, v]) => [ent.EN[0] + fe * u! + re * v!, ent.EN[1] + fn * u! + rn * v!] as EN);
    cand.push([-426, 1100], [-430, 1088], [-414, 1118], [-366, 1110], [-352, 1098], [-388, 1153], [-296, 1128], [-436, 1060]);
    const sh = polyCenter(this.data.range.shed.poly); cand.push([sh[0] + 14, sh[1] + 12], [sh[0] - 15, sh[1] + 9], [sh[0] + 4, sh[1] - 16]);
    let k = 0;
    for (const [e, n] of cand) {
      if (this.road.onRoad(e, n, 4) || this.hardscape(e, n) || this.blocked(e, n) || this.inPoolClub(e, n, 3) || pointInPoly(this.data.parking.poly, e, n)) continue;
      if (this.col.clearance(e, n, 4) < 3) continue;
      const src = (k % 2 === 0 ? a : b) ?? a ?? b!; k++;
      const t = src.clone(true); const s2 = 0.9 + hash2(e, n) * 0.3;
      t.scale.setScalar(s2); t.rotation.y = hash2(n, e) * Math.PI * 2; t.position.set(e, this.terrain.heightAt(e, n) - 0.15, -n); t.name = "hero-pine";
      this.scene.add(t); this.col.addCircle(e, n, 0.55, "tree");
    }
    this.stats.heroPines = k;
  }
  /** NAIP-derived Big Sagebrush sites: silvery low-saturation pixels on the 0.5 m property imagery outside fairways / roads */
  private findSage(tex: THREE.Texture): [number, number][] {
    const img = tex.image as HTMLImageElement | undefined;
    if (!img || typeof document === "undefined") return [];
    const a = this.data.assets.propertyNaip, k = 4; // 2 m per sample
    const w = Math.floor(img.width / k), h = Math.floor(img.height / k);
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const g = cv.getContext("2d", { willReadFrequently: true }); if (!g) return [];
    g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    const mpp = (a.eMax - a.eMin) / w, cap = this.mobile ? 1500 : 4200;
    const spots: [number, number][] = [];
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, r = px[i]!, gg = px[i + 1]!, b = px[i + 2]!;
      const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), lum = (r + gg + b) / 3;
      if (lum < 85 || lum > 165 || mx - mn > 34 || gg < b - 6 || gg - r > 14) continue;
      if (rnd() > 0.07) continue;
      const e = a.eMin + (x + rnd()) * mpp, n = a.nMax - (y + rnd()) * mpp;
      if (this.road.onRoad(e, n, 2) || this.blocked(e, n) || this.hardscape(e, n) || this.inPoolClub(e, n, 4) || Math.hypot(e - this.data.clubhouse.door[0], n - this.data.clubhouse.door[1]) < 75) continue;
      const gc = this.ground.classify(e, n);
      if (gc === "water" || gc === "green" || gc === "road" || gc === "gravel" || gc === "path") continue;
      const sc = this.splatClass(e, n); if (sc === "mown" || sc === "sand") continue;
      spots.push([e, n]);
    }
    if (spots.length <= cap) return spots;
    const step = spots.length / cap; // even spatial thinning (no north-first bias)
    return Array.from({ length: cap }, (_, i) => spots[Math.floor(i * step)]!);
  }
  /** sculpted sagebrush (hero .glb) on the NAIP sage sites + granite boulders, in 192 m chunks so frustum culling works */
  private buildSage(lib: HeroLib): void {
    const mats = this.forest.mats; if (!mats || !this.sageSpots.length || this.sageBuilt) return;
    this.sageBuilt = true;
    const chunks = new Map<string, [number, number][]>();
    for (const s of this.sageSpots) { const k = Math.floor(s[0] / 192) + ":" + Math.floor(s[1] / 192); let l = chunks.get(k); if (!l) chunks.set(k, (l = [])); l.push(s); }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    for (const list of chunks.values()) for (const part of lib.sage) {
      const im = new THREE.InstancedMesh(part.geometry, part.material === "SageLeaves" ? mats.sageLeaves : mats.sageWood, list.length);
      list.forEach(([e, n], i) => {
        const r = hash2(e, n), s2 = 0.55 + r * 0.75;
        q.setFromAxisAngle(up, r * 40); sc.set(s2 * (0.9 + hash2(n, e) * 0.3), s2 * (0.75 + hash2(e * 1.3, n) * 0.4), s2);
        p.set(e, this.terrain.heightAt(e, n) - 0.05, -n); im.setMatrixAt(i, m4.compose(p, q, sc));
        im.setColorAt(i, col.setRGB(0.9 + r * 0.2, 0.92 + hash2(n * 0.7, e) * 0.16, 0.88 + r * 0.14));
      });
      im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); im.name = "sagebrush-" + part.material;
      this.scene.add(im);
    }
    this.stats.sage = this.sageSpots.length;
    // granite boulders on rocky native ground: every ~28th sage site
    const bs = this.sageSpots.filter((_, i) => i % 28 === 3);
    if (bs.length && lib.boulders.length) {
      const per = lib.boulders.map(() => [] as [number, number][]);
      bs.forEach((s, i) => per[i % per.length]!.push(s));
      per.forEach((list, k) => {
        if (!list.length) return;
        const im = new THREE.InstancedMesh(lib.boulders[k]!, mats.granite, list.length);
        list.forEach(([e, n], i) => { const r = hash2(n, e), s2 = 0.45 + r * 1.1; q.setFromAxisAngle(up, r * 20); sc.set(s2, s2 * (0.7 + r * 0.3), s2 * (0.9 + hash2(e, n) * 0.3)); p.set(e + 1.2, this.terrain.heightAt(e + 1.2, n) - s2 * 0.18, -n); im.setMatrixAt(i, m4.compose(p, q, sc)); this.col.addCircle(e + 1.2, n, s2 * 0.55, "boulder"); });
        im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); im.name = "boulders"; this.scene.add(im);
      });
      this.stats.boulders = bs.length;
    }
  }
  /** dominant splat class at a point (null outside the splat box) */
  splatClass(e: number, n: number): "mown" | "rough" | "native" | "sand" | "meadow" | "other" | null {
    const S = this.splat; if (!S) return null;
    const x = Math.floor(e - S.eMin), y = Math.floor(S.nMin + S.h - n);
    if (x < 0 || y < 0 || x >= S.w || y >= S.h) return null;
    const i = (y * S.w + x) * 4, a = S.pa, b = S.pb;
    const mown = a[i]!, rough = a[i + 1]!, nat = a[i + 2]!, sand = a[i + 3]!, mead = b[i + 1]!;
    const m = Math.max(mown, rough, nat, sand, mead);
    if (m < 90) return "other";
    return m === sand ? "sand" : m === mown ? "mown" : m === rough ? "rough" : m === nat ? "native" : "meadow";
  }
  /** player-following 3D grass / fescue carpet (meadows, rough, native bunchgrass; nothing on hardscape, greens or water) */
  private buildGrass(): void {
    const S = this.splat;
    const eMin = S ? S.eMin : this.terrain.eMin, nMin = S ? S.nMin : this.terrain.nMin;
    const w = S ? S.w : Math.ceil(this.terrain.eMax - this.terrain.eMin), h = S ? S.h : Math.ceil(this.terrain.nMax - this.terrain.nMin);
    const H = this.horseL;
    // range tee lines are mown hitting turf: no tall blades swallowing the golfer / balls
    const teeLines = [...this.data.range.north.strips.map((t) => offsetPoly(t.poly, 3)), offsetPoly(this.data.range.south.poly, 3)];
    const raster = new CodeRaster(eMin, nMin, w, h, (e, n) => {
      const rn = this.road.near(e, n, 12);
      if (rn && rn.dist < this.road.widthAt(rn.along) / 2 + 1.3) return GrassCode.None;
      if (this.inPoolClub(e, n, 0.5) || pointInPoly(this.data.parking.poly, e, n) || this.blocked(e, n)) return GrassCode.None;
      if (inRect(H.arena, e, n, 0.8) || inRect(H.barn, e, n, 1.5)) return GrassCode.None;
      if (teeLines.some((t) => pointInPoly(t, e, n))) return GrassCode.None;
      if (Math.abs(this.groundAt(e, n) - this.terrain.heightAt(e, n)) > 0.25) return GrassCode.None;
      const g = this.ground.classify(e, n);
      if (g === "water" || g === "green" || g === "path" || g === "road" || g === "gravel") return GrassCode.None;
      const c = this.splatClass(e, n);
      if (c === "mown" || c === "sand") return GrassCode.None;
      if (c === "rough") return GrassCode.Rough;
      if (c === "native") return hash2(e * 0.31, n * 0.27) > 0.5 ? GrassCode.Fescue : GrassCode.Sparse;
      if (c === "meadow" || g === "pasture") return GrassCode.Meadow;
      if (inRect(H.paddock, e, n, 0)) return GrassCode.Sparse;
      return g === "native" ? GrassCode.Fescue : GrassCode.Meadow;
    });
    this.grass = new GrassCarpet(grassSpec(this.mobile), (e, n) => raster.at(e, n) as GrassCode, (e, n) => this.terrain.heightAt(e, n), this.time);
    this.scene.add(this.grass.mesh);
  }
  // ---------------- buildings: OSM footprints extruded to lidar roof heights ----------------
  private buildBuildings(): void {
    const B = this.poolL.bar;
    // main clubhouse: the south (pool-side) wing stays procedural; the north entry wing is the Blender clubhouse
    // exterior (porch on the door), with a procedural fallback group shown until / unless the .glb streams in
    const main = this.data.clubhouse.buildings.find((b) => b.role === "clubhouse" && polyBounds(b.poly).nMax > 1105);
    const extra: OwBuilding[] = [];
    if (main) {
      const mb = polyBounds(main.poly), split = 1080.4;
      const rect = (e0: number, e1: number, n0: number, n1: number): EN[] => [[e0, n0], [e1, n0], [e1, n1], [e0, n1], [e0, n0]];
      extra.push({ ...main, poly: rect(mb.eMin, -378.0, mb.nMin + 0.2, split) });
      this.target = this.clubFallback;
      this.building({ ...main, poly: rect(-398.0, mb.eMax, split, mb.nMax) }, "club-fallback");
      this.target = null;
    }
    const all = [...this.data.buildings, ...this.data.clubhouse.buildings.filter((b) => b !== main), ...extra, this.data.range.shed].filter((b) => {
      const [ce, cn] = polyCenter(b.poly);
      return !(b.role === "clubhouse" && ce > B.e0 - 1 && ce < B.e1 + 9 && cn > B.n0 - 1 && cn < B.n1 + 1); // the open-air bar + cedar lodge replace it
    });
    for (const b of all) this.building(b);
    this.stats.buildings = all.length;
  }
  private target: THREE.Object3D | null = null;
  private addTo(...o: THREE.Object3D[]): void { (this.target ?? this.scene).add(...o); }
  /** procedural north clubhouse wing + entry porch: hidden once the Blender clubhouse exterior loads */
  readonly clubFallback = new THREE.Group();
  private building(b: OwBuilding, tag = "building"): void {
    const club = b.role === "clubhouse", shed = b.role === "range shed";
    const base = this.polyMinY(b.poly) - 0.6, top = b.y + Math.max(3.2, b.h);
    const wallH = Math.max(2.6, (top - b.y) * (club ? 0.55 : 0.58));
    const wallTex = club ? T.logWallTex() : T.sidingTex(shed ? "#3b2a1c" : b.role === "corridor" ? "#7c5b3c" : "#6b4a2e");
    const wm = std({ map: wallTex.clone(), roughness: 0.85 }); (wm.map as THREE.Texture).needsUpdate = true;
    const g = new THREE.ExtrudeGeometry(this.shape(b.poly), { depth: b.y + wallH - base, bevelEnabled: false });
    g.rotateX(-Math.PI / 2); g.translate(0, base, 0);
    // world-space UVs on the walls (logs run horizontally)
    const p = g.getAttribute("position") as THREE.BufferAttribute, uv = g.getAttribute("uv") as THREE.BufferAttribute, nrm = g.getAttribute("normal") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { const along = Math.abs(nrm.getX(i)) > Math.abs(nrm.getZ(i)) ? p.getZ(i) : p.getX(i); uv.setXY(i, along / 4, (p.getY(i) - b.y) / (club ? 2.4 : 3)); }
    const mesh = new THREE.Mesh(g, wm); mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = club ? "clubhouse" : "building";
    this.addTo(mesh);
    if (club) { // stacked-stone wainscot
      const sg = new THREE.ExtrudeGeometry(this.shape(offsetPoly(b.poly, 0.12)), { depth: b.y + 1.1 - base, bevelEnabled: false });
      sg.rotateX(-Math.PI / 2); sg.translate(0, base, 0);
      const sp = sg.getAttribute("position") as THREE.BufferAttribute, su = sg.getAttribute("uv") as THREE.BufferAttribute, sn = sg.getAttribute("normal") as THREE.BufferAttribute;
      for (let i = 0; i < sp.count; i++) { const along = Math.abs(sn.getX(i)) > Math.abs(sn.getZ(i)) ? sp.getZ(i) : sp.getX(i); su.setXY(i, along / 3, sp.getY(i) / 3); }
      const s = new THREE.Mesh(sg, std({ map: T.stoneTex(), roughness: 0.95 })); s.castShadow = s.receiveShadow = true; this.addTo(s);
    }
    // windows on the long walls (warm interiors)
    const ccw = signedArea(b.poly) > 0;
    const winM = std({ color: "#2b2118", emissive: new THREE.Color("#ffcf8a"), emissiveIntensity: club ? 0.55 : 0.25, roughness: 0.2, metalness: 0.3 });
    const trimM = std({ color: club ? "#3b2a1c" : "#2e2219", roughness: 0.8 });
    for (let i = 0; i < b.poly.length - 1; i++) {
      const a = b.poly[i]!, c = b.poly[i + 1]!, L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L < 5 || shed) continue;
      const te = (c[0] - a[0]) / L, tn = (c[1] - a[1]) / L, oe = ccw ? tn : -tn, on = ccw ? -te : te;
      const nW = Math.floor(L / 4.2);
      for (let k = 0; k < nW; k++) {
        const t = (k + 0.5) / nW, e = a[0] + (c[0] - a[0]) * t + oe * 0.07, n = a[1] + (c[1] - a[1]) * t + on * 0.12; // glass sits 2 cm proud of the trim (no z-fight / acne)
        const win = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.5), winM); win.position.set(e, b.y + Math.min(wallH * 0.55, 1.9), -n); win.rotation.y = Math.atan2(oe, -on) + Math.PI;
        win.lookAt(e + oe, b.y + Math.min(wallH * 0.55, 1.9), -(n + on));
        this.addTo(win);
        const fr = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.7, 0.06), trimM); fr.position.copy(win.position); fr.quaternion.copy(win.quaternion); fr.translateZ(-0.05); this.addTo(fr);
      }
    }
    this.roof(b, b.y + wallH, top, club || b.role === "house");
    this.blockers.push({ poly: b.poly, b: polyBounds(b.poly), tag });
    this.col.addPoly(b.poly, tag);
  }
  /** gable roof over the footprint's oriented bounding box (ridge on the long axis), dark standing seam */
  private roof(b: OwBuilding, eave: number, top: number, hip: boolean): void {
    const { c, ang, len, wid } = orientedRect(b.poly);
    const oh = 0.7, L = len + oh * 2, Wd = wid + oh * 2, rise = Math.max(1.2, Math.min(top - eave, Wd * 0.45));
    const ridgeIn = hip ? Wd * 0.28 : 0;
    const hl = L / 2, hw = Wd / 2;
    const v = [[-hl, 0, -hw], [hl, 0, -hw], [hl, 0, hw], [-hl, 0, hw], [-hl + ridgeIn, rise, 0], [hl - ridgeIn, rise, 0]];
    const tri = [[0, 5, 1], [0, 4, 5], [2, 4, 3], [2, 5, 4], [1, 5, 2], [3, 4, 0]]; // CCW from outside: normals face up / out
    const pos: number[] = [];
    for (const t of tri) for (const k of t) pos.push(...(v[k] as [number, number, number]));
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const uv: number[] = []; for (let i = 0; i < pos.length; i += 3) uv.push(pos[i]! / 3, (pos[i + 2]! + pos[i + 1]!) / 3);
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, std({ map: T.roofTex(), color: "#8f918f", roughness: 0.48, metalness: 0.55, envMapIntensity: 1.1 }));
    m.position.set(c[0], eave, -c[1]); m.rotation.y = ang; m.castShadow = true; m.receiveShadow = true; m.name = "roof";
    this.addTo(m);
  }
  private buildClubhouseEntry(): void {
    this.target = this.clubFallback; this.buildEntryPorch(); this.target = null;
    this.scene.add(this.clubFallback);
    void this.heroClubhouse();
  }
  /** Blender clubhouse exterior on the north wing: porch on the real front door, facing the parking lot */
  private async heroClubhouse(): Promise<void> {
    const g = await this.loader.load("clubhouseExterior"); if (!g) return;
    const d = this.data.clubhouse, w = new THREE.Group();
    w.add(g); // asset front (+Z) faces north (three -Z): rotate 180 deg
    w.rotation.y = Math.PI;
    const ce = d.door[0], cn = d.door[1] - 11.49, y = d.doorY ?? this.terrain.heightAt(d.door[0], d.door[1]);
    w.position.set(ce, y - 0.05, -cn); w.name = "hero-clubhouse";
    this.scene.add(w);
    this.clubFallback.visible = false;
    for (const b of this.blockers) if (b.tag === "club-fallback") b.off = true;
    this.col.disabled.add("club-fallback");
    const poly: EN[] = [[ce - 18.9, cn - 10.6], [ce + 18.9, cn - 10.6], [ce + 18.9, cn + 9.2], [ce - 18.9, cn + 9.2], [ce - 18.9, cn - 10.6]];
    this.blockers.push({ poly, b: polyBounds(poly), tag: "club-hero" }); this.col.addPoly(poly, "club-hero");
  }
  private buildEntryPorch(): void {
    const d = this.data.clubhouse, [e, n] = d.door, y = this.terrain.heightAt(e, n);
    const g = new THREE.Group(); g.position.set(e, y, -n);
    const log = std({ map: T.logWallTex(), color: "#c9a27a", roughness: 0.8 }), stone = std({ map: T.stoneTex(), roughness: 0.95 }), brass = std({ color: "#c9a45c", roughness: 0.3, metalness: 1 });
    for (const s of [-1, 1]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), stone); pier.position.set(s * 2.4, 0.55, -3.2); pier.castShadow = true; g.add(pier);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 3.6, 12), log); post.position.set(s * 2.4, 2.9, -3.2); post.castShadow = true; g.add(post);
    }
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 6.2, 12), log); beam.rotation.z = Math.PI / 2; beam.position.set(0, 4.8, -3.2); beam.castShadow = true; g.add(beam);
    const rf = new THREE.Mesh(new THREE.ConeGeometry(4.4, 1.6, 4, 1), std({ map: T.roofTex(), roughness: 0.55, metalness: 0.45 })); rf.rotation.y = Math.PI / 4; rf.scale.set(1, 1, 0.9); rf.position.set(0, 5.9, -1.8); rf.castShadow = true; g.add(rf);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.8), std({ map: T.signTex(["STOCK FARM CLUB"], 768, 170), roughness: 0.5 })); sign.position.set(0, 4.25, -3.0); sign.rotation.y = Math.PI; g.add(sign);
    const doorM = std({ color: "#4a2e18", roughness: 0.7 });
    const door = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.7, 0.15), doorM); door.position.set(0, 1.35, 0.05); g.add(door);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.06), brass); handle.position.set(0.35, 1.3, -0.07); g.add(handle);
    for (const s of [-1, 1]) { const lan = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.45, 0.3), std({ color: "#1d1a16", emissive: "#ffb347", emissiveIntensity: 1.2 })); lan.position.set(s * 1.5, 2.6, -0.2); g.add(lan); }
    const walk = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 9), std({ map: T.stoneTex(), roughness: 0.95 })); walk.position.set(0, 0.0, -4.4); walk.receiveShadow = true; g.add(walk);
    this.addTo(g);
  }
  /** the real Stock Farm pool club (turquoise lap pool, spa + boulder island, pavilion, open-air bar, terraced garden) */
  private buildPool(): void {
    const pc = buildPoolClub(this.poolL, this.data, (e, n) => this.terrain.heightAt(e, n), this.col, this.loader);
    this.poolClub = pc; this.scene.add(pc.group);
    for (const p of pc.platforms) {
      if (p.poly) this.platforms.push({ kind: "flat", y: p.y, poly: p.poly, b: polyBounds(p.poly) });
      else if (p.rect) this.platforms.push({ kind: "rect", y: p.y, c: p.rect.c, ang: p.rect.ang, hl: p.rect.hl, hw: p.rect.hw });
    }
  }
  private buildHorseFarm(): void {
    const hf = buildHorseFarm(this.horseL, (e, n) => this.terrain.heightAt(e, n), this.loader);
    this.horse = hf; this.scene.add(hf.group);
    for (const [a, b] of hf.walls) this.col.addWall(a, b, 0.12, "fence");
    for (const r of hf.solids) this.col.addRect(r, "barn");
  }
  private buildTennis(): void {
    for (const t of this.data.tennis) {
      if (t.len < 30) continue;
      const y = this.polyMaxY(t.poly) + 0.06, ang = t.angle * Math.PI / 180;
      const g = new THREE.Group(); g.position.set(t.c[0], y, -t.c[1]); g.rotation.y = ang; g.name = "tennis";
      const court = new THREE.Mesh(new THREE.PlaneGeometry(36, 18), std({ map: T.courtTex(), roughness: 0.75 })); court.rotation.x = -Math.PI / 2; court.receiveShadow = true; g.add(court);
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(36, 6, 18), std({ color: "#6d5c46", roughness: 1 })); skirt.position.y = -3.02; g.add(skirt);
      const netM = std({ color: "#111", roughness: 0.8, transparent: true, opacity: 0.75, side: THREE.DoubleSide });
      const net = new THREE.Mesh(new THREE.PlaneGeometry(0.02, 0.95), netM); net.scale.set(1, 1, 1);
      const netP = new THREE.Mesh(new THREE.PlaneGeometry(12.8, 0.95), netM); netP.rotation.y = Math.PI / 2; netP.position.y = 0.48; g.add(netP); void net;
      const tape = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 12.8), std({ color: "#fff" })); tape.position.y = 0.96; g.add(tape);
      for (const s of [-1, 1]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.07, 8), std({ color: "#1f3a2b", metalness: 0.6, roughness: 0.4 })); post.position.set(0, 0.53, s * 6.4); g.add(post); }
      // chain-link fence on the long and short sides
      const fence = std({ color: "#1a1d1a", roughness: 0.6, transparent: true, opacity: 0.28, side: THREE.DoubleSide });
      const postM = std({ color: "#1a1d1a", roughness: 0.5, metalness: 0.6 });
      for (const [w, h, x, z, ry] of [[36, 3.2, 0, 9, 0], [36, 3.2, 0, -9, 0], [18, 3.2, 18, 0, Math.PI / 2], [18, 3.2, -18, 0, Math.PI / 2]] as const) {
        const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), fence); f.position.set(x, h / 2, z); f.rotation.y = ry; g.add(f);
        for (let k = -w / 2; k <= w / 2; k += 3) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, h, 6), postM); if (ry) p.position.set(x, h / 2, k); else p.position.set(k, h / 2, z); g.add(p); }
      }
      this.scene.add(g);
      this.platforms.push({ kind: "rect", y, c: t.c, ang, hl: 18, hw: 9 });
    }
  }
  private buildParking(): void {
    const p = this.data.parking;
    const m = this.drapedPoly(p.poly, 1.5, 0.1, roadMaterial("lot", this.ru, true), (e, n) => [e / 8, n / 8]);
    m.name = "parking"; this.scene.add(m);
    // granite curbs around the lot edge
    const curbM = std({ map: T.concreteTex(), color: "#c9c2b4", roughness: 0.85 });
    const curbs: THREE.BufferGeometry[] = [];
    for (let i = 1; i < p.poly.length; i++) {
      const a = p.poly[i - 1]!, b = p.poly[i]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const k = Math.max(1, Math.ceil(L / 3));
      for (let q = 0; q < k; q++) {
        const e0 = a[0] + ((b[0] - a[0]) * q) / k, n0 = a[1] + ((b[1] - a[1]) * q) / k, e1 = a[0] + ((b[0] - a[0]) * (q + 1)) / k, n1 = a[1] + ((b[1] - a[1]) * (q + 1)) / k;
        const len = Math.hypot(e1 - e0, n1 - n0); if (len < 0.2) continue;
        const ce = (e0 + e1) / 2, cn = (n0 + n1) / 2, y = Math.max(this.terrain.heightAt(e0, n0), this.terrain.heightAt(e1, n1));
        const g = new THREE.BoxGeometry(len + 0.05, 0.42, 0.3); g.rotateY(Math.atan2(n1 - n0, e1 - e0)); g.translate(ce, y + 0.02, -cn);
        curbs.push(g.toNonIndexed());
      }
    }
    if (curbs.length) { const cm = new THREE.Mesh(mergeGeometries(curbs), curbM); cm.castShadow = cm.receiveShadow = true; cm.name = "curbs"; this.scene.add(cm); }
    // painted stalls along the lot's long axis
    const { c, ang, len } = orientedRect(p.poly);
    const lineM = std({ color: "#f1ede2", roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
    const ax = Math.cos(ang), an = Math.sin(ang), px = -an, pn = ax;
    for (let k = -len / 2 + 4; k < len / 2 - 4; k += 2.8) for (const side of [-5.5, 5.5]) {
      const se = c[0] + ax * k + px * side, sn = c[1] + an * k + pn * side;
      if (!pointInPoly(p.poly, se + px * 2.6 * Math.sign(side), sn + pn * 2.6 * Math.sign(side)) || !pointInPoly(p.poly, se, sn)) continue;
      const l = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 5), lineM); l.rotation.order = "YXZ"; l.rotation.x = -Math.PI / 2; l.rotation.y = ang;
      l.position.set(se + px * 2.5 * Math.sign(side), this.terrain.heightAt(se, sn) + 0.14, -(sn + pn * 2.5 * Math.sign(side))); this.scene.add(l);
    }
  }
  private buildRange(): void {
    const R = this.data.range;
    // vertical mowing stripes over the NAIP turf extent, aligned with the shooting line
    const [be, bn] = headingVec(R.north.bearing);
    const st = T.stripeTex().clone(); st.needsUpdate = true;
    const stripes = this.drapedPoly(R.turf, 3, 0.07, std({ map: st, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), (e, n) => [(e * bn - n * be) / 12, (e * be + n * bn) / 12]);
    stripes.name = "range-stripes"; this.scene.add(stripes);
    // hitting mats + ball pyramids along the north tee line, perpendicular to the shooting line
    const mat = std({ color: "#3d6b35", roughness: 0.95 }), ball = std({ color: "#f8f8f4", roughness: 0.4 });
    const pyr = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0214, 8, 6), ball, 30 * 16);
    let pi = 0;
    const m4 = new THREE.Matrix4();
    const c = R.north.c, re = bn, rn = -be;
    for (let k = -7; k <= 7; k++) {
      const e = c[0] + re * k * 4, n = c[1] + rn * k * 4, y = this.terrain.heightAt(e, n);
      const mm = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.04, 1.5), mat); mm.position.set(e, y + 0.03, -n); mm.rotation.y = -Math.atan2(be, bn); mm.receiveShadow = true; this.scene.add(mm);
      if (pi + 30 > pyr.count) continue;
      for (let l = 0, cnt = 0; l < 4; l++) for (let a = 0; a < 4 - l; a++) for (let b2 = 0; b2 < 4 - l && cnt < 30; b2++, cnt++) {
        const ox = (a - (3 - l) / 2) * 0.043, oz = (b2 - (3 - l) / 2) * 0.043;
        m4.makeTranslation(e + re * 0.9 + ox, y + 0.022 + l * 0.035, -(n + rn * 0.9 + oz)); pyr.setMatrixAt(pi++, m4);
      }
    }
    pyr.count = pi; pyr.castShadow = true; this.scene.add(pyr);
    // target flags at the target greens + white flags in the target bunkers
    const pole = std({ color: "#f3efe6", roughness: 0.4 });
    const addFlag = (e: number, n: number, color: string, h = 2.6) => {
      const y = this.terrain.heightAt(e, n);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, h, 6), pole); p.position.set(e, y + h / 2, -n); p.castShadow = true; this.scene.add(p);
      const fg = new THREE.PlaneGeometry(1.0, 0.65); fg.translate(0.5, 0, 0);
      const f = new THREE.Mesh(fg, std({ color, roughness: 0.6, side: THREE.DoubleSide })); f.position.set(e, y + h - 0.35, -n); f.castShadow = true; this.scene.add(f); this.flags.push(f);
    };
    R.targetGreens.forEach((g) => addFlag(g.c[0], g.c[1], "#b8693d", 3));
    R.targetBunkers.forEach((b) => addFlag(b.c[0] + 3, b.c[1], "#f6f3ea"));
    // derived yardage plates
    const wood = std({ color: "#5a3b26", roughness: 0.85 });
    for (const yd of R.yardage) {
      const [e, n] = yd.EN, y = this.terrain.heightAt(e, n);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.4, 0.15), wood); post.position.set(e, y + 0.7, -n); this.scene.add(post);
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.7), std({ map: T.signTex([String(yd.yd)], 256, 160), roughness: 0.6, side: THREE.DoubleSide })); plate.position.set(e, y + 1.55, -n); plate.rotation.y = -Math.atan2(be, bn) + Math.PI; this.scene.add(plate);
    }
  }
  /** split-rail fences along the OSM meadow edges that face Stock Farm Rd (fence lines are not mapped; placed on the meadow boundary) */
  private buildFences(): void {
    const posts: [number, number][] = [], rails: { e: number; n: number; ang: number; len: number }[] = [];
    for (const p of this.data.pastures) {
      for (let i = 1; i < p.poly.length; i++) {
        const a = p.poly[i - 1]!, b = p.poly[i]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(1, Math.round(L / 3));
        for (let k = 0; k < steps; k++) {
          const t0 = k / steps, t1 = (k + 1) / steps;
          const e0 = a[0] + (b[0] - a[0]) * t0, n0 = a[1] + (b[1] - a[1]) * t0, e1 = a[0] + (b[0] - a[0]) * t1, n1 = a[1] + (b[1] - a[1]) * t1;
          const pr = this.road.project(e0, n0);
          if (pr.dist > 70 || pr.dist < this.road.widthAt(pr.along) / 2 + 2) continue;
          if (e0 < this.terrain.eMin || e0 > this.terrain.eMax || n0 < this.terrain.nMin || n0 > this.terrain.nMax) continue;
          posts.push([e0, n0]);
          rails.push({ e: (e0 + e1) / 2, n: (n0 + n1) / 2, ang: Math.atan2(n1 - n0, e1 - e0), len: Math.hypot(e1 - e0, n1 - n0) });
        }
      }
    }
    if (!posts.length) return;
    const wood = std({ color: "#8a6a4a", roughness: 0.9 });
    const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 1.4, 0.16), wood, posts.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    posts.forEach(([e, n], i) => { p.set(e, this.terrain.heightAt(e, n) + 0.6, -n); pm.setMatrixAt(i, m4.compose(p, q.identity(), s.set(1, 1, 1))); });
    pm.castShadow = true; pm.computeBoundingSphere(); this.scene.add(pm);
    const rm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.1, 0.08), wood, rails.length * 2);
    rails.forEach((r, i) => {
      const y = this.terrain.heightAt(r.e, r.n);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r.ang);
      for (const [k, h] of [[0, 0.55], [1, 1.05]] as const) { p.set(r.e, y + h, -r.n); rm.setMatrixAt(i * 2 + k, m4.compose(p, q, s.set(r.len, 1, 1))); }
    });
    rm.castShadow = true; rm.computeBoundingSphere(); this.scene.add(rm);
    for (const r of rails) { const ca = Math.cos(r.ang) * r.len / 2, sa = Math.sin(r.ang) * r.len / 2; this.col.addWall([r.e - ca, r.n - sa], [r.e + ca, r.n + sa], 0.1, "fence"); }
    this.stats.fencePosts = posts.length;
  }
  private buildEntranceSign(): void {
    const ent = this.data.road.entrance, [fe, fn] = headingVec(ent.heading);
    const re = fn, rn = -fe;
    const e = ent.EN[0] + fe * 14 + re * 7, n = ent.EN[1] + fn * 14 + rn * 7, y = this.terrain.heightAt(e, n);
    const g = new THREE.Group(); g.position.set(e, y, -n); g.rotation.y = -ent.heading * Math.PI / 180 + Math.PI / 2;
    const stone = std({ map: T.stoneTex(), roughness: 0.95 }), wood = std({ color: "#4a3020", roughness: 0.8 });
    for (const s of [-1.8, 1.8]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.2, 0.9), stone); p.position.set(s, 1.1, 0); p.castShadow = true; g.add(p); }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.3, 0.3), wood); beam.position.y = 2.3; g.add(beam);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.9, 0.1), [wood, wood, wood, wood, std({ map: T.signTex(["STOCK FARM CLUB", "HAMILTON · MONTANA"], 640, 200), roughness: 0.6 }), std({ map: T.signTex(["STOCK FARM CLUB", "HAMILTON · MONTANA"], 640, 200), roughness: 0.6 })]);
    sign.position.y = 1.55; sign.castShadow = true; g.add(sign);
    this.scene.add(g);
  }
}

export function polyCenter(poly: EN[]): EN { let e = 0, n = 0; for (const p of poly) { e += p[0]; n += p[1]; } return [e / poly.length, n / poly.length]; }
export function signedArea(poly: EN[]): number { let a = 0; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j]![0] * poly[i]![1] - poly[i]![0] * poly[j]![1]; return a / 2; }
/** crude outward offset (vertices pushed from the centroid) */
export function offsetPoly(poly: EN[], d: number): EN[] { const [ce, cn] = polyCenter(poly); return poly.map(([e, n]) => { const l = Math.hypot(e - ce, n - cn) || 1; return [e + ((e - ce) / l) * d, n + ((n - cn) / l) * d] as EN; }); }
/** min-area oriented rectangle (rotating calipers over edge directions); ang = three.js rotation.y of the long axis */
export function orientedRect(poly: EN[]): { c: EN; ang: number; len: number; wid: number } {
  let best = { area: Infinity, c: [0, 0] as EN, ang: 0, len: 0, wid: 0 };
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1]!, b = poly[i]!, th = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const ct = Math.cos(th), st = Math.sin(th);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [e, n] of poly) { const u = e * ct + n * st, v = -e * st + n * ct; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      let len = u1 - u0, wid = v1 - v0, ang = th;
      if (wid > len) { [len, wid] = [wid, len]; ang = th + Math.PI / 2; }
      best = { area, c: [cu * ct - cv * st, cu * st + cv * ct], ang, len, wid };
    }
  }
  return { c: best.c, ang: best.ang, len: best.len, wid: best.wid };
}
export { segDist };
