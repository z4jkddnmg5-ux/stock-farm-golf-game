// Three.js world: real Hole 1 terrain, surfaces, lidar pines, Bitterroot backdrop, golden-hour light.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Course, V3 } from "./course";
import { SURFACES } from "./course";

const SUN_DIR = new THREE.Vector3(0.62, 0.36, 0.7).normalize(); // low western golden-hour sun over your right shoulder (the hole plays south)
const SKY_TOP = new THREE.Color("#3a72c2");
const SKY_HORIZON = new THREE.Color("#f1c88f");
const FOG = new THREE.Color("#d6c3a1");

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
function vnoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  readonly course: Course;
  readonly ball: THREE.Mesh;
  private ballGlow: THREE.Mesh;
  private flag = new THREE.Group();
  private cloth: THREE.Mesh;
  private clothBase: Float32Array;
  private flagPull = 0;
  private flagPullTarget = 0;
  private tracer: THREE.Mesh;
  private tracerPts: THREE.Vector3[] = [];
  private previewDots: THREE.Points;
  private targetRing: THREE.Mesh;
  private beads: THREE.Points;
  private gridLines: THREE.LineSegments;
  private beadMat: THREE.ShaderMaterial;
  private puffTex: THREE.Texture | null = null;
  private particles: { pts: THREE.Points; vel: Float32Array; life: number; max: number }[] = [];
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camPosT = new THREE.Vector3();
  private camLookT = new THREE.Vector3();
  private camSpeed = 3;
  greenGridVisible = 0;
  private greenGridTarget = 0;
  private time = 0;

  readonly ready: Promise<void>;
  private loads: Promise<unknown>[] = [];
  private loader = new THREE.TextureLoader();
  private tex(path: string, srgb = true): THREE.Texture {
    let done!: () => void;
    this.loads.push(new Promise<void>((res) => { done = res; }));
    const t = this.loader.load(import.meta.env.BASE_URL + path, () => done(), undefined, () => done());
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    return t;
  }
  private contact!: THREE.Mesh;

  constructor(canvas: HTMLCanvasElement, course: Course) {
    this.course = course;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.05, 80000);
    this.scene.fog = new THREE.FogExp2(FOG, 0.000042);
    this.scene.background = SKY_HORIZON.clone();

    const hemi = new THREE.HemisphereLight(new THREE.Color("#dfe9f5"), new THREE.Color("#7a6a42"), 1.7);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(new THREE.Color("#ffd8a6"), 3.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 10; sc.far = 900;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    this.scene.add(this.sun, this.sun.target);

    this.buildSky();
    this.buildTerrain();
    this.buildGreenPatch();
    this.buildMid();
    this.buildBackdrop();
    this.buildTrees();
    this.buildTeeMarkers();
    const cupFlag = this.buildFlag();
    this.cloth = cupFlag.cloth; this.clothBase = cupFlag.base;

    const ballMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.35, emissive: new THREE.Color("#ffffff"), emissiveIntensity: 0.25 });
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), ballMat);
    this.ball.castShadow = true;
    this.scene.add(this.ball);
    this.ballGlow = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ color: "#fff4d6", transparent: true, opacity: 0.18, depthWrite: false }));
    this.scene.add(this.ballGlow);

    // shot tracer ribbon
    const tg = new THREE.BufferGeometry();
    tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(2400 * 6), 3));
    tg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(2400 * 6), 3));
    this.tracer = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.tracer.frustumCulled = false;
    this.scene.add(this.tracer);

    // aim preview arc + landing ring
    const dotTex = this.dotTexture();
    this.puffTex = dotTex;
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(300 * 3), 3));
    this.previewDots = new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.7, map: dotTex, color: "#fff1c9", transparent: true, depthWrite: false, sizeAttenuation: true, fog: false }));
    this.previewDots.frustumCulled = false;
    this.scene.add(this.previewDots);
    this.targetRing = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48), new THREE.MeshBasicMaterial({ color: "#ffd87a", transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.targetRing.renderOrder = 3;
    this.scene.add(this.targetRing);

    const g = this.buildGreenGrid();
    this.beads = g.beads; this.gridLines = g.lines; this.beadMat = g.mat;
    this.buildWater();
    // soft contact shadow under the ball at address
    const cs = document.createElement("canvas"); cs.width = cs.height = 64;
    const cx = cs.getContext("2d")!; const gr = cx.createRadialGradient(32, 32, 0, 32, 32, 31);
    gr.addColorStop(0, "rgba(0,0,0,0.75)"); gr.addColorStop(0.5, "rgba(0,0,0,0.35)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
    this.contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cs), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
    this.contact.renderOrder = 2;
    this.scene.add(this.contact);
    // sky reflections for water / ball
    const pm = new THREE.PMREMGenerator(this.renderer);
    const skyScene = new THREE.Scene(); skyScene.add((this as unknown as { sky: THREE.Mesh }).sky.clone());
    this.scene.environment = pm.fromScene(skyScene, 0, 1, 100000).texture;
    this.scene.environmentIntensity = 0.35;
    this.ready = Promise.all(this.loads).then(() => undefined);
  }

  private buildWater(): void {
    const c = this.course, s = c.data.surface;
    const wi = SURFACES.indexOf("water");
    const pos: number[] = [];
    for (let j = 0; j < s.nv; j++) for (let i = 0; i < s.nu; i++) {
      if (c.classes[j * s.nu + i] !== wi) continue;
      const u = s.u0 + i * s.step, v = s.v0 + j * s.step, e = s.step;
      const h = (x: number, vv: number) => c.heightAt(x, -vv) + 0.07;
      const a = [u, h(u, v), -v], b = [u + e, h(u + e, v), -v], cc = [u, h(u, v + e), -(v + e)], d = [u + e, h(u + e, v + e), -(v + e)];
      pos.push(...a, ...b, ...cc, ...b, ...d, ...cc);
    }
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: "#284852", roughness: 0.06, metalness: 0.2, transparent: true, opacity: 0.82, envMapIntensity: 2.2 });
    this.scene.add(new THREE.Mesh(geo, mat));
  }

  private dotTexture(): THREE.Texture {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const x = c.getContext("2d")!;
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 30);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.45, "rgba(255,240,200,0.95)"); gr.addColorStop(1, "rgba(255,220,150,0)");
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }

  private buildSky(): void {
    const geo = new THREE.SphereGeometry(60000, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: SKY_TOP.clone().convertLinearToSRGB() }, horizon: { value: SKY_HORIZON.clone().convertLinearToSRGB() }, sun: { value: SUN_DIR } },
      vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: [
        "uniform vec3 top; uniform vec3 horizon; uniform vec3 sun; varying vec3 vDir;",
        "void main(){",
        " float h = clamp(vDir.y, -0.2, 1.0);",
        " vec3 c = mix(horizon, top, pow(max(h,0.0), 0.55));",
        " float s = max(dot(normalize(vDir), normalize(sun)), 0.0);",
        " c += vec3(1.0,0.78,0.45) * (pow(s, 600.0) * 3.0 + pow(s, 12.0) * 0.35);",
        " c = mix(c, horizon * 0.95, smoothstep(0.02, -0.2, vDir.y));",
        " gl_FragColor = vec4(c, 1.0);",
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
  private grainTex: THREE.Texture | null = null;
  /** Procedural turf grain blended over the 0.6 m NAIP ortho so the ground stays crisp at address. */
  private addGrain(mat: THREE.Material, strength: number): void {
    if (!this.grainTex) {
      const N = 256, cv = document.createElement("canvas"); cv.width = cv.height = N;
      const x = cv.getContext("2d")!; const img = x.createImageData(N, N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        // tileable value noise + short vertical blade streaks
        const n = (vnoise((i / N) * 16, (j / N) * 16) * 0.5 + vnoise(((i % N) / N) * 48, ((j % N) / N) * 48) * 0.3) ;
        const blade = hash2(i, Math.floor(j / 3)) * 0.35;
        const v = Math.max(0, Math.min(255, (n + blade) * 255 * 0.85 + 20));
        const o = (j * N + i) * 4; img.data[o] = img.data[o + 1] = img.data[o + 2] = v; img.data[o + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
      this.grainTex = t;
    }
    const grain = this.grainTex;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uGrain = { value: grain };
      sh.uniforms.uGrainK = { value: strength };
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vGW;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vGW;\nuniform sampler2D uGrain;\nuniform float uGrainK;")
        .replace("#include <map_fragment>", [
          "#include <map_fragment>",
          "float gDist = length(vGW - cameraPosition);",
          "float gFade = clamp(1.0 - gDist / 90.0, 0.0, 1.0) * uGrainK;",
          "float g1 = texture2D(uGrain, vGW.xz * 0.9).r;",
          "float g2 = texture2D(uGrain, vGW.xz * 0.21 + 0.37).r;",
          "float g3 = texture2D(uGrain, vGW.xz * 3.1).r;",
          "float gg = g1 * 0.45 + g2 * 0.3 + g3 * 0.25;",
          "diffuseColor.rgb *= mix(1.0, 0.72 + gg * 0.58, gFade);",
        ].join("\n"));
    };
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
    const tex = this.tex("tex/hole1-naip.jpg");
    // photo texture already carries its light: keep the material albedo low so sun + sky don't wash it out
    this.terrainMat = new THREE.MeshStandardMaterial({ map: tex, color: new THREE.Color(0.6, 0.6, 0.6), roughness: 0.95, metalness: 0, envMapIntensity: 0.15 });
    this.addGrain(this.terrainMat, 1);
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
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
    this.scene.add(mesh);
  }

  private gridMesh(u0: number, v0: number, step: number, nu: number, nv: number, height: (u: number, v: number) => number, color: (u: number, v: number, h: number, slope: number) => THREE.Color, texPath?: string): THREE.Mesh {
    const pos = new Float32Array(nu * nv * 3), col = new Float32Array(nu * nv * 3), uvs = new Float32Array(nu * nv * 2);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const k = j * nu + i; uvs[k * 2] = i / (nu - 1); uvs[k * 2 + 1] = j / (nv - 1); }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = u0 + i * step, v = v0 + j * step, k = j * nu + i;
      pos[k * 3] = u; pos[k * 3 + 1] = height(u, v); pos[k * 3 + 2] = -v;
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      const hx = pos[(j * nu + Math.min(nu - 1, i + 1)) * 3 + 1]! - pos[(j * nu + Math.max(0, i - 1)) * 3 + 1]!;
      const hz = pos[(Math.min(nv - 1, j + 1) * nu + i) * 3 + 1]! - pos[(Math.max(0, j - 1) * nu + i) * 3 + 1]!;
      const slope = Math.hypot(hx, hz) / (2 * step);
      const cc = color(pos[k * 3]!, -pos[k * 3 + 2]!, pos[k * 3 + 1]!, slope);
      col[k * 3] = cc.r; col[k * 3 + 1] = cc.g; col[k * 3 + 2] = cc.b;
    }
    const idx: number[] = [];
    for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++) {
      const a = j * nu + i, b = a + 1, cc = a + nu, d = cc + 1;
      idx.push(a, b, cc, b, d, cc);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    if (texPath) {
      // real imagery, with snow / rock tinting kept from the vertex colours only on the high peaks
      return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: this.tex(texPath), color: new THREE.Color(0.56, 0.56, 0.56) }));
    }
    return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  }

  private landColor(u: number, v: number, h: number, slope: number): THREE.Color {
    const n = vnoise(u * 0.004, v * 0.004) * 0.7 + vnoise(u * 0.03, v * 0.03) * 0.3;
    const valley = new THREE.Color("#8f8150").lerp(new THREE.Color("#6d7a3a"), n * 0.6);
    const forest = new THREE.Color("#2c3b25").lerp(new THREE.Color("#3e4a2c"), n);
    const rock = new THREE.Color("#7b7468");
    const snow = new THREE.Color("#eef1f4");
    const abs = h; // metres above the tee (tee ~1,251 m)
    let c = valley.clone();
    const f = Math.min(1, Math.max(0, (abs - 70) / 160)) * (0.55 + 0.45 * Math.min(1, slope * 3));
    c.lerp(forest, f);
    if (abs > 1050) c.lerp(rock, Math.min(1, (abs - 1050) / 220) * 0.7);
    if (abs > 1180) c.lerp(snow, Math.min(1, (abs - 1180) / 160) * (slope > 1.2 ? 0.5 : 0.92));
    return c;
  }

  private buildMid(): void {
    const c = this.course, m = c.data.mid, b = c.bounds;
    const mesh = this.gridMesh(m.u0, m.v0, m.step, m.nu, m.nv, (u, v) => {
      const z = -v;
      if (u > b.minX + 6 && u < b.maxX - 6 && z > b.minZ + 6 && z < b.maxZ - 6) return c.heightAt(u, z) - 2.5;
      return c.midAt(u, z) - 0.25;
    }, (u, v, h, sl) => this.landColor(u, v, h, sl), "tex/mid.jpg");
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  private buildBackdrop(): void {
    const c = this.course, bd = c.data.backdrop;
    const mesh = this.gridMesh(bd.u0, bd.v0, bd.step, bd.nu, bd.nv, (u, v) => {
      const z = -v;
      const m = c.data.mid;
      if (u > m.u0 + 30 && u < m.u0 + (m.nu - 1) * m.step - 30 && v > m.v0 + 30 && v < m.v0 + (m.nv - 1) * m.step - 30) return c.midAt(u, z) - 8;
      return c.backdropAt(u, z);
    }, (u, v, h, sl) => this.landColor(u, v, h, sl), "tex/backdrop.jpg");
    this.scene.add(mesh);
  }

  private buildTrees(): void {
    const c = this.course;
    const atlas = this.tex("tex/pines.webp");
    atlas.generateMipmaps = true;
    // three vertical cards at 60 degrees: reads as a full crown from every side
    const card = (variant: number) => {
      const parts: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 3; k++) {
        const p = new THREE.PlaneGeometry(0.5, 1).translate(0, 0.5, 0).rotateY((k * Math.PI) / 3);
        const uv = p.attributes.uv!.array as Float32Array;
        for (let i = 0; i < uv.length; i += 2) uv[i] = (uv[i]! + variant) / 3;
        const n = p.attributes.normal!.array as Float32Array;
        for (let i = 0; i < n.length; i += 3) { n[i] = 0; n[i + 1] = 1; n[i + 2] = 0; } // even, sun-lit foliage
        parts.push(p);
      }
      return mergeGeometries(parts)!;
    };
    const mat = new THREE.MeshLambertMaterial({ map: atlas, alphaTest: 0.42, side: THREE.DoubleSide, alphaToCoverage: true, color: new THREE.Color(0.85, 0.85, 0.85) });
    const all = [...c.trees, ...c.farTrees];
    for (let v = 0; v < 3; v++) {
      const list = all.filter((t) => Math.floor(hash2(t.x * 1.7, t.z * 0.3) * 3) === v);
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(card(v), mat, list.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s2 = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
      list.forEach((t, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash2(t.x, t.z) * Math.PI * 2);
        const hh = t.h * 1.04;
        const w = hh * (t.kind === 0 ? 0.95 + hash2(t.z, t.x) * 0.3 : 1.3);
        s2.set(w, hh, w); p.set(t.x, t.y0 - 0.15, t.z);
        m4.compose(p, q, s2); im.setMatrixAt(i, m4);
        const k = 0.88 + hash2(t.x * 3, t.z) * 0.28;
        im.setColorAt(i, col.setRGB(k * 1.02, k, k * 0.92));
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false; // NAIP already carries the real tree shadows
      this.scene.add(im);
    }
  }

  private buildTeeMarkers(): void {
    const c = this.course;
    const colors: Record<string, string> = { copper: "#b8693d", gold: "#d9b14a", silver: "#c8ccd2" };
    for (const t of c.data.tees) {
      for (const side of [-1, 1]) {
        const x = t.u + side * 3.2, z = -t.v;
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.065, 16, 10), new THREE.MeshStandardMaterial({ color: colors[t.id] ?? "#ddd", roughness: 0.3, metalness: 0.6 }));
        m.position.set(x, c.heightAt(x, z) + 0.07, z);
        m.castShadow = true;
        this.scene.add(m);
      }
    }
  }

  private buildFlag(): { cloth: THREE.Mesh; base: Float32Array } {
    const c = this.course, p = c.pin;
    const n = c.normalAt(p.x, p.z);
    const cup = new THREE.Mesh(new THREE.CircleGeometry(0.108 / 2 * 1.35, 32), new THREE.MeshBasicMaterial({ color: "#0d0f0c" }));
    cup.position.set(p.x, p.y + 0.012, p.z);
    cup.lookAt(p.x + n.x, p.y + 0.012 + n.y, p.z + n.z);
    const liner = new THREE.Mesh(new THREE.RingGeometry(0.073, 0.085, 32), new THREE.MeshBasicMaterial({ color: "#f3efe4" }));
    liner.position.copy(cup.position); liner.quaternion.copy(cup.quaternion); liner.position.y += 0.001;
    this.scene.add(cup, liner);
    const burgundy = new THREE.MeshStandardMaterial({ color: "#7a1f2b", roughness: 0.45, metalness: 0.1, transparent: true });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.3, 10), burgundy);
    pole.position.y = 1.15; pole.castShadow = true;
    const ferrule = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshStandardMaterial({ color: "#c9a45c", metalness: 0.8, roughness: 0.3, transparent: true }));
    ferrule.position.y = 2.32;
    const cg = new THREE.PlaneGeometry(0.75, 0.48, 12, 4).translate(0.375, 0, 0);
    const cloth = new THREE.Mesh(cg, new THREE.MeshStandardMaterial({ color: "#8c1d2c", roughness: 0.8, side: THREE.DoubleSide, transparent: true }));
    cloth.position.set(0.03, 2.0, 0); cloth.castShadow = true;
    // brass "1"
    const lc = document.createElement("canvas"); lc.width = 128; lc.height = 80;
    const lx = lc.getContext("2d")!; lx.fillStyle = "#e6c77f"; lx.font = "bold 64px Georgia, serif"; lx.textAlign = "center"; lx.textBaseline = "middle"; lx.fillText("1", 64, 44);
    const lt = new THREE.CanvasTexture(lc); lt.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.19), new THREE.MeshBasicMaterial({ map: lt, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    label.position.set(0.4, 0, 0.01);
    cloth.add(label);
    this.flag.add(pole, ferrule, cloth);
    this.flag.position.set(p.x, p.y, p.z);
    this.scene.add(this.flag);
    return { cloth, base: Float32Array.from(cg.attributes.position!.array as Float32Array) };
  }

  private buildGreenGrid(): { beads: THREE.Points; lines: THREE.LineSegments; mat: THREE.ShaderMaterial } {
    const c = this.course, g = c.data.green;
    const ring = g.ring;
    const st = 0.6;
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
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 }, uScale: { value: 1 } },
      vertexShader: [
        "attribute vec3 aSlope; uniform float uTime; uniform float uScale; varying vec3 vCol; varying float vA;",
        "vec3 ramp(float p){",
        " if(p<1.0) return mix(vec3(0.35,0.6,1.0), vec3(0.3,0.95,1.0), p);",
        " if(p<2.5) return mix(vec3(0.3,0.95,1.0), vec3(0.55,1.0,0.45), (p-1.0)/1.5);",
        " if(p<4.0) return mix(vec3(0.55,1.0,0.45), vec3(1.0,0.9,0.3), (p-2.5)/1.5);",
        " return mix(vec3(1.0,0.9,0.3), vec3(1.0,0.35,0.25), clamp((p-4.0)/3.0,0.0,1.0));",
        "}",
        "void main(){",
        " float pct = aSlope.z*100.0;",
        " vec2 d = normalize(aSlope.xy + 1e-6);",
        " float ph = fract(uTime*0.55 + dot(position.xz, vec2(0.37,0.61)));",
        " vec3 p = position; p.xz += d * ph * 0.42 * clamp(pct/2.0, 0.15, 1.0);",
        " vCol = ramp(pct); vA = sin(ph*3.14159);",
        " vec4 mv = modelViewMatrix * vec4(p,1.0);",
        " gl_PointSize = clamp(uScale * 12.0 / -mv.z, 2.5, 16.0);",
        " gl_Position = projectionMatrix * mv;",
        "}",
      ].join("\n"),
      fragmentShader: [
        "uniform float uAlpha; varying vec3 vCol; varying float vA;",
        "void main(){ vec2 c = gl_PointCoord-0.5; float r = length(c); if(r>0.5) discard;",
        " float a = smoothstep(0.5,0.15,r) * (0.45+0.55*vA) * uAlpha; gl_FragColor = vec4(vCol*1.25, a); }",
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
        const col = s1 < 1.5 ? [0.55, 0.8, 1] : s1 < 3 ? [0.75, 1, 0.75] : s1 < 4.5 ? [1, 0.92, 0.55] : [1, 0.6, 0.5];
        lc.push(...col, ...col);
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3));
    lg.setAttribute("color", new THREE.Float32BufferAttribute(lc, 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    lines.renderOrder = 3;
    this.scene.add(lines, beads);
    return { beads, lines, mat };
  }

  // ---------- dynamic bits ----------
  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.8 ? 62 : 50;
    this.camera.updateProjectionMatrix();
    this.beadMat.uniforms.uScale!.value = h * this.renderer.getPixelRatio() / 40;
  }
  setBall(p: V3): void { this.ball.position.set(p.x, p.y + 0.021, p.z); }
  setFlagPulled(pulled: boolean): void { this.flagPullTarget = pulled ? 1 : 0; }
  setGreenGrid(on: boolean): void { this.greenGridTarget = on ? 1 : 0; }
  setCamera(pos: THREE.Vector3, look: THREE.Vector3, snap = false, speed = 3): void {
    this.camPosT.copy(pos); this.camLookT.copy(look); this.camSpeed = speed;
    if (snap) { this.camPos.copy(pos); this.camLook.copy(look); }
  }
  clearTracer(): void { this.tracerPts = []; this.updateTracer(); }
  addTracerPoint(p: V3): void {
    const last = this.tracerPts[this.tracerPts.length - 1];
    if (last && last.distanceToSquared(new THREE.Vector3(p.x, p.y, p.z)) < 0.25) return;
    if (this.tracerPts.length < 2390) this.tracerPts.push(new THREE.Vector3(p.x, p.y + 0.05, p.z));
  }
  private updateTracer(): void {
    const geo = this.tracer.geometry;
    const pos = geo.attributes.position!.array as Float32Array;
    const col = geo.attributes.color!.array as Float32Array;
    const pts = this.tracerPts;
    const cam = this.camera.position;
    let n = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      const dir = b.clone().sub(a).normalize();
      const toCam = cam.clone().sub(a).normalize();
      const sideA = dir.clone().cross(toCam).normalize();
      const wa = Math.max(0.06, a.distanceTo(cam) * 0.0045), wb = Math.max(0.06, b.distanceTo(cam) * 0.0045);
      const fa = 0.25 + 0.75 * ((i - 1) / pts.length), fb = 0.25 + 0.75 * (i / pts.length);
      const quad = [a.clone().addScaledVector(sideA, wa), a.clone().addScaledVector(sideA, -wa), b.clone().addScaledVector(sideA, wb), b.clone().addScaledVector(sideA, -wb)];
      const order = [0, 1, 2, 2, 1, 3];
      const fade = [fa, fa, fb, fb];
      for (const o of order) {
        pos[n * 3] = quad[o]!.x; pos[n * 3 + 1] = quad[o]!.y; pos[n * 3 + 2] = quad[o]!.z;
        const f = fade[o]!;
        col[n * 3] = 1.0 * f; col[n * 3 + 1] = 0.85 * f; col[n * 3 + 2] = 0.5 * f;
        n++;
      }
    }
    geo.setDrawRange(0, n);
    geo.attributes.position!.needsUpdate = true;
    geo.attributes.color!.needsUpdate = true;
  }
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
    pg.setDrawRange(0, n);
    pg.attributes.position!.needsUpdate = true;
    (this.previewDots.material as THREE.PointsMaterial).size = Math.max(0.07, ringRadius * 0.12);
    this.targetRing.visible = !!landing;
    if (landing) {
      const nrm = this.course.normalAt(landing.x, landing.z);
      this.targetRing.position.set(landing.x, this.course.heightAt(landing.x, landing.z) + 0.08, landing.z);
      this.targetRing.lookAt(landing.x + nrm.x, this.targetRing.position.y + nrm.y, landing.z + nrm.z);
      this.targetRing.scale.setScalar(ringRadius);
    }
  }
  puff(p: V3, kind: "sand" | "leaves" | "splash" | "grass"): void {
    const count = kind === "leaves" ? 40 : 60;
    const pos = new Float32Array(count * 3), vel = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y + 0.1; pos[i * 3 + 2] = p.z;
      const a = Math.random() * Math.PI * 2, s = kind === "leaves" ? 1.5 : 2.5;
      vel[i * 3] = Math.cos(a) * Math.random() * s; vel[i * 3 + 1] = (kind === "leaves" ? -0.5 : 1.5) + Math.random() * 2.5; vel[i * 3 + 2] = Math.sin(a) * Math.random() * s;
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const color = kind === "sand" ? "#ead7a6" : kind === "leaves" ? "#3f5a2a" : kind === "splash" ? "#dbeef7" : "#7fa04a";
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color, map: this.puffTex, size: kind === "leaves" ? 0.22 : 0.16, transparent: true, opacity: 0.95, depthWrite: false }));
    this.scene.add(pts);
    this.particles.push({ pts, vel, life: 0, max: kind === "leaves" ? 1.8 : 1.1 });
  }
  focusShadow(p: V3): void {
    this.sun.position.set(p.x + SUN_DIR.x * 400, p.y + SUN_DIR.y * 400, p.z + SUN_DIR.z * 400);
    this.sun.target.position.set(p.x, p.y, p.z);
    this.sun.target.updateMatrixWorld();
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
    // ball readable at any distance
    const d = this.ball.position.distanceTo(this.camera.position);
    const r = Math.max(0.0214, d * 0.0042);
    this.ball.scale.setScalar(r);
    this.ballGlow.position.copy(this.ball.position);
    this.ballGlow.scale.setScalar(r * 2.2);
    (this.ballGlow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.14, Math.min(0.28, d / 300));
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
    for (let i = 0; i < pos.count; i++) {
      const x = this.clothBase[i * 3]!;
      arr[i * 3 + 2] = Math.sin(this.time * 4.2 + x * 7) * 0.06 * x + Math.sin(this.time * 2.3) * 0.02 * x;
      arr[i * 3 + 1] = this.clothBase[i * 3 + 1]! - x * x * 0.08;
    }
    pos.needsUpdate = true;
    this.cloth.geometry.computeVertexNormals();
    this.flag.rotation.z = Math.sin(this.time * 1.3) * 0.012 * (1 - this.flagPull);
    this.flag.position.y = this.course.pin.y + this.flagPull * 3.2;
    this.flag.position.x = this.course.pin.x + this.flagPull * 1.2;
    this.flag.visible = this.flagPull < 0.97;
    this.flag.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && "opacity" in m) { m.opacity = 1 - this.flagPull; } });
    // green read grid
    this.greenGridVisible += (this.greenGridTarget - this.greenGridVisible) * (1 - Math.exp(-dt * 4));
    this.beadMat.uniforms.uTime!.value = this.time;
    this.beadMat.uniforms.uAlpha!.value = this.greenGridVisible;
    (this.gridLines.material as THREE.LineBasicMaterial).opacity = this.greenGridVisible * 0.62;
    this.beads.visible = this.gridLines.visible = this.greenGridVisible > 0.01;
    (this.targetRing.material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(this.time * 5) * 0.25;
    // particles
    for (const p of this.particles) {
      p.life += dt;
      const a = p.pts.geometry.attributes.position!.array as Float32Array;
      for (let i = 0; i < p.vel.length; i += 3) {
        p.vel[i + 1]! -= 4.5 * dt;
        a[i]! += p.vel[i]! * dt; a[i + 1]! += p.vel[i + 1]! * dt; a[i + 2]! += p.vel[i + 2]! * dt;
      }
      p.pts.geometry.attributes.position!.needsUpdate = true;
      (p.pts.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - p.life / p.max);
    }
    this.particles = this.particles.filter((p) => {
      if (p.life < p.max) return true;
      this.scene.remove(p.pts); p.pts.geometry.dispose(); (p.pts.material as THREE.Material).dispose(); return false;
    });
    this.updateTracer();
  }
  render(): void { this.renderer.render(this.scene, this.camera); }
}
