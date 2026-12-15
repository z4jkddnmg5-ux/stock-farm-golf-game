// Montana wildlife moments (pure math + state, no DOM / three.js, unit tested):
//  - hole 15: a grizzly ambling back and forth across the fairway in the second-shot zone,
//  - hole 17: a bull moose standing off the tee at the edge of the rough, watching the golfer tee off,
//  - hole 11: a bull elk slowly circling the green on the apron / rough, grazing now and then, while you putt.
// They are ambient and in-world only: never a cutaway, never a collider (physics is untouched). Every route is checked against the traced
// surfaces (no cart path, bunker, water, green or tee box under any part of the animal) and every foot is planted on the real terrain.

import type { Course, Surface } from "./course";

export interface WP { x: number; z: number }
export interface WP3 { x: number; y: number; z: number }
export type Species = "grizzly" | "moose" | "elk";
export const WILD_HOLES: Record<Species, number> = { grizzly: 15, moose: 17, elk: 11 };
/** surfaces no animal may stand on (any part of its footprint) */
export const FORBIDDEN: Surface[] = ["cart", "bunker", "water", "green", "tee"];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const sstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function rng(seed: number): () => number { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------------- surfaces ----------------
function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
/** metres from (x, z) to the edge of the nearest traced cart path ribbon (Infinity with none) */
export function cartDistance(course: Course, x: number, z: number): number {
  const cp = course.data.cartPaths; if (!cp) return Infinity;
  let best = Infinity;
  for (const line of cp.lines) for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!;
    best = Math.min(best, segDist(x, z, a[0], -a[1], b[0], -b[1]) - cp.width / 2);
  }
  return best;
}
/** metres from (x, z) to the putting surface's traced edge (negative inside it) */
export function greenDistance(course: Course, x: number, z: number): number {
  const ring = course.data.green.ring; let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) best = Math.min(best, segDist(x, -z, ring[j]![0], ring[j]![1], ring[i]![0], ring[i]![1]));
  return course.onGreenRing(x, z) ? -best : best;
}
/** a disc of radius r around (x, z) is on allowed ground: in bounds, no forbidden surface cell, clear of the cart path ribbons */
export function clearOf(course: Course, x: number, z: number, r: number): boolean {
  if (!course.inBounds(x - r, z - r) || !course.inBounds(x + r, z + r)) return false;
  for (let k = 0; k <= 16; k++) {
    const rr = k === 0 ? 0 : k <= 8 ? r : r * 0.5, a = (k % 8) * (Math.PI / 4) + (k > 8 ? Math.PI / 8 : 0);
    if (FORBIDDEN.includes(course.surfaceAt(x + Math.cos(a) * rr, z + Math.sin(a) * rr))) return false;
  }
  return cartDistance(course, x, z) > r;
}
/** a disc is clear of every tree trunk (crowns may overhang; trunks may not stand inside an animal) */
export function clearOfTrunks(course: Course, x: number, z: number, r: number): boolean {
  return !course.treesNear(x, z).some((t) => Math.hypot(t.x - x, t.z - z) < r + 0.6);
}

