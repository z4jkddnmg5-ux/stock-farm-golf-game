// Real Stock Farm Club Front 9 hole data: decoding + terrain / surface / green samplers.
// World frame (three.js): x = metres right of the Gold tee -> pin line, y = metres above the Gold tee,
// z = -(metres from the Gold tee toward the pin). So the hole plays toward -Z.

import { markDeciduous } from "./eagles";

export type Surface = "native" | "rough" | "fairway" | "tee" | "green" | "fringe" | "bunker" | "fescue" | "cart" | "water";
export const SURFACES: Surface[] = ["native", "rough", "fairway", "tee", "green", "fringe", "bunker", "fescue", "cart", "water"];

export interface Grid { u0: number; v0: number; step: number; nu: number; nv: number; scale?: number; h?: string }
export interface TeeBox { id: string; name: string; cardYards: number; u: number; v: number; h: number; default: boolean }
/** North-up grid in course E/N metres (row 0 = south), heights relative to the course datum z0. */
export interface EnGrid { e0: number; n0: number; step: number; nu: number; nv: number; scale: number; h: string; tex: string }
export interface SharedData { z0: number; mid: EnGrid; backdrop: EnGrid }
export interface HoleData {
  hole: number; par: number; strokeIndex?: number; course: string; place: string; naip: string;
  frame: { headingDeg: number; goldTeeElevM: number; teeEN: [number, number]; fwd: [number, number]; zTee: number };
  terrain: Grid & { h: string; scale: number };
  surface: Grid & { rle: string; classes: string[] };
  green: Grid & { h: string; scale: number; ring: [number, number][]; stimp: number; stats: { meanPercent: number; maxPercent: number; fallBearing: number } };
  pin: { u: number; v: number };
  tees: TeeBox[];
  centerline: [number, number][];
  trees: { scale: number; near: number[]; far: number[]; farH: number[] };
  /** traced cart path centre lines (u, v) and their real width in metres */
  cartPaths?: { width: number; lines: [number, number][][] } | null;
}

/** Course-wide surroundings (10 m mid ring + Bitterroot / Sapphire backdrop), decoded once and shared by every hole. */
export class SharedTerrain {
  readonly data: SharedData;
  readonly midH: Float32Array;
  readonly backdropH: Float32Array;
  constructor(d: SharedData) {
    this.data = d;
    this.midH = decodeI16(d.mid.h, d.mid.scale);
    this.backdropH = decodeI16(d.backdrop.h, d.backdrop.scale);
  }
}

export interface V3 { x: number; y: number; z: number }
export interface Tree { x: number; z: number; y0: number; h: number; r: number; kind: number }

function b64bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function decodeI16(b64: string, scale: number): Float32Array {
  const bytes = b64bytes(b64);
  const dv = new DataView(bytes.buffer);
  const n = bytes.length >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * 2, true) / scale;
  return out;
}
export function decodeRle(b64: string, n: number): Uint8Array {
  const b = b64bytes(b64);
  const out = new Uint8Array(n);
  let k = 0;
  for (let i = 0; i + 1 < b.length; i += 2) { out.fill(b[i]!, k, k + b[i + 1]!); k += b[i + 1]!; }
  return out;
}
export function bilinear(arr: ArrayLike<number>, nu: number, nv: number, fu: number, fv: number): number {
  const cu = Math.max(0, Math.min(nu - 1.0001, fu));
  const cv = Math.max(0, Math.min(nv - 1.0001, fv));
  const i = Math.floor(cu), j = Math.floor(cv);
  const a = cu - i, b = cv - j;
  const p = j * nu + i;
  return (arr[p]! * (1 - a) + arr[p + 1]! * a) * (1 - b) + (arr[p + nu]! * (1 - a) + arr[p + nu + 1]! * a) * b;
}
export function pointInRing(ring: [number, number][], u: number, v: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ui, vi] = ring[i]!; const [uj, vj] = ring[j]!;
    if ((vi > v) !== (vj > v) && u < ((uj - ui) * (v - vi)) / (vj - vi) + ui) inside = !inside;
  }
  return inside;
}
function smooth(e0: number, e1: number, x: number) { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }

