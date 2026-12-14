/**
 * The 3rd-person golfer: a skinned GLB (see /workspace/stockfarm-golfers/CONTRACT.md) played with THREE.AnimationMixer.
 * Every golfer shares the MPFB game_engine skeleton and one clip set retargeted from CMU motion capture (subject 64):
 * Swing_Driver / Swing_Wood / Swing_Iron / Swing_Wedge / Putt / Idle, each with top + impact markers in the rig extras.
 * The backswing is scrubbed by the power meter, the downswing plays at the golfer's tempo and fires the impact event,
 * and the club (built here, mounted on hand_l) is calibrated from the GLB so the head meets the ball on the impact frame.
 * Character-local frame: +y up, the golfer faces +z (toward the ball), the target is +x (his left).
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import type { ClubId } from "./physics";

export type ClubCat = "driver" | "wood" | "iron" | "wedge" | "putter";
export const CLUB_CATS: readonly ClubCat[] = ["driver", "wood", "iron", "wedge", "putter"];
export function clubCategory(id: ClubId | string): ClubCat {
  if (id === "D") return "driver";
  if (id === "3W" || id === "5W") return "wood";
  if (id === "P") return "putter";
  if (id === "PW" || id === "SW" || id === "GW" || id === "LW") return "wedge";
  return "iron";
}
export const CLIP_FOR: Record<ClubCat, string> = { driver: "Swing_Driver", wood: "Swing_Wood", iron: "Swing_Iron", wedge: "Swing_Wedge", putter: "Putt" };

// ---------------- GLB metadata ----------------
export interface ClipMeta { duration: number; takeaway?: number; top?: number; impact?: number; finish?: number; club: ClubCat; loop?: string }
export type V3 = [number, number, number];
export interface ClubMeta { clip: string; gripPos: V3; gripQuat: [number, number, number, number]; shaft: number; gripToHead: number; ball: V3; lie: number }
export interface GolferMeta { id: string; name: string; version: number; fps: number; clips: Record<string, ClipMeta>; clubs: Record<ClubCat, ClubMeta> }

/** Tanner's calibration: used for timing until (or if) a GLB's own extras arrive */
export const DEFAULT_META: GolferMeta = {
  id: "tanner", name: "Tanner Marlatt", version: 1, fps: 60,
  clips: {
    Swing_Driver: { duration: 2.8, takeaway: 0.3333, top: 1.2167, impact: 1.801, finish: 2.6583, club: "driver" },
    Swing_Wood: { duration: 2.8, takeaway: 0.3333, top: 1.2167, impact: 1.801, finish: 2.6583, club: "wood" },
    Swing_Iron: { duration: 2.8, takeaway: 0.3333, top: 1.2167, impact: 1.7847, finish: 2.6583, club: "iron" },
    Swing_Wedge: { duration: 2.8, takeaway: 0.3333, top: 1.2167, impact: 1.7846, finish: 2.6583, club: "wedge" },
    Idle: { duration: 0.5167, club: "iron", loop: "pingpong" },
    Putt: { duration: 2.4167, takeaway: 0.3333, top: 0.9333, impact: 1.643, finish: 1.925, club: "putter" },
  },
  clubs: {
    driver: { clip: "Swing_Driver", gripPos: [-0.052, 0.7786, 0.2665], gripQuat: [-0.3581, 0.0133, 0.0346, 0.9329], shaft: 1.1094, gripToHead: 1.0344, ball: [0.0484, 0.0214, 1.0057], lie: 48 },
    wood: { clip: "Swing_Wood", gripPos: [-0.0535, 0.7697, 0.2615], gripQuat: [-0.3501, 0.0067, 0.0178, 0.9365], shaft: 1.0797, gripToHead: 1.0047, ball: [0.007, 0.0214, 0.9596], lie: 49 },
    iron: { clip: "Swing_Iron", gripPos: [-0.0548, 0.7534, 0.2407], gripQuat: [-0.2669, -0.0039, -0.0142, 0.9636], shaft: 0.94, gripToHead: 0.865, ball: [-0.0595, 0.0214, 0.7178], lie: 59 },
    wedge: { clip: "Swing_Wedge", gripPos: [-0.0554, 0.749, 0.232], gripQuat: [-0.2282, -0.0083, -0.0354, 0.9729], shaft: 0.9, gripToHead: 0.825, ball: [-0.095, 0.0214, 0.6285], lie: 63.6 },
    putter: { clip: "Putt", gripPos: [-0.0518, 0.7563, 0.218], gripQuat: [-0.1863, 0.0019, 0.0103, 0.9824], shaft: 0.875, gripToHead: 0.8, ball: [-0.0135, 0.0214, 0.5556], lie: 68.5 },
  },
};

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isVec = (v: unknown, n: number): boolean => Array.isArray(v) && v.length === n && v.every(isNum);
/** Validate the rig's extras.golfer (JSON string or object). Returns null when anything the game needs is missing. */
export function parseGolferMeta(raw: unknown): GolferMeta | null {
  let m: unknown = raw;
  if (typeof raw === "string") { try { m = JSON.parse(raw); } catch { return null; } }
  if (!m || typeof m !== "object") return null;
  const o = m as Partial<GolferMeta>;
  if (!o.clips || !o.clubs) return null;
  for (const cat of CLUB_CATS) {
    const c = o.clubs[cat] as ClubMeta | undefined;
    if (!c || !isVec(c.gripPos, 3) || !isVec(c.gripQuat, 4) || !isVec(c.ball, 3) || !isNum(c.gripToHead) || !isNum(c.lie)) return null;
    const clip = o.clips[CLIP_FOR[cat]];
    if (!clip || !isNum(clip.duration) || !isNum(clip.top) || !isNum(clip.impact) || !(clip.top! < clip.impact!) || !(clip.impact! <= clip.duration)) return null;
  }
  return { id: String(o.id ?? "golfer"), name: String(o.name ?? "Golfer"), version: Number(o.version ?? 1), fps: Number(o.fps ?? 60), clips: o.clips, clubs: o.clubs as Record<ClubCat, ClubMeta> };
}

