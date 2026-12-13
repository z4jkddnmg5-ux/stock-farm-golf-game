// Practice facilities (Driving Range + Putting Green): pure rules, no DOM / Three.js, unit-tested in tests/practice.test.ts.
import type { Surface, V3 } from "./course";
import { YD, type ClubId } from "./physics";

export type PracticeKind = "range" | "putting";
export const FT = 0.3048;

/** what practice needs from a Course (keeps the rules testable on synthetic greens) */
export interface PracticeCourse {
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number): V3;
  surfaceAt(x: number, z: number): Surface;
  onGreenRing(x: number, z: number): boolean;
  data: { green: { ring: [number, number][] } };
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** distance (m) from a game-frame point to the green outline (ring is u/v, game z = -v) */
export function ringDistance(ring: [number, number][], x: number, z: number): number {
  const u = x, v = -z;
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j]!, [bx, by] = ring[i]!;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / l2));
    d = Math.min(d, Math.hypot(u - ax - dx * t, v - ay - dy * t));
  }
  return d;
}
export function slopePercent(c: PracticeCourse, x: number, z: number): number {
  const n = c.normalAt(x, z);
  return (Math.hypot(n.x, n.z) / Math.max(1e-6, n.y)) * 100;
}

/** Real cup positions for the practice green: well inside the real lidar outline, on cuttable (<= 3.2 %) slope, spread out. */
export function cupSpots(c: PracticeCourse, count = 4, seed = 11): V3[] {
  const ring = c.data.green.ring;
  const us = ring.map((r) => r[0]), vs = ring.map((r) => r[1]);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const cand: { x: number; z: number; s: number; e: number }[] = [];
  for (let u = u0; u <= u1; u += 0.5) for (let v = v0; v <= v1; v += 0.5) {
    const x = u, z = -v;
    if (!c.onGreenRing(x, z)) continue;
    const e = ringDistance(ring, x, z);
    if (e < 2.6) continue;
    const s = slopePercent(c, x, z);
    if (s > 3.2) continue;
    cand.push({ x, z, s, e });
  }
  const out: V3[] = [];
  if (!cand.length) return out;
  const rand = mulberry32(seed);
  // farthest-point sampling from a random start: cups spread across the green
  let first = cand[Math.floor(rand() * cand.length)]!;
  out.push({ x: first.x, y: c.heightAt(first.x, first.z), z: first.z });
  while (out.length < count) {
    let best: (typeof cand)[number] | null = null, bd = -1;
    for (const p of cand) {
      const d = Math.min(...out.map((o) => Math.hypot(o.x - p.x, o.z - p.z))) - p.s * 0.4;
      if (d > bd) { bd = d; best = p; }
    }
    if (!best || bd < 4) break;
    out.push({ x: best.x, y: c.heightAt(best.x, best.z), z: best.z });
  }
  return out;
}

export type PuttBand = "short" | "mid" | "lag";
export const PUTT_BANDS: Record<PuttBand, { label: string; minFt: number; maxFt: number }> = {
  short: { label: "3–8 ft", minFt: 3, maxFt: 8 },
  mid: { label: "8–20 ft", minFt: 8, maxFt: 20 },
  lag: { label: "20–45 ft", minFt: 20, maxFt: 45 },
};
export const BAND_ORDER: PuttBand[] = ["short", "mid", "lag"];

/** A ball spot on the real green surface at a distance inside the band from the cup (falls back to the closest legal spot). */
export function puttSpot(c: PracticeCourse, cup: V3, band: PuttBand, rand: () => number): V3 {
  const b = PUTT_BANDS[band];
  let best: V3 | null = null, bestErr = Infinity;
  for (let k = 0; k < 160; k++) {
    const dFt = b.minFt + rand() * (b.maxFt - b.minFt);
    const a = rand() * Math.PI * 2, d = dFt * FT;
    const x = cup.x + Math.sin(a) * d, z = cup.z + Math.cos(a) * d;
    if (!c.onGreenRing(x, z)) continue;
    const e = ringDistance(c.data.green.ring, x, z);
    if (e > 0.6) return { x, y: c.heightAt(x, z), z };
    if (0.6 - e < bestErr) { bestErr = 0.6 - e; best = { x, y: c.heightAt(x, z), z }; }
  }
  if (best) return best;
  // shrink toward the cup until on the green
  for (let f = 1; f > 0.05; f -= 0.05) {
    const x = cup.x + (b.minFt * FT) * f, z = cup.z;
    if (c.onGreenRing(x, z)) return { x, y: c.heightAt(x, z), z };
  }
  return { x: cup.x + 1, y: c.heightAt(cup.x + 1, cup.z), z: cup.z };
}

