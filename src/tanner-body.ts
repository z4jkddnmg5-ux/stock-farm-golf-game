/**
 * Tanner's realistic body: one continuous, smoothly skinned humanoid (THREE.SkinnedMesh + THREE.Skeleton) built by
 * lofting anatomical cross-sections (torso, arms, legs, polo sleeves, belt, collar) with multi-bone skin weights at the
 * spine, shoulders, elbows, hips and knees, plus sculpted rigid parts (head + beard, 6-panel cap, Wayfarers, articulated
 * gloved/bare hands wrapped on the grip, molded golf shoes). Bones are driven every frame from the swing pose solver.
 * Character-local frame: +y up, Tanner faces +z, target +x.
 */
import * as THREE from "three";

export interface BodyJoints {
  pelvis: THREE.Vector3; pelvisQ: THREE.Quaternion; spine: THREE.Vector3; chestQ: THREE.Quaternion; neck: THREE.Vector3; head: THREE.Vector3; headQ: THREE.Quaternion;
  shL: THREE.Vector3; shR: THREE.Vector3; elL: THREE.Vector3; elR: THREE.Vector3; hL: THREE.Vector3; hR: THREE.Vector3;
  hipL: THREE.Vector3; hipR: THREE.Vector3; kneeL: THREE.Vector3; kneeR: THREE.Vector3; ankL: THREE.Vector3; ankR: THREE.Vector3;
  heelL: THREE.Vector3; heelR: THREE.Vector3; footQL: THREE.Quaternion; footQR: THREE.Quaternion; clubQ: THREE.Quaternion;
}
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
export const BONE_NAMES = ["hips", "spine", "chest", "neck", "head", "shL", "upL", "foreL", "shR", "upR", "foreR", "thighL", "shinL", "thighR", "shinR"] as const;
export type BoneName = (typeof BONE_NAMES)[number];
const B = Object.fromEntries(BONE_NAMES.map((n, i) => [n, i])) as Record<BoneName, number>;

/** Bind (rest) pose: upright, straight legs, relaxed A-pose arms. Same bone lengths as the solver. */
export const REST: BodyJoints = (() => {
  const pelvis = V(0, 1.055, 0), spine = V(0, 1.125, 0), neck = V(0, 1.575, 0), head = V(0, 1.645, 0.025);
  const shL = V(0.185, 1.535, -0.005), shR = V(-0.185, 1.535, -0.005);
  const ua = (s: number) => V(0.17 * s, -1, 0.0).normalize().multiplyScalar(0.31);
  const fa = (s: number) => V(0.06 * s, -1, 0.1).normalize().multiplyScalar(0.335);
  const elL = shL.clone().add(ua(1)), elR = shR.clone().add(ua(-1));
  const hL = elL.clone().add(fa(1)), hR = elR.clone().add(fa(-1));
  const hipL = V(0.092, 0.985, 0), hipR = V(-0.092, 0.985, 0);
  const kneeL = V(0.092, 0.53, 0), kneeR = V(-0.092, 0.53, 0), ankL = V(0.092, 0.085, 0), ankR = V(-0.092, 0.085, 0);
  return { pelvis, pelvisQ: Q(), spine, chestQ: Q(), neck, head, headQ: Q(), shL, shR, elL, elR, hL, hR, hipL, hipR, kneeL, kneeR, ankL, ankR,
    heelL: V(0.092, 0, -0.055), heelR: V(-0.092, 0, -0.055), footQL: Q(), footQR: Q(), clubQ: Q() };
})();

/** Frame whose +y runs a->b, with +z as close as possible to ref. */
function along(a: THREE.Vector3, b: THREE.Vector3, ref: THREE.Vector3): THREE.Quaternion {
  const y = b.clone().sub(a).normalize();
  const z = ref.clone().addScaledVector(y, -ref.dot(y));
  if (z.lengthSq() < 1e-8) z.set(1, 0, 0).addScaledVector(y, -y.x);
  z.normalize();
  const x = y.clone().cross(z);
  return Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}
