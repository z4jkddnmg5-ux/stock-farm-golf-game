// Explore Stock Farm: open-world data model (pure; no DOM / Three.js so every rule is unit-tested).
// Everything here is real: OSM footprints/roads, USGS 3DEP DEMs, USDA NAIP, the game's lidar tree lists
// (built by scripts/build-openworld-data.py from /workspace/stockfarm-openworld-data).
// Frame: E/N metres in the course aeqd frame; three.js x = E, y = NAVD88 - 1200, z = -N.

export type EN = [number, number];
export interface Poly { poly: EN[]; c: EN; y?: number | null }
export interface TeePoly { c: EN; y: number; poly: EN[]; card: string[]; id: number }
export interface OwHole {
  n: number; par: number; yards: Record<string, number>; teeEN: EN; fwd: EN; right: EN; zTee: number; heading: number;
  pinEN: EN; pinY: number; green: EN[]; greenY: number; tees: TeePoly[]; bunkers: { poly: EN[]; y: number }[];
}
export interface OwBuilding { id: number; role: string; poly: EN[]; y: number; h: number; c: EN }
export interface GridAsset { file: string; cols: number; rows: number; e0: number; n0: number; step: number }
export interface ImgAsset { file: string; eMin: number; eMax: number; nMin: number; nMax: number }
export interface WorldData {
  meta: { source: string; z0: number };
  assets: { propertyDem: GridAsset; propertyNaip: ImgAsset; corridorDem: GridAsset; corridorNaip: ImgAsset };
  holes: OwHole[];
  water: { poly: EN[]; y: number | null; id: string | null }[];
  cartPaths: { pts: EN[]; paved: boolean }[];
  roads: { name: string | null; pts: EN[]; id: number }[];
  buildings: OwBuilding[];
  pastures: { id: number; poly: EN[]; role: string; y: number | null }[];
  trees: [number, number, number, number][];
  clubhouse: { buildings: OwBuilding[]; door: EN; doorY: number; poolDoor: EN };
  pool: { main: { poly: EN[]; c: EN; y: number }; spa: { poly: EN[]; c: EN } };
  tennis: { poly: EN[]; c: EN; y: number; angle: number; len: number; wid: number; role: string; id: number }[];
  parking: { poly: EN[]; c: EN; y: number };
  range: {
    north: { strips: { poly: EN[]; c: EN }[]; c: EN; y: number; bearing: number };
    south: { poly: EN[]; c: EN; y: number; bearing: number };
    targetGreens: { poly: EN[]; c: EN; y: number }[];
    targetBunkers: { poly: EN[]; c: EN; y: number }[];
    shed: OwBuilding; turf: EN[]; yardage: { yd: number; EN: EN }[];
  };
  puttingGreen: { poly: EN[]; c: EN };
  road: {
    centerline: EN[]; cum: number[]; y: number[]; lengthM: number;
    entrance: { EN: EN; y: number; heading: number }; junction: { EN: EN; along: number }; bridge: { EN: EN; along: number };
    driveway: EN[]; drivewayJunctionAlong: number; arrival: EN;
    widths: { northLeg: number; eastLegAndCourse: number; parkingDriveway: number };
    segments: { name: string; surface: string; lengthM: number }[];
  };
}

export const DEG = Math.PI / 180;
export const MI = 1609.344;
/** heading (deg true, clockwise from north) -> unit E/N */
export function headingVec(deg: number): EN { return [Math.sin(deg * DEG), Math.cos(deg * DEG)]; }
export function headingOf(de: number, dn: number): number { const h = Math.atan2(de, dn) / DEG; return (h + 360) % 360; }
export function toWorld(e: number, n: number, y: number): { x: number; y: number; z: number } { return { x: e, y, z: -n }; }
export function fromWorld(x: number, z: number): EN { return [x, -z]; }

