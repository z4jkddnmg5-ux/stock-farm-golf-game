// Solid-world collision for Explore Stock Farm (pure, tested): tree trunks, lamp / fence posts (circles), loungers,
// parked vehicles, the barn, bar counter (oriented rects), fence runs + clubhouse walls (thick segments) and building
// footprints (polygons), in a 16 m spatial hash. Walkers / vehicles slide along whatever they touch; spawns are
// pushed to the nearest spot with real clearance so nobody ever starts clipped into furniture.
import { pointInPoly, polyBounds, segDist, type EN } from "./data";
import type { ORect } from "./horse-farm";

type Solid =
  | { k: "c"; e: number; n: number; r: number; tag: string }
  | { k: "r"; r: ORect; tag: string }
  | { k: "w"; a: EN; b: EN; t: number; tag: string }
  | { k: "p"; poly: EN[]; tag: string };

const CELL = 16;
export class Collider {
  private grid = new Map<number, Solid[]>();
  /** tags whose solids are ignored (e.g. a procedural footprint after its hero model replaced it) */
  readonly disabled = new Set<string>();
  count = 0;
  private key(i: number, j: number): number { return i * 100003 + j; }
  private insert(s: Solid, eMin: number, eMax: number, nMin: number, nMax: number): void {
    for (let i = Math.floor(eMin / CELL); i <= Math.floor(eMax / CELL); i++) for (let j = Math.floor(nMin / CELL); j <= Math.floor(nMax / CELL); j++) {
      const k = this.key(i, j); let l = this.grid.get(k); if (!l) this.grid.set(k, (l = [])); l.push(s);
    }
    this.count++;
  }
  addCircle(e: number, n: number, r: number, tag = "post"): void { this.insert({ k: "c", e, n, r, tag }, e - r, e + r, n - r, n + r); }
  addRect(r: ORect, tag = "rect"): void { const R = Math.hypot(r.hl, r.hw); this.insert({ k: "r", r, tag }, r.c[0] - R, r.c[0] + R, r.c[1] - R, r.c[1] + R); }
  addWall(a: EN, b: EN, t = 0.12, tag = "wall"): void { this.insert({ k: "w", a, b, t, tag }, Math.min(a[0], b[0]) - t, Math.max(a[0], b[0]) + t, Math.min(a[1], b[1]) - t, Math.max(a[1], b[1]) + t); }
  addPoly(poly: EN[], tag = "building"): void { const b = polyBounds(poly); this.insert({ k: "p", poly, tag }, b.eMin, b.eMax, b.nMin, b.nMax); }
  private near(e: number, n: number, r: number): Solid[] {
    const out = new Set<Solid>();
    for (let i = Math.floor((e - r) / CELL); i <= Math.floor((e + r) / CELL); i++) for (let j = Math.floor((n - r) / CELL); j <= Math.floor((n + r) / CELL); j++) {
      const l = this.grid.get(this.key(i, j)); if (l) for (const s of l) if (!this.disabled.has(s.tag)) out.add(s);
    }
    return [...out];
  }
  /** signed distance from (e, n) to one solid (negative inside) and the outward push direction */
  private sd(s: Solid, e: number, n: number): { d: number; ne: number; nn: number } {
    if (s.k === "c") { const de = e - s.e, dn = n - s.n, l = Math.hypot(de, dn) || 1e-6; return { d: l - s.r, ne: de / l, nn: dn / l }; }
    if (s.k === "w") { const q = segDist(s.a, s.b, e, n); const pe = s.a[0] + (s.b[0] - s.a[0]) * q.t, pn = s.a[1] + (s.b[1] - s.a[1]) * q.t; const de = e - pe, dn = n - pn, l = Math.hypot(de, dn) || 1e-6; return { d: q.d - s.t, ne: de / l, nn: dn / l }; }
    if (s.k === "r") {
      const r = s.r, c = Math.cos(r.ang), si = Math.sin(r.ang), de = e - r.c[0], dn = n - r.c[1];
      const u = de * c + dn * si, v = -de * si + dn * c, qu = Math.abs(u) - r.hl, qv = Math.abs(v) - r.hw;
      if (qu > 0 || qv > 0) { const ou = Math.max(qu, 0) * Math.sign(u), ov = Math.max(qv, 0) * Math.sign(v), l = Math.hypot(ou, ov) || 1e-6; return { d: l, ne: (ou * c - ov * si) / l, nn: (ou * si + ov * c) / l }; }
      // inside: push out through the nearest side
      return qu > qv ? { d: qu, ne: Math.sign(u) * c, nn: Math.sign(u) * si } : { d: qv, ne: -Math.sign(v) * si, nn: Math.sign(v) * c };
    }
    let best = Infinity, be = 0, bn = 0;
    for (let i = 0, j = s.poly.length - 1; i < s.poly.length; j = i++) { const q = segDist(s.poly[j]!, s.poly[i]!, e, n); if (q.d < best) { best = q.d; const a = s.poly[j]!, b = s.poly[i]!; be = a[0] + (b[0] - a[0]) * q.t; bn = a[1] + (b[1] - a[1]) * q.t; } }
    const inside = pointInPoly(s.poly, e, n), de = e - be, dn = n - bn, l = Math.hypot(de, dn) || 1e-6;
    return inside ? { d: -best, ne: -de / l, nn: -dn / l } : { d: best, ne: de / l, nn: dn / l };
  }
  /** distance to the nearest solid surface (negative = inside), searching up to maxR */
  clearance(e: number, n: number, maxR = 6): number {
    let m = maxR;
    for (const s of this.near(e, n, maxR)) m = Math.min(m, this.sd(s, e, n).d);
    return m;
  }
  hit(e: number, n: number, radius: number, ignore?: (tag: string) => boolean): boolean {
    for (const s of this.near(e, n, radius + 1)) { if (ignore?.(s.tag)) continue; if (this.sd(s, e, n).d < radius) return true; }
    return false;
  }
  /** push a disc of the given radius out of every solid it overlaps (a few relaxation passes => sliding) */
  resolve(e: number, n: number, radius: number, ignore?: (tag: string) => boolean): EN {
    let pe = e, pn = n;
    for (let it = 0; it < 4; it++) {
      let moved = false;
      for (const s of this.near(pe, pn, radius + 1)) {
        if (ignore?.(s.tag)) continue;
        const q = this.sd(s, pe, pn);
        if (q.d < radius) { const push = radius - q.d + 1e-3; pe += q.ne * push; pn += q.nn * push; moved = true; }
      }
      if (!moved) break;
    }
    return [pe, pn];
  }
  /** nearest point (spiral search) with at least `clear` metres of clearance that also passes ok() */
  findClear(e: number, n: number, clear: number, ok: (e: number, n: number) => boolean = () => true, maxR = 14): EN {
    if (this.clearance(e, n, clear + 1) >= clear && ok(e, n)) return [e, n];
    for (let r = 0.4; r <= maxR; r += 0.4) {
      const steps = Math.max(8, Math.round((2 * Math.PI * r) / 0.4));
      for (let k = 0; k < steps; k++) {
        const a = (k / steps) * Math.PI * 2, x = e + Math.cos(a) * r, y = n + Math.sin(a) * r;
        if (this.clearance(x, y, clear + 1) >= clear && ok(x, y)) return [x, y];
      }
    }
    return [e, n];
  }
}