export function boneFrames(j: BodyJoints): { p: THREE.Vector3; q: THREE.Quaternion }[] {
  const cf = V(0, 0, 1).applyQuaternion(j.chestQ), pf = V(0, 0, 1).applyQuaternion(j.pelvisQ);
  const ffL = V(0, 0, 1).applyQuaternion(j.footQL), ffR = V(0, 0, 1).applyQuaternion(j.footQR);
  const spineQ = j.pelvisQ.clone().slerp(j.chestQ, 0.5);
  const f: Record<BoneName, { p: THREE.Vector3; q: THREE.Quaternion }> = {
    hips: { p: j.pelvis.clone(), q: j.pelvisQ.clone() },
    spine: { p: j.spine.clone(), q: spineQ },
    chest: { p: j.spine.clone().add(V(0, 0.2, 0).applyQuaternion(j.chestQ)), q: j.chestQ.clone() },
    neck: { p: j.neck.clone(), q: j.chestQ.clone().slerp(j.headQ, 0.5) },
    head: { p: j.head.clone(), q: j.headQ.clone() },
    shL: { p: j.shL.clone(), q: j.chestQ.clone() },
    upL: { p: j.shL.clone(), q: along(j.shL, j.elL, cf) },
    foreL: { p: j.elL.clone(), q: along(j.elL, j.hL, cf) },
    shR: { p: j.shR.clone(), q: j.chestQ.clone() },
    upR: { p: j.shR.clone(), q: along(j.shR, j.elR, cf) },
    foreR: { p: j.elR.clone(), q: along(j.elR, j.hR, cf) },
    thighL: { p: j.hipL.clone(), q: along(j.hipL, j.kneeL, pf) },
    shinL: { p: j.kneeL.clone(), q: along(j.kneeL, j.ankL, ffL) },
    thighR: { p: j.hipR.clone(), q: along(j.hipR, j.kneeR, pf) },
    shinR: { p: j.kneeR.clone(), q: along(j.kneeR, j.ankR, ffR) },
  };
  return BONE_NAMES.map((n) => f[n]);
}