export function pointInPoly(poly: EN[], e: number, n: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ei, ni] = poly[i]!; const [ej, nj] = poly[j]!;
    if ((ni > n) !== (nj > n) && e < ((ej - ei) * (n - ni)) / (nj - ni) + ei) inside = !inside;
  }
  return inside;
}
export function polyArea(poly: EN[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j]![0] * poly[i]![1] - poly[i]![0] * poly[j]![1];
  return Math.abs(a) / 2;
}
export function polyBounds(poly: EN[]): { eMin: number; eMax: number; nMin: number; nMax: number } {
  let eMin = Infinity, eMax = -Infinity, nMin = Infinity, nMax = -Infinity;
  for (const [e, n] of poly) { eMin = Math.min(eMin, e); eMax = Math.max(eMax, e); nMin = Math.min(nMin, n); nMax = Math.max(nMax, n); }
  return { eMin, eMax, nMin, nMax };
}
/** distance from a point to a polygon edge (0 inside) */
export function distToPoly(poly: EN[], e: number, n: number): number {
  if (pointInPoly(poly, e, n)) return 0;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) best = Math.min(best, segDist(poly[j]!, poly[i]!, e, n).d);
  return best;
}
export function segDist(a: EN, b: EN, e: number, n: number): { d: number; t: number } {
  const de = b[0] - a[0], dn = b[1] - a[1], L = de * de + dn * dn;
  const t = L > 0 ? Math.max(0, Math.min(1, ((e - a[0]) * de + (n - a[1]) * dn) / L)) : 0;
  return { d: Math.hypot(e - a[0] - t * de, n - a[1] - t * dn), t };
}

/** north-up int16 (cm of elev - 1200) grid, row 0 = north edge */
export class Heightfield {
  readonly h: Int16Array;
  constructor(readonly g: { cols: number; rows: number; e0: number; n0: number; step: number }, data: Int16Array) {
    if (data.length !== g.cols * g.rows) throw new Error("heightfield size " + data.length + " != " + g.cols + "x" + g.rows);
    this.h = data;
  }
  get eMin(): number { return this.g.e0; }
  get eMax(): number { return this.g.e0 + (this.g.cols - 1) * this.g.step; }
  get nMax(): number { return this.g.n0; }
  get nMin(): number { return this.g.n0 - (this.g.rows - 1) * this.g.step; }
  covers(e: number, n: number, margin = 0): boolean { return e >= this.eMin + margin && e <= this.eMax - margin && n >= this.nMin + margin && n <= this.nMax - margin; }
  /** distance (m) inside the grid edge (negative outside) */
  inset(e: number, n: number): number { return Math.min(e - this.eMin, this.eMax - e, n - this.nMin, this.nMax - n); }
  at(e: number, n: number): number {
    const { cols, rows, e0, n0, step } = this.g;
    const fc = Math.max(0, Math.min(cols - 1.0001, (e - e0) / step));
    const fr = Math.max(0, Math.min(rows - 1.0001, (n0 - n) / step));
    const c = Math.floor(fc), r = Math.floor(fr), a = fc - c, b = fr - r, p = r * cols + c;
    const h = this.h;
    return ((h[p]! * (1 - a) + h[p + 1]! * a) * (1 - b) + (h[p + cols]! * (1 - a) + h[p + cols + 1]! * a) * b) / 100;
  }
}
export function i16FromBuffer(buf: ArrayBuffer): Int16Array {
  // files are little-endian; every browser and Node platform we ship to is LE, but decode explicitly anyway
  const dv = new DataView(buf), n = buf.byteLength >> 1, out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * 2, true);
  return out;
}

/** property 2 m lidar DEM wins, feathered over 20 m into the wider corridor DEM; outside both, the nearest edge */
export class Terrain {
  constructor(readonly property: Heightfield, readonly corridor: Heightfield) {}
  heightAt(e: number, n: number): number {
    const ip = this.property.inset(e, n);
    if (ip >= 20) return this.property.at(e, n);
    const c = this.corridor.at(e, n);
    if (ip <= 0) return c;
    const t = ip / 20, s = t * t * (3 - 2 * t);
    return c + (this.property.at(e, n) - c) * s;
  }
  normalAt(e: number, n: number, d = 1.5): [number, number, number] {
    const he = (this.heightAt(e + d, n) - this.heightAt(e - d, n)) / (2 * d);
    const hn = (this.heightAt(e, n + d) - this.heightAt(e, n - d)) / (2 * d);
    const L = Math.hypot(he, hn, 1);
    return [-he / L, 1 / L, -hn / L];
  }
  get eMin(): number { return Math.min(this.property.eMin, this.corridor.eMin); }
  get eMax(): number { return Math.max(this.property.eMax, this.corridor.eMax); }
  get nMin(): number { return Math.min(this.property.nMin, this.corridor.nMin); }
  get nMax(): number { return Math.max(this.property.nMax, this.corridor.nMax); }
}

