// Broadcast-style shot tracer: ONE fixed-size screen-space-width ribbon (Line2 / MeshLine style). The vertex shader expands each polyline point
// sideways in clip space, so the line keeps the same pixel width at 10 m and at 300 m. Warm-white core, gold glow, soft fade toward the tail.
// Cheap on phones: all buffers are allocated once (CAPACITY points), adding a point writes a handful of floats, nothing is allocated per frame, and an
// idle tracer (ball at rest) uploads nothing.
import * as THREE from "three";

export const TRACER_CAPACITY = 720; // committed points (one every STEP metres); a 330 m drive needs ~420
export const TRACER_STEP = 0.9;     // metres between committed points; the live head point is exact every frame
const VERTS = (TRACER_CAPACITY + 1) * 2;

const VERT = [
  "attribute vec3 aPrev; attribute vec3 aNext; attribute float aDist; attribute float aSide;",
  "uniform float uAspect; uniform float uHalfW; uniform float uHead; uniform float uFade; uniform float uNear;",
  "varying float vSide; varying float vAlpha; varying float vHeat;",
  "void main(){",
  "  vec3 c = (modelViewMatrix * vec4(position, 1.0)).xyz;",
  "  vec3 p = (modelViewMatrix * vec4(aPrev, 1.0)).xyz;",
  "  vec3 n = (modelViewMatrix * vec4(aNext, 1.0)).xyz;",
  "  float zn = -uNear;",
  "  bool dead = false;",
  // near-plane clipping, Line2 style: a point behind the lens slides along its segment onto the near plane
  "  if (c.z > zn) { vec3 t = n.z < zn ? n : p; if (t.z > zn) dead = true; else c = mix(c, t, (zn - c.z) / (t.z - c.z)); }",
  "  if (p.z > zn) p = mix(p, c, (zn - p.z) / min(c.z - p.z, -1e-5));",
  "  if (n.z > zn) n = mix(n, c, (zn - n.z) / min(c.z - n.z, -1e-5));",
  "  c.z = min(c.z, zn); p.z = min(p.z, zn); n.z = min(n.z, zn);",
  "  vec4 cc = projectionMatrix * vec4(c, 1.0), cp = projectionMatrix * vec4(p, 1.0), cn = projectionMatrix * vec4(n, 1.0);",
  "  vec2 a = vec2(cc.x / cc.w * uAspect, cc.y / cc.w);",
  "  vec2 b = vec2(cp.x / cp.w * uAspect, cp.y / cp.w);",
  "  vec2 d = vec2(cn.x / cn.w * uAspect, cn.y / cn.w);",
  "  vec2 d1 = a - b, d2 = d - a;",
  "  float l1 = length(d1), l2 = length(d2);",
  "  vec2 dir = (l1 > 1e-6 ? d1 / l1 : vec2(0.0)) + (l2 > 1e-6 ? d2 / l2 : vec2(0.0));",
  "  float ld = length(dir);",
  "  dir = ld > 1e-5 ? dir / ld : vec2(1.0, 0.0);",
  "  float age = clamp(1.0 - (uHead - aDist) / uFade, 0.0, 1.0);",   // 1 at the ball, 0 at the end of the tail
  "  float taper = mix(0.42, 1.0, age);",
  "  vec2 off = vec2(-dir.y, dir.x) * aSide * uHalfW * taper;",
  "  vec2 q = a + off;",
  "  gl_Position = vec4(q.x / uAspect * cc.w, q.y * cc.w, cc.z, cc.w);",
  "  float dist = length(c);",
  "  float near = smoothstep(5.0, 28.0, dist);",                      // never streaks through the foreground of the lens
  "  float tail = smoothstep(0.0, 0.55, age);",
  "  vSide = aSide; vHeat = age;",
  "  vAlpha = dead ? 0.0 : near * tail * tail * (3.0 - 2.0 * tail) * 0.97;",
  "}",
].join("\n");