// ---------------- loft builder ----------------
type W = [number, number][];
interface Ring { c: THREE.Vector3; x: THREE.Vector3; z: THREE.Vector3; r: (t: number) => [number, number]; v: number; w: (t: number, p: THREE.Vector3) => W; mat?: number }
const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function loft(rings: Ring[], segs: number, uRepeat = 1): THREE.BufferGeometry {
  const n = segs + 1, pos: number[] = [], uv: number[] = [], si: number[] = [], sw: number[] = [], idx: number[] = [];
  for (const rg of rings) for (let k = 0; k <= segs; k++) {
    const t = (k % segs) / segs * Math.PI * 2;
    const [dx, dz] = rg.r(t);
    const p = rg.c.clone().addScaledVector(rg.x, dx).addScaledVector(rg.z, dz);
    pos.push(p.x, p.y, p.z); uv.push(k / segs * uRepeat, rg.v);
    const w = rg.w(t, p).filter((e) => e[1] > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = w.reduce((a, e) => a + e[1], 0) || 1;
    for (let i = 0; i < 4; i++) { si.push(w[i]?.[0] ?? 0); sw.push((w[i]?.[1] ?? 0) / tot); }
  }
  const g = new THREE.BufferGeometry();
  let start = 0, cur = rings[0]?.mat ?? 0;
  for (let r = 0; r < rings.length - 1; r++) {
    const m = rings[r]!.mat ?? 0;
    if (m !== cur) { g.addGroup(start, idx.length - start, cur); start = idx.length; cur = m; }
    for (let k = 0; k < segs; k++) {
      const a = r * n + k, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  g.addGroup(start, idx.length - start, cur);
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  // weld the seam normals (k = 0 and k = segs share a position)
  const nr = g.attributes.normal!;
  for (let r = 0; r < rings.length; r++) {
    const a = r * n, b = a + segs;
    const x = nr.getX(a) + nr.getX(b), y = nr.getY(a) + nr.getY(b), z = nr.getZ(a) + nr.getZ(b), l = Math.hypot(x, y, z) || 1;
    nr.setXYZ(a, x / l, y / l, z / l); nr.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}
/** superellipse offset with separate front/back depth */
function sup(a: number, bf: number, bb: number, e = 2.4, zoff = 0): (t: number) => [number, number] {
  return (t) => { const c = Math.cos(t), s = Math.sin(t); const pw = 2 / e; return [a * Math.sign(c) * Math.abs(c) ** pw, zoff + (s >= 0 ? bf : bb) * Math.sign(s) * Math.abs(s) ** pw]; };
}
const interp = (tab: number[][], x: number, col: number): number => {
  if (x <= tab[0]![0]!) return tab[0]![col]!;
  for (let i = 1; i < tab.length; i++) { const a = tab[i - 1]!, b = tab[i]!; if (x <= b[0]!) { const t = (x - a[0]!) / (b[0]! - a[0]!); const u = t * t * (3 - 2 * t); return a[col]! + (b[col]! - a[col]!) * (0.35 * t + 0.65 * u); } }
  return tab[tab.length - 1]![col]!;
};

// torso profile: rel height above pelvis | half width | front depth | back depth | z centre
const TORSO = [
  [-0.215, 0.02, 0.02, 0.02, 0.0], [-0.207, 0.075, 0.05, 0.055, 0.0], [-0.19, 0.118, 0.072, 0.078, -0.004], [-0.16, 0.14, 0.084, 0.084, -0.003], [-0.12, 0.152, 0.09, 0.09, -0.004],
  [-0.05, 0.156, 0.094, 0.092, -0.004], [0.02, 0.158, 0.092, 0.1, -0.004], [0.065, 0.156, 0.092, 0.092, 0.0], [0.1, 0.158, 0.098, 0.094, 0.002],
  [0.2, 0.163, 0.104, 0.097, 0.004], [0.3, 0.172, 0.114, 0.1, 0.006], [0.39, 0.18, 0.112, 0.103, 0.004], [0.45, 0.182, 0.1, 0.1, 0.0],
  [0.49, 0.172, 0.088, 0.09, -0.006], [0.515, 0.13, 0.078, 0.08, -0.008], [0.535, 0.085, 0.07, 0.07, -0.006], [0.56, 0.06, 0.058, 0.06, 0.0], [0.6, 0.055, 0.055, 0.056, 0.008], [0.64, 0.05, 0.05, 0.05, 0.015],
];
// leg (pants) profile: s below hip | half width | front depth | back depth | z centre
const LEG = [
  [-0.09, 0.075, 0.072, 0.075, -0.0], [0.0, 0.088, 0.084, 0.09, -0.006], [0.08, 0.08, 0.078, 0.09, -0.008], [0.2, 0.074, 0.074, 0.08, -0.004],
  [0.34, 0.066, 0.066, 0.068, 0.0], [0.44, 0.06, 0.062, 0.06, 0.004], [0.5, 0.058, 0.06, 0.06, 0.0], [0.6, 0.056, 0.056, 0.066, -0.008],
  [0.72, 0.052, 0.052, 0.058, -0.004], [0.83, 0.052, 0.054, 0.054, 0.002], [0.885, 0.056, 0.062, 0.056, 0.006],
];
// arm (skin) profile: s from shoulder | radius x | radius z
const ARM = [
  [-0.05, 0.05, 0.05], [0.0, 0.056, 0.058], [0.06, 0.052, 0.054], [0.13, 0.046, 0.05], [0.2, 0.043, 0.046], [0.27, 0.039, 0.04], [0.31, 0.037, 0.039],
  [0.36, 0.041, 0.039], [0.44, 0.037, 0.033], [0.54, 0.03, 0.025], [0.6, 0.027, 0.022], [0.64, 0.022, 0.02],
];

export interface BodyMats { navy: THREE.Material; grey: THREE.Material; skin: THREE.Material; belt: THREE.Material }
/** Build the skinned body geometries (rest pose). */
export function buildBodyGeometries(): { torso: THREE.BufferGeometry; legs: THREE.BufferGeometry[]; arms: THREE.BufferGeometry[]; sleeves: THREE.BufferGeometry[]; belt: THREE.BufferGeometry; collar: THREE.BufferGeometry } {
  const X = V(1, 0, 0), Z = V(0, 0, 1);
  const py = REST.pelvis.y;
  const torsoW = (h: number, p: THREE.Vector3): W => {
    const w: W = [];
    const hs = 1 - sm(0.0, 0.17, h), sc = sm(0.17, 0.34, h), nk = sm(0.5, 0.58, h), hd = sm(0.585, 0.63, h);
    w.push([B.hips, hs], [B.spine, (1 - hs) * (1 - sc)], [B.chest, sc * (1 - nk)], [B.neck, nk * (1 - hd)], [B.head, hd]);
    // deltoid / shoulder region follows the shoulder joints a little
    const ax = Math.abs(p.x), sh = sm(0.11, 0.17, ax) * sm(0.34, 0.44, h) * (1 - sm(0.5, 0.56, h)) * 0.55;
    if (sh > 0) { for (const e of w) e[1] *= 1 - sh; w.push([p.x > 0 ? B.shL : B.shR, sh]); }
    // seat / crotch blends into the thighs so the glutes follow the legs at address (no seam under the belt line)
    const th = sm(-0.07, -0.19, h) * 0.65 * sm(0.0, 0.05, Math.abs(p.x));
    if (th > 0) { for (const e of w) e[1] *= 1 - th; w.push([p.x > 0 ? B.thighL : B.thighR, th]); }
    return w;
  };
  // torso: pants below the belt, polo up to the collar, neck skin above
  const hs: number[] = [];
  for (let h = -0.215; h <= 0.6401; h += 0.0125) hs.push(+h.toFixed(4));
  const torsoRings: Ring[] = hs.map((h) => {
    const a = interp(TORSO, h, 1), bf = interp(TORSO, h, 2), bb = interp(TORSO, h, 3), zc = interp(TORSO, h, 4);
    const base = sup(a, bf, bb, h < 0.52 ? 2.5 : 2.05, zc);
    // polo blousing just above the tuck + shoulder-blade drape
    const r = (t: number): [number, number] => { const [x, z] = base(t); const bl = h > 0.08 && h < 0.16 ? 1 + 0.012 * Math.sin(t * 11) * Math.sin((h - 0.08) / 0.08 * Math.PI) : 1; return [x * bl, z * bl]; };
    return { c: V(0, py + h, 0), x: X, z: Z, r, v: h * 3, w: (_t, p) => torsoW(h, p), mat: h < 0.0675 ? 0 : h < 0.53 ? 1 : 2 };
  });
  const torso = loft(torsoRings, 48, 4);
  // belt: a leather band riding on the waist
  const beltRings: Ring[] = [[0.05, 0.996], [0.052, 1.035], [0.088, 1.035], [0.09, 0.996]].map(([h, k], i) => {
    const a = interp(TORSO, h!, 1) * k! + 0.002, bf = interp(TORSO, h!, 2) * k! + 0.002, bb = interp(TORSO, h!, 3) * k! + 0.002;
    return { c: V(0, py + h!, 0), x: X, z: Z, r: sup(a, bf, bb, 2.5, interp(TORSO, h!, 4)), v: i, w: (_t, p) => torsoW(h!, p) };
  });
  const belt = loft(beltRings, 48);
  // fold-down polo collar
  const collarRings: Ring[] = [[0.49, 0.066, 0.0], [0.55, 0.064, 0.0], [0.556, 0.076, 0.003], [0.505, 0.094, 0.006]].map(([h, r, zo], i) => ({
    c: V(0, py + h!, zo!), x: X, z: Z, r: sup(r!, r! * 1.02, r! * 0.98, 2.1, -0.004), v: i, w: (_t: number, p: THREE.Vector3) => torsoW(h!, p),
  }));
  const collar = loft(collarRings, 40);
  // legs (pants): one continuous tube hip -> knee -> hem with hip / knee blending and a turned-in hem
  const legs = (["L", "R"] as const).map((s) => {
    const hip = s === "L" ? REST.hipL : REST.hipR, sx = s === "L" ? 1 : -1;
    const th = s === "L" ? B.thighL : B.thighR, sh = s === "L" ? B.shinL : B.shinR;
    const ss: number[] = []; for (let v = -0.09; v <= 0.885; v += 0.015) ss.push(v); ss.push(0.885, 0.875);
    const rings: Ring[] = ss.map((v, i) => {
      const inner = i === ss.length - 1;
      const a = interp(LEG, v, 1) * (inner ? 0.86 : 1), bf = interp(LEG, v, 2) * (inner ? 0.86 : 1), bb = interp(LEG, v, 3) * (inner ? 0.86 : 1), zc = interp(LEG, v, 4);
      const base = sup(a, bf, bb, 2.2, zc);
      // inner thigh slightly flatter; soft creases behind the knee and at the hip fold
      const r = (t: number): [number, number] => {
        const [x, z] = base(t); const innerSide = x * sx < 0 ? 0.92 : 1;
        const kc = Math.abs(v - 0.47) < 0.06 && Math.sin(t) < 0 ? 1 - 0.035 * Math.max(0, Math.sin((v - 0.41) / 0.12 * Math.PI * 3)) : 1;
        return [x * innerSide, z * kc];
      };
      const wHip = 1 - sm(-0.09, 0.05, v), wKnee = sm(0.42, 0.52, v);
      return { c: V(hip.x, hip.y - Math.min(v, 0.885), hip.z), x: X, z: Z, r, v: v * 3, w: (): W => [[B.hips, wHip], [th, (1 - wHip) * (1 - wKnee)], [sh, wKnee]] };
    });
    return loft(rings, 36, 2);
  });
  // arms (skin) + short polo sleeves
  const armDir = (s: "L" | "R") => {
    const sh = s === "L" ? REST.shL : REST.shR, el = s === "L" ? REST.elL : REST.elR, hd = s === "L" ? REST.hL : REST.hR;
    const d1 = el.clone().sub(sh).normalize(), d2 = hd.clone().sub(el).normalize();
    const frame = (d: THREE.Vector3) => { const z = Z.clone().addScaledVector(d, -d.z).normalize(); const x = d.clone().cross(z).normalize(); return { x, z }; };
    return { sh, el, d1, d2, f1: frame(d1), f2: frame(d2) };
  };
  const arms = (["L", "R"] as const).map((s) => {
    const { sh, el, d1, d2, f1, f2 } = armDir(s);
    const bS = s === "L" ? B.shL : B.shR, bU = s === "L" ? B.upL : B.upR, bF = s === "L" ? B.foreL : B.foreR;
    const ss: number[] = []; for (let v = 0.04; v <= 0.64; v += 0.0125) ss.push(+v.toFixed(4));
    const rings: Ring[] = ss.map((v) => {
      const up = v <= 0.31;
      const c = up ? sh.clone().addScaledVector(d1, v) : el.clone().addScaledVector(d2, v - 0.31);
      const f = up ? f1 : f2;
      const rx = interp(ARM, v, 1), rz = interp(ARM, v, 2);
      const wS = 1 - sm(-0.05, 0.07, v), wE = sm(0.27, 0.34, v);
      return { c, x: f.x, z: f.z, r: sup(rx, rz, rz * 1.04, 2.1), v: v * 3, w: (): W => [[bS, wS], [bU, (1 - wS) * (1 - wE)], [bF, wE]] };
    });
    return loft(rings, 28, 1);
  });
  const sleeves = (["L", "R"] as const).map((s) => {
    const { sh, d1, f1 } = armDir(s);
    const bS = s === "L" ? B.shL : B.shR, bU = s === "L" ? B.upL : B.upR;
    const tab = [[-0.04, 0.03], [-0.025, 0.048], [0.0, 0.057], [0.04, 0.061], [0.1, 0.06], [0.15, 0.058], [0.155, 0.049]];
    const rings: Ring[] = tab.map(([v, r], i) => ({
      c: sh.clone().addScaledVector(d1, v!), x: f1.x, z: f1.z, r: sup(r! * 1.02, r!, r! * 1.03, 2.05), v: i,
      w: (): W => { const wS = 1 - sm(-0.07, 0.07, v!); return [[bS, wS], [bU, 1 - wS]]; },
    }));
    return loft(rings, 28, 1);
  });
  return { torso, legs, arms, sleeves, belt, collar };
}

// ---------------- rigid sculpted parts ----------------
/** Sculpted head (skin) + beard / mustache shell + short hair, all in head-local space (face +z). */
export function buildHeadGeometries(): { head: THREE.BufferGeometry } {
  const g = new THREE.SphereGeometry(0.1, 64, 48);
  const p = g.attributes.position!;
  const gs = (x: number, y: number, cx: number, cy: number, sx: number, sy: number) => Math.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2));
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i) * 0.86, y = p.getY(i) * 1.12, z = p.getZ(i) * 0.98;
    const front = Math.max(0, z / 0.098);
    // jaw taper and chin
    if (y < 0) { const k = sm(0, -0.11, y); x *= 1 - 0.2 * k * (0.4 + 0.6 * front); z += 0.01 * k * front; }
    y -= 0.006 * gs(x, z, 0, 0.09, 0.04, 0.03) * (y < -0.07 ? 1 : 0);
    // brow ridge, eye sockets, cheekbones, nose, lips
    if (z > 0) {
      z += 0.006 * gs(x, y, 0, 0.042, 0.05, 0.012) * front;
      z -= 0.007 * (gs(x, y, 0.033, 0.018, 0.017, 0.012) + gs(x, y, -0.033, 0.018, 0.017, 0.012)) * front;
      x += Math.sign(x) * 0.004 * gs(Math.abs(x), y, 0.05, -0.005, 0.02, 0.02) * front;
      z += 0.024 * gs(x, y, 0, -0.004, 0.011, 0.028) * front ** 3;
      z += 0.004 * gs(x, y, 0, -0.047, 0.022, 0.008) * front ** 2;
      z -= 0.003 * gs(x, y, 0, -0.054, 0.024, 0.003) * front ** 2;
    }
    // occiput
    if (z < 0 && y > -0.02) z *= 1.03;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  // beard / mustache / short hair painted into the skin with soft edges, and raised a few mm so the jawline reads
  const inBeard = (x: number, y: number, z: number) => {
    const ax = Math.abs(x);
    const top = ax > 0.078 ? 0.012 : ax > 0.03 ? -0.038 + (ax - 0.03) / 0.048 * 0.05 : -0.036;
    let m = sm(top + 0.005, top - 0.005, y) * sm(-0.04, -0.015, z);
    if (ax < 0.024 && z > 0.06) m *= 1 - sm(0.006, 0.0, Math.abs(y + 0.05)) * 0.95; // lips stay clear
    return m;
  };
  const inHair = (x: number, y: number, z: number) => (z < -0.02 ? sm(-0.075, -0.06, y) : sm(-0.01, 0.004, y)) * (1 - sm(0.06, 0.075, y)) * Math.max(sm(0.04, 0.0, z), sm(0.07, 0.082, Math.abs(x))) * (1 - inBeard(x, y, z));
  const nrm = g.attributes.normal!;
  const col = new Float32Array(p.count * 3);
  const skinC = new THREE.Color("#cf9f86").convertSRGBToLinear(), beardC = new THREE.Color("#2b1f17").convertSRGBToLinear(), hairC = new THREE.Color("#2f2118").convertSRGBToLinear();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const mb = inBeard(x, y, z), mh = inHair(x, y, z);
    const jit = 0.75 + 0.25 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1);
    const c = skinC.clone().lerp(beardC, mb * jit).lerp(hairC, mh);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    const off = mb * 0.004 + mh * 0.0025;
    p.setXYZ(i, x + nrm.getX(i) * off, y + nrm.getY(i) * off, z + nrm.getZ(i) * off);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return { head: g };
}

