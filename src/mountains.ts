// Real distant terrain: the Bitterroot Range (W) and Sapphire Mountains (E) as two polar rings around the course
// (near 0.9-8 km, far 8-50 km) built by scripts/build-mountains.py from USGS 3DEP heights + USGS / USDA NAIP orthoimagery.
// Built once per session in the course aeqd frame and re-posed per hole (rotation about Y + translation), so a hole change costs nothing.
// Drawn right after the sky, before any course geometry, without depth: each ring's triangles are ordered outer -> inner
// (painter's order about the centre) so ridges overlap correctly with no depth-precision z-fighting at 10-50 km.
import * as THREE from "three";
import { ATMOS_GLSL, SUN_DIR } from "./atmosphere";

export interface MountainMeta {
  z0: number; centre: [number, number]; bin: string;
  near: { n: number; radii: number[] }; far: { n: number; radii: number[] };
  texNear: { path: string; half: number }; texFar: { path: string; half: number; mobile?: string };
  /** optional ~1.8 m/px valley-floor ortho for the 1-4 km band (scripts/build-valley.py) */
  texValley?: { path: string; half: number; mobile?: string };
}
export interface HoleFrame { teeEN: [number, number]; fwd: [number, number]; zTee: number }

const VERT = [
  "uniform float uCurv;",
  "varying vec3 vLocal; varying vec3 vWorld; varying vec3 vN;",
  "void main(){",
  " vLocal = position;",
  " vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz;",
  " vN = normalize(mat3(modelMatrix) * normal);",
  " gl_Position = projectionMatrix * viewMatrix * w;",
  "}",
].join("\n");

const FRAG = [
  ATMOS_GLSL,
  "uniform sampler2D tNear; uniform sampler2D tFar; uniform float uNearHalf; uniform float uFarHalf;",
  "uniform sampler2D tValley; uniform float uValleyHalf;",
  "uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uGndCol; uniform float uZ0; uniform float uSnow;",
  "uniform float uHazeK; uniform float uHazeMax; uniform float uFade;",
  "varying vec3 vLocal; varying vec3 vWorld; varying vec3 vN;",
  "float mh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
  "float mn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(mh(i), mh(i + vec2(1, 0)), f.x), mix(mh(i + vec2(0, 1)), mh(i + vec2(1, 1)), f.x), f.y); }",
  "void main(){",
  " vec2 en = vec2(vLocal.x, -vLocal.z);", // metres E / N of the ring centre
  " float r = length(en);",
  " vec3 aN = texture2D(tNear, en / (2.0 * uNearHalf) + 0.5, -0.5).rgb;",
  " vec3 aF = texture2D(tFar, en / (2.0 * uFarHalf) + 0.5, -0.6).rgb;",
  " float wn = 1.0 - smoothstep(uNearHalf * 0.82, uNearHalf * 0.97, max(abs(en.x), abs(en.y)));",
  " vec3 alb = mix(aF, aN, wn);",
  // valley floor: the ~1.8 m NAIP ortho replaces the 8 m one out to ~3.4 km (field edges, ditches, farm roads stay sharp)
  " float wv = 0.0;",
  " if (uValleyHalf > 0.0) { wv = 1.0 - smoothstep(uValleyHalf * 0.78, uValleyHalf * 0.96, max(abs(en.x), abs(en.y))); alb = mix(alb, texture2D(tValley, en / (2.0 * uValleyHalf) + 0.5, -0.4).rgb, wv); }",
  // crisp read: a touch more saturation + contrast on the photo (dark timber stays dark, granite stays bright)
  " float l0 = dot(alb, vec3(0.3, 0.55, 0.15));",
  " alb = max(mix(vec3(l0), alb, 1.15), 0.0);",
  " alb = pow(alb, vec3(1.12)) * 1.12;",
  // valley-floor micro detail where the 8 m photo would smear (fades out by ~5 km)
  " vec3 vd = vWorld - cameraPosition;",
  " float dd = length(vd);",
  " float det = mn(en * 0.11) * 0.5 + mn(en * 0.37) * 0.3 + mn(en * 1.3) * 0.2;",
  " alb *= mix(1.0, 0.84 + det * 0.32, (1.0 - smoothstep(1500.0, 5000.0, dd)) * (1.0 - wv * 0.75));",
  " vec3 n = normalize(vN);",
  // snow on the high Bitterroot granite: real height above sea level (curvature added back), patchy, only where it can lie
  " float asl = vLocal.y + uZ0 + r * r / (2.0 * 6371000.0) * 0.87;",
  " float sn = mn(en * 0.0016) * 0.6 + mn(en * 0.006) * 0.4;",
  " float snow = smoothstep(uSnow - 60.0, uSnow + 200.0, asl + (sn - 0.5) * 260.0) * smoothstep(0.55, 0.85, n.y);",
  " float lum = dot(alb, vec3(0.3, 0.55, 0.15));",
  " snow *= clamp((lum - 0.05) * 8.0, 0.0, 1.0);", // bright rock / talus first, dark timber last
  " alb = mix(alb, vec3(0.78, 0.8, 0.84), snow);",
  // light: the photo carries its own relief shading, so the sun term is kept soft (wrap) and the sky term carries the rest
  " float ndl = max(dot(n, uSun) * 0.8 + 0.2, 0.0);",
  " vec3 amb = mix(uGndCol, uSkyCol, n.y * 0.5 + 0.5);",
  " vec3 c = alb * (amb + uSunCol * ndl);",
  // aerial perspective: clear dry air, a light blue veil by distance, thinner over the high peaks
  " vec3 ray = vWorld - cameraPosition; float d = length(ray); vec3 dir = ray / max(d, 1.0);",
  " float hk = mix(1.0, 0.62, smoothstep(0.0, 1600.0, vWorld.y));",
  " float f = uHazeMax * (1.0 - exp(-d * uHazeK)) * hk;",
  " vec3 hz = mix(atmHaze(dir), ATM_MID, 0.6) * 0.9;",
  " f = max(f, 1.0 - uFade);", // streaming in: the range surfaces out of the haze instead of popping
  " c = mix(c, hz, f);",
  " gl_FragColor = vec4(c, 1.0);",
  " #include <tonemapping_fragment>",
  " #include <colorspace_fragment>",
  "}",
].join("\n");

