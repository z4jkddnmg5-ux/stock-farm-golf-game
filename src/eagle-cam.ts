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
  dist: 4.5, // m the lens sits behind the trailing bird (plus ~4 m to the side)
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

/** the tracking shot: just behind and beside the trailing bird at the pair's altitude, looking along their line as they glide in toward
 *  their golden cottonwood (the tree, the mirror pond and the Bitterroots ahead of them in the frame); the near bird fills ~20 % of the frame */
export function eagleCamPose(lead: EV3, trail: EV3, yaw: number, center: { x: number; z: number }, ground: (x: number, z: number) => number, t: number): CamPose {
  const fx = Math.cos(yaw), fz = Math.sin(yaw);
  let ix = -fz, iz = fx; // toward the inside of their circle
  if (ix * (center.x - trail.x) + iz * (center.z - trail.z) < 0) { ix = -ix; iz = -iz; }
  const back = ECAM.dist - t * 0.25, side = 4.2 + t * 0.15; // eases in a little closer over the shot
  const pos = { x: trail.x - fx * back + ix * side, y: (lead.y + trail.y) / 2 + 1.0, z: trail.z - fz * back + iz * side };
  pos.y = Math.max(pos.y, ground(pos.x, pos.z) + ECAM.minAgl);
  const look = { x: (lead.x + trail.x) / 2 + fx * 3, y: (lead.y + trail.y) / 2 - 1.2, z: (lead.z + trail.z) / 2 + fz * 3 };
  return { pos, look };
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
