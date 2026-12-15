// Hole 8 "eagle cam": a once-per-round, skippable ~4.6 s cutaway to the resident bald eagle pair gliding by their golden cottonwood
// (tree, pond mirror and the Bitterroots behind them, like the user's photo). Starts only from the aim state after the ball first comes
// to rest on / near the hole 8 green, so it can never interrupt address, a swing or a ball in the air; when it ends (or is skipped) the
// view cuts back, under the dark layer, to exactly the camera it left. Obeys Settings > Hole flyovers (sf-flyover).
// Pure math + state (no DOM / three.js): unit tested in tests/eagle-cam.test.ts.
import type { EV3 } from "./eagles";

export interface CamPose { pos: EV3; look: EV3 }
export const ECAM = {
  near: 40, // m from the pin: "on or near the green"
  fadeOut0: 0.3, // s dip to dark from the game view
  track: 4.6, // s on the eagles (first part fades up from dark)
  fadeUp: 0.4, // s up from dark onto the eagles
  fadeOut: 0.35, // s dip to dark at the end
  fadeIn: 0.4, // s up from dark on the restored game camera
  skipFade: 0.22,
  back: 2.9, // m (horizontal) the lens rides behind the near bird, on its line home to the tree (landscape)
  side: -1.7, // m to one side (the bird shows right of the crown, away from the bottom-left caption card) (landscape)
  up: 3.0, // m above it: ~40 deg down onto its back (~25 deg even in the descending glide), so both spread wings read in planform (landscape)
  backP: 4.9, sideP: 0.4, upP: 5.2, // portrait phones: ~6.7 m behind and ~43 deg above (~25 deg even in the nose-down glide home): both spread wings in planform, the crown mid-frame beyond
  maxDown: 26, maxDownP: 28, // deg: the steepest the lens looks down (the tall phone frame keeps the peaks in its top third even at 28)
  fov: 62, fovP: 74, // deg (vertical) during the cutaway: wide enough for the bird, the crown and the peaks above them
  minAgl: 3, // m: the lens never comes nearer the ground than this
  treeNear: 24, // m: any part of the crown nearer the lens than this is a foreground blob
} as const;

/** once per round; only hole 8 in 18-hole play, only when the ball has come to rest near the green, only when enabled */
export class EagleCamLog {
  played = false;
  shouldQueue(o: { hole: number; round: boolean; enabled: boolean; toPin: number; holed: boolean; penalty: boolean }): boolean {
    return !this.played && o.enabled && o.round && o.hole === 8 && !o.holed && !o.penalty && o.toPin <= ECAM.near;
  }
  /** the game state it may start from: plain aim, nothing else running */
  static canStart(o: { mode: string; replay: boolean; flyover: boolean; overlay: boolean }): boolean { return o.mode === "aim" && !o.replay && !o.flyover && !o.overlay; }
  reset(): void { this.played = false; }
}

/** the cottonwood crown's middle: what the shot looks toward (the pair's home) */
export function crownMid(tree: { x: number; y0: number; h: number; z: number }): EV3 { return { x: tree.x, y: tree.y0 + tree.h * 0.62, z: tree.z }; }
/**
 * The tracking shot: the pair gliding home across the pond to their cottonwood. The lens rides behind the trailing (near) bird on its line to the
 * tree, with the lead gliding ahead toward the golden crown, the mirror pond under it and the Bitterroots behind. Landscape: ~5.5 m off, a little above
 * and to one side (the near bird ~20 % of frame width, the crown mid-frame beside it). Portrait phones: ~6.7 m behind and ~43 deg above, both wings
 * in planform, the bird in the lower-middle (clear of the caption) with the crown mid-frame beyond it and the peaks in the top third. `home` = crownMid(tree). Lens FOV: ECAM.fov / ECAM.fovP.
 */