/** mesh density / texture budget for the mountain rings (from RenderQuality) */
export interface MountainBudget { mtnFarStride: [number, number]; mtnNearStride: [number, number]; mtnFarSmallTex: boolean; anisotropy: number }

/**
 * Decimate one polar height ring (ring-major Int16 decimetres, m rings x n azimuths) by (sa, sr) with max pooling:
 * every kept vertex takes the highest sample in its footprint, so peaks and ridgelines keep their full height
 * (a coarse ring can only ever stand a touch prouder, never shaved). The first and last rings are always kept.
 */
export function decimateRing(h: Int16Array, off: number, n: number, radii: number[], sa: number, sr: number): { heights: Float32Array; radii: number[]; cols: number } {
  const m = radii.length;
  const rows: number[] = [];
  for (let k = 0; k < m - 1; k += Math.max(1, sr)) rows.push(k);
  if (rows[rows.length - 1] !== m - 1) rows.push(m - 1);
  const cols = Math.ceil(n / Math.max(1, sa));
  const out = new Float32Array(rows.length * cols);
  const ha = Math.floor(Math.max(1, sa) / 2), hr = Math.floor(Math.max(1, sr) / 2);
  rows.forEach((k, ki) => {
    const k0 = ki === 0 ? k : Math.max(0, k - hr), k1 = ki === rows.length - 1 ? k : Math.min(m - 1, k + hr);
    for (let c = 0; c < cols; c++) {
      const i = c * sa;
      let best = -32768;
      for (let kk = k0; kk <= k1; kk++) for (let di = -ha; di <= ha; di++) {
        const ii = (((i + di) % n) + n) % n;
        const v = h[off + kk * n + ii]!;
        if (v > best) best = v;
      }
      out[ki * cols + c] = best / 10;
    }
  });
  return { heights: out, radii: rows.map((k) => radii[k]!), cols };
}

interface RingView { mesh: THREE.Mesh; m: number; cols: number; xz: Float32Array; full: Uint32Array; idx: THREE.BufferAttribute }

/**
 * Horizontal view culling for a ring: keep only the quads inside the camera's horizontal field of view (plus a
 * margin), in the same outer -> inner painter's order. Pure function over flat arrays so it can be unit tested.
 * Returns the number of indices written to dst.
 */
