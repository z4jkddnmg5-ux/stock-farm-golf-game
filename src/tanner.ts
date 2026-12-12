/**
 * Tanner — the default 3rd-person golfer (right-handed, ~5'11").
 * Pure swing / pose maths (keyframes, timeline, FK + two-bone IK) plus a lightweight THREE rig built from primitives:
 * white curved-brim cap, black wayfarers, trimmed dark beard, navy short-sleeve polo, light-grey pants, black belt,
 * white left-hand glove with dark tab, white golf shoes, and the active club (driver / wood / iron / wedge / putter).
 * Character-local frame: +y up, Tanner faces +z (toward the ball), the target is +x (his left).
 */
import * as THREE from "three";
import type { ClubId } from "./physics";

export type ClubCat = "driver" | "wood" | "iron" | "wedge" | "putter";
export function clubCategory(id: ClubId | string): ClubCat {
  if (id === "D") return "driver";
  if (id === "3W" || id === "5W") return "wood";
  if (id === "P") return "putter";
  if (id === "PW" || id === "SW" || id === "GW" || id === "LW") return "wedge";
  return "iron";
}

// ---------------- body dimensions (metres) ----------------
export const BODY = { ankle: 0.085, shin: 0.445, thigh: 0.455, upperArm: 0.31, foreArm: 0.335, footLen: 0.28, height: 1.8 };

export interface Stance {
  /** distance between the feet centres */ width: number;
  /** ball position along the target line (+ toward target / lead heel at width/2) */ ballX: number;
  /** forward hip hinge (rad) */ tilt: number;
  /** knee flex scale */ knee: number;
  clubLen: number;
  /** hands at address, relative to the arm pivot: x absolute, drop below and forward of the pivot */ handsX: number; handsDrop: number; handsFwd: number;
  /** spine tilt away from the target at address (rad) */ side: number;
  flareL: number; flareR: number;
}
export const STANCES: Record<ClubCat, Stance> = {
  driver: { width: 0.54, ballX: 0.2, tilt: 0.5, knee: 1, clubLen: 1.14, handsX: 0.02, handsDrop: 0.54, handsFwd: 0.14, side: 0.13, flareL: 0.38, flareR: 0.1 },
  wood: { width: 0.5, ballX: 0.12, tilt: 0.54, knee: 1, clubLen: 1.07, handsX: 0.035, handsDrop: 0.54, handsFwd: 0.12, side: 0.1, flareL: 0.36, flareR: 0.08 },
  iron: { width: 0.44, ballX: 0.03, tilt: 0.6, knee: 1, clubLen: 0.96, handsX: 0.06, handsDrop: 0.55, handsFwd: 0.1, side: 0.06, flareL: 0.32, flareR: 0.05 },
  wedge: { width: 0.38, ballX: 0.0, tilt: 0.64, knee: 1.05, clubLen: 0.9, handsX: 0.06, handsDrop: 0.55, handsFwd: 0.09, side: 0.04, flareL: 0.34, flareR: 0.05 },
  putter: { width: 0.33, ballX: 0.05, tilt: 0.72, knee: 0.7, clubLen: 0.86, handsX: 0.03, handsDrop: 0.52, handsFwd: 0.06, side: 0.0, flareL: 0.1, flareR: 0.05 },
};

// ---------------- poses ----------------
/** Joint-space pose. Angles in radians; + hip/sho = turned back (away from target), arm/cock + = swung back (trail side). */
export interface Pose {
  hip: number; sho: number; tilt: number; side: number; arm: number; cock: number;
  shift: number; knee: number; heelR: number; head: number; breath: number;
}
const P = (o: Partial<Pose>): Pose => ({ hip: 0, sho: 0, tilt: 0, side: 0, arm: 0, cock: 0, shift: 0, knee: 1, heelR: 0, head: 0, breath: 0, ...o });
export type FullKey = "address" | "takeaway" | "top" | "delivery" | "impact" | "release" | "finish" | "relaxed";
/** Tanner's full swing, keyframed from his video: quiet address, one-piece on-plane takeaway, compact top just short of parallel
 *  (90° shoulders / 45° hips), hips-first transition with lag, extended impact with the right heel coming up, high balanced finish. */
