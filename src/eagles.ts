// Hole 8 wildlife: the resident pair of bald eagles that live in the golden cottonwood across the pond short-left of the green
// (the user's own photo from the green-side bank), plus the deciduous trees of that shoreline clump.
// Pure math + state (no DOM / three.js) so the flight paths, their clearance and the timing are unit tested.
//
// The trees are real lidar crowns: the clump on the pond's south-west shore (NAIP shows light deciduous crowns there among the dark
// ponderosas). The tallest crown becomes the cottonwood (drawn ~1.25x its lidar top: lidar under-reads a thinning leaf-off crown,
// the photo shows it towering over the bank), its three merged neighbour peaks are part of the same broad crown, and three of the
// low crowns beside it become the smaller golden trees. Physics keeps every tree (with the cottonwood's taller, rounder crown).

import type { Course, Tree } from "./course";

export interface EV3 { x: number; y: number; z: number }
export const EAGLE_HOLE = 8;
/** lidar peaks (u, v metres) of the shoreline clump: [0] = the cottonwood, [1..3] merged into its crown, [4..] small golden trees */
const CLUMP: { u: number; v: number; role: "cotton" | "merge" | "small" }[] = [
  { u: -10.9, v: 328.3, role: "cotton" },
  { u: -8.5, v: 326.2, role: "merge" }, { u: -10.6, v: 331.5, role: "merge" }, { u: -13.9, v: 326.3, role: "merge" },
  { u: -12.3, v: 322.4, role: "small" }, { u: -6.9, v: 322.3, role: "small" }, { u: -5.9, v: 319.6, role: "small" }, { u: -8.6, v: 320.8, role: "merge" },
];
export const COTTON_SCALE = 1.5;

export interface DecidTree { x: number; z: number; y0: number; h: number; r: number; big: boolean; seed: number }
/** decid: 0 = the cottonwood, 1 = merged into it (not drawn), 2 = small golden tree */
export type TreeWithDecid = Tree & { decid?: number };

/** Mark the hole 8 shoreline clump on a loaded course (idempotent). Returns the trees to draw as deciduous. */
export function markDeciduous(course: Course): DecidTree[] {
  if (course.data.hole !== EAGLE_HOLE) return [];
  const out: DecidTree[] = [];
  addStand(course);
  CLUMP.forEach((c, i) => {
    const t = course.trees.find((tt) => Math.abs(tt.x - c.u) < 0.15 && Math.abs(tt.z + c.v) < 0.15) as TreeWithDecid | undefined;
    if (!t) return;
    if (t.decid === undefined) {
      if (c.role === "cotton") { t.h = t.h * COTTON_SCALE; t.r = t.h * 0.42; t.kind = 1; }
      else if (c.role === "small") { t.r = t.h * 0.38; t.kind = 1; }
      t.decid = c.role === "cotton" ? 0 : c.role === "merge" ? 1 : 2;
    }
    if (t.decid !== 1) out.push({ x: t.x, z: t.z, y0: t.y0, h: t.h, r: t.r, big: t.decid === 0, seed: i * 7.31 + 1 });
  });
  return out;
}
/**
 * The dark stand of ponderosas just west of the cottonwood (to its right from the photo spot): in the user's photo they crowd in beside it, big and
 * dense, where the lidar crowns are sparse and short (a few young pines). Filled in at the photo's scale (10-13 m, clearly shorter than the
 * ~19 m cottonwood), only on dry ground and never on top of an existing crown. Added once per course.
 */