export function cullRing(xz: Float32Array, m: number, cols: number, full: Uint32Array, dst: Uint32Array, cx: number, cz: number, fx: number, fz: number, halfRad: number, nearKeep: number): number {
  if (halfRad >= Math.PI / 2 - 1e-3) { dst.set(full); return full.length; }
  const cos2 = Math.cos(halfRad) ** 2, nk2 = nearKeep * nearKeep;
  const vis = new Uint8Array(m * cols);
  for (let v = 0; v < m * cols; v++) {
    const dx = xz[v * 2]! - cx, dz = xz[v * 2 + 1]! - cz, l2 = dx * dx + dz * dz;
    if (l2 < nk2) { vis[v] = 1; continue; }
    const d = dx * fx + dz * fz;
    vis[v] = d > 0 && d * d >= cos2 * l2 ? 1 : 0;
  }
  let p = 0, q = 0;
  for (let k = m - 2; k >= 0; k--) for (let c = 0; c < cols; c++, q += 6) {
    const c1 = (c + 1) % cols;
    if (vis[k * cols + c] || vis[k * cols + c1] || vis[(k + 1) * cols + c] || vis[(k + 1) * cols + c1]) {
      for (let j = 0; j < 6; j++) dst[p++] = full[q + j]!;
    }
  }
  return p;
}

export class Mountains {
  readonly group = new THREE.Group();
  readonly ready: Promise<void>;
  private mat: THREE.ShaderMaterial | null = null;
  private meta: MountainMeta | null = null;
  private rings: RingView[] = [];
  private viewKey = [NaN, NaN, NaN, NaN, NaN, NaN];
  /** triangles currently submitted (after view culling) */
  drawnTris = 0;
  texPaths: string[] = [];
  private fade = { value: 0 };
  private built = false;
  private revealed = false;

  constructor(base: string, budget: MountainBudget, onTex: (path: string) => THREE.Texture) {
    this.group.name = "mountains";
    this.group.visible = false;
    this.ready = (async () => {
      try {
        const meta = (await (await fetch(base + "terrain/mtn-ring.json")).json()) as MountainMeta;
        const buf = await (await fetch(base + meta.bin)).arrayBuffer();
        this.meta = meta;
        const h = new Int16Array(buf);
        const farPath = budget.mtnFarSmallTex && meta.texFar.mobile ? meta.texFar.mobile : meta.texFar.path;
        const valPath = meta.texValley ? (budget.mtnFarSmallTex && meta.texValley.mobile ? meta.texValley.mobile : meta.texValley.path) : null;
        this.texPaths = [meta.texNear.path, farPath, ...(valPath ? [valPath] : [])];
        const tN = onTex(meta.texNear.path), tF = onTex(farPath);
        const tV = valPath ? onTex(valPath) : null;
        for (const t of tV ? [tN, tF, tV] : [tN, tF]) { t.anisotropy = budget.anisotropy; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }
        this.mat = new THREE.ShaderMaterial({
          vertexShader: VERT, fragmentShader: FRAG, fog: false, depthTest: false, depthWrite: false,
          uniforms: {
            tNear: { value: tN }, tFar: { value: tF }, uNearHalf: { value: meta.texNear.half }, uFarHalf: { value: meta.texFar.half },
            tValley: { value: tV ?? tN }, uValleyHalf: { value: tV && meta.texValley ? meta.texValley.half : 0 },
            uSun: { value: SUN_DIR.clone() }, uSunCol: { value: new THREE.Color("#ffeed4").multiplyScalar(0.88) },
            uSkyCol: { value: new THREE.Color("#c4d8f6").multiplyScalar(0.36) }, uGndCol: { value: new THREE.Color("#6b5d40").multiplyScalar(0.25) },
            uZ0: { value: meta.z0 }, uSnow: { value: 2720 }, uCurv: { value: 0 },
            uHazeK: { value: 1 / 45000 }, uHazeMax: { value: 0.36 }, uFade: this.fade,
          },
        });
        const [fa, fr] = budget.mtnFarStride, [na, nr] = budget.mtnNearStride;
        const far = this.ring(decimateRing(h, meta.near.n * meta.near.radii.length, meta.far.n, meta.far.radii, fa, fr));
        const near = this.ring(decimateRing(h, 0, meta.near.n, meta.near.radii, na, nr));
        far.renderOrder = -9; near.renderOrder = -8;
        this.group.add(far, near);
        this.built = true;
      } catch (e) {
        console.warn("mountains unavailable", e);
      }
    })();
  }