/** Molded golf shoe in foot-local space (origin = heel on the ground, +z toward the toe). */
export function buildShoeGeometries(): { upper: THREE.BufferGeometry; midsole: THREE.BufferGeometry; collar: THREE.BufferGeometry } {
  // z | half width | upper height above the midsole
  const T = [[-0.022, 0.012, 0.05], [-0.016, 0.03, 0.074], [0.0, 0.037, 0.083], [0.05, 0.041, 0.082], [0.1, 0.043, 0.076], [0.15, 0.047, 0.066], [0.19, 0.05, 0.056], [0.22, 0.05, 0.048], [0.245, 0.045, 0.04], [0.262, 0.035, 0.032], [0.272, 0.02, 0.022], [0.276, 0.004, 0.012]];
  const zs: number[] = []; for (let z = -0.022; z <= 0.2761; z += 0.0075) zs.push(z); zs.push(0.276);
  const mk = (fn: (z: number, t: number) => [number, number], seg: number) => {
    const pos: number[] = [], idx: number[] = [], uv: number[] = [];
    for (let i = 0; i < zs.length; i++) for (let k = 0; k <= seg; k++) {
      const [x, y] = fn(zs[i]!, (k % seg) / seg * Math.PI * 2); pos.push(x, y, zs[i]!); uv.push(k / seg, i / zs.length);
    }
    for (let i = 0; i < zs.length - 1; i++) for (let k = 0; k < seg; k++) { const a = i * (seg + 1) + k, b = a + 1, c = a + seg + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    return g;
  };
  const upper = mk((z, t) => {
    const w = interp(T, z, 1), h = interp(T, z, 2), s = Math.sin(t), c = Math.cos(t);
    // toe spring: the forefoot lifts slightly
    const lift = Math.max(0, z - 0.2) * 0.12;
    return s >= 0 ? [w * Math.sign(c) * Math.abs(c) ** 0.8, 0.022 + lift + h * s ** 0.75] : [w * Math.sign(c) * Math.abs(c) ** 0.8 * 0.98, 0.022 + lift + 0.004 * s];
  }, 40);
  const midsole = mk((z, t) => {
    const w = interp(T, z, 1) * 1.06 + 0.002, s = Math.sin(t), c = Math.cos(t);
    const lift = Math.max(0, z - 0.2) * 0.12;
    return [w * Math.sign(c) * Math.abs(c) ** 0.4, lift + 0.013 + 0.013 * Math.sign(s) * Math.abs(s) ** 0.4];
  }, 40);
  // padded collar around the ankle opening
  const collar = new THREE.TorusGeometry(0.036, 0.008, 8, 28);
  collar.rotateX(Math.PI / 2 - 0.25); collar.scale(1, 1, 1.45); collar.translate(0, 0.1, 0.05);
  return { upper, midsole, collar };
}

/** Hand wrapped on the grip, in club-local space (shaft along -y, +x = face normal / target, +z = toe). lead = left (gloved). */
export function buildHandGeometry(lead: boolean): { hand: THREE.BufferGeometry; cuff: THREE.BufferGeometry; tab: THREE.BufferGeometry | null } {
  const sx = lead ? 1 : -1;
  const parts: THREE.BufferGeometry[] = [];
  // palm / back of hand
  const palm = new THREE.CapsuleGeometry(0.02, 0.05, 6, 14); palm.scale(0.85, 1, 1.25); palm.translate(sx * 0.02, 0.004, -0.004); parts.push(palm);
  // four fingers curled round the grip, little finger lowest
  for (let f = 0; f < 4; f++) {
    const r = 0.0098 - f * 0.0007;
    const tor = new THREE.TorusGeometry(0.0128 + r, r, 8, 18, Math.PI * 1.25);
    tor.rotateX(Math.PI / 2);
    tor.rotateY(lead ? Math.PI * 0.35 : -Math.PI * 1.6);
    tor.translate(0, 0.026 - f * 0.0185, 0);
    parts.push(tor);
  }
  // thumb along the shaft
  const th = new THREE.CapsuleGeometry(0.0095, 0.03, 4, 10); th.translate(sx * -0.004, -0.012, 0.019); th.rotateZ(sx * 0.15); parts.push(th);
  const hand = mergeGeos(parts);
  const cuff = new THREE.CylinderGeometry(0.03, 0.028, 0.03, 18, 1, true); cuff.scale(1, 1, 0.8); cuff.translate(sx * 0.012, 0.045, -0.004);
  let tab: THREE.BufferGeometry | null = null;
  if (lead) { tab = new THREE.BoxGeometry(0.006, 0.028, 0.03); tab.translate(0.04, 0.032, -0.004); }
  return { hand, cuff, tab };
}
function mergeGeos(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  let off = 0;
  for (const g0 of gs) {
    const g = g0.index ? g0 : g0;
    const p = g.attributes.position!, n = g.attributes.normal!;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + off); else for (let i = 0; i < p.count; i++) idx.push(i + off);
    off += p.count; g0.dispose();
  }
  const m = new THREE.BufferGeometry(); m.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); m.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); m.setIndex(idx);
  return m;
}

