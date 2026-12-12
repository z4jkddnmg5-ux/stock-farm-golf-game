// Drill placement on the real course geometry (pure: unit-tested against the real hole data).
import type { Course, V3 } from "../course";

// ---------------- placement helpers (real course geometry) ----------------
function centerline(c: Course): V3[] {
  const cl = c.data.centerline.map(([u, v]) => ({ x: u, y: 0, z: -v }));
  if (cl.length < 2) { const t = c.teePos("gold"); return [t, { ...c.pin }]; }
  cl[cl.length - 1] = { ...c.pin };
  return cl;
}
/** point at straight-line distance d from \`from\`, following the hole's mapped centerline */
export function pointAlong(c: Course, from: V3, d: number): V3 {
  const cl = centerline(c);
  let prev = from;
  for (const p of cl) {
    const dp = Math.hypot(p.x - from.x, p.z - from.z);
    if (dp >= d) {
      // binary search along the segment for the exact straight-line distance
      let lo = 0, hi = 1;
      for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2, x = prev.x + (p.x - prev.x) * m, z = prev.z + (p.z - prev.z) * m; if (Math.hypot(x - from.x, z - from.z) < d) lo = m; else hi = m; }
      const x = prev.x + (p.x - prev.x) * hi, z = prev.z + (p.z - prev.z) * hi;
      return { x, y: c.inBounds(x, z) ? c.heightAt(x, z) : from.y, z };
    }
    if (dp > Math.hypot(prev.x - from.x, prev.z - from.z)) prev = p;
  }
  // beyond the end: extend along the tee -> pin line
  const dir = Math.atan2(c.pin.x - from.x, -(c.pin.z - from.z));
  const x = from.x + Math.sin(dir) * d, z = from.z - Math.cos(dir) * d;
  return { x, y: c.inBounds(x, z) ? c.heightAt(x, z) : from.y, z };
}
/** fairway spot \`d\` metres back from the pin along the centerline (lateral search keeps it on the short grass) */
export function approachPoint(c: Course, d: number): V3 {
  const cl = centerline(c).slice().reverse(); // pin -> tee
  let p: V3 = cl[cl.length - 1]!;
  for (let i = 1; i < cl.length; i++) {
    const a = cl[i - 1]!, b = cl[i]!;
    const da = Math.hypot(a.x - c.pin.x, a.z - c.pin.z), db = Math.hypot(b.x - c.pin.x, b.z - c.pin.z);
    if (db >= d) { const k = (d - da) / Math.max(1e-6, db - da); p = { x: a.x + (b.x - a.x) * k, y: 0, z: a.z + (b.z - a.z) * k }; break; }
  }
  const yaw = Math.atan2(c.pin.x - p.x, -(c.pin.z - p.z));
  let best = p, bestS = Infinity;
  for (let off = -16; off <= 16; off += 2) for (let back = -4; back <= 4; back += 4) {
    const x = p.x + Math.cos(yaw) * off - Math.sin(yaw) * back, z = p.z + Math.sin(yaw) * off + Math.cos(yaw) * back;
    if (!c.inBounds(x, z)) continue;
    const s = c.surfaceAt(x, z);
    const sc = Math.abs(off) * 0.2 + (s === "fairway" ? 0 : s === "rough" ? 6 : 40);
    if (sc < bestS) { bestS = sc; best = { x, y: 0, z }; }
  }
  best.y = c.heightAt(best.x, best.z);
  return best;
}
/** a playable spot in a real greenside bunker; rank 0 = nearest / friendliest ... 4 = longest / toughest */
export function bunkerSpot(c: Course, rank: number): V3 {
  const p = c.pin;
  const cands: { x: number; z: number; d: number; lip: number }[] = [];
  for (let x = -32; x <= 32; x += 0.75) for (let z = -32; z <= 32; z += 0.75) {
    const d = Math.hypot(x, z);
    if (d < 6 || d > 30) continue;
    const X = p.x + x, Z = p.z + z;
    if (c.surfaceAt(X, Z) !== "bunker") continue;
    // not on the bunker's very edge
    let inner = true;
    for (let a = 0; a < 6 && inner; a++) { const q = (a / 6) * Math.PI * 2; if (c.surfaceAt(X + Math.cos(q) * 0.9, Z + Math.sin(q) * 0.9) !== "bunker") inner = false; }
    if (!inner) continue;
    // the line to the pin must reach the green within a few metres (a true greenside escape)
    let firstGreen = -1, lip = 0;
    const y0 = c.heightAt(X, Z);
    for (let s = 0.5; s < d; s += 0.5) {
      const k = s / d, qx = X - x * k, qz = Z - z * k;
      lip = Math.max(lip, c.heightAt(qx, qz) - y0);
      const sf = c.surfaceAt(qx, qz);
      if (sf === "green") { firstGreen = s; break; }
    }
    if (firstGreen < 0 || firstGreen > 12) continue;
    cands.push({ x: X, z: Z, d, lip });
  }
  if (!cands.length) { const t = approachPoint(c, 25); return t; }
  cands.sort((a, b) => a.d + a.lip * 2 - (b.d + b.lip * 2));
  const q = cands[Math.min(cands.length - 1, Math.floor(((rank + 0.5) / 5) * cands.length))]!;
  return { x: q.x, y: c.heightAt(q.x, q.z), z: q.z };
}
/** a putt of length \`d\` on the green with a clean line; downhill = above the hole (slider) */
export function puttSpot(c: Course, d: number, downhill: boolean, rand: () => number): V3 {
  const p = c.pin;
  const cands: { x: number; z: number; dh: number }[] = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2, x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d;
    let ok = true;
    for (let s = 0; s <= d + 0.6 && ok; s += 0.4) { const k = s / d, qx = x + (p.x - x) * k, qz = z + (p.z - z) * k; if (c.surfaceAt(qx, qz) !== "green") ok = false; }
    if (ok) cands.push({ x, z, dh: c.heightAt(x, z) - p.y });
  }
  if (!cands.length) {
    for (let r = d; r > 1; r -= 0.5) for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2, x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r; if (c.surfaceAt(x, z) === "green") return { x, y: c.heightAt(x, z), z }; }
    return { x: p.x, y: p.y, z: p.z + d };
  }
  cands.sort((a, b) => (downhill ? b.dh - a.dh : a.dh - b.dh));
  const pool = cands.slice(0, Math.max(1, Math.ceil(cands.length * (downhill ? 0.2 : 0.5))));
  const q = pool[Math.floor(rand() * pool.length)]!;
  return { x: q.x, y: c.heightAt(q.x, q.z), z: q.z };
}
