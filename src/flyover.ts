// Hole flyover: a short cinematic fly-in over the real hole before the tee shot (18-hole play only).
// Pure math + state, no DOM / three.js, so the path and the play-once / skip logic are unit-tested.
// The path is built from the hole's own data: the traced centreline (tee -> green), the lidar terrain height, the real
// lidar pines (clearance) and the pin. Feel follows the VR narrated flyover: centripetal-smooth line, slow push off the
// tee, steady cruise, gentle ease into the green; then a short dip to dark hands over to the normal tee camera.

import type { Course } from "./course";
import { EaglePair, eagleSite } from "./eagles";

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
  /** hole 8: a beat that swings past the resident eagle pair gliding near their cottonwood (src/eagles.ts) */
  beat?: FlyBeat;
}
export interface FlyBeat {
  /** the eagles' tree (horizontal position) */
  tree: { x: number; z: number };
  /** the pair's midpoint at an eagle-clock value */
  track(clock: number): FlyV3;
  /** the eagle-clock value at which the pair passes closest to a point (while soaring) */
  clockNear(p: FlyV3): number;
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
  stopShort: 40, // m short of the pin the camera comes to rest (the closing search tries +8, +18, +28)
  endPitchMax: 15, // deg: the closing view never looks down steeper than this
  endPitch: 13, // deg the closing view looks down at the pin: flat, horizon in the upper quarter of the frame
  endCanopyRange: 50, // m: pines within this of the closing lens count (a big pine 50 m off can fill a quarter of the frame)
  valleyMax: 0.22, // share of the closing frame the low-detail valley may show before the view comes in close and looks down onto the green
  canopyGoal: 0.03, // close-canopy share of the opening / closing frame the path search aims for (the test limit is 10%)
  hold: 0.55, // s held on the green before the hand-off
  fadeOut: 0.4, // s dip to dark
  fadeIn: 0.5, // s up from dark on the tee camera
  skipFade: 0.24, // s dip to dark after a skip
  beatExtra: 2.0, // s the eagle beat adds to the fly-in
  beatDist: 40, // m: the line swings toward the eagles' tree until it passes about this far from it
  beatShift: 28, // m: most it leaves the traced line for the beat
  beatAbove: 4,
  beatMaxDown: 22, // deg: steepest look-down during the pass (beatAbove: m the lens rises to above the pair)
  beatNear: 16, // m: where the pair should be from the lens at the slowest moment of the pass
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
  /** what the start / rest search chose (and the close-canopy share of its opening and closing frames) */
  /** the eagle beat: set the eagles' clock to clock0 when the fly-in starts; the camera passes them at tC s */
  beat?: { clock0: number; tC: number; dur: number };
  report: { back: number; agl0: number; endD: number; endLat: number; endPitch: number; canopyStart: number; canopyEnd: number; /** deg the pin sits below the closing view's axis */ pinBelowAxis: number; /** share of the closing frame showing the low-detail valley beyond the hole */ valleyEnd: number };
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
    beat: eagleBeat(course),
  };
}
/** hole 8's eagle beat input (undefined elsewhere): the same pair (same clock) the scene flies */
export function eagleBeat(course: Course): FlyBeat | undefined {
  const site = eagleSite(course);
  if (!site) return undefined;
  const pair = new EaglePair(site);
  return { tree: { x: site.tree.x, z: site.tree.z }, track: (c) => pair.centroid(c), clockNear: (p) => pair.clockNear(p) };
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
  const idx = new TreeIndex(c.trees);
  const gAt = (x: number, z: number) => c.ground(x, z);

  /** One complete path for a choice of start (m behind the tee, height over the ground), and rest point (m short of the pin, sideways offset, camera pitch). */
  const make = (back: number, agl0: number, endD: number, endLat: number, endPitch: number, aimMax: number = FLY.endPitchMax): FlyPath => {
    const ln = line.map((p) => ({ ...p }));
    ln.unshift({ x: tee.x - dx * back, z: tee.z - dz * back });
    // dense, smoothed horizontal line (moving average, window shrinking to 0 at both ends so the start and the pin stay put)
    const raw = resample(ln, FLY.step);
    const W = 12; // +-24 m
    const pts = raw.map((p, i) => {
      const w = Math.min(W, i, raw.length - 1 - i);
      if (w <= 0) return { ...p };
      let sx = 0, sz = 0, n = 0;
      for (let k = -w; k <= w; k++) { const q = raw[i + k]!; sx += q.x; sz += q.z; n++; }
      return { x: sx / n, z: sz / n };
    });
    const n = pts.length;
    const arc = (): Float64Array => { const a2 = new Float64Array(n); for (let i = 1; i < n; i++) a2[i] = a2[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z); return a2; };
    let s = arc();
    const camEnd0 = Math.max(s[n - 1]! * 0.55, s[n - 1]! - endD);
    // the rest point slides sideways (endLat) so near pines stay out of the closing frame; the look-only tail goes back to the line
    if (endLat !== 0) {
      const sh = pts.map((p) => ({ ...p }));
      for (let i = 0; i < n; i++) {
        const p0 = sh[Math.max(0, i - 1)]!, p1 = sh[Math.min(n - 1, i + 1)]!;
        let tx = p1.x - p0.x, tz = p1.z - p0.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        const w = smooth01(camEnd0 * 0.5, camEnd0, s[i]!) * (1 - smooth01(camEnd0, camEnd0 + 12, s[i]!));
        pts[i]!.x = sh[i]!.x - tz * endLat * w; pts[i]!.z = sh[i]!.z + tx * endLat * w;
      }
    }
    // hole 8 eagle beat: the line swings out toward the eagles' tree around its closest pass (smooth, and never more than FLY.beatShift off the line)
    let beatS = -1;
    if (c.beat) {
      const bt = c.beat.tree; let iC = 0, dC = Infinity;
      for (let i = 0; i < n; i++) { const d = Math.hypot(pts[i]!.x - bt.x, pts[i]!.z - bt.z); if (d < dC) { dC = d; iC = i; } }
      const amt = clamp(dC - FLY.beatDist, 0, FLY.beatShift);
      if (amt > 0 && iC > 5 && iC < n - 5) {
        const sC = s[iC]!, ux = (bt.x - pts[iC]!.x) / dC, uz = (bt.z - pts[iC]!.z) / dC;
        for (let i = 0; i < n; i++) { const w = 1 - smooth01(0, 75, Math.abs(s[i]! - sC)); pts[i]!.x += ux * amt * w; pts[i]!.z += uz * amt * w; }
      }
      beatS = sC0(pts, bt) - 75; // a little before the closest pass: the pair is ahead-left, the tree beyond them
    }
    // keep every sample on the hole
    for (const p of pts) { p.x = clamp(p.x, b.minX + m, b.maxX - m); p.z = clamp(p.z, b.minZ + m, b.maxZ - m); }
    s = arc();
    const len = s[n - 1]!;
    const camEnd = Math.max(len * 0.55, len - endD);
    // heights: ground, what the camera must clear (terrain + pines), the designed altitude profile; then an upper envelope keeps it smooth
    const gy = new Float64Array(n), req = new Float64Array(n);
    const holeLen = Math.max(60, len - back);
    const cruise = clamp(holeLen * 0.085, 24, 42);
    for (let i = 0; i < n; i++) {
      const p = pts[i]!; gy[i] = gAt(p.x, p.z);
      let r = gy[i]! + FLY.minAgl;
      idx.near(p.x, p.z, (t) => {
        const hd = Math.hypot(t.x - p.x, t.z - p.z);
        if (hd < t.r + 6) r = Math.max(r, t.y0 + t.h + FLY.treeClear); // over a crown: well clear of it
        else if (hd < t.r + FLY.treeSide) r = Math.max(r, t.y0 + t.h + 2); // beside one: still above the crowns, never flying among the trunks
      });
      req[i] = r;
    }
    const gs = envelope(gy, 15);
    // closing height: the camera rests where the view down to the pin sits at endPitch (a flat look, horizon high in the frame, crisp mountains)
    const restAt = (d: number) => { let k = 1; while (k < n - 1 && s[k]! < d) k++; const f = clamp((d - s[k - 1]!) / Math.max(1e-9, s[k]! - s[k - 1]!), 0, 1); return { x: pts[k - 1]!.x + (pts[k]!.x - pts[k - 1]!.x) * f, z: pts[k - 1]!.z + (pts[k]!.z - pts[k - 1]!.z) * f }; };
    const rest = restAt(camEnd), restD = Math.hypot(rest.x - pin.x, rest.z - pin.z);
    const pinLook = pin.y + 1.4;
    let endY = pinLook + restD * Math.tan((endPitch * Math.PI) / 180);
    let ys: Float64Array = new Float64Array(n);
    const build = (): void => {
      const des = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const u = s[i]! / Math.max(1, camEnd);
        const aglStart = agl0 + (cruise - agl0) * smooth01(0.0, 0.32, u);
        const cy = gs[i]! + aglStart;
        des[i] = Math.max(cy + (endY - cy) * smooth01(0.55, 0.88, u), req[i]!);
      }
      ys = envelope(envelope(des, 12), 8);
    };
    build();
    // the smoothing keeps a little of the earlier, higher cruise: two corrections bring the real closing pitch onto the target
    for (let k = 0; k < 2; k++) {
      const yRest = interp(s, ys, camEnd);
      const pitchNow = Math.atan2(yRest - pinLook, restD);
      endY -= (Math.tan(pitchNow) - Math.tan((endPitch * Math.PI) / 180)) * restD;
      build();
    }
    // look targets: on the ground (+1 m), the pin (+1.4 m) at the end. Where the terrain forces the lens higher than the closing pitch wants, the aim point
    // rises above the pin (the green sits in the lower part of the frame) so the view never tips steeper than FLY.endPitchMax: horizon high, crisp mountains
    const yRest = interp(s, ys, camEnd);
    const pinPitch = Math.atan2(yRest - pinLook, restD), aimPitch = Math.min(pinPitch, (aimMax * Math.PI) / 180);
    const lift = Math.max(0, restD * (Math.tan(pinPitch) - Math.tan(aimPitch)));
    const ly = new Float64Array(n);
    for (let i = 0; i < n; i++) ly[i] = gy[i]! + 1 + lift * smooth01(len - 110, len, s[i]!);
    ly[n - 1] = pinLook + lift;
    const ly2 = new Float64Array(n); // light blur so the look point never jitters over bumps
    for (let i = 0; i < n; i++) { let a2 = 0, k2 = 0; for (let k = -4; k <= 4; k++) { const j = i + k; if (j < 0 || j >= n) continue; a2 += ly[j]!; k2++; } ly2[i] = i === n - 1 ? ly[i]! : a2 / k2; }
    const xs = new Float64Array(n), zs = new Float64Array(n);
    for (let i = 0; i < n; i++) { xs[i] = pts[i]!.x; zs[i] = pts[i]!.z; }
    const at = (arr: Float64Array, d: number): number => interp(s, arr, d);
    // velocity profile (as the VR flyover): ease off the tee, cruise, ease into the green, integrated into a distance table
    const beatOn = beatS > 0 && beatS < camEnd - 30;
    const flyDur = clamp(4.6 + camEnd / 170, 5.2, 7.6) + (beatOn ? FLY.beatExtra : 0);
    // (beat: the camera slows right down as it passes the eagles)
    const uB = beatOn ? arcAt(pts, beatS) / camEnd : -1;
    const K = 512, vel = (u: number) => (0.22 + 0.78 * smooth01(0.0, 0.3, u) - 0.74 * smooth01(0.66, 1.0, u)) * (beatOn ? 1 - 0.84 * (1 - smooth01(0, 0.22, Math.abs(u - uB))) : 1);
    const cum = new Float64Array(K + 1);
    for (let k = 1; k <= K; k++) cum[k] = cum[k - 1]! + (vel((k - 1) / K) + vel(k / K)) / 2;
    const ease = (u: number): number => { const t = clamp(u, 0, 1) * K, k = Math.floor(t); return k >= K ? 1 : (cum[k]! + (cum[k + 1]! - cum[k]!) * (t - k)) / cum[K]!; };
    // the look point runs FLY.lookAhead m ahead and softly settles on the pin (smooth min, no kink)
    const sm = 30;
    const lookS = (d: number): number => {
      const a2 = d + Math.max(FLY.lookAhead, len - camEnd + sm), bb = len; // far enough ahead that the look point is exactly on the pin when the camera rests
      const h = clamp(0.5 + (0.5 * (bb - a2)) / sm, 0, 1);
      return clamp(bb + (a2 - bb) * h - sm * h * (1 - h), 0, len);
    };
    const base = (t: number): FlyPose => {
      const d = camEnd * ease(t / flyDur);
      const L = lookS(d);
      return { pos: { x: at(xs, d), y: at(ys, d), z: at(zs, d) }, look: { x: at(xs, L), y: at(ly2, L), z: at(zs, L) } };
    };
    // the beat: when the camera passes the tree, the look swings onto the gliding pair, then back down the hole
    let beat: FlyPath["beat"];
    if (beatOn && c.beat) {
      const dB = arcAt(pts, beatS);
      let lo = 0, hi = flyDur; for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (camEnd * ease(mid / flyDur) < dB) lo = mid; else hi = mid; }
      // centre the beat on the slowest moment of the pass
      let tC = (lo + hi) / 2, vMin = Infinity;
      for (let t = Math.max(0.5, tC - 1.2); t <= Math.min(flyDur - 2.2, tC + 1.2); t += 0.05) { const a = base(t).pos, b2 = base(t + 0.05).pos; const v = Math.hypot(b2.x - a.x, b2.z - a.z); if (v < vMin) { vMin = v; tC = t; } }
      const cam = base(tC).pos, bt = c.beat.tree;
      // the pair should be between the lens and their tree (the tree, the pond and the Bitterroots behind them)
      // (and a little ahead of the camera: the view keeps looking forward, toward the green)
      const pl = Math.hypot(pin.x - cam.x, pin.z - cam.z) || 1;
      // ~FLY.beatNear m from the lens, so the birds read at their size
      const wx = (bt.x - cam.x) * 0.45 + ((pin.x - cam.x) / pl) * 30, wz = (bt.z - cam.z) * 0.45 + ((pin.z - cam.z) / pl) * 30, wl = Math.hypot(wx, wz) || 1;
      const want = { x: cam.x + (wx / wl) * FLY.beatNear, y: cam.y - 2, z: cam.z + (wz / wl) * FLY.beatNear };
      // of the nearby moments of their lap, the one that keeps the pair ~12-26 m off the lens and ahead of it for the most of the beat
      // (gliding along with the camera rather than flashing past head-on)
      beat = { clock0: c.beat.clockNear(want) - tC, tC, dur: 3.4 }; // refined below, once the lens (lift + look) is known
    }
    const chaseH = Math.sqrt(Math.max(1, FLY.beatNear * FLY.beatNear - FLY.beatAbove * FLY.beatAbove));
    const chaseAt = (cam: { x: number; z: number }, e: { x: number; y: number; z: number }) => {
      const dx = cam.x - e.x, dz = cam.z - e.z, dl = Math.hypot(dx, dz) || 1, x = e.x + (dx / dl) * chaseH, z = e.z + (dz / dl) * chaseH;
      return { x, y: Math.max(e.y + FLY.beatAbove, gAt(x, z) + FLY.minAgl), z };
    };
    const sample = (t: number): FlyPose => {
      const p = base(t);
      if (!beat || !c.beat) return p;
      const w = smooth01(beat.tC - beat.dur / 2 - 0.9, beat.tC - beat.dur / 2 + 0.5, t) * (1 - smooth01(beat.tC + beat.dur / 2 - 0.5, beat.tC + beat.dur / 2 + 0.9, t)) * (1 - smooth01(flyDur - 1.5, flyDur - 0.45, t)); // back on the pin before the camera comes to rest
      if (w <= 0) return p;
      const e = c.beat.track(beat.clock0 + t);
      // the lens leaves the fly-in line and slides in alongside the pair: ~FLY.beatNear m off them, on the course side (the side the fly-in comes from),
      // a few metres above so it looks down on their backs and spread wings with the pond, their cottonwood and the Bitterroots behind; then eases back
      const q = chaseAt(p.pos, e);
      const pos = { x: p.pos.x + (q.x - p.pos.x) * w, y: p.pos.y + (q.y - p.pos.y) * w, z: p.pos.z + (q.z - p.pos.z) * w };
      const look = { x: p.look.x + (e.x - p.look.x) * w, y: p.look.y + (e.y - 0.8 - p.look.y) * w, z: p.look.z + (e.z - p.look.z) * w };
      const lh = Math.hypot(look.x - pos.x, look.z - pos.z);
      return { pos, look: { x: look.x, y: Math.max(look.y, pos.y - lh * Math.tan((FLY.beatMaxDown * Math.PI) / 180)), z: look.z } }; // never steeper than ~22 deg down
    };
    // of the nearby moments of their lap, the one where the slide-in is smallest (the pair glides close by the fly-in line) and their cottonwood
    // sits behind them in the frame (background, never foreground)
    if (beat && c.beat) {
      const b = beat, c0 = b.clock0, bt = c.beat.tree;
      let best = c0, bs = -Infinity; const cands: { c: number; sc: number }[] = [];
      for (let dc = -30; dc <= 30; dc += 0.25) {
        let sc = 0;
        for (let t = b.tC - 1.7; t <= b.tC + 1.7 + 1e-9; t += 0.2) {
          const p = base(t).pos, e = c.beat.track(c0 + dc + t), q = chaseAt(p, e);
          sc -= Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) / 10; // swing size
          const ex = e.x - q.x, ez = e.z - q.z, tx = bt.x - q.x, tz = bt.z - q.z;
          const cosT = (ex * tx + ez * tz) / ((Math.hypot(ex, ez) || 1) * (Math.hypot(tx, tz) || 1));
          if (Math.hypot(tx, tz) > chaseH + 15) sc += 0.6 * Math.max(0, cosT); // the tree beyond the birds, in the background
          else sc -= 2; // the lens would be in (or right by) the crown
          const px = pin.x - q.x, pz = pin.z - q.z;
          if ((ex * px + ez * pz) / ((Math.hypot(ex, ez) || 1) * (Math.hypot(px, pz) || 1)) < 0.15) sc -= 5; // keep looking down the hole, never back
        }
        cands.push({ c: c0 + dc, sc });
        if (sc > bs + 1e-9) { bs = sc; best = c0 + dc; }
      }
      // the best one whose actual pass (lift + look blend included) keeps looking down the hole the whole way: never back at the tee
      cands.sort((u, v) => v.sc - u.sc);
      b.clock0 = best;
      for (const cd of cands) {
        b.clock0 = cd.c; let ok = true;
        for (let t = Math.max(0, b.tC - b.dur / 2 - 1); t <= Math.min(flyDur, b.tC + b.dur / 2 + 1) && ok; t += 0.1) {
          const f = sample(t), fx = f.look.x - f.pos.x, fz = f.look.z - f.pos.z, px = pin.x - f.pos.x, pz = pin.z - f.pos.z;
          if ((fx * px + fz * pz) / ((Math.hypot(fx, fz) || 1) * (Math.hypot(px, pz) || 1)) < 0.1) ok = false;
        }
        if (ok) break;
      }
    }
    return { flyDur, total: flyDur + FLY.hold + FLY.fadeOut + FLY.fadeIn, xs, ys, zs, gy, ly: ly2, len, camEnd, sample, beat, report: { back, agl0, endD, endLat, endPitch, canopyStart: 0, canopyEnd: 0, pinBelowAxis: ((pinPitch - aimPitch) * 180) / Math.PI, valleyEnd: 0 } };
  };

  // opening: the farthest / lowest start whose first frame is not filled by close canopy (a tee cut into the woods starts higher, over the crowns)
  let best: FlyPath | null = null, bestC = Infinity;
  search: for (const bk of [FLY.back, 28, 22, 16, 10, 4]) {
    const sx = tee.x - dx * bk, sz = tee.z - dz * bk;
    if (!inB(sx, sz) && bk !== 4) continue;
    for (const a0 of [FLY.startAgl, 26, 36, 46, 56]) {
      const p = make(bk, a0, FLY.stopShort + 8, 0, FLY.endPitch);
      const cs = canopyViews(p.sample(0), idx);
      if (cs < bestC) { bestC = cs; best = p; best.report.canopyStart = cs; }
      if (cs <= FLY.canopyGoal) break search;
    }
  }
  const r0 = best!.report;
  // closing: a flat look from a rest point whose frame has no close pines in it and where the green sits near the middle of the frame
  const ends: [number, number][] = [[48, 0], [48, -9], [48, 9], [58, 0], [58, -12], [58, 12], [68, 0], [68, -16], [68, 16], [48, -18], [48, 18], [68, -26], [68, 26]];
  let fin: FlyPath = best!, finC = Infinity;
  const tryEnds = (aims: number[], list: [number, number][] = ends, pitch: number = FLY.endPitch): void => {
    for (const aim of aims) for (const [endD, lat] of list) {
      const p = make(r0.back, r0.agl0, endD, lat, pitch, aim);
      const e = p.sample(p.flyDur), ce = canopyViews(e, idx, FLY.endCanopyRange);
      const valley = Math.max(...FLY_VIEWS.map((v) => valleyShare(e, c, v.fov, v.aspect)));
      // pines in the frame, a green far down the frame and the smeared low-detail valley are all bad; the flattest, nearest, straightest rest point that avoids them wins
      const sc = ce + Math.max(0, p.report.pinBelowAxis - 9) * 0.05 + Math.max(0, valley - 0.06) + (Math.min(aim, 20) - FLY.endPitchMax) * 0.004;
      if (sc < finC) { finC = sc; fin = p; fin.report.canopyEnd = ce; fin.report.valleyEnd = valley; }
      if (sc <= FLY.canopyGoal) return;
    }
  };
  tryEnds([FLY.endPitchMax, FLY.endPitchMax + 2.5]);
  // a green on a plateau above the valley floor (the property's edge sits right behind it): a flat view is half smeared valley, so come in closer and look
  // down onto the green instead (the valley band is out of shot; no horizon on those holes)
  if (fin.report.valleyEnd > FLY.valleyMax) tryEnds([60], [[34, 0], [34, -10], [34, 10], [44, 0], [44, -12], [44, 12], [26, 0]], 34);
  fin.report.canopyStart = r0.canopyStart;
  return fin;
}