export const FULL_KEYS: Record<FullKey, Pose> = {
  address: P({}),
  takeaway: P({ hip: 0.2, sho: 0.6, arm: 0.85, cock: 0.72, shift: -0.025, side: 0.02, head: 0.08 }),
  top: P({ hip: 0.78, sho: 1.57, tilt: 0.02, side: 0.04, arm: 2.35, cock: 2.4, shift: -0.045, knee: 0.95, head: 0.22 }),
  delivery: P({ hip: -0.2, sho: 0.72, side: 0.1, arm: 1.25, cock: 1.25, shift: 0.05, knee: 1.05, head: 0.15 }),
  impact: P({ hip: -0.66, sho: -0.12, side: 0.12, arm: -0.03, cock: 0.0, shift: 0.05, knee: 0.92, heelR: 0.32, head: 0.06 }),
  release: P({ hip: -1.15, sho: -1.05, tilt: -0.1, side: 0.06, arm: -1.05, cock: -0.55, shift: 0.11, knee: 0.8, heelR: 0.75, head: -0.55 }),
  finish: P({ hip: -1.5, sho: -1.85, tilt: -0.42, side: -0.1, arm: -2.5, cock: -2.8, shift: 0.14, knee: 0.8, heelR: 1, head: -1.25 }),
  relaxed: P({ hip: -1.45, sho: -1.55, tilt: -0.45, side: -0.06, arm: -1.3, cock: -0.6, shift: 0.12, knee: 0.5, heelR: 1, head: -1.3 }),
};
export const PUTT_KEYS = {
  address: P({ knee: 1 }),
  back: P({ arm: 0.32, sho: 0.05, knee: 1 }),
  impact: P({ arm: -0.02, knee: 1 }),
  through: P({ arm: -0.42, sho: -0.08, knee: 1, head: -0.05 }),
};
const POSE_KEYS = Object.keys(FULL_KEYS.address) as (keyof Pose)[];
export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const o = { ...a };
  for (const k of POSE_KEYS) o[k] = a[k] + (b[k] - a[k]) * t;
  return o;
}
const smooth = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };
const easeOut = (t: number) => { const x = Math.min(1, Math.max(0, t)); return 1 - (1 - x) * (1 - x); };
/** Backswing pose at progress u (0 = address, 1 = top). The first 40% is the one-piece takeaway to hip height. */
export function backswingPose(u: number, cat: ClubCat): Pose {
  if (cat === "putter") return lerpPose(PUTT_KEYS.address, PUTT_KEYS.back, smooth(u));
  const x = Math.min(1, Math.max(0, u));
  if (x < 0.4) return lerpPose(FULL_KEYS.address, FULL_KEYS.takeaway, smooth(x / 0.4));
  return lerpPose(FULL_KEYS.takeaway, FULL_KEYS.top, smooth((x - 0.4) / 0.6));
}
/** Shorter clubs swing a touch more compact (wedges ~ 85% of the driver's turn); the putter is a separate pendulum. */
export function clubScale(cat: ClubCat): number { return cat === "driver" ? 1 : cat === "wood" ? 0.98 : cat === "iron" ? 0.95 : cat === "wedge" ? 0.88 : 1; }

// ---------------- swing timeline ----------------
export type Phase = "address" | "backswing" | "downswing" | "follow" | "hold" | "relax";
export const TEMPO = { autoBack: 0.78, toDelivery: 0.15, toImpact: 0.09, release: 0.14, toFinish: 0.38, hold: 2.0, relax: 0.9, puttDown: 0.34, puttThrough: 0.4, puttHold: 1.1 };
export class SwingAnim {
  phase: Phase = "address";
  cat: ClubCat = "driver";
  t = 0;
  backU = 0;
  power = 1;
  private auto = false;
  private from: Pose = FULL_KEYS.address;
  private idle = 0;
  impactFired = false;
  setClub(cat: ClubCat): void { this.cat = cat; this.reset(); }
  reset(): void { this.phase = "address"; this.t = 0; this.backU = 0; this.auto = false; this.impactFired = false; }
  /** Backswing tracks the power meter while it charges (u 0..1). */
  setBackswing(u: number): void {
    if (this.phase !== "address" && this.phase !== "backswing") return;
    this.phase = "backswing"; this.backU = Math.min(1, Math.max(0, u)); this.auto = false;
  }
  /** Start the downswing from wherever the backswing is (or play an auto backswing first). Returns seconds until impact. */
  startDownswing(power = 1): number {
    this.power = Math.min(1, Math.max(0.05, power));
    this.impactFired = false;
    if (this.phase !== "backswing" || this.backU < 0.05) {
      // no tracked backswing (scripted strike): play Tanner's tempo for the requested power
      this.phase = "backswing"; this.auto = true; this.t = 0;
      this.backU = 0;
      return this.autoBackDur() + this.downDur();
    }
    this.beginDown();
    return this.downDur();
  }
  private autoBackDur(): number { return this.cat === "putter" ? 0.5 : TEMPO.autoBack; }
  private autoTarget(): number { return this.cat === "putter" ? Math.min(1, 0.25 + this.power * 0.75) : Math.min(1, 0.55 + this.power * 0.45); }
  downDur(): number { return this.cat === "putter" ? TEMPO.puttDown : TEMPO.toDelivery + TEMPO.toImpact; }
  private beginDown(): void { this.from = this.current(); this.phase = "downswing"; this.t = 0; }
  /** Advance; returns true on the frame the club reaches the ball. */
  update(dt: number): boolean {
    this.idle += dt;
    this.t += dt;
    let hit = false;
    if (this.phase === "backswing" && this.auto) {
      this.backU = this.autoTarget() * smooth(this.t / this.autoBackDur());
      if (this.t >= this.autoBackDur()) { this.auto = false; this.beginDown(); }
    } else if (this.phase === "downswing" && this.t >= this.downDur()) {
      this.phase = "follow"; this.t -= this.downDur(); hit = !this.impactFired; this.impactFired = true;
    }
    if (this.phase === "follow" && this.t >= this.followDur()) { this.phase = "hold"; this.t = 0; }
    if (this.phase === "hold" && this.t >= (this.cat === "putter" ? TEMPO.puttHold : TEMPO.hold)) { this.phase = "relax"; this.t = 0; }
    return hit;
  }
  followDur(): number { return this.cat === "putter" ? TEMPO.puttThrough : TEMPO.release + TEMPO.toFinish; }
  get holdingFinish(): boolean { return this.phase === "hold"; }
  current(): Pose { return this.poseAt(); }
  poseAt(): Pose {
    const c = this.cat, s = clubScale(c);
    const scaled = (p: Pose) => c === "putter" ? p : scalePose(p, s);
    if (this.phase === "address") {
      // quiet, still address: only a breath
      return { ...(c === "putter" ? PUTT_KEYS.address : FULL_KEYS.address), breath: Math.sin(this.idle * 1.35) };
    }
    if (this.phase === "backswing") return scaled(backswingPose(this.backU, c));
    if (c === "putter") {
      const len = Math.max(0.3, this.backU);
      const thr = lerpPose(PUTT_KEYS.impact, PUTT_KEYS.through, len);
      if (this.phase === "downswing") return lerpPose(this.from, PUTT_KEYS.impact, smooth(this.t / TEMPO.puttDown));
      if (this.phase === "follow") return lerpPose(PUTT_KEYS.impact, thr, easeOut(this.t / TEMPO.puttThrough));
      if (this.phase === "hold") return thr;
      return lerpPose(thr, PUTT_KEYS.address, smooth(this.t / TEMPO.relax));
    }
    const K = FULL_KEYS;
    if (this.phase === "downswing") {
      if (this.t < TEMPO.toDelivery) return lerpPose(this.from, scaled(K.delivery), smooth(this.t / TEMPO.toDelivery));
      return lerpPose(scaled(K.delivery), K.impact, (this.t - TEMPO.toDelivery) / TEMPO.toImpact);
    }
    // short knock-downs (low power) finish a bit lower; full swings hold the high finish
    const fin = lerpPose(K.release, K.finish, 0.55 + 0.45 * Math.min(1, this.power * 1.25));
    if (this.phase === "follow") {
      if (this.t < TEMPO.release) return lerpPose(K.impact, K.release, this.t / TEMPO.release);
      return lerpPose(K.release, fin, easeOut((this.t - TEMPO.release) / TEMPO.toFinish));
    }
    if (this.phase === "hold") return { ...fin, breath: Math.sin(this.idle * 1.35) * 0.6 };
    return lerpPose(fin, K.relaxed, smooth(this.t / TEMPO.relax));
  }
}
function scalePose(p: Pose, s: number): Pose {
  if (s === 1) return p;
  return { ...p, hip: p.hip * (p.hip > 0 ? s : 1), sho: p.sho * (p.sho > 0 ? s : 1), arm: p.arm * (p.arm > 0 ? s : 1), cock: p.cock * (p.cock > 0 ? s : 1) };
}

