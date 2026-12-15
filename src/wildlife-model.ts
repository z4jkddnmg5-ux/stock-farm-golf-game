// Procedural Montana big game (three.js): grizzly, bull moose, bull elk. Lofted bodies with fur textures and vertex-colour pelage, a
// 2-bone IK leg per foot (feet come from the planted-foot gait in src/wildlife.ts, so they never slide and always stand on the terrain),
// a neck / head that looks around and grazes, ears that flick and a tail. Phones get fewer segments (a lighter LOD) and no far shadows.
import * as THREE from "three";
import type { Course } from "./course";
import { Path, SPECIES, Walker, WILD_HOLES, bodyPose, elkPath, elkSpotInView, footTargets, grizzlyPath, headYawTo, mooseSpot, type Species, type SpeciesSpec, type WP, type WP3 } from "./wildlife";

type RGB = [number, number, number];
const hex = (h: string): RGB => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
function rng(seed: number): () => number { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** a loft station: x along the part's axis, centre height y, half heights above / below the centre, half width; top / belly colours */
export interface Station { x: number; y: number; ht: number; hb: number; w: number; c: RGB; cb?: RGB }
/** elliptical rings along +X, closed at both ends, uv = (along, around), vertex colours blended top -> belly */
export function loft(st: Station[], seg: number, rough = 0, seed = 1): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [];
  const r = rng(seed), x0 = st[0]!.x, x1 = st[st.length - 1]!.x;
  const jit = st.map(() => Array.from({ length: seg }, () => 1 + (r() - 0.5) * rough));
  st.forEach((s, i) => {
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), j = jit[i]![k % seg]!;
      const h = (ca > 0 ? s.ht : s.hb) * j;
      pos.push(s.x, s.y + h * ca, s.w * sa * j);
      const b = s.cb ?? s.c, t = THREE.MathUtils.smoothstep(-ca, -0.35, 0.55);
      col.push(s.c[0] + (b[0] - s.c[0]) * t, s.c[1] + (b[1] - s.c[1]) * t, s.c[2] + (b[2] - s.c[2]) * t);
      uv.push((s.x - x0) / Math.max(1e-6, x1 - x0), k / seg);
    }
  });
  for (let i = 0; i < st.length - 1; i++) for (let k = 0; k < seg; k++) {
    const a = i * (seg + 1) + k, b = a + seg + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  // end caps (fans to the ring centres)
  for (const [i, flip] of [[0, true], [st.length - 1, false]] as const) {
    const s = st[i]!, c = pos.length / 3; pos.push(s.x + (flip ? -0.002 : 0.002), s.y, 0); col.push(...s.c); uv.push(flip ? 0 : 1, 0.5);
    for (let k = 0; k < seg; k++) { const a = i * (seg + 1) + k; if (flip) idx.push(c, a + 1, a); else idx.push(c, a, a + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** a tapered tube along a curve (antler beams / tines) */
function taperTube(curve: THREE.Curve<THREE.Vector3>, r0: number, r1: number, n: number, radial: number): THREE.BufferGeometry {
  const fr = curve.computeFrenetFrames(n, false), pos: number[] = [], idx: number[] = [], uv: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = curve.getPointAt(t), N = fr.normals[i]!, B = fr.binormals[i]!, rr = r0 + (r1 - r0) * Math.pow(t, 0.8);
    for (let k = 0; k <= radial; k++) { const a = (k / radial) * Math.PI * 2; pos.push(p.x + (N.x * Math.cos(a) + B.x * Math.sin(a)) * rr, p.y + (N.y * Math.cos(a) + B.y * Math.sin(a)) * rr, p.z + (N.z * Math.cos(a) + B.z * Math.sin(a)) * rr); uv.push(t, k / radial); }
  }
  for (let i = 0; i < n; i++) for (let k = 0; k < radial; k++) { const a = i * (radial + 1) + k, b = a + radial + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const tip = curve.getPointAt(1), c = pos.length / 3; pos.push(tip.x, tip.y, tip.z); uv.push(1, 0.5);
  for (let k = 0; k < radial; k++) { const a = n * (radial + 1) + k; idx.push(a, c, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

let furTex: THREE.CanvasTexture | null = null;
/** short overlapping hair strokes (near white, so the vertex colours carry the pelage), also used as a bump map */
function fur(): THREE.CanvasTexture {
  if (furTex) return furTex;
  const cv = document.createElement("canvas"); cv.width = cv.height = 256;
  const x = cv.getContext("2d")!, r = rng(41);
  x.fillStyle = "#d8d8d8"; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5200; i++) {
    const px = r() * 256, py = r() * 256, len = 4 + r() * 9, a = Math.PI / 2 + (r() - 0.5) * 0.7, g = Math.round(150 + r() * 105);
    x.strokeStyle = "rgba(" + g + "," + g + "," + g + "," + (0.35 + r() * 0.5) + ")"; x.lineWidth = 0.7 + r() * 1.1;
    x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len); x.stroke();
  }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.userData.shared = true;
  furTex = t; return t;
}
function furMat(repeat: [number, number], rough = 0.92): THREE.MeshStandardMaterial {
  const t = fur().clone(); t.repeat.set(repeat[0], repeat[1]); t.needsUpdate = true; t.userData.shared = false;
  return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.6, vertexColors: true, roughness: rough, metalness: 0 });
}

interface Leg { hip: THREE.Group; upper: THREE.Group; knee: THREE.Group; foot: THREE.Group; L1: number; L2: number; bend: 1 | -1; front: boolean; side: number; fwd: number }

export class AnimalModel {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly neck = new THREE.Group();
  readonly head = new THREE.Group();
  readonly legs: Leg[] = [];
  readonly ears: THREE.Group[] = [];
  readonly tail = new THREE.Group();
  readonly spec: SpeciesSpec;
  /** neck base pitch (rad, up from the body axis) when the head is up, and when grazing */
  private neckUp: number; private neckDown: number; private headUp: number; private headDown: number;
  private earFlick = 0; private earT = 3; private tailT = 5; private tailFlick = 0; private rnd: () => number;
  constructor(readonly species: Species, low = false, seed = 1) {
    this.spec = SPECIES[species];
    this.rnd = rng(seed * 97 + 5);
    const seg = low ? 10 : 18, lseg = low ? 7 : 11;
    this.root.add(this.body);
    this.body.add(this.neck); this.neck.add(this.head);
    const sp = this.spec;
    const B = species === "grizzly" ? buildGrizzly(seg) : species === "moose" ? buildMoose(seg, low) : buildElk(seg, low);
    this.body.add(B.torso);
    this.neck.position.copy(B.neckAt); this.neck.add(B.neckMesh);
    this.head.position.set(B.neckLen, 0, 0); this.head.add(B.headMesh);
    for (const e of B.ears) { this.head.add(e); this.ears.push(e); }
    this.tail.position.copy(B.tailAt); this.tail.add(B.tailMesh); this.body.add(this.tail);
    this.neckUp = B.neckUp; this.neckDown = B.neckDown; this.headUp = B.headUp; this.headDown = B.headDown;
    for (const lg of sp.legs) {
      const [L1, L2] = lg.front ? sp.front : sp.hind;
      const hip = new THREE.Group(), upper = new THREE.Group(), knee = new THREE.Group(), foot = new THREE.Group();
      hip.position.set(lg.fwd, lg.front ? sp.shoulderH : sp.hipH, lg.side);
      hip.add(upper); upper.add(knee); knee.position.set(0, -L1, 0); knee.add(foot); foot.position.set(0, -L2, 0);
      const leg = B.leg(lg.front, L1, L2, lseg);
      upper.add(leg.upper); knee.add(leg.lower); foot.add(leg.foot);
      this.body.add(hip);
      this.legs.push({ hip, upper, knee, foot, L1, L2, bend: B.bend(lg.front), front: lg.front, side: lg.side, fwd: lg.fwd });
    }
    this.root.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) { me.castShadow = true; me.receiveShadow = true; } });
  }
  private v = new THREE.Vector3();
  /**
   * body: ground point under the body (between the feet), heading (atan2 z, x) and pitch; feet: world foot targets (same order as the spec legs);
   * look: head yaw relative to the body; down: 0 head up .. 1 grazing; t: clock (s) for breathing, ears, tail
   */
  pose(body: { x: number; y: number; z: number; yaw: number; pitch: number }, feet: WP3[], look: number, down: number, t: number, dt: number, speed = 0): void {
    const sp = this.spec;
    // walking: the body rises and falls a touch twice a stride and rolls over the stance legs
    const bob = speed > 0.05 ? Math.sin((t * speed / sp.stride) * Math.PI * 4) * 0.012 * Math.min(1, speed) : 0;
    this.root.position.set(body.x, body.y + bob, body.z);
    this.root.rotation.set(0, -body.yaw, 0);
    this.body.rotation.set(0, 0, body.pitch);
    const breath = 1 + Math.sin(t * 1.6) * 0.008; this.body.children[0]!.scale.set(1, breath, breath);
    // weight shift when standing (the moose), a gentle roll when walking
    this.body.rotation.x = speed > 0.05 ? Math.sin((t * speed / sp.stride) * Math.PI * 2) * 0.025 : Math.sin(t * 0.21) * 0.018;
    // neck / head: look + graze
    const d = THREE.MathUtils.smoothstep(down, 0, 1);
    this.neck.rotation.set(0, -look * 0.55, THREE.MathUtils.lerp(this.neckUp, this.neckDown, d) - body.pitch * 0.6 + Math.sin(t * 0.9) * 0.01);
    this.head.rotation.set(0, -look * 0.45, THREE.MathUtils.lerp(this.headUp, this.headDown, d) + (down > 0.8 ? Math.sin(t * 5.3) * 0.05 * (down - 0.8) * 5 : 0));
    // ear flicks: every few seconds one ear snaps back and returns
    this.earT -= dt; if (this.earT < 0) { this.earT = 2.5 + this.rnd() * 5; this.earFlick = 1; }
    this.earFlick = Math.max(0, this.earFlick - dt * 4);
    this.ears.forEach((e, i) => { const base = e.userData.base as number; e.rotation.z = base + (i === (Math.floor(t / 7) % 2) ? Math.sin(this.earFlick * Math.PI) * 0.6 : 0); e.rotation.x = (e.userData.splay as number) + Math.sin(t * 0.7 + i) * 0.05; });
    this.tailT -= dt; if (this.tailT < 0) { this.tailT = 3 + this.rnd() * 6; this.tailFlick = 1; }
    this.tailFlick = Math.max(0, this.tailFlick - dt * 2.5);
    this.tail.rotation.set(Math.sin(this.tailFlick * Math.PI * 3) * 0.35, 0, -0.15 + Math.sin(t * 1.3) * 0.04);
    // legs: 2-bone IK onto the planted feet
    this.root.updateMatrixWorld(true);
    this.legs.forEach((lg, i) => {
      const f = feet[i]; if (!f) return;
      this.v.set(f.x, f.y, f.z); this.body.worldToLocal(this.v);
      const dx = this.v.x - lg.hip.position.x, dy = this.v.y - lg.hip.position.y, dz = this.v.z - lg.hip.position.z;
      const ab = -Math.atan2(dz, -dy); lg.hip.rotation.set(ab, 0, 0);
      const h = Math.hypot(dy, dz), D = THREE.MathUtils.clamp(Math.hypot(dx, h), Math.abs(lg.L1 - lg.L2) + 0.01, (lg.L1 + lg.L2) * 0.999);
      const tt = Math.atan2(dx, h);
      const a = Math.acos(THREE.MathUtils.clamp((lg.L1 * lg.L1 + D * D - lg.L2 * lg.L2) / (2 * lg.L1 * D), -1, 1));
      const b = Math.acos(THREE.MathUtils.clamp((lg.L2 * lg.L2 + D * D - lg.L1 * lg.L1) / (2 * lg.L2 * D), -1, 1));
      const t1 = tt + lg.bend * a, t2 = tt - lg.bend * b;
      lg.upper.rotation.set(0, 0, t1);
      lg.knee.rotation.set(0, 0, t2 - t1);
      lg.foot.rotation.set(0, 0, -t2 - body.pitch); // the hoof / paw stays level on the ground
    });
  }
}