// ---------------- routes ----------------
export interface PathPose { x: number; z: number; /** heading: atan2(dz, dx) of travel */ yaw: number }
export class Path {
  readonly pts: WP[]; readonly cum: number[]; readonly len: number;
  constructor(ctrl: WP[], readonly closed: boolean, smoothIters = 3, spacing = 0.5) {
    let p = ctrl.slice();
    for (let it = 0; it < smoothIters; it++) { // Chaikin corner cutting -> smooth, gentle turns
      const q: WP[] = []; const n = p.length;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const a = p[i]!, b = p[(i + 1) % n]!;
        q.push({ x: lerp(a.x, b.x, 0.25), z: lerp(a.z, b.z, 0.25) }, { x: lerp(a.x, b.x, 0.75), z: lerp(a.z, b.z, 0.75) });
      }
      if (!closed) { q.unshift(p[0]!); q.push(p[n - 1]!); }
      p = q;
    }
    if (closed) p.push({ ...p[0]! });
    // resample at an even spacing
    const raw = [0]; for (let i = 1; i < p.length; i++) raw.push(raw[i - 1]! + Math.hypot(p[i]!.x - p[i - 1]!.x, p[i]!.z - p[i - 1]!.z));
    const L = raw[raw.length - 1]!, N = Math.max(2, Math.ceil(L / spacing)), pts: WP[] = [];
    let j = 0;
    for (let k = 0; k <= N; k++) {
      const d = (k / N) * L; while (j < raw.length - 2 && raw[j + 1]! < d) j++;
      const f = (d - raw[j]!) / Math.max(1e-9, raw[j + 1]! - raw[j]!);
      pts.push({ x: lerp(p[j]!.x, p[j + 1]!.x, f), z: lerp(p[j]!.z, p[j + 1]!.z, f) });
    }
    this.pts = pts; this.cum = pts.map((_, k) => (k / N) * L); this.len = L;
  }
  at(s: number): PathPose {
    const L = this.len;
    s = this.closed ? ((s % L) + L) % L : clamp(s, 0, L);
    const f = (s / L) * (this.pts.length - 1), k = Math.min(this.pts.length - 2, Math.floor(f)), u = f - k;
    const a = this.pts[k]!, b = this.pts[k + 1]!;
    // heading from a short central difference (smooth through the resampled points)
    const h = 0.9, p0 = this.raw(s - h), p1 = this.raw(s + h);
    return { x: lerp(a.x, b.x, u), z: lerp(a.z, b.z, u), yaw: Math.atan2(p1.z - p0.z, p1.x - p0.x) };
  }
  private raw(s: number): WP {
    const L = this.len; s = this.closed ? ((s % L) + L) % L : clamp(s, 0, L);
    const f = (s / L) * (this.pts.length - 1), k = Math.min(this.pts.length - 2, Math.floor(f)), u = f - k;
    return { x: lerp(this.pts[k]!.x, this.pts[k + 1]!.x, u), z: lerp(this.pts[k]!.z, this.pts[k + 1]!.z, u) };
  }
  /** the tightest turn radius along the route (m) */
  minTurnRadius(): number {
    let r = Infinity; const ds = 2;
    for (let s = 0; s < (this.closed ? this.len : this.len - 2 * ds); s += 1) {
      const a = this.at(s).yaw, b = this.at(s + ds).yaw; let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
      if (Math.abs(d) > 1e-6) r = Math.min(r, ds / Math.abs(d));
    }
    return r;
  }
}

// ---------------- species ----------------
export interface LegSpec { fwd: number; side: number; /** gait phase offset (cycles) */ off: number; front: boolean }
export interface SpeciesSpec {
  /** body length (m) and the footprint radius checked against forbidden surfaces */
  length: number; radius: number;
  /** hip / shoulder pivot height above the ground when standing (m) */
  hipH: number; shoulderH: number;
  /** upper / lower leg bone lengths (m) */
  front: [number, number]; hind: [number, number];
  stride: number; duty: number; lift: number;
  walkSpeed: number;
  legs: LegSpec[];
}
const legs4 = (fx: number, hx: number, fs: number, hs: number): LegSpec[] => [
  // lateral-sequence walk: LH, LF, RH, RF a quarter cycle apart
  { fwd: hx, side: -hs, off: 0, front: false }, { fwd: fx, side: -fs, off: 0.25, front: true },
  { fwd: hx, side: hs, off: 0.5, front: false }, { fwd: fx, side: fs, off: 0.75, front: true },
];
export const SPECIES: Record<Species, SpeciesSpec> = {
  // adult male grizzly ~2.1 m nose to tail, ~1.0-1.1 m at the shoulder hump; a slow rolling amble ~0.7 m/s
  grizzly: { length: 2.1, radius: 1.3, hipH: 0.8, shoulderH: 0.84, front: [0.45, 0.47], hind: [0.47, 0.45], stride: 1.05, duty: 0.62, lift: 0.11, walkSpeed: 0.7, legs: legs4(0.62, -0.58, 0.2, 0.19) },
  // bull moose ~3 m long, ~1.9 m at the withers, long legs
  moose: { length: 3.0, radius: 1.8, hipH: 1.45, shoulderH: 1.52, front: [0.86, 0.86], hind: [0.86, 0.82], stride: 1.9, duty: 0.62, lift: 0.16, walkSpeed: 1.1, legs: legs4(0.9, -0.88, 0.24, 0.24) },
  // bull elk ~2.4 m long, ~1.5 m at the shoulder; an unhurried walk ~1 m/s between grazing stops
  elk: { length: 2.4, radius: 1.5, hipH: 1.13, shoulderH: 1.2, front: [0.6, 0.62], hind: [0.62, 0.58], stride: 1.45, duty: 0.63, lift: 0.12, walkSpeed: 1.0, legs: legs4(0.72, -0.72, 0.18, 0.19) },
};

