// Three.js world: real Stock Farm 18-hole terrain, surfaces, lidar pines, Bitterroot backdrop, golden-hour light.
import { EaglePair, PHOTO_SPOT, eagleSite, isDeciduous, markDeciduous } from "./eagles";
import { EagleModel } from "./eagle-model";
import { Wildlife } from "./wildlife-model";
import { buildDeciduous } from "./cottonwood";
import { REFLECT_LAYER, mirrorLayers, pondMirror } from "./pond-mirror";
import type { Reflector } from "three/examples/jsm/objects/Reflector.js";
import * as THREE from "three";
import { buildCartPaths } from "./cartpaths";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Course, EnGrid, V3 } from "./course";
import { SURFACES } from "./course";
import { ATMOS_GLSL, SUN_DIR, installAtmosphere } from "./atmosphere";
import { buildVegetation, TILE_FILL, vegMaterial, type VegChunk } from "./vegetation";
import { buildTurf, type TurfField } from "./grass-blades";
import { fairwayField, fairwayTexture, FAIRWAY_GLSL, type FairwayField } from "./fairway";
import { findBunkerBoxes, inBox, type BunkerBox } from "./bunkers";
import { renderQuality, detectTier, browserEnv, startPixelRatio, type RenderQuality, type Tier } from "./render-quality";
import { PostFX } from "./post";
import { buildSkyEnvironment, CUMULUS_GLSL, ENV_INTENSITY } from "./sky-ibl";
import { Mountains } from "./mountains";
import { ShotTracer } from "./tracer";
import { PuttDots } from "./putt-dots";
import { boulderSpots, buildBoulders, buildHeroPines, buildHeroSage, heroMaterials, HERO_HOLES, loadHeroLib, teeMarker, updateHeroLod, type HeroChunk, type HeroMaterials } from "./hero-assets";
import { configurePbrTexture, isColorMap, nativeStrength, PBR_FILES, TERRAIN_PBR_ALBEDO, TERRAIN_PBR_DEFINES, TERRAIN_PBR_NORMAL, TERRAIN_PBR_PARS, TERRAIN_PBR_ROUGH, type PbrKey, type TerrainPbrUniforms } from "./pbr";

installAtmosphere(); // low golden-hour sun over your right shoulder; aerial perspective on every fogged material
// the tight sun-shadow frustum follows the ball: fade shadows out over its outer ~14 % instead of a hard straight cut
// (otherwise a tree line half inside the frustum leaves a stippled dark ribbon across the fairway at range)
{
  const RET = "\t\t\treturn mix( 1.0, shadow, shadowIntensity );";
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  if (chunk.includes(RET) && !chunk.includes("sfEdge")) {
    THREE.ShaderChunk.shadowmap_pars_fragment = chunk.split(RET).join(
      "\t\t\tfloat sfEdge = smoothstep( 0.0, 0.14, min( min( shadowCoord.x, 1.0 - shadowCoord.x ), min( shadowCoord.y, 1.0 - shadowCoord.y ) ) );\n" +
      "\t\t\treturn mix( 1.0, shadow, shadowIntensity * sfEdge );");
  }
}
const SKY_HORIZON = new THREE.Color("#e9d2b8");
const FOG = new THREE.Color("#d9cbbb");

function hexRgb(h: string): [number, number, number] {
  const c = new THREE.Color(h);
  return [c.r * 255, c.g * 255, c.b * 255].map((v) => Math.round(v)) as [number, number, number];
}
// srgb colours per surface class (index = SURFACES)
const SURF_COL: Record<string, string> = {
  native: "#94844f", rough: "#557a2b", fairway: "#7ea83a", tee: "#86ad3f", green: "#66b043",
  fringe: "#5fa03a", bunker: "#e3cf9f", fescue: "#bda35e", cart: "#b9b2a3", water: "#45697a",
};

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
/** Value noise. With a period (lattice cells) the lattice wraps, so a texture baked over exactly one period tiles with no seam. */
function vnoise(x: number, y: number, period = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (n: number) => (period > 0 ? ((n % period) + period) % period : n);
  const a = hash2(w(xi), w(yi)), b = hash2(w(xi + 1), w(yi)), c = hash2(w(xi), w(yi + 1)), d = hash2(w(xi + 1), w(yi + 1));
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

interface CardSlot { im: THREE.InstancedMesh; list: Course["trees"]; idx: number[] }

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  course: Course;
  /** everything that belongs to the current hole; disposed on hole change */
  private hole = new THREE.Group();
  private holeH = 0;
  readonly ball: THREE.Mesh;
  private ballGlow: THREE.Mesh;
  /** true while a full shot is in the air: the ball, its halo and the tracer get a broadcast-style boost */
  inFlight = false;
  private flightK = 0;
  private puttRibbon!: THREE.Mesh;
  private flag = new THREE.Group();
  private cupMesh: THREE.Mesh | null = null;
  private flagHidden = false;
  private cloth!: THREE.Mesh;
  private clothBase!: Float32Array;
  private flagPull = 0;
  private flagPullTarget = 0;
  private tracer = new ShotTracer();
  private ballMark: THREE.Sprite;
  private previewDots: THREE.Points;
  private puttEdge!: THREE.Mesh;
  private aimEdge!: THREE.Mesh;
  private aimCore!: THREE.Mesh;
  private aimGround!: THREE.Mesh;
  private aimBase: THREE.Vector3[] = [];
  private aimPts: THREE.Vector3[] = [];
  private aimGy: number[] = [];
  private ringN = new THREE.Vector3(0, 1, 0);
  private aimRing = 3;
  private targetRing: THREE.Mesh;
  private beads!: THREE.Points;
  private gridLines!: THREE.LineSegments;
  private beadMat!: THREE.ShaderMaterial;
  /** the dotted break read + the cup pulse (drop / lip-out) */
  puttDots!: PuttDots;
  private cupPulses: { m: THREE.Mesh; t: number; life: number; r1: number }[] = [];
  /** 1 = the putt grid highlights the straight ball-cup corridor; lower while the dotted read is up so the two do not fight */
  private puttCorr = { value: 1 };
  private puffTex: THREE.Texture | null = null;
  private particles: { pts: THREE.Points; vel: Float32Array; life: number; max: number; grav: number }[] = [];
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camPosT = new THREE.Vector3();
  private camLookT = new THREE.Vector3();
  private camSpeed = 3;
  greenGridVisible = 0;
  private greenGridTarget = 0;
  private time = 0;

  ready: Promise<void>;
  /** resolves when the hole itself is drawable (mountains + sculpted pines may still be streaming in) */
  readyCore: Promise<void> = Promise.resolve();
  private deferred: Promise<unknown>[] = [];
  private loadTotal = 1; private loadDone = 0;
  /** 0..1 progress of the current hole's first-load gate */
  loadProgress(): number { return Math.min(1, this.loadDone / this.loadTotal); }
  private shared = new Map<string, { tex: THREE.Texture; done: Promise<void> }>();
  private loads: Promise<unknown>[] = [];
  private loader = new THREE.TextureLoader();
  /** shared = cached for the whole round (mid / backdrop / pines); otherwise owned by the current hole and disposed with it */
  private tex(path: string, srgb = true, shared = false): THREE.Texture {
    const hit = this.shared.get(path);
    if (hit) { this.loads.push(hit.done); return hit.tex; }
    let done!: () => void;
    const p = new Promise<void>((res) => { done = res; });
    this.loads.push(p);
    const t = this.loader.load(import.meta.env.BASE_URL + path, () => done(), undefined, () => done());
    if (shared) { t.userData.shared = true; this.shared.set(path, { tex: t, done: p }); }
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, this.quality.anisotropy, this.renderer.capabilities.getMaxAnisotropy());
    return t;
  }
  private contact!: THREE.Mesh;
  readonly quality: RenderQuality;
  private mountains!: Mountains;
  private post: PostFX;
  private turf: TurfField | null = null;
  /** real fairway field (edge SDF / centerline lateral offset / along / tee) for the current hole */
  private cutTex: THREE.DataTexture | null = null;
  private fwField: FairwayField | null = null;
  /** dynamic blade patch (cx, cz, radius, on): the terrain under it matches the blade carpet exactly */
  private patchInfo = new THREE.Vector4(0, 0, 1, 0);
  private bunkerBoxes: BunkerBox[] = [];
  turfCounts: number[] = [];

  constructor(canvas: HTMLCanvasElement, course: Course) {
    this.course = course;
    // no default-framebuffer MSAA: every frame is drawn into PostFX's own MSAA HDR target and only a full-screen quad
    // reaches the canvas, so canvas antialiasing was pure memory / bandwidth (≈40 MB at 3x on a phone)
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    const env = browserEnv(this.renderer.getContext());
    const forced = new URLSearchParams(location.search).get("tier") as Tier | null;
    this.quality = renderQuality(env.w, env.h, forced && ["desktop", "tablet", "phone", "low"].includes(forced) ? forced : detectTier(env));
    this.renderer.setPixelRatio(startPixelRatio(this.quality, env.dpr ?? 1));
    this.renderer.shadowMap.enabled = true;
    // razor-sharp grounded sun shadows: PCF (vogel-disk soft edge) on a tight frustum around the golfer + ball
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.3; // bright, clear late-morning exposure (VR flyovers / drone footage)
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.05, 80000);
    this.scene.fog = new THREE.FogExp2(FOG, 0.000075);
    this.scene.background = SKY_HORIZON.clone();

    const hemi = new THREE.HemisphereLight(new THREE.Color("#d4e4fb"), new THREE.Color("#66583a"), 1.15); // the IBL now carries most sky fill
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(new THREE.Color("#ffeed4"), 3.8);
    this.sun.castShadow = true;
    const q = this.quality, sm = q.shadowSize;
    this.sun.shadow.mapSize.set(sm, sm);
    const sc = this.sun.shadow.camera;
    sc.left = -q.shadowHalf; sc.right = q.shadowHalf; sc.top = q.shadowHalf; sc.bottom = -q.shadowHalf; sc.near = 300; sc.far = 520;
    // tuned so shoes, ball, tee markers and the flagstick meet their shadows with no peter-panning gap
    this.sun.shadow.bias = q.shadowBias;
    this.sun.shadow.normalBias = q.shadowNormalBias;
    this.sun.shadow.radius = q.shadowRadius;
    if (q.shadowProxy) sc.layers.enable(1); // shadow-only proxies (layer 1) join the shadow pass; the main camera never sees them
    this.scene.add(this.sun, this.sun.target);

    this.buildSky();
    // real Bitterroot / Sapphire terrain rings (USGS 3DEP + NAIP), built once and re-posed per hole (src/mountains.ts)
    this.mountains = new Mountains(import.meta.env.BASE_URL, this.quality, (p) => this.tex(p, true, true));
    this.scene.add(this.mountains.group);
    this.scene.add(this.hole);

    // dimpled, clear-coated ball: crisp specular highlight, still glows enough to read at 250 yds
    const dc = document.createElement("canvas"); dc.width = 256; dc.height = 128;
    const dx = dc.getContext("2d")!; dx.fillStyle = "rgb(128,128,255)"; dx.fillRect(0, 0, 256, 128);
    for (let row = 0; row < 16; row++) for (let col = 0; col < 32; col++) {
      const cx = (col + (row % 2) * 0.5) * 8 + 4, cy = row * 8 + 4;
      const g = dx.createRadialGradient(cx - 1.2, cy - 1.2, 0, cx, cy, 3.6);
      g.addColorStop(0, "rgb(100,100,240)"); g.addColorStop(0.6, "rgb(150,150,245)"); g.addColorStop(1, "rgb(128,128,255)");
      dx.fillStyle = g; dx.beginPath(); dx.arc(cx, cy, 3.6, 0, Math.PI * 2); dx.fill();
    }
    const dimple = new THREE.CanvasTexture(dc); dimple.wrapS = dimple.wrapT = THREE.RepeatWrapping;
    const ballMat = new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.08, normalMap: dimple, normalScale: new THREE.Vector2(0.6, 0.6), emissive: new THREE.Color("#fffaf0"), emissiveIntensity: 0.45, envMapIntensity: 1.2, fog: false });
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), ballMat);
    this.ball.castShadow = true;
    this.ball.renderOrder = 5;
    this.scene.add(this.ball);
    this.ballGlow = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ color: "#fff4d6", transparent: true, opacity: 0.18, depthWrite: false, fog: false }));
    this.scene.add(this.ballGlow);
    // constant-size ring so the ball stays findable against sky and clouds
    this.ballMark = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.ballMarkTexture(), transparent: true, depthWrite: false, depthTest: false, fog: false, sizeAttenuation: false }));
    this.ballMark.scale.set(0.064, 0.064, 1);
    this.ballMark.renderOrder = 6;
    this.ballMark.visible = false;
    this.scene.add(this.ballMark);

    // shot tracer: one fixed-size screen-space-width ribbon (see tracer.ts)
    this.scene.add(this.tracer.mesh);

    // aim preview arc + landing ring
    const dotTex = this.dotTexture();
    this.apex = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex, color: "#ffe7a8", transparent: true, depthWrite: false, fog: false, sizeAttenuation: false }));
    this.apex.scale.setScalar(0.022); this.apex.visible = false; this.apex.renderOrder = 5;
    this.carryRing = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: "#f2d28a", transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.carryRing.visible = false; this.carryRing.renderOrder = 3;
    this.scene.add(this.apex, this.carryRing);
    this.puffTex = dotTex;
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(300 * 3), 3));
    const dotMat = new THREE.PointsMaterial({ size: 0.7, map: dotTex, color: "#ffe7a0", transparent: true, depthWrite: false, sizeAttenuation: true, fog: false });
    // own program: a shared points program would drop this cap, and a close bunker dot becomes a screen-filling disc
    dotMat.customProgramCacheKey = () => "sf-aim-dots";
    const pxCap = (Math.min(2, (globalThis.devicePixelRatio || 1))).toFixed(2);
    dotMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("#include <fog_vertex>", "#include <fog_vertex>\n  gl_PointSize = clamp(gl_PointSize, 5.0, 16.0 * " + pxCap + ");");
      sh.fragmentShader = sh.fragmentShader.replace("#include <map_particle_fragment>", "#include <map_particle_fragment>\n  float sfD = length(gl_PointCoord - vec2(0.5));\n  if (sfD > 0.46) discard;\n  diffuseColor.rgb = mix(vec3(0.22, 0.12, 0.04), diffuseColor.rgb, smoothstep(0.36, 0.2, sfD));");
    };
    this.previewDots = new THREE.Points(pg, dotMat);
    this.previewDots.frustumCulled = false;
    this.previewDots.renderOrder = 4;
    this.scene.add(this.previewDots);
    this.puttDots = new PuttDots(this.scene, () => this.course);
    // putt aim line: a dark edge under a brass core, wide enough to read on bentgrass
    const ribbon = (color: string, opacity: number, order: number) => {
      const rg = new THREE.BufferGeometry();
      rg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(300 * 2 * 3), 3));
      const rc = new THREE.Color(color), ca = new Float32Array(300 * 2 * 4);
      for (let i = 0; i < 600; i++) { ca[i * 4] = rc.r; ca[i * 4 + 1] = rc.g; ca[i * 4 + 2] = rc.b; ca[i * 4 + 3] = 1; }
      rg.setAttribute("color", new THREE.BufferAttribute(ca, 4));
      const ri: number[] = [];
      for (let i = 0; i < 299; i++) { const a = i * 2; ri.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
      rg.setIndex(ri);
      const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      m.frustumCulled = false; m.renderOrder = order; m.visible = false;
      this.scene.add(m);
      return m;
    };
    this.puttEdge = ribbon("#142016", 0.55, 3);
    this.puttRibbon = ribbon("#fff1c2", 0.95, 4);
    // full-shot aim arc: a dark edge under a brass line, same read from a bunker or the fairway
    const aimStrip = (color: string, opacity: number, order: number) => {
      const n = 200;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
      const idx: number[] = [];
      for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      m.frustumCulled = false; m.renderOrder = order; m.visible = false;
      this.scene.add(m);
      return m;
    };
    this.aimEdge = aimStrip("#3a2a12", 0.78, 4);
    this.aimCore = aimStrip("#ffe08a", 0.95, 5);
    this.aimGround = aimStrip("#ffe08a", 0.38, 3);
    this.targetRing = new THREE.Mesh(new THREE.RingGeometry(0.74, 1, 48), new THREE.MeshBasicMaterial({ color: "#ffd87a", transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.targetRing.renderOrder = 3;
    this.scene.add(this.targetRing);

    // soft contact shadow under the ball at address
    const cs = document.createElement("canvas"); cs.width = cs.height = 64;
    const cx = cs.getContext("2d")!; const gr = cx.createRadialGradient(32, 32, 0, 32, 32, 31);
    gr.addColorStop(0, "rgba(0,0,0,0.75)"); gr.addColorStop(0.5, "rgba(0,0,0,0.35)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
    this.contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cs), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
    this.contact.renderOrder = 2;
    this.scene.add(this.contact);
    // sky reflections for water / ball
    // HDR sky dome (gradient + cumulus + sun) + earthy ground hemisphere baked to a PMREM environment (src/sky-ibl.ts)
    this.scene.environment = buildSkyEnvironment(this.renderer, (this as unknown as { sky: THREE.Mesh }).sky);
    this.scene.environmentIntensity = ENV_INTENSITY; // directional sky light + ground bounce on every PBR surface
    this.post = new PostFX(this.renderer, this.scene, this.camera, this.quality);
    this.post.setSize(Math.max(1, canvas.clientWidth || window.innerWidth), Math.max(1, canvas.clientHeight || window.innerHeight));
    this.ready = this.loadHole(course);
  }

  /** Swap in another hole: dispose every per-hole geometry / material / texture (shared imagery stays cached), then build the new one. */
  loadHole(course: Course): Promise<void> {
    this.disposeHole();
    this.course = course;
    this.loads = [];
    this.deferred = [];
    this.flag = new THREE.Group();
    this.flagPull = this.flagPullTarget = 0;
    const s0 = course.data.surface;
    this.bunkerBoxes = findBunkerBoxes(s0, course.classes, 4.5);
    this.buildTerrain();
    this.buildGreenPatch();
    this.buildBunkerPatches();
    this.buildMid();
    const mtn = this.mountains;
    // the range streams in behind the loading card (it is ~3 MB of textures + mesh): deferred, never part of the first-load gate
    this.deferred.push(mtn.ready.then(() => {
      if (this.course === course) mtn.setFrame(course.data.frame, course.shared.data.z0);
      return Promise.all(mtn.texPaths.map((p) => this.shared.get(p)?.done));
    }).then(() => mtn.reveal()));
    this.buildTrees();
    this.buildWildlife();
    this.buildAnimals();
    this.buildVeg();
    this.buildTurfBlades();
    this.buildTeeMarkers();
    const cupFlag = this.buildFlag();
    this.cloth = cupFlag.cloth; this.clothBase = cupFlag.base;
    const g = this.buildGreenGrid();
    this.beads = g.beads; this.gridLines = g.lines; this.beadMat = g.mat;
    if (this.holeH) this.beadMat.uniforms.uScale!.value = this.holeH;
    this.buildWater();
    const cart = buildCartPaths(course); if (cart) this.hole.add(cart);
    this.tagReflect();
    if (this.mirror) this.deferred.push(Promise.all(this.deferred.slice()).then(() => { if (this.course === course) this.tagReflect(); }));
    this.clearTracer();
    this.showPreview(null, null);
    // first-load gate = terrain, turf, trees, atlases (this.loads); mountains + hero pines (this.deferred) finish behind the card
    const core = this.loads.slice();
    this.loadTotal = Math.max(1, core.length); this.loadDone = 0;
    const tick = () => { this.loadDone++; };
    for (const p of core) p.then(tick, tick);
    this.readyCore = Promise.all(core).then(() => undefined);
    const all = Promise.all([...core, ...this.deferred]).then(() => undefined);
    this.ready = all;
    return all;
  }

  private disposeHole(): void {
    const mats = new Set<THREE.Material>();
    this.hole.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mm = m.material as THREE.Material | THREE.Material[] | undefined;
      if (mm) (Array.isArray(mm) ? mm : [mm]).forEach((x) => mats.add(x));
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    });
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture && !v.userData.shared) v.dispose();
      m.dispose();
    }
    this.hole.clear();
    this.maskTex?.dispose(); this.maskTex = null;
    this.gSdfTex?.dispose(); this.gSdfTex = null;
    this.cutTex?.dispose(); this.cutTex = null; this.fwField = null;
    this.vegChunks = [];
    this.eagles = null; // their meshes / materials went with this.hole
    this.wildlife?.dispose(); this.wildlife = null;
    if (this.mirror) { this.mirror.getRenderTarget().dispose(); this.mirror = null; }
    this.turf = null;
    for (const p of this.particles) { this.scene.remove(p.pts); p.pts.geometry.dispose(); (p.pts.material as THREE.Material).dispose(); }
    this.particles = [];
  }

  private buildWater(): void {
    const c = this.course, s = c.data.surface;
    const wi = SURFACES.indexOf("water");
    const pos: number[] = [];
    // hole 8: the still pond under the eagles' cottonwood is a mirror (desktop / tablet) or calm sky-tinted water (phones)
    const pond = c.data.hole === 8 ? { u0: -70, u1: 80, v0: 285, v1: 450 } : null;
    const inPond = (u: number, v: number) => !!pond && u > pond.u0 && u < pond.u1 && v > pond.v0 && v < pond.v1;
    const pondCells: { u: number; v: number; e: number }[] = [];
    const mirrorOn = !!pond && this.quality.tier !== "phone" && this.quality.tier !== "low";
    const calm: number[] = [];
    const pondSet = new Set<number>();
    for (let j = 0; j < s.nv; j++) for (let i = 0; i < s.nu; i++) {
      if (c.classes[j * s.nu + i] !== wi) continue;
      const u = s.u0 + i * s.step, v = s.v0 + j * s.step, e = s.step;
      if (inPond(u, v)) { pondSet.add(j * s.nu + i); continue; }
      const h = (x: number, vv: number) => c.heightAt(x, -vv) + 0.07;
      const a = [u, h(u, v), -v], b = [u + e, h(u + e, v), -v], cc = [u, h(u, v + e), -(v + e)], d = [u + e, h(u + e, v + e), -(v + e)];
      pos.push(...a, ...b, ...cc, ...b, ...d, ...cc);
    }
    // the pond: one flat sheet at the water level over the traced cells and a few metres of their banks; the bank terrain rising through it
    // draws the shoreline (a smooth contour of the 2 m terrain, never the 1 m class cells' stair steps)
    const level = c.heightAt(-4, -356) + 0.07;
    if (pondSet.size) {
      const D = 4, sheet = new Set<number>();
      for (const k of pondSet) {
        const i0 = k % s.nu, j0 = (k - i0) / s.nu;
        for (let dj = -D; dj <= D; dj++) for (let di = -D; di <= D; di++) {
          const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= s.nu || j >= s.nv || di * di + dj * dj > D * D) continue;
          const kk = j * s.nu + i; if (sheet.has(kk)) continue;
          const u = s.u0 + i * s.step, v = s.v0 + j * s.step, e = s.step;
          const lo = Math.min(c.heightAt(u, -v), c.heightAt(u + e, -v), c.heightAt(u, -(v + e)), c.heightAt(u + e, -(v + e)));
          if (pondSet.has(kk) || lo < level) sheet.add(kk); // only where the bank is still at / under the water line (no water over dry ground)
        }
      }
      for (const k of sheet) {
        const i = k % s.nu, j = (k - i) / s.nu, u = s.u0 + i * s.step, v = s.v0 + j * s.step, e = s.step;
        if (mirrorOn) pondCells.push({ u, v, e });
        else calm.push(u, level, -v, u + e, level, -v, u, level, -(v + e), u + e, level, -v, u + e, level, -(v + e), u, level, -(v + e));
      }
    }
    if (!this.waterNormal) this.waterNormal = this.rippleTexture();
    this.mirror = null;
    if (pondCells.length) {
      const hi = this.quality.tier === "desktop";
      this.mirror = pondMirror(pondCells, level, this.waterNormal, hi ? [1024, 576] : [640, 360]);
      this.hole.add(this.mirror);
    }
    if (calm.length) {
      const g2 = new THREE.BufferGeometry(); g2.setAttribute("position", new THREE.Float32BufferAttribute(calm, 3)); g2.computeVertexNormals();
      const m2 = new THREE.MeshStandardMaterial({ color: "#3c6878", roughness: 0.02, metalness: 0.0, transparent: true, opacity: 0.95, envMapIntensity: 3.0, normalMap: this.waterNormal, normalScale: new THREE.Vector2(0.05, 0.05) });
      const w2 = new THREE.Mesh(g2, m2); w2.receiveShadow = true; this.hole.add(w2);
    }
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: "#2d5868", roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.9, envMapIntensity: 2.6, normalMap: this.waterNormal, normalScale: new THREE.Vector2(0.35, 0.35) });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.hole.add(mesh);
  }

  private waterNormal: THREE.Texture | null = null;
  private mirror: Reflector | null = null;
  /** what the hole 8 pond mirror draws: sky, mountains, terrain and trees, the cottonwood + eagles (never turf blades / vegetation fields) */
  private tagReflect(): void {
    if (!this.mirror) return;
    this.scene.traverse((o) => {
      const im = o as THREE.InstancedMesh;
      if (!(o as THREE.Mesh).isMesh || o === this.mirror) return;
      if (im.isInstancedMesh && im.count > 2500) return;
      o.layers.enable(REFLECT_LAYER);
    });
  }
  /** holes 15 / 17 / 11: the grizzly, the bull moose and the bull elk (null elsewhere) */
  wildlife: Wildlife | null = null;
  /** where the golfer stands (the ball at rest): the animals keep their distance and the moose watches it */
  wildFocus: { x: number; z: number } | null = null;
  private buildAnimals(): void {
    // on by default; ?wild=0 (or localStorage sf-wildlife = "0") turns the animals off
    if (new URLSearchParams(location.search).get("wild") === "0") return;
    try { if (localStorage.getItem("sf-wildlife") === "0" && new URLSearchParams(location.search).get("wild") !== "1") return; } catch { /* private mode */ }
    const lowTier = this.quality.tier === "phone" || this.quality.tier === "low";
    const w = new Wildlife(this.course, lowTier, this.camera.aspect || 16 / 9);
    if (!w.actors.length) return;
    this.wildlife = w; this.hole.add(w.group);
    w.update(0, this.wildFocus, this.camera);
  }
  /** a new shot is set up: hole 17 re-places the moose for the screen shape; hole 11 puts the elk in the putting view */
  wildlifeAim(ball: { x: number; z: number }, dir: { x: number; z: number }, putt: boolean, back: number): void {
    this.wildFocus = { x: ball.x, z: ball.z };
    const w = this.wildlife; if (!w) return;
    if (putt) { const v = THREE.MathUtils.degToRad(this.camera.fov) / 2, hh = Math.atan(Math.tan(v) * this.camera.aspect); w.framePutt({ x: ball.x - dir.x * back, z: ball.z - dir.z * back }, dir, hh, ball, this.camera); }
  }
  /** hole 8: the resident bald eagle pair (null on every other hole) */
  eagles: { pair: EaglePair; models: EagleModel[] } | null = null;
  /** QA / cutaways: false freezes the eagles' clock (their pose still follows it) */
  eaglesRun = true;
  /** hole 8 wildlife: the golden cottonwood + small golden trees on the pond's far bank, and the eagle pair that lives in it */
  private buildWildlife(): void {
    const c = this.course;
    const decid = markDeciduous(c);
    if (!decid.length) return;
    const lowTier = this.quality.tier === "phone" || this.quality.tier === "low";
    const site = eagleSite(c);
    const d = buildDeciduous(decid, lowTier ? 0.55 : 1, site ? site.perch : []);
    if (d) this.hole.add(d.group);
    if (!site) return;
    this.buildShallowStones();
    const pair = new EaglePair(site);
    pair.clock = 8; // perched when the hole opens; first take-off ~18 s later
    const models = [new EagleModel(1), new EagleModel(2)];
    for (const m of models) this.hole.add(m.root);
    this.eagles = { pair, models };
    this.poseEagles();
  }