const STAND: [number, number, number][] = [
  [-18.6, -331.8, 11.6], [-21.4, -326.9, 12.6], [-23.9, -333.6, 10.8], [-26.2, -328.4, 12.9], [-20.2, -337.2, 10.1],
  [-28.9, -334.1, 11.8], [-24.6, -321.7, 10.6], [-30.8, -327.0, 12.2], [-27.4, -339.4, 10.3], [-33.1, -332.6, 11.2], [-19.4, -319.6, 9.8],
];
const standDone = new WeakSet<Course>();
function addStand(course: Course): void {
  if (standDone.has(course)) return; standDone.add(course);
  const water = course.heightAt(-4, -356);
  for (const [x, z, h] of STAND) {
    const y0 = course.heightAt(x, z);
    if (y0 < water + 0.3) continue;
    if (course.trees.some((t) => Math.hypot(t.x - x, t.z - z) < Math.max(2.6, t.r * 0.8))) continue;
    course.trees.push({ x, z, y0, h, r: h * 0.2, kind: 0 });
  }
}
export function isDeciduous(t: Tree): boolean { return (t as TreeWithDecid).decid !== undefined; }

// ---------------- eagle flight ----------------
export interface EagleSite {
  /** perch spots on the cottonwood's top (one per eagle) and the direction each faces */
  perch: EV3[]; face: number[];
  tree: { x: number; z: number; y0: number; h: number; r: number };
  /** lazy soaring circle over the pond and the tree */
  center: { x: number; z: number }; radius: number; alt: number;
  ground(x: number, z: number): number;
  trees: Tree[];
  /** unit vector (x, z) from the tree toward the user's photo spot on the green-side bank: the pair glides home from this side, over the pond */
  approach: { x: number; z: number };
}
export const EAGLE = {
  span: 2.0, // m wingspan
  perchDur: 26, // s on the perch per cycle
  laps: 2,
  soarSpeed: 9.5, // m/s
  lag: 1.0, // s the second bird trails the first (~9 m: a pair flying together)
  dt: 0.05, // s between precomputed samples
  minAgl: 6, // m above the ground anywhere away from the tree
  treeClear: 2.5, // m above any other crown they pass over
} as const;

/** the user's photo spot: the green-side bank of the pond, looking across it at the cottonwood (game x, z) */
export const PHOTO_SPOT = { x: -3.3, z: -415.0 } as const;

/** The real site on hole 8 (null on every other hole). */
export function eagleSite(course: Course): EagleSite | null {
  if (course.data.hole !== EAGLE_HOLE) return null;
  markDeciduous(course);
  const t = course.trees.find((tt) => (tt as TreeWithDecid).decid === 0);
  if (!t) return null;
  const top = t.y0 + t.h;
  // circle centre over the open water north-east of the tree (between the tree and the green)
  const center = { x: -4, z: -356 };
  const water = course.heightAt(center.x, center.z);
  const f0 = Math.atan2(center.z - t.z, center.x - t.x); // facing the pond
  return {
    perch: [{ x: t.x - 0.7, y: top - 0.35, z: t.z + 0.4 }, { x: t.x + 1.5, y: top - 0.55, z: t.z - 0.9 }],
    face: [f0 + 0.25, f0 - 0.4],
    tree: { x: t.x, z: t.z, y0: t.y0, h: t.h, r: t.r },
    center, radius: 30, alt: Math.max(water + 27, top + 12),
    ground: (x, z) => course.heightAt(x, z),
    trees: course.trees,
    approach: (() => { const ax = PHOTO_SPOT.x - t.x, az = PHOTO_SPOT.z - t.z, al = Math.hypot(ax, az) || 1; return { x: ax / al, z: az / al }; })(),
  };
}

