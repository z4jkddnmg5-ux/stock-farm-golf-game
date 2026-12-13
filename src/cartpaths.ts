import * as THREE from "three";
import type { Course } from "./course";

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
    let d = step - carry;
    while (d <= L) { const t = d / L; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); d += step; }
    carry = L - (d - step);
  }
  const last = line[line.length - 1]!, pl = out[out.length - 1]!;
  if (Math.hypot(last[0] - pl[0], last[1] - pl[1]) > 0.05) out.push(last);
  return out;
}

/** 1-2-1 low-pass along the line (end points pinned): removes sub-3 m tracing wobble without moving the route. */
function smooth(P: [number, number][], passes: number): [number, number][] {
  let a = P.map((q) => [q[0], q[1]] as [number, number]);
  for (let it = 0; it < passes; it++) {
    const b = a.map((q) => [q[0], q[1]] as [number, number]);
    for (let k = 1; k < a.length - 1; k++) { b[k]![0] = 0.25 * a[k - 1]![0] + 0.5 * a[k]![0] + 0.25 * a[k + 1]![0]; b[k]![1] = 0.25 * a[k - 1]![1] + 0.5 * a[k]![1] + 0.25 * a[k + 1]![1]; }
    a = b;
  }
  return a;
}

export function buildCartPaths(course: Course): THREE.Mesh | null {
  const cp = (course.data as { cartPaths?: CartPaths | null }).cartPaths;
  if (!cp || !cp.lines.length) return null;
  const s = course.data.surface;
  const half = cp.width / 2, lip = 0.1;
  const across = [-half, -half + lip, half - lip, half];
  const shade = [0.9, 1, 1, 0.9];
  const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const inside = (u: number, v: number) => u > s.u0 + 1 && u < s.u0 + s.nu - 1 && v > s.v0 + 1 && v < s.v0 + s.nv - 1;
  cp.lines.forEach((raw, li) => {
    if (raw.length < 2) return;
    const P = smooth(resample(raw, 0.7), 9); // low-pass: the traced line keeps its route, the tracing wobble goes
    const lift = 0.06 + (li % 5) * 0.002; // overlapping junction ribbons never share a plane
    let along = 0; const base = pos.length / 3; let rows = 0;
    for (let k = 0; k < P.length; k++) {
      const a = P[Math.max(k - 1, 0)]!, b = P[Math.min(k + 1, P.length - 1)]!;
      let tx = b[0] - a[0], tv = b[1] - a[1]; const tl = Math.hypot(tx, tv) || 1; tx /= tl; tv /= tl;
      if (k > 0) along += Math.hypot(P[k]![0] - P[k - 1]![0], P[k]![1] - P[k - 1]![1]);
      const nu = tv, nv = -tx; // right-hand normal in (u, v)
      for (let c = 0; c < 4; c++) {
        const u = P[k]![0] + nu * across[c]!, v = P[k]![1] + nv * across[c]!;
        const h = inside(u, v) ? course.heightAt(u, -v) : course.heightAt(Math.min(Math.max(u, s.u0 + 1), s.u0 + s.nu - 1), -Math.min(Math.max(v, s.v0 + 1), s.v0 + s.nv - 1));
        pos.push(u, h + lift, -v); uv.push((across[c]! + half) / cp.width, along / 6); const g = shade[c]!; col.push(g, g, g);
      }
      rows++;
    }
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < 3; c++) {
      const a = base + r * 4 + c, b = a + 1, d = a + 4, e = d + 1;
      idx.push(a, b, d, b, e, d); // counter-clockwise seen from above (the ribbon faces up)
    }
  });
  if (!idx.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ map: concrete(), vertexColors: true, color: "#f4efe6", roughness: 0.86, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true; mesh.name = "cart-paths";
  return mesh;
}