interface Built {
  torso: THREE.Object3D; neckAt: THREE.Vector3; neckMesh: THREE.Object3D; neckLen: number; headMesh: THREE.Object3D; ears: THREE.Group[];
  tailAt: THREE.Vector3; tailMesh: THREE.Object3D; neckUp: number; neckDown: number; headUp: number; headDown: number;
  leg(front: boolean, L1: number, L2: number, seg: number): { upper: THREE.Object3D; lower: THREE.Object3D; foot: THREE.Object3D };
  bend(front: boolean): 1 | -1;
}
const M = (g: THREE.BufferGeometry, m: THREE.Material) => new THREE.Mesh(g, m);
/** a leg bone: loft along -Y from the pivot */
function bone(st: Station[], seg: number, mat: THREE.Material): THREE.Mesh { const g = loft(st, seg); g.rotateZ(-Math.PI / 2); return M(g, mat); }
function ear(len: number, wid: number, mat: THREE.Material, base: number, splay: number, pos: THREE.Vector3, round = false): THREE.Group {
  const gr = new THREE.Group(); gr.position.copy(pos);
  const sh = new THREE.Shape(); sh.moveTo(0, -wid / 2);
  if (round) sh.absarc(len * 0.5, 0, Math.max(len, wid) * 0.5, -Math.PI / 2, Math.PI / 2, false); else sh.quadraticCurveTo(len * 0.7, -wid * 0.55, len, 0);
  if (!round) sh.quadraticCurveTo(len * 0.7, wid * 0.55, 0, wid / 2); else sh.lineTo(0, wid / 2);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1, curveSegments: 6 });
  g.translate(0, 0, -0.006); g.rotateX(Math.PI / 2); g.rotateZ(Math.PI / 2); // length along +Y
  const mesh = M(g, mat); gr.add(mesh); gr.userData.base = base; gr.userData.splay = splay; return gr;
}
function eye(r: number, pos: THREE.Vector3): THREE.Mesh { const me = M(new THREE.SphereGeometry(r, 8, 6), new THREE.MeshStandardMaterial({ color: "#0c0907", roughness: 0.12, metalness: 0 })); me.position.copy(pos); return me; }