/** a cluster or two of small, angular, flattened stones along the near shoreline below the photo spot: in a few cm of water, some partly out of it; grey / tan with darker wet tones */
  private buildShallowStones(): void {
    const c = this.course, water = c.heightAt(-4, -356);
    const geo = new THREE.IcosahedronGeometry(1, 1).toNonIndexed();
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = 1 + 0.22 * Math.sin(x * 4.3 + z * 2.9) + 0.18 * Math.sin(y * 5.7 - x * 3.1 + 1.3) + 0.12 * Math.sin(z * 7.9 + y * 2.1); p.setXYZ(i, x * n, y * n * 0.55, z * n); } // lumpy, flattened
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.86, metalness: 0, flatShading: true });
    const N = 16, im = new THREE.InstancedMesh(geo, mat, N);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc3 = new THREE.Vector3(), at = new THREE.Vector3(), col = new THREE.Color();
    const tones = ["#8e9091", "#9b9c9a", "#b8a487", "#c4b190", "#756c62", "#686560"]; // grey, tan, dark wet
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    // shallows right at the bank below the photo spot (the shore there is a few m behind the lens; the engine's pond floor is flat at the waterline, so a stone is a few cm deep by construction)
    const fx = -0.09, fz = 0.996, rx = fz, rz = -fx; // forward (toward the cottonwood) and right
    const clusters = [{ f: 3.6, r: -2.4, n: 5 }, { f: 4.4, r: 0.3, n: 4 }, { f: 3.9, r: 2.5, n: 5 }]; // loose groups, uneven, not a grid
    let n = 0;
    for (const cl of clusters) for (let k = 0; k < cl.n && n < N; k++) {
      const f = cl.f + (rnd() - 0.5) * 1.5, rr = cl.r + (rnd() - 0.5) * 1.7;
      const x = PHOTO_SPOT.x + fx * f + rx * rr, z = PHOTO_SPOT.z + fz * f + rz * rr;
      const depth = water - c.heightAt(x, z); if (depth > 0.07) continue; // only a few cm deep (or dry)
      const r = 0.13 + rnd() * 0.15, hgt = r * (0.6 + rnd() * 0.4);
      e.set((rnd() - 0.5) * 0.35, rnd() * 6.28, (rnd() - 0.5) * 0.35); q.setFromEuler(e);
      sc3.set(r * (1 + rnd() * 0.5), hgt, r * (0.7 + rnd() * 0.4));
      at.set(x, Math.max(c.heightAt(x, z), water - 0.05) + hgt * 0.45, z); // sunk about a third: the top clears the water -> partly out, wet base
      m.compose(at, q, sc3); im.setMatrixAt(n, m);
      col.set(tones[Math.floor(rnd() * tones.length)]!).multiplyScalar(0.9 + rnd() * 0.2); im.setColorAt(n, col); n++;
    }
    im.count = n; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; im.castShadow = false; im.receiveShadow = true;
    if (n) this.hole.add(im); else { geo.dispose(); mat.dispose(); }
  }
    private poseEagles(): void {
    const e = this.eagles; if (!e) return;
    const cp = this.camera.position;
    e.models.forEach((m, i) => {
      const s = e.pair.state(i as 0 | 1);
      m.apply(s, this.time);
      m.root.visible = Math.hypot(s.pos.x - cp.x, s.pos.z - cp.z) < 900; // far off: nothing to see at 2 m
    });
  }
  /** Tileable wind-ripple normal map for the real ponds (shared; scrolled in update()). */
  private rippleTexture(): THREE.Texture {
    const N = 128, cv = document.createElement("canvas"); cv.width = cv.height = N;
    const x = cv.getContext("2d")!; const img = x.createImageData(N, N);
    const hgt = (i: number, j: number) => {
      const a = (i / N) * Math.PI * 2, b = (j / N) * Math.PI * 2;
      return Math.sin(a * 3 + b * 2) * 0.5 + Math.sin(a * 7 - b * 5 + 1.3) * 0.3 + Math.sin(-a * 11 + b * 13 + 0.7) * 0.2 + Math.sin(a * 2 + b * 9 + 2.1) * 0.25;
    };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const dx = hgt(i + 1, j) - hgt(i - 1, j), dy = hgt(i, j + 1) - hgt(i, j - 1);
      const nx = -dx * 2.2, ny = -dy * 2.2, l = Math.hypot(nx, ny, 1);
      const o = (j * N + i) * 4;
      img.data[o] = (nx / l * 0.5 + 0.5) * 255; img.data[o + 1] = (ny / l * 0.5 + 0.5) * 255; img.data[o + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(0.12, 0.12);
    t.userData.shared = true;
    return t;
  }

  private dotTexture(): THREE.Texture {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const x = c.getContext("2d")!;
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 30);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.45, "rgba(255,240,200,0.95)"); gr.addColorStop(1, "rgba(255,220,150,0)");
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  /** Screen-stable ball marker: dark ring, clear middle so the white ball sits inside it. */
  private ballMarkTexture(): THREE.Texture {
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const x = c.getContext("2d")!;
    x.clearRect(0, 0, 128, 128);
    x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.strokeStyle = "rgba(28,18,8,0.9)"; x.lineWidth = 10; x.stroke();
    x.beginPath(); x.arc(64, 64, 52, 0, Math.PI * 2); x.strokeStyle = "rgba(255,236,190,0.95)"; x.lineWidth = 4; x.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }

  private buildSky(): void {
    const geo = new THREE.SphereGeometry(60000, 48, 24);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: [
        ATMOS_GLSL,
        CUMULUS_GLSL,
        "varying vec3 vDir;",
        "float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }",
        "void main(){",
        " vec3 d = normalize(vDir);",
        " vec3 c = atmSky(d);",
        // wispy high cirrus: stretched fbm streaks, only well above the horizon
        " vec2 cp = d.xz / max(d.y, 0.08) * vec2(0.55, 2.2);",
        " float cn = 0.0, ca = 0.5; vec2 q = cp;",
        " for (int i = 0; i < 4; i++) { cn += ca * (sin(q.x * 1.7 + sin(q.y * 0.9)) * 0.5 + 0.5) * (sin(q.y * 2.3 + q.x * 0.4) * 0.5 + 0.5); q = mat2(1.6, 1.2, -1.2, 1.6) * q + 3.1; ca *= 0.5; }",
        " float cir = smoothstep(0.42, 0.78, cn) * smoothstep(0.06, 0.25, d.y) * (1.0 - smoothstep(0.55, 0.95, d.y));",
        " c = mix(c, vec3(0.95, 0.96, 1.0), cir * 0.22);", // a thin high veil, not overcast
        " c = cumulus(d, c);", // fair-weather Montana cumulus over the Bitterroots
        " gl_FragColor = vec4(c, 1.0);",
        " #include <tonemapping_fragment>",
        " #include <colorspace_fragment>",
        " gl_FragColor.rgb += (hash(gl_FragCoord.xy) - 0.5) / 255.0;", // dither: no banding in the gradient
        "}",
      ].join("\n"),
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    this.scene.add(sky);
    (this as unknown as { sky: THREE.Mesh }).sky = sky;
  }

  private terrainMat!: THREE.MeshStandardMaterial;
  private pbrTexCache = new Map<PbrKey, THREE.Texture>();
  /** a shared (round-long) PBR map from public/textures/pbr, configured for seamless world-space tiling */
  pbrTex(key: PbrKey): THREE.Texture {
    const hit = this.pbrTexCache.get(key);
    if (hit) return hit;
    const t = configurePbrTexture(this.tex(PBR_FILES[key], isColorMap(key), true), key, this.renderer.capabilities.getMaxAnisotropy());
    this.pbrTexCache.set(key, t);
    return t;
  }
  private pbrU: TerrainPbrUniforms | null = null;
  private terrainPbr(): TerrainPbrUniforms {
    if (!this.pbrU) this.pbrU = {
      uTurfN: { value: this.pbrTex("turfNormal") }, uSandN: { value: this.pbrTex("sandNormal") }, uNatN: { value: this.pbrTex("nativeNormal") },
      uNatA: { value: this.pbrTex("nativeAlbedo") }, uPbrRA: { value: this.pbrTex("terrainRA") }, uPbrK: { value: 1 }, uNativeK: { value: 1 },
    };
    return this.pbrU;
  }
  private grainTex: THREE.Texture | null = null;
  /** Procedural turf grain blended over the 0.6 m NAIP ortho so the ground stays crisp at address. */
  private addGrain(mat: THREE.Material, strength: number): void {
    if (!this.grainTex) {
      const N = 256, cv = document.createElement("canvas"); cv.width = cv.height = N;
      const x = cv.getContext("2d")!; const img = x.createImageData(N, N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        // tileable value noise + short vertical blade streaks
        // lattice periods 16 / 48 = exactly one texture repeat, so the grain tiles seamlessly (a seam here showed up as a dark/light band every ~50 m at the macro-moisture scale)
        const n = (vnoise((i / N) * 16, (j / N) * 16, 16) * 0.5 + vnoise((i / N) * 48, (j / N) * 48, 48) * 0.3);
        const blade = hash2(i, Math.floor(j / 3)) * 0.35;
        const v = Math.max(0, Math.min(255, (n + blade) * 255 * 0.85 + 20));
        const o = (j * N + i) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = v; img.data[o + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
      this.grainTex = t;
    }
    const grain = this.grainTex;
    const pbrU = this.terrainPbr();
    pbrU.uNativeK.value = nativeStrength(this.course.data.hole);
    const mask = this.maskTex;
    const gsdf = this.gSdfTex, gbox = this.gBox;
    const cut = this.cutTex, patchInfo = this.patchInfo;
    const cT = this.course;
    const tees = [0, 1, 2].map((i) => {
      const t = cT.data.tees[Math.min(i, cT.data.tees.length - 1)]!;
      const dx = cT.pin.x - t.u, dz = cT.pin.z + t.v, l = Math.hypot(dx, dz) || 1;
      return new THREE.Vector4(t.u, -t.v, dx / l, dz / l);
    });
    const texel = mask ? new THREE.Vector2(1 / (mask.image as { width: number }).width, 1 / (mask.image as { height: number }).height) : new THREE.Vector2(1, 1);
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uGrain = { value: grain };
      sh.uniforms.uGrainK = { value: strength };
      sh.uniforms.uMask = { value: mask };
      sh.uniforms.uMaskTexel = { value: texel };
      sh.uniforms.uSunXZ = { value: new THREE.Vector2(SUN_DIR.x, SUN_DIR.z).normalize() };
      sh.uniforms.uGSdf = { value: gsdf };
      sh.uniforms.uGBox = { value: gbox };
      sh.uniforms.uSun3 = { value: SUN_DIR.clone() };
      sh.uniforms.uTees = { value: tees };
      sh.uniforms.uCut = { value: cut };
      sh.uniforms.uPatch = { value: patchInfo };
      Object.assign(sh.uniforms, pbrU);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vGW; varying vec3 vGN;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz; vGN = normalize(mat3(modelMatrix) * objectNormal);");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vGW;\nvarying vec3 vGN;\nuniform sampler2D uGSdf;\nuniform vec4 uGBox;\nuniform vec3 uSun3;\nuniform sampler2D uGrain;\nuniform float uGrainK;\nuniform sampler2D uMask;\nuniform vec2 uMaskTexel;\nuniform vec2 uSunXZ;\nuniform vec4 uTees[3];\nuniform sampler2D uCut;\nuniform vec4 uPatch;\n" + FAIRWAY_GLSL + "\n" + TERRAIN_PBR_DEFINES + TERRAIN_PBR_PARS + "\n")
        .replace("#include <map_fragment>", [
          "#include <map_fragment>",
          "float gDist = length(vGW - cameraPosition);",
          "float gNear = clamp(1.0 - gDist / 110.0, 0.0, 1.0);",
          "vec4 sm = texture2D(uMask, vMapUv);",
          "float mown = sm.r, sand = sm.g, grn = sm.a;",
          "float wild = smoothstep(0.45, 0.68, sm.b);",
          
          "float isGreen = smoothstep(0.68, 0.9, grn);",
          "float isCollar = smoothstep(0.2, 0.42, grn) * (1.0 - isGreen);",
          // near the green the 0.2 m signed distance to the real outline wins: crisp, organic green -> collar -> apron steps
          "vec2 gq = vec2((vGW.x - uGBox.x) / uGBox.z, (-vGW.z - uGBox.y) / uGBox.w);",
          "float inBox = step(0.0, gq.x) * step(gq.x, 1.0) * step(0.0, gq.y) * step(gq.y, 1.0);",
          "float sd = mix(8.0, texture2D(uGSdf, clamp(gq, 0.0, 1.0)).r * 16.0 - 8.0, inBox);",
          "sd += (texture2D(uGrain, vGW.xz * 0.37).r - 0.5) * 0.14;",
          "float useS = inBox * (1.0 - smoothstep(5.0, 7.5, sd));",
          "float gIn = 1.0 - smoothstep(-0.035, 0.035, sd);",
          "float gCol = smoothstep(-0.035, 0.035, sd) * (1.0 - smoothstep(0.86, 0.94, sd));",
          "float gApr = smoothstep(0.86, 0.94, sd) * (1.0 - smoothstep(1.2, 3.2, sd));",
          "isGreen = mix(isGreen, gIn, useS); isCollar = mix(isCollar, gCol, useS);",
          "float isApron = gApr * useS;",
          "vec3 col = diffuseColor.rgb;",
          // ================= real mown fairways (all 18 holes, src/fairway.ts) =================
          "vec4 ct = texture2D(uCut, vMapUv);",
          "float teeF = smoothstep(0.25, 0.75, ct.b);",
          // organic mower edge: the real 1 m fairway outline, bilinear SDF + two octaves of wobble (no stair steps)
          "float fsd = ct.r + (textureLod(uGrain, vGW.xz * 0.083 + 0.21, 3.0).r - 0.57) * 0.9 + (texture2D(uGrain, vGW.xz * 0.61, 1.5).r - 0.57) * 0.22;",
          "float fsAA = max(fwidth(fsd), 0.02);",
          "float isFair = (1.0 - smoothstep(-fsAA, fsAA, fsd)) * (1.0 - isGreen) * (1.0 - isCollar) * (1.0 - teeF);",
          "float fcut = smoothstep(-fsAA, fsAA, fsd) * (1.0 - smoothstep(1.55, 2.05, fsd)) * (1.0 - wild) * (1.0 - teeF) * (1.0 - isGreen) * (1.0 - isCollar) * (1.0 - smoothstep(0.15, 0.35, sand));",
          "vec3 fwAvg = textureLod(map, vMapUv, 6.0).rgb * diffuse;",
          "float fMac = fwMacro(uGrain, vGW.xz);",
          "float fClump = texture2D(uGrain, vGW.xz * 0.31 + 0.4, 3.0).r * 0.55 + texture2D(uGrain, vGW.xz * 0.83 + 0.2, 3.0).r * 0.45;",
          "vec3 fwC = fwAlbedo(col, fwAvg, fMac, fClump);",
          // mowing stripes that follow the real centerline, view- and sun-dependent (not painted bands)
          "vec2 fT = fwTangent(uCut, vMapUv, uMaskTexel);",
          "float fLatV = fwLat(ct.g, uGrain, vGW.xz);",
          "float fSw = fwidth(fLatV) * 6.2831853 / FW_PERIOD;",
          "float fStripe = fwStripe(fLatV, fSw);",
          "vec3 fVd = normalize(vGW - cameraPosition);",
          "float fLean = fwLean(fStripe, fVd, fT);",
          "float fGraz = 1.0 - abs(fVd.y);",
          "fwC = fwSheen(fwC, fStripe, fLean, fVd, fT, uSunXZ);",
          // bolder read of the mowing pattern down the hole (the VR flyover / broadcast look): extra lean contrast past ~60 m
          "fwC *= 1.0 + fLean * 0.1 * smoothstep(40.0, 200.0, length(vGW - cameraPosition));",
          // blade-scale grain combed along the cut (0.02-0.3 m), faded by pixel footprint so it never moires
          "vec2 fQ = vec2(dot(vGW.xz, fT), dot(vGW.xz, vec2(-fT.y, fT.x)));",
          "float fMicro = texture2D(uGrain, vec2(fQ.x * 1.3, fQ.y * 5.5)).r * 0.55 + texture2D(uGrain, vGW.xz * 2.4 + 0.3).r * 0.45;",
          "float fPx = fwidth(vGW.x) + fwidth(vGW.z);",
          "fwC *= 1.0 + (fMicro - 0.57) * 0.32 * (1.0 - smoothstep(0.03, 0.12, fPx));",
          // mid-range turf texture between micro grain and clumps (keeps 30-120 m from going smooth / plastic)
          "float fMid = texture2D(uGrain, vGW.xz * 0.13 + 0.55).r;",
          "fwC *= 1.0 + (fMid - 0.57) * 0.2;",
          // 3DEP undulations read under the low Montana sun: sun-facing slopes lift, back slopes fall into soft shade
          "float fUnd = clamp((dot(normalize(vGN), uSun3) - uSun3.y) * 2.6, -0.2, 0.2);",
          "fwC *= 1.0 + fUnd * 0.45;",
          // sparse healed divots in the real landing zones (drive zone + approach zone), sand-seed filled or grown-in lighter
          "vec2 gCen = vec2(uGBox.x + uGBox.z * 0.5, -(uGBox.y + uGBox.w * 0.5));",
          "float toPin = length(vGW.xz - gCen);",
          "float lz = max(smoothstep(140.0, 185.0, ct.a) * (1.0 - smoothstep(255.0, 300.0, ct.a)), smoothstep(35.0, 60.0, toPin) * (1.0 - smoothstep(140.0, 175.0, toPin)) * 0.8);",
          "vec2 dvg = fQ / vec2(0.75, 0.5); vec2 dvc = floor(dvg); vec2 dvf = fract(dvg) - 0.5;",
          "float dvh = fract(sin(dot(dvc, vec2(127.1, 311.7))) * 43758.5453);",
          "vec2 dvo = (vec2(fract(dvh * 9.7), fract(dvh * 5.3)) - 0.5) * 0.45;",
          "float dvr = length((dvf - dvo) * vec2(1.0, 1.9));",
          "float fDiv = step(1.0 - 0.05 * lz, dvh) * (1.0 - smoothstep(0.09, 0.15, dvr)) * (1.0 - smoothstep(25.0, 45.0, gDist));",
          "vec3 dvCol2 = mix(fwC * vec3(1.16, 1.08, 0.72), vec3(0.17, 0.145, 0.095) * (0.85 + fMicro * 0.3), step(0.45, fract(dvh * 31.0)) * 0.8);",
          "fwC = mix(fwC, dvCol2, fDiv * 0.85);",
          // first cut / intermediate rough: ~1.8 m band, a deeper, slightly bluer, coarser cut mown into the Montana rough
          "vec3 fcC = fwAlbedo(col, fwAvg, fMac, fClump) * vec3(0.8, 0.86, 0.9) * (0.88 + texture2D(uGrain, vGW.xz * 1.7 + 0.9, 1.0).r * 0.22);",
          "fcC *= 1.0 + fUnd * 0.35;",
          "col = mix(col, fwC, isFair);",
          // tee boxes share the same turf (no stripes); wear + divots are layered on below
          "col = mix(col, fwAlbedo(col, fwAvg, fMac, fClump) * 1.03 * (1.0 + (fMicro - 0.57) * 0.25 * (1.0 - smoothstep(0.03, 0.12, fPx))), teeF * (1.0 - isGreen));",
          "col = mix(col, fcC, fcut * 0.88);",
          // intermediate rough beyond the first cut: the aerial's dark, speckled rough strip eases into a coherent longer turf
          "float fRgh = smoothstep(1.6, 2.2, fsd) * (1.0 - smoothstep(4.0, 7.5, fsd)) * (1.0 - wild) * (1.0 - teeF) * (1.0 - isGreen) * (1.0 - isCollar) * (1.0 - smoothstep(0.15, 0.35, sand));",
          "vec3 rgC = fcC * vec3(0.94, 0.95, 0.9) * (0.86 + texture2D(uGrain, vGW.xz * 0.6 + 0.2, 1.0).r * 0.26);",
          "col = mix(col, rgC, fRgh * 0.6);",
          // the height step at the mower line: a thin shadowed lip on the first-cut side, anti-aliased away at range
          "float fEdge = smoothstep(0.0, 0.08, fsd) * (1.0 - smoothstep(0.1, 0.6, fsd)) * (1.0 - teeF) * (1.0 - isGreen) * (1.0 - isCollar);",
          "col *= 1.0 - fEdge * 0.1 * (1.0 - smoothstep(0.08, 0.3, fsAA));",
          // greens: diagonal crosscut checker; collar a denser, darker band
          // greens: smooth light bentgrass (hue from the real 18th green), luminance kept from the NAIP / VR green
          "float gL = dot(col, vec3(0.3, 0.59, 0.11));",
          "vec3 bentHue = vec3(0.68, 1.0, 0.38);", // brighter bent emerald, in step with the fairway palette
          "col = mix(col, bentHue * (max(gL, 0.085) / dot(bentHue, vec3(0.3, 0.59, 0.11))) * 1.5, isGreen * 0.9);",
          // double-cut mow passes (1.1 m): light / dark flips with the view direction, like real cut turf
          "vec2 vdir2 = normalize((vGW - cameraPosition).xz + 1e-4);",
          "vec2 m1 = normalize(vec2(0.82, 0.57)); vec2 m2 = vec2(-m1.y, m1.x);",
          "float p1 = clamp(sin(dot(vGW.xz, m2) * 2.856) * 5.0, -1.0, 1.0), p2 = clamp(sin(dot(vGW.xz, m1) * 2.856) * 5.0, -1.0, 1.0);",
          "float gNearG = clamp(1.0 - gDist / 160.0, 0.0, 1.0);",
          "col *= 1.0 + (p1 * dot(vdir2, m1) * 0.085 + p2 * dot(vdir2, m2) * 0.045) * isGreen * gNearG;",
          // fine bentgrass micro-blade grain along the cut
          "float mb = texture2D(uGrain, vec2(dot(vGW.xz, m1) * 2.2, dot(vGW.xz, m2) * 11.0)).r * 0.6 + texture2D(uGrain, vGW.xz * 7.3).r * 0.4;",
          "col *= 1.0 + (mb - 0.5) * 0.09 * isGreen * clamp(1.0 - gDist / 45.0, 0.0, 1.0);",
          // real lidar micro-undulations read on the turf: sun-facing faces lift, away faces drop
          "float und = clamp((dot(normalize(vGN), uSun3) - uSun3.y) * 3.2, -0.22, 0.22);",
          "col *= 1.0 + und * (isGreen + isCollar * 0.6);",
          // collar: slightly longer, darker, richer cut; apron steps down into the fairway / rough tone
          "vec3 colHue = vec3(0.56, 1.0, 0.33);",
          "col = mix(col, colHue * (max(gL, 0.08) / dot(colHue, vec3(0.3, 0.59, 0.11))) * 1.02, isCollar * 0.9);",
          "col *= 1.0 + (texture2D(uGrain, vGW.xz * 4.1).r - 0.5) * 0.16 * isCollar;",
          "col *= mix(1.0, 0.95, isApron);",
          // turf grain, per surface
          "float g1 = texture2D(uGrain, vGW.xz * 0.9).r;",
          "float g2 = texture2D(uGrain, vGW.xz * 0.21 + 0.37).r;",
          "float g3 = texture2D(uGrain, vGW.xz * 3.1).r;",
          "float gg = g1 * 0.45 + g2 * 0.3 + g3 * 0.25;",
          "float gk = gNear * uGrainK * mix(1.0, 0.12, isGreen) * mix(1.0, 1.45, wild) * (1.0 - sand * 0.8) * mix(1.0, 0.7, mown) * (1.0 - isFair * 0.75) * (1.0 - fcut * 0.5) * (1.0 - fRgh * 0.4);",
          "col *= mix(1.0, 0.72 + gg * 0.58, gk);",
          // fescue / native: golden wisps, longer blades
          "float wisp = texture2D(uGrain, vec2(vGW.x * 1.7, vGW.z * 0.33)).r;",
          "col = mix(col, col * vec3(1.16, 1.1, 0.86) * (0.84 + wisp * 0.44), wild * 0.6 * clamp(1.0 - gDist / 320.0, 0.0, 1.0));",
          // bunkers: fine sand, sun-facing / shaded faces, crisp turf lip
          "float bx = texture2D(uMask, vMapUv + vec2(uMaskTexel.x, 0.0)).g - texture2D(uMask, vMapUv - vec2(uMaskTexel.x, 0.0)).g;",
          "float bz = -(texture2D(uMask, vMapUv + vec2(0.0, uMaskTexel.y)).g - texture2D(uMask, vMapUv - vec2(0.0, uMaskTexel.y)).g);",
          "vec2 inward = vec2(bx, bz); float edge = clamp(length(inward) * 1.6, 0.0, 1.0);",
          "float face = dot(normalize(inward + 1e-5), uSunXZ);",
          "float speck = texture2D(uGrain, vGW.xz * 7.0).r * 0.6 + texture2D(uGrain, vGW.xz * 2.3 + 0.5).r * 0.4;",
          "float inner = smoothstep(0.42, 0.8, sand);",
          "vec3 sandCol = mix(col, vec3(0.86, 0.75, 0.55), 0.5) * (0.9 + speck * 0.2);",
          "col = mix(col, sandCol, inner);",
          "col *= 1.0 + inner * edge * face * 0.45;",
          "float lip = smoothstep(0.06, 0.3, sand) * (1.0 - smoothstep(0.3, 0.55, sand));",
          "col *= 1.0 - lip * 0.42;",
          // ---- raked Montana quartz sand: contour-ish rake grooves, damp compacted edge under the turf lip, soil crumbs
          "float rkA = 0.6 + sin(vGW.x * 0.05) * 0.5 + sin(vGW.z * 0.043 + 1.3) * 0.5;",
          "vec2 rkD = vec2(cos(rkA), sin(rkA));",
          "float rkPh = dot(vGW.xz, rkD) * 26.0 + sin(vGW.x * 0.7) * 1.3 + sin(vGW.z * 0.53 + 1.7) * 1.1 + sin((vGW.x + vGW.z) * 0.31) * 1.6;",
          "float rkF = (1.0 - smoothstep(0.4, 1.2, fwidth(rkPh))) * inner;",
          "float rk = sin(rkPh);",
          "float moist = inner * (1.0 - smoothstep(0.5, 0.92, sand));",
          "vec3 dry = vec3(0.54, 0.505, 0.43) * (0.92 + speck * 0.16);", // bright off-white quartz, as the club drone footage shows,
          "vec3 sandAlb = mix(dry, dry * vec3(0.78, 0.75, 0.7), moist);",
          "col = mix(col, sandAlb * (1.0 - rkF * (rk * 0.5 + 0.5) * 0.045), inner * 0.94);",
          "col *= 1.0 + inner * edge * face * 0.35;",
          "float crumb = step(0.8, texture2D(uGrain, vGW.xz * 9.0).r) * smoothstep(0.35, 0.5, sand) * (1.0 - smoothstep(0.58, 0.72, sand));",
          "col = mix(col, vec3(0.11, 0.085, 0.05), crumb * 0.65 * gNear);",
          // ---- tee boxes: worn stance area, sand-seed-filled + bare divot scars, healed scars, crisp pad edge
          "float teeK = 0.0; vec2 teeL = vec2(0.0); float teeId = 0.0;",
          "for (int ti = 0; ti < 3; ti++) { vec4 T = uTees[ti]; vec2 dd = vGW.xz - T.xy; vec2 L = vec2(dot(dd, vec2(-T.w, T.z)), dot(dd, T.zw)); float kk = (1.0 - smoothstep(2.6, 3.6, abs(L.x))) * (1.0 - smoothstep(3.5, 6.0, abs(L.y))); if (kk > teeK) { teeK = kk; teeL = L; teeId = float(ti); } }",
          "teeK *= smoothstep(0.5, 0.8, mown) * (1.0 - inner);",
          "vec2 dvG = teeL / vec2(0.3, 0.42); vec2 dvC = floor(dvG); vec2 dvF = fract(dvG) - 0.5;",
          "float dvH = fract(sin(dot(dvC + teeId * 17.0, vec2(41.3, 289.1))) * 43758.5);",
          "float dvH2 = fract(dvH * 13.7);",
          "vec2 dvO = (vec2(fract(dvH * 7.1), fract(dvH * 3.3)) - 0.5) * 0.35;",
          "float dvR = length((dvF - dvO) * vec2(1.0, 2.3));",
          "float isDiv = step(0.9, dvH) * (1.0 - smoothstep(0.15, 0.23, dvR)) * teeK * step(0.6, length(teeL));",
          "float healed = step(0.72, dvH) * step(dvH, 0.87) * (1.0 - smoothstep(0.1, 0.24, dvR)) * teeK;",
          "vec3 dvCol = mix(vec3(0.17, 0.13, 0.08), vec3(0.3, 0.26, 0.17), step(0.45, dvH2));",
          "col = mix(col, dvCol * (0.85 + g3 * 0.3), isDiv * 0.9);",
          "col *= mix(vec3(1.0), vec3(1.12, 1.08, 0.8), healed * 0.55);",
          "col *= mix(vec3(1.0), vec3(1.05, 1.03, 0.9), teeK * (1.0 - smoothstep(0.5, 2.5, length(teeL * vec2(0.9, 0.5)))) * 0.7);",
          // ---- crisp mower cut line along every fairway / tee edge
          "float mEdge = smoothstep(0.22, 0.48, mown) * (1.0 - smoothstep(0.52, 0.78, mown));",
          "col *= 1.0 - mEdge * 0.14 * gNear * teeF;",
          // depth between the 3D blades: the soil / thatch under the turf reads a touch darker where blades stand on it
          // under the dynamic blade patch the ground darkens exactly as the blade carpet thins out (no cutoff ring / colour step);
          // static tee carpets keep their own near-camera soil darkening
          "float pCov = (1.0 - smoothstep(uPatch.z * 0.4, uPatch.z, length(vGW.xz - uPatch.xy))) * uPatch.w;",
          "col *= mix(1.0, 0.88, pCov * (1.0 - isGreen) * (1.0 - inner) * (1.0 - isCollar));",
          "col *= mix(1.0, 0.8, (1.0 - smoothstep(10.0, 17.0, gDist)) * teeF * (1.0 - pCov) * (1.0 - inner));",
          // the turf face hanging over every bunker: a darker soil / root band right at the lip
          "col = mix(col, col * vec3(0.55, 0.5, 0.42), smoothstep(0.3, 0.45, sand) * (1.0 - smoothstep(0.45, 0.6, sand)) * 0.8);",
          // ---- native ground: dark soil / thatch and olive cured-grass patches between the sage + fescue (no bare tan at 150+ yds)
          "float soilN = texture2D(uGrain, vGW.xz * 0.043).r * 0.6 + texture2D(uGrain, vGW.xz * 0.17 + 0.3).r * 0.4;",
          "float soilP = smoothstep(0.48, 0.68, soilN);",
          // (lighter than before: the club drone footage shows cured straw grass between the sage, not dark bare soil)
          "col = mix(col, col * vec3(0.86, 0.8, 0.72), wild * soilP * 0.35);",
          // golden cured fescue / straw ground between the plants (drone footage), keeping a little of the photo's variation
          "float strawV = 0.82 + texture2D(uGrain, vGW.xz * 0.6 + 0.13).r * 0.36;",
          "col = mix(col, vec3(0.3, 0.235, 0.11) * strawV * mix(1.0, 0.8, soilP), wild * (1.0 - sand) * 0.8);",
          // real cart paths: smoother, slightly brighter surface with a soft worn edge
          TERRAIN_PBR_ALBEDO,
          "diffuseColor.rgb = col;",
        ].join("\n"))
        .replace("#include <roughnessmap_fragment>", [
          "#include <roughnessmap_fragment>",
          // bentgrass with a faint dew sheen toward the sun; dry sand matte
          // greens: matte bentgrass; the sun specular is also damped below so dapple gaps never blow out to white patches
          "roughnessFactor = mix(roughnessFactor, 0.85, isGreen * clamp(1.0 - gDist / 120.0, 0.0, 1.0));",
          "roughnessFactor = mix(roughnessFactor, 0.84, inner);",
          // fairway: light (away-leaning) stripes a touch glossier than dark ones
          "roughnessFactor = mix(roughnessFactor, 0.86 - fLean * 0.06, isFair);",
          TERRAIN_PBR_ROUGH,
        ].join("\n"))
        .replace("#include <normal_fragment_maps>", [
          "#include <normal_fragment_maps>",
          // multi-scale procedural micro-relief: turf thatch + blade grain, bentgrass micro-blades, raked sand grooves
          "{",
          " vec3 nW = normalize(vGN);",
          " float fN = clamp(1.0 - gDist / 40.0, 0.0, 1.0);",
          " float eN = 0.035;",
          " float tA = texture2D(uGrain, vGW.xz * 3.1).r, tB = texture2D(uGrain, (vGW.xz + vec2(eN, 0.0)) * 3.1).r, tC = texture2D(uGrain, (vGW.xz + vec2(0.0, eN)) * 3.1).r;",
          " vec2 gT = vec2(tB - tA, tC - tA) * (1.0 - inner) * mix(0.35, 0.25, isGreen);",
          " float bA = texture2D(uGrain, vGW.xz * 11.0).r, bB = texture2D(uGrain, (vGW.xz + vec2(0.012, 0.0)) * 11.0).r, bC = texture2D(uGrain, (vGW.xz + vec2(0.0, 0.012)) * 11.0).r;",
          " gT += vec2(bB - bA, bC - bA) * clamp(1.0 - gDist / 18.0, 0.0, 1.0) * mix(0.6, 0.7, inner);",
          " gT += rkD * cos(rkPh) * 0.13 * rkF;",
          " gT *= fN;",
          " nW = normalize(nW - vec3(gT.x, 0.0, gT.y));",
          TERRAIN_PBR_NORMAL,
          " normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);",
          "}",
        ].join("\n"))
        .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\nreflectedLight.directSpecular *= mix(1.0, 0.15, isGreen);\nreflectedLight.indirectSpecular *= mix(1.0, 0.15, isGreen);")
        .replace("#include <emissivemap_fragment>", [
          "#include <emissivemap_fragment>",
          // quartz sand micro-sparkle + morning dew glints on the greens: view-dependent, so they twinkle as the camera moves
          "{",
          " vec3 vdS = normalize(cameraPosition - vGW);",
          " vec3 hp = fract(vec3(mod(floor(vGW.xz * 160.0), 4096.0), floor(dot(vdS.xz, vec2(9.0, 7.0)))).xyx * 0.1031);",
          " hp += dot(hp, hp.yzx + 33.33);",
          " float shh = fract((hp.x + hp.y) * hp.z);",
          " float pxS = clamp(1.0 - fwidth(vGW.x * 160.0) * 0.5, 0.0, 1.0) * step(length(fract(vGW.xz * 160.0) - 0.5), 0.32);",
          " float hv = max(dot(normalize(vdS + uSun3), normalize(vGN)), 0.0);",
          " float spark = step(0.988, shh) * inner * clamp(1.0 - gDist / 20.0, 0.0, 1.0) * (0.3 + hv) * pxS;",
          " float dew = step(0.996, shh) * isGreen * clamp(1.0 - gDist / 18.0, 0.0, 1.0) * pow(hv, 3.0) * pxS;",
          " totalEmissiveRadiance += vec3(1.0, 0.95, 0.85) * (spark * 0.8 + dew * 0.6);",
          // grazing-angle sky sheen off the cut blades: the silvery cast real fairways get looking down the hole
          " totalEmissiveRadiance += vec3(0.56, 0.66, 0.78) * 0.012 * pow(fGraz, 6.0) * (0.65 + 0.35 * fLean) * isFair * (1.0 - fDiv);",
          "}",
        ].join("\n"));
    };
  }
  private maskTex: THREE.DataTexture | null = null;
  /** Real surface classes -> smooth RGBA weights (R mown fairway/tee, G bunker, B fescue/native, A green=1 / collar=0.5). */
  private buildMask(): void {
    const c = this.course, s = c.data.surface;
    const data = new Uint8Array(s.nu * s.nv * 4);
    for (let k = 0; k < s.nu * s.nv; k++) {
      const cl = c.classes[k]!;
      data[k * 4] = cl === 2 || cl === 3 ? 255 : 0;
      data[k * 4 + 1] = cl === 6 ? 255 : 0;
      data[k * 4 + 2] = cl === 0 || cl === 8 ? 255 : cl === 7 ? 176 : 0; // native high-desert ground 1.0, golden fescue 0.69 (both "wild"); under the cart path ribbons: native
      data[k * 4 + 3] = cl === 4 ? 255 : cl === 5 ? 128 : 0;
    }
    // promote cells inside the mapped green outline to full green
    for (let j = 0; j < s.nv; j++) for (let i = 0; i < s.nu; i++) {
      const k = j * s.nu + i; if (data[k * 4 + 3] === 0 && c.classes[k] !== 1) continue;
      const u = s.u0 + (i + 0.5) * s.step, v = s.v0 + (j + 0.5) * s.step;
      if (c.onGreenRing(u, -v)) data[k * 4 + 3] = 255;
    }
    // hole 8 pond banks: soften the 1 m class cells (the rough ring / native edge) so the shore reads as a smooth curve, not stair steps
    if (c.data.hole === 8) {
      const i0 = Math.max(1, Math.floor((-80 - s.u0) / s.step)), i1 = Math.min(s.nu - 2, Math.ceil((90 - s.u0) / s.step));
      const j0 = Math.max(1, Math.floor((280 - s.v0) / s.step)), j1 = Math.min(s.nv - 2, Math.ceil((455 - s.v0) / s.step));
      for (let pass = 0; pass < 3; pass++) {
        const src = data.slice();
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const k = j * s.nu + i; if (data[k * 4 + 3]! > 0 || data[k * 4 + 1]! > 0) continue; // never the green / bunkers
          for (const ch of [2]) { // native / fescue weight only: the mown edges stay crisp
            let sum = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += src[((j + dj) * s.nu + i + di) * 4 + ch]!;
            data[k * 4 + ch] = Math.round(sum / 9);
          }
        }
      }
    }
    const t = new THREE.DataTexture(data, s.nu, s.nv, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.needsUpdate = true;
    this.maskTex = t;
    this.fwField = fairwayField(s, c.classes, c.data.centerline as [number, number][]);
    this.cutTex = fairwayTexture(this.fwField);
  }
  private buildTerrain(): void {
    const c = this.course;
    const t = c.data.terrain;
    const nu = t.nu, nv = t.nv;
    const pos = new Float32Array(nu * nv * 3);
    const uv = new Float32Array(nu * nv * 2);
    const s = c.data.surface;
    const g = c.data.green;
    const gu0 = g.u0 + 2, gu1 = g.u0 + (g.nu - 1) * g.step - 2, gv0 = g.v0 + 2, gv1 = g.v0 + (g.nv - 1) * g.step - 2;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = t.u0 + i * t.step, v = t.v0 + j * t.step;
      const k = j * nu + i;
      let h = c.heightAt(u, -v);
      if (u > gu0 && u < gu1 && v > gv0 && v < gv1) h -= 0.35; // hidden under the fine green patch
      else if (this.bunkerBoxes.some((b) => inBox(b, u, v, 3))) h -= 0.3; // hidden under the fine sculpted bunker mesh
      pos[k * 3] = u; pos[k * 3 + 1] = h; pos[k * 3 + 2] = -v;
      uv[k * 2] = (u - s.u0) / (s.nu * s.step); uv[k * 2 + 1] = (v - s.v0) / (s.nv * s.step);
    }
    const idx: number[] = [];
    for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++) {
      const a = j * nu + i, b = a + 1, cc = a + nu, d = cc + 1;
      idx.push(a, b, cc, b, d, cc);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const tex = this.tex(c.data.naip);
    // photo texture already carries its light: keep the material albedo low so sun + sky don't wash it out
    this.buildMask();
    this.buildGreenSdf();
    this.terrainMat = new THREE.MeshStandardMaterial({ map: tex, color: new THREE.Color(0.6, 0.6, 0.6), roughness: 0.95, metalness: 0, envMapIntensity: 0.15 });
    this.terrainMat.userData.mask = this.maskTex; // disposed with the hole
    this.addGrain(this.terrainMat, 1);
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.receiveShadow = true;
    this.hole.add(mesh);
  }

  private buildGreenPatch(): void {
    const c = this.course;
    const g = c.data.green;
    const s = c.data.surface;
    const step = 0.25;
    const nu = Math.round(((g.nu - 1) * g.step) / step) + 1, nv = Math.round(((g.nv - 1) * g.step) / step) + 1;
    const pos = new Float32Array(nu * nv * 3), uv = new Float32Array(nu * nv * 2);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = g.u0 + i * step, v = g.v0 + j * step, k = j * nu + i;
      pos[k * 3] = u; pos[k * 3 + 1] = c.heightAt(u, -v); pos[k * 3 + 2] = -v;
      uv[k * 2] = (u - s.u0) / (s.nu * s.step); uv[k * 2 + 1] = (v - s.v0) / (s.nv * s.step);
    }
    const idx: number[] = [];
    for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++) {
      const a = j * nu + i, b = a + 1, cc = a + nu, d = cc + 1;
      idx.push(a, b, cc, b, d, cc);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.receiveShadow = true;
    this.hole.add(mesh);
  }

  /** Fine 0.25 m sculpted bunker meshes over every real bunker (steep turf-lipped faces, recessed floors), on the green patch's
   *  lattice so they meet it watertight; triangles the green patch already covers are skipped (no z-fighting). */
  private buildBunkerPatches(): void {
    const c = this.course, g = c.data.green, s = c.data.surface, st = 0.25;
    const gu1 = g.u0 + (g.nu - 1) * g.step, gv1 = g.v0 + (g.nv - 1) * g.step;
    const snap = (x: number, o: number) => o + Math.round((x - o) / st) * st;
    for (const b of this.bunkerBoxes) {
      const u0 = snap(b.u0, g.u0), v0 = snap(b.v0, g.v0);
      const nu = Math.round((snap(b.u1, g.u0) - u0) / st) + 1, nv = Math.round((snap(b.v1, g.v0) - v0) / st) + 1;
      if (nu < 2 || nv < 2 || nu * nv > 400000) continue;
      const pos = new Float32Array(nu * nv * 3), uv = new Float32Array(nu * nv * 2);
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const u = u0 + i * st, v = v0 + j * st, k = j * nu + i;
        pos[k * 3] = u; pos[k * 3 + 1] = c.heightAt(u, -v); pos[k * 3 + 2] = -v;
        uv[k * 2] = (u - s.u0) / (s.nu * s.step); uv[k * 2 + 1] = (v - s.v0) / (s.nv * s.step);
      }
      const idx: number[] = [];
      for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++) {
        const cu = u0 + (i + 0.5) * st, cv = v0 + (j + 0.5) * st;
        if (cu > g.u0 && cu < gu1 && cv > g.v0 && cv < gv1) continue; // the fine green patch owns this square
        const a = j * nu + i, bb = a + 1, cc = a + nu, d = cc + 1;
        idx.push(a, bb, cc, bb, d, cc);
      }
      if (!idx.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, this.terrainMat);
      mesh.receiveShadow = true;
      this.hole.add(mesh);
    }
  }

  /** Real 3D instanced turf blades: tees, collar ring, bunker lips + the dynamic patch that follows the ball (src/grass-blades.ts). */
  private buildTurfBlades(): void {
    const s = this.course.data.surface;
    const naip = this.terrainMat.map!;
    this.turf = buildTurf(this.course, this.hole, {
      time: this.treeTime, wind: this.vegWind, naip, surf: new THREE.Vector4(s.u0, s.v0, s.nu * s.step, s.nv * s.step),
      grain: this.grainTex ?? undefined, cut: this.cutTex ?? undefined, cutTexel: new THREE.Vector2(1 / s.nu, 1 / s.nv), patch: this.patchInfo, field: this.fwField ?? undefined,
    }, this.quality.turfDensity, this.quality.patchCap, this.quality.patchDensity, this.quality.patchRadius);
    this.turfCounts = this.turf.counts;
    const t = this.course.teePos("gold");
    this.turf.focus(t.x, t.z);
  }

  /** Mesh over a shared north-up E/N grid, placed into the current hole's game frame. */
  private gridMeshEN(gd: EnGrid, height: (x: number, z: number) => number): THREE.Mesh {
    const nu = gd.nu, nv = gd.nv, c = this.course;
    const pos = new Float32Array(nu * nv * 3), uvs = new Float32Array(nu * nv * 2);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      const p = c.fromEN(gd.e0 + i * gd.step, gd.n0 + j * gd.step);
      pos[k * 3] = p.x; pos[k * 3 + 1] = height(p.x, p.z); pos[k * 3 + 2] = p.z;
      uvs[k * 2] = i / (nu - 1); uvs[k * 2 + 1] = j / (nv - 1);
    }
    const idx = new Uint32Array((nu - 1) * (nv - 1) * 6);
    let q = 0;
    for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++) {
      const a = j * nu + i, b = a + 1, cc = a + nu, d = cc + 1;
      idx[q++] = a; idx[q++] = b; idx[q++] = cc; idx[q++] = b; idx[q++] = d; idx[q++] = cc;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    // real imagery; photo already carries its light, so keep the albedo low
    return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: this.tex(gd.tex, true, true), color: new THREE.Color(0.56, 0.56, 0.56) }));
  }

  private buildMid(): void {
    const c = this.course, b = c.bounds;
    const mesh = this.gridMeshEN(c.shared.data.mid, (x, z) => {
      if (x > b.minX + 6 && x < b.maxX - 6 && z > b.minZ + 6 && z < b.maxZ - 6) return c.heightAt(x, z) - 2.5;
      return c.midAt(x, z) - 0.25;
    });
    mesh.receiveShadow = true;
    // the mid ring photo is ~2 m/px: past ~50 m it stretches into smeared streaks, so break it up with fine world-space noise (a speckled, scrubby
    // read like the mountain ring's micro detail), fading in with distance so the near ground is untouched
    const mat = mesh.material as THREE.MeshLambertMaterial;
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vMidW;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvMidW = (modelMatrix * vec4(position, 1.0)).xz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", [
        "#include <common>", "varying vec2 vMidW;",
        "float mdH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
        "float mdN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(mdH(i), mdH(i + vec2(1.0, 0.0)), f.x), mix(mdH(i + vec2(0.0, 1.0)), mdH(i + vec2(1.0, 1.0)), f.x), f.y); }",
      ].join("\n")).replace("#include <map_fragment>", [
        "#include <map_fragment>",
        "{ float md = length(vViewPosition);",
        "  float dt = mdN(vMidW * 0.35) * 0.3 + mdN(vMidW * 1.1) * 0.4 + mdN(vMidW * 3.2) * 0.3;",
        "  float lo = mdN(vMidW * 0.12);",
        "  diffuseColor.rgb *= mix(1.0, 0.5 + dt * 1.0 + (lo - 0.5) * 0.3, smoothstep(45.0, 140.0, md) * (1.0 - smoothstep(900.0, 2200.0, md))); }",
      ].join("\n"));
    };
    this.hole.add(mesh);
  }

  private vegChunks: VegChunk[] = [];
  private vegWind = { value: new THREE.Vector2() };
  vegCounts: number[] = [];
  /** Native Montana vegetation: sagebrush, bitterbrush / serviceberry scrub, golden fescue banks (src/vegetation.ts) */
  private buildVeg(): void {
    const atlas = this.tex("tex/veg-atlas.webp", true, true);
    atlas.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    atlas.generateMipmaps = true; atlas.minFilter = THREE.LinearMipmapLinearFilter; atlas.magFilter = THREE.LinearFilter;
    const mat = vegMaterial(atlas, this.treeTime, this.vegWind);
    const v = buildVegetation(this.course, this.hole, mat, true);
    this.vegChunks = v.chunks; this.vegCounts = v.counts; this.vegDecals = v.decals;
    this.vegHidden = []; this.vegBase.clear(); this.vegLast = null;
  }
  private vegDecals: { mesh: THREE.InstancedMesh; items: { kind: number; x: number; z: number; w: number }[] } | null = null;
  private vegHidden: { mesh: THREE.InstancedMesh; idx: number[] }[] = [];
  private vegBase = new Map<THREE.InstancedMesh, Float32Array>();
  private vegLast: [number, number, number, number] | null = null;
  private vegRestore(): void {
    for (const h of this.vegHidden) {
      const base = this.vegBase.get(h.mesh); if (!base) continue;
      const arr = h.mesh.instanceMatrix.array as Float32Array;
      for (const i of h.idx) for (let k = 0; k < 16; k++) arr[i * 16 + k] = base[i * 16 + k]!;
      h.mesh.instanceMatrix.needsUpdate = true;
    }
    this.vegHidden = [];
  }
  /** Display-only: sage / scrub (and their contact shadows) standing in the narrow corridor from just behind the ball to ~55 m down the aim line are
   *  hidden, so a bush never cuts through the aim arc the camera sees along it. Physics does not use vegetation. Restored on the next call. */
  private clearVegAlongArc(ax: number, az: number, bx: number, bz: number): void {
    this.vegLast = [ax, az, bx, bz];
    this.vegRestore();
    const l = Math.hypot(bx - ax, bz - az) || 1, dx = (bx - ax) / l, dz = (bz - az) / l, reach = Math.min(l, 55);
    const hide = (mesh: THREE.InstancedMesh, items: { kind: number; x: number; z: number; w: number }[]): void => {
      const idx: number[] = [];
      items.forEach((it, i) => {
        if (it.kind > 2) return;
        const rx = it.x - ax, rz = it.z - az, along = rx * dx + rz * dz;
        if (along < -5.5 || along > reach) return;
        if (Math.abs(-rx * dz + rz * dx) < 1.4 + 0.6 * it.w) idx.push(i);
      });
      if (!idx.length) return;
      if (!this.vegBase.has(mesh)) this.vegBase.set(mesh, (mesh.instanceMatrix.array as Float32Array).slice());
      const arr = mesh.instanceMatrix.array as Float32Array;
      for (const i of idx) for (let k = 0; k < 16; k++) arr[i * 16 + k] = 0;
      mesh.instanceMatrix.needsUpdate = true;
      this.vegHidden.push({ mesh, idx });
    };
    for (const ch of this.vegChunks) {
      if (ch.kind > 2) continue;
      for (const m of [ch.mesh, ...(ch.hero ?? [])]) if ((m as THREE.InstancedMesh).isInstancedMesh) hide(m as THREE.InstancedMesh, ch.items);
    }
    if (this.vegDecals) hide(this.vegDecals.mesh, this.vegDecals.items);
  }
  private gSdfTex: THREE.DataTexture | null = null;
  private gBox = new THREE.Vector4(0, 0, 1, 1);
  /** 0.2 m signed distance to the mapped green outline (lidar green ring): crisp organic green / collar / apron steps */
  private buildGreenSdf(): void {
    const g = this.course.data.green, ring = g.ring;
    const st = 0.2, w = (g.nu - 1) * g.step, h = (g.nv - 1) * g.step;
    const nu = Math.ceil(w / st) + 1, nv = Math.ceil(h / st) + 1;
    const data = new Uint8Array(nu * nv);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = g.u0 + i * st, v = g.v0 + j * st;
      let d = Infinity, inside = false;
      for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
        const [ua, va] = ring[a]!, [ub, vb] = ring[b]!;
        if ((va > v) !== (vb > v) && u < ((ub - ua) * (v - va)) / (vb - va) + ua) inside = !inside;
        const dx = ua - ub, dy = va - vb, l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((u - ub) * dx + (v - vb) * dy) / l2));
        d = Math.min(d, Math.hypot(u - ub - dx * t, v - vb - dy * t));
      }
      const sd = inside ? -d : d;
      data[j * nu + i] = Math.max(0, Math.min(255, Math.round(((sd + 8) / 16) * 255)));
    }
    const t = new THREE.DataTexture(data, nu, nv, THREE.RedFormat, THREE.UnsignedByteType);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
    this.gSdfTex = t;
    this.gBox.set(g.u0, g.v0, (nu - 1) * st, (nv - 1) * st);
  }
  private treeTime = { value: 0 };
  private shadowTex: THREE.Texture | null = null;
  private buildTrees(): void {
    this.heroChunks = [];
    const c = this.course;
    const atlas = this.tex("tex/pines.webp", true, true);
    atlas.generateMipmaps = true;
    atlas.anisotropy = this.quality.anisotropy;
    // three vertical cards at 60 degrees; normals bowed outward so each crown has a lit and a shaded side
    const card = (variant: number) => {
      const parts: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 3; k++) {
        const p = new THREE.PlaneGeometry(0.5, 1).translate(0, 0.5, 0).rotateY((k * Math.PI) / 3);
        const uv = p.attributes.uv!.array as Float32Array;
        for (let i = 0; i < uv.length; i += 2) uv[i] = (uv[i]! + variant) / 3;
        const ps = p.attributes.position!.array as Float32Array, n = p.attributes.normal!.array as Float32Array;
        for (let i = 0; i < n.length; i += 3) {
          const x = ps[i]! * 2.2, z = ps[i + 2]! * 2.2, y = 0.5 + (ps[i + 1]! - 0.55) * 0.4;
          const l = Math.hypot(x, y, z); n[i] = x / l; n[i + 1] = y / l; n[i + 2] = z / l;
        }
        parts.push(p);
      }
      return mergeGeometries(parts)!;
    };
    const mat = new THREE.MeshLambertMaterial({ map: atlas, alphaTest: 0.45, side: THREE.DoubleSide, alphaToCoverage: true, color: new THREE.Color(0.9, 0.9, 0.88) });
    const tt = this.treeTime;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = tt;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime; varying float vTreeY;")
        .replace("#include <begin_vertex>", [
          "#include <begin_vertex>",
          "float tH = transformed.y; vTreeY = tH;",
          "vec2 ip = vec2(0.0);",
          "#ifdef USE_INSTANCING", "ip = instanceMatrix[3].xz;", "#endif",
          "float ph = dot(ip, vec2(0.13, 0.17));",
          "float sway = sin(uTime * 1.1 + ph) * 0.6 + sin(uTime * 2.6 + ph * 1.7) * 0.25;",
          "transformed.x += sway * 0.016 * tH * tH;",
          "transformed.z += cos(uTime * 0.85 + ph) * 0.009 * tH * tH;",
        ].join("\n"));
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vTreeY;")
        .replace("#include <map_fragment>", [
          "#include <map_fragment>",
          // far crowns (150-400 m): the atlas mips average needles with the transparent gaps, so alpha-tested cards thin out and
          // go fuzzy; scale alpha back up with the mip level so distant pines keep a full, crisp silhouette (Golus-style)
          "#ifdef USE_MAP",
          "vec2 tdx = dFdx(vMapUv * vec2(1152.0, 768.0)), tdy = dFdy(vMapUv * vec2(1152.0, 768.0));",
          "float tMip = max(0.0, 0.5 * log2(max(dot(tdx, tdx), dot(tdy, tdy))));",
          "diffuseColor.a *= 1.0 + tMip * 0.25;",
          "#endif",
          "diffuseColor.rgb *= mix(vec3(0.5, 0.56, 0.52), vec3(1.1, 1.06, 0.92), smoothstep(0.04, 0.85, vTreeY));",
        ].join("\n"));
    };
    // keep the address camera (9.5 m behind each tee, looking at the pin) clear of foliage cards; physics still uses every tree
    const cams = c.data.tees.map((t) => { const l = Math.hypot(c.pin.x - t.u, c.pin.z + t.v) || 1; const dx = (c.pin.x - t.u) / l, dz = (c.pin.z + t.v) / l; return { x: t.u - dx * 5, z: -t.v - dz * 5, dx, dz }; });
    // visual-only (physics still uses every tree): nothing grows within a few metres of the camera, nor in the lane right in front of it
    // (camera -> first 16 m of the aim line) where a crown would fill the lens
    const clear = (t: { x: number; z: number; h: number; r: number }) => cams.every((q) => {
      const rx = t.x - q.x, rz = t.z - q.z, d = Math.hypot(rx, rz);
      if (d < Math.max(6, t.h * 0.4)) return false;
      const along = rx * q.dx + rz * q.dz, lat = Math.abs(-rx * q.dz + rz * q.dx);
      return !(along > -2 && along < 20 && lat < t.r * 0.9 + 1.6);
    });
    const near = c.trees.filter((t) => !isDeciduous(t) && clear(t)); // hole 8's golden cottonwood clump is drawn by buildWildlife()
    const all = [...near, ...c.farTrees.filter(clear)];
    // per-tree colour families: dark blue-green ponderosa, olive, sun-warmed
    const fam = [[0.86, 0.94, 0.9], [1.0, 1.0, 0.84], [1.08, 1.0, 0.86]];
    // hero holes: real near ponderosas inside the hole get the sculpted .glb pines once they stream in (cards until then)
    const hero = HERO_HOLES.has(c.data.hole);
    const heroSet = new Set(hero ? near : []);
    const cardSlots: CardSlot[] = [];
    for (let v = 0; v < 3; v++) {
      const list = all.filter((t) => Math.floor(hash2(t.x * 1.7, t.z * 0.3) * 3) === v);
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(card(v), mat, list.length);
      cardSlots.push({ im, list, idx: list.map((t, i) => (heroSet.has(t) ? i : -1)).filter((i) => i >= 0) });
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), s2 = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
      const up = new THREE.Vector3(0, 1, 0), ax = new THREE.Vector3();
      list.forEach((t, i) => {
        q.setFromAxisAngle(up, hash2(t.x, t.z) * Math.PI * 2);
        ax.set(hash2(t.z, 1.3) - 0.5, 0, hash2(t.x, 2.7) - 0.5).normalize();
        q2.setFromAxisAngle(ax, (hash2(t.x * 0.7, t.z * 1.9) - 0.5) * 0.06); // slight natural lean
        q.premultiply(q2);
        const hh = t.h * 1.04;
        const w = hh * (t.kind === 0 ? 0.88 + hash2(t.z, t.x) * 0.36 : 1.3);
        s2.set(w, hh, w); p.set(t.x, t.y0 - 0.15, t.z);
        m4.compose(p, q, s2); im.setMatrixAt(i, m4);
        const f = fam[Math.floor(hash2(t.x * 5.1, t.z * 2.3) * 3)]!, k = 0.86 + hash2(t.x * 3, t.z) * 0.26;
        im.setColorAt(i, col.setRGB(k * f[0]!, k * f[1]!, k * f[2]!));
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true; // dappled pine shadows on greens / fairways, like the real 18th green
      this.hole.add(im);
    }
    if (hero) this.loadHeroDressing(c, [...heroSet], cardSlots);
    // grounded canopy: soft contact shadow + pine-straw ring under each real near tree
    if (!this.shadowTex) {
      const cv = document.createElement("canvas"); cv.width = cv.height = 128;
      const x = cv.getContext("2d")!;
      const g1 = x.createRadialGradient(64, 64, 0, 64, 64, 63);
      g1.addColorStop(0, "rgba(28,22,10,0.62)"); g1.addColorStop(0.35, "rgba(52,38,18,0.42)"); g1.addColorStop(0.7, "rgba(96,72,38,0.18)"); g1.addColorStop(1, "rgba(96,72,38,0)");
      x.fillStyle = g1; x.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 260; i++) { // needle litter flecks
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 52;
        x.strokeStyle = "rgba(120,86,44," + (0.15 + Math.random() * 0.2) + ")"; x.lineWidth = 1;
        const px = 64 + Math.cos(a) * r, py = 64 + Math.sin(a) * r, b = Math.random() * Math.PI;
        x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(b) * 4, py + Math.sin(b) * 4); x.stroke();
      }
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.userData.shared = true;
      this.shadowTex = t;
    }
    const dm = new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const dg = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const inC = near.filter((t) => c.inBounds(t.x, t.z));
    if (inC.length) {
      const di = new THREE.InstancedMesh(dg, dm, inC.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s2 = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), nv = new THREE.Vector3();
      inC.forEach((t, i) => {
        const n = c.normalAt(t.x, t.z); nv.set(n.x, n.y, n.z); q.setFromUnitVectors(up, nv);
        const r = Math.max(2.5, t.h * 0.42);
        s2.set(r * 2, 1, r * 2); p.set(t.x - SUN_DIR.x * r * 0.25, c.heightAt(t.x, t.z) + 0.06, t.z - SUN_DIR.z * r * 0.25);
        m4.compose(p, q, s2); di.setMatrixAt(i, m4);
      });
      di.renderOrder = 1;
      this.hole.add(di);
    }
  }

  /**
   * Far hero pines: the same flat pine cards the rest of the course uses, rebuilt per chunk from the card matrices / colours
   * (read before the cards are zeroed), so beyond the tier's card distance a chunk draws ~12 triangles per tree, not 3.6k.
   */
  private buildFarPineCards(chunks: HeroChunk[], slots: CardSlot[]): void {
    const owner = new Map<Course["trees"][number], HeroChunk>();
    for (const ch of chunks) for (const t of ch.trees ?? []) owner.set(t, ch);
    const m4 = new THREE.Matrix4(), col = new THREE.Color();
    // far hero pines stand in for a dense sculpted crown, so they get a fuller, slightly brighter card than the course's far filler pines:
    // wider cards, a lower alpha cut, a stronger mip alpha boost (the c4ad490 crown fix, pushed further) and +12% instance brightness
    const widen = new THREE.Matrix4().makeScale(1.16, 1, 1.16);
    const farMats = new Map<THREE.Material, THREE.Material>();
    const farMat = (base: THREE.Material): THREE.Material => {
      let m = farMats.get(base);
      if (!m) {
        m = base.clone(); m.alphaTest = Math.min(base.alphaTest, 0.32);
        const prev = base.onBeforeCompile;
        m.onBeforeCompile = (sh, r) => { prev.call(base, sh, r); sh.fragmentShader = sh.fragmentShader.replace("tMip * 0.25;", "tMip * 0.6;"); };
        m.customProgramCacheKey = () => "sf-pine-far-card";
        farMats.set(base, m);
      }
      return m;
    };
    for (const ch of chunks) ch.card = [];
    for (const s of slots) {
      const per = new Map<HeroChunk, number[]>();
      for (const i of s.idx) { const ch = owner.get(s.list[i]!); if (!ch) continue; let a = per.get(ch); if (!a) per.set(ch, (a = [])); a.push(i); }
      for (const [ch, ids] of per) {
        const im = new THREE.InstancedMesh(s.im.geometry, farMat(s.im.material as THREE.Material), ids.length);
        ids.forEach((i, k) => { s.im.getMatrixAt(i, m4); im.setMatrixAt(k, m4.multiply(widen)); if (s.im.instanceColor) { s.im.getColorAt(i, col); im.setColorAt(k, col.multiplyScalar(1.12)); } });
        im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.castShadow = true; im.visible = false; im.name = "hero-far-cards";
        im.computeBoundingSphere();
        this.hole.add(im); ch.card!.push(im);
      }
    }
  }

  private heroMats: HeroMaterials | null = null;
  private heroChunks: HeroChunk[] = [];
  private teeMarkerGroups: { g: THREE.Group; color: string }[] = [];
  /** stream in the hero .glb set for this hole: sculpted pines replace their cards, granite boulders, A-frame markers */
  private loadHeroDressing(c: Course, trees: Course["trees"], cardSlots: CardSlot[]): void {
    const p = loadHeroLib(import.meta.env.BASE_URL).then((lib) => {
      if (!lib || this.course !== c) return;
      if (!this.heroMats) this.heroMats = heroMaterials((k) => this.pbrTex(k), this.treeTime);
      const mats = this.heroMats;
      this.heroChunks = buildHeroPines(lib, mats, trees);
      const proxy = this.quality.shadowProxy && Number.isFinite(this.quality.pineCardDist);
      if (proxy) for (const ch of this.heroChunks) for (const im of [...ch.hi, ...ch.lo]) im.castShadow = false;
      for (const ch of this.heroChunks) for (const im of [...ch.hi, ...ch.lo]) this.hole.add(im);
      if (Number.isFinite(this.quality.pineCardDist)) this.buildFarPineCards(this.heroChunks, cardSlots);
      updateHeroLod(this.heroChunks, this.camera.position, this.quality.pineLodDist, this.quality.pineCardDist, proxy ? this.quality.shadowReach : 0);
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      for (const s of cardSlots) { for (const i of s.idx) s.im.setMatrixAt(i, zero); s.im.instanceMatrix.needsUpdate = true; s.im.computeBoundingSphere(); }
      const spots = boulderSpots(c.data.surface, c.classes, c.trees, 16, c.data.hole);
      for (const im of buildBoulders(lib, mats, spots, (x, z) => c.heightAt(x, z))) this.hole.add(im);
      // sculpted Big Sagebrush on the same real placements as the sage cards, swapped in by distance
      const vl = this.vegLast; this.vegRestore(); // the sculpted sage copies the card matrices: build it from the untouched ones
      for (const ch of this.vegChunks) {
        if (ch.kind > 1 || !(ch.mesh as THREE.InstancedMesh).isInstancedMesh) continue;
        ch.hero = buildHeroSage(lib, mats, ch.mesh as THREE.InstancedMesh, TILE_FILL[ch.kind]!);
        if (this.quality.shadowProxy) for (const m of ch.hero) m.castShadow = false;
        for (const m of ch.hero) this.hole.add(m);
      }
      if (vl) this.clearVegAlongArc(...vl);
      for (const m of this.teeMarkerGroups) {
        const a = teeMarker(lib, mats, m.color);
        a.position.copy(m.g.position); a.rotation.copy(m.g.rotation); a.rotateY(Math.PI / 2); // ridge runs across the line of play
        m.g.visible = false; this.hole.add(a);
      }
    });
    this.deferred.push(p); // sculpted pines replace their cards when they arrive; the cards read fine until then
  }

  private buildTeeMarkers(): void {
    this.teeMarkerGroups = [];
    const c = this.course;
    const colors: Record<string, string> = { copper: "#b8693d", gold: "#d9b14a", silver: "#c8ccd2" };
    const bodyMat = new THREE.MeshStandardMaterial({ color: "#141414", roughness: 0.55, metalness: 0.35 });
    const bodyG = new THREE.ConeGeometry(0.11, 0.2, 4, 1).rotateY(Math.PI / 4).translate(0, 0.1, 0);
    const tipG = new THREE.ConeGeometry(0.03, 0.054, 4, 1).rotateY(Math.PI / 4).translate(0, 0.173, 0);
    for (const t of c.data.tees) {
      const band = new THREE.MeshStandardMaterial({ color: colors[t.id] ?? "#ddd", roughness: 0.3, metalness: 0.85 });
      const dx = c.pin.x - t.u, dz = c.pin.z + t.v, l = Math.hypot(dx, dz) || 1;
      for (const side of [-1, 1]) {
        const x = t.u + (-dz / l) * side * 3.2, z = -t.v + (dx / l) * side * 3.2;
        const g = new THREE.Group();
        const b = new THREE.Mesh(bodyG, bodyMat), tp = new THREE.Mesh(tipG, band);
        b.castShadow = tp.castShadow = true;
        g.add(b, tp);
        g.position.set(x, c.heightAt(x, z) - 0.01, z);
        g.rotation.y = Math.atan2(dx, dz);
        this.hole.add(g);
        this.teeMarkerGroups.push({ g, color: colors[t.id] ?? "#ddd" });
      }
    }
    // subtle flush yardage plates on the real centerline: 200 / 150 / 100 yds to the pin (blue / white / red), fairway only
    const cl = c.data.centerline;
    if (cl.length >= 2) {
      const pts = cl.map(([u, v]) => ({ x: u, z: -v }));
      const plates: [number, string][] = [[182.88, "#2f5fb0"], [137.16, "#f2efe6"], [91.44, "#b8322e"]];
      for (const [dist, colr] of plates) {
        let hit: { x: number; z: number } | null = null;
        for (let i = pts.length - 1; i > 0 && !hit; i--) {
          const a = pts[i]!, b = pts[i - 1]!;
          for (let k = 0; k <= 50; k++) {
            const t = k / 50, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
            if (Math.hypot(x - c.pin.x, z - c.pin.z) >= dist) { hit = { x, z }; break; }
          }
        }
        if (!hit || c.surfaceAt(hit.x, hit.z) !== "fairway") continue;
        const n = c.normalAt(hit.x, hit.z);
        const plate = new THREE.Mesh(new THREE.CircleGeometry(0.22, 24), new THREE.MeshStandardMaterial({ color: colr, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -3 }));
        const rim = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.27, 24), new THREE.MeshStandardMaterial({ color: "#2b2a24", roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3 }));
        for (const m of [plate, rim]) {
          m.position.set(hit.x, c.heightAt(hit.x, hit.z) + 0.02, hit.z);
          m.lookAt(hit.x + n.x, m.position.y + n.y, hit.z + n.z);
          this.hole.add(m);
        }
      }
    }
  }

  private buildFlag(): { cloth: THREE.Mesh; base: Float32Array } {
    const c = this.course, p = c.pin;
    const n = c.normalAt(p.x, p.z);
    // cup (4.25 in): chamfered dark-soil rim, crisp white liner set an inch down, deep interior with the far wall catching light
    const cc = document.createElement("canvas"); cc.width = cc.height = 256;
    const cx = cc.getContext("2d")!;
    const turf = cx.createRadialGradient(128, 128, 72, 128, 128, 128); turf.addColorStop(0, "rgba(34,48,20,0.85)"); turf.addColorStop(0.35, "rgba(52,70,30,0.35)"); turf.addColorStop(1, "rgba(52,70,30,0)");
    cx.fillStyle = turf; cx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 420; i++) { // cut grass blades overhanging the edge
      const a = Math.random() * Math.PI * 2, r0 = 70 + Math.random() * 6, l = 3 + Math.random() * 6;
      cx.strokeStyle = "rgba(" + (70 + Math.random() * 40 | 0) + "," + (100 + Math.random() * 40 | 0) + ",44,0.9)"; cx.lineWidth = 1.2;
      cx.beginPath(); cx.moveTo(128 + Math.cos(a) * (r0 + l), 128 + Math.sin(a) * (r0 + l)); cx.lineTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0); cx.stroke();
    }
    const soil = cx.createRadialGradient(128, 128, 60, 128, 128, 72); soil.addColorStop(0, "#2a1f15"); soil.addColorStop(0.6, "#4a3826"); soil.addColorStop(1, "#5a4630");
    cx.beginPath(); cx.arc(128, 128, 71, 0, Math.PI * 2); cx.fillStyle = soil; cx.fill();
    cx.beginPath(); cx.arc(128, 128, 64, 0, Math.PI * 2); cx.fillStyle = "#f3f1ea"; cx.fill();
    const inside = cx.createLinearGradient(0, 64, 0, 192); inside.addColorStop(0, "#8d8a80"); inside.addColorStop(0.18, "#3a3933"); inside.addColorStop(0.55, "#141512"); inside.addColorStop(1, "#060706");
    cx.beginPath(); cx.arc(128, 131, 59, 0, Math.PI * 2); cx.fillStyle = inside; cx.fill();
    cx.beginPath(); cx.arc(128, 142, 40, 0, Math.PI * 2); cx.fillStyle = "rgba(0,0,0,0.55)"; cx.fill();
    const ct = new THREE.CanvasTexture(cc); ct.colorSpace = THREE.SRGBColorSpace;
    const cup = new THREE.Mesh(new THREE.PlaneGeometry(0.216, 0.216), new THREE.MeshBasicMaterial({ map: ct, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
    cup.position.set(p.x, p.y + 0.012, p.z);
    cup.lookAt(p.x + n.x, p.y + 0.012 + n.y, p.z + n.z);
    cup.renderOrder = 2;
    this.hole.add(cup);
    this.cupMesh = cup;
    const burgundy = new THREE.MeshStandardMaterial({ color: "#f1efe8", roughness: 0.35, metalness: 0.05, transparent: true });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.3, 10), burgundy);
    pole.position.y = 1.15; pole.castShadow = true;
    const ferrule = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshStandardMaterial({ color: "#c9a45c", metalness: 0.8, roughness: 0.3, transparent: true }));
    ferrule.position.y = 2.32;
    const cg = new THREE.PlaneGeometry(0.75, 0.48, 20, 6).translate(0.375, 0, 0);
    // burgundy Stock Farm flag: woven cloth, brass border, brass hole number
    const fc = document.createElement("canvas"); fc.width = 256; fc.height = 164;
    const fx = fc.getContext("2d")!;
    for (let yy = 0; yy < 4; yy++) for (let xx = 0; xx < 6; xx++) { fx.fillStyle = (xx + yy) % 2 ? "#f4f1ea" : "#c8202c"; fx.fillRect(xx * 256 / 6, yy * 41, 256 / 6 + 1, 42); }
    for (let y = 0; y < 164; y += 2) { fx.fillStyle = "rgba(0,0,0," + (y % 4 ? 0.04 : 0.08) + ")"; fx.fillRect(0, y, 256, 1); }
    fx.fillStyle = "rgba(0,0,0,0.18)"; fx.fillRect(0, 0, 6, 164);
    const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace; ft.anisotropy = 4;
    const cloth = new THREE.Mesh(cg, new THREE.MeshStandardMaterial({ map: ft, roughness: 0.85, side: THREE.FrontSide, transparent: true }));
    cloth.position.set(0.03, 2.0, 0); cloth.castShadow = true;
    const ftb = ft.clone(); ftb.wrapS = THREE.RepeatWrapping; ftb.repeat.x = -1; ftb.offset.x = 1; ftb.needsUpdate = true;
    const back = new THREE.Mesh(cg, new THREE.MeshStandardMaterial({ map: ftb, roughness: 0.85, side: THREE.BackSide, transparent: true }));
    cloth.add(back);
    this.flag.add(pole, ferrule, cloth);
    this.flag.position.set(p.x, p.y, p.z);
    this.hole.add(this.flag);
    return { cloth, base: Float32Array.from(cg.attributes.position!.array as Float32Array) };
  }

  private buildGreenGrid(): { beads: THREE.Points; lines: THREE.LineSegments; mat: THREE.ShaderMaterial } {
    const c = this.course, g = c.data.green;
    const ring = g.ring;
    const st = 1.1;
    const pts: number[] = [], slope: number[] = [], key = new Map<string, number>();
    const minU = Math.min(...ring.map((r) => r[0])) - 2, maxU = Math.max(...ring.map((r) => r[0])) + 2;
    const minV = Math.min(...ring.map((r) => r[1])) - 2, maxV = Math.max(...ring.map((r) => r[1])) + 2;
    const distToRing = (u: number, v: number) => {
      let d = Infinity;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[j]!, [bx, by] = ring[i]!;
        const dx = bx - ax, dy = by - ay; const l2 = dx * dx + dy * dy;
        const k = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / l2));
        d = Math.min(d, Math.hypot(u - ax - dx * k, v - ay - dy * k));
      }
      return d;
    };
    for (let v = minV; v <= maxV; v += st) for (let u = minU; u <= maxU; u += st) {
      const z = -v;
      const inside = c.onGreenRing(u, z);
      if (!inside && distToRing(u, v) > 1.2) continue;
      const n = c.normalAt(u, z, 0.4);
      key.set(Math.round(u / st) + "," + Math.round(v / st), pts.length / 3);
      pts.push(u, c.heightAt(u, z) + 0.025, z);
      const s = Math.hypot(n.x, n.z) / n.y;
      slope.push(n.x, n.z, s);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    geo.setAttribute("aSlope", new THREE.Float32BufferAttribute(slope, 3));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 }, uScale: { value: 1 }, uLineA: this.puttA, uLineB: this.puttB, uCorr: this.puttCorr },
      vertexShader: [
        "attribute vec3 aSlope; uniform float uTime; uniform float uScale; uniform float uCorr; uniform vec2 uLineA; uniform vec2 uLineB; varying vec3 vCol; varying float vA; varying float vFocus; varying float vVis;",
        "vec3 ramp(float p){",
        " if(p<1.0) return mix(vec3(0.35,0.6,1.0), vec3(0.3,0.95,1.0), p);",
        " if(p<2.5) return mix(vec3(0.3,0.95,1.0), vec3(0.55,1.0,0.45), (p-1.0)/1.5);",
        " if(p<4.0) return mix(vec3(0.55,1.0,0.45), vec3(1.0,0.9,0.3), (p-2.5)/1.5);",
        " return mix(vec3(1.0,0.9,0.3), vec3(1.0,0.35,0.25), clamp((p-4.0)/3.0,0.0,1.0));",
        "}",
        "void main(){",
        " float pct = aSlope.z*100.0;",
        " vec2 d = normalize(aSlope.xy + 1e-6);",
        " float ph = fract(uTime*0.42 + dot(position.xz, vec2(0.37,0.61)));",
        // brighter along the actual putt line (ball -> cup), calmer elsewhere
        " vec2 ab = uLineB - uLineA; float tl = clamp(dot(position.xz - uLineA, ab) / max(dot(ab, ab), 1e-3), 0.0, 1.0);",
        " float dl = length(position.xz - uLineA - ab * tl);",
        " vFocus = mix(0.05, mix(0.2, 0.5, uCorr), 1.0 - smoothstep(1.4, 3.6, dl));",
        // fade out by ~8 m from the ball; the beads strung along the putt line itself stay readable past that
        " float onLine = 1.0 - smoothstep(0.6, 1.3, dl);",
        " vVis = mix(0.03, 1.0, 1.0 - smoothstep(2.5, 7.5, length(position.xz - uLineA))); vVis = max(vVis, onLine * 0.9 * uCorr);",
        " vec3 p = position; p.xz += d * ph * 0.42 * clamp(pct/2.0, 0.15, 1.0);",
        " vCol = ramp(pct); vA = sin(ph*3.14159);",
        " vec4 mv = modelViewMatrix * vec4(p,1.0);",
        " gl_PointSize = clamp(uScale * 4.0 / -mv.z, 1.5, 4.5) * mix(0.8, 1.1, vFocus * 1.6);",
        " gl_Position = projectionMatrix * mv;",
        "}",
      ].join("\n"),
      fragmentShader: [
        "uniform float uAlpha; varying vec3 vCol; varying float vA; varying float vFocus; varying float vVis;",
        "void main(){ vec2 c = gl_PointCoord-0.5; float r = length(c); if(r>0.5) discard;",
        " float core = smoothstep(0.5,0.32,r); float a = core * (0.35+0.65*vA) * uAlpha * vFocus * vVis;",
        " vec3 bc = mix(vec3(0.05,0.08,0.05), vCol*1.3, smoothstep(0.5,0.38,r));",  // thin dark outline keeps beads legible on bright turf
        " gl_FragColor = vec4(bc, a); }",
      ].join("\n"),
    });
    const beads = new THREE.Points(geo, mat);
    beads.frustumCulled = false;
    beads.renderOrder = 4;
    // draped grid lines
    const lp: number[] = [], lc: number[] = [];
    for (const [k, i] of key) {
      const [a, b] = k.split(",").map(Number) as [number, number];
      for (const nb of [[a + 1, b], [a, b + 1]]) {
        const j = key.get(nb[0] + "," + nb[1]);
        if (j === undefined) continue;
        lp.push(pts[i * 3]!, pts[i * 3 + 1]! + 0.005, pts[i * 3 + 2]!, pts[j * 3]!, pts[j * 3 + 1]! + 0.005, pts[j * 3 + 2]!);
        const s1 = slope[i * 3 + 2]! * 100;
        const col = s1 < 1.5 ? [0.82, 0.92, 1] : s1 < 3 ? [0.88, 1, 0.86] : s1 < 4.5 ? [1, 0.94, 0.72] : [1, 0.72, 0.62];
        lc.push(...col, ...col);
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3));
    lg.setAttribute("color", new THREE.Float32BufferAttribute(lc, 3));
    // faint draped grid (PGA 2K style): thin, low opacity, strongest on the putt line and fading out ~5-11 m from the ball
    const lineMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uAlpha: { value: 0 }, uLineA: this.puttA, uLineB: this.puttB, uCorr: this.puttCorr },
      vertexShader: [
        "attribute vec3 color; uniform vec2 uLineA; uniform vec2 uLineB; uniform float uAlpha; uniform float uCorr; varying vec3 vC; varying float vAl;",
        "void main(){",
        " vec2 ab = uLineB - uLineA; float tl = clamp(dot(position.xz - uLineA, ab) / max(dot(ab, ab), 1e-3), 0.0, 1.0);",
        " float dl = length(position.xz - uLineA - ab * tl);",
        " vAl = uAlpha * (0.022 + 0.075 * mix(0.3, 1.0, uCorr) * (1.0 - smoothstep(1.4, 4.0, dl))) * mix(0.03, 1.0, 1.0 - smoothstep(2.5, 7.5, length(position.xz - uLineA)));",
        " vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      ].join("\n"),
      fragmentShader: "varying vec3 vC; varying float vAl; void main(){ gl_FragColor = vec4(vC, vAl); }",
    });
    const lines = new THREE.LineSegments(lg, lineMat);
    lines.renderOrder = 3;
    this.hole.add(lines, beads);
    return { beads, lines, mat };
  }

  // ---------- dynamic bits ----------
  private size = { w: 1, h: 1 };
  /** dynamic resolution: change the drawing-buffer pixel ratio (post targets follow) */
  setPixelRatio(pr: number): void {
    if (Math.abs(pr - this.renderer.getPixelRatio()) < 1e-3) return;
    this.renderer.setPixelRatio(pr);
    this.resize(this.size.w, this.size.h);
  }
  resize(w: number, h: number): void {
    this.size.w = w; this.size.h = h;
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.8 ? 62 : 50;
    this.camera.updateProjectionMatrix();
    if (this.wildlife?.moose) this.wildlife.placeMoose(w / h); // hole 17: keep the moose in the address view's side third for this screen shape
    this.holeH = h * this.renderer.getPixelRatio() / 40;
    this.beadMat.uniforms.uScale!.value = this.holeH;
  }
  setBall(p: V3): void { this.ball.position.set(p.x, p.y + 0.021, p.z); }
  private wind = new THREE.Vector2(0, 0);
  /** wind (m/s, world x/z it blows toward) drives the flag direction and flutter */
  setWind(x: number, z: number): void { this.wind.set(x, z); this.vegWind.value.set(x, z); }
  setFlagPulled(pulled: boolean): void { this.flagPullTarget = pulled ? 1 : 0; }
  /** the cup + flag follow course.pin (practice green cup changes); hidden = no flag stick or cup (driving range) */
  syncPin(hidden = false): void {
    const c = this.course, p = c.pin;
    this.flagHidden = hidden;
    if (this.cupMesh) {
      const n = c.normalAt(p.x, p.z);
      this.cupMesh.visible = !hidden;
      this.cupMesh.position.set(p.x, p.y + 0.012, p.z);
      this.cupMesh.lookAt(p.x + n.x, p.y + 0.012 + n.y, p.z + n.z);
    }
    this.flag.position.set(p.x, p.y, p.z);
    this.puttB.value.set(p.x, p.z);
  }
  /** Driving range dressing on the real yardage markers + target greens: tall range flags with brass yardage plates. */
  setRangeFlags(list: { x: number; z: number; yd: number; green?: boolean }[]): void {
    const c = this.course;
    const poleM = new THREE.MeshStandardMaterial({ color: "#f1efe8", roughness: 0.4 });
    const cols = ["#c8202c", "#f4f1ea", "#2f5fb0", "#d9b14a", "#1f6b46", "#b8693d", "#7a2a3a", "#2b2a24"];
    list.forEach((t, i) => {
      if (!c.inBounds(t.x, t.z)) return;
      const g = new THREE.Group();
      const h = t.green ? 2.3 : 3.2;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, h, 8), poleM);
      pole.position.y = h / 2; pole.castShadow = true;
      const cv = document.createElement("canvas"); cv.width = 256; cv.height = 160;
      const x = cv.getContext("2d")!;
      x.fillStyle = cols[i % cols.length]!; x.fillRect(0, 0, 256, 160);
      for (let y = 0; y < 160; y += 2) { x.fillStyle = "rgba(0,0,0," + (y % 4 ? 0.03 : 0.07) + ")"; x.fillRect(0, y, 256, 1); }
      const light = (cols[i % cols.length] === "#f4f1ea" || cols[i % cols.length] === "#d9b14a");
      x.fillStyle = light ? "#1b2a22" : "#f6f1e4"; x.font = "bold 92px Georgia, serif"; x.textAlign = "center"; x.textBaseline = "middle";
      x.fillText(String(t.yd), 128, 86);
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const fg = new THREE.PlaneGeometry(1.15, 0.72);
      const cloth = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide }));
      cloth.position.set(0.6, h - 0.4, 0); cloth.castShadow = true;
      g.add(pole, cloth);
      g.position.set(t.x, c.heightAt(t.x, t.z) - 0.02, t.z);
      // cloth faces back up the range toward the tee line (the tee is the frame origin, the range plays toward -z)
      this.hole.add(g);
    });
  }
  private puttA = { value: new THREE.Vector2() };
  private puttB = { value: new THREE.Vector2() };
  /** the Stimp-11 read grid highlights the corridor between ball and cup */
  setPuttLine(a: V3, b: V3): void { this.puttA.value.set(a.x, a.z); this.puttB.value.set(b.x, b.z); }
  setGreenGrid(on: boolean): void { this.greenGridTarget = on ? 1 : 0; }
  /** the dotted putt read (null / empty hides it); while it is up the grid stops highlighting the straight ball-cup corridor */
  showPuttDots(points: V3[] | null, fresh = false): void {
    this.puttDots.set(points, fresh);
    this.puttCorr.value = points && points.length ? 0 : 1;
  }
  /** a faint ring blooms on the cup rim: white when the ball drops, brass when it lips out */
  cupPulse(kind: "drop" | "lip"): void {
    const p = this.course.pin, n = this.course.normalAt(p.x, p.z);
    const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: kind === "drop" ? "#fff6dc" : "#e8c77a", transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }));
    m.position.set(p.x + n.x * 0.016, p.y + n.y * 0.016, p.z + n.z * 0.016);
    m.lookAt(p.x + n.x, p.y + n.y, p.z + n.z);
    m.renderOrder = 7;
    this.scene.add(m);
    this.cupPulses.push({ m, t: 0, life: kind === "drop" ? 0.7 : 0.55, r1: kind === "drop" ? 0.2 : 0.15 });
  }
  /** the whole camera state (current + target pose, speed, lens): a cutaway saves it and puts it back exactly */
  cameraState(): { pos: THREE.Vector3; look: THREE.Vector3; posT: THREE.Vector3; lookT: THREE.Vector3; speed: number; fov: number } {
    return { pos: this.camPos.clone(), look: this.camLook.clone(), posT: this.camPosT.clone(), lookT: this.camLookT.clone(), speed: this.camSpeed, fov: this.camera.fov };
  }
  restoreCamera(s: ReturnType<World["cameraState"]>): void {
    this.camPos.copy(s.pos); this.camLook.copy(s.look); this.camPosT.copy(s.posT); this.camLookT.copy(s.lookT); this.camSpeed = s.speed;
    if (this.camera.fov !== s.fov) { this.camera.fov = s.fov; this.camera.updateProjectionMatrix(); }
    this.camera.position.copy(this.camPos); this.camera.lookAt(this.camLook);
  }
  /** where the camera is heading (the pose the last setCamera asked for) */
  cameraTarget(): { pos: THREE.Vector3; look: THREE.Vector3 } { return { pos: this.camPosT.clone(), look: this.camLookT.clone() }; }
  setCamera(pos: THREE.Vector3, look: THREE.Vector3, snap = false, speed = 3): void {
    this.camPosT.copy(pos); this.camLookT.copy(look); this.camSpeed = speed;
    if (snap) { this.camPos.copy(pos); this.camLook.copy(look); }
  }
  private apex!: THREE.Sprite;
  private carryRing!: THREE.Mesh;
  private carryT = -1;
  private ripples: { m: THREE.Mesh; t: number }[] = [];
  clearTracer(): void { this.tracer.clear(); this.apex.visible = false; this.carryRing.visible = false; this.carryT = -1; }
  /** first touchdown: gold carry ring pulses out on the real ground, apex dot marks the top of the flight */
  markLanding(p: V3): void {
    const n = this.course.inBounds(p.x, p.z) ? this.course.normalAt(p.x, p.z) : { x: 0, y: 1, z: 0 };
    this.carryRing.position.set(p.x, p.y + 0.06, p.z);
    this.carryRing.lookAt(p.x + n.x, p.y + 0.06 + n.y, p.z + n.z);
    this.carryRing.visible = true; this.carryT = 0;
    const top = this.tracer.apex;
    if (top) { this.apex.position.set(top.x, top.y, top.z); this.apex.visible = true; }
  }
  addTracerPoint(p: V3): void { this.tracer.add(p.x, p.y + 0.05, p.z); }
  /** the trail's live stats (QA / tests) */
  get tracerInfo(): { points: number; length: number; visible: boolean; bytes: number } { return { points: this.tracer.count, length: this.tracer.length, visible: this.tracer.mesh.visible, bytes: this.tracer.bufferBytes }; }
  showPreview(path: V3[] | null, landing: V3 | null, ringRadius = 3): void {
    const pg = this.previewDots.geometry;
    const arr = pg.attributes.position!.array as Float32Array;
    let n = 0;
    if (path) {
      // evenly spaced dots along the arc
      let acc = 0; const spacing = Math.max(0.35, ringRadius * 1.6);
      for (let i = 1; i < path.length && n < 299; i++) {
        const a = path[i - 1]!, b = path[i]!;
        acc += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        if (acc >= spacing) { acc = 0; arr[n * 3] = b.x; arr[n * 3 + 1] = b.y + 0.05; arr[n * 3 + 2] = b.z; n++; }
      }
    }
    // a full shot is drawn by the brass arc alone (its dots would sit at the true height, not the drawn one)
    pg.setDrawRange(0, ringRadius >= 1 ? 0 : n);
    pg.attributes.position!.needsUpdate = true;
    (this.previewDots.material as THREE.PointsMaterial).size = ringRadius < 1 ? 0.16 : Math.max(0.18, ringRadius * 0.12);
    this.updatePuttRibbon(ringRadius < 1 ? path : null);
    this.aimPts = []; this.aimGy = [];
    if (path && path.length > 1 && ringRadius >= 1) {
      const push = (p: V3, lift: number) => {
        const gy = this.course.inBounds(p.x, p.z) ? this.course.heightAt(p.x, p.z) : p.y;
        this.aimPts.push(new THREE.Vector3(p.x, Math.max(p.y, gy) + lift, p.z));
        this.aimGy.push(gy + lift);
      };
      push(path[0]!, 0.18);
      let acc = 0;
      for (let i = 1; i < path.length && this.aimPts.length < 190; i++) {
        const a = path[i - 1]!, b = path[i]!;
        acc += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        if (acc >= 1.6) { acc = 0; push(b, 0.2); }
      }
      push(path[path.length - 1]!, 0.22);
    }
    if (this.aimPts.length > 2) { const a0 = this.aimPts[0]!, a1 = this.aimPts[this.aimPts.length - 1]!; this.clearVegAlongArc(a0.x, a0.z, a1.x, a1.z); } else if (this.vegHidden.length) this.vegRestore();
    this.drawAimArc();
    this.aimRing = ringRadius;
    this.targetRing.visible = !!landing;
    if (landing) {
      const nrm = this.course.normalAt(landing.x, landing.z);
      this.targetRing.position.set(landing.x, this.course.heightAt(landing.x, landing.z) + 0.3, landing.z);
      this.ringN.set(nrm.x, nrm.y, nrm.z);
      this.tiltRing();
      this.targetRing.scale.setScalar(ringRadius);
    }
  }
  /** Brass aim arc, a few pixels wide at any distance, cleared of the sand. */
  /** Tunable of the drawn (display-only) aim arc. */
  arcOvershoot = 0.03; // NDC: how far the drawn apex may stand above the landing ring on screen (keeps the rise and the fall from folding)
  /** Display-only. The arc lies EXACTLY in the vertical plane through the ball and the landing ring (no lateral bow, no aim/wind/draw offset): a parabola
   *  in ground distance vs height, the last point on the ring centre. From straight behind, the rise and the fall of a lofted shot lie on one screen line,
   *  so the drawn height is capped (never more than the real apex) until the apex stands only a hair above the ring on screen. A camera that is offset
   *  sideways then sees a plain lean, never a hook. Physics, the landing spot and the ring are untouched. */
  private displayArc(): THREE.Vector3[] {
    const src = this.aimPts;
    this.aimBase = [];
    if (src.length < 3) return src;
    const cam = this.camera;
    cam.updateMatrixWorld();
    const view = cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const a = src[0]!, e = src[src.length - 1]!;
    const gy = (x: number, z: number): number => (this.course.inBounds(x, z) ? this.course.heightAt(x, z) : e.y);
    const b = new THREE.Vector3(e.x, gy(e.x, e.z) + 0.3, e.z); // exactly where the landing ring is drawn
    const ndcY = (p: THREE.Vector3): number => {
      const v = p.clone().applyMatrix4(view);
      if (v.z > -0.3) return 9; // at or behind the lens
      return (v.y / -v.z) * cam.projectionMatrix.elements[5]!;
    };
    // real apex above the straight ball -> ring line (the cap never exceeds it)
    const dx = e.x - a.x, dz = e.z - a.z, tot = Math.hypot(dx, dz) || 1;
    let trueH = 0;
    for (const q of src) {
      const u = Math.min(1, Math.max(0, ((q.x - a.x) * dx + (q.z - a.z) * dz) / (tot * tot)));
      trueH = Math.max(trueH, q.y - (a.y + (b.y - a.y) * u));
    }
    const at = (u: number, H: number): THREE.Vector3 =>
      new THREE.Vector3(a.x + dx * u, a.y + (b.y - a.y) * u + H * 4 * u * (1 - u), a.z + dz * u);
    const ringY = ndcY(b);
    const over = (H: number): number => { let m = -9; for (let k = 1; k < 20; k++) m = Math.max(m, ndcY(at(k / 20, H)) - ringY); return m; };
    let H = Math.max(0.5, trueH);
    if (over(H) > this.arcOvershoot) {
      let lo = 0.3, hi = H; // bisect: the largest height whose screen apex stays within the overshoot
      for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (over(mid) > this.arcOvershoot) hi = mid; else lo = mid; }
      H = lo;
    }
    const out: THREE.Vector3[] = [];
    const N = 96;
    for (let k = 0; k <= N; k++) {
      const u = Math.pow(k / N, 1.6); // dense near the lens, where a polyline would otherwise show corners
      const p = at(u, H);
      p.y = Math.max(p.y, gy(p.x, p.z) + 0.2); // never under the turf
      out.push(p);
    }
    out[0]!.copy(a);
    out[N]!.copy(b);
    return out;
  }
  private drawAimArc(): void {
    const pts = this.displayArc();
    const cam = this.camera.position;
    const fill = (mesh: THREE.Mesh, widthK: number, pts: THREE.Vector3[]) => {
      if (pts.length < 2) { mesh.visible = false; return; }
      const arr = mesh.geometry.attributes.position!.array as Float32Array;
      const n = Math.min(pts.length, 200);
      for (let i = 0; i < n; i++) {
        const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(n - 1, i + 1)]!;
        const dir = b.clone().sub(a);
        if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1);
        dir.normalize();
        const p = pts[i]!;
        const toCam = cam.clone().sub(p);
        if (toCam.lengthSq() < 1e-6) toCam.set(0, 1, 0);
        toCam.normalize();
        const side = dir.clone().cross(toCam);
        if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
        side.normalize();
        const w = Math.min(0.42, Math.max(0.028, p.distanceTo(cam) * 0.0036)) * widthK;
        arr[i * 6] = p.x + side.x * w; arr[i * 6 + 1] = p.y + side.y * w; arr[i * 6 + 2] = p.z + side.z * w;
        arr[i * 6 + 3] = p.x - side.x * w; arr[i * 6 + 4] = p.y - side.y * w; arr[i * 6 + 5] = p.z - side.z * w;
      }
      mesh.geometry.setDrawRange(0, Math.max(0, (n - 1) * 6));
      mesh.geometry.attributes.position!.needsUpdate = true;
      mesh.visible = true;
    };
    fill(this.aimEdge, 1.65, pts);
    fill(this.aimCore, 1, pts);
    // the same bowed line lying on the grass: the lifted arch above it reads as a lofted ribbon, not a stick
    fill(this.aimGround, 1, this.aimBase.length === pts.length ? this.aimBase : []);
  }
  /** The landing ring lies on the ground, which from a low camera is a hair-thin sliver: lean it toward the lens so it reads as a ring. */
  private tiltRing(): void {
    const r = this.targetRing;
    if (!r.visible) return;
    const toCam = this.camera.position.clone().sub(r.position).normalize();
    const n = this.ringN.clone().lerp(toCam, 0.8).normalize();
    r.lookAt(r.position.x + n.x, r.position.y + n.y, r.position.z + n.z);
    // a crest between the lens and a far ring would swallow it (uphill rough): then the ring is drawn over the terrain so the landing spot is always readable
    const c = this.camera.position, rp = r.position;
    let hidden = false;
    for (let k = 1; k < 24 && !hidden; k++) {
      const f = k / 24, x = c.x + (rp.x - c.x) * f, z = c.z + (rp.z - c.z) * f;
      if (this.course.inBounds(x, z) && this.course.heightAt(x, z) > c.y + (rp.y - c.y) * f + 0.05) hidden = true;
    }
    (r.material as THREE.MeshBasicMaterial).depthTest = !hidden;
  }
  private updatePuttRibbon(path: V3[] | null): void {
    const fill = (m: THREE.Mesh, width: number) => {
      if (!path || path.length < 3) { m.visible = false; return; }
      const step = Math.max(1, Math.ceil(path.length / 298));
      const pts: V3[] = [];
      for (let i = 0; i < path.length; i += step) pts.push(path[i]!);
      if (pts[pts.length - 1] !== path[path.length - 1]) pts.push(path[path.length - 1]!);
      const arr = m.geometry.attributes.position!.array as Float32Array;
      const n = Math.min(pts.length, 299);
      const col = m.geometry.attributes.color as THREE.BufferAttribute;
      let run = 0;
      for (let i = 0; i < n; i++) {
        const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(n - 1, i + 1)]!;
        let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        if (i > 0) { const q = pts[i - 1]!, c = pts[i]!; run += Math.hypot(c.x - q.x, c.z - q.z); }
        // a hair-thin line that fades in over the first metre off the ball (never a plank)
        const fade = Math.min(1, run / 0.9);
        col.setW(i * 2, fade); col.setW(i * 2 + 1, fade);
        const w = width * (1 - 0.3 * (i / Math.max(1, n - 1)));
        const p = pts[i]!;
        arr[i * 6] = p.x - dz * w; arr[i * 6 + 1] = p.y + 0.02; arr[i * 6 + 2] = p.z + dx * w;
        arr[i * 6 + 3] = p.x + dz * w; arr[i * 6 + 4] = p.y + 0.02; arr[i * 6 + 5] = p.z - dx * w;
      }
      m.geometry.setDrawRange(0, Math.max(0, (n - 1) * 6));
      m.geometry.attributes.position!.needsUpdate = true;
      col.needsUpdate = true;
      m.visible = n > 1;
    };
    fill(this.puttEdge, 0.019);
    fill(this.puttRibbon, 0.0115);
  }
  /** impact effects: turf divot + dust, landing puffs, sand explosion, water spray with an expanding ripple, needle shower */
  puff(p: V3, kind: "sand" | "leaves" | "splash" | "grass" | "land"): void {
    const spec = {
      grass: { n: 70, cols: ["#6f8f3c", "#4f6b2a", "#7a5a34", "#a58a5c"], spd: 3.2, up: 2.6, size: 0.09, life: 1.3, grav: 7 },
      land: { n: 26, cols: ["#9fb46a", "#b89c6a", "#7d9a48"], spd: 1.1, up: 1.0, size: 0.07, life: 0.8, grav: 5 },
      sand: { n: 140, cols: ["#f1e2b8", "#e6d3a2", "#d9c28a", "#fff3d2"], spd: 2.6, up: 3.6, size: 0.1, life: 1.5, grav: 6 },
      splash: { n: 120, cols: ["#e8f6ff", "#cfe8f5", "#ffffff"], spd: 1.8, up: 4.2, size: 0.12, life: 1.4, grav: 9 },
      leaves: { n: 50, cols: ["#2f4a22", "#3f5a2a", "#6b5434"], spd: 1.5, up: -0.4, size: 0.16, life: 1.9, grav: 2.5 },
    }[kind];
    const pos = new Float32Array(spec.n * 3), vel = new Float32Array(spec.n * 3), col = new Float32Array(spec.n * 3);
    const c = new THREE.Color();
    for (let i = 0; i < spec.n; i++) {
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y + 0.06; pos[i * 3 + 2] = p.z;
      const a = Math.random() * Math.PI * 2, r = Math.random();
      vel[i * 3] = Math.cos(a) * r * spec.spd; vel[i * 3 + 1] = spec.up * (0.4 + Math.random() * 0.9); vel[i * 3 + 2] = Math.sin(a) * r * spec.spd;
      c.set(spec.cols[i % spec.cols.length]!); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ vertexColors: true, map: this.puffTex, size: spec.size, transparent: true, opacity: 1, depthWrite: false }));
    this.scene.add(pts);
    this.particles.push({ pts, vel, life: 0, max: spec.life, grav: spec.grav });
    if (kind === "splash") {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#eaf6ff", transparent: true, opacity: 0.8, depthWrite: false }));
      m.position.set(p.x, p.y + 0.09, p.z); m.scale.setScalar(0.2);
      this.scene.add(m); this.ripples.push({ m, t: 0 });
    }
  }
  focusShadow(p: V3): void {
    // tight frustum centred a little ahead of the ball toward the pin: covers Tanner + the camera behind him and the landing view ahead
    const c = this.course, dx = c.pin.x - p.x, dz = c.pin.z - p.z, l = Math.hypot(dx, dz) || 1;
    const ahead = Math.min(l * 0.5, this.quality.shadowHalf * 0.45);
    const fx = p.x + (dx / l) * ahead, fz = p.z + (dz / l) * ahead;
    // snap to whole shadow texels so the crisp edges never shimmer as the ball rolls
    const tx = (this.quality.shadowHalf * 2) / this.quality.shadowSize;
    const sx = Math.round(fx / tx) * tx, sz = Math.round(fz / tx) * tx;
    this.sun.position.set(sx + SUN_DIR.x * 400, p.y + SUN_DIR.y * 400, sz + SUN_DIR.z * 400);
    this.sun.target.position.set(sx, p.y, sz);
    this.sun.target.updateMatrixWorld();
    this.turf?.focus(p.x, p.z);
  }
  update(dt: number): void {
    this.time += dt;
    const k = 1 - Math.exp(-dt * this.camSpeed);
    this.camPos.lerp(this.camPosT, k);
    this.camLook.lerp(this.camLookT, k);
    // keep the camera above ground
    const gh = this.course.inBounds(this.camPos.x, this.camPos.z) ? this.course.heightAt(this.camPos.x, this.camPos.z) : (this.course.inMid(this.camPos.x, this.camPos.z) ? this.course.midAt(this.camPos.x, this.camPos.z) : -999);
    if (this.camPos.y < gh + 0.6) this.camPos.y = gh + 0.6;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.puttDots.update(dt, this.camera);
    for (let i = this.cupPulses.length - 1; i >= 0; i--) {
      const c = this.cupPulses[i]!;
      c.t += dt;
      const u = c.t / c.life;
      if (u >= 1) { this.scene.remove(c.m); c.m.geometry.dispose(); (c.m.material as THREE.Material).dispose(); this.cupPulses.splice(i, 1); continue; }
      const r = 0.07 + (c.r1 - 0.07) * (1 - (1 - u) * (1 - u));
      c.m.scale.setScalar(r);
      (c.m.material as THREE.MeshBasicMaterial).opacity = 0.55 * Math.sin(Math.min(1, u * 1.4) * Math.PI) * (1 - u);
    }
    // ball readable at any distance: a minimum angular size in the air, plus the screen-stable ring
    const d = this.ball.position.distanceTo(this.camera.position);
    this.flightK += ((this.inFlight ? 1 : 0) - this.flightK) * Math.min(1, dt * 6);
    const r = Math.max(0.0214, d * (0.004 + 0.009 * this.flightK));
    this.ball.scale.setScalar(r);
    (this.ball.material as THREE.MeshPhysicalMaterial).emissiveIntensity = 0.4 + 0.9 * this.flightK;
    this.ballGlow.position.copy(this.ball.position);
    this.ballGlow.scale.setScalar(r * (2.1 + 0.8 * this.flightK));
    (this.ballGlow.material as THREE.MeshBasicMaterial).opacity = 0.16 + 0.28 * this.flightK;
    this.ballMark.position.copy(this.ball.position);
    this.ballMark.visible = this.flightK > 0.2;
    const bx = this.ball.position.x, bz = this.ball.position.z;
    const gy = this.course.inBounds(bx, bz) ? this.course.heightAt(bx, bz) : this.ball.position.y - r;
    const air = this.ball.position.y - r - gy;
    this.contact.visible = air < 3;
    if (this.contact.visible) {
      const nn = this.course.normalAt(bx, bz);
      this.contact.position.set(bx, gy + 0.01, bz);
      this.contact.lookAt(bx + nn.x, gy + 0.01 + nn.y, bz + nn.z);
      this.contact.scale.setScalar(r * 3.4 * (1 + air * 0.4));
      (this.contact.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.85 - air * 0.3);
    }
    // flag sway + pull
    this.flagPull += (this.flagPullTarget - this.flagPull) * (1 - Math.exp(-dt * 3));
    const pos = this.cloth.geometry.attributes.position!;
    const arr = pos.array as Float32Array;
    const ws = Math.min(1, this.wind.length() / 6.7); // ~15 mph = full stream
    const amp = 0.035 + ws * 0.07, freq = 3.2 + ws * 4.5, droop = 0.16 * (1 - ws) + 0.02;
    for (let i = 0; i < pos.count; i++) {
      const x = this.clothBase[i * 3]!, y = this.clothBase[i * 3 + 1]!;
      // travelling wave from the pole to the fly end, slight vertical ripple
      arr[i * 3 + 2] = Math.sin(this.time * freq - x * 9 + y * 2) * amp * (x / 0.75) * 1.4 + Math.sin(this.time * 1.7 + x * 3) * 0.02 * x;
      arr[i * 3 + 1] = y - x * x * droop + Math.sin(this.time * freq * 0.7 - x * 6) * 0.012 * x;
      arr[i * 3] = x * (1 - 0.06 * Math.abs(Math.sin(this.time * freq - x * 9)) * ws);
    }
    pos.needsUpdate = true;
    this.cloth.geometry.computeVertexNormals();
    if (this.wind.lengthSq() > 0.01) this.flag.rotation.y = Math.atan2(-this.wind.y, this.wind.x) * 1; // cloth (+x) streams downwind
    this.flag.rotation.z = Math.sin(this.time * 1.3) * 0.012 * (1 - this.flagPull);
    this.flag.position.y = this.course.pin.y + this.flagPull * 3.2;
    this.flag.position.x = this.course.pin.x + this.flagPull * 1.2;
    this.flag.position.z = this.course.pin.z;
    this.flag.visible = this.flagPull < 0.97 && !this.flagHidden;
    this.flag.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && "opacity" in m) { m.opacity = 1 - this.flagPull; } });
    // green read grid
    this.greenGridVisible += (this.greenGridTarget - this.greenGridVisible) * (1 - Math.exp(-dt * 4));
    this.beadMat.uniforms.uTime!.value = this.time;
    this.beadMat.uniforms.uAlpha!.value = this.greenGridVisible;
    (this.gridLines.material as THREE.ShaderMaterial).uniforms.uAlpha!.value = this.greenGridVisible;
    this.beads.visible = this.gridLines.visible = this.greenGridVisible > 0.01;
    (this.targetRing.material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(this.time * 5) * 0.25;
    if (this.aimPts.length) this.drawAimArc();
    this.tiltRing();
    if (this.targetRing.visible) {
      const dist = Math.max(1, this.camera.position.distanceTo(this.targetRing.position));
      this.targetRing.scale.setScalar(Math.min(this.aimRing, Math.max(1.5, dist * 0.05)));
    }
    // particles
    for (const p of this.particles) {
      p.life += dt;
      const a = p.pts.geometry.attributes.position!.array as Float32Array;
      for (let i = 0; i < p.vel.length; i += 3) {
        p.vel[i + 1]! -= p.grav * dt;
        p.vel[i]! *= 1 - dt * 0.8; p.vel[i + 2]! *= 1 - dt * 0.8;
        a[i]! += p.vel[i]! * dt; a[i + 1]! += p.vel[i + 1]! * dt; a[i + 2]! += p.vel[i + 2]! * dt;
      }
      p.pts.geometry.attributes.position!.needsUpdate = true;
      (p.pts.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - p.life / p.max);
    }
    this.particles = this.particles.filter((p) => {
      if (p.life < p.max) return true;
      this.scene.remove(p.pts); p.pts.geometry.dispose(); (p.pts.material as THREE.Material).dispose(); return false;
    });
    this.treeTime.value = this.time;
    this.mountains.update(dt);
    const proxy = this.quality.shadowProxy;
    if (this.heroChunks.length) updateHeroLod(this.heroChunks, this.camera.position, this.quality.pineLodDist, this.quality.pineCardDist, proxy ? this.quality.shadowReach : 0);
    // vegetation distance LOD: far chunks drop out (the NAIP ortho already carries them at that range)
    const cp = this.camera.position;
    for (const ch of this.vegChunks) {
      const d = Math.hypot(ch.cx - cp.x, ch.cz - cp.z);
      const heroNear = !!ch.hero && d < this.quality.sageHeroDist;
      ch.mesh.visible = !heroNear && d < ch.maxDist * this.quality.vegDistK + ch.r;
      if (ch.hero) for (const m of ch.hero) m.visible = heroNear;
      if (proxy && ch.hero) { // sculpted sage casts nothing on phones: its card copy stays in as a shadow-only proxy while the sculpted bush shows
        if (heroNear) { ch.mesh.visible = d < this.quality.shadowReach + ch.r; ch.mesh.layers.set(1); } else ch.mesh.layers.set(0);
      }
    }
    this.turf?.update(cp);
    for (const r of this.ripples) { r.t += dt; r.m.scale.setScalar(0.2 + r.t * 2.4); (r.m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.8 - r.t * 0.55); }
    this.ripples = this.ripples.filter((r) => { if (r.t < 1.5) return true; this.scene.remove(r.m); r.m.geometry.dispose(); (r.m.material as THREE.Material).dispose(); return false; });
    if (this.carryT >= 0) {
      this.carryT += dt;
      const k = Math.min(1, this.carryT / 0.6);
      this.carryRing.scale.setScalar(0.4 + k * Math.max(1.2, this.camera.position.distanceTo(this.carryRing.position) * 0.012));
      (this.carryRing.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - Math.max(0, this.carryT - 2.5) / 1.5);
      if (this.carryT > 4) { this.carryRing.visible = false; this.carryT = -1; }
    }
    if (this.waterNormal) { this.waterNormal.offset.set(this.time * 0.006, this.time * 0.0045); }
    if (this.eagles) { if (this.eaglesRun) this.eagles.pair.clock += dt; this.poseEagles(); }
    this.wildlife?.update(dt, this.wildFocus, this.camera);
    if (this.mirror) mirrorLayers(this.mirror, this.camera, this.time);
    this.tracer.update(this.camera, dt, this.inFlight);
  }
  render(): void {
    // count every pass of a frame together (renderer.info stays meaningful for QA / perf checks)
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.mountains.updateView(this.camera);
    this.post.render();
  }
}
