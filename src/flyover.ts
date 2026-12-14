// Hole flyover: a short cinematic fly-in over the real hole before the tee shot (18-hole play only).
// Pure math + state, no DOM / three.js, so the path and the play-once / skip logic are unit-tested.
// The path is built from the hole's own data: the traced centreline (tee -> green), the lidar terrain height, the real
// lidar pines (clearance) and the pin. Feel follows the VR narrated flyover: centripetal-smooth line, slow push off the
// tee, steady cruise, gentle ease into the green; then a short dip to dark hands over to the normal tee camera.

import type { Course } from "./course";

export interface FlyV3 { x: number; y: number; z: number }
export interface FlyPose { pos: FlyV3; look: FlyV3 }
export interface FlyTree { x: number; z: number; y0: number; h: number; r: number }
export interface FlyCourseInput {
  tee: FlyV3;
  pin: FlyV3;
  /** traced hole centreline in the game frame (x, z), tee -> green */
  centerline: { x: number; z: number }[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** terrain height (game frame); must answer anywhere inside bounds */
  ground(x: number, z: number): number;
  trees: FlyTree[];
  /** traced fairway (satellite surfaces): bends the line through the middle of the real fairway between the sparse centreline vertices */
  isFairway?(x: number, z: number): boolean;
}

export const FLY = {
  step: 2, // m between dense path samples
  back: 34, // m behind the tee where the camera starts (shrunk to stay on the hole)
  margin: 6, // m inside the hole bounds
  startAgl: 17, // m above the smoothed ground at the start
  endAgl: 15, // m above the green at the end
  minAgl: 9, // never closer than this to the ground
  treeClear: 6, // m above any pine crown the camera passes over (plus its radius + 6 m sideways)
  treeSide: 16, // m beyond a crown's radius inside which the camera stays above that crown's top
  lookAhead: 78, // m along the line the camera looks
  stopShort: 40, // m short of the pin the camera comes to rest
  hold: 0.55, // s held on the green before the hand-off
  fadeOut: 0.4, // s dip to dark
  fadeIn: 0.5, // s up from dark on the tee camera
  skipFade: 0.24, // s dip to dark after a skip
} as const;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export function smooth01(a: number, b: number, x: number): number { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

/** Upper-envelope smoothing: max over +-w samples, then a triangle blur of the same width. The result never dips below the input. */
export function envelope(v: Float64Array, w: number): Float64Array {
  const n = v.length, mx = new Float64Array(n), out = new Float64Array(n);
  for (let i = 0; i < n; i++) { let m = -Infinity; for (let k = Math.max(0, i - w); k <= Math.min(n - 1, i + w); k++) m = Math.max(m, v[k]!); mx[i] = m; }
  for (let i = 0; i < n; i++) {
    let s = 0, ws = 0;
    for (let k = -w; k <= w; k++) { const j = i + k; if (j < 0 || j >= n) continue; const wt = w + 1 - Math.abs(k); s += mx[j]! * wt; ws += wt; }
    out[i] = s / ws;
  }
  return out;
}

function resample(pts: { x: number; z: number }[], step: number): { x: number; z: number }[] {
  const out = [pts[0]!];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, l = Math.hypot(b.x - a.x, b.z - a.z);
    let d = step - carry;
    while (d <= l) { const f = d / l; out.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }); d += step; }
    carry = l - (d - step);
  }
  const last = pts[pts.length - 1]!, lo = out[out.length - 1]!;
  if (Math.hypot(last.x - lo.x, last.z - lo.z) > step * 0.25) out.push({ ...last }); else out[out.length - 1] = { ...last };
  return out;
}

export interface FlyPath {
  /** camera travel time (s), before the hold + hand-off */
  flyDur: number;
  /** whole sequence length (s) when not skipped */
  total: number;
  /** dense samples: camera x, y, z and ground under it, every FLY.step m of the camera's horizontal travel (incl. the look-only tail) */
  xs: Float64Array; ys: Float64Array; zs: Float64Array; gy: Float64Array;
  /** look-target heights along the same samples */
  ly: Float64Array;
  /** length (m) of the line from the start to the pin, and where the camera stops on it */
  len: number; camEnd: number;
  sample(t: number): FlyPose;
}

/** The fly-in input for a loaded hole: its traced centreline, lidar terrain, real pines and the pin, from the chosen tee. */
export function flyInputFor(course: Course, teeId: string): FlyCourseInput {
  return {
    tee: course.teePos(teeId), pin: { ...course.pin },
    centerline: course.data.centerline.map(([u, v]) => ({ x: u, z: -v })),
    bounds: course.bounds,
    ground: (x, z) => course.heightAt(x, z),
    trees: [...course.trees, ...course.farTrees],
    isFairway: (x, z) => course.surfaceAt(x, z) === "fairway",
  };
}