// ---------------- grizzly ----------------
function buildGrizzly(seg: number): Built {
  const coat = furMat([5, 3], 0.95), dark = hex("#24180f"), mid = hex("#4a321e"), tip = hex("#8a7050"), belly = hex("#2a1c12"), face = hex("#5c432c");
  // the shoulder hump, deep chest, round rump; grizzled (lighter) along the back and hump
  const torso = M(loft([
    { x: -0.95, y: 0.78, ht: 0.03, hb: 0.03, w: 0.03, c: mid },
    { x: -0.9, y: 0.78, ht: 0.22, hb: 0.25, w: 0.22, c: mid, cb: belly },
    { x: -0.75, y: 0.79, ht: 0.33, hb: 0.33, w: 0.32, c: tip, cb: belly },
    { x: -0.45, y: 0.8, ht: 0.36, hb: 0.36, w: 0.37, c: mid, cb: belly },
    { x: -0.1, y: 0.79, ht: 0.35, hb: 0.37, w: 0.38, c: mid, cb: belly },
    { x: 0.25, y: 0.84, ht: 0.38, hb: 0.38, w: 0.37, c: tip, cb: belly },
    { x: 0.45, y: 0.93, ht: 0.48, hb: 0.36, w: 0.34, c: tip, cb: dark },
    { x: 0.65, y: 0.9, ht: 0.34, hb: 0.32, w: 0.28, c: mid, cb: dark },
    { x: 0.8, y: 0.86, ht: 0.2, hb: 0.22, w: 0.2, c: mid, cb: dark },
  ], seg, 0.05, 3), coat);
  const neckMesh = M(loft([
    { x: -0.05, y: 0, ht: 0.24, hb: 0.27, w: 0.24, c: mid, cb: dark },
    { x: 0.2, y: -0.02, ht: 0.22, hb: 0.24, w: 0.22, c: tip, cb: dark },
    { x: 0.42, y: -0.03, ht: 0.18, hb: 0.19, w: 0.18, c: mid, cb: dark },
  ], seg, 0.05, 4), coat);
  const head = new THREE.Group();
  head.add(M(loft([
    { x: -0.06, y: 0, ht: 0.16, hb: 0.15, w: 0.17, c: mid, cb: dark },
    { x: 0.06, y: 0.02, ht: 0.17, hb: 0.14, w: 0.18, c: face, cb: dark },
    { x: 0.16, y: 0.0, ht: 0.12, hb: 0.12, w: 0.14, c: face, cb: dark },
    { x: 0.27, y: -0.03, ht: 0.075, hb: 0.08, w: 0.085, c: face, cb: dark },
    { x: 0.36, y: -0.04, ht: 0.06, hb: 0.06, w: 0.065, c: hex("#4a3322") },
    { x: 0.38, y: -0.04, ht: 0.02, hb: 0.02, w: 0.02, c: hex("#1a1411") },
  ], seg, 0.04, 5), coat));
  const nose = M(new THREE.SphereGeometry(0.04, 8, 6), new THREE.MeshStandardMaterial({ color: "#151110", roughness: 0.3 })); nose.position.set(0.37, -0.02, 0); nose.scale.set(0.8, 0.8, 1.2); head.add(nose);
  head.add(eye(0.016, new THREE.Vector3(0.17, 0.07, 0.085)), eye(0.016, new THREE.Vector3(0.17, 0.07, -0.085)));
  const earMat = new THREE.MeshStandardMaterial({ color: "#4b3421", roughness: 0.95 });
  const ears = [ear(0.08, 0.09, earMat, 0.2, 0.35, new THREE.Vector3(0.0, 0.15, 0.11), true), ear(0.08, 0.09, earMat, 0.2, -0.35, new THREE.Vector3(0.0, 0.15, -0.11), true)];
  const claw = new THREE.MeshStandardMaterial({ color: "#cfc2a6", roughness: 0.5 });
  return {
    torso, neckAt: new THREE.Vector3(0.7, 0.92, 0), neckMesh, neckLen: 0.42, headMesh: head, ears,
    tailAt: new THREE.Vector3(-0.92, 0.85, 0), tailMesh: M(loft([{ x: -0.1, y: 0, ht: 0.05, hb: 0.05, w: 0.05, c: mid }, { x: 0, y: 0, ht: 0.06, hb: 0.06, w: 0.06, c: mid }, { x: 0.04, y: 0, ht: 0.02, hb: 0.02, w: 0.02, c: mid }], 6), coat),
    neckUp: -0.18, neckDown: -0.95, headUp: -0.05, headDown: -0.45,
    bend: (front) => (front ? -1 : 1),
    leg(front, L1, L2, s) {
      const top = front ? 0.16 : 0.18;
      const upper = bone([{ x: -0.34, y: 0, ht: top * 0.6, hb: top * 0.6, w: top * 0.5, c: mid }, { x: -0.12, y: 0, ht: top, hb: top, w: top * 0.7, c: mid }, { x: L1 * 0.5, y: 0, ht: top * 0.85, hb: top * 0.85, w: top * 0.7, c: dark }, { x: L1 + 0.04, y: 0, ht: 0.11, hb: 0.11, w: 0.1, c: dark }], s, coat);
      const lower = bone([{ x: -0.03, y: 0, ht: 0.11, hb: 0.11, w: 0.1, c: dark }, { x: L2 * 0.6, y: 0, ht: 0.1, hb: 0.1, w: 0.09, c: dark }, { x: L2, y: 0, ht: 0.1, hb: 0.1, w: 0.095, c: dark }], s, coat);
      const foot = new THREE.Group();
      const paw = M(loft([{ x: -0.1, y: 0.04, ht: 0.05, hb: 0.04, w: 0.09, c: dark }, { x: 0.02, y: 0.05, ht: 0.06, hb: 0.05, w: 0.1, c: dark }, { x: 0.14, y: 0.035, ht: 0.035, hb: 0.035, w: 0.09, c: dark }, { x: 0.17, y: 0.03, ht: 0.01, hb: 0.01, w: 0.04, c: dark }], s, 0, 7), coat);
      paw.position.y = -0.005; foot.add(paw);
      if (front) for (let k = -2; k <= 2; k++) { const c = M(new THREE.ConeGeometry(0.012, 0.075, 5), claw); c.rotation.z = -Math.PI / 2 - 0.5; c.position.set(0.18, 0.02, k * 0.032); foot.add(c); }
      return { upper, lower, foot };
    },
  };
}