export type EagleMode = "perch" | "takeoff" | "soar" | "land";
export interface EagleState {
  pos: EV3; /** heading (rad, atan2 of z, x of travel) */ yaw: number; pitch: number; bank: number;
  mode: EagleMode;
  /** wings: 0 = spread, 1 = folded on the perch */ fold: number;
  flapPhase: number; flapAmp: number; /** 0..1 landing flare (wings forward, tail fanned) */ flare: number; /** 0..1 talons down */ legs: number;
}
interface Seg { pts: EV3[]; cum: number[]; len: number }
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const sstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function bez(p0: EV3, p1: EV3, p2: EV3, p3: EV3, n = 200): Seg {
  const pts: EV3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = (1 - t) ** 3, b = 3 * t * (1 - t) ** 2, c = 3 * t * t * (1 - t), d = t ** 3;
    pts.push({ x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y, z: a * p0.z + b * p1.z + c * p2.z + d * p3.z });
  }
  return seg(pts);
}
function seg(pts: EV3[]): Seg { const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y, pts[i]!.z - pts[i - 1]!.z)); return { pts, cum, len: cum[cum.length - 1]! }; }
function at(s: Seg, d: number): EV3 {
  const c = s.cum; d = clamp(d, 0, s.len);
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m]! <= d) lo = m; else hi = m; }
  const f = (d - c[lo]!) / Math.max(1e-9, c[hi]! - c[lo]!), a = s.pts[lo]!, b = s.pts[hi]!;
  return { x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f) };
}