// ---------------- swing timeline (pure: clip time + amplitude) ----------------
export type Phase = "address" | "backswing" | "downswing" | "follow" | "hold";
/** time/amp: the playing pose; the pose is the clip at `time` blended toward the address frame by (1 - amp).
 *  from*: the pose being faded out (weight `fade`) when the downswing takes over from a partial backswing. */
export interface Sample { time: number; amp: number; fromTime: number; fromAmp: number; fade: number }
export const TEMPO = { autoBack: 0.85, down: 0.3, crossfade: 0.12, releaseEase: 0.35 };
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => { const t = clamp01(x); return t * t * (3 - 2 * t); };

export class SwingTimeline {
  phase: Phase = "address";
  cat: ClubCat = "driver";
  meta: GolferMeta = DEFAULT_META;
  /** downswing speed multiplier (1 = 0.30 s top-to-impact for full swings) */
  tempo = 1;
  time = 0;
  amp = 1;
  backU = 0;
  power = 1;
  impactFired = false;
  private auto = false;
  private autoT = 0;
  private fromT = 0;
  private fromA = 1;
  private fade = 0;
  private rate = 1;
  private sinceImpact = 0;
  holdT = 0;
  setMeta(m: GolferMeta): void { this.meta = m; this.reset(); }
  setClub(cat: ClubCat): void { this.cat = cat; this.reset(); }
  reset(): void { this.phase = "address"; this.time = 0; this.amp = 1; this.fade = 0; this.backU = 0; this.auto = false; this.impactFired = false; this.holdT = 0; }
  clip(): ClipMeta { return this.meta.clips[CLIP_FOR[this.cat]] ?? DEFAULT_META.clips[CLIP_FOR[this.cat]]!; }
  events(): { take: number; top: number; imp: number; fin: number; dur: number } {
    const c = this.clip();
    return { take: c.takeaway ?? 0, top: c.top ?? c.duration * 0.4, imp: c.impact ?? c.duration * 0.6, fin: c.finish ?? c.duration * 0.9, dur: c.duration };
  }
  /** swing size for a power (the clip is blended toward address for soft shots and short putts) */
  ampFor(p: number): number { return this.cat === "putter" ? 0.22 + 0.78 * clamp01(p) : Math.min(1, 0.38 + 0.62 * clamp01(p) / 0.85); }
  /** seconds from the top to impact */
  downDur(): number {
    const e = this.events();
    return this.cat === "putter" ? (e.imp - e.top) * 0.85 : TEMPO.down / Math.max(0.5, this.tempo);
  }
  /** Backswing follows the power meter while it charges (u 0..1). */
  setBackswing(u: number): void {
    if (this.phase !== "address" && this.phase !== "backswing") return;
    const e = this.events();
    this.phase = "backswing"; this.auto = false;
    this.backU = clamp01(u);
    this.time = e.take + this.backU * (e.top - e.take); this.amp = 1;
  }
  /** Start down from wherever the backswing is (or play a full-tempo backswing first). Returns seconds until impact. */
  startDownswing(power = 1): number {
    this.power = Math.min(1, Math.max(0.05, power));
    this.impactFired = false;
    if (this.phase !== "backswing" || this.backU < 0.05) {
      this.phase = "backswing"; this.auto = true; this.autoT = 0; this.backU = 0;
      return TEMPO.autoBack + this.downDur();
    }
    this.beginDown();
    return this.downDur();
  }
  private beginDown(): void {
    const e = this.events();
    this.fromT = this.time; this.fromA = this.amp; this.fade = 1;
    this.phase = "downswing"; this.time = e.top; this.amp = this.ampFor(this.power);
    this.rate = (e.imp - e.top) / this.downDur();
  }
  /** Advance; true on the frame the club reaches the ball. */
  update(dt: number): boolean {
    const e = this.events();
    let hit = false;
    if (this.fade > 0) this.fade = Math.max(0, this.fade - dt / TEMPO.crossfade);
    if (this.phase === "backswing" && this.auto) {
      this.autoT += dt;
      const u = smooth(this.autoT / TEMPO.autoBack);
      this.time = e.take + u * (e.top - e.take);
      this.amp = 1 + (this.ampFor(this.power) - 1) * u;
      if (this.autoT >= TEMPO.autoBack) { this.auto = false; this.backU = 1; this.beginDown(); this.fade = 0; }
    } else if (this.phase === "downswing") {
      this.time += dt * this.rate;
      if (this.time >= e.imp) { this.phase = "follow"; this.sinceImpact = this.time - e.imp; hit = !this.impactFired; this.impactFired = true; }
    } else if (this.phase === "follow") {
      this.sinceImpact += dt;
      const r = 1 + (this.rate - 1) * Math.max(0, 1 - this.sinceImpact / TEMPO.releaseEase);
      this.time += dt * r;
      if (this.time >= e.dur) { this.time = e.dur; this.phase = "hold"; this.holdT = 0; }
    } else if (this.phase === "hold") this.holdT += dt;
    return hit;
  }
  get holdingFinish(): boolean { return this.phase === "hold"; }
  /** Freeze on a clip time (tools / screenshots): holds there until the next swing or club change. */
  freeze(time: number, amp = 1): void { this.phase = "hold"; this.time = Math.max(0, Math.min(this.events().dur, time)); this.amp = amp; this.fade = 0; this.holdT = 0; }
  sample(): Sample { return { time: this.time, amp: this.amp, fromTime: this.fromT, fromAmp: this.fromA, fade: this.fade }; }
}

