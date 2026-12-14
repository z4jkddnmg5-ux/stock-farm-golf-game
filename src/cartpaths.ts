import * as THREE from "three";
import type { Course } from "./course";
import { findBunkerBoxes, inBox } from "./bunkers";

/** Traced cart path centre lines (hole frame u/v metres) -> crisp concrete ribbons draped on the terrain. */
export interface CartPaths { width: number; lines: [number, number][][] }

let concreteTex: THREE.Texture | null = null;
/** Broom-finished concrete with expansion joints every 3 m (u across the ribbon, v along: one tile = 6 m). */
function concrete(): THREE.Texture {
  if (concreteTex) return concreteTex;
  const W = 64, H = 256, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const x = cv.getContext("2d")!; const img = x.createImageData(W, H);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let j = 0; j < H; j++) {
    const broom = (rnd() - 0.5) * 10; // faint transverse broom streaks
    for (let i = 0; i < W; i++) {
      let g = 196 + broom + (rnd() - 0.5) * 14;
      const jj = j % (H / 2);
      if (jj < 2 || jj > H / 2 - 2) g -= 70; // tooled joint
      const o = (j * W + i) * 4; img.data[o] = g; img.data[o + 1] = g * 0.985; img.data[o + 2] = g * 0.95; img.data[o + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  t.userData.shared = true;
  concreteTex = t; return t;
}

function resample(line: [number, number][], step: number): [number, number][] {
  const out: [number, number][] = [line[0]!];
  let carry = 0;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1]!, b = line[k]!; const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-4) continue;
    let d = step - carry;
    while (d <= L) { const t = d / L; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); d += step; }
    carry = L - (d - step);
  }
  const last = line[line.length - 1]!, pl = out[out.length - 1]!;
  if (Math.hypot(last[0] - pl[0], last[1] - pl[1]) > 0.05) out.push(last);
  return out;
}

/** 1-2-1 low-pass along the line (end points pinned): removes sub-metre tracing wobble without moving the route. */
function smooth(P: [number, number][], passes: number): [number, number][] {
  let a = P.map((q) => [q[0], q[1]] as [number, number]);
  for (let it = 0; it < passes; it++) {
    const b = a.map((q) => [q[0], q[1]] as [number, number]);
    for (let k = 1; k < a.length - 1; k++) { b[k]![0] = 0.25 * a[k - 1]![0] + 0.5 * a[k]![0] + 0.25 * a[k + 1]![0]; b[k]![1] = 0.25 * a[k - 1]![1] + 0.5 * a[k]![1] + 0.25 * a[k + 1]![1]; }
    a = b;
  }
  return a;
}

/** Height of the two-triangle quad the terrain / green / bunker meshes actually draw (not the bilinear DEM). */
function tri(h00: number, h10: number, h01: number, h11: number, s: number, t: number): number {
  if (s + t <= 1) return h00 * (1 - s - t) + h10 * s + h01 * t;
  return h10 * (1 - t) + h11 * (s + t - 1) + h01 * (1 - s);
}
function gridAt(arr: Float32Array, u0: number, v0: number, nu: number, nv: number, step: number, u: number, v: number): number | null {
  const fu = (u - u0) / step, fv = (v - v0) / step;
  if (fu < 0 || fv < 0 || fu > nu - 1 || fv > nv - 1) return null;
  const i = Math.min(nu - 2, Math.floor(fu)), j = Math.min(nv - 2, Math.floor(fv));
  const s = fu - i, t = fv - j;
  return tri(arr[j * nu + i]!, arr[j * nu + i + 1]!, arr[(j + 1) * nu + i]!, arr[(j + 1) * nu + i + 1]!, s, t);
}

/**
 * Height of the surface the player sees: the 2 m terrain mesh (green interior and bunker floors dropped
 * under the fine patches), the 0.25 m green patch, the sculpted bunker meshes, and the mid skirt outside
 * the hole grid. The cart ribbon has to sit on this, not on a raw heightAt() sample — those disagree with
 * the triangles by enough to bury the concrete.
 */
