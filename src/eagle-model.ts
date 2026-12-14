// Procedural bald eagle (three.js): ~2 m wingspan, dark brown body and wings with slotted primary "fingers", white head and fanned
// white tail, hooked yellow beak, yellow feet. Feathers are drawn once into small canvas textures (shared by both birds).
// Pose comes from src/eagles.ts (EagleState): flapping / gliding wings, landing flare, folded wings + talons on the perch.
import * as THREE from "three";
import type { EagleState } from "./eagles";

function rng(seed: number): () => number { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

interface EagleMats { wing: THREE.MeshStandardMaterial; prim: THREE.MeshStandardMaterial; body: THREE.MeshStandardMaterial; white: THREE.MeshStandardMaterial; tail: THREE.MeshStandardMaterial; yellow: THREE.MeshStandardMaterial; eye: THREE.MeshStandardMaterial; claw: THREE.MeshStandardMaterial }

/** one feather drawn into a canvas: rachis, vanes with barb lines, darker tip; alpha outside the vane */
function drawFeather(x: CanvasRenderingContext2D, cx: number, y0: number, w: number, h: number, base: [number, number, number], r: () => number, tipDark = 0.75): void {
  const g = x.createLinearGradient(0, y0, 0, y0 + h);
  const c = (k: number) => "rgb(" + Math.round(base[0] * k) + "," + Math.round(base[1] * k) + "," + Math.round(base[2] * k) + ")";
  g.addColorStop(0, c(1.05)); g.addColorStop(0.7, c(0.92)); g.addColorStop(1, c(tipDark));
  x.fillStyle = g;
  x.beginPath();
  x.moveTo(cx, y0);
  x.bezierCurveTo(cx + w * 0.62, y0 + h * 0.1, cx + w * 0.55, y0 + h * 0.8, cx + w * 0.08, y0 + h);
  x.lineTo(cx - w * 0.08, y0 + h);
  x.bezierCurveTo(cx - w * 0.5, y0 + h * 0.85, cx - w * 0.6, y0 + h * 0.1, cx, y0);
  x.fill();
  x.save(); x.clip();
  x.strokeStyle = "rgba(0,0,0,0.16)"; x.lineWidth = 1;
  for (let i = 0; i < h; i += 2.2) { const yy = y0 + i; x.beginPath(); x.moveTo(cx, yy); x.lineTo(cx + w * 0.6, yy + w * 0.35); x.moveTo(cx, yy); x.lineTo(cx - w * 0.6, yy + w * 0.35); x.stroke(); }
  x.strokeStyle = "rgba(255,255,255,0.08)"; for (let i = 0; i < 6; i++) { const yy = y0 + r() * h; x.beginPath(); x.moveTo(cx, yy); x.lineTo(cx + (r() - 0.5) * w, yy + w * 0.3); x.stroke(); }
  x.restore();
  x.strokeStyle = "rgba(235,225,205,0.35)"; x.lineWidth = 1.2; x.beginPath(); x.moveTo(cx, y0 + 1); x.lineTo(cx, y0 + h - 2); x.stroke();
}

function tex(cv: HTMLCanvasElement): THREE.CanvasTexture { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }

/** wing (arm) texture: u = span (0 shoulder .. 1 wrist), v = chord (0 leading edge .. 1 trailing edge): coverts in rows, long secondaries behind */
function wingTexture(white = false): THREE.CanvasTexture {
  const cv = document.createElement("canvas"); cv.width = 512; cv.height = 256;
  const x = cv.getContext("2d")!, r = rng(white ? 7 : 3);
  const brown: [number, number, number] = white ? [236, 232, 222] : [62, 42, 26];
  x.clearRect(0, 0, 512, 256);
  // secondaries (trailing half): long feathers, tips form the saw-tooth trailing edge
  for (let i = 0; i < 15; i++) { const cx = 10 + i * 34 + r() * 4; drawFeather(x, cx, 70 + r() * 6, 42, 180 - r() * 12, [brown[0] * 0.85, brown[1] * 0.85, brown[2] * 0.85], r, 0.6); }
  // greater / median / lesser coverts, overlapping rows toward the leading edge
  for (const [y, h, n, k] of [[38, 92, 18, 1.0], [16, 62, 22, 1.08], [0, 40, 28, 1.15]] as const) for (let i = 0; i < n; i++) drawFeather(x, (i + 0.5) * (512 / n) + (r() - 0.5) * 6, y, 512 / n * 1.5, h, [brown[0] * k, brown[1] * k, brown[2] * k], r, 0.8);
  // golden-brown leading edge wash (the "shoulder" of an adult bald eagle is a touch warmer)
  const g = x.createLinearGradient(0, 0, 0, 40); g.addColorStop(0, "rgba(120,86,48,0.35)"); g.addColorStop(1, "rgba(120,86,48,0)");
  x.globalCompositeOperation = "source-atop"; x.fillStyle = g; x.fillRect(0, 0, 512, 40); x.globalCompositeOperation = "source-over";
  return tex(cv);
}
/** a single long primary / tail feather, filling the canvas lengthwise (v = 0 base .. 1 tip) */
function featherTexture(white: boolean): THREE.CanvasTexture {
  const cv = document.createElement("canvas"); cv.width = 64; cv.height = 256;
  const x = cv.getContext("2d")!, r = rng(white ? 11 : 5);
  drawFeather(x, 32, 0, 60, 256, white ? [240, 236, 228] : [44, 30, 20], r, white ? 0.9 : 0.55);
  return tex(cv);
}
/** body / head: soft feather scallops for the base colour */
function plumageTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 256;
  const x = cv.getContext("2d")!, r = rng(9);
  x.fillStyle = "#ffffff"; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const px = r() * 256, py = r() * 256, s = 5 + r() * 7;
    x.fillStyle = "rgba(0,0,0," + (0.05 + r() * 0.08) + ")";
    x.beginPath(); x.ellipse(px, py, s * 0.6, s, 0, 0, Math.PI); x.fill();
  }
  const t = tex(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** per bird (the hole's dispose pass frees them with the rest of the hole) */
function materials(): EagleMats {
  const plum = plumageTexture();
  const mats: EagleMats = {
    wing: new THREE.MeshStandardMaterial({ map: wingTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 }),
    prim: new THREE.MeshStandardMaterial({ map: featherTexture(false), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.8, metalness: 0 }),
    body: new THREE.MeshStandardMaterial({ map: plum, vertexColors: true, roughness: 0.9, metalness: 0 }),
    white: new THREE.MeshStandardMaterial({ map: plum, color: "#f3f0e8", roughness: 0.85, metalness: 0 }),
    tail: new THREE.MeshStandardMaterial({ map: featherTexture(true), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 }),
    yellow: new THREE.MeshStandardMaterial({ color: "#e8b42a", roughness: 0.45, metalness: 0 }),
    eye: new THREE.MeshStandardMaterial({ color: "#d9b84a", roughness: 0.15, metalness: 0 }),
    claw: new THREE.MeshStandardMaterial({ color: "#1d1a17", roughness: 0.35, metalness: 0 }),
  };
  return mats;
}

/** lathe around +X: profile [x, radius]; the body is deeper than it is wide */
function latheX(profile: [number, number][], seg = 18, zScale = 0.86): THREE.BufferGeometry {
  const pts = profile.map(([x, r]) => new THREE.Vector2(Math.max(0.0001, r), x));
  const g = new THREE.LatheGeometry(pts, seg);
  g.rotateZ(-Math.PI / 2); // lathe axis (+Y) -> +X
  g.scale(1, 1, zScale);
  return g;
}

/** a wing panel: span along +Z (0..len), chord along -X from the leading edge; gentle camber; uv u = span, v = chord */
function wingPanel(len: number, chord0: number, chord1: number, sweep: number, nu = 10, nv = 6): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = i / nu, v = j / nv, ch = chord0 + (chord1 - chord0) * u;
    const lead = -sweep * u;
    pos.push(lead - v * ch, Math.sin(v * Math.PI) * 0.018 * (1 - u * 0.4), u * len);
    uv.push(u, 1 - v);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** one feather quad: base at the origin, length along dir (in the XZ plane, angle a from +Z toward -X), slight upward curl */
function featherQuad(len: number, w: number, a: number, curl: number, origin: THREE.Vector3): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, len, 1, 4); // along +Y
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) + len / 2, t = y / len; p.setXYZ(i, p.getX(i) * (1 - t * 0.35), t * t * curl, y); }
  // uv v: 0 base -> 1 tip (canvas draws the base at the top: flip)
  const uv = g.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  g.rotateY(-a);
  g.translate(origin.x, origin.y, origin.z);
  g.computeVertexNormals();
  return g;
}
function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  // tiny local merge (all have position / normal / uv, all indexed)
  let nv = 0, ni = 0; for (const g of list) { nv += g.attributes.position!.count; ni += g.index!.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const g of list) {
    pos.set(g.attributes.position!.array as Float32Array, ov * 3); nor.set(g.attributes.normal!.array as Float32Array, ov * 3); uv.set(g.attributes.uv!.array as Float32Array, ov * 2);
    const ix = g.index!.array; for (let k = 0; k < ix.length; k++) idx[oi + k] = ix[k]! + ov;
    ov += g.attributes.position!.count; oi += ix.length; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3)); out.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); out.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