// ---------------- kinematics ----------------
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const AX = V(1, 0, 0), AY = V(0, 1, 0), AZ = V(0, 0, 1);
const qa = (axis: THREE.Vector3, a: number) => new THREE.Quaternion().setFromAxisAngle(axis, a);
/** Two-bone IK: root a, target t, bone lengths, pole point. Returns the middle joint and the reached end point. */
export function twoBone(a: THREE.Vector3, t: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3): { mid: THREE.Vector3; end: THREE.Vector3; reach: number } {
  const d = t.clone().sub(a);
  const raw = d.length();
  const dist = Math.min(Math.max(raw, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-4);
  const dir = raw > 1e-6 ? d.multiplyScalar(1 / raw) : AY.clone().negate();
  const cos = (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist);
  const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
  const n = pole.clone().sub(a);
  n.addScaledVector(dir, -n.dot(dir));
  if (n.lengthSq() < 1e-8) n.copy(Math.abs(dir.y) < 0.9 ? AY : AZ).addScaledVector(dir, -(Math.abs(dir.y) < 0.9 ? dir.y : dir.z));
  n.normalize();
  const mid = a.clone().addScaledVector(dir, l1 * cos).addScaledVector(n, l1 * sin);
  const end = a.clone().addScaledVector(dir, dist);
  return { mid, end, reach: raw };
}

export interface Joints {
  pelvis: THREE.Vector3; pelvisQ: THREE.Quaternion; spine: THREE.Vector3; chestQ: THREE.Quaternion; neck: THREE.Vector3; head: THREE.Vector3; headQ: THREE.Quaternion;
  shL: THREE.Vector3; shR: THREE.Vector3; elL: THREE.Vector3; elR: THREE.Vector3; hL: THREE.Vector3; hR: THREE.Vector3; gripL: THREE.Vector3; gripR: THREE.Vector3;
  hipL: THREE.Vector3; hipR: THREE.Vector3; kneeL: THREE.Vector3; kneeR: THREE.Vector3; ankL: THREE.Vector3; ankR: THREE.Vector3;
  heelL: THREE.Vector3; heelR: THREE.Vector3; footQL: THREE.Quaternion; footQR: THREE.Quaternion;
  clubQ: THREE.Quaternion; clubHead: THREE.Vector3;
}
/** Swing-plane model: hands and club rotate about one inclined plane axis through the target line (Hogan plane). */
export interface Calib { armVec: THREE.Vector3; axis: THREE.Vector3; clubQ0: THREE.Quaternion; ballLocal: THREE.Vector3; anchor: THREE.Vector3 }
/** Club-local point the ball sits against (face centre at the sole line): shaft runs grip(0) -> -y, toe toward +z. */
export function clubAnchor(cat: ClubCat, len: number): THREE.Vector3 {
  const toe = cat === "driver" ? 0.05 : cat === "wood" ? 0.04 : cat === "putter" ? 0.055 : 0.035;
  return V(0.0, -len, toe);
}
const calibs = new Map<ClubCat, Calib>();

function bodyFrame(pose: Pose, st: Stance) {
  const tilt = st.tilt + pose.tilt + pose.breath * 0.006;
  const knee = st.knee * pose.knee;
  const pelvisQ = qa(AX, tilt * 0.78).multiply(qa(AY, -pose.hip));
  const pelvis = V(pose.shift, 1.005 - 0.05 * knee, -0.2 * Math.sin(tilt) + 0.02);
  const chestQ = qa(AX, tilt).multiply(qa(AZ, st.side + pose.side)).multiply(qa(AY, -pose.sho));
  const spine = pelvis.clone().add(V(0, 0.07, 0).applyQuaternion(pelvisQ));
  const neck = spine.clone().add(V(0, 0.45 + pose.breath * 0.003, 0).applyQuaternion(chestQ));
  const pivot = neck.clone().add(V(0.0, -0.07, 0.04).applyQuaternion(chestQ));
  return { tilt, knee, pelvisQ, pelvis, chestQ, spine, neck, pivot };
}

export function calibrate(cat: ClubCat): Calib {
  const hit = calibs.get(cat);
  if (hit) return hit;
  const st = STANCES[cat];
  const f = bodyFrame(FULL_KEYS.address, st);
  const H0 = V(st.handsX, f.pivot.y - st.handsDrop, f.pivot.z + st.handsFwd);
  const armVec = H0.clone().sub(f.pivot);
  // aim the shaft so the face centre (club anchor) sits on the ground just behind the ball position
  const anc = clubAnchor(cat, st.clubLen);
  let lo = 0.05, hi = 1.5, q = new THREE.Quaternion();
  const build = (lean: number) => {
    // lean = angle of the shaft from vertical toward the ball (+z); horizontal x offset toward the ball position
    const want = V(st.ballX - 0.035 - H0.x, 0, 1);
    const ang = Math.atan2(want.x, Math.max(0.2, st.clubLen * Math.sin(lean)));
    const dir = V(Math.sin(ang) * Math.sin(lean), -Math.cos(lean), Math.cos(ang) * Math.sin(lean)).normalize();
    const y = dir.clone().negate();
    const x = AX.clone().addScaledVector(y, -y.x).normalize();
    const z = x.clone().cross(y);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  };
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    q = build(mid);
    const p = anc.clone().applyQuaternion(q).add(H0);
    if (p.y > 0) hi = mid; else lo = mid;
  }
  q = build((lo + hi) / 2);
  const anchor = anc.clone().applyQuaternion(q).add(H0);
  const ballLocal = V(anchor.x + 0.038, 0, anchor.z);
  // plane through the target line and up through the shoulders: rotating +angle moves the hands from the ball toward the trail side
  const toSh = f.neck.clone().sub(ballLocal).normalize();
  const axis = toSh.clone().cross(AX).normalize();
  const c = { armVec, axis, clubQ0: q, ballLocal, anchor };
  calibs.set(cat, c);
  return c;
}