export class Course {
  readonly data: HoleData;
  readonly terrainH: Float32Array;
  readonly classes: Uint8Array;
  readonly bunkerW: Float32Array;
  readonly greenH: Float32Array;
  readonly shared: SharedTerrain;
  readonly trees: Tree[] = [];
  readonly farTrees: Tree[] = [];
  readonly pin: V3;
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  private hash = new Map<number, Tree[]>();
  private readonly HC = 8;

  constructor(d: HoleData, shared: SharedTerrain) {
    this.data = d;
    this.shared = shared;
    this.terrainH = decodeI16(d.terrain.h, d.terrain.scale);
    this.classes = decodeRle(d.surface.rle, d.surface.nu * d.surface.nv);
    this.bunkerW = new Float32Array(this.classes.length);
    for (let i = 0; i < this.classes.length; i++) this.bunkerW[i] = this.classes[i] === 6 ? 1 : 0;
    this.greenH = decodeI16(d.green.h, d.green.scale);
    const t = d.terrain;
    this.bounds = { minX: t.u0, maxX: t.u0 + (t.nu - 1) * t.step, minZ: -(t.v0 + (t.nv - 1) * t.step), maxZ: -t.v0 };
    const s = d.trees.scale;
    for (let i = 0; i < d.trees.near.length; i += 4) {
      const x = d.trees.near[i]! / s, z = -d.trees.near[i + 1]! / s, h = d.trees.near[i + 2]! / s, kind = d.trees.near[i + 3]!;
      const tree: Tree = { x, z, y0: this.baseHeight(x, z), h, r: Math.max(1.4, h * (kind === 0 ? 0.2 : 0.32)), kind };
      this.trees.push(tree);
      const key = this.key(x, z);
      const list = this.hash.get(key) ?? []; list.push(tree); this.hash.set(key, list);
    }
    for (let i = 0, k = 0; i < d.trees.far.length; i += 4, k++) {
      const x = d.trees.far[i]! / s, z = -d.trees.far[i + 1]! / s, h = d.trees.far[i + 2]! / s, kind = d.trees.far[i + 3]!;
      this.farTrees.push({ x, z, y0: d.trees.farH[k]!, h, r: Math.max(1.4, h * (kind === 0 ? 0.2 : 0.32)), kind });
    }
    this.pin = { x: d.pin.u, y: 0, z: -d.pin.v };
    this.pin.y = this.heightAt(this.pin.x, this.pin.z);
    markDeciduous(this); // hole 8: the golden cottonwood clump on the pond's far bank (taller, rounder crowns for physics too)
  }
  private key(x: number, z: number) { return Math.floor(x / this.HC) * 100003 + Math.floor(z / this.HC); }