// ---------------- gait: planted feet, no sliding ----------------
/**
 * World foot positions for a body travelling a route, at route distance s. Each foot is planted at a fixed world spot for its whole stance
 * (the body passes over it) and swings in an arc to the next spot: the planted spot only depends on the cycle index, so a stance foot never
 * moves however the speed changes. rest (0..1) blends every swinging foot down onto its next plant (standing / grazing).
 */
export function footTargets(path: Path, s: number, rest: number, spec: SpeciesSpec, ground: (x: number, z: number) => number): WP3[] {
  const phase = s / spec.stride;
  return spec.legs.map((lg) => {
    const g = phase + lg.off, k = Math.floor(g), p = g - k;
    const anchor = (kk: number): WP3 => {
      const sm = (kk - lg.off + spec.duty / 2) * spec.stride, q = path.at(sm), c = Math.cos(q.yaw), sn = Math.sin(q.yaw);
      // fwd along the heading, side to the right of it (right of travel = (-sin, cos) in x/z for heading atan2(z, x))
      const x = q.x + c * lg.fwd - sn * lg.side, z = q.z + sn * lg.fwd + c * lg.side;
      return { x, y: ground(x, z), z };
    };
    const a = anchor(k);
    if (p < spec.duty) return a; // stance: planted
    const b = anchor(k + 1), u = (p - spec.duty) / (1 - spec.duty), e = u * u * (3 - 2 * u);
    const walk = { x: lerp(a.x, b.x, e), z: lerp(a.z, b.z, e), y: 0 };
    const x = lerp(walk.x, b.x, rest), z = lerp(walk.z, b.z, rest);
    const lift = Math.sin(u * Math.PI) * spec.lift * (1 - rest);
    return { x, y: ground(x, z) + lift, z };
  });
}
/** body pose over the feet: height from the terrain under the shoulders and hips (legs never over-stretched), pitch from the slope between them */
export function bodyPose(path: Path, s: number, spec: SpeciesSpec, ground: (x: number, z: number) => number): { x: number; z: number; yaw: number; y: number; pitch: number } {
  const q = path.at(s), c = Math.cos(q.yaw), sn = Math.sin(q.yaw);
  const fx = spec.legs.find((l) => l.front)!.fwd, hx = spec.legs.find((l) => !l.front)!.fwd;
  const gF = ground(q.x + c * fx, q.z + sn * fx), gH = ground(q.x + c * hx, q.z + sn * hx);
  const pitch = Math.atan2(gF - gH, fx - hx);
  return { x: q.x, z: q.z, yaw: q.yaw, y: (gF + gH) / 2, pitch };
}

// ---------------- behaviour ----------------
export type Activity = "walk" | "graze" | "wait";
export interface WalkerOpts { keepAway: number; walk: [number, number]; graze: [number, number]; seed: number }
/** an animal ambling along a route: walk bouts and graze / sniff stops; it waits (grazing) instead of walking toward the golfer */
export class Walker {
  s = 0; speed = 0; activity: Activity = "walk"; timer: number; rest = 0; /** 0..1 head down (grazing / sniffing) */ headDown = 0;
  private rnd: () => number;
  constructor(readonly path: Path, readonly spec: SpeciesSpec, readonly opts: WalkerOpts, s0 = 0) {
    this.s = s0; this.rnd = rng(opts.seed); this.timer = this.pick(opts.walk);
  }
  private pick(r: [number, number]): number { return lerp(r[0], r[1], this.rnd()); }
  /** too close to the golfer / ball ahead: the next few metres bring it nearer and inside keepAway */
  blocked(avoid: WP | null): boolean {
    if (!avoid) return false;
    const a = this.path.at(this.s), b = this.path.at(this.s + 3);
    const da = Math.hypot(a.x - avoid.x, a.z - avoid.z), db = Math.hypot(b.x - avoid.x, b.z - avoid.z);
    return db < this.opts.keepAway && db <= da;
  }
  update(dt: number, avoid: WP | null): void {
    this.timer -= dt;
    if (this.activity === "walk" && this.timer <= 0) { this.activity = "graze"; this.timer = this.pick(this.opts.graze); }
    else if (this.activity === "graze" && this.timer <= 0) { this.activity = "walk"; this.timer = this.pick(this.opts.walk); }
    const block = this.blocked(avoid);
    if (this.activity === "walk" && block) this.activity = "wait";
    else if (this.activity === "wait" && !block) { this.activity = "walk"; this.timer = this.pick(this.opts.walk); }
    const target = this.activity === "walk" ? this.spec.walkSpeed : 0;
    // ease in / out (~0.8 s), then the feet settle (rest) once nearly stopped
    this.speed += clamp(target - this.speed, -dt * 1.4, dt * 1.4);
    this.s += this.speed * dt;
    const restT = this.speed < 0.08 ? 1 : 0;
    this.rest += clamp(restT - this.rest, -dt * 3, dt * 3);
    const hd = this.activity === "walk" ? 0 : 1;
    this.headDown += clamp(hd - this.headDown, -dt * 0.9, dt * 0.7);
  }
}