/** Ground height offset (m, relative to the ball's ground) at a character-local x/z. */
export type GroundFn = (lx: number, lz: number) => number;
export function solvePose(pose: Pose, cat: ClubCat, ground: GroundFn = () => 0): Joints {
  const st = STANCES[cat], cal = calibrate(cat);
  const f = bodyFrame(pose, st);
  const { pelvisQ, chestQ, neck } = f;
  // feet (planted; the trail heel peels up and the foot pivots on its toe through the finish)
  const foot = (lead: boolean) => {
    const sx = lead ? 1 : -1;
    const lift = lead ? 0 : pose.heelR;
    const yaw = (lead ? st.flareL : -st.flareR) + (lead ? 0 : lift * 0.85);
    const pitch = lift * 0.95;
    const q = qa(AY, yaw).multiply(qa(AX, pitch));
    const bofX = sx * st.width / 2, bofZ = 0.07;
    const g = ground(bofX, bofZ);
    const bof = V(bofX, g, bofZ);
    const heel = bof.clone().add(V(0, 0, -0.19).applyQuaternion(q));
    const ank = heel.clone().add(V(0, BODY.ankle, 0.055).applyQuaternion(q));
    return { q, heel, ank, g };
  };
  const fl = foot(true), fr = foot(false);
  const drop = Math.min(fl.g, fr.g);
  const pelvis = f.pelvis.clone(); pelvis.y += drop;
  const dy = V(0, drop, 0);
  const spine = f.spine.clone().add(dy), nk = neck.clone().add(dy), pivot = f.pivot.clone().add(dy);
  const hipL = pelvis.clone().add(V(0.092, -0.07, 0).applyQuaternion(pelvisQ));
  const hipR = pelvis.clone().add(V(-0.092, -0.07, 0).applyQuaternion(pelvisQ));
  const kpole = (hip: THREE.Vector3, lead: boolean) => hip.clone().add(V(lead ? 0.12 : -0.1 + pose.heelR * 0.55, -0.3, 0.8));
  const legL = twoBone(hipL, fl.ank, BODY.thigh, BODY.shin, kpole(hipL, true));
  const legR = twoBone(hipR, fr.ank, BODY.thigh, BODY.shin, kpole(hipR, false));
  // arms & club
  const shL = nk.clone().add(V(0.185, -0.04, -0.005).applyQuaternion(chestQ));
  const shR = nk.clone().add(V(-0.185, -0.04, -0.005).applyQuaternion(chestQ));
  // through the finish the whole plane comes round with the body
  const yawQ = qa(AY, Math.max(0, -pose.sho) * 0.5);
  const swingQ = yawQ.clone().multiply(qa(cal.axis, pose.arm));
  // past impact the trail arm extends, so the hand arc centres toward the trail shoulder
  pivot.add(V(-0.11 * Math.min(1, Math.max(0, -pose.arm)), 0, 0).applyQuaternion(chestQ));
  const gripL = pivot.clone().add(cal.armVec.clone().applyQuaternion(swingQ));
  const clubQ = yawQ.clone().multiply(qa(cal.axis, pose.arm + pose.cock)).multiply(cal.clubQ0);
  const gripR = gripL.clone().add(V(0, -0.085, 0).applyQuaternion(clubQ));
  const down = V(0, -0.45, 0);
  const epole = (sh: THREE.Vector3, lead: boolean) => sh.clone().add(V(lead ? 0.12 : -0.12, -0.3, -0.3).applyQuaternion(chestQ)).add(down);
  // scapular protraction: a shoulder slides up to 7 cm toward the grip when the arm is at full stretch
  const reach = BODY.upperArm + BODY.foreArm - 0.004;
  for (const [sh, g] of [[shL, gripL], [shR, gripR]] as const) {
    const d = g.clone().sub(sh), l = d.length();
    if (l > reach) sh.addScaledVector(d, Math.min(0.07, l - reach) / l);
  }
  const armL = twoBone(shL, gripL, BODY.upperArm, BODY.foreArm, epole(shL, true));
  const armR = twoBone(shR, gripR, BODY.upperArm, BODY.foreArm, epole(shR, false));
  const head = nk.clone().add(V(0, 0.07, 0.025).applyQuaternion(chestQ));
  const headQ = qa(AX, f.tilt * 0.45 + 0.32 + Math.max(0, -pose.head) * -0.25).multiply(qa(AZ, (st.side + pose.side) * 0.5)).multiply(qa(AY, -pose.head - pose.sho * 0.0));
  // keep the eyes on the ball through impact: counter the chest turn in head yaw, measured in the body frame
  const clubHead = clubAnchor(cat, st.clubLen).applyQuaternion(clubQ).add(gripL);
  return { pelvis, pelvisQ, spine, chestQ, neck: nk, head, headQ, shL, shR, elL: armL.mid, elR: armR.mid, hL: armL.end, hR: armR.end, gripL, gripR,
    hipL, hipR, kneeL: legL.mid, kneeR: legR.mid, ankL: legL.end, ankR: legR.end, heelL: fl.heel, heelR: fr.heel, footQL: fl.q, footQR: fr.q, clubQ, clubHead };
}