// ---------------- Stock Farm Rd: the 4.88 km entrance drive ----------------
export type RoadSurface = "gravel" | "asphalt";
export interface RoadProjection { along: number; dist: number; seg: number; point: EN; heading: number; side: number }
export class RoadCorridor {
  readonly pts: EN[];
  readonly cum: number[];
  readonly length: number;
  constructor(readonly road: WorldData["road"]) {
    this.pts = road.centerline;
    const cum = [0];
    for (let i = 1; i < this.pts.length; i++) cum.push(cum[i - 1]! + Math.hypot(this.pts[i]![0] - this.pts[i - 1]![0], this.pts[i]![1] - this.pts[i - 1]![1]));
    this.cum = cum;
    this.length = cum[cum.length - 1]!;
  }
  get lengthMi(): number { return this.length / MI; }
  /** OSM segments in route order: South Stock Farm Rd (unpaved, north leg), then Stock Farm Rd east (mixed), then the driveway */
  surfaceAt(along: number): RoadSurface {
    let acc = 0;
    for (const s of this.road.segments) {
      if (along < acc + s.lengthM) return s.surface === "unpaved" ? "gravel" : "asphalt";
      acc += s.lengthM;
    }
    return "asphalt";
  }
  widthAt(along: number): number {
    const w = this.road.widths;
    if (along < this.road.junction.along) return w.northLeg;
    if (along > this.road.drivewayJunctionAlong) return w.parkingDriveway;
    return w.eastLegAndCourse;
  }
  pointAt(along: number): { e: number; n: number; heading: number; y: number } {
    const a = Math.max(0, Math.min(this.length, along));
    let i = 1;
    while (i < this.cum.length - 1 && this.cum[i]! < a) i++;
    const p0 = this.pts[i - 1]!, p1 = this.pts[i]!, L = this.cum[i]! - this.cum[i - 1]!;
    const t = L > 0 ? (a - this.cum[i - 1]!) / L : 0;
    const y0 = this.road.y[i - 1] ?? 0, y1 = this.road.y[i] ?? y0;
    return { e: p0[0] + (p1[0] - p0[0]) * t, n: p0[1] + (p1[1] - p0[1]) * t, heading: headingOf(p1[0] - p0[0], p1[1] - p0[1]), y: y0 + (y1 - y0) * t };
  }
  project(e: number, n: number): RoadProjection {
    let best: RoadProjection = { along: 0, dist: Infinity, seg: 0, point: this.pts[0]!, heading: 0, side: 0 };
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1]!, b = this.pts[i]!;
      const { d, t } = segDist(a, b, e, n);
      if (d < best.dist) {
        const de = b[0] - a[0], dn = b[1] - a[1];
        const side = Math.sign(de * (n - a[1]) - dn * (e - a[0])); // +1 = left of travel
        best = { along: this.cum[i - 1]! + t * (this.cum[i]! - this.cum[i - 1]!), dist: d, seg: i - 1, point: [a[0] + de * t, a[1] + dn * t], heading: headingOf(de, dn), side };
      }
    }
    return best;
  }
  private grid: Map<number, number[]> | null = null;
  /** nearest road segment within maxDist (spatial hash, 32 m cells); dist = Infinity when the road is farther */
  near(e: number, n: number, maxDist = 30): { dist: number; along: number } {
    if (!this.grid) {
      const g = new Map<number, number[]>();
      for (let i = 1; i < this.pts.length; i++) {
        const a = this.pts[i - 1]!, b = this.pts[i]!;
        const e0 = Math.floor((Math.min(a[0], b[0]) - 32) / 32), e1 = Math.floor((Math.max(a[0], b[0]) + 32) / 32);
        const n0 = Math.floor((Math.min(a[1], b[1]) - 32) / 32), n1 = Math.floor((Math.max(a[1], b[1]) + 32) / 32);
        for (let x = e0; x <= e1; x++) for (let y = n0; y <= n1; y++) { const k = x * 100003 + y; let l = g.get(k); if (!l) g.set(k, (l = [])); l.push(i); }
      }
      this.grid = g;
    }
    const l = this.grid.get(Math.floor(e / 32) * 100003 + Math.floor(n / 32));
    let best = { dist: Infinity, along: 0 };
    if (!l) return best;
    for (const i of l) {
      const { d, t } = segDist(this.pts[i - 1]!, this.pts[i]!, e, n);
      if (d < best.dist && d <= maxDist) best = { dist: d, along: this.cum[i - 1]! + t * (this.cum[i]! - this.cum[i - 1]!) };
    }
    return best;
  }
  onRoad(e: number, n: number, shoulder = 1): boolean {
    const p = this.near(e, n, 30);
    if (p.dist === Infinity) return false;
    return p.dist <= this.widthAt(p.along) / 2 + shoulder;
  }
  /** turns along the route (deg change between legs, + = right turn) larger than minDeg */
  turns(minDeg = 60, span = 40): { along: number; delta: number }[] {
    const out: { along: number; delta: number }[] = [];
    for (let a = span; a < this.length - span; a += 5) {
      let d = this.pointAt(a + span).heading - this.pointAt(a - span).heading;
      d = ((d + 540) % 360) - 180;
      if (Math.abs(d) >= minDeg && !out.some((o) => Math.abs(o.along - a) < span * 2)) out.push({ along: a, delta: d });
    }
    return out;
  }
}

