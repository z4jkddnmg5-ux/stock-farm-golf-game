// Real bunker footprints (connected sand cells on the 1 m surface map) -> padded boxes for the fine 0.25 m sculpted bunker
// meshes, so the steep turf-lipped faces and recessed floors read crisply instead of through the 2 m terrain mesh.
export interface BunkerBox { u0: number; v0: number; u1: number; v1: number; cells: number }
export function findBunkerBoxes(s: { u0: number; v0: number; step: number; nu: number; nv: number }, classes: Uint8Array, margin = 3, sand = 6): BunkerBox[] {
  const seen = new Uint8Array(s.nu * s.nv), out: BunkerBox[] = [];
  const stack: number[] = [];
  for (let k0 = 0; k0 < seen.length; k0++) {
    if (seen[k0] || classes[k0] !== sand) continue;
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity, n = 0;
    stack.push(k0); seen[k0] = 1;
    while (stack.length) {
      const k = stack.pop()!, i = k % s.nu, j = (k - i) / s.nu;
      n++; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= s.nu || jj >= s.nv) continue;
        const kk = jj * s.nu + ii;
        if (!seen[kk] && classes[kk] === sand) { seen[kk] = 1; stack.push(kk); }
      }
    }
    out.push({ u0: s.u0 + i0 * s.step - margin, v0: s.v0 + j0 * s.step - margin, u1: s.u0 + (i1 + 1) * s.step + margin, v1: s.v0 + (j1 + 1) * s.step + margin, cells: n });
  }
  // merge overlapping boxes so no two fine meshes ever overlap (no z-fighting)
  let merged = true;
  while (merged) {
    merged = false;
    for (let a = 0; a < out.length && !merged; a++) for (let b = a + 1; b < out.length && !merged; b++) {
      const A = out[a]!, B = out[b]!;
      if (A.u0 <= B.u1 && B.u0 <= A.u1 && A.v0 <= B.v1 && B.v0 <= A.v1) {
        out[a] = { u0: Math.min(A.u0, B.u0), v0: Math.min(A.v0, B.v0), u1: Math.max(A.u1, B.u1), v1: Math.max(A.v1, B.v1), cells: A.cells + B.cells };
        out.splice(b, 1); merged = true;
      }
    }
  }
  return out;
}
/** is (u, v) strictly inside a box inset by inset metres */
export function inBox(b: BunkerBox, u: number, v: number, inset = 0): boolean {
  return u > b.u0 + inset && u < b.u1 - inset && v > b.v0 + inset && v < b.v1 - inset;
}