/** Mixer weights for the three layers of one clip: [address frame, playing pose, fading pose]. Always sums to 1. */
export function layerWeights(s: Sample): [number, number, number] {
  const f = clamp01(s.fade), a = clamp01(s.amp), fa = clamp01(s.fromAmp);
  return [(1 - f) * (1 - a) + f * (1 - fa), (1 - f) * a, f * fa];
}

// ---------------- camera ----------------
export const VIEW_YAW_MAX = THREE.MathUtils.degToRad(8);
/** View direction for the in-flight camera: the target line (unit xz), pitched up/down to follow the ball, with the yaw toward an
 *  off-line ball eased in and clamped to +-VIEW_YAW_MAX so the view stays straight on. */
export function straightOnDir(cam: { x: number; y: number; z: number }, ball: { x: number; y: number; z: number }, line: { x: number; z: number }, maxYaw = VIEW_YAW_MAX): THREE.Vector3 {
  const rx = -line.z, rz = line.x;
  const vx = ball.x - cam.x, vz = ball.z - cam.z;
  const along = vx * line.x + vz * line.z, lat = vx * rx + vz * rz;
  const want = along > 0.5 ? Math.atan2(lat, along) : 0;
  const yaw = maxYaw * Math.tanh(want / maxYaw) * 0.98; // follows small angles, saturates at the clamp
  const hd = Math.hypot(vx, vz) || 1;
  const pitch = Math.atan2(ball.y + 0.25 - cam.y, Math.max(hd, 1));
  const fx = line.x * Math.cos(yaw) + rx * Math.sin(yaw), fz = line.z * Math.cos(yaw) + rz * Math.sin(yaw);
  return new THREE.Vector3(fx * Math.cos(pitch), Math.sin(pitch), fz * Math.cos(pitch));
}
/** How far the ball sits off the view direction, as a fraction of the half field of view (1 = frame edge), horizontally and vertically. */
export function frameUse(cam: THREE.Vector3, ball: { x: number; y: number; z: number }, fwd: THREE.Vector3, halfH: number, halfV: number): number {
  const vx = ball.x - cam.x, vy = ball.y - cam.y, vz = ball.z - cam.z;
  const fl = Math.hypot(fwd.x, fwd.z) || 1;
  const fx = fwd.x / fl, fz = fwd.z / fl;
  const along = vx * fx + vz * fz, lat = vx * -fz + vz * fx;
  if (along <= 0.5) return 9;
  const h = Math.abs(Math.atan2(lat, along)) / halfH;
  const v = Math.abs(Math.atan2(vy, along) - Math.atan2(fwd.y, fl)) / halfV;
  return Math.max(h, v);
}

