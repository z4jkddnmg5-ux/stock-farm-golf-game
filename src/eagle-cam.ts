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
  back: 3.0, // m the lens sits behind the trailing bird
  side: 2.4, // m beside it (toward the inside of their circle)
  minAgl: 3, // m: the lens never comes nearer the ground than this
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

/**
 * The tracking shot. Landscape: ~3 m behind and ~2.5 m beside the trailing bird at the pair's altitude, looking along their line, so the near bird
 * fills ~20-30 % of the frame width and its partner glides ahead in the same frame. Portrait phones (a narrow frame): ~5 m ahead of and just beside the
 * lead bird, looking back down their line, so the lead fills the frame head-on and its partner follows soft in the background.
 */
export function eagleCamPose(lead: EV3, trail: EV3, yaw: number, center: { x: number; z: number }, ground: (x: number, z: number) => number, t: number, portrait = false): CamPose {
  const fx = Math.cos(yaw), fz = Math.sin(yaw);
  let ix = -fz, iz = fx; // toward the inside of their circle
  if (ix * (center.x - trail.x) + iz * (center.z - trail.z) < 0) { ix = -ix; iz = -iz; }
  let pos: EV3, look: EV3;
  if (!portrait) {
    const back = ECAM.back - t * 0.12, side = ECAM.side + t * 0.08;
    pos = { x: trail.x - fx * back + ix * side, y: trail.y + 0.55, z: trail.z - fz * back + iz * side };
    look = { x: trail.x + fx * 3.6, y: trail.y - 0.1, z: trail.z + fz * 3.6 }; // the near bird a little left / right of centre, wingtips in frame
  } else {
    const ahead = 4.6 - t * 0.1, side = -1.9; // ahead of the lead, a little to the outside (its partner flies the inner line, so it shows beside it, not hidden behind it) and above (the spread wings read from on top), looking back down their line
    pos = { x: lead.x + fx * ahead + ix * side, y: lead.y + 1.5, z: lead.z + fz * ahead + iz * side };
    look = { x: lead.x + (trail.x - lead.x) * 0.09, y: lead.y - 0.3 + (trail.y - lead.y) * 0.09, z: lead.z + (trail.z - lead.z) * 0.09 };
  }
  pos.y = Math.max(pos.y, ground(pos.x, pos.z) + ECAM.minAgl);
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

/** how the cottonwood sits in a view: "fg" (any part of its crown close or in the lower frame: a foreground blob), "bg" (behind the birds), "out" */
export function treeInView(p: CamPose, tree: { x: number; y0: number; h: number; z: number; r?: number }, fov: number, aspect: number): "fg" | "bg" | "out" {
  const dx = tree.x - p.pos.x, dz = tree.z - p.pos.z, dl = Math.hypot(dx, dz) || 1, sx = -dz / dl, sz = dx / dl, R = tree.r ?? tree.h * 0.3;
  let seen = false;
  for (const hf of [0.4, 0.7, 1]) for (const k of [-1, 0, 1]) {
    const s = project(p, { x: tree.x + sx * R * k, y: tree.y0 + tree.h * hf, z: tree.z + sz * R * k }, fov, aspect);
    if (!s || Math.abs(s.x) > 1.1 || s.y < -1.1 || s.y > 1.1) continue;
    if (s.d < 30 || s.y < -0.3) return "fg";
    seen = true;
  }
  return seen ? "bg" : "out";
}

export interface ECamPair { centroid(c: number): EV3; yaw(c: number): number; state(i: 0 | 1, c: number): { pos: EV3; mode: string }; soaring(c: number): boolean; birds: readonly { tSoar: number; tLand: number }[] }
/**
 * The eagle clock to cut in at: over the soar laps, the 4.6 s shot whose frames keep both birds in shot and the cottonwood either behind the birds
 * (in the upper / middle frame, > 25 m away) or out of shot, never in the lower foreground.
 */
export function pickEagleCamClock(pair: ECamPair, tree: { x: number; y0: number; h: number; z: number }, center: { x: number; z: number }, ground: (x: number, z: number) => number, portrait = false): number {
  const fov = portrait ? 62 : 50, aspect = portrait ? 0.46 : 16 / 9, b = pair.birds[0]!;
  let best = b.tSoar + 3, bs = -Infinity;
  for (let c = b.tSoar + 3; c < b.tLand - ECAM.track - 4; c += 0.25) {
    let sc = 0;
    for (let t = 0; t <= ECAM.track; t += 0.5) {
      if (!pair.soaring(c + t)) { sc -= 50; continue; }
      const A = pair.state(0, c + t).pos, B = pair.state(1, c + t).pos, p = eagleCamPose(A, B, pair.yaw(c + t), center, ground, t, portrait);
      for (const q of [A, B]) { const s = project(p, q, fov, aspect); if (!s || Math.abs(s.x) > 0.85 || Math.abs(s.y) > 0.85) sc -= q === (portrait ? A : B) ? 6 : 2; }
      const tv = treeInView(p, tree, fov, aspect);
      sc += tv === "fg" ? -8 : tv === "bg" ? 1 : 0;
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