/** White 6-panel cap: crown, seams, button, sweatband and a curved visor (head-local). */
export function buildCapGeometries(): { crown: THREE.BufferGeometry; seams: THREE.BufferGeometry; visor: THREE.BufferGeometry; button: THREE.BufferGeometry } {
  const sx = 0.92, sy = 0.82, sz = 1.03, R = 0.108, y0 = 0.046;
  const crown = new THREE.SphereGeometry(R, 48, 18, 0, Math.PI * 2, 0, Math.PI * 0.52);
  crown.scale(sx, sy, sz); crown.translate(0, y0, -0.004);
  const seamParts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * Math.PI * 2 + Math.PI / 6;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) { const ph = 0.04 + i / 12 * (Math.PI * 0.5 - 0.06); pts.push(V(Math.sin(ph) * Math.cos(a) * R * sx * 1.006, Math.cos(ph) * R * sy * 1.006 + y0, Math.sin(ph) * Math.sin(a) * R * sz * 1.006 - 0.004)); }
    seamParts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.0011, 4, false));
  }
  const seams = mergeGeos(seamParts);
  const sh = new THREE.Shape();
  sh.moveTo(-0.088, 0); sh.absellipse(0, 0, 0.088, 0.072, Math.PI, 0, true, 0); sh.lineTo(-0.088, 0);
  const visor = new THREE.ExtrudeGeometry(sh, { depth: 0.003, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 2, curveSegments: 32 });
  visor.rotateX(-Math.PI / 2); // shape +y -> -z ... flip to point forward
  visor.rotateY(Math.PI);
  const vp = visor.attributes.position!;
  for (let i = 0; i < vp.count; i++) { const x = vp.getX(i), z = vp.getZ(i); vp.setY(i, vp.getY(i) - x * x * 2.3 - z * 0.12); }
  visor.computeVertexNormals();
  visor.translate(0, y0 + 0.002, 0.072);
  const button = new THREE.SphereGeometry(0.0085, 10, 6); button.scale(1, 0.6, 1); button.translate(0, y0 + R * sy, -0.004);
  return { crown, seams, visor, button };
}