/** arc length (m) along pts at sample index-like distance: helpers for the beat */
function sC0(pts: { x: number; z: number }[], p: { x: number; z: number }): number {
  // arc length of the point of pts closest to p
  let a = 0, best = Infinity, bs = 0;
  for (let i = 0; i < pts.length; i++) { if (i > 0) a += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z); const d = Math.hypot(pts[i]!.x - p.x, pts[i]!.z - p.z); if (d < best) { best = d; bs = a; } }
  return bs;
}
function arcAt(_pts: { x: number; z: number }[], s: number): number { return s; }
function interp(s: Float64Array, arr: Float64Array, d: number): number {
  const n = arr.length;
  if (d <= 0) return arr[0]!;
  if (d >= s[n - 1]!) return arr[n - 1]!;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid]! <= d) lo = mid; else hi = mid; }
  const f = (d - s[lo]!) / Math.max(1e-9, s[hi]! - s[lo]!);
  return arr[lo]! + (arr[hi]! - arr[lo]!) * f;
}

/** Trees bucketed on a coarse grid: the opening / closing frames are checked against the pines near the lens without scanning the whole hole. */
export class TreeIndex {
  private m = new Map<number, FlyTree[]>();
  private static C = 16;
  constructor(trees: FlyTree[]) {
    for (const t of trees) { const k = TreeIndex.key(Math.floor(t.x / TreeIndex.C), Math.floor(t.z / TreeIndex.C)); const l = this.m.get(k); if (l) l.push(t); else this.m.set(k, [t]); }
  }
  private static key(i: number, j: number): number { return i * 100003 + j; }
  /** every tree in the cells covering radius rad around (x, z) (a superset of those within rad) */
  within(x: number, z: number, rad: number, fn: (t: FlyTree) => void): void {
    const C = TreeIndex.C, i0 = Math.floor((x - rad) / C), i1 = Math.floor((x + rad) / C), j0 = Math.floor((z - rad) / C), j1 = Math.floor((z + rad) / C);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const l = this.m.get(TreeIndex.key(i, j)); if (l) for (const t of l) fn(t); }
  }
  /** every tree whose centre is in the 3 x 3 cells around (x, z) (a superset of those within 16 m) */
  near(x: number, z: number, fn: (t: FlyTree) => void): void {
    const i0 = Math.floor(x / TreeIndex.C), j0 = Math.floor(z / TreeIndex.C);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const l = this.m.get(TreeIndex.key(i0 + i, j0 + j)); if (l) for (const t of l) fn(t); }
  }
}