// ---------------- 3rd-person camera ----------------
export interface CamFrame { pos: THREE.Vector3; look: THREE.Vector3 }
/** Classic behind-the-golfer view: camera on the target line behind the ball, nudged so Tanner (left of the ball for a righty)
 *  sits just left of centre and the ball, line and landing area stay open. dir = aim direction (unit, xz). */
export function thirdPersonCam(ball: { x: number; y: number; z: number }, dir: { x: number; z: number }, cat: ClubCat, groundAt: (x: number, z: number) => number, lookDist: number): CamFrame {
  const rx = -dir.z, rz = dir.x; // right of the aim line
  const putt = cat === "putter";
  const back = putt ? 3.9 : 5.4, up = putt ? 1.6 : 1.85, side = putt ? -0.1 : -0.35;
  const cx = ball.x - dir.x * back + rx * side, cz = ball.z - dir.z * back + rz * side;
  const cy = Math.max(ball.y + up, groundAt(cx, cz) + 1.2);
  const ld = putt ? Math.min(Math.max(lookDist, 2), 6) : Math.max(25, lookDist);
  const lx = ball.x + dir.x * ld, lz = ball.z + dir.z * ld;
  const gl = groundAt(lx, lz);
  // keep the horizon/Bitterroots in frame while the ball stays in the lower third
  const ly = putt ? gl + 0.05 : Math.min(gl + 2, cy - ld * 0.13);
  return { pos: V(cx, cy, cz), look: V(lx, ly, lz) };
}

// ---------------- the rig ----------------
const UP = V(0, 1, 0);
function seg(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  const d = b.clone().sub(a); const l = d.length();
  m.position.copy(a).addScaledVector(d, 0.5);
  if (l > 1e-6) m.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / l));
  m.scale.set(1, Math.max(1e-4, l), 1);
}
function ellipseLathe(prof: [number, number][], zs: (y: number) => number, segs = 28): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), segs);
  const p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * zs(p.getY(i)));
  g.computeVertexNormals();
  return g;
}

export class Tanner extends THREE.Group {
  readonly anim = new SwingAnim();
  cat: ClubCat = "driver";
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private parts: Record<string, THREE.Object3D> = {};
  private clubs = new Map<ClubCat, THREE.Group>();
  private ground: GroundFn = () => 0;
  private texs: THREE.Texture[] = [];
  joints!: Joints;

  constructor() {
    super();
    this.name = "Tanner";
    this.build();
    this.setClub("driver");
    this.applyPose(this.anim.current());
  }
  private mat(o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial { const m = new THREE.MeshStandardMaterial(o); this.mats.push(m); return m; }
  private geo<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }
  private mesh(g: THREE.BufferGeometry, m: THREE.Material, name: string, parent: THREE.Object3D = this): THREE.Mesh {
    const me = new THREE.Mesh(g, m); me.name = name; me.castShadow = true; me.receiveShadow = false; parent.add(me);
    this.parts[name] = me; return me;
  }
  private knit(base: string, line: string, scale: number, n = 64): THREE.CanvasTexture | null {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas"); c.width = c.height = n;
    const x = c.getContext("2d")!; x.fillStyle = base; x.fillRect(0, 0, n, n);
    for (let i = 0; i < 900; i++) { x.fillStyle = Math.random() < 0.5 ? line : base; x.globalAlpha = 0.18; x.fillRect(Math.random() * n, Math.random() * n, 1, 2); }
    x.globalAlpha = 1;
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(scale, scale); t.colorSpace = THREE.SRGBColorSpace;
    this.texs.push(t); return t;
  }