  inBounds(x: number, z: number): boolean {
    const b = this.bounds;
    return x > b.minX + 1 && x < b.maxX - 1 && z > b.minZ + 1 && z < b.maxZ - 1;
  }
  /** DEM terrain without the green lidar patch or bunker recess */
  baseHeight(x: number, z: number): number {
    const t = this.data.terrain;
    return bilinear(this.terrainH, t.nu, t.nv, (x - t.u0) / t.step, (-z - t.v0) / t.step);
  }
  greenWeight(x: number, z: number): number {
    const g = this.data.green;
    const fu = (x - g.u0) / g.step, fv = (-z - g.v0) / g.step;
    const edge = Math.min(fu, fv, g.nu - 1 - fu, g.nv - 1 - fv) * g.step;
    return smooth(0, 2.5, edge);
  }
  greenHeight(x: number, z: number): number {
    const g = this.data.green;
    return bilinear(this.greenH, g.nu, g.nv, (x - g.u0) / g.step, (-z - g.v0) / g.step);
  }
  bunkerWeight(x: number, z: number): number {
    const s = this.data.surface;
    return bilinear(this.bunkerW, s.nu, s.nv, (x - s.u0) / s.step - 0.5, (-z - s.v0) / s.step - 0.5);
  }
  heightAt(x: number, z: number): number {
    let h = this.baseHeight(x, z);
    const w = this.greenWeight(x, z);
    if (w > 0) h = h * (1 - w) + this.greenHeight(x, z) * w;
    const bw = this.bunkerWeight(x, z);
    if (bw > 0) h -= 0.38 * smooth(0, 1, bw);
    return h;
  }
  normalAt(x: number, z: number, e = 0.35): V3 {
    const hx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const hz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    const nx = -hx, ny = 2 * e, nz = -hz;
    const l = Math.hypot(nx, ny, nz);
    return { x: nx / l, y: ny / l, z: nz / l };
  }
  onGreenRing(x: number, z: number): boolean { return pointInRing(this.data.green.ring, x, -z); }
  surfaceAt(x: number, z: number): Surface {
    if (!this.inBounds(x, z)) return "native";
    if (this.onGreenRing(x, z)) return "green";
    const s = this.data.surface;
    const i = Math.floor((x - s.u0) / s.step), j = Math.floor((-z - s.v0) / s.step);
    if (i < 0 || j < 0 || i >= s.nu || j >= s.nv) return "native";
    const c = SURFACES[this.classes[j * s.nu + i]!] ?? "native";
    return c === "green" ? "fringe" : c;
  }
  treesNear(x: number, z: number): Tree[] {
    const out: Tree[] = [];
    const i0 = Math.floor(x / this.HC), j0 = Math.floor(z / this.HC);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const l = this.hash.get((i0 + di) * 100003 + (j0 + dj));
      if (l) out.push(...l);
    }
    return out;
  }
  teePos(id: string): V3 {
    const t = this.data.tees.find((tt) => tt.id === id) ?? this.data.tees.find((tt) => tt.default)!;
    return { x: t.u, y: this.heightAt(t.u, -t.v), z: -t.v };
  }
  /** game frame -> course E/N metres */
  toEN(x: number, z: number): { e: number; n: number } {
    const [te, tn] = this.data.frame.teeEN, [fx, fy] = this.data.frame.fwd;
    const u = x, v = -z;
    return { e: te + u * fy + v * fx, n: tn - u * fx + v * fy };
  }
  /** course E/N metres -> game frame */
  fromEN(e: number, n: number): { x: number; z: number } {
    const [te, tn] = this.data.frame.teeEN, [fx, fy] = this.data.frame.fwd;
    const de = e - te, dn = n - tn;
    return { x: de * fy - dn * fx, z: -(de * fx + dn * fy) };
  }
  midAt(x: number, z: number): number {
    const b = this.shared.data.mid, p = this.toEN(x, z);
    return bilinear(this.shared.midH, b.nu, b.nv, (p.e - b.e0) / b.step, (p.n - b.n0) / b.step) - this.data.frame.zTee;
  }
  inMid(x: number, z: number, margin = 0): boolean {
    const b = this.shared.data.mid, p = this.toEN(x, z);
    return p.e > b.e0 + margin && p.e < b.e0 + (b.nu - 1) * b.step - margin && p.n > b.n0 + margin && p.n < b.n0 + (b.nv - 1) * b.step - margin;
  }
  backdropAt(x: number, z: number): number {
    const b = this.shared.data.backdrop, p = this.toEN(x, z);
    const h = bilinear(this.shared.backdropH, b.nu, b.nv, (p.e - b.e0) / b.step, (p.n - b.n0) / b.step) - this.data.frame.zTee;
    return h - ((x * x + z * z) / (2 * 6371000)) * 0.87; // earth curvature (with refraction) as seen from the hole
  }
}