// ---------------- zones: walk-up triggers ----------------
export type ZoneKind = "tee" | "range" | "tennis" | "pool" | "spa" | "clubhouse" | "putting" | "parking";
export interface Zone { kind: ZoneKind; id: string; label: string; prompt: string; hole?: number; tee?: string; c: EN; radius?: number; poly?: EN[]; pad?: number; priority: number; y?: number }
export const TEE_TRIGGER_PAD = 3;

export function cardTeeName(t: TeePoly): string {
  const ids = t.card;
  const pick = ids.includes("gold") ? "gold" : ids[0];
  return pick ? pick[0]!.toUpperCase() + pick.slice(1) : "";
}
export function buildZones(d: WorldData): Zone[] {
  const z: Zone[] = [];
  for (const h of d.holes) {
    // card tees (Copper / Gold / Silver) first, then every other mapped tee pad of the hole (they launch from Gold)
    for (const t of h.tees) {
      const name = cardTeeName(t);
      const teeId = name ? name.toLowerCase() : "gold";
      z.push({ kind: "tee", id: "tee-" + h.n + "-" + t.id, label: "Hole " + h.n + " Tee", prompt: "Play Hole " + h.n + (name ? " from " + name : ""), hole: h.n, tee: teeId, c: t.c, poly: t.poly, pad: TEE_TRIGGER_PAD, priority: 3, y: t.y });
    }
    // the Gold tee point itself (some holes have few OSM tee pads)
    z.push({ kind: "tee", id: "tee-" + h.n + "-gold", label: "Hole " + h.n + " Tee", prompt: "Play Hole " + h.n + " from Gold", hole: h.n, tee: "gold", c: h.teeEN, radius: 6, priority: 3, y: h.zTee });
  }
  for (const s of d.range.north.strips) z.push({ kind: "range", id: "range-north-" + z.length, label: "Driving Range", prompt: "Hit Range Balls", c: s.c, poly: s.poly, pad: 1, priority: 4, y: d.range.north.y });
  z.push({ kind: "range", id: "range-south", label: "Driving Range · South Tee", prompt: "Hit Range Balls", c: d.range.south.c, poly: d.range.south.poly, pad: 1, priority: 4, y: d.range.south.y });
  d.tennis.forEach((t, i) => {
    if (t.len < 30) return; // the small OSM court is pickleball-sized in NAIP
    z.push({ kind: "tennis", id: "tennis-" + (i + 1), label: "Tennis Court " + (i + 1), prompt: "Play Tennis", c: t.c, poly: t.poly, pad: 0, priority: 4, y: t.y });
  });
  z.push({ kind: "pool", id: "pool", label: "Clubhouse Pool", prompt: "Swim", c: d.pool.main.c, poly: d.pool.main.poly, pad: 0, priority: 6, y: d.pool.main.y });
  z.push({ kind: "spa", id: "spa", label: "Hot Tub", prompt: "Relax in the Hot Tub", c: d.pool.spa.c, poly: d.pool.spa.poly, pad: 0.5, priority: 6 });
  z.push({ kind: "clubhouse", id: "clubhouse-door", label: "Clubhouse", prompt: "Enter Clubhouse", c: d.clubhouse.door, radius: 3, priority: 7, y: d.clubhouse.doorY });
  z.push({ kind: "clubhouse", id: "clubhouse-pool-door", label: "Clubhouse · Pool Door", prompt: "Enter Clubhouse", c: d.clubhouse.poolDoor, radius: 2.5, priority: 7 });
  z.push({ kind: "putting", id: "putting", label: "Practice Putting Green", prompt: "", c: d.puttingGreen.c, poly: d.puttingGreen.poly, pad: 0, priority: 1 });
  z.push({ kind: "parking", id: "parking", label: "Clubhouse Parking", prompt: "", c: d.parking.c, poly: d.parking.poly, pad: 0, priority: 1 });
  return z;
}
export function inZone(z: Zone, e: number, n: number): boolean {
  if (z.poly) return (z.pad ?? 0) > 0 ? distToPoly(z.poly, e, n) <= z.pad! : pointInPoly(z.poly, e, n);
  return Math.hypot(e - z.c[0], n - z.c[1]) <= (z.radius ?? 3);
}
/** highest-priority zone at a point; among equals the nearest centre */
export function zoneAt(zones: Zone[], e: number, n: number): Zone | null {
  let best: Zone | null = null, bd = Infinity;
  for (const z of zones) {
    if (!inZone(z, e, n)) continue;
    const d = Math.hypot(e - z.c[0], n - z.c[1]);
    if (!best || z.priority > best.priority || (z.priority === best.priority && d < bd)) { best = z; bd = d; }
  }
  return best;
}