  private build(): void {
    const skin = this.mat({ color: "#e9bf9f", roughness: 0.62 });
    const navy = this.mat({ color: "#1e2a4e", roughness: 0.85, map: this.knit("#ffffff", "#c9d0e0", 6) });
    const grey = this.mat({ color: "#a4a8ac", roughness: 0.8, map: this.knit("#ffffff", "#e2e4e6", 5) });
    const black = this.mat({ color: "#121212", roughness: 0.45 });
    const white = this.mat({ color: "#ecedea", roughness: 0.55 });
    const capMat = this.mat({ color: "#ffffff", roughness: 0.85, emissive: new THREE.Color("#2a2a2a") });
    const beard = this.mat({ color: "#4a3324", roughness: 0.95 });
    const hair = this.mat({ color: "#3a281c", roughness: 0.95 });
    const lens = this.mat({ color: "#050505", roughness: 0.08, metalness: 0.4 });
    const sole = this.mat({ color: "#d9d9d6", roughness: 0.8 });
    const glove = this.mat({ color: "#fafaf7", roughness: 0.6 });
    // torso (polo) and hips (pants)
    const chest = new THREE.Group(); chest.name = "chest"; this.add(chest); this.parts.chest = chest;
    this.mesh(this.geo(ellipseLathe([[0.001, -0.01], [0.148, -0.005], [0.152, 0.1], [0.165, 0.22], [0.178, 0.32], [0.176, 0.38], [0.15, 0.43], [0.09, 0.465], [0.055, 0.475], [0.001, 0.476]], (y) => 0.7 - Math.max(0, y - 0.1) * 0.18)), navy, "polo", chest);
    const collar = this.mesh(this.geo(new THREE.TorusGeometry(0.06, 0.016, 8, 24)), navy, "collar", chest);
    collar.rotation.x = Math.PI / 2 - 0.35; collar.position.set(0, 0.465, 0.012); collar.scale.set(1, 0.85, 1);
    const plack = this.mesh(this.geo(new THREE.BoxGeometry(0.03, 0.11, 0.01)), this.mat({ color: "#18213d", roughness: 0.8 }), "placket", chest);
    plack.position.set(0, 0.4, 0.103); plack.rotation.x = -0.32;
    for (let i = 0; i < 2; i++) { const b = this.mesh(this.geo(new THREE.CylinderGeometry(0.006, 0.006, 0.004, 10)), white, "button" + i, chest); b.rotation.x = Math.PI / 2 - 0.32; b.position.set(0, 0.42 - i * 0.04, 0.108 + i * 0.012); }
    const hips = new THREE.Group(); hips.name = "hips"; this.add(hips); this.parts.hips = hips;
    this.mesh(this.geo(ellipseLathe([[0.001, -0.15], [0.1, -0.145], [0.152, -0.09], [0.162, 0.0], [0.155, 0.075], [0.001, 0.076]], () => 0.72)), grey, "pants", hips);
    const belt = this.mesh(this.geo(new THREE.CylinderGeometry(0.158, 0.158, 0.038, 28, 1, true)), black, "belt", hips);
    belt.scale.z = 0.73; belt.position.y = 0.058;
    const buckle = this.mesh(this.geo(new THREE.BoxGeometry(0.038, 0.03, 0.01)), this.mat({ color: "#8d8f92", metalness: 0.8, roughness: 0.3 }), "buckle", hips);
    buckle.position.set(0, 0.058, 0.116);
    // limbs (unit-length, re-stretched each frame)
    const cyl = (rt: number, rb: number) => this.geo(new THREE.CylinderGeometry(rt, rb, 1, 14));
    const ball = (r: number) => this.geo(new THREE.SphereGeometry(r, 16, 12));
    for (const s of ["L", "R"]) {
      this.mesh(cyl(0.088, 0.064), grey, "thigh" + s);
      this.mesh(cyl(0.064, 0.056), grey, "shin" + s);
      this.mesh(ball(0.066), grey, "knee" + s);
      this.mesh(ball(0.057), navy, "shoulder" + s);
      this.mesh(cyl(0.058, 0.056), navy, "sleeve" + s);
      this.mesh(cyl(0.046, 0.04), skin, "upper" + s);
      this.mesh(ball(0.041), skin, "elbow" + s);
      this.mesh(cyl(0.039, 0.03), skin, "fore" + s);
      // shoe: white upper on a light sole
      const shoe = new THREE.Group(); shoe.name = "shoe" + s; this.add(shoe); this.parts["shoe" + s] = shoe;
      const up = this.mesh(this.geo(new THREE.CapsuleGeometry(0.047, 0.17, 6, 14)), white, "shoeUpper" + s, shoe);
      up.rotation.x = Math.PI / 2; up.scale.set(1.08, 1, 0.82); up.position.set(0, 0.045, 0.125);
      const so = this.mesh(this.geo(new THREE.BoxGeometry(0.098, 0.018, 0.285)), sole, "sole" + s, shoe);
      so.position.set(0, 0.009, 0.125);
      const lace = this.mesh(this.geo(new THREE.BoxGeometry(0.04, 0.012, 0.09)), this.mat({ color: "#e4e4e0", roughness: 0.7 }), "laces" + s, shoe);
      lace.position.set(0, 0.086, 0.17); lace.rotation.x = 0.28;
    }
    // hands: white glove on the lead (left) hand with a dark tab, bare trail hand
    const handG = this.geo(new THREE.SphereGeometry(0.045, 16, 12));
    const hl = new THREE.Group(); hl.name = "handL"; this.add(hl); this.parts.handL = hl;
    const gl = this.mesh(handG, glove, "glove", hl); gl.scale.set(0.95, 1.25, 0.85);
    const tab = this.mesh(this.geo(new THREE.BoxGeometry(0.03, 0.022, 0.012)), black, "gloveTab", hl); tab.position.set(0.0, 0.03, -0.038);
    const hr = new THREE.Group(); hr.name = "handR"; this.add(hr); this.parts.handR = hr;
    const sk = this.mesh(handG, skin, "handSkin", hr); sk.scale.set(0.92, 1.2, 0.85);
    // neck + head
    this.mesh(cyl(0.052, 0.058), skin, "neck");
    const head = new THREE.Group(); head.name = "head"; this.add(head); this.parts.head = head;
    const skull = this.mesh(this.geo(new THREE.SphereGeometry(0.1, 28, 20)), skin, "skull", head); skull.scale.set(0.9, 1.08, 1.0);
    const bd = this.mesh(this.geo(new THREE.SphereGeometry(0.103, 28, 16, Math.PI * 0.5 - 1.35, 2.7, Math.PI * 0.6, Math.PI * 0.33)), beard, "beard", head);
    bd.scale.set(0.92, 1.08, 1.04);
    const mus = this.mesh(this.geo(new THREE.BoxGeometry(0.05, 0.011, 0.012)), beard, "mustache", head); mus.position.set(0, -0.032, 0.098);
    const hr2 = this.mesh(this.geo(new THREE.SphereGeometry(0.103, 24, 12, 0, Math.PI * 2, Math.PI * 0.3, Math.PI * 0.28)), hair, "hair", head); hr2.scale.set(0.9, 1.08, 0.98); hr2.position.z = -0.004;
    const nose = this.mesh(this.geo(new THREE.ConeGeometry(0.016, 0.038, 10)), skin, "nose", head); nose.rotation.x = Math.PI / 2 + 0.5; nose.position.set(0, 0.0, 0.103);
    for (const sx of [-1, 1]) { const e = this.mesh(this.geo(new THREE.SphereGeometry(0.022, 10, 8)), skin, "ear" + sx, head); e.scale.set(0.5, 1, 0.8); e.position.set(sx * 0.091, 0.005, -0.005); }
    // wayfarers
    const glasses = new THREE.Group(); glasses.name = "sunglasses"; head.add(glasses); this.parts.glasses = glasses;
    for (const sx of [-1, 1]) {
      const l = this.mesh(this.geo(new THREE.BoxGeometry(0.042, 0.028, 0.008)), lens, "lens" + sx, glasses); l.position.set(sx * 0.031, 0.02, 0.097); l.rotation.y = sx * 0.12;
      const fr = this.mesh(this.geo(new THREE.BoxGeometry(0.05, 0.009, 0.011)), black, "frameTop" + sx, glasses); fr.position.set(sx * 0.031, 0.036, 0.098); fr.rotation.y = sx * 0.12;
      const arm = this.mesh(this.geo(new THREE.BoxGeometry(0.006, 0.008, 0.1)), black, "temple" + sx, glasses); arm.position.set(sx * 0.086, 0.03, 0.045);
    }
    const br = this.mesh(this.geo(new THREE.BoxGeometry(0.016, 0.006, 0.008)), black, "bridge", glasses); br.position.set(0, 0.027, 0.101);
    // white curved-brim cap
    const cap = this.mesh(this.geo(new THREE.SphereGeometry(0.106, 32, 14, 0, Math.PI * 2, 0, Math.PI * 0.5)), capMat, "cap", head);
    cap.scale.set(0.95, 0.88, 1.03); cap.position.set(0, 0.038, -0.003);
    const band = this.mesh(this.geo(new THREE.CylinderGeometry(0.101, 0.101, 0.022, 32, 1, true)), capMat, "capBand", head);
    band.scale.set(0.95, 1, 1.03); band.position.set(0, 0.04, -0.003);
    const brimG = this.geo(new THREE.CircleGeometry(0.1, 32, 0, Math.PI));
    { const p = brimG.attributes.position!; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setZ(i, x * x * 2.4 + y * y * 0.3); } brimG.computeVertexNormals(); }
    const brim = this.mesh(brimG, capMat, "brim", head);
    (brim.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    brim.rotation.x = Math.PI / 2 + 0.12; brim.scale.set(0.92, 0.78, 1); brim.position.set(0, 0.045, 0.062);
    const btn = this.mesh(this.geo(new THREE.SphereGeometry(0.009, 8, 6)), capMat, "capButton", head); btn.position.set(0, 0.13, -0.003);
    // clubs
    for (const c of ["driver", "wood", "iron", "wedge", "putter"] as ClubCat[]) this.clubs.set(c, this.buildClub(c));
  }