// ---------------- hole 15: grizzly ----------------
/** a loop through the second-shot zone of hole 15 (u, v metres): across the fairway at v ~262, round in the right rough, back across at v ~244 */
const GRIZZLY_CTRL: [number, number][] = [
  [-44, 265], [-30, 263.5], [-16, 261.5], [-5, 259.5], [0.5, 256], [1, 250.5], [-3.5, 246], [-14, 244.5], [-28, 243], [-41, 242.5], [-48, 245.5], [-49.5, 252], [-48.5, 260],
];
export function grizzlyPath(): Path { return new Path(GRIZZLY_CTRL.map(([u, v]) => ({ x: u, z: -v })), true); }

// ---------------- hole 11: elk around the green ----------------
/** a loop around the green: the traced green edge pushed out to a target gap, further where a bunker / cart path / tee is in the way */
export function elkPath(course: Course, gap = 5.5, maxGap = 16): Path {
  const ring = course.data.green.ring;
  let cu = 0, cv = 0; for (const [u, v] of ring) { cu += u; cv += v; } cu /= ring.length; cv /= ring.length;
  const N = 40, ctrl: WP[] = [];
  const spec = SPECIES.elk;
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
    // the green edge along this ray
    let r0 = 0; for (let r = 0; r < 80; r += 0.25) { if (!course.onGreenRing(cu + dx * r, -(cv + dz * r))) { r0 = r; break; } }
    let pick = -1;
    for (let g = gap; g <= maxGap; g += 0.5) {
      const x = cu + dx * (r0 + g), z = -(cv + dz * (r0 + g));
      if (clearOf(course, x, z, spec.radius + 0.6) && clearOfTrunks(course, x, z, spec.radius) && greenDistance(course, x, z) > 3.5) { pick = g; break; }
    }
    if (pick < 0) continue;
    ctrl.push({ x: cu + dx * (r0 + pick), z: -(cv + dz * (r0 + pick)) });
  }
  // a smooth loop through the kept points (a 5-point moving average first, so a pushed-out point does not make a kink)
  const sm = ctrl.map((_, i) => { let x = 0, z = 0; for (let d = -2; d <= 2; d++) { const p = ctrl[(i + d + ctrl.length) % ctrl.length]!; x += p.x; z += p.z; } return { x: x / 5, z: z / 5 }; });
  // smoothing pulls a corner back in: wherever the smoothed loop (and the elk's footprint) touches a forbidden cell, push the nearest
  // control point further out from the green and rebuild, until the whole loop is clean
  let path = new Path(sm, true);
  for (let it = 0; it < 40; it++) {
    const bad = new Set<number>();
    for (let s = 0; s < path.len; s += 0.5) {
      const p = path.at(s);
      if (clearOf(course, p.x, p.z, spec.radius + 0.3) && greenDistance(course, p.x, p.z) > 3.8) continue;
      let bi = 0, bd = Infinity; sm.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < bd) { bd = d; bi = i; } });
      bad.add(bi);
    }
    if (!bad.size) break;
    for (const i of bad) { const q = sm[i]!, dx = q.x - cu, dz = -q.z - cv, l = Math.hypot(dx, dz) || 1; q.x += (dx / l) * 0.6; q.z -= (dz / l) * 0.6; }
    path = new Path(sm, true);
  }
  return path;
}
/** the route distance where the elk stands in a camera's view (in front, off the line to one side, 9-40 m out), for the putting view */
export function elkSpotInView(path: Path, cam: WP, dir: WP, halfH: number, avoid: WP | null, keepAway: number): number {
  let best = 0, bs = -Infinity;
  for (let s = 0; s < path.len; s += 0.5) {
    const p = path.at(s), dx = p.x - cam.x, dz = p.z - cam.z, f = dx * dir.x + dz * dir.z, l = -dx * dir.z + dz * dir.x;
    if (f < 9 || f > 40) continue;
    if (avoid && Math.hypot(p.x - avoid.x, p.z - avoid.z) < keepAway + 2) continue;
    const ndc = l / f / Math.tan(halfH);
    const sc = -Math.abs(Math.abs(ndc) - 0.5) * 2 - Math.abs(f - 20) / 30;
    if (sc > bs) { bs = sc; best = s; }
  }
  return best;
}