/** Black Wayfarers (head-local): trapezoid frames, glossy lenses, bridge, temples. */
export function buildGlassesGeometries(): { frame: THREE.BufferGeometry; lenses: THREE.BufferGeometry } {
  const lensShape = (inset: number) => {
    const s = new THREE.Shape();
    const tw = 0.026 - inset, bw = 0.021 - inset, ht = 0.014 - inset, hb = -0.014 + inset;
    s.moveTo(-tw, ht); s.lineTo(tw, ht); s.quadraticCurveTo(tw + 0.001, hb * 0.2, bw, hb); s.quadraticCurveTo(0, hb - 0.004, -bw + 0.004, hb); s.quadraticCurveTo(-tw - 0.002, hb * 0.2, -tw, ht);
    return s;
  };
  const frames: THREE.BufferGeometry[] = [], lenses: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const outer = lensShape(-0.0035); outer.holes.push(lensShape(0.0) as unknown as THREE.Path);
    const f = new THREE.ExtrudeGeometry(outer, { depth: 0.005, bevelEnabled: false, curveSegments: 10 });
    f.translate(0, 0, -0.0025); f.rotateY(sx * 0.16); f.translate(sx * 0.032, 0.02, 0.1);
    frames.push(f);
    const l = new THREE.ShapeGeometry(lensShape(0.0), 10); l.rotateY(sx * 0.16); l.translate(sx * 0.032, 0.02, 0.1); lenses.push(l);
    const temple = new THREE.BoxGeometry(0.004, 0.006, 0.1); temple.translate(sx * 0.081, 0.026, 0.045); frames.push(temple);
  }
  const bridge = new THREE.BoxGeometry(0.014, 0.005, 0.005); bridge.translate(0, 0.026, 0.104); frames.push(bridge);
  // frame top bar (the thick Wayfarer brow)
  const brow = new THREE.BoxGeometry(0.122, 0.006, 0.006); brow.translate(0, 0.033, 0.1); frames.push(brow);
  return { frame: mergeGeos(frames.map((g) => g.toNonIndexed())), lenses: mergeGeos(lenses) };
}