export interface CamFrame { pos: THREE.Vector3; look: THREE.Vector3 }
/** Classic behind-the-golfer view: camera exactly on the target line behind the ball (no lateral offset; the golfer
 *  stands just left of the ball for a righty so he sits left of centre and the ball, line and landing area stay open). dir = aim direction (unit, xz). */
export function thirdPersonCam(ball: { x: number; y: number; z: number }, dir: { x: number; z: number }, cat: ClubCat, groundAt: (x: number, z: number) => number, lookDist: number): CamFrame {
  const rx = -dir.z, rz = dir.x;
  const putt = cat === "putter";
  const back = putt ? 3.9 : 5.0, up = putt ? 1.6 : 1.85, side = 0; // exactly on the target line, never to either side
  const cx = ball.x - dir.x * back + rx * side, cz = ball.z - dir.z * back + rz * side;
  const cy = Math.max(ball.y + up, groundAt(cx, cz) + 1.2);
  const ld = putt ? Math.min(Math.max(lookDist, 2), 6) : Math.max(25, lookDist);
  const lx = ball.x + dir.x * ld, lz = ball.z + dir.z * ld;
  const gl = groundAt(lx, lz);
  const ly = putt ? gl + 0.05 : Math.min(gl + 2, cy - ld * 0.13);
  return { pos: new THREE.Vector3(cx, cy, cz), look: new THREE.Vector3(lx, ly, lz) };
}

/** Close-up from in front of the face, under the cap brim. `front` is the unit direction the body
 *  faces (model +Z, toward the ball). A camera on the crown, or aimed past the head, shows the back of the cap. */
export function facePortrait(head: THREE.Vector3, front: THREE.Vector3): CamFrame {
  const f = front.clone();
  if (f.lengthSq() < 1e-8) f.set(0, 0, 1);
  f.normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const pos = head.clone().addScaledVector(f, 0.62).addScaledVector(up, -0.75);
  const look = head.clone().addScaledVector(up, -0.1).addScaledVector(f, 0.02);
  return { pos, look };
}

// ---------------- clubs (built in the club frame: origin = lead-hand grip, +y up the shaft, +x at the target) ----------------
export function clubSweetSpot(m: ClubMeta, cat: ClubCat): THREE.Vector3 {
  const a = THREE.MathUtils.degToRad(m.lie);
  const toe = SWEET[cat];
  return new THREE.Vector3(0, -m.gripToHead - Math.cos(a) * toe, Math.sin(a) * toe);
}
const SWEET: Record<ClubCat, number> = { driver: 0.05, wood: 0.04, iron: 0.032, wedge: 0.03, putter: 0.045 };
const LOFT: Record<ClubCat, number> = { driver: 10.5, wood: 16, iron: 33, wedge: 52, putter: 3 };