export function eagleCamPose(lead: EV3, trail: EV3, yaw: number, center: { x: number; z: number }, ground: (x: number, z: number) => number, t: number, portrait = false, home?: EV3): CamPose {
  const N = trail;
  const H = home ?? { x: N.x + Math.cos(yaw) * 50, y: N.y - 15, z: N.z + Math.sin(yaw) * 50 };
  void center;
  let hx = H.x - N.x, hz = H.z - N.z; const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;
  const px = -hz, pz = hx; // always the same side of the line home (never flips mid-shot)
  const back = (portrait ? ECAM.backP : ECAM.back) - t * 0.08, side = portrait ? ECAM.sideP : ECAM.side, up = portrait ? ECAM.upP : ECAM.up;
  const pos = { x: N.x - hx * back + px * side, y: N.y + up, z: N.z - hz * back + pz * side };
  pos.y = Math.max(pos.y, ground(pos.x, pos.z) + ECAM.minAgl);
  // aim between the near bird and the crown: the bird in the lower-middle, the tree mid-frame beyond it
  const u = (q: EV3) => { const x = q.x - pos.x, y = q.y - pos.y, z = q.z - pos.z, l = Math.hypot(x, y, z) || 1; return { x: x / l, y: y / l, z: z / l }; };
  const a = u(N), b = u(H), w = portrait ? 0.3 : 0.15; // mostly toward the crown: the horizon and the Bitterroots stay in the top of the frame
  const dx = a.x * w + b.x * (1 - w), dz = a.z * w + b.z * (1 - w), dh = Math.hypot(dx, dz) || 1;
  const dy = Math.max(a.y * w + b.y * (1 - w), -dh * Math.tan(((portrait ? ECAM.maxDownP : ECAM.maxDown) * Math.PI) / 180)); // never steeper: the peaks stay in the top of the frame
  const look = { x: pos.x + dx * 10, y: pos.y + dy * 10, z: pos.z + dz * 10 };
  return { pos, look };
}

/** where a world point lands in a view (x, y in -1..1 when in frame; null behind the lens) */
export function project(p: CamPose, q: EV3, fovDeg: number, aspect: number): { x: number; y: number; d: number } | null {
  let fx = p.look.x - p.pos.x, fy = p.look.y - p.pos.y, fz = p.look.z - p.pos.z; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
  let rx = -fz, rz = fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
  const ux = -rz * fy, uy = fx * rz - fz * rx, uz = rx * fy;
  const vx = q.x - p.pos.x, vy = q.y - p.pos.y, vz = q.z - p.pos.z;
  const zc = vx * fx + vy * fy + vz * fz; if (zc <= 0.1) return null;
  const tv = Math.tan((fovDeg * Math.PI) / 360);
  return { x: (vx * rx + vz * rz) / (zc * tv * aspect), y: (vx * ux + vy * uy + vz * uz) / (zc * tv), d: Math.hypot(vx, vy, vz) };
}

/** how the cottonwood sits in a view: "fg" (close to the lens, or its crown in the bottom of the frame: a foreground blob), "bg" (beyond the birds, mid-frame), "out" */
export function treeInView(p: CamPose, tree: { x: number; y0: number; h: number; z: number; r?: number }, fov: number, aspect: number): "fg" | "bg" | "out" {
  const dx = tree.x - p.pos.x, dz = tree.z - p.pos.z, dl = Math.hypot(dx, dz) || 1, sx = -dz / dl, sz = dx / dl, R = tree.r ?? tree.h * 0.3;
  let seen = false;
  for (const hf of [0.4, 0.7, 1]) for (const k of [-1, 0, 1]) {
    const s = project(p, { x: tree.x + sx * R * k, y: tree.y0 + tree.h * hf, z: tree.z + sz * R * k }, fov, aspect);
    if (!s || Math.abs(s.x) > 1.05 || s.y < -1.05 || s.y > 1.05) continue;
    if (s.d < ECAM.treeNear) return "fg";
    seen = true;
  }
  const c = project(p, crownMid(tree), fov, aspect);
  if (seen && c && Math.abs(c.x) < 1 && c.y < -0.62) return "fg"; // crown sitting in the bottom of the frame
  return seen ? "bg" : "out";
}