interface Wing { shoulder: THREE.Group; wrist: THREE.Group; side: 1 | -1; prims: THREE.Mesh }

export class EagleModel {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private wings: Wing[] = [];
  private tail = new THREE.Group();
  private legs = new THREE.Group();
  private folded = new THREE.Group();
  private head = new THREE.Group();
  private mats: EagleMats;
  private seed: number;
  constructor(seed = 1) {
    this.seed = seed;
    const m = this.mats = materials();
    this.root.rotation.order = "YZX";
    this.root.add(this.body);
    // torso: dark brown, blending to white at the neck (vertex colours over the scalloped plumage map)
    const torso = latheX([[-0.30, 0.0], [-0.27, 0.05], [-0.18, 0.085], [-0.05, 0.11], [0.06, 0.115], [0.15, 0.095], [0.22, 0.068], [0.27, 0.058], [0.3, 0.05]], 20);
    const tp = torso.attributes.position as THREE.BufferAttribute, col = new Float32Array(tp.count * 3), rr = rng(seed * 13 + 1);
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i), ang = Math.atan2(tp.getZ(i), tp.getY(i));
      const edge = 0.175 + Math.sin(ang * 7 + seed) * 0.012 + (rr() - 0.5) * 0.01; // ragged white collar
      const w = THREE.MathUtils.smoothstep(x, edge - 0.012, edge + 0.012);
      const br = [0.2, 0.135, 0.085], wh = [0.93, 0.92, 0.88];
      for (let k = 0; k < 3; k++) col[i * 3 + k] = br[k]! + (wh[k]! - br[k]!) * w;
    }
    torso.setAttribute("color", new THREE.BufferAttribute(col, 3));
    this.addMesh(this.body, torso, m.body);
    // head: white, a heavy brow, hooked yellow beak with the cere, pale yellow eyes
    this.head.position.set(0.31, 0.03, 0);
    this.body.add(this.head);
    const skull = new THREE.SphereGeometry(0.068, 20, 14); skull.scale(1.3, 0.95, 0.88);
    this.addMesh(this.head, skull, m.white);
    const brow = new THREE.SphereGeometry(0.03, 10, 8); brow.scale(1.5, 0.55, 2.6); brow.translate(0.035, 0.035, 0);
    this.addMesh(this.head, brow, m.white);
    const beak = latheX([[0, 0.032], [0.03, 0.028], [0.06, 0.02], [0.085, 0.012], [0.1, 0.004]], 12, 0.72);
    const bp = beak.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < bp.count; i++) { const x = bp.getX(i), t = x / 0.1; bp.setY(i, bp.getY(i) - t * t * t * 0.045 + (bp.getY(i) > 0 ? t * 0.004 : 0)); }
    beak.computeVertexNormals(); beak.translate(0.07, -0.012, 0);
    this.addMesh(this.head, beak, m.yellow);
    for (const s of [1, -1]) {
      const eye = new THREE.SphereGeometry(0.0115, 10, 8); eye.translate(0.05, 0.016, 0.046 * s); this.addMesh(this.head, eye, m.eye);
      const pupil = new THREE.SphereGeometry(0.006, 8, 6); pupil.translate(0.054, 0.017, 0.055 * s); this.addMesh(this.head, pupil, m.claw);
    }
    // tail: 12 white feathers fanned behind the body; spread grows with the flare (scale z)
    this.tail.position.set(-0.27, 0.0, 0);
    this.body.add(this.tail);
    const tf: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) { const a = Math.PI / 2 + (i / 11 - 0.5) * 0.85; tf.push(featherQuad(0.3 - Math.abs(i / 11 - 0.5) * 0.06, 0.075, a, -0.015, new THREE.Vector3(0, 0.003 * (i % 2), (i / 11 - 0.5) * 0.06))); }
    this.addMesh(this.tail, merge(tf), m.tail);
    // wings: shoulder -> arm (coverts + secondaries) -> wrist -> hand (inner primaries panel + 7 slotted fingers)
    for (const side of [1, -1] as const) {
      const shoulder = new THREE.Group(); shoulder.position.set(0.09, 0.055, 0.06 * side); this.body.add(shoulder);
      const arm = wingPanel(0.42, 0.36, 0.33, 0.03);
      if (side < 0) { arm.scale(1, 1, -1); this.flip(arm); }
      this.addMesh(shoulder, arm, m.wing);
      const wrist = new THREE.Group(); wrist.position.set(-0.03, 0, 0.42 * side); shoulder.add(wrist);
      const hand = wingPanel(0.2, 0.33, 0.27, 0.06, 6, 5);
      if (side < 0) { hand.scale(1, 1, -1); this.flip(hand); }
      this.addMesh(wrist, hand, m.wing);
      const pf: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 7; k++) { // the "fingers": longest in the middle, fanned and separated, curling up at the tips
        const t = k / 6, len = 0.36 + Math.sin(t * Math.PI) * 0.1 - t * 0.04, a = -0.15 + t * 1.05;
        const o = new THREE.Vector3(-0.06 - 0.21 * t, 0.002 * k, 0.17 - t * 0.02);
        const g = featherQuad(len, 0.07 - t * 0.012, a, 0.045, o);
        if (side < 0) { g.scale(1, 1, -1); this.flip(g); }
        pf.push(g);
      }
      const prims = this.addMesh(wrist, merge(pf), m.prim);
      this.wings.push({ shoulder, wrist, side, prims });
    }
    // folded wings on the perch: long dark shapes down the flanks, primaries crossing over the tail
    for (const s of [1, -1]) {
      const f = latheX(([[-0.5, 0.0], [-0.42, 0.03], [-0.2, 0.06], [0.0, 0.05], [0.02, 0.0]] as [number, number][]).map(([x, r]) => [x + 0.15, r] as [number, number]), 12, 0.35);
      f.translate(0, 0.035, 0.085 * s);
      this.addMesh(this.folded, f, m.body, [0.2, 0.135, 0.085]);
    }
    this.body.add(this.folded);
    // legs + feet: yellow scaled tarsi, three forward toes and one back, black talons
    this.legs.position.set(-0.02, -0.07, 0);
    this.body.add(this.legs);
    for (const s of [1, -1]) {
      const tar = new THREE.CylinderGeometry(0.014, 0.016, 0.1, 8); tar.translate(0, -0.05, 0.045 * s); this.addMesh(this.legs, tar, m.yellow);
      const thigh = new THREE.SphereGeometry(0.045, 10, 8); thigh.scale(1.2, 1, 0.8); thigh.translate(0, 0.0, 0.045 * s); this.addMesh(this.legs, thigh, m.body, [0.2, 0.135, 0.085]);
      for (let k = 0; k < 4; k++) {
        const a = k < 3 ? (k - 1) * 0.45 : Math.PI;
        const toe = new THREE.CylinderGeometry(0.008, 0.011, 0.05, 6); toe.rotateZ(Math.PI / 2); toe.translate(0.025, 0, 0); toe.rotateY(a); toe.translate(0, -0.1, 0.045 * s); this.addMesh(this.legs, toe, m.yellow);
        const claw = new THREE.ConeGeometry(0.006, 0.025, 6); claw.rotateZ(-Math.PI / 2 - 0.6); claw.translate(0.055, -0.006, 0); claw.rotateY(a); claw.translate(0, -0.1, 0.045 * s); this.addMesh(this.legs, claw, m.claw);
      }
    }
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = false; } });
  }
  private addMesh(parent: THREE.Object3D, g: THREE.BufferGeometry, mat: THREE.Material, rgb?: [number, number, number]): THREE.Mesh {
    if (mat === this.mats.body && !g.attributes.color) {
      const n = g.attributes.position!.count, c = new Float32Array(n * 3), [r, gg, b] = rgb ?? [0.2, 0.135, 0.085];
      for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gg; c[i * 3 + 2] = b; }
      g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    }
    const mesh = new THREE.Mesh(g, mat); parent.add(mesh); return mesh;
  }
  /** mirrored geometry: flip the winding so the lit side stays the outside */
  private flip(g: THREE.BufferGeometry): void {
    const ix = g.index!; for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i + 1); ix.setX(i + 1, ix.getX(i + 2)); ix.setX(i + 2, a); }
    g.computeVertexNormals();
  }
  /** apply one EagleState (world pose + wing / tail / leg pose) */
  apply(s: EagleState, time: number): void {
    this.root.position.set(s.pos.x, s.pos.y, s.pos.z);
    this.root.rotation.set(s.bank, -s.yaw, s.pitch);
    const fold = s.fold, open = 1 - fold;
    const flap = Math.sin(s.flapPhase) * s.flapAmp, lagF = Math.sin(s.flapPhase - 0.9) * s.flapAmp;
    for (const w of this.wings) {
      const sd = w.side;
      // dihedral (a soaring eagle holds its wings nearly flat, tips slightly up) + the beat; sweep forward into the flare
      w.shoulder.visible = open > 0.02;
      w.shoulder.rotation.order = "YXZ";
      w.shoulder.rotation.x = sd * (-(0.07 + flap * 0.85) * open - fold * 0.3);
      w.shoulder.rotation.y = sd * (s.flare * 0.38 - fold * 1.3 - Math.max(0, -Math.cos(s.flapPhase)) * s.flapAmp * 0.12);
      w.shoulder.rotation.z = s.flare * 0.35;
      w.shoulder.scale.setScalar(0.35 + 0.65 * open);
      // the hand trails the beat (and tucks in on the upstroke); fingers curl up in a glide under load
      w.wrist.rotation.order = "YXZ";
      w.wrist.rotation.x = sd * (-lagF * 0.45 - 0.05 * open);
      w.wrist.rotation.y = sd * (-Math.max(0, Math.sin(s.flapPhase + 1.4)) * s.flapAmp * 0.35 - fold * 2.2);
    }
    this.folded.visible = fold > 0.5;
    this.tail.scale.set(1, 1, 1 + s.flare * 0.7 - fold * 0.35);
    this.tail.rotation.z = -s.flare * 0.35 + Math.sin(time * 0.7 + this.seed) * 0.03;
    // talons: tucked under the tail in flight, reaching forward in the flare, gripping on the perch
    this.legs.rotation.z = -1.35 * (1 - s.legs) + s.flare * 0.5;
    this.legs.position.y = -0.07 - s.legs * 0.04;
    this.legs.visible = s.legs > 0.04 || s.mode !== "soar";
    // the head stays level in a bank, and looks about on the perch
    this.head.rotation.x = -s.bank * 0.6;
    this.head.rotation.y = s.mode === "perch" ? Math.sin(time * 0.31 + this.seed * 2) * 0.6 : 0;
    this.head.rotation.z = -s.pitch * 0.5;
  }
  dispose(): void {
    this.root.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) me.geometry.dispose(); });
    for (const m of Object.values(this.mats)) { for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose(); m.dispose(); }
  }
}
