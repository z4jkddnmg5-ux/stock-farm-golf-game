// Golden fall cottonwood + smaller golden deciduous trees for the hole 8 shoreline clump (src/eagles.ts marks the real lidar crowns).
// Procedural: a seeded branch skeleton (one merged bark mesh for every tree, one draw call) and alpha-tested leaf-cluster cards
// (one InstancedMesh, one draw call), thinning and partly bare at the cottonwood's top like the photo. Phones get ~55 % of the cards.
import * as THREE from "three";
import type { DecidTree } from "./eagles";

function rng(seed: number): () => number { let a = (seed * 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** golden cottonwood leaves (deltoid, pointed) scattered on a card, alpha outside; a few twigs */
function leafTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas"); cv.width = cv.height = 256;
  const x = cv.getContext("2d")!, r = rng(42);
  x.strokeStyle = "rgba(70,52,34,0.9)"; x.lineWidth = 2;
  for (let i = 0; i < 5; i++) { x.beginPath(); x.moveTo(128, 128); x.quadraticCurveTo(128 + (r() - 0.5) * 120, 128 + (r() - 0.5) * 120, 128 + (r() - 0.5) * 220, 128 + (r() - 0.5) * 220); x.stroke(); }
  for (let i = 0; i < 64; i++) {
    const a = r() * Math.PI * 2, d = (0.25 + 0.75 * Math.sqrt(r())) * 104, px = 128 + Math.cos(a) * d, py = 128 + Math.sin(a) * d, s = 9 + r() * 9, rot = r() * Math.PI * 2;
    const k = 0.78 + r() * 0.3, hue = r();
    const base = hue < 0.6 ? [255, 246, 222] : hue < 0.85 ? [255, 238, 196] : [236, 214, 170]; // near-white: the per-clump instance colour paints the gold
    x.save(); x.translate(px, py); x.rotate(rot);
    const g = x.createLinearGradient(-s, 0, s, 0);
    g.addColorStop(0, "rgb(" + Math.round(base[0]! * k * 0.82) + "," + Math.round(base[1]! * k * 0.8) + "," + Math.round(base[2]! * k * 0.7) + ")");
    g.addColorStop(1, "rgb(" + Math.round(Math.min(255, base[0]! * k * 1.08)) + "," + Math.round(Math.min(255, base[1]! * k * 1.08)) + "," + Math.round(base[2]! * k) + ")");
    x.fillStyle = g;
    x.beginPath(); x.moveTo(0, -s); x.bezierCurveTo(s * 0.9, -s * 0.2, s * 0.7, s * 0.7, 0, s * 0.85); x.bezierCurveTo(-s * 0.7, s * 0.7, -s * 0.9, -s * 0.2, 0, -s); x.fill();
    x.strokeStyle = "rgba(120,86,30,0.5)"; x.lineWidth = 1; x.beginPath(); x.moveTo(0, -s * 0.9); x.lineTo(0, s * 0.8); x.stroke();
    x.restore();
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function barkTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas"); cv.width = 128; cv.height = 256;
  const x = cv.getContext("2d")!, r = rng(7);
  x.fillStyle = "#8a8174"; x.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 46; i++) { const px = r() * 128; x.strokeStyle = "rgba(40,34,28," + (0.35 + r() * 0.4) + ")"; x.lineWidth = 2 + r() * 4; x.beginPath(); x.moveTo(px, 0); for (let y = 0; y <= 256; y += 32) x.lineTo(px + (r() - 0.5) * 10, y); x.stroke(); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

interface Br { a: THREE.Vector3; b: THREE.Vector3; ra: number; rb: number }
/** branch skeleton in metres for a tree of height h: a short trunk that splits at ~28 % into several big ascending limbs, laterals
 *  all along them, and the leaf clump spots (separate clumps, so the crown stays open with sky between the masses) */
function skeleton(big: boolean, seed: number, h: number): { br: Br[]; clumps: { p: THREE.Vector3; s: number }[] } {
  const r = rng(Math.floor(seed * 1000)), br: Br[] = [], clumps: { p: THREE.Vector3; s: number }[] = [];
  const maxL = 3;
  const grow = (p: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, lvl: number): void => {
    const steps = lvl === 0 ? 2 : 4; let cur = p.clone(); const d = dir.clone();
    for (let s = 0; s < steps; s++) {
      d.add(new THREE.Vector3((r() - 0.5) * 0.35, (r() - 0.3) * 0.18, (r() - 0.5) * 0.35)).normalize();
      if (lvl >= 2) d.y = Math.max(d.y, -0.25);
      const nx = cur.clone().addScaledVector(d, len / steps), ra = rad * (1 - (s / steps) * 0.45), rb = rad * (1 - ((s + 1) / steps) * 0.45);
      br.push({ a: cur, b: nx, ra, rb }); cur = nx;
      // laterals along the limbs (not just at the ends): what makes the crown irregular and layered
      if (lvl >= 1 && lvl < maxL && s >= 1 && r() < 0.75) {
        const az = r() * Math.PI * 2, out = new THREE.Vector3(Math.cos(az), 0.25 + r() * 0.5, Math.sin(az)).normalize();
        grow(cur.clone(), out.lerp(d, 0.35).normalize(), len * (0.42 + r() * 0.25), rb * 0.6, lvl + 1);
      }
      if (lvl >= 1 && s >= 1 && r() < (lvl >= 2 ? 0.9 : 0.5)) clumps.push({ p: cur.clone(), s: (big ? 1.5 : 1.1) * (0.7 + r() * 0.6) });
    }
    if (lvl >= maxL) { clumps.push({ p: cur.clone(), s: (big ? 1.7 : 1.2) * (0.7 + r() * 0.6) }); return; }
    const kids = lvl === 0 ? (big ? 5 : 3) : 2;
    for (let k = 0; k < kids; k++) {
      const az = (k / kids) * Math.PI * 2 + r() * 0.8;
      // main limbs ascend steeply (50-70 deg), forks spread a little more
      const el = lvl === 0 ? 0.85 + r() * 0.4 : 0.45 + r() * 0.5;
      const nd = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).lerp(d, lvl === 0 ? 0.15 : 0.35).normalize();
      const L = lvl === 0 ? h * (0.42 + r() * 0.2) : len * (0.6 + r() * 0.2);
      grow(cur.clone(), nd, L, rad * (lvl === 0 ? 0.6 : 0.62), lvl + 1);
    }
  };
  const lean = new THREE.Vector3((r() - 0.5) * 0.12, 1, (r() - 0.5) * 0.12).normalize();
  grow(new THREE.Vector3(0, 0, 0), lean, h * (big ? 0.28 : 0.3), big ? 0.42 : 0.16, 0);
  return { br, clumps };
}

/** m from an eagle's perch point (its body) down to the wood under its feet */
export const PERCH_DROP = 0.32;

export interface DecidBuild { group: THREE.Group; leaves: THREE.InstancedMesh; cards: number; dispose(): void }

/** perches: the eagles' perch spots (src/eagles.ts) — the cottonwood grows a bare snag limb up to each so they sit on wood, not air */
export function buildDeciduous(trees: DecidTree[], leafK = 1, perches: { x: number; y: number; z: number }[] = []): DecidBuild | null {
  if (!trees.length) return null;
  const group = new THREE.Group(); group.name = "deciduous";
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const leafM: THREE.Matrix4[] = [], leafC: THREE.Color[] = [];
  const up = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3(), q = new THREE.Quaternion();
  for (const t of trees) {
    const sk = skeleton(t.big, t.seed, t.h), r = rng(Math.floor(t.seed * 977) + 3);
    // fit to the real crown: top at the (drawn) lidar height; isotropic, only squeezed if it spreads past the lidar crown
    let maxY = 0, maxR = 0.01; for (const b of sk.br) { maxY = Math.max(maxY, b.b.y); maxR = Math.max(maxR, Math.hypot(b.b.x, b.b.z)); }
    const sy = (t.h * 0.9) / maxY, sxz = Math.min(sy, (t.r * 1.15) / maxR), rad = 1; void r;
    const W = (v: THREE.Vector3) => new THREE.Vector3(t.x + v.x * sxz, t.y0 - 0.2 + v.y * sy, t.z + v.z * sxz);
    const SEG = 7;
    if (t.big) for (const pp of perches) {
      // bare snag: from the nearest limb point below the perch up to just under the bird's feet, plus a short cross branch to stand on
      const foot = new THREE.Vector3(pp.x, pp.y - PERCH_DROP, pp.z); let best: THREE.Vector3 | null = null, bd = Infinity, brad = 0.06;
      for (const b of sk.br) { const p = W(b.b); if (p.y > foot.y - 0.8) continue; const d = p.distanceTo(foot); if (d < bd) { bd = d; best = p; brad = b.rb; } }
      if (!best) continue;
      const inv = (v: THREE.Vector3) => new THREE.Vector3((v.x - t.x) / sxz, (v.y - t.y0 + 0.2) / sy, (v.z - t.z) / sxz); // back to skeleton space (W is applied below)
      sk.br.push({ a: inv(best), b: inv(foot), ra: Math.max(0.05, brad), rb: 0.045 });
      const ax = new THREE.Vector3(Math.cos(pp.x * 3.1), 0, Math.sin(pp.x * 3.1)).multiplyScalar(0.55);
      sk.br.push({ a: inv(foot.clone().sub(ax)), b: inv(foot.clone().add(ax).setY(foot.y + 0.12)), ra: 0.04, rb: 0.03 });
    }
    for (const b of sk.br) {
      const a = W(b.a), c = W(b.b), axis = c.clone().sub(a); const L = axis.length(); axis.normalize();
      const side = Math.abs(axis.y) < 0.95 ? new THREE.Vector3(0, 1, 0).cross(axis).normalize() : new THREE.Vector3(1, 0, 0);
      const side2 = axis.clone().cross(side).normalize();
      const base = pos.length / 3;
      for (let e = 0; e < 2; e++) {
        const p = e === 0 ? a : c, rr = Math.max(0.025, (e === 0 ? b.ra : b.rb) * rad);
        for (let i = 0; i <= SEG; i++) {
          const ang = (i / SEG) * Math.PI * 2, n = side.clone().multiplyScalar(Math.cos(ang)).addScaledVector(side2, Math.sin(ang));
          pos.push(p.x + n.x * rr, p.y + n.y * rr, p.z + n.z * rr); nor.push(n.x, n.y, n.z); uv.push(i / SEG, e * L * 0.6);
        }
      }
      for (let i = 0; i < SEG; i++) { const k = base + i, k2 = base + SEG + 1 + i; idx.push(k, k2, k + 1, k + 1, k2, k2 + 1); }
    }
    // leaf clumps: up to 40 separate, fuller masses on the cottonwood (8-14 on the small ones), spread out by farthest-point picking so real sky shows
    // between them and the grey limbs read through; the top third thins out and goes partly bare (where the eagles perch)
    const cand = sk.clumps.map((cl) => ({ w: W(cl.p), s: cl.s * 1.1 })).filter((c) => (c.w.y - t.y0) / t.h >= 0.3);
    const want = t.big ? 40 : 8 + Math.floor(r() * 6), pick: { w: THREE.Vector3; s: number }[] = [];
    if (cand.length) pick.push(cand.splice(Math.floor(r() * cand.length), 1)[0]!);
    while (pick.length < want && cand.length) {
      let bi = 0, bd = -1;
      for (let i = 0; i < cand.length; i++) { let d = Infinity; for (const p of pick) d = Math.min(d, p.w.distanceToSquared(cand[i]!.w)); d *= 0.75 + r() * 0.5; if (d > bd) { bd = d; bi = i; } }
      const c = cand.splice(bi, 1)[0]!, hf = (c.w.y - t.y0) / t.h;
      if (t.big && hf > 0.78 && r() < (hf - 0.78) * 2.6) continue; // sparse, partly bare top
      pick.push(c);
    }
    const PAL = ["#E8B53A", "#F2C94C", "#EDBF44", "#D9962C", "#F5E08A"].map((h) => new THREE.Color(h)), PW = [0.3, 0.27, 0.16, 0.13, 0.14];
    for (const cl of pick) {
      const hf = (cl.w.y - t.y0) / t.h, s0 = Math.min(cl.s * (t.big ? 1.18 : 1), t.big ? 2.6 : 1.4) * (hf > 0.78 ? 0.75 : 1);
      let u = r(), pi = 0; while (pi < PW.length - 1 && u > PW[pi]!) { u -= PW[pi]!; pi++; }
      const cc = PAL[pi]!.clone();
      const n = Math.max(5, Math.round((t.big ? 30 : 11) * leafK * (0.7 + r() * 0.6)));
      for (let k = 0; k < n; k++) {
        const s = s0 * (0.8 + r() * 0.5) / Math.sqrt(Math.max(0.55, leafK));
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * s0 * 0.85;
        tmp.set(cl.w.x + Math.cos(a) * rr, cl.w.y + (r() - 0.4) * s0 * 0.55, cl.w.z + Math.sin(a) * rr); // a flattish mass, like a real cottonwood spray
        q.setFromEuler(new THREE.Euler(r() * Math.PI, r() * Math.PI * 2, r() * Math.PI));
        leafM.push(new THREE.Matrix4().compose(tmp.clone(), q.clone(), new THREE.Vector3(s, s, s)));
        const g = (1.08 + r() * 0.2) * (0.88 + 0.12 * hf); // inner / lower leaves a touch darker
        leafC.push(cc.clone().multiplyScalar(g));
      }
    }
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); bg.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); bg.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); bg.setIndex(idx);
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTexture(), color: "#cfc9c0", roughness: 0.95, metalness: 0 });
  const bark = new THREE.Mesh(bg, barkMat); bark.castShadow = true; bark.receiveShadow = true; group.add(bark);
  const leafMat = new THREE.MeshLambertMaterial({ map: leafTexture(), alphaTest: 0.5, side: THREE.DoubleSide, emissive: new THREE.Color("#5e4410") });
  const quad = new THREE.PlaneGeometry(1, 1);
  const leaves = new THREE.InstancedMesh(quad, leafMat, leafM.length);
  leafM.forEach((m, i) => { leaves.setMatrixAt(i, m); leaves.setColorAt(i, leafC[i]!); });
  leaves.instanceMatrix.needsUpdate = true; if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  leaves.castShadow = true; leaves.receiveShadow = false;
  leaves.computeBoundingSphere();
  group.add(leaves);
  void up;
  return { group, leaves, cards: leafM.length, dispose() { bg.dispose(); quad.dispose(); leaves.dispose(); for (const m of [barkMat, leafMat]) { m.map?.dispose(); m.dispose(); } } };
}