// ---------------- hole 17: the moose by the tee ----------------
/** camera half-angles for a viewport: the game uses a 50 deg vertical lens on landscape screens, 62 deg on portrait phones */
export function lensHalf(aspect: number): { v: number; h: number } {
  const v = ((aspect < 0.8 ? 62 : 50) / 2) * (Math.PI / 180);
  return { v, h: Math.atan(Math.tan(v) * aspect) };
}
/** the address camera's position for a tee shot (5 m back on the target line, as thirdPersonCam) and the target direction */
export function teeCam(tee: WP, pin: WP): { cam: WP; dir: WP } {
  const dx = pin.x - tee.x, dz = pin.z - tee.z, l = Math.hypot(dx, dz) || 1, dir = { x: dx / l, z: dz / l };
  return { cam: { x: tee.x - dir.x * 5, z: tee.z - dir.z * 5 }, dir };
}
/** horizontal NDC of a ground point in a camera looking along dir (+1 = right edge) */
export function ndcX(p: WP, cam: WP, dir: WP, halfH: number): number {
  const dx = p.x - cam.x, dz = p.z - cam.z, f = dx * dir.x + dz * dir.z, l = -dx * dir.z + dz * dir.x;
  return f <= 0 ? Infinity : l / f / Math.tan(halfH);
}
/**
 * Where the moose stands: 25-45 m from the tee, to the right of the line (the golfer stands left of the ball in the address view), in the frame's
 * right third for this screen shape, on rough / native ground clear of the cart path, bunkers, water and tees, preferably at the edge of the trees.
 */
export function mooseSpot(course: Course, aspect: number): { x: number; z: number; face: number } | null {
  const tee = course.teePos("gold"), { cam, dir } = teeCam(tee, course.pin), { h } = lensHalf(aspect);
  // portrait phones keep their button column at the right edge (ndc > ~0.66): aim the moose just inside it
  const nT = aspect < 1 ? 0.44 : 0.62;
  const spec = SPECIES.moose; let best: { x: number; z: number; face: number } | null = null, bs = -Infinity;
  for (let f = 22; f <= 46; f += 1) for (let l = 2; l <= 40; l += 0.5) {
    const x = tee.x + dir.x * f - dir.z * l, z = tee.z + dir.z * f + dir.x * l;
    const d = Math.hypot(x - tee.x, z - tee.z); if (d < 25 || d > 45) continue;
    const n = ndcX({ x, z }, cam, dir, h); if (n < 0.36 || n > 0.8) continue;
    const surf = course.surfaceAt(x, z); if (surf === "fairway") continue;
    if (!clearOf(course, x, z, spec.radius + 0.8) || !clearOfTrunks(course, x, z, spec.radius)) continue;
    const near = course.treesNear(x, z).reduce((m, t) => Math.min(m, Math.hypot(t.x - x, t.z - z)), Infinity);
    const slope = Math.abs(course.heightAt(x + 1.5, z) - course.heightAt(x - 1.5, z)) + Math.abs(course.heightAt(x, z + 1.5) - course.heightAt(x, z - 1.5));
    const sc = -Math.abs(n - nT) * 3 - Math.abs(d - 33) / 12 - (near < 14 ? 0 : 0.6) - (near < 4 ? 0.8 : 0) - slope * 0.8;
    if (sc > bs) { bs = sc; const toTee = Math.atan2(tee.z - z, tee.x - x); best = { x, z, face: toTee + 1.25 }; } // broadside-ish to the tee, head turned to it
  }
  return best;
}
/** head yaw (relative to the body, clamped to what a neck can turn) that looks from the head at a target */
export function headYawTo(body: { x: number; z: number; yaw: number }, target: WP, max = 1.25): number {
  let d = Math.atan2(target.z - body.z, target.x - body.x) - body.yaw;
  while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
  return clamp(d, -max, max);
}