export function cartGroundSampler(course: Course): (u: number, v: number) => number {
  const t = course.data.terrain, g = course.data.green;
  const boxes = findBunkerBoxes(course.data.surface, course.classes, 4.5);
  const gu0 = g.u0 + 2, gu1 = g.u0 + (g.nu - 1) * g.step - 2, gv0 = g.v0 + 2, gv1 = g.v0 + (g.nv - 1) * g.step - 2;
  const th = new Float32Array(t.nu * t.nv);
  for (let j = 0; j < t.nv; j++) for (let i = 0; i < t.nu; i++) {
    const u = t.u0 + i * t.step, v = t.v0 + j * t.step;
    let h = course.heightAt(u, -v);
    if (u > gu0 && u < gu1 && v > gv0 && v < gv1) h -= 0.35;
    else if (boxes.some((b) => inBox(b, u, v, 3))) h -= 0.3;
    th[j * t.nu + i] = h;
  }
  const gst = 0.25;
  const gnu = Math.round(((g.nu - 1) * g.step) / gst) + 1, gnv = Math.round(((g.nv - 1) * g.step) / gst) + 1;
  const gh = new Float32Array(gnu * gnv);
  for (let j = 0; j < gnv; j++) for (let i = 0; i < gnu; i++) gh[j * gnu + i] = course.heightAt(g.u0 + i * gst, -(g.v0 + j * gst));
  const gU1 = g.u0 + (g.nu - 1) * g.step, gV1 = g.v0 + (g.nv - 1) * g.step;
  const snap = (x: number, o: number) => o + Math.round((x - o) / gst) * gst;
  const bunkers: { u0: number; v0: number; nu: number; nv: number; arr: Float32Array }[] = [];
  for (const b of boxes) {
    const u0 = snap(b.u0, g.u0), v0 = snap(b.v0, g.v0);
    const nu = Math.round((snap(b.u1, g.u0) - u0) / gst) + 1, nv = Math.round((snap(b.v1, g.v0) - v0) / gst) + 1;
    if (nu < 2 || nv < 2 || nu * nv > 400000) continue;
    const arr = new Float32Array(nu * nv);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) arr[j * nu + i] = course.heightAt(u0 + i * gst, -(v0 + j * gst));
    bunkers.push({ u0, v0, nu, nv, arr });
  }
  const u1 = t.u0 + (t.nu - 1) * t.step, v1 = t.v0 + (t.nv - 1) * t.step;
  return (u: number, v: number) => {
    let h = gridAt(th, t.u0, t.v0, t.nu, t.nv, t.step, u, v);
    const gp = gridAt(gh, g.u0, g.v0, gnu, gnv, gst, u, v);
    if (gp != null) h = h == null ? gp : Math.max(h, gp);
    for (const b of bunkers) {
      const bh = gridAt(b.arr, b.u0, b.v0, b.nu, b.nv, gst, u, v);
      if (bh == null) continue;
      const cellU = b.u0 + (Math.floor((u - b.u0) / gst) + 0.5) * gst;
      const cellV = b.v0 + (Math.floor((v - b.v0) / gst) + 0.5) * gst;
      if (cellU > g.u0 && cellU < gU1 && cellV > g.v0 && cellV < gV1) continue; // the green patch owns this square
      h = h == null ? bh : Math.max(h, bh);
    }
    if (h != null) return h;
    // past the hole grid the ribbon would otherwise dive to the coarse mid skirt and the joining
    // triangle would knife back up through the terrain edge. Leave the edge height, then blend to the skirt.
    const cu = Math.min(u1, Math.max(t.u0, u)), cv = Math.min(v1, Math.max(t.v0, v));
    const edge = gridAt(th, t.u0, t.v0, t.nu, t.nv, t.step, cu, cv) ?? course.heightAt(cu, -cv);
    const dist = Math.hypot(u - cu, v - cv);
    let mid = edge;
    if (course.inMid(u, -v)) mid = course.midAt(u, -v) - 0.25;
    const s = Math.min(1, dist / 4); const k = s * s * (3 - 2 * s);
    return edge * (1 - k) + mid * k;
  };
}