/** the cottonwood's screen box (trunk base to crown top, crown width) in a view, or null when it is out of shot */
export function treeBox(p: CamPose, tree: { x: number; y0: number; h: number; z: number; r?: number }, fov: number, aspect: number): { x0: number; x1: number; y0: number; y1: number } | null {
  const dx = tree.x - p.pos.x, dz = tree.z - p.pos.z, dl = Math.hypot(dx, dz) || 1, sx = -dz / dl, sz = dx / dl, R = tree.r ?? tree.h * 0.3;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, n = 0;
  for (const hf of [0, 0.35, 0.62, 1]) for (const k of hf === 0 ? [0] : [-1, 0, 1]) {
    const s = project(p, { x: tree.x + sx * R * k, y: tree.y0 + tree.h * hf, z: tree.z + sz * R * k }, fov, aspect); if (!s) continue;
    n++; x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x); y0 = Math.min(y0, s.y); y1 = Math.max(y1, s.y);
  }
  return n && x1 > -1 && x0 < 1 && y1 > -1 && y0 < 1 ? { x0, x1, y0, y1 } : null;
}
/** the near bird (screen x, y) sitting over the trunk / crown: in front of its own tree, lost against it */
export function overTree(q: { x: number; y: number }, box: { x0: number; x1: number; y0: number; y1: number } | null, aspect: number): boolean {
  if (!box) return false; const m = 0.05, mx = 0.08 / Math.min(1, aspect);
  return q.x > box.x0 - mx && q.x < box.x1 + mx && q.y > box.y0 - m && q.y < box.y1 + m;
}
/** under the caption card (bottom-left in landscape, across the bottom on portrait phones) */
export function underCaption(q: { x: number; y: number }, portrait: boolean): boolean { return portrait ? q.y < -0.52 : q.x < -0.28 && q.y < -0.42; }

export interface ECamPair { centroid(c: number): EV3; yaw(c: number): number; state(i: 0 | 1, c: number): { pos: EV3; mode: string; yaw: number; bank?: number }; soaring(c: number): boolean; birds: readonly { tSoar: number; tLand: number }[] }
/**
 * The eagle clock to cut in at: over the pair's flight, the 4.6 s shot that tells "flying home across the pond to their tree": both birds in frame,
 * the lead heading for the tree, the cottonwood beyond them mid-frame (never close, never low in frame, never over the near bird). Any shot with the crown
 * in the foreground is hard-rejected (portrait phones included).
 */
export function pickEagleCamClock(pair: ECamPair, tree: { x: number; y0: number; h: number; z: number; r?: number }, center: { x: number; z: number }, ground: (x: number, z: number) => number, portrait = false): number {
  const fov = portrait ? ECAM.fovP : ECAM.fov, aspect = portrait ? 0.46 : 16 / 9, b = pair.birds[0]!, H = crownMid(tree), R = tree.r ?? tree.h * 0.3, tv0 = Math.tan((fov * Math.PI) / 360);
  let best = b.tSoar + 3, bs = -Infinity;
  for (let c = b.tSoar + 3; c < b.tLand + 6; c += 0.25) {
    let sc = 0;
    for (let k = 0; k <= 23; k++) {
      const t = (k / 23) * ECAM.track;
      const sA = pair.state(0, c + t), sB = pair.state(1, c + t);
      if (sA.mode === "perch" || sB.mode === "perch" || sA.mode === "takeoff" || sB.mode === "takeoff") { sc -= 50; continue; }
      const A = sA.pos, B = sB.pos, p = eagleCamPose(A, B, pair.yaw(c + t), center, ground, t, portrait, H);
      const nb = project(p, B, fov, aspect), lb = project(p, A, fov, aspect);
      if (!nb || Math.abs(nb.x) > 0.8 || Math.abs(nb.y) > 0.8) sc -= 6;
      if (!lb || Math.abs(lb.x) > 0.85 || Math.abs(lb.y) > 0.85) sc -= 4;
      if (nb && overTree(nb, treeBox(p, tree, fov, aspect), aspect)) sc -= 8; // the near bird never in front of the crown / trunk
      if (nb && underCaption(nb, portrait)) sc -= 8; // ...nor under the caption
      if (lb && underCaption(lb, portrait)) sc -= 2;
      if (Math.abs(sB.bank ?? 0) > 0.25) sc -= 4 * (Math.abs(sB.bank ?? 0) - 0.25) / 0.1; // banked hard in the turn its near wing points at the lens: wait for the straight glide
      const v = treeInView(p, tree, fov, aspect);
      if (v === "fg") { sc = -Infinity; break; } // hard reject (both orientations): the crown is never a foreground blob
      const pc = project(p, H, fov, aspect);
      if (v === "bg" && pc && Math.abs(pc.x) < 0.75 && pc.y > -0.55 && pc.y < 0.65) {
        sc += 2;
        // never over the near bird: the crown's screen disc clear of it
        const rr = R / (pc.d * tv0);
        if (nb && Math.hypot((nb.x - pc.x) * aspect, nb.y - pc.y) < rr + 0.18) sc -= 3;
        void rr;
      } else sc -= 1;
      const dx = H.x - A.x, dz = H.z - A.z, dl = Math.hypot(dx, dz) || 1;
      if ((Math.cos(sA.yaw) * dx + Math.sin(sA.yaw) * dz) / dl > 0.6) sc += 1; // the lead is heading home
      if (sA.mode === "land") sc += 1.5; // ...on its glide home to the perch
    }
    if (sc > bs) { bs = sc; best = c; }
  }
  return best;
}