// ---------------- bull moose ----------------
function palm(side: 1 | -1, mat: THREE.Material, low: boolean): THREE.Group {
  const g = new THREE.Group();
  // the palm: a broad cupped blade with a row of points along its outer edge (spread ~0.65 m each side)
  const sh = new THREE.Shape(); sh.moveTo(0, -0.05); sh.lineTo(0.18, -0.07);
  const pts = low ? 5 : 8;
  sh.quadraticCurveTo(0.42, -0.14, 0.6, -0.06);
  for (let k = 0; k <= pts; k++) { const t = k / pts, a = -0.2 + t * 1.9, R = 0.6 + 0.05 * Math.sin(t * 3); const bx = Math.cos(a) * R * 0.9 + 0.1, by = Math.sin(a) * R * 0.55 + 0.05; const tipL = 0.09 + 0.05 * Math.sin(k * 1.7); sh.lineTo(bx - Math.cos(a) * 0.03, by - Math.sin(a) * 0.03); sh.lineTo(bx + Math.cos(a) * tipL, by + Math.sin(a) * tipL); sh.lineTo(bx + Math.cos(a + 0.12) * 0.0, by + Math.sin(a + 0.12) * 0.0); }
  sh.quadraticCurveTo(0.12, 0.28, 0.0, 0.05); sh.lineTo(0, -0.05);
  const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: low ? 1 : 2, curveSegments: low ? 4 : 8 });
  geo.translate(0, 0, -0.015);
  const mesh = M(geo, mat); g.add(mesh);
  // the beam out of the skull
  const beam = M(taperTube(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.17, 0, 0), new THREE.Vector3(-0.08, 0.02, 0), new THREE.Vector3(0.02, 0, 0)]), 0.045, 0.04, 6, low ? 6 : 9), mat); g.add(beam);
  // orientation: blade out to the side, tipped up ~35 deg, cupped (facing up / forward)
  g.rotation.order = "YXZ";
  g.rotation.set(-1.25 * side, side === 1 ? -Math.PI / 2 : Math.PI / 2, 0.35);
  g.scale.set(1, 1, side);
  return g;
}
function buildMoose(seg: number, low: boolean): Built {
  const coat = furMat([6, 3], 0.9), blk = hex("#241811"), brn = hex("#3a281b"), hump = hex("#4a3424"), legc = hex("#8f8068"), legd = hex("#5c5142"), muz = hex("#4d3a2b");
  // high withers, sloping back, short body for the long legs
  const torso = M(loft([
    { x: -1.05, y: 1.5, ht: 0.03, hb: 0.03, w: 0.03, c: brn },
    { x: -1.0, y: 1.5, ht: 0.22, hb: 0.25, w: 0.2, c: brn, cb: blk },
    { x: -0.85, y: 1.52, ht: 0.32, hb: 0.36, w: 0.3, c: brn, cb: blk },
    { x: -0.5, y: 1.55, ht: 0.34, hb: 0.38, w: 0.34, c: brn, cb: blk },
    { x: -0.1, y: 1.6, ht: 0.36, hb: 0.42, w: 0.36, c: brn, cb: blk },
    { x: 0.35, y: 1.68, ht: 0.42, hb: 0.44, w: 0.35, c: hump, cb: blk },
    { x: 0.7, y: 1.72, ht: 0.46, hb: 0.4, w: 0.31, c: hump, cb: blk },
    { x: 0.92, y: 1.7, ht: 0.36, hb: 0.36, w: 0.25, c: brn, cb: blk },
    { x: 1.05, y: 1.66, ht: 0.2, hb: 0.24, w: 0.17, c: brn, cb: blk },
  ], seg, 0.04, 11), coat);
  const neckMesh = M(loft([
    { x: -0.08, y: 0, ht: 0.3, hb: 0.36, w: 0.22, c: hump, cb: blk },
    { x: 0.25, y: -0.02, ht: 0.25, hb: 0.3, w: 0.18, c: brn, cb: blk },
    { x: 0.55, y: -0.04, ht: 0.18, hb: 0.2, w: 0.15, c: brn, cb: blk },
  ], seg, 0.04, 12), coat);
  const head = new THREE.Group();
  // the long head with the overhanging, bulbous muzzle
  head.add(M(loft([
    { x: -0.08, y: 0.02, ht: 0.14, hb: 0.16, w: 0.13, c: brn, cb: blk },
    { x: 0.08, y: 0.02, ht: 0.15, hb: 0.15, w: 0.13, c: brn, cb: blk },
    { x: 0.28, y: -0.03, ht: 0.12, hb: 0.13, w: 0.1, c: muz, cb: blk },
    { x: 0.45, y: -0.07, ht: 0.12, hb: 0.13, w: 0.1, c: muz, cb: blk },
    { x: 0.58, y: -0.1, ht: 0.13, hb: 0.13, w: 0.115, c: muz, cb: blk },
    { x: 0.66, y: -0.13, ht: 0.1, hb: 0.1, w: 0.1, c: blk },
    { x: 0.69, y: -0.15, ht: 0.03, hb: 0.03, w: 0.04, c: blk },
  ], seg, 0.03, 13), coat));
  head.add(eye(0.018, new THREE.Vector3(0.12, 0.08, 0.115)), eye(0.018, new THREE.Vector3(0.12, 0.08, -0.115)));
  // the bell (dewlap) under the throat
  const bell = M(loft([{ x: 0, y: 0, ht: 0.03, hb: 0.03, w: 0.03, c: blk }, { x: 0.12, y: 0, ht: 0.05, hb: 0.05, w: 0.035, c: blk }, { x: 0.28, y: 0, ht: 0.04, hb: 0.04, w: 0.03, c: blk }, { x: 0.32, y: 0, ht: 0.01, hb: 0.01, w: 0.01, c: blk }], 8), coat);
  bell.rotation.z = -Math.PI / 2 - 0.15; bell.position.set(0.02, -0.13, 0); head.add(bell);
  const ant = new THREE.MeshStandardMaterial({ color: "#c8b08a", roughness: 0.7, metalness: 0, map: fur(), bumpMap: fur(), bumpScale: 0.3 });
  const pL = palm(1, ant, low), pR = palm(-1, ant, low); pL.position.set(0.0, 0.14, 0.1); pR.position.set(0.0, 0.14, -0.1); head.add(pL, pR);
  const earMat = new THREE.MeshStandardMaterial({ color: "#3a291c", roughness: 0.95, side: THREE.DoubleSide });
  const ears = [ear(0.22, 0.1, earMat, 0.5, 0.9, new THREE.Vector3(-0.06, 0.12, 0.1)), ear(0.22, 0.1, earMat, 0.5, -0.9, new THREE.Vector3(-0.06, 0.12, -0.1))];
  const hoof = new THREE.MeshStandardMaterial({ color: "#1e1a17", roughness: 0.55 });
  return {
    torso, neckAt: new THREE.Vector3(0.95, 1.78, 0), neckMesh, neckLen: 0.58, headMesh: head, ears,
    tailAt: new THREE.Vector3(-1.02, 1.6, 0), tailMesh: M(loft([{ x: -0.12, y: 0, ht: 0.04, hb: 0.04, w: 0.04, c: brn }, { x: 0, y: 0, ht: 0.05, hb: 0.05, w: 0.05, c: brn }, { x: 0.03, y: 0, ht: 0.01, hb: 0.01, w: 0.01, c: brn }], 6), coat),
    neckUp: 0.3, neckDown: -0.85, headUp: -0.95, headDown: -0.55,
    bend: (front) => (front ? 1 : -1),
    leg(front, L1, L2, s) {
      const top = front ? 0.19 : 0.22;
      const upper = bone([{ x: -0.2, y: 0, ht: top, hb: top, w: top * 0.8, c: brn }, { x: L1 * 0.45, y: front ? 0 : -0.04, ht: top * 0.75, hb: top * 0.75, w: top * 0.55, c: brn }, { x: L1 * 0.85, y: 0, ht: 0.07, hb: 0.07, w: 0.06, c: legd }, { x: L1 + 0.03, y: 0, ht: 0.065, hb: 0.065, w: 0.055, c: legd }], s, coat);
      const lower = bone([{ x: -0.03, y: 0, ht: 0.065, hb: 0.065, w: 0.055, c: legc }, { x: L2 * 0.5, y: 0, ht: 0.045, hb: 0.045, w: 0.042, c: legc }, { x: L2 * 0.85, y: 0, ht: 0.055, hb: 0.055, w: 0.05, c: legc }, { x: L2, y: 0, ht: 0.05, hb: 0.05, w: 0.05, c: legd }], s, coat);
      const foot = new THREE.Group();
      for (const z of [-0.028, 0.028]) { const h = M(new THREE.CylinderGeometry(0.03, 0.045, 0.09, 7), hoof); h.position.set(0.025, 0.045, z); h.scale.set(1.3, 1, 0.9); foot.add(h); }
      return { upper, lower, foot };
    },
  };
}