/** The two views the game renders: landscape (50 deg vertical, 16:9) and portrait phones (62 deg, ~9:19.5). */
export const FLY_VIEWS: { fov: number; aspect: number }[] = [{ fov: 50, aspect: 16 / 9 }, { fov: 62, aspect: 0.46 }];

/**
 * Share (0..1) of the frame covered by pine canopy within `range` m of the lens: a grid of view rays is marched against the real pine
 * crowns (cone-tapered cylinders, bare trunk skipped). A wall of dark canopy beside the camera scores high; open sky and a clear fairway score 0.
 */
export function canopyFraction(pose: FlyPose, idx: TreeIndex, fovDeg: number, aspect: number, range = 40, cols = 16, rows = 9): number {
  const loc: FlyTree[] = [];
  idx.within(pose.pos.x, pose.pos.z, range + 14, (t) => { if (t.y0 + t.h * 1.04 > pose.pos.y - range && Math.hypot(t.x - pose.pos.x, t.z - pose.pos.z) < range + t.r) loc.push(t); });
  let fx = pose.look.x - pose.pos.x, fy = pose.look.y - pose.pos.y, fz = pose.look.z - pose.pos.z;
  const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
  let rx = -fz, rz = fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl; // right = forward x up
  const ux = -rz * fy, uy = fx * rz - fz * rx, uz = rx * fy; // up = right x forward
  const tv = Math.tan((fovDeg * Math.PI) / 360), th = tv * aspect;
  let hit = 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const nx = ((i + 0.5) / cols) * 2 - 1, ny = 1 - ((j + 0.5) / rows) * 2;
    let vx = fx + rx * nx * th + ux * ny * tv, vy = fy + uy * ny * tv, vz = fz + rz * nx * th + uz * ny * tv;
    const vl = Math.hypot(vx, vy, vz); vx /= vl; vy /= vl; vz /= vl;
    let found = false;
    for (let d = 3; d <= range && !found; d += 3) {
      const x = pose.pos.x + vx * d, y = pose.pos.y + vy * d, z = pose.pos.z + vz * d;
      for (let q = 0; q < loc.length; q++) {
        const t = loc[q]!, k = (y - t.y0) / t.h;
        if (k < 0.18 || k > 1.04) continue;
        const ex = t.x - x, ez = t.z - z, rr = t.r * (1 - k * 0.45) + 0.3;
        if (ex * ex + ez * ez < rr * rr) { found = true; break; }
      }
    }
    if (found) hit++;
  }
  return hit / (cols * rows);
}
/**
 * Share (0..1) of the frame that shows the low-detail valley beyond the traced hole: rays that dip below the horizon and leave the hole's terrain
 * before they meet the ground. (Sky and mountains above the horizon, and the hole itself, do not count.)
 */