export type ECamPhase = "out0" | "track" | "out" | "in" | "done";
export interface ECamFrame { phase: ECamPhase; /** null: the game camera (restored) */ pose: CamPose | null; fade: number; caption: number; /** the frame the view cuts to the eagles */ cutIn: boolean; /** the frame the view cuts back (restore the saved camera exactly) */ cutBack: boolean }

export class EagleCamRun {
  phase: ECamPhase = "out0";
  t = 0;
  private outDur: number = ECAM.fadeOut; private outFrom = 0;
  constructor(private pose: (t: number) => CamPose) {}
  get running(): boolean { return this.phase !== "done"; }
  /** tap / Space / Esc: straight to the dip back */
  skip(): void {
    if (this.phase === "out0") { // not on the eagles yet: just fade back up from where the dip is, nothing to restore
      const F = this.fadeNow(); let lo = 0, hi = 1; for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (1 - m * m * (3 - 2 * m) > F) lo = m; else hi = m; }
      this.phase = "in"; this.t = ECAM.fadeIn * (lo + hi) / 2; return;
    } // not on the eagles yet: just fade back up, nothing to restore
    if (this.phase === "track") { this.outFrom = this.fadeNow(); this.outDur = ECAM.skipFade; this.phase = "out"; this.t = 0; }
  }
  private fadeNow(): number {
    const s = (u: number) => { u = Math.min(1, Math.max(0, u)); return u * u * (3 - 2 * u); };
    if (this.phase === "out0") return s(this.t / ECAM.fadeOut0);
    if (this.phase === "track") return 1 - s(this.t / ECAM.fadeUp);
    return 0;
  }
  abort(): void { this.phase = "done"; }
  step(dt: number): ECamFrame {
    const s = (u: number) => { u = Math.min(1, Math.max(0, u)); return u * u * (3 - 2 * u); };
    let cutIn = false, cutBack = false;
    const wasOut0 = this.phase === "out0";
    this.t += Math.max(0, dt);
    if (this.phase === "out0" && this.t >= ECAM.fadeOut0) { this.t -= ECAM.fadeOut0; this.phase = "track"; cutIn = true; }
    if (this.phase === "track" && this.t >= ECAM.track) { this.t -= ECAM.track; this.phase = "out"; this.outFrom = 0; this.outDur = ECAM.fadeOut; }
    if (this.phase === "out" && this.t >= this.outDur) { this.t = Math.min(this.t - this.outDur, ECAM.fadeIn); this.phase = "in"; cutBack = true; }
    if (this.phase === "in" && this.t >= ECAM.fadeIn) { this.t = 0; this.phase = "done"; }
    void wasOut0;
    let pose: CamPose | null = null, fade = 0, caption = 0;
    if (this.phase === "out0") fade = s(this.t / ECAM.fadeOut0);
    else if (this.phase === "track") { pose = this.pose(this.t); fade = 1 - s(this.t / ECAM.fadeUp); caption = s((this.t - 0.4) / 0.6) * (1 - s((this.t - ECAM.track + 0.7) / 0.6)); }
    else if (this.phase === "out") { pose = this.pose(ECAM.track); const u = this.t / this.outDur; fade = this.outFrom + (1 - this.outFrom) * s(u); }
    else if (this.phase === "in") fade = 1 - s(this.t / ECAM.fadeIn);
    return { phase: this.phase, pose, fade, caption, cutIn, cutBack };
  }
}
