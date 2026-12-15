// Elk grazing: the source rig's neck is baked into the (rigid) body mesh and the head hangs off one pivot, so tipping the head alone only
// nods it. This bends the neck of the body mesh around a base joint (weight ramps up along the neck, so no seam) and carries the head
// node with it, which lets the muzzle reach the grass. Pure geometry: used by the model and by the muzzle-height test.
import * as THREE from "three";

/** neck base joint and head pivot, in the model's own frame (metres, +Y up, +Z forward) */
export const ELK_NECK = { base: [0, 1.3, 0.3] as const, head: [0, 1.9412369, 0.8823804] as const, maxPitch: 1.42 };
/** the muzzle tip in the head node's frame (measured on the loaded model: the nose mesh sits 0.22 m below and 0.44 m ahead of the head pivot) */
export const ELK_MUZZLE_LOCAL = [0, -0.25, 0.44] as const;

/** weight of the neck bend at a point (0 on the body, 1 from the head pivot up) */
export function neckWeight(y: number, z: number, n = ELK_NECK): number {
  const dy = n.head[1] - n.base[1], dz = n.head[2] - n.base[2], len = Math.hypot(dy, dz);
  const t = ((y - n.base[1]) * dy + (z - n.base[2]) * dz) / (len * len);
  const u = Math.min(1, Math.max(0, (t - 0.12) / 0.75));
  return u * u * (3 - 2 * u);
}
/** where the head pivot and the muzzle end up (model frame) when the neck is pitched down by theta */
export function grazePose(theta: number, n = ELK_NECK): { head: [number, number]; muzzle: [number, number] } {
  const c = Math.cos(theta), s = Math.sin(theta);
  const rot = (y: number, z: number): [number, number] => [y * c - z * s, y * s + z * c];
  const by = n.base[1], bz = n.base[2];
  const h = rot(n.head[1] - by, n.head[2] - bz);
  // head frame is the pitched frame: muzzle = head pivot + R * local (y, z)
  const m = rot(ELK_MUZZLE_LOCAL[1], ELK_MUZZLE_LOCAL[2]);
  return { head: [by + h[0], bz + h[1]], muzzle: [by + h[0] + m[0], bz + h[1] + m[1]] };
}

export class NeckBend {
  private readonly parts: { geo: THREE.BufferGeometry; rest: Float32Array; restN: Float32Array; w: Float32Array; idx: Uint32Array }[] = [];
  private readonly head: THREE.Object3D;
  private readonly head0: THREE.Vector3;
  private last = NaN;
  constructor(root: THREE.Object3D, head: THREE.Object3D) {
    this.head = head; this.head0 = head.position.clone();
    root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4();
    const bodyRoot = root.getObjectByName("Bull_Elk") ?? root; rootInv.copy(bodyRoot.matrixWorld).invert();
    const meshes: THREE.Mesh[] = [];
    bodyRoot.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      for (let p: THREE.Object3D | null = o; p && p !== bodyRoot; p = p.parent) if (/^(Head|Tail|Leg_|Shin_)/.test(p.name)) return;
      meshes.push(m);
    });
    for (const m of meshes) {
      const g = m.geometry.clone(); const pos = g.getAttribute("position"), nor = g.getAttribute("normal");
      const mat = new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld); // mesh space -> body frame
      const nm = new THREE.Matrix3().getNormalMatrix(mat);
      const n = pos.count, P = new Float32Array(n * 3), N = new Float32Array(n * 3), v = new THREE.Vector3();
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(mat); P.set([v.x, v.y, v.z], i * 3); if (nor) { v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); N.set([v.x, v.y, v.z], i * 3); } }
      const w = new Float32Array(n), idx: number[] = [];
      for (let i = 0; i < n; i++) { w[i] = neckWeight(P[i * 3 + 1]!, P[i * 3 + 2]!); if (w[i]! > 0) idx.push(i); }
      g.setAttribute("position", new THREE.BufferAttribute(P.slice(), 3)); if (nor) g.setAttribute("normal", new THREE.BufferAttribute(N.slice(), 3));
      m.geometry = g; m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.set(1, 1, 1); m.updateMatrix();
      if (bodyRoot !== m.parent) { bodyRoot.add(m); } // the vertices are in the body frame now
      m.frustumCulled = false;
      this.parts.push({ geo: g, rest: P, restN: N, w, idx: Uint32Array.from(idx) });
    }
  }
  /** theta: 0 head up .. ELK_NECK.maxPitch (muzzle in the grass). Call after the animation mixer, every frame. */
  apply(theta: number): void {
    const [bx, by, bz] = [ELK_NECK.base[0], ELK_NECK.base[1], ELK_NECK.base[2]];
    if (!(Math.abs(theta - this.last) <= 1e-4)) {
      this.last = theta;
      for (const p of this.parts) {
        const pos = p.geo.getAttribute("position") as THREE.BufferAttribute, nor = p.geo.getAttribute("normal") as THREE.BufferAttribute | undefined;
        for (const i of p.idx) {
          const a = theta * p.w[i]!, c = Math.cos(a), s = Math.sin(a), k = i * 3;
          const y = p.rest[k + 1]! - by, z = p.rest[k + 2]! - bz;
          pos.setXYZ(i, p.rest[k]!, by + y * c - z * s, bz + y * s + z * c);
          if (nor) { const ny = p.restN[k + 1]!, nz = p.restN[k + 2]!; nor.setXYZ(i, p.restN[k]!, ny * c - nz * s, ny * s + nz * c); }
        }
        pos.needsUpdate = true; if (nor) nor.needsUpdate = true;
        p.geo.computeBoundingSphere();
      }
    }
    const c = Math.cos(theta), s = Math.sin(theta), y = this.head0.y - by, z = this.head0.z - bz;
    this.head.position.set(this.head0.x + bx * 0, by + y * c - z * s, bz + y * s + z * c);
    this.head.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), theta));
  }
}
