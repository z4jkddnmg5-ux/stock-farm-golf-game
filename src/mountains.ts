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
  texNear: { path: string; half: number }; texFar: { path: string; half: number };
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
  "uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uGndCol; uniform float uZ0; uniform float uSnow;",
  "uniform float uHazeK; uniform float uHazeMax;",
  "varying vec3 vLocal; varying vec3 vWorld; varying vec3 vN;",
  "float mh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
  "float mn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(mh(i), mh(i + vec2(1, 0)), f.x), mix(mh(i + vec2(0, 1)), mh(i + vec2(1, 1)), f.x), f.y); }",
  "void main(){",
  " vec2 en = vec2(vLocal.x, -vLocal.z);", // metres E / N of the ring centre
  " float r = length(en);",
  " vec3 aN = texture2D(tNear, en / (2.0 * uNearHalf) + 0.5).rgb;",
  " vec3 aF = texture2D(tFar, en / (2.0 * uFarHalf) + 0.5).rgb;",
  " float wn = 1.0 - smoothstep(uNearHalf * 0.82, uNearHalf * 0.97, max(abs(en.x), abs(en.y)));",
  " vec3 alb = mix(aF, aN, wn);",
  " vec3 n = normalize(vN);",
  // snow on the high Bitterroot granite: real height above sea level (curvature added back), patchy, only where it can lie
  " float asl = vLocal.y + uZ0 + r * r / (2.0 * 6371000.0) * 0.87;",
  " float sn = mn(en * 0.0016) * 0.6 + mn(en * 0.006) * 0.4;",
  " float snow = smoothstep(uSnow - 80.0, uSnow + 240.0, asl + (sn - 0.5) * 360.0) * smoothstep(0.5, 0.8, n.y) * 0.92;",
  " float lum = dot(alb, vec3(0.3, 0.55, 0.15));",
  " snow *= clamp(0.55 + lum * 4.0, 0.0, 1.0);", // bright rock / talus first, dark timber last
  " alb = mix(alb, vec3(0.78, 0.8, 0.84), snow);",
  // light: the photo carries its own relief shading, so the sun term is kept soft (wrap) and the sky term carries the rest
  " float ndl = max(dot(n, uSun) * 0.7 + 0.3, 0.0);",
  " vec3 amb = mix(uGndCol, uSkyCol, n.y * 0.5 + 0.5);",
  " vec3 c = alb * (amb + uSunCol * ndl);",
  // aerial perspective: clear dry air, a light blue veil by distance, thinner over the high peaks
  " vec3 ray = vWorld - cameraPosition; float d = length(ray); vec3 dir = ray / max(d, 1.0);",
  " float hk = mix(1.0, 0.62, smoothstep(0.0, 1600.0, vWorld.y));",
  " float f = uHazeMax * (1.0 - exp(-d * uHazeK)) * hk;",
  " vec3 hz = mix(atmHaze(dir), ATM_MID, 0.55);",
  " c = mix(c, hz, f);",
  " gl_FragColor = vec4(c, 1.0);",
  " #include <tonemapping_fragment>",
  " #include <colorspace_fragment>",
  "}",
].join("\n");

export class Mountains {
  readonly group = new THREE.Group();
  readonly ready: Promise<void>;
  private mat: THREE.ShaderMaterial | null = null;
  private meta: MountainMeta | null = null;
  texPaths: string[] = [];

  constructor(base: string, mobile: boolean, onTex: (path: string) => THREE.Texture) {
    this.group.name = "mountains";
    this.group.visible = false;
    this.ready = (async () => {
      try {
        const meta = (await (await fetch(base + "terrain/mtn-ring.json")).json()) as MountainMeta;
        const buf = await (await fetch(base + meta.bin)).arrayBuffer();
        this.meta = meta;
        const h = new Int16Array(buf);
        this.texPaths = [meta.texNear.path, meta.texFar.path];
        const tN = onTex(meta.texNear.path), tF = onTex(meta.texFar.path);
        for (const t of [tN, tF]) { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }
        this.mat = new THREE.ShaderMaterial({
          vertexShader: VERT, fragmentShader: FRAG, fog: false, depthTest: false, depthWrite: false,
          uniforms: {
            tNear: { value: tN }, tFar: { value: tF }, uNearHalf: { value: meta.texNear.half }, uFarHalf: { value: meta.texFar.half },
            uSun: { value: SUN_DIR.clone() }, uSunCol: { value: new THREE.Color("#ffeed4").multiplyScalar(0.88) },
            uSkyCol: { value: new THREE.Color("#c4d8f6").multiplyScalar(0.36) }, uGndCol: { value: new THREE.Color("#6b5d40").multiplyScalar(0.25) },
            uZ0: { value: meta.z0 }, uSnow: { value: 2580 }, uCurv: { value: 0 },
            uHazeK: { value: 1 / 30000 }, uHazeMax: { value: 0.58 },
          },
        });
        const off = 0;
        const far = this.ring(h, off + meta.near.n * meta.near.radii.length, meta.far.n, meta.far.radii, mobile ? 2 : 1);
        const near = this.ring(h, off, meta.near.n, meta.near.radii, 1);
        far.renderOrder = -9; near.renderOrder = -8;
        this.group.add(far, near);
        this.group.visible = true;
      } catch (e) {
        console.warn("mountains unavailable", e);
      }
    })();
  }

  /** one polar ring: vertices ring-major, triangles emitted outer band first (painter's order about the centre) */
  private ring(h: Int16Array, off: number, n: number, radii: number[], stride: number): THREE.Mesh {
    const m = radii.length, cols = Math.ceil(n / stride);
    const pos = new Float32Array(m * cols * 3);
    for (let k = 0; k < m; k++) for (let c = 0; c < cols; c++) {
      const i = c * stride, a = (i / n) * Math.PI * 2, r = radii[k]!, q = (k * cols + c) * 3;
      pos[q] = r * Math.sin(a); pos[q + 1] = h[off + k * n + i]! / 10; pos[q + 2] = -r * Math.cos(a);
    }
    const idx = new Uint32Array((m - 1) * cols * 6);
    let p = 0;
    for (let k = m - 2; k >= 0; k--) for (let c = 0; c < cols; c++) {
      const c1 = (c + 1) % cols;
      const a = k * cols + c, b = k * cols + c1, d = (k + 1) * cols + c, e = (k + 1) * cols + c1;
      // counter-clockwise seen from above (+Y): up-facing normals, front faces toward a viewer near the centre
      idx[p++] = a; idx[p++] = b; idx[p++] = d; idx[p++] = b; idx[p++] = e; idx[p++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.mat!);
    mesh.frustumCulled = false;
    return mesh;
  }

  /** pose the rings in a hole's game frame (x right of tee->pin, z = -forward, y above the Gold tee) */
  setFrame(f: HoleFrame, z0: number): void {
    if (!this.meta) return;
    const [te, tn] = f.teeEN, [fx, fy] = f.fwd, [ce, cn] = this.meta.centre;
    const de = ce - te, dn = cn - tn;
    this.group.rotation.set(0, Math.atan2(fx, fy), 0);
    this.group.position.set(de * fy - dn * fx, -f.zTee + (this.meta.z0 - z0), -(de * fx + dn * fy));
    this.group.updateMatrixWorld(true);
  }
}