  private buildClub(cat: ClubCat): THREE.Group {
    const g = new THREE.Group(); g.name = "club-" + cat; g.visible = false; this.add(g);
    const L = STANCES[cat].clubLen;
    const graphite = cat === "driver" || cat === "wood";
    const shaftM = this.mat(graphite ? { color: "#1d1d20", roughness: 0.35, metalness: 0.3 } : { color: "#c9ccd0", roughness: 0.22, metalness: 0.95 });
    const gripM = this.mat({ color: "#202022", roughness: 0.9 });
    const shaft = this.mesh(this.geo(new THREE.CylinderGeometry(0.0062, 0.0045, L - 0.24, 10)), shaftM, "shaft-" + cat, g); shaft.position.y = -0.24 - (L - 0.24) / 2;
    const grip = this.mesh(this.geo(new THREE.CylinderGeometry(0.0125, 0.0095, 0.28, 12)), gripM, "grip-" + cat, g); grip.position.y = -0.1;
    const anc = clubAnchor(cat, L);
    if (cat === "driver" || cat === "wood") {
      const s = cat === "driver" ? 1 : 0.72;
      const crown = this.mat({ color: "#16171a", roughness: 0.22, metalness: 0.5 });
      const head = this.mesh(this.geo(new THREE.SphereGeometry(0.06, 28, 18)), crown, "head-" + cat, g);
      head.scale.set(0.95 * s, 0.52 * s, 1.0 * s); head.position.set(-0.052 * s, anc.y + 0.032 * s, anc.z);
      const face = this.mesh(this.geo(new THREE.BoxGeometry(0.006, 0.045 * s, 0.085 * s)), this.mat({ color: "#9aa0a6", metalness: 0.9, roughness: 0.35 }), "face-" + cat, g);
      face.position.set(0.002, anc.y + 0.026 * s, anc.z);
      const hosel = this.mesh(this.geo(new THREE.CylinderGeometry(0.008, 0.009, 0.05, 10)), crown, "hosel-" + cat, g); hosel.position.set(-0.01, anc.y + 0.045, 0.0);
    } else if (cat === "putter") {
      const pm = this.mat({ color: "#2a2b2e", metalness: 0.6, roughness: 0.35 });
      const head = this.mesh(this.geo(new THREE.CylinderGeometry(0.045, 0.045, 0.11, 24, 1, false, 0, Math.PI)), pm, "head-putter", g);
      head.rotation.set(Math.PI / 2, 0, Math.PI / 2); head.scale.set(1, 1, 0.55); head.position.set(-0.002, anc.y + 0.012, anc.z);
      const line = this.mesh(this.geo(new THREE.BoxGeometry(0.035, 0.002, 0.004)), this.mat({ color: "#ffffff", roughness: 0.5 }), "putterLine", g); line.position.set(-0.022, anc.y + 0.026, anc.z);
      const hosel = this.mesh(this.geo(new THREE.CylinderGeometry(0.005, 0.005, 0.05, 8)), pm, "hosel-putter", g); hosel.position.set(-0.004, anc.y + 0.03, 0.01); hosel.rotation.x = 0.4;
    } else {
      const chrome = this.mat({ color: "#d4d7db", metalness: 1, roughness: 0.18 });
      const blade = this.mesh(this.geo(new THREE.BoxGeometry(0.016, 0.048, 0.078)), chrome, "head-" + cat, g);
      blade.position.set(-0.006, anc.y + 0.024, anc.z);
      blade.rotation.z = cat === "wedge" ? 0.85 : 0.5; // loft
      const hosel = this.mesh(this.geo(new THREE.CylinderGeometry(0.0075, 0.0085, 0.06, 10)), chrome, "hosel-" + cat, g); hosel.position.set(-0.004, anc.y + 0.04, 0.0);
    }
    return g;
  }