const FRAG = [
  "varying float vSide; varying float vAlpha; varying float vHeat;",
  "void main(){",
  "  float s = abs(vSide);",
  "  float core = 1.0 - smoothstep(0.2, 0.33, s);",                    // crisp warm-white centre
  "  float glow = exp(-4.5 * s * s) * (1.0 - smoothstep(0.7, 1.0, s));",                                // soft brass halo
  "  float a = clamp(core + 0.5 * glow, 0.0, 1.0) * vAlpha;",
  "  vec3 gold = vec3(1.0, 0.66, 0.24);",
  "  vec3 warm = vec3(1.0, 0.95, 0.80);",
  "  vec3 col = mix(gold, warm, clamp(core * (0.55 + 0.45 * vHeat), 0.0, 1.0));",
  "  gl_FragColor = vec4(col * 1.18, a);",
  "}",
].join("\n");

export interface Vec3Like { x: number; y: number; z: number }

export class ShotTracer {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly prev: THREE.BufferAttribute;
  private readonly next: THREE.BufferAttribute;
  private readonly dist: THREE.BufferAttribute;
  private readonly P = new Float32Array((TRACER_CAPACITY + 1) * 3); // point store (committed points + the live head at index n)
  private readonly D = new Float32Array(TRACER_CAPACITY + 1);        // arc length of each point
  private n = 0;            // committed points
  private hasHead = false;  // a live head point sits at index n
  private dirty = true;
  private fade = 110;
  private readonly uni = {
    uAspect: { value: 1 }, uHalfW: { value: 0.019 }, uHead: { value: 0 }, uFade: { value: 110 }, uNear: { value: 0.3 },
  };
  peakY = -Infinity; peakX = 0; peakZ = 0; startY = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    const mk = (size: number) => new THREE.BufferAttribute(new Float32Array(VERTS * size), size).setUsage(THREE.DynamicDrawUsage);
    this.pos = mk(3); this.prev = mk(3); this.next = mk(3); this.dist = mk(1);
    const side = new Float32Array(VERTS);
    for (let i = 0; i < VERTS; i++) side[i] = i & 1 ? 1 : -1;
    const idx = new Uint16Array(TRACER_CAPACITY * 6);
    for (let i = 0; i < TRACER_CAPACITY; i++) {
      const a = i * 2;
      idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6);
    }
    g.setAttribute("position", this.pos); g.setAttribute("aPrev", this.prev); g.setAttribute("aNext", this.next);
    g.setAttribute("aDist", this.dist); g.setAttribute("aSide", new THREE.BufferAttribute(side, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.uni, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide, fog: false,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  /** points currently drawn (committed + live head) */
  get count(): number { return this.n + (this.hasHead ? 1 : 0); }
  get committed(): number { return this.n; }
  /** total arc length of the trail in metres */
  get length(): number { const m = this.count; return m > 0 ? this.D[m - 1]! : 0; }
  /** highest point of the trail so far (for the apex marker) */
  get apex(): Vec3Like | null { return this.count > 8 && this.peakY > this.startY + 3 ? { x: this.peakX, y: this.peakY, z: this.peakZ } : null; }
  get bufferBytes(): number { return this.pos.array.byteLength + this.prev.array.byteLength + this.next.array.byteLength + this.dist.array.byteLength; }

  clear(): void {
    this.n = 0; this.hasHead = false; this.peakY = -Infinity; this.fade = 110;
    this.mesh.geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
    this.dirty = false;
  }

  /** Append the ball position. A point is committed every TRACER_STEP metres; in between only the live head moves. Allocation-free. */
  add(x: number, y: number, z: number): void {
    const n = this.n, P = this.P;
    if (n === 0) { this.startY = y; this.commit(x, y, z); return; }
    const lx = P[(n - 1) * 3]!, ly = P[(n - 1) * 3 + 1]!, lz = P[(n - 1) * 3 + 2]!;
    const d = Math.hypot(x - lx, y - ly, z - lz);
    if (d < 1e-4) return;
    if (d >= TRACER_STEP && n < TRACER_CAPACITY) { this.hasHead = false; this.commit(x, y, z); return; }
    // live head: sits one slot past the last committed point
    if (n >= TRACER_CAPACITY) return; // trail is full (cannot happen for a real shot): freeze it
    P[n * 3] = x; P[n * 3 + 1] = y; P[n * 3 + 2] = z; this.D[n] = this.D[n - 1]! + d;
    this.hasHead = true;
    this.writeVertex(n); this.writeVertex(n - 1);
    this.track(x, y, z);
    this.finishWrite();
  }
  private commit(x: number, y: number, z: number): void {
    const n = this.n, P = this.P;
    P[n * 3] = x; P[n * 3 + 1] = y; P[n * 3 + 2] = z;
    if (n === 0) this.D[0] = 0; else this.D[n] = this.D[n - 1]! + Math.hypot(x - P[(n - 1) * 3]!, y - P[(n - 1) * 3 + 1]!, z - P[(n - 1) * 3 + 2]!);
    this.n = n + 1;
    this.writeVertex(n); if (n > 0) this.writeVertex(n - 1);
    this.track(x, y, z);
    this.finishWrite();
  }
  private track(x: number, y: number, z: number): void { if (y > this.peakY) { this.peakY = y; this.peakX = x; this.peakZ = z; } }
  private writeVertex(i: number): void {
    const P = this.P, m = this.count;
    if (i < 0 || i >= m) return;
    const cx = P[i * 3]!, cy = P[i * 3 + 1]!, cz = P[i * 3 + 2]!;
    let px: number, py: number, pz: number, nx: number, ny: number, nz: number;
    if (i > 0) { px = P[(i - 1) * 3]!; py = P[(i - 1) * 3 + 1]!; pz = P[(i - 1) * 3 + 2]!; } else px = py = pz = NaN;
    if (i < m - 1) { nx = P[(i + 1) * 3]!; ny = P[(i + 1) * 3 + 1]!; nz = P[(i + 1) * 3 + 2]!; } else nx = ny = nz = NaN;
    if (Number.isNaN(px)) { px = 2 * cx - nx; py = 2 * cy - ny; pz = 2 * cz - nz; }
    if (Number.isNaN(nx)) { nx = 2 * cx - px; ny = 2 * cy - py; nz = 2 * cz - pz; }
    if (Number.isNaN(px)) { px = nx = cx; py = ny = cy; pz = nz = cz; } // single point
    const d = this.D[i]!;
    for (let k = 0; k < 2; k++) {
      const v = i * 2 + k;
      this.pos.setXYZ(v, cx, cy, cz); this.prev.setXYZ(v, px, py, pz); this.next.setXYZ(v, nx, ny, nz); this.dist.setX(v, d);
    }
  }
  private finishWrite(): void {
    const m = this.count;
    this.mesh.geometry.setDrawRange(0, m > 1 ? (m - 1) * 6 : 0);
    this.mesh.visible = m > 1;
    this.dirty = true;
  }

  /** per frame: camera-dependent uniforms, tail length, and (only when the trail changed) the buffer upload */
  update(camera: THREE.PerspectiveCamera, dt: number, flying: boolean): void {
    if (!this.mesh.visible) return;
    const total = this.length;
    // in the air the tail is ~110 m long; once the ball is down the whole arc eases into one soft gradient that stays until the next shot
    const target = flying ? 110 : Math.max(110, total * 1.15);
    this.fade += (target - this.fade) * Math.min(1, dt * 2.2);
    const u = this.uni;
    u.uAspect.value = camera.aspect; u.uHead.value = total; u.uFade.value = this.fade; u.uNear.value = camera.near;
    // half-width of the whole ribbon (halo included) in clip units = 1.9% of the viewport height: ~8.5 px each side at 900 px tall, tapering along
    // the tail; the bright core is the middle quarter of it
    u.uHalfW.value = 0.019 * (flying ? 1 : 0.9);
    if (this.dirty) {
      this.pos.needsUpdate = true; this.prev.needsUpdate = true; this.next.needsUpdate = true; this.dist.needsUpdate = true;
      this.dirty = false;
    }
  }
  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