/** Procedural fabric normal map (browser only): pique knit, twill, leather or skin pores. */
export function fabricNormal(kind: "pique" | "twill" | "leather" | "skin" | "cap", size = 128): THREE.DataTexture | null {
  const n = size, hgt = new Float32Array(n * n);
  let seed = kind.length * 7919;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let h = 0;
    if (kind === "pique") h = Math.sin(x / n * Math.PI * 2 * 32) * Math.sin(y / n * Math.PI * 2 * 32) * 0.6 + (Math.sin((x + y * 0.5) / n * Math.PI * 2 * 64) > 0.6 ? 0.4 : 0);
    else if (kind === "twill") h = Math.sin((x + y) / n * Math.PI * 2 * 40) * 0.8;
    else if (kind === "cap") h = Math.sin((x - y) / n * Math.PI * 2 * 48) * 0.5;
    h += (rnd() - 0.5) * (kind === "skin" ? 0.8 : kind === "leather" ? 0.6 : 0.25);
    hgt[y * n + x] = h;
  }
  const data = new Uint8Array(n * n * 4), str = kind === "skin" ? 0.6 : kind === "leather" ? 0.9 : 1.6;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const hx = hgt[y * n + ((x + 1) % n)]! - hgt[y * n + ((x + n - 1) % n)]!, hy = hgt[((y + 1) % n) * n + x]! - hgt[((y + n - 1) % n) * n + x]!;
    const v = V(-hx * str, -hy * str, 1).normalize();
    const o = (y * n + x) * 4; data[o] = (v.x * 0.5 + 0.5) * 255; data[o + 1] = (v.y * 0.5 + 0.5) * 255; data[o + 2] = (v.z * 0.5 + 0.5) * 255; data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}