  setClub(cat: ClubCat): void {
    this.cat = cat;
    this.anim.setClub(cat);
    for (const [c, g] of this.clubs) g.visible = c === cat;
  }
  /** Stand Tanner at address to the ball: ball = world point (ground), yaw = aim yaw (game convention, aim dir = (sin, 0, -cos)). */
  placeAtBall(ball: { x: number; y: number; z: number }, yaw: number, heightAt?: (x: number, z: number) => number): void {
    const cal = calibrate(this.cat);
    const phi = Math.PI / 2 - yaw;
    this.rotation.set(0, phi, 0);
    const c = Math.cos(phi), s = Math.sin(phi);
    // local -> world: x' = x c + z s, z' = -x s + z c
    const bx = cal.ballLocal.x * c + cal.ballLocal.z * s, bz = -cal.ballLocal.x * s + cal.ballLocal.z * c;
    this.position.set(ball.x - bx, ball.y, ball.z - bz);
    const ox = this.position.x, oz = this.position.z, oy = ball.y;
    this.ground = heightAt ? (lx, lz) => { const v = heightAt(ox + lx * c + lz * s, oz - lx * s + lz * c) - oy; return Number.isFinite(v) ? Math.max(-0.35, Math.min(0.35, v)) : 0; } : () => 0;
    this.updateMatrixWorld(true);
  }
  update(dt: number): boolean {
    const hit = this.anim.update(dt);
    this.applyPose(this.anim.current());
    return hit;
  }
  applyPose(pose: Pose): void {
    const j = solvePose(pose, this.cat, this.ground);
    this.joints = j;
    const p = this.parts;
    p.chest!.position.copy(j.spine); p.chest!.quaternion.copy(j.chestQ);
    p.hips!.position.copy(j.spine); p.hips!.quaternion.copy(j.pelvisQ);
    for (const s of ["L", "R"] as const) {
      const L = s === "L";
      const hip = L ? j.hipL : j.hipR, knee = L ? j.kneeL : j.kneeR, ank = L ? j.ankL : j.ankR;
      seg(p["thigh" + s]!, hip, knee); seg(p["shin" + s]!, knee, ank); p["knee" + s]!.position.copy(knee);
      const sh = L ? j.shL : j.shR, el = L ? j.elL : j.elR, hd = L ? j.hL : j.hR;
      p["shoulder" + s]!.position.copy(sh);
      seg(p["upper" + s]!, sh, el);
      seg(p["sleeve" + s]!, sh, sh.clone().lerp(el, 0.52));
      p["elbow" + s]!.position.copy(el);
      seg(p["fore" + s]!, el, hd);
      const shoe = p["shoe" + s]!; shoe.position.copy(L ? j.heelL : j.heelR); shoe.quaternion.copy(L ? j.footQL : j.footQR);
      const hand = p["hand" + s]!; hand.position.copy(hd); hand.quaternion.copy(j.clubQ);
    }
    seg(p.neck!, j.neck, j.head.clone().lerp(j.neck, 0.35));
    p.head!.position.copy(j.head).add(V(0, 0.075, 0.02).applyQuaternion(j.headQ)); p.head!.quaternion.copy(j.headQ);
    const club = this.clubs.get(this.cat)!;
    // club origin = lead-hand grip point (the grip runs ~4 cm above it)
    club.position.copy(j.gripL); club.quaternion.copy(j.clubQ);
  }
  /** World position of the clubhead (face centre). */
  clubHeadWorld(): THREE.Vector3 { return this.joints.clubHead.clone().applyMatrix4(this.matrixWorld); }
  dispose(): void {
    this.removeFromParent();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.geos = []; this.mats = []; this.texs = [];
  }
  get disposableCounts(): { geometries: number; materials: number } { return { geometries: this.geos.length, materials: this.mats.length }; }
}