// ---------------- spawns / fast travel ----------------
export type SpawnMode = "truck" | "walk" | "cart" | "interior";
export interface Spawn { id: string; label: string; sub: string; e: number; n: number; heading: number; mode: SpawnMode; hole?: number }
export function buildSpawns(d: WorldData, road: RoadCorridor): Spawn[] {
  const ent = d.road.entrance;
  const s: Spawn[] = [
    { id: "entrance", label: "Main Entrance", sub: "Tammany Trail & Stock Farm Rd · in the truck", e: ent.EN[0] + headingVec(ent.heading)[0] * 6, n: ent.EN[1] + headingVec(ent.heading)[1] * 6, heading: road.pointAt(6).heading, mode: "truck" },
  ];
  const arr = road.pointAt(road.length - 4);
  s.push({ id: "parking", label: "Clubhouse Parking Lot", sub: "End of the Stock Farm Rd drive", e: arr.e, n: arr.n, heading: arr.heading, mode: "walk" });
  s.push({ id: "interior", label: "Clubhouse Interior", sub: "Log entry hall & the bar", e: d.clubhouse.door[0], n: d.clubhouse.door[1], heading: 180, mode: "interior" });
  const nr = d.range.north;
  s.push({ id: "range", label: "Driving Range", sub: "North tee line · hits south", e: nr.c[0], n: nr.c[1] + 2, heading: nr.bearing, mode: "walk" });
  const t = d.tennis[0]!;
  const tv = headingVec(90 - t.angle); // court long axis (CCW from east) -> bearing
  s.push({ id: "tennis", label: "Tennis Courts", sub: "Two hard courts above the parking lot", e: t.c[0] - tv[0] * 13, n: t.c[1] - tv[1] * 13, heading: 90 - t.angle, mode: "walk" });
  const p = d.pool.main;
  const pb = polyBounds(p.poly);
  s.push({ id: "pool", label: "Pool", sub: "Clubhouse pool deck", e: pb.eMin + 2 + 2.5 * ((pb.eMax - pb.eMin - 4) / 5), n: pb.nMin - 4.2, heading: 5, mode: "walk" });
  for (const h of d.holes) {
    const back = 5;
    const hd = headingOf(h.fwd[0], h.fwd[1]);
    s.push({ id: "tee-" + h.n, label: "Hole " + h.n + " Tee", sub: "Par " + h.par + " · " + (h.yards.gold ?? "") + " yds", e: h.teeEN[0] - h.fwd[0] * back, n: h.teeEN[1] - h.fwd[1] * back, heading: hd, mode: "walk", hole: h.n });
  }
  return s;
}