// ---------------- bull elk ----------------
function elkAntler(side: 1 | -1, mat: THREE.Material, tipMat: THREE.Material, low: boolean): THREE.Group {
  const g = new THREE.Group(), radial = low ? 5 : 8, n = low ? 8 : 14;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z * side);
  // main beam: up and back over the shoulders, then curving in at the top (~1.2 m)
  const beam = new THREE.CatmullRomCurve3([V(0, 0, 0.06), V(-0.08, 0.3, 0.18), V(-0.3, 0.7, 0.3), V(-0.55, 1.0, 0.26), V(-0.7, 1.18, 0.12)]);
  g.add(M(taperTube(beam, 0.04, 0.016, n, radial), mat));
  // brow, bez, trez, dagger (royal), then the fork at the top: forward-and-up tines off the beam
  const tines: [number, number, number, number][] = [[0.06, 0.42, 0.25, 0.2], [0.13, 0.36, 0.3, 0.15], [0.33, 0.33, 0.55, 0.1], [0.55, 0.44, 0.75, 0.05], [0.78, 0.3, 0.6, -0.05]];
  for (const [u, len, up, out] of tines) {
    const p = beam.getPointAt(u), tg = beam.getTangentAt(u);
    const d = new THREE.Vector3(0.9, up, out * side).normalize();
    const c = new THREE.QuadraticBezierCurve3(p.clone(), p.clone().addScaledVector(d, len * 0.5).addScaledVector(tg, 0.04), p.clone().addScaledVector(d, len).add(new THREE.Vector3(0, len * 0.25, 0)));
    g.add(M(taperTube(c, 0.022, 0.008, low ? 4 : 7, radial - 1), u > 0.7 ? tipMat : mat));
  }
  return g;
}
function buildElk(seg: number, low: boolean): Built {
  const coat = furMat([5, 3], 0.92), tan = hex("#a47a4c"), tanL = hex("#b88d5b"), rump = hex("#dcc49a"), mane = hex("#4a2f1c"), dark = hex("#35241a"), belly = hex("#5a3e27"), face = hex("#6a4a30");
  const torso = M(loft([
    { x: -0.95, y: 1.2, ht: 0.03, hb: 0.03, w: 0.03, c: rump },
    { x: -0.9, y: 1.2, ht: 0.18, hb: 0.2, w: 0.17, c: rump, cb: rump },
    { x: -0.75, y: 1.21, ht: 0.26, hb: 0.28, w: 0.25, c: rump, cb: belly },
    { x: -0.55, y: 1.22, ht: 0.29, hb: 0.31, w: 0.28, c: tanL, cb: belly },
    { x: -0.1, y: 1.22, ht: 0.29, hb: 0.33, w: 0.29, c: tan, cb: belly },
    { x: 0.35, y: 1.25, ht: 0.31, hb: 0.35, w: 0.28, c: tan, cb: dark },
    { x: 0.65, y: 1.29, ht: 0.32, hb: 0.32, w: 0.24, c: mane, cb: dark },
    { x: 0.85, y: 1.3, ht: 0.24, hb: 0.26, w: 0.18, c: mane, cb: dark },
    { x: 0.95, y: 1.3, ht: 0.12, hb: 0.14, w: 0.1, c: mane },
  ], seg, 0.035, 21), coat);
  // the dark shaggy neck mane
  const neckMesh = M(loft([
    { x: -0.1, y: 0, ht: 0.22, hb: 0.27, w: 0.18, c: mane, cb: dark },
    { x: 0.25, y: -0.03, ht: 0.18, hb: 0.25, w: 0.15, c: mane, cb: dark },
    { x: 0.6, y: -0.02, ht: 0.13, hb: 0.15, w: 0.11, c: mane, cb: dark },
    { x: 0.8, y: 0, ht: 0.1, hb: 0.1, w: 0.09, c: mane },
  ], seg, 0.06, 22), coat);
  const head = new THREE.Group();
  head.add(M(loft([
    { x: -0.06, y: 0.02, ht: 0.1, hb: 0.11, w: 0.1, c: face, cb: dark },
    { x: 0.08, y: 0.02, ht: 0.11, hb: 0.1, w: 0.1, c: face, cb: dark },
    { x: 0.24, y: -0.03, ht: 0.075, hb: 0.08, w: 0.07, c: face, cb: dark },
    { x: 0.38, y: -0.07, ht: 0.06, hb: 0.065, w: 0.06, c: face, cb: dark },
    { x: 0.45, y: -0.09, ht: 0.045, hb: 0.05, w: 0.05, c: dark },
    { x: 0.47, y: -0.1, ht: 0.015, hb: 0.015, w: 0.02, c: dark },
  ], seg, 0.02, 23), coat));
  head.add(eye(0.016, new THREE.Vector3(0.1, 0.06, 0.085)), eye(0.016, new THREE.Vector3(0.1, 0.06, -0.085)));
  const ant = new THREE.MeshStandardMaterial({ color: "#6e5640", roughness: 0.65, metalness: 0, map: fur(), bumpMap: fur(), bumpScale: 0.4 });
  const tip = new THREE.MeshStandardMaterial({ color: "#d6c8ad", roughness: 0.5, metalness: 0 });
  const aL = elkAntler(1, ant, tip, low), aR = elkAntler(-1, ant, tip, low); aL.position.set(0.02, 0.1, 0); aR.position.set(0.02, 0.1, 0); head.add(aL, aR);
  const earMat = new THREE.MeshStandardMaterial({ color: "#7a5a3c", roughness: 0.95, side: THREE.DoubleSide });
  const ears = [ear(0.17, 0.08, earMat, 0.4, 0.75, new THREE.Vector3(-0.05, 0.09, 0.075)), ear(0.17, 0.08, earMat, 0.4, -0.75, new THREE.Vector3(-0.05, 0.09, -0.075))];
  const hoof = new THREE.MeshStandardMaterial({ color: "#1d1915", roughness: 0.55 });
  return {
    torso, neckAt: new THREE.Vector3(0.82, 1.36, 0), neckMesh, neckLen: 0.78, headMesh: head, ears,
    tailAt: new THREE.Vector3(-0.92, 1.3, 0), tailMesh: M(loft([{ x: -0.1, y: 0, ht: 0.035, hb: 0.035, w: 0.035, c: rump }, { x: 0, y: 0, ht: 0.04, hb: 0.04, w: 0.04, c: rump }, { x: 0.02, y: 0, ht: 0.01, hb: 0.01, w: 0.01, c: rump }], 6), coat),
    neckUp: 0.75, neckDown: -1.2, headUp: -1.25, headDown: -0.35,
    bend: (front) => (front ? 1 : -1),
    leg(front, L1, L2, s) {
      const top = front ? 0.15 : 0.18, upc = front ? dark : tan;
      const upper = bone([{ x: -0.18, y: 0, ht: top, hb: top, w: top * 0.8, c: upc }, { x: L1 * 0.45, y: 0, ht: top * 0.7, hb: top * 0.7, w: top * 0.5, c: upc }, { x: L1 * 0.85, y: 0, ht: 0.055, hb: 0.055, w: 0.045, c: dark }, { x: L1 + 0.03, y: 0, ht: 0.05, hb: 0.05, w: 0.045, c: dark }], s, coat);
      const lower = bone([{ x: -0.03, y: 0, ht: 0.05, hb: 0.05, w: 0.045, c: dark }, { x: L2 * 0.5, y: 0, ht: 0.036, hb: 0.036, w: 0.033, c: dark }, { x: L2 * 0.85, y: 0, ht: 0.045, hb: 0.045, w: 0.04, c: dark }, { x: L2, y: 0, ht: 0.04, hb: 0.04, w: 0.04, c: dark }], s, coat);
      const foot = new THREE.Group();
      for (const z of [-0.022, 0.022]) { const h = M(new THREE.CylinderGeometry(0.024, 0.036, 0.075, 7), hoof); h.position.set(0.02, 0.037, z); h.scale.set(1.3, 1, 0.9); foot.add(h); }
      return { upper, lower, foot };
    },
  };
}