/** Break read from the simulated roll (aimed straight at the cup): how far the ball is pushed off the line by the time
 *  it reaches the cup's distance, plus the elevation change. + side = it breaks to the golfer's right. */
export function breakFromPath(ball: V3, cup: V3, path: { x: number; y: number; z: number }[]): { sideCm: number; dir: "left" | "right" | "straight"; elevCm: number } {
  const dx = cup.x - ball.x, dz = cup.z - ball.z, L = Math.hypot(dx, dz) || 1;
  const fx = dx / L, fz = dz / L, rx = -fz, rz = fx;
  let side = 0, got = false;
  for (const p of path) {
    const along = (p.x - ball.x) * fx + (p.z - ball.z) * fz;
    side = (p.x - ball.x) * rx + (p.z - ball.z) * rz;
    if (along >= L) { got = true; break; }
  }
  void got;
  const cm = Math.round(side * 100);
  return { sideCm: Math.abs(cm), dir: Math.abs(cm) < 4 ? "straight" : cm > 0 ? "right" : "left", elevCm: Math.round((cup.y - ball.y) * 100) };
}

/** Range target for a club: the real yardage marker / target green nearest its stock carry. */
export interface RangeTarget { label: string; yd: number; x: number; z: number; green?: boolean }
export function rangeTargets(d: { yardage: { yd: number; uv: [number, number] }[]; targets: { uv: [number, number] }[] }): RangeTarget[] {
  const t: RangeTarget[] = d.yardage.map((y) => ({ label: y.yd + " yd marker", yd: y.yd, x: y.uv[0], z: -y.uv[1] }));
  d.targets.forEach((g, i) => {
    const yd = Math.round(Math.hypot(g.uv[0], g.uv[1]) / YD);
    t.push({ label: "Target green " + (i + 1), yd, x: g.uv[0], z: -g.uv[1], green: true });
  });
  return t.sort((a, b) => a.yd - b.yd);
}
export function targetFor(targets: RangeTarget[], carryYd: number): RangeTarget {
  let best = targets[0]!, bd = Infinity;
  for (const t of targets) { const d = Math.abs(t.yd - carryYd) - (t.green ? 4 : 0); if (d < bd) { bd = d; best = t; } }
  return best;
}

/** Launch-monitor numbers for one range ball. */
export interface ShotNumbers { club: ClubId; ballMph: number; launchDeg: number; spinRpm: number; apexFt: number; carryYd: number; totalYd: number; offlineYd: number; descentDeg: number }
export class RangeSession {
  readonly shots: ShotNumbers[] = [];
  add(s: ShotNumbers): void { this.shots.push(s); }
  get balls(): number { return this.shots.length; }
  clubAvg(id: ClubId): { n: number; carry: number; total: number; offline: number } | null {
    const l = this.shots.filter((s) => s.club === id);
    if (!l.length) return null;
    const avg = (f: (s: ShotNumbers) => number) => l.reduce((a, s) => a + f(s), 0) / l.length;
    return { n: l.length, carry: Math.round(avg((s) => s.carryYd)), total: Math.round(avg((s) => s.totalYd)), offline: Math.round(avg((s) => Math.abs(s.offlineYd))) };
  }
}
export class PuttSession {
  made = 0; tries = 0; streak = 0; best = 0;
  readonly byBand: Record<PuttBand, { made: number; tries: number }> = { short: { made: 0, tries: 0 }, mid: { made: 0, tries: 0 }, lag: { made: 0, tries: 0 } };
  record(band: PuttBand, holed: boolean): void {
    this.tries++; this.byBand[band].tries++;
    if (holed) { this.made++; this.byBand[band].made++; this.streak++; this.best = Math.max(this.best, this.streak); } else this.streak = 0;
  }
  get pct(): number { return this.tries ? Math.round((this.made / this.tries) * 100) : 0; }
}