function buildClub(cat: ClubCat, m: ClubMeta, own: { geos: THREE.BufferGeometry[]; mats: THREE.Material[] }): THREE.Group {
  const g = new THREE.Group(); g.name = "club-" + cat;
  const geo = <T extends THREE.BufferGeometry>(x: T) => { own.geos.push(x); return x; };
  const mat = (p: THREE.MeshPhysicalMaterialParameters) => { const x = new THREE.MeshPhysicalMaterial(p); own.mats.push(x); return x; };
  const add = (gg: THREE.BufferGeometry, mm: THREE.Material, parent: THREE.Object3D = g) => { const me = new THREE.Mesh(geo(gg), mm); me.castShadow = true; parent.add(me); return me; };
  const graphite = cat === "driver" || cat === "wood";
  const shaftM = mat(graphite ? { color: "#1b1c20", roughness: 0.3, metalness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.15 } : { color: "#d0d3d7", roughness: 0.16, metalness: 1 });
  const gripM = mat({ color: "#1d1e21", roughness: 0.85, sheen: 0.2, sheenColor: new THREE.Color("#444") });
  const L = m.gripToHead;
  const butt = 0.075, gripLen = 0.27, hosel = cat === "putter" ? 0.1 : 0.06;
  const shaftLen = L + butt - gripLen - hosel;
  const shaft = add(new THREE.CylinderGeometry(0.0058, 0.0042, shaftLen, 10), shaftM); shaft.position.y = butt - gripLen - shaftLen / 2;
  const grip = add(new THREE.CylinderGeometry(0.0128, 0.0098, gripLen, 14), gripM); grip.position.y = butt - gripLen / 2;
  const cap = add(new THREE.SphereGeometry(0.0128, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), gripM); cap.position.y = butt;
  // head frame at the heel sole point: x = face normal (target), y = sole up, z = toward the toe
  const a = THREE.MathUtils.degToRad(m.lie);
  const head = new THREE.Group(); head.name = "head-" + cat;
  const X = new THREE.Vector3(1, 0, 0), U = new THREE.Vector3(0, Math.sin(a), Math.cos(a)), T = new THREE.Vector3(0, -Math.cos(a), Math.sin(a));
  head.matrix.makeBasis(X, U, T).setPosition(0, -L, 0); head.matrixAutoUpdate = false;
  g.add(head);
  const hoselM = graphite ? mat({ color: "#121316", roughness: 0.25, metalness: 0.6 }) : shaftM;
  const hs = add(new THREE.CylinderGeometry(0.0062, 0.0085, hosel, 10), hoselM); hs.position.y = -L + hosel / 2 + 0.012;
  const loft = THREE.MathUtils.degToRad(LOFT[cat]);
  if (graphite) {
    const s = cat === "driver" ? 1 : 0.74;
    const crown = mat({ color: "#121316", roughness: 0.18, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.06 });
    const body = add(new THREE.SphereGeometry(1, 36, 22), crown, head);
    body.scale.set(0.058 * s, 0.03 * s, 0.062 * s); body.position.set(-0.05 * s, 0.03 * s, 0.058 * s);
    const face = add(new THREE.BoxGeometry(0.004, 0.05 * s, 0.1 * s), mat({ color: "#8d939a", metalness: 0.95, roughness: 0.32 }), head);
    face.position.set(0.004, 0.03 * s, 0.056 * s); face.rotation.z = loft;
    const sole = add(new THREE.CylinderGeometry(0.05 * s, 0.05 * s, 0.004, 24), mat({ color: "#9ea3a8", metalness: 1, roughness: 0.3 }), head);
    sole.scale.set(1.05, 1, 1.15); sole.position.set(-0.048 * s, 0.003, 0.058 * s);
  } else if (cat === "putter") {
    const pm = mat({ color: "#2c2d31", metalness: 0.85, roughness: 0.32 });
    const blade = add(new THREE.BoxGeometry(0.026, 0.022, 0.104), pm, head); blade.position.set(-0.011, 0.012, 0.05);
    const flange = add(new THREE.BoxGeometry(0.03, 0.006, 0.1), pm, head); flange.position.set(-0.035, 0.004, 0.05);
    const line = add(new THREE.BoxGeometry(0.03, 0.0012, 0.003), mat({ color: "#f2f2ee", roughness: 0.5 }), head); line.position.set(-0.03, 0.0076, 0.05);
    const face = add(new THREE.BoxGeometry(0.002, 0.02, 0.1), mat({ color: "#a4a9ae", metalness: 1, roughness: 0.45 }), head); face.position.set(0.0025, 0.012, 0.05);
  } else {
    const chrome = mat({ color: "#d8dbdf", metalness: 1, roughness: 0.16 });
    const len = cat === "wedge" ? 0.072 : 0.076, h0 = cat === "wedge" ? 0.05 : 0.044;
    const blade = add(new THREE.BoxGeometry(0.016, h0, len), chrome, head); blade.position.set(-0.006, h0 / 2, len / 2 + 0.006); blade.rotation.z = loft * 0.6;
    const sole = add(new THREE.BoxGeometry(0.026, 0.008, len), chrome, head); sole.position.set(-0.01, 0.004, len / 2 + 0.006);
    const face = add(new THREE.BoxGeometry(0.0016, h0 * 0.86, len * 0.86), mat({ color: "#b9bdc2", metalness: 1, roughness: 0.42 }), head);
    face.position.set(0.0025, h0 / 2, len / 2 + 0.008); face.rotation.z = loft * 0.6;
  }
  return g;
}