/** One bird's full cycle (perch -> take off -> soar laps -> glide back and land), precomputed every EAGLE.dt s. */
export class EagleCycle {
  readonly period: number;
  readonly tTakeoff: number; readonly tSoar: number; readonly tLand: number;
  private readonly pos: Float64Array; private readonly yaw: Float64Array; private readonly pitch: Float64Array; private readonly bank: Float64Array;
  private readonly n: number;
  constructor(readonly site: EagleSite, readonly which: 0 | 1) {
    const P = site.perch[which]!, P0 = site.perch[0]!, R = site.radius - which * 3, C = site.center, alt = site.alt + which * 2.2;
    // both birds share the lead bird's entry / exit angles and angular speed, so the pair stays together lap after lap
    const out = { x: C.x - P0.x, z: C.z - P0.z }; const ol = Math.hypot(out.x, out.z) || 1; out.x /= ol; out.z /= ol;
    const R0 = site.radius;
    const circ = (th: number): EV3 => ({ x: C.x + Math.cos(th) * (R + 2.5 * Math.sin(th * 2 + 0.7)), y: alt + 3 * Math.sin(th * 1.5 + 0.4), z: C.z + Math.sin(th) * (R + 2.5 * Math.sin(th * 2 + 0.7)) });
    const circ0 = (th: number): EV3 => ({ x: C.x + Math.cos(th) * (R0 + 2.5 * Math.sin(th * 2 + 0.7)), y: 0, z: C.z + Math.sin(th) * (R0 + 2.5 * Math.sin(th * 2 + 0.7)) });
    const tan0 = (th: number) => { const a = circ0(th - 0.01), b = circ0(th + 0.01); const l = Math.hypot(b.x - a.x, b.z - a.z) || 1; return { x: (b.x - a.x) / l, z: (b.z - a.z) / l }; };
    const tan = (th: number) => { const a = circ(th - 0.01), b = circ(th + 0.01); const l = Math.hypot(b.x - a.x, b.z - a.z) || 1; return { x: (b.x - a.x) / l, z: (b.z - a.z) / l }; };
    // entry: where the circle carries on the take-off line; exit (after the laps): where it heads back to the tree
    let thE = 0, best = -Infinity;
    for (let k = 0; k < 360; k++) { const th = (k / 360) * Math.PI * 2, p = circ(th), tg = tan(th), d = Math.hypot(p.x - P0.x, p.z - P0.z); const sc = tg.x * out.x + tg.z * out.z - Math.abs(d - 34) / 40; if (sc > best) { best = sc; thE = th; } }
    // exit: on the lead's circle (both birds leave it at the same angle), home over the pond from the green side
    let thX = thE + EAGLE.laps * Math.PI * 2; best = -Infinity; let ext = 0;
    for (let k = 0; k < 360; k++) { const th = thE + EAGLE.laps * Math.PI * 2 + (k / 360) * Math.PI * 2, p = circ0(th), tg = tan0(th); const bx = P0.x - p.x, bz = P0.z - p.z, bl = Math.hypot(bx, bz) || 1; const ap = ((p.x - P0.x) * site.approach.x + (p.z - P0.z) * site.approach.z) / bl; const sc = 0.35 * (tg.x * bx + tg.z * bz) / bl - Math.abs(bl - 52) / 45 + 2.5 * ap; if (sc > best) { best = sc; ext = th; } } // home over the pond from the green side (the photo's line), a long straight glide
    thX = ext;
    const E = circ(thE), tE = tan(thE), X = circ(thX), tX = tan(thX);
    const take = bez(P, { x: P.x + out.x * 7, y: P.y - 2.2, z: P.z + out.z * 7 }, { x: E.x - tE.x * 16, y: E.y - 4, z: E.z - tE.z * 16 }, E);
    const lapPts: EV3[] = []; const N = Math.ceil((thX - thE) * 60);
    for (let i = 0; i <= N; i++) lapPts.push(circ(thE + ((thX - thE) * i) / N));
    const soar = seg(lapPts);
    const back = { x: P.x - X.x, z: P.z - X.z }; const bl = Math.hypot(back.x, back.z) || 1; back.x /= bl; back.z /= bl;
    const land = bez(X, { x: X.x + tX.x * 12, y: X.y - 2, z: X.z + tX.z * 12 }, { x: P.x - back.x * 16, y: P.y + 4.0, z: P.z - back.z * 16 }, P);
    // speed profiles -> time tables
    const timeOf = (s: Seg, v: (u: number) => number) => { const K = 400, ts = [0]; for (let k = 1; k <= K; k++) { const u0 = (k - 1) / K, u1 = k / K; ts.push(ts[k - 1]! + (s.len / K) / ((v(u0) + v(u1)) / 2)); } return ts; };
    const vTake = (u: number) => lerp(2.2, EAGLE.soarSpeed, sstep(0, 0.7, u));
    const vSoar = (u: number) => EAGLE.soarSpeed * (R / R0) * (1 + 0.08 * Math.sin(u * 23));
    const vLand = (u: number) => lerp(EAGLE.soarSpeed, 1.4, sstep(0.45, 1, u));
    const segs = [take, soar, land], vs = [vTake, vSoar, vLand], tabs = segs.map((s, i) => timeOf(s, vs[i]!));
    this.tTakeoff = EAGLE.perchDur;
    this.tSoar = this.tTakeoff + tabs[0]![tabs[0]!.length - 1]!;
    this.tLand = this.tSoar + tabs[1]![tabs[1]!.length - 1]!;
    this.period = this.tLand + tabs[2]![tabs[2]!.length - 1]!;
    const n = Math.ceil(this.period / EAGLE.dt) + 1; this.n = n;
    this.pos = new Float64Array(n * 3); this.yaw = new Float64Array(n); this.pitch = new Float64Array(n); this.bank = new Float64Array(n);
    const starts = [this.tTakeoff, this.tSoar, this.tLand];
    const place = (t: number): EV3 => {
      if (t <= this.tTakeoff) return { ...P };
      const i = t < this.tSoar ? 0 : t < this.tLand ? 1 : 2, tl = t - starts[i]!, tb = tabs[i]!, K = tb.length - 1;
      let lo = 0, hi = K; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (tb[m]! <= tl) lo = m; else hi = m; }
      const f = clamp((tl - tb[lo]!) / Math.max(1e-9, tb[hi]! - tb[lo]!), 0, 1);
      return at(segs[i]!, ((lo + f) / K) * segs[i]!.len);
    };
    for (let k = 0; k < n; k++) { const p = place(Math.min(this.period, k * EAGLE.dt)); this.pos[k * 3] = p.x; this.pos[k * 3 + 1] = p.y; this.pos[k * 3 + 2] = p.z; }
    // attitude from the motion: heading + climb, and the bank a gliding bird holds in a turn (tan(bank) = v * yaw rate / g)
    let prevYaw = site.face[which]!;
    for (let k = 0; k < n; k++) {
      const t = k * EAGLE.dt;
      if (t <= this.tTakeoff + 1e-9) { this.yaw[k] = site.face[which]!; continue; }
      const a = Math.max(0, k - 2), b = Math.min(n - 1, k + 2);
      const dx = this.pos[b * 3]! - this.pos[a * 3]!, dy = this.pos[b * 3 + 1]! - this.pos[a * 3 + 1]!, dz = this.pos[b * 3 + 2]! - this.pos[a * 3 + 2]!;
      const h = Math.hypot(dx, dz);
      let y = h > 1e-4 ? Math.atan2(dz, dx) : prevYaw;
      while (y - prevYaw > Math.PI) y -= Math.PI * 2; while (y - prevYaw < -Math.PI) y += Math.PI * 2;
      // ease the heading from the perch facing into the flight line over the first 0.8 s
      const w = sstep(this.tTakeoff, this.tTakeoff + 0.8, t);
      this.yaw[k] = lerp(site.face[which]!, y, w) ; prevYaw = this.yaw[k]!;
      this.pitch[k] = clamp(Math.atan2(dy, Math.max(1e-4, h)), -0.45, 0.4) * w;
    }
    for (let k = 0; k < n; k++) {
      const a = Math.max(0, k - 6), b = Math.min(n - 1, k + 6);
      const rate = (this.yaw[b]! - this.yaw[a]!) / Math.max(1e-6, (b - a) * EAGLE.dt);
      const t = k * EAGLE.dt, spd = this.speedAt(t);
      this.bank[k] = t <= this.tTakeoff ? 0 : clamp(Math.atan((spd * rate) / 9.81), -0.6, 0.6);
    }
  }
  private speedAt(t: number): number {
    const k = clamp(Math.round(t / EAGLE.dt), 1, this.n - 2);
    return Math.hypot(this.pos[(k + 1) * 3]! - this.pos[(k - 1) * 3]!, this.pos[(k + 1) * 3 + 1]! - this.pos[(k - 1) * 3 + 1]!, this.pos[(k + 1) * 3 + 2]! - this.pos[(k - 1) * 3 + 2]!) / (2 * EAGLE.dt);
  }
  position(t: number): EV3 {
    t = ((t % this.period) + this.period) % this.period;
    const f = t / EAGLE.dt, k = Math.min(this.n - 2, Math.floor(f)), u = f - k;
    return { x: lerp(this.pos[k * 3]!, this.pos[(k + 1) * 3]!, u), y: lerp(this.pos[k * 3 + 1]!, this.pos[(k + 1) * 3 + 1]!, u), z: lerp(this.pos[k * 3 + 2]!, this.pos[(k + 1) * 3 + 2]!, u) };
  }
  mode(t: number): EagleMode { t = ((t % this.period) + this.period) % this.period; return t <= this.tTakeoff ? "perch" : t < this.tSoar ? "takeoff" : t < this.tLand ? "soar" : "land"; }
  state(t: number): EagleState {
    t = ((t % this.period) + this.period) % this.period;
    const f = t / EAGLE.dt, k = Math.min(this.n - 2, Math.floor(f)), u = f - k;
    const mode = this.mode(t), pos = this.position(t);
    const yaw = lerp(this.yaw[k]!, this.yaw[k + 1]!, u), pitch = lerp(this.pitch[k]!, this.pitch[k + 1]!, u), bank = lerp(this.bank[k]!, this.bank[k + 1]!, u);
    let flapAmp = 0, freq = 2.3, flare = 0, legs = 0, fold = 0;
    if (mode === "perch") {
      fold = 1 - sstep(this.tTakeoff - 0.5, this.tTakeoff, t); legs = 1;
      flapAmp = (1 - fold) * 0.8; freq = 2.8;
    } else if (mode === "takeoff") {
      const lt = t - this.tTakeoff, d = this.tSoar - this.tTakeoff;
      flapAmp = 1 - sstep(d * 0.45, d * 0.7, lt); freq = 2.8 - lt * 0.15; legs = 1 - sstep(0.3, 1.6, lt);
    } else if (mode === "soar") {
      // mostly gliding; a few slow, deep beats every ~9 s keep the speed up
      const lt = t - this.tSoar, c = lt % 9.3;
      flapAmp = c < 1.6 ? Math.sin((c / 1.6) * Math.PI) * 0.55 : 0; freq = 2.1;
    } else {
      const lt = t - this.tLand, d = this.period - this.tLand;
      flare = sstep(d - 2.0, d - 0.25, lt); legs = sstep(d - 2.4, d - 0.6, lt);
      flapAmp = flare * 0.75; freq = 3.0;
      fold = sstep(d - 0.12, d, lt);
    }
    const flapPhase = t * freq * Math.PI * 2;
    return { pos, yaw, pitch: pitch + flare * 0.42, bank: bank * (1 - flare), mode, fold, flapPhase, flapAmp, flare, legs };
  }
}