/** Build the fly-in for one hole from its real data. */
export function buildFlyPath(c: FlyCourseInput): FlyPath {
  const b = c.bounds, m = FLY.margin;
  const inB = (x: number, z: number) => x > b.minX + m && x < b.maxX - m && z > b.minZ + m && z < b.maxZ - m;
  const tee = c.tee, pin = c.pin;
  // traced centreline points that lie ahead of this tee and short of the green (the line also runs back to the copper tee), ending on the pin
  const cl = c.centerline.length >= 2 ? c.centerline : [{ x: tee.x, z: tee.z }, { x: pin.x, z: pin.z }];
  const pinD = Math.hypot(pin.x - tee.x, pin.z - tee.z) || 1;
  const ax = (pin.x - tee.x) / pinD, az = (pin.z - tee.z) / pinD;
  const proj = (p: { x: number; z: number }) => (p.x - tee.x) * ax + (p.z - tee.z) * az;
  const coarse: { x: number; z: number }[] = [{ x: tee.x, z: tee.z }];
  for (const p of cl) { const f = proj(p); if (f > 25 && f < pinD - 25 && Math.hypot(p.x - pin.x, p.z - pin.z) > 25) coarse.push({ x: p.x, z: p.z }); }
  coarse.push({ x: pin.x, z: pin.z });
  coarse.sort((p, q) => proj(p) - proj(q));
  // refine through the middle of the real fairway: every 10 m along the line, the centroid of the traced fairway across it (within +-30 m)
  let line = coarse;
  if (c.isFairway) {
    const fine = resample(coarse, 10), out: { x: number; z: number }[] = [];
    const lat: number[] = [];
    for (let i = 0; i < fine.length; i++) {
      const p = fine[i]!, q = fine[Math.min(fine.length - 1, i + 1)]!, o = fine[Math.max(0, i - 1)]!;
      let tx = q.x - o.x, tz = q.z - o.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      let sum = 0, cnt = 0;
      for (let k = -30; k <= 30; k += 2) { const x = p.x - tz * k, z = p.z + tx * k; if (inB(x, z) && c.isFairway(x, z)) { sum += k; cnt++; } }
      const f = proj(p);
      const w = smooth01(30, 70, f) * (1 - smooth01(pinD - 60, pinD - 20, f)); // the tee and the green stay exact
      lat.push(cnt >= 4 ? (sum / cnt) * w : 0);
    }
    for (let i = 0; i < fine.length; i++) {
      let a2 = 0, n2 = 0; for (let k = -3; k <= 3; k++) { const j = i + k; if (j < 0 || j >= fine.length) continue; a2 += lat[j]!; n2++; }
      const p = fine[i]!, q = fine[Math.min(fine.length - 1, i + 1)]!, o = fine[Math.max(0, i - 1)]!;
      let tx = q.x - o.x, tz = q.z - o.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const k = i === 0 || i === fine.length - 1 ? 0 : a2 / n2;
      out.push({ x: p.x - tz * k, z: p.z + tx * k });
    }
    line = out;
  }
  // start behind the tee, opposite the first stretch of the line, kept on the hole
  const ahead = line.find((p) => Math.hypot(p.x - tee.x, p.z - tee.z) > 20) ?? line[line.length - 1]!;
  let dx = ahead.x - tee.x, dz = ahead.z - tee.z; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
  // how far back: the farthest spot (on the hole) whose opening view is not filled by tall pines standing right beside the lens
  const teeG = c.ground(tee.x, tee.z);
  let back = 4, bestCrowd = Infinity;
  for (let bk = FLY.back; bk >= 4; bk -= 3) {
    const sx = tee.x - dx * bk, sz = tee.z - dz * bk;
    if (!inB(sx, sz)) continue;
    const camY = Math.max(teeG, c.ground(sx, sz)) + FLY.startAgl;
    let crowd = 0;
    for (const t of c.trees) if (Math.hypot(t.x - sx, t.z - sz) < t.r + 20 && t.y0 + t.h > camY - 8) crowd++;
    if (crowd < bestCrowd) { bestCrowd = crowd; back = bk; }
    if (crowd === 0) break;
  }
  // still pines around the start (a tee cut into the woods): open from above their crowns instead of beside them
  let crownTop = -Infinity;
  { const sx = tee.x - dx * back, sz = tee.z - dz * back; for (const t of c.trees) if (Math.hypot(t.x - sx, t.z - sz) < t.r + 20) crownTop = Math.max(crownTop, t.y0 + t.h); }
  line.unshift({ x: tee.x - dx * back, z: tee.z - dz * back });
  // dense, smoothed horizontal line (moving average, window shrinking to 0 at both ends so the start and the pin stay put)
  const raw = resample(line, FLY.step);
  const W = 12; // +-24 m
  const pts = raw.map((p, i) => {
    const w = Math.min(W, i, raw.length - 1 - i);
    if (w <= 0) return { ...p };
    let sx = 0, sz = 0, n = 0;
    for (let k = -w; k <= w; k++) { const q = raw[i + k]!; sx += q.x; sz += q.z; n++; }
    return { x: sx / n, z: sz / n };
  });
  // keep every sample on the hole (smoothing can only pull inward, but be strict)
  for (const p of pts) { p.x = clamp(p.x, b.minX + m, b.maxX - m); p.z = clamp(p.z, b.minZ + m, b.maxZ - m); }
  const n = pts.length;
  const s = new Float64Array(n);
  for (let i = 1; i < n; i++) s[i] = s[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z);
  const len = s[n - 1]!;
  const camEnd = Math.max(len * 0.55, len - Math.min(FLY.stopShort, Math.max(18, len * 0.22)));
  // heights: ground, what the camera must clear (terrain + pines), the designed altitude profile; then an upper envelope keeps it smooth
  const gy = new Float64Array(n), req = new Float64Array(n);
  const holeLen = Math.max(60, len - back);
  const cruise = clamp(holeLen * 0.085, 24, 42);
  for (let i = 0; i < n; i++) {
    const p = pts[i]!; gy[i] = c.ground(p.x, p.z);
    let r = gy[i]! + FLY.minAgl;
    for (const t of c.trees) {
      if (Math.abs(t.x - p.x) > t.r + FLY.treeSide || Math.abs(t.z - p.z) > t.r + FLY.treeSide) continue;
      const hd = Math.hypot(t.x - p.x, t.z - p.z);
      if (hd < t.r + 6) r = Math.max(r, t.y0 + t.h + FLY.treeClear); // over a crown: well clear of it
      else if (hd < t.r + FLY.treeSide) r = Math.max(r, t.y0 + t.h + 2); // beside one: still above the crowns, never flying among the trunks
    }
    req[i] = r;
  }
  const gs = envelope(gy, 15);
  const des = new Float64Array(n);
  const agl0 = clamp(Math.max(FLY.startAgl, crownTop + 9 - gs[0]!), FLY.startAgl, 40);
  for (let i = 0; i < n; i++) {
    const u = s[i]! / Math.max(1, camEnd);
    const agl = agl0 + (cruise - agl0) * smooth01(0.0, 0.32, u) - (cruise - FLY.endAgl) * smooth01(0.62, 1.0, u);
    des[i] = Math.max(gs[i]! + agl, req[i]!);
  }
  const ys = envelope(envelope(des, 12), 8);
  // look targets: on the ground (+1 m), the pin (+1.4 m) at the end
  const ly = new Float64Array(n);
  for (let i = 0; i < n; i++) ly[i] = gy[i]! + 1;
  ly[n - 1] = pin.y + 1.4;
  const ly2 = new Float64Array(n); // light blur so the look point never jitters over bumps
  for (let i = 0; i < n; i++) { let a = 0, k2 = 0; for (let k = -4; k <= 4; k++) { const j = i + k; if (j < 0 || j >= n) continue; a += ly[j]!; k2++; } ly2[i] = i === n - 1 ? ly[i]! : a / k2; }
  const xs = new Float64Array(n), zs = new Float64Array(n);
  for (let i = 0; i < n; i++) { xs[i] = pts[i]!.x; zs[i] = pts[i]!.z; }
  const at = (arr: Float64Array, d: number): number => {
    if (d <= 0) return arr[0]!;
    if (d >= len) return arr[n - 1]!;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid]! <= d) lo = mid; else hi = mid; }
    const f = (d - s[lo]!) / Math.max(1e-9, s[hi]! - s[lo]!);
    return arr[lo]! + (arr[hi]! - arr[lo]!) * f;
  };
  // velocity profile (as the VR flyover): ease off the tee, cruise, ease into the green, integrated into a distance table
  const flyDur = clamp(4.6 + camEnd / 170, 5.2, 7.6);
  const K = 512, vel = (u: number) => 0.22 + 0.78 * smooth01(0.0, 0.3, u) - 0.74 * smooth01(0.66, 1.0, u);
  const cum = new Float64Array(K + 1);
  for (let k = 1; k <= K; k++) cum[k] = cum[k - 1]! + (vel((k - 1) / K) + vel(k / K)) / 2;
  const ease = (u: number): number => { const t = clamp(u, 0, 1) * K, k = Math.floor(t); return k >= K ? 1 : (cum[k]! + (cum[k + 1]! - cum[k]!) * (t - k)) / cum[K]!; };
  // the look point runs FLY.lookAhead m ahead and softly settles on the pin (smooth min, no kink)
  const sm = 30;
  const lookS = (d: number): number => {
    const a = d + FLY.lookAhead, bb = len;
    const h = clamp(0.5 + (0.5 * (bb - a)) / sm, 0, 1);
    return clamp(bb + (a - bb) * h - sm * h * (1 - h), 0, len);
  };
  const sample = (t: number): FlyPose => {
    const d = camEnd * ease(t / flyDur);
    const L = lookS(d);
    return { pos: { x: at(xs, d), y: at(ys, d), z: at(zs, d) }, look: { x: at(xs, L), y: at(ly2, L), z: at(zs, L) } };
  };
  return { flyDur, total: flyDur + FLY.hold + FLY.fadeOut + FLY.fadeIn, xs, ys, zs, gy, ly: ly2, len, camEnd, sample };
}