// ---------------- the hole's wildlife (one per wildlife hole) ----------------

interface Actor { model: AnimalModel; species: Species; path: Path; walker: Walker | null; look: number; lookT: number; glance: number }
export class Wildlife {
  readonly group = new THREE.Group();
  readonly actors: Actor[] = [];
  /** QA: false freezes the animals in place (their pose still updates) */
  run = true;
  private t = 0;
  constructor(private readonly course: Course, private readonly low: boolean, aspect: number) {
    const h = course.data.hole, ground = (x: number, z: number) => course.heightAt(x, z);
    void ground;
    if (h === WILD_HOLES.grizzly) {
      const path = grizzlyPath();
      this.add("grizzly", path, new Walker(path, SPECIES.grizzly, { keepAway: 16, walk: [14, 30], graze: [5, 11], seed: 15 }, 6));
    } else if (h === WILD_HOLES.elk) {
      const path = elkPath(course);
      this.add("elk", path, new Walker(path, SPECIES.elk, { keepAway: 7, walk: [7, 16], graze: [6, 14], seed: 11 }, 0));
    } else if (h === WILD_HOLES.moose) {
      this.placeMoose(aspect);
    }
  }
  private add(species: Species, path: Path, walker: Walker | null): Actor {
    const model = new AnimalModel(species, this.low, this.actors.length + 1);
    this.group.add(model.root);
    const a: Actor = { model, species, path, walker, look: 0, lookT: 0, glance: 9 };
    this.actors.push(a); return a;
  }
  /** hole 17: stand the moose where the address camera of this screen shape shows it in the right third */
  placeMoose(aspect: number): void {
    const m = mooseSpot(this.course, aspect); if (!m) return;
    const path = new Path([{ x: m.x - Math.cos(m.face) * 5, z: m.z - Math.sin(m.face) * 5 }, { x: m.x + Math.cos(m.face) * 5, z: m.z + Math.sin(m.face) * 5 }], false, 0);
    const old = this.actors.find((a) => a.species === "moose");
    if (old) { old.path = path; return; }
    this.add("moose", path, null);
  }
  get moose(): Actor | undefined { return this.actors.find((a) => a.species === "moose"); }
  update(dt: number, focus: WP | null, camera: THREE.Camera): void {
    this.t += dt;
    const ground = (x: number, z: number) => this.course.heightAt(x, z);
    for (const a of this.actors) {
      const s = a.walker ? a.walker.s : a.path.len / 2;
      if (a.walker && this.run) a.walker.update(dt, focus);
      const b = bodyPose(a.path, s, a.model.spec, ground);
      const cd = Math.hypot(b.x - camera.position.x, b.z - camera.position.z);
      a.model.root.visible = cd < (this.low ? 330 : 520);
      if (!a.model.root.visible) continue;
      const feet = footTargets(a.path, s, a.walker ? a.walker.rest : 1, a.model.spec, ground);
      // head: the moose follows the golfer (now and then a glance away and back); the walkers look a little toward the golfer when close
      if (a.species === "moose" && focus) {
        a.glance -= dt; let tgt = headYawTo(b, focus);
        if (a.glance < 0) { tgt += 0.9; if (a.glance < -2.6) a.glance = 10 + ((this.t * 7.13) % 8); }
        a.lookT = tgt;
      } else if (focus && a.walker) {
        const d = Math.hypot(focus.x - b.x, focus.z - b.z); a.lookT = d < 45 ? headYawTo(b, focus, 0.7) * 0.6 : 0;
      }
      a.look += (a.lookT - a.look) * Math.min(1, dt * 1.6);
      a.model.pose(b, feet, a.look, a.walker ? a.walker.headDown : 0, this.t, dt, a.walker ? a.walker.speed : 0);
    }
  }
  /** hole 11, a putt: if the elk is out of the shot (and the move would not be seen), it is already grazing in the putting camera's view */
  framePutt(cam: WP, dir: WP, halfH: number, focus: WP, camera: THREE.Camera): boolean {
    const a = this.actors.find((x) => x.species === "elk"); if (!a || !a.walker) return false;
    const inView = (p: WP) => { // in the outgoing view and close enough to be more than a speck
      if (Math.hypot(p.x - camera.position.x, p.z - camera.position.z) > 140) return false;
      camera.updateMatrixWorld(); const v = new THREE.Vector3(p.x, this.course.heightAt(p.x, p.z) + 1, p.z).project(camera); return v.z < 1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.15; };
    const cur = a.path.at(a.walker.s);
    // already in the new putting view? keep it
    const dx = cur.x - cam.x, dz = cur.z - cam.z, f = dx * dir.x + dz * dir.z, l = -dx * dir.z + dz * dir.x;
    if (f > 8 && Math.abs(l / f) < Math.tan(halfH) * 0.85) return false;
    const s = elkSpotInView(a.path, cam, dir, halfH, focus, 7), np = a.path.at(s);
    if (inView(cur) || inView(np)) return false; // never pop in front of the lens
    a.walker.s = s; a.walker.activity = "graze"; a.walker.timer = 6; a.walker.speed = 0; a.walker.rest = 1; a.walker.headDown = 1;
    return true;
  }
}