/** Both birds, on one shared clock (seconds). */
export class EaglePair {
  readonly birds: [EagleCycle, EagleCycle];
  clock = 0;
  constructor(readonly site: EagleSite) { this.birds = [new EagleCycle(site, 0), new EagleCycle(site, 1)]; }
  get period(): number { return this.birds[0].period; }
  tOf(i: 0 | 1, clock = this.clock): number { return clock - (i === 1 ? EAGLE.lag : 0); }
  state(i: 0 | 1, clock = this.clock): EagleState { return this.birds[i].state(this.tOf(i, clock)); }
  /** midpoint of the pair */
  centroid(clock = this.clock): EV3 { const a = this.birds[0].position(this.tOf(0, clock)), b = this.birds[1].position(this.tOf(1, clock)); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }; }
  /** the soaring clock where the pair, dmin..dmax m out, is heading most directly at a point (the eagle cam: gliding in toward their tree) */
  clockApproaching(p: { x: number; z: number }, dmin = 28, dmax = 48): number {
    const b = this.birds[0]; let best = b.tSoar + EAGLE.lag + 2, bs = -Infinity;
    for (let c = b.tSoar + EAGLE.lag + 2; c < b.tLand - 8; c += 0.1) {
      const q = this.centroid(c), d = Math.hypot(p.x - q.x, p.z - q.z), y = this.yaw(c);
      const sc = (Math.cos(y) * (p.x - q.x) + Math.sin(y) * (p.z - q.z)) / d - (d < dmin ? (dmin - d) / 10 : d > dmax ? (d - dmax) / 10 : 0);
      if (sc > bs) { bs = sc; best = c; }
    }
    return best;
  }
  /** the pair's mean heading (rad) */
  yaw(clock = this.clock): number { const a = this.state(0, clock).yaw, b = this.state(1, clock).yaw; return Math.atan2(Math.sin(a) + Math.sin(b), Math.cos(a) + Math.cos(b)); }
  /** both in the air (not perched / landing / taking off) */
  soaring(clock = this.clock): boolean { return this.birds[0].mode(this.tOf(0, clock)) === "soar" && this.birds[1].mode(this.tOf(1, clock)) === "soar"; }
  /** the clock value (inside the soar laps of both birds) where the pair's midpoint passes closest to a point */
  clockNear(p: EV3, margin = 0): number {
    const b = this.birds[0]; let best = b.tSoar + EAGLE.lag + margin, bd = Infinity;
    for (let c = b.tSoar + EAGLE.lag + margin; c < b.tLand - margin; c += 0.1) { const q = this.centroid(c); const d = Math.hypot(q.x - p.x, (q.y - p.y) * 0.5, q.z - p.z); if (d < bd) { bd = d; best = c; } }
    return best;
  }
}