// ---------------- the golfer ----------------
export interface GolferSource { id: string; glb: string; tempo?: number }
type Ground = (x: number, z: number) => number;

export class Golfer extends THREE.Group {
  readonly anim = new SwingTimeline();
  cat: ClubCat = "driver";
  readonly source: GolferSource;
  model: THREE.Object3D | null = null;
  meta: GolferMeta = DEFAULT_META;
  /** resolves true once the GLB is live */
  readonly modelReady: Promise<boolean>;
  private mixer: THREE.AnimationMixer | null = null;
  private clips = new Map<string, THREE.AnimationClip>();
  private animLayers: THREE.AnimationAction[] = [];
  private layerClip = "";
  private hand: THREE.Object3D | null = null;
  private clubs = new Map<ClubCat, THREE.Group>();
  private mounts = new Map<ClubCat, THREE.Matrix4>();
  private own = { geos: [] as THREE.BufferGeometry[], mats: [] as THREE.Material[] };
  private disposed = false;
  private idleT = 0;
  private spine: THREE.Object3D | null = null;

  constructor(src: GolferSource, opts: { load?: boolean; base?: string } = {}) {
    super();
    this.name = "Golfer";
    this.source = src;
    this.anim.tempo = src.tempo ?? 1;
    const browser = typeof window !== "undefined" && typeof document !== "undefined";
    const base = opts.base ?? ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/");
    this.modelReady = (opts.load ?? browser) ? this.load(base + src.glb, base + "models/draco/") : Promise.resolve(false);
  }
  private async load(url: string, dracoPath: string): Promise<boolean> {
    try {
      const loader = new GLTFLoader();
      const draco = new DRACOLoader(); draco.setDecoderPath(dracoPath); loader.setDRACOLoader(draco);
      const gltf = await loader.loadAsync(url);
      draco.dispose();
      if (this.disposed) { disposeTree(gltf.scene); return false; }
      this.attachModel(gltf.scene, gltf.animations);
      return true;
    } catch (e) {
      console.warn("golfer model unavailable", e);
      return false;
    }
  }
  /** Take a loaded glTF scene + clips (exposed for tests / tools). */
  attachModel(scene: THREE.Object3D, animations: THREE.AnimationClip[]): void {
    let raw: unknown = null;
    scene.traverse((o) => { if (raw === null && o.userData && o.userData.golfer) raw = o.userData.golfer; });
    this.meta = structuredClone(parseGolferMeta(raw) ?? DEFAULT_META);
    this.anim.setMeta(this.meta);
    this.anim.setClub(this.cat);
    for (const c of animations) this.clips.set(c.name, c);
    scene.name = "golfer-model";
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
      m.material = Array.isArray(m.material) ? m.material.map((x) => upgradeMaterial(x, m)) : upgradeMaterial(m.material, m);
    });
    this.hand = scene.getObjectByName("hand_l") ?? null;
    this.spine = scene.getObjectByName("spine_03") ?? null;
    this.add(scene);
    this.model = scene;
    this.mixer = new THREE.AnimationMixer(scene);
    // calibrate each club on its clip's address frame, then build + mount the clubs on the lead hand
    for (const cat of CLUB_CATS) {
      const cm = this.meta.clubs[cat];
      this.useClip(CLIP_FOR[cat]);
      this.applySample({ time: 0, amp: 1, fromTime: 0, fromAmp: 1, fade: 0 });
      scene.updateMatrixWorld(true);
      if (!this.hand) continue;
      const H = new THREE.Matrix4().copy(scene.matrixWorld).invert().multiply(this.hand.matrixWorld);
      const C = new THREE.Matrix4().compose(new THREE.Vector3(...cm.gripPos), new THREE.Quaternion(...cm.gripQuat), new THREE.Vector3(1, 1, 1));
      const K = H.invert().multiply(C);
      this.mounts.set(cat, K);
      const club = buildClub(cat, cm, this.own);
      club.matrixAutoUpdate = false; club.matrix.copy(K); club.visible = cat === this.cat;
      this.hand.add(club);
      this.clubs.set(cat, club);
    }
    this.calibrateImpacts(scene);
    this.setClub(this.cat);
    this.pose();
  }
  /** Re-find each clip's impact time on the three.js skeleton itself (keyframe interpolation differs a little from the
   *  bake): the moment the sweet spot passes the ball along the target line during the downswing. */
  impactMiss: Partial<Record<ClubCat, number>> = {};
  private calibrateImpacts(scene: THREE.Object3D): void {
    const inv = new THREE.Matrix4();
    for (const cat of CLUB_CATS) {
      const club = this.clubs.get(cat); const clipName = CLIP_FOR[cat]; const cm = this.meta.clubs[cat]; const ce = this.meta.clips[clipName];
      if (!club || !ce || ce.top === undefined || ce.impact === undefined) continue;
      this.useClip(clipName);
      const sweet = clubSweetSpot(cm, cat);
      const at = (t: number) => {
        this.applySample({ time: t, amp: 1, fromTime: 0, fromAmp: 1, fade: 0 });
        scene.updateMatrixWorld(true);
        inv.copy(scene.matrixWorld).invert();
        return sweet.clone().applyMatrix4(club.matrixWorld).applyMatrix4(inv);
      };
      const bx = cm.ball[0] - 0.0214;
      const t0 = Math.max(ce.top, ce.impact - 0.25), t1 = Math.min(ce.duration, ce.impact + 0.25), dt = 1 / 480;
      let prev = at(t0), found = -1, miss = 0;
      for (let t = t0 + dt; t <= t1; t += dt) {
        const p = at(t);
        if (prev.x < bx && p.x >= bx) {
          const u = (bx - prev.x) / Math.max(1e-6, p.x - prev.x);
          found = t - dt + u * dt;
          const q = prev.clone().lerp(p, u);
          miss = Math.hypot(q.y - (cm.ball[1] - 0.0214 + 0.012), q.z - cm.ball[2]);
          break;
        }
        prev = p;
      }
      if (found > 0) { ce.impact = found; this.impactMiss[cat] = miss; }
    }
    this.layerClip = "";
  }
  private useClip(name: string): void {
    if (!this.mixer || this.layerClip === name) return;
    for (const a of this.animLayers) { a.stop(); }
    this.animLayers = [];
    const clip = this.clips.get(name);
    this.layerClip = name;
    if (!clip) return;
    const copies = [clip, clip.clone(), clip.clone()];
    copies[1]!.name = name + "#play"; copies[2]!.name = name + "#from";
    for (const c of copies) {
      const a = this.mixer.clipAction(c);
      a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.play(); a.paused = true;
      this.animLayers.push(a);
    }
  }
  private applySample(s: Sample): void {
    if (!this.mixer || this.animLayers.length < 3) return;
    const w = layerWeights(s);
    const t = [0, s.time, s.fromTime];
    for (let i = 0; i < 3; i++) { const a = this.animLayers[i]!; a.time = t[i]!; a.setEffectiveWeight(w[i]!); }
    this.mixer.update(0);
  }
  private pose(): void {
    this.applySample(this.anim.sample());
    // a quiet breath at address / in the held finish
    if (this.spine && (this.anim.phase === "address" || this.anim.phase === "hold")) this.spine.rotateX(Math.sin(this.idleT * 1.3) * 0.006);
  }
  setClub(cat: ClubCat): void {
    this.cat = cat;
    this.anim.setClub(cat);
    this.useClip(CLIP_FOR[cat]);
    for (const [c, g] of this.clubs) g.visible = c === cat;
    this.pose();
  }
  /** Stand at address to the ball: ball = world ground point, yaw = aim yaw (aim dir = (sin, 0, -cos)). */
  placeAtBall(ball: { x: number; y: number; z: number }, yaw: number, heightAt?: Ground): void {
    const b = this.meta.clubs[this.cat].ball;
    const phi = Math.PI / 2 - yaw;
    this.rotation.set(0, phi, 0);
    const c = Math.cos(phi), s = Math.sin(phi);
    const bx = b[0] * c + b[2] * s, bz = -b[0] * s + b[2] * c;
    const ox = ball.x - bx, oz = ball.z - bz;
    let y = ball.y;
    if (heightAt) {
      // stand on the real ground under the feet (feet ~0.27 m either side of the origin), never far off the ball's level
      const hl = heightAt(ox + 0.27 * c, oz - 0.27 * s), hr = heightAt(ox - 0.27 * c, oz + 0.27 * s);
      const hf = (hl + hr) / 2;
      if (Number.isFinite(hf)) y = ball.y + Math.max(-0.08, Math.min(0.08, (hf - ball.y) * 0.6));
    }
    this.position.set(ox, y, oz);
    this.updateMatrixWorld(true);
  }
  update(dt: number): boolean {
    this.idleT += dt;
    const hit = this.anim.update(dt);
    this.pose();
    return hit;
  }
  /** Freeze on a named swing moment ("address" | "takeaway" | "top" | "impact" | "finish") or a clip time. */
  preview(at: "address" | "takeaway" | "top" | "impact" | "finish" | number): void {
    const e = this.anim.events();
    const t = typeof at === "number" ? at : at === "address" ? 0 : at === "takeaway" ? (e.take + e.top) * 0.5 : at === "top" ? e.top : at === "impact" ? e.imp : e.fin;
    this.anim.freeze(t);
    this.pose();
  }
  /** World camera that frames this golfer's face from the front (address or any posed frame). */
  faceCamera(): CamFrame {
    this.updateMatrixWorld(true);
    const head = this.getObjectByName("head");
    const origin = new THREE.Vector3();
    if (head) head.getWorldPosition(origin);
    else origin.set(0, 1.45, 0.35).applyMatrix4(this.matrixWorld);
    const front = new THREE.Vector3(0, 0, 1).transformDirection(this.matrixWorld);
    return facePortrait(origin, front);
  }
  /** World position of the club's sweet spot. */
  clubHeadWorld(): THREE.Vector3 {
    const club = this.clubs.get(this.cat);
    const p = clubSweetSpot(this.meta.clubs[this.cat], this.cat);
    if (!club) return p.applyMatrix4(this.matrixWorld);
    club.updateWorldMatrix(true, false);
    return p.applyMatrix4(club.matrixWorld);
  }
  dispose(): void {
    this.disposed = true;
    this.mixer?.stopAllAction();
    if (this.model) { disposeTree(this.model); this.model = null; }
    for (const g of this.own.geos) g.dispose();
    for (const m of this.own.mats) m.dispose();
    this.own = { geos: [], mats: [] };
    this.removeFromParent();
  }
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
      mat.dispose();
    }
    (m as THREE.SkinnedMesh).skeleton?.dispose();
  });
}