export function valleyShare(pose: FlyPose, c: FlyCourseInput, fovDeg: number, aspect: number, cols = 16, rows = 18): number {
  let fx = pose.look.x - pose.pos.x, fy = pose.look.y - pose.pos.y, fz = pose.look.z - pose.pos.z;
  const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
  let rx = -fz, rz = fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
  const ux = -rz * fy, uy = fx * rz - fz * rx, uz = rx * fy;
  const tv = Math.tan((fovDeg * Math.PI) / 360), th = tv * aspect, b = c.bounds;
  let hit = 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const nx = ((i + 0.5) / cols) * 2 - 1, ny = 1 - ((j + 0.5) / rows) * 2;
    let vx = fx + rx * nx * th + ux * ny * tv, vy = fy + uy * ny * tv, vz = fz + rz * nx * th + uz * ny * tv;
    const vl = Math.hypot(vx, vy, vz); vx /= vl; vy /= vl; vz /= vl;
    if (vy >= -0.004) continue; // above the horizon: sky / mountains
    let outside = true;
    for (let d = 8; d <= 900; d += d < 120 ? 8 : 24) {
      const x = pose.pos.x + vx * d, z = pose.pos.z + vz * d, y = pose.pos.y + vy * d;
      if (!(x > b.minX + 1 && x < b.maxX - 1 && z > b.minZ + 1 && z < b.maxZ - 1)) break;
      if (y < c.ground(x, z)) { outside = false; break; }
    }
    if (outside) hit++;
  }
  return hit / (cols * rows);
}
/** worst canopy share over the landscape and portrait views */
export function canopyViews(pose: FlyPose, idx: TreeIndex, range = 40): number { return Math.max(...FLY_VIEWS.map((v) => canopyFraction(pose, idx, v.fov, v.aspect, range))); }
/** downward pitch (deg) of a pose */
export function pitchDeg(pose: FlyPose): number { return (Math.atan2(pose.pos.y - pose.look.y, Math.hypot(pose.look.x - pose.pos.x, pose.look.z - pose.pos.z)) * 180) / Math.PI; }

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