export type FlyPhase = "fly" | "hold" | "out" | "in" | "done";
export interface FlyFrame { phase: FlyPhase; pose: FlyPose; /** 0..1 dark overlay */ fade: number; /** 0..1 title card */ card: number; /** true on the one frame the view cuts to the tee camera */ cut: boolean }

/** One playing of the flyover. The tee pose is the real address camera; the run always ends exactly on it. */
export class FlyoverRun {
  phase: FlyPhase = "fly";
  t = 0; // time inside the current phase
  private outFrom = 0; private outDur: number = FLY.fadeOut; private last: FlyPose;
  constructor(readonly path: FlyPath, readonly teePose: FlyPose) { this.last = path.sample(0); }
  get running(): boolean { return this.phase !== "done"; }
  /** tap / Space / Enter / Esc: dip to dark now (from wherever the fade is) and hand over */
  skip(): void {
    if (this.phase === "fly" || this.phase === "hold") { this.outFrom = 0; this.outDur = FLY.skipFade; this.phase = "out"; this.t = 0; }
    else if (this.phase === "out") { this.outDur = Math.min(this.outDur, FLY.skipFade); this.t = Math.min(this.t, this.outDur); }
  }
  /** end at once (menu opened, hole changed): pose is the tee pose, nothing left to fade */
  abort(): void { this.phase = "done"; this.t = 0; }
  step(dt: number): FlyFrame {
    let cut = false;
    this.t += Math.max(0, dt);
    if (this.phase === "fly" && this.t >= this.path.flyDur) { this.t -= this.path.flyDur; this.phase = "hold"; }
    if (this.phase === "hold" && this.t >= FLY.hold) { this.t -= FLY.hold; this.phase = "out"; this.outFrom = 0; this.outDur = FLY.fadeOut; }
    if (this.phase === "out" && this.t >= this.outDur) { this.t = Math.min(this.t - this.outDur, FLY.fadeIn); this.phase = "in"; cut = true; }
    if (this.phase === "in" && this.t >= FLY.fadeIn) { this.t = 0; this.phase = "done"; }
    let pose: FlyPose, fade = 0;
    if (this.phase === "fly") pose = this.last = this.path.sample(this.t);
    else if (this.phase === "hold") pose = this.last = this.path.sample(this.path.flyDur);
    else if (this.phase === "out") { pose = this.last; const u = this.t / this.outDur; fade = this.outFrom + (1 - this.outFrom) * u * u * (3 - 2 * u); }
    else if (this.phase === "in") { pose = this.teePose; const u = this.t / FLY.fadeIn; fade = 1 - u * u * (3 - 2 * u); }
    else pose = this.teePose;
    const flyT = this.phase === "fly" ? this.t : this.path.flyDur;
    const card = this.phase === "fly" || this.phase === "hold" ? smooth01(0.25, 0.85, flyT) * (1 - (this.phase === "hold" ? smooth01(0, FLY.hold, this.t) : 0)) : 0;
    return { phase: this.phase, pose: { pos: { ...pose.pos }, look: { ...pose.look } }, fade, card, cut };
  }
}

/** Which holes already had their flyover this round (once per hole per round; never on a restart or mulligan). */
export class FlyoverLog {
  private seen = new Set<number>();
  shouldPlay(hole: number, o: { enabled: boolean; round: boolean }): boolean { return o.enabled && o.round && !this.seen.has(hole); }
  mark(hole: number): void { this.seen.add(hole); }
  has(hole: number): boolean { return this.seen.has(hole); }
  forget(holes: Iterable<number>): void { for (const h of holes) this.seen.delete(h); }
  reset(): void { this.seen.clear(); }
}

export const KEY_FLYOVER = "sf-flyover";
interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): Store | null => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } };
/** "Hole flyovers" setting: on unless switched off */
export function loadFlyoverPref(st: Store | null = store()): boolean { try { return st?.getItem(KEY_FLYOVER) !== "0"; } catch { return true; } }
export function saveFlyoverPref(on: boolean, st: Store | null = store()): void { try { st?.setItem(KEY_FLYOVER, on ? "1" : "0"); } catch { /* private mode */ } }