/** glTF PBR -> physically based cloth / skin / leather response tuned for the Stock Farm sun (by material name). */
export function upgradeMaterial(src: THREE.Material, mesh: THREE.Mesh): THREE.Material {
  const s = src as THREE.MeshStandardMaterial;
  const n = (src.name || "").toLowerCase();
  const phys = (extra: THREE.MeshPhysicalMaterialParameters) => {
    const m = new THREE.MeshPhysicalMaterial({ name: src.name, color: s.color, map: s.map, normalMap: s.normalMap, normalScale: s.normalScale, roughness: s.roughness, metalness: s.metalness, roughnessMap: s.roughnessMap, metalnessMap: s.metalnessMap, aoMap: s.aoMap, alphaTest: s.alphaTest, transparent: s.transparent, side: s.side, ...extra });
    src.dispose();
    return m;
  };
  if (n.startsWith("beard") || n.includes("eyebrow") || n.includes("eyelash") || n.includes("hair") || n.includes("short02")) {
    s.alphaTest = Math.max(s.alphaTest, 0.4); s.transparent = false; s.side = THREE.DoubleSide; s.alphaToCoverage = true; s.depthWrite = true;
    mesh.castShadow = false; mesh.renderOrder = 2;
    return s;
  }
  if (n === "outfit" || n.includes("pants") || n.includes("trouser")) return phys({ sheen: 0.45, sheenRoughness: 0.75, sheenColor: new THREE.Color("#55607a"), envMapIntensity: 0.7 });
  if (n.includes("polo") || n.includes("shirt")) return phys({ sheen: 0.45, sheenRoughness: 0.75, sheenColor: new THREE.Color("#3a4766") });
  if (n === "skin" || n.includes("skin")) return phys({ sheen: 0.25, sheenRoughness: 0.45, sheenColor: new THREE.Color("#ffc4a4"), roughness: 0.5, specularIntensity: 0.6 });
  if (n.includes("cap") || n.includes("hat")) return phys({ sheen: 0.5, sheenRoughness: 0.6, sheenColor: new THREE.Color("#ffffff") });
  if (n.includes("glove")) return phys({ sheen: 0.35, sheenColor: new THREE.Color("#ffffff"), roughness: 0.48 });
  if (n.includes("shoe") || n.includes("belt")) return phys({ clearcoat: 0.45, clearcoatRoughness: 0.35 });
  return s;
}