interface Frame { x: number; y: number; mx: number; my: number }
/** Right-hand frames along the centre line. Tight corners get a bevel (two frames) so the inner edge cannot cross and open a hole. */
function frames(P: [number, number][]): Frame[] {
  const out: Frame[] = [], n = P.length;
  const dir = (i0: number, i1: number): [number, number] => {
    const x = P[i1]![0] - P[i0]![0], y = P[i1]![1] - P[i0]![1], l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  for (let k = 0; k < n; k++) {
    const [ix, iy] = dir(Math.max(0, k - 1), k === 0 ? Math.min(1, n - 1) : k);
    const [ox, oy] = dir(k >= n - 1 ? n - 2 : k, Math.min(n - 1, k + 1));
    const n0x = iy, n0y = -ix, n1x = oy, n1y = -ox; // right normals, same convention as a flat ribbon facing +Y
    const mx0 = n0x + n1x, my0 = n0y + n1y, ml = Math.hypot(mx0, my0);
    const dot = n0x * n1x + n0y * n1y;
    const push = (mx: number, my: number) => out.push({ x: P[k]![0], y: P[k]![1], mx, my });
    // bevel before the inner curb can cross the centre line (a bowtie leaves a hole or a down-facing shard)
    if (k > 0 && k < n - 1 && (ml < 0.55 || dot < 0.55)) { push(n0x, n0y); push(n1x, n1y); continue; }
    const mx = mx0 / (ml || 1), my = my0 / (ml || 1);
    const scale = Math.min(1.7, 1 / Math.max(0.4, mx * n0x + my * n0y));
    push(mx * scale, my * scale);
  }
  return out;
}

function acrossOffsets(half: number, step: number): number[] {
  const n = Math.max(2, Math.ceil((half * 2) / step));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(-half + (2 * half * i) / n);
  return out;
}

/** Proud of the visible ground by this much: clears the 2 m triangle chord without reading as a floating curb. */
const LIFT = 0.04;

/** Pull traced ends that stop a fraction of a metre apart onto one point, so a butt joint does not flash the ground. */
function closeJoints(lines: [number, number][][]): [number, number][][] {
  const copy = lines.map((ln) => ln.map((p) => [p[0], p[1]] as [number, number]));
  const ends: { li: number; at: number }[] = [];
  copy.forEach((ln, li) => { if (ln.length >= 2) ends.push({ li, at: 0 }, { li, at: ln.length - 1 }); });
  const used = new Set<number>();
  for (let i = 0; i < ends.length; i++) {
    if (used.has(i)) continue;
    const a = ends[i]!, pa = copy[a.li]![a.at]!;
    let best = -1, bd = 0.85;
    for (let j = i + 1; j < ends.length; j++) {
      if (used.has(j) || ends[j]!.li === a.li) continue;
      const pb = copy[ends[j]!.li]![ends[j]!.at]!;
      const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      if (d > 0.02 && d < bd) { bd = d; best = j; }
    }
    if (best < 0) continue;
    const b = ends[best]!, pb = copy[b.li]![b.at]!;
    const mid: [number, number] = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
    copy[a.li]![a.at] = mid; copy[b.li]![b.at] = mid;
    used.add(i); used.add(best);
  }
  return copy;
}

/** A short cap past each end lets two ribbons that were traced separately overlap instead of leaving a hairline crack. */
function capEnds(fr: Frame[]): Frame[] {
  if (fr.length < 2) return fr;
  const step = (from: Frame, to: Frame, dist: number): Frame => {
    const dx = from.x - to.x, dy = from.y - to.y, l = Math.hypot(dx, dy) || 1;
    return { x: from.x + (dx / l) * dist, y: from.y + (dy / l) * dist, mx: from.mx, my: from.my };
  };
  const far = (i: number, dir: number) => {
    for (let k = i + dir; k >= 0 && k < fr.length; k += dir) if (Math.hypot(fr[k]!.x - fr[i]!.x, fr[k]!.y - fr[i]!.y) > 0.2) return fr[k]!;
    return fr[i + dir] ?? fr[i]!;
  };
  return [step(fr[0]!, far(0, 1), 0.22), ...fr, step(fr[fr.length - 1]!, far(fr.length - 1, -1), 0.22)];
}

export function buildCartPaths(course: Course): THREE.Mesh | null {
  const cp = (course.data as { cartPaths?: CartPaths | null }).cartPaths;
  if (!cp || !cp.lines.length) return null;
  const ground = cartGroundSampler(course);
  const half = cp.width / 2;
  const offsets = acrossOffsets(half, 0.4);
  const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const lines = closeJoints(cp.lines);
  lines.forEach((raw, li) => {
    if (raw.length < 2) return;
    const P = smooth(resample(raw, 0.7), 9); // local tuning kept: low-pass removes the sub-3 m tracing wobble without moving the route
    if (P.length < 2) return;
    const lift = LIFT + (li % 5) * 0.0012; // overlapping junction ribbons never share a plane
    const fr = capEnds(frames(P));
    const base = pos.length / 3;
    let along = 0;
    for (let k = 0; k < fr.length; k++) {
      const f = fr[k]!;
      if (k > 0) along += Math.hypot(f.x - fr[k - 1]!.x, f.y - fr[k - 1]!.y);
      for (let c = 0; c < offsets.length; c++) {
        const s = offsets[c]!;
        const u = f.x + f.mx * s, v = f.y + f.my * s;
        const edge = Math.min(1, Math.abs(s) / half);
        const shade = edge > 0.86 ? 0.9 : 1;
        pos.push(u, ground(u, v) + lift, -v);
        uv.push((s + half) / cp.width, along / 6);
        col.push(shade, shade, shade);
      }
    }
    const na = offsets.length, rows = fr.length;
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < na - 1; c++) {
      const a = base + r * na + c, b = a + 1, d = a + na, e = d + 1;
      // Y of AB × AD is fixed by the ground plan: keep it positive so the concrete faces the sky
      const yOf = (i: number, j: number, k: number) => {
        const abx = pos[j * 3]! - pos[i * 3]!, abz = pos[j * 3 + 2]! - pos[i * 3 + 2]!;
        const acx = pos[k * 3]! - pos[i * 3]!, acz = pos[k * 3 + 2]! - pos[i * 3 + 2]!;
        return abz * acx - abx * acz;
      };
      const pushTri = (i: number, j: number, k: number) => { if (yOf(i, j, k) >= 0) idx.push(i, j, k); else idx.push(i, k, j); };
      pushTri(a, b, d); pushTri(b, e, d);
    }
  });
  if (!idx.length) return null;
  // a triangle that straddles a bunker lip or the hole-grid edge can chord under the surface; lift it back up
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (let k = 0; k < idx.length; k += 3) {
      const ia = idx[k]!, ib = idx[k + 1]!, ic = idx[k + 2]!;
      const x = (pos[ia * 3]! + pos[ib * 3]! + pos[ic * 3]!) / 3;
      const y = (pos[ia * 3 + 1]! + pos[ib * 3 + 1]! + pos[ic * 3 + 1]!) / 3;
      const z = (pos[ia * 3 + 2]! + pos[ib * 3 + 2]! + pos[ic * 3 + 2]!) / 3;
      const deficit = ground(x, -z) + LIFT - y;
      if (deficit > 0.008) {
        pos[ia * 3 + 1]! += deficit; pos[ib * 3 + 1]! += deficit; pos[ic * 3 + 1]! += deficit;
        moved = true;
      }
    }
    if (!moved) break;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({
    map: concrete(), vertexColors: true, color: "#f4efe6", roughness: 0.86, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = "cart-paths";
  // one sphere for a kilometre of ribbon: compute it from the draped positions so a stale zero sphere cannot drop the whole hole
  mesh.frustumCulled = true;
  return mesh;
}