  /** one polar ring: vertices ring-major, triangles emitted outer band first (painter's order about the centre) */
  private ring(d: { heights: Float32Array; radii: number[]; cols: number }): THREE.Mesh {
    const radii = d.radii, m = radii.length, cols = d.cols;
    const pos = new Float32Array(m * cols * 3), xz = new Float32Array(m * cols * 2);
    for (let k = 0; k < m; k++) for (let c = 0; c < cols; c++) {
      const a = (c / cols) * Math.PI * 2, r = radii[k]!, v = k * cols + c, q = v * 3;
      pos[q] = r * Math.sin(a); pos[q + 1] = d.heights[v]!; pos[q + 2] = -r * Math.cos(a);
      xz[v * 2] = pos[q]!; xz[v * 2 + 1] = pos[q + 2]!;
    }
    const full = new Uint32Array((m - 1) * cols * 6);
    let p = 0;
    for (let k = m - 2; k >= 0; k--) for (let c = 0; c < cols; c++) {
      const c1 = (c + 1) % cols;
      const a = k * cols + c, b = k * cols + c1, dd = (k + 1) * cols + c, e = (k + 1) * cols + c1;
      // counter-clockwise seen from above (+Y): up-facing normals, front faces toward a viewer near the centre
      full[p++] = a; full[p++] = b; full[p++] = dd; full[p++] = b; full[p++] = e; full[p++] = dd;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(full, 1));
    g.computeVertexNormals(); // normals from the full grid, before the index turns view-dependent
    const idx = new THREE.BufferAttribute(full.slice(), 1);
    idx.setUsage(THREE.DynamicDrawUsage);
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.mat!);
    mesh.frustumCulled = false;
    this.rings.push({ mesh, m, cols, xz, full, idx });
    return mesh;
  }

  private tmpM = new THREE.Matrix4(); private tmpP = new THREE.Vector3(); private tmpF = new THREE.Vector3();
  /**
   * Re-cull both rings to the camera's horizontal view (call once per frame; it only rebuilds when the camera has
   * moved ~60 m, turned, or changed lens). Steep views (overhead map) draw the full rings.
   */
  updateView(cam: THREE.PerspectiveCamera): void {
    if (!this.rings.length || !this.group.visible) return;
    this.tmpM.copy(this.group.matrixWorld).invert();
    const p = this.tmpP.setFromMatrixPosition(cam.matrixWorld).applyMatrix4(this.tmpM);
    const f = cam.getWorldDirection(this.tmpF).transformDirection(this.tmpM);
    const pitch = Math.asin(Math.max(-1, Math.min(1, f.y)));
    const hl = Math.hypot(f.x, f.z) || 1, fx = f.x / hl, fz = f.z / hl;
    const halfV = (cam.fov * Math.PI) / 360, halfH = Math.atan(Math.tan(halfV) * cam.aspect);
    const margin = 0.38; // ~22 deg each side: the camera can turn / drift this far before the next rebuild
    const half = Math.abs(pitch) > 0.6 ? Math.PI : halfH + margin;
    const k = this.viewKey, yaw = Math.atan2(fx, fz);
    let dy = Math.abs(yaw - k[2]!); if (dy > Math.PI) dy = 2 * Math.PI - dy;
    if (Math.hypot(p.x - k[0]!, p.z - k[1]!) < 60 && dy < margin * 0.45 && Math.abs(half - k[3]!) < 0.02 && Math.abs(p.y - k[4]!) < 400) return;
    k[0] = p.x; k[1] = p.z; k[2] = yaw; k[3] = half; k[4] = p.y;
    this.drawnTris = 0;
    for (const r of this.rings) {
      const arr = r.idx.array as Uint32Array;
      const n = cullRing(r.xz, r.m, r.cols, r.full, arr, p.x, p.z, fx, fz, half, 450);
      r.idx.clearUpdateRanges(); r.idx.addUpdateRange(0, n); r.idx.needsUpdate = true;
      r.mesh.geometry.setDrawRange(0, n);
      this.drawnTris += n / 3;
    }
  }
  /** show the rings once their textures are in: they surface out of the haze over ~1.4 s (no blank-to-mountain pop) */
  reveal(): void { if (this.built && !this.revealed) { this.revealed = true; this.group.visible = true; this.invalidateView(); } }
  /** advance the reveal fade */
  update(dt: number): void { if (this.revealed && this.fade.value < 1) this.fade.value = Math.min(1, this.fade.value + dt / 1.4); }
  /** force a re-cull on the next updateView (after the rings are re-posed) */
  private invalidateView(): void { this.viewKey[0] = NaN; }

  /** pose the rings in a hole's game frame (x right of tee->pin, z = -forward, y above the Gold tee) */
  setFrame(f: HoleFrame, z0: number): void {
    if (!this.meta) return;
    const [te, tn] = f.teeEN, [fx, fy] = f.fwd, [ce, cn] = this.meta.centre;
    const de = ce - te, dn = cn - tn;
    this.group.rotation.set(0, Math.atan2(fx, fy), 0);
    this.group.position.set(de * fy - dn * fx, -f.zTee + (this.meta.z0 - z0), -(de * fx + dn * fy));
    this.group.updateMatrixWorld(true);
    this.invalidateView();
  }
}