/** parked vehicles: entrance, clubhouse parking, pro-shop / clubhouse staging, first tee and range cart stands */
export interface Parked { id: string; kind: "truck" | "cart"; e: number; n: number; heading: number; label: string }
export function parkedVehicles(d: WorldData, road: RoadCorridor): Parked[] {
  const ent = road.pointAt(6);
  const out: Parked[] = [{ id: "truck-entrance", kind: "truck", e: ent.e, n: ent.n, heading: ent.heading, label: "Pickup" }];
  // a ranch pickup and a cart at the parking lot (inside the OSM lot polygon, offset from the driveway end)
  const spots = deepPoints(d.parking.poly, 3.2, 6);
  const lot = (i: number): EN => spots[Math.min(i, spots.length - 1)] ?? d.parking.c;
  out.push({ id: "truck-parking", kind: "truck", e: lot(0)[0], n: lot(0)[1], heading: 90, label: "Pickup" });
  out.push({ id: "cart-parking", kind: "cart", e: lot(1)[0], n: lot(1)[1], heading: 90, label: "Golf Cart" });
  out.push({ id: "cart-parking-2", kind: "cart", e: lot(2)[0], n: lot(2)[1], heading: 90, label: "Golf Cart" });
  // pro shop / clubhouse staging (beside the north door, the side facing the parking)
  const dr = d.clubhouse.door;
  out.push({ id: "cart-clubhouse", kind: "cart", e: dr[0] + 7, n: dr[1] + 6, heading: 90, label: "Golf Cart" });
  out.push({ id: "cart-clubhouse-2", kind: "cart", e: dr[0] + 10, n: dr[1] + 6, heading: 90, label: "Golf Cart" });
  // first tee cart stand (behind the Hole 1 Gold tee) and range cart stand (north of the tee line)
  const h1 = d.holes[0]!;
  out.push({ id: "cart-tee1", kind: "cart", e: h1.teeEN[0] - h1.fwd[0] * 12 + h1.right[0] * 8, n: h1.teeEN[1] - h1.fwd[1] * 12 + h1.right[1] * 8, heading: headingOf(h1.fwd[0], h1.fwd[1]), label: "Golf Cart" });
  const nr = d.range.north.c;
  out.push({ id: "cart-range", kind: "cart", e: nr[0] + 20, n: nr[1] + 26, heading: 180, label: "Golf Cart" });
  return out;
}

/** ground surface under a point: drives vehicle speed caps and footstep feel */
export type Ground = "road" | "gravel" | "path" | "turf" | "green" | "water" | "pasture" | "native";
export interface GroundIndex { classify(e: number, n: number): Ground }
export function buildGroundIndex(d: WorldData, road: RoadCorridor): GroundIndex {
  const greens = d.holes.map((h) => ({ poly: h.green, b: polyBounds(h.green) }));
  const water = d.water.map((w) => ({ poly: w.poly, b: polyBounds(w.poly) }));
  const pastures = d.pastures.map((p) => ({ poly: p.poly, b: polyBounds(p.poly) }));
  const paths = d.cartPaths.map((c) => ({ pts: c.pts, b: polyBounds(c.pts) }));
  const inB = (b: { eMin: number; eMax: number; nMin: number; nMax: number }, e: number, n: number, m = 0) => e >= b.eMin - m && e <= b.eMax + m && n >= b.nMin - m && n <= b.nMax + m;
  return {
    classify(e, n) {
      const p = road.near(e, n, 30);
      if (p.dist <= road.widthAt(p.along) / 2 + 0.6) return road.surfaceAt(p.along) === "gravel" ? "gravel" : "road";
      if (pointInPoly(d.parking.poly, e, n)) return "road";
      for (const c of paths) {
        if (!inB(c.b, e, n, 2)) continue;
        for (let i = 1; i < c.pts.length; i++) if (segDist(c.pts[i - 1]!, c.pts[i]!, e, n).d <= 1.3) return "path";
      }
      for (const g of greens) if (inB(g.b, e, n) && pointInPoly(g.poly, e, n)) return "green";
      for (const w of water) if (inB(w.b, e, n) && pointInPoly(w.poly, e, n)) return "water";
      for (const q of pastures) if (inB(q.b, e, n) && pointInPoly(q.poly, e, n)) return "pasture";
      return e > -1050 ? "turf" : "native";
    },
  };
}

/** points inside a polygon at least minEdge from its boundary, deepest first, spaced at least gap apart */
export function deepPoints(poly: EN[], minEdge: number, gap: number): EN[] {
  const b = polyBounds(poly), cand: { p: EN; d: number }[] = [];
  for (let e = b.eMin; e <= b.eMax; e += 1) for (let n = b.nMin; n <= b.nMax; n += 1) {
    if (!pointInPoly(poly, e, n)) continue;
    let dd = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) dd = Math.min(dd, segDist(poly[j]!, poly[i]!, e, n).d);
    if (dd >= minEdge) cand.push({ p: [e, n], d: dd });
  }
  cand.sort((x, y) => y.d - x.d);
  const out: EN[] = [];
  for (const c of cand) if (out.every((o) => Math.hypot(o[0] - c.p[0], o[1] - c.p[1]) >= gap)) out.push(c.p);
  return out;
}
