// Mini-Camp 3D layer: glowing draped target rings, tiered range zones, brass gates, smashable wooden target boards,
// light beacons and particle bursts. Everything lives in one group that is fully disposed (geometry, materials,
// canvas textures) when a drill changes or Mini-Camp closes.
import * as THREE from "three";
import type { Panel } from "./engine";

type HeightFn = (x: number, z: number) => number;
interface Burst { pts: THREE.Points; vel: Float32Array; life: number; max: number; grav: number }
interface Board { id: number; panel: Panel; group: THREE.Group; smashed: boolean; base: number }
interface RingSet { meshes: THREE.Mesh[]; mats: THREE.MeshBasicMaterial[]; baseOp: number[]; flash: number }

const FONT = "Cinzel, 'Times New Roman', serif";

export class MiniCampLayer {
  readonly group = new THREE.Group();
  private scene: THREE.Scene;
  private textures = new Set<THREE.Texture>();
  private bursts: Burst[] = [];
  private boards: Board[] = [];
  private ringSets: RingSet[] = [];
  private beacons: THREE.Mesh[] = [];
  private gates: THREE.Group[] = [];
  private spark: THREE.Texture | null = null;
  private t = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group.name = "minicamp";
    this.group.renderOrder = 3;
    scene.add(this.group);
  }

  private trackTex<T extends THREE.Texture>(t: T): T { this.textures.add(t); return t; }

  /** flat annulus draped on the terrain (inner radius 0 = disc) */
  private drapedRing(h: HeightFn, cx: number, cz: number, r0: number, r1: number, lift: number, seg = 128): THREE.BufferGeometry {
    const rings = r0 <= 0 ? Math.max(2, Math.ceil(r1 / 1.2)) : Math.max(1, Math.ceil((r1 - r0) / 1.5));
    const pos: number[] = [], idx: number[] = [];
    for (let j = 0; j <= rings; j++) {
      const r = r0 + ((r1 - r0) * j) / rings;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        pos.push(x, h(x, z) + lift, z);
      }
    }
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + seg + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    return g;
  }

  private glowMat(color: string, opacity: number, additive = false): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  }

  /** text sprite on a soft dark-pine plate with brass edge */
  label(text: string, sub: string, p: { x: number; y: number; z: number }, width: number, accent = "#e3b55b"): THREE.Sprite {
    const c = document.createElement("canvas");
    c.width = 512; c.height = sub ? 232 : 168;
    const g = c.getContext("2d")!;
    const r = 34, w = c.width, hh = c.height;
    g.beginPath(); g.roundRect(6, 6, w - 12, hh - 12, r);
    const grd = g.createLinearGradient(0, 0, 0, hh); grd.addColorStop(0, "rgba(22,40,30,0.92)"); grd.addColorStop(1, "rgba(10,22,16,0.92)");
    g.fillStyle = grd; g.fill();
    g.lineWidth = 6; g.strokeStyle = accent; g.stroke();
    g.fillStyle = "#f6ead0"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = "700 " + (sub ? 86 : 92) + "px " + FONT;
    g.fillText(text, w / 2, sub ? 92 : hh / 2 + 4);
    if (sub) { g.font = "500 44px " + FONT; g.fillStyle = accent; g.fillText(sub, w / 2, 172); }
    const tex = this.trackTex(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, toneMapped: false, transparent: true }));
    s.scale.set(width, (width * c.height) / c.width, 1);
    s.position.set(p.x, p.y, p.z);
    s.renderOrder = 6;
    this.group.add(s);
    return s;
  }

  /** tall soft light column marking a target from far away */
  beacon(p: { x: number; y: number; z: number }, color: string, height = 30, radius = 0.6): THREE.Mesh {
    const c = document.createElement("canvas"); c.width = 4; c.height = 128;
    const g = c.getContext("2d")!;
    const grd = g.createLinearGradient(0, 0, 0, 128); grd.addColorStop(0, "rgba(255,255,255,0)"); grd.addColorStop(0.7, "rgba(255,255,255,0.35)"); grd.addColorStop(1, "rgba(255,255,255,0.9)");
    g.fillStyle = grd; g.fillRect(0, 0, 4, 128);
    const tex = this.trackTex(new THREE.CanvasTexture(c));
    const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 24, 1, true),
      new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(color), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }));
    m.position.set(p.x, p.y + height / 2, p.z);
    m.renderOrder = 4;
    this.group.add(m); this.beacons.push(m);
    return m;
  }

  /** concentric glowing rings around a centre; returns the ring-set index */
  rings(h: HeightFn, c: { x: number; z: number }, radii: number[], colors: string[], opts: { width?: number; fill?: boolean; labels?: string[]; labelW?: number } = {}): number {
    const set: RingSet = { meshes: [], mats: [], baseOp: [], flash: 0 };
    const add = (geo: THREE.BufferGeometry, mat: THREE.MeshBasicMaterial, op: number) => {
      const m = new THREE.Mesh(geo, mat); m.renderOrder = 3; m.frustumCulled = false;
      this.group.add(m); set.meshes.push(m); set.mats.push(mat); set.baseOp.push(op);
    };
    radii.forEach((r, i) => {
      const w = (opts.width ?? 0.14) * Math.max(1, r / 4);
      const col = colors[i % colors.length]!;
      // soft halo, then the crisp bright line
      add(this.drapedRing(h, c.x, c.z, Math.max(0, r - w * 3), r + w * 2, 0.035), this.glowMat(col, 0.22, true), 0.22);
      add(this.drapedRing(h, c.x, c.z, r - w, r, 0.045), this.glowMat(col, 0.95), 0.95);
      if (opts.labels?.[i]) this.label(opts.labels[i]!, "", { x: c.x + r * 0.7071, y: h(c.x + r * 0.7071, c.z + r * 0.7071) + 0.55 + r * 0.04, z: c.z + r * 0.7071 }, opts.labelW ?? Math.max(0.9, r * 0.32), col);
    });
    if (opts.fill) add(this.drapedRing(h, c.x, c.z, 0, radii[0]! * 0.96, 0.03), this.glowMat(colors[0]!, 0.18), 0.18);
    this.ringSets.push(set);
    return this.ringSets.length - 1;
  }
  flashRings(i: number): void { const s = this.ringSets[i]; if (s) s.flash = 1; }

  /** floating brass-and-copper gate frame; ball must fly through the opening */
  gate(p: Panel, text = "GATE +150"): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color("#b8742f"), metalness: 0.85, roughness: 0.3, emissive: new THREE.Color("#ff9a3c"), emissiveIntensity: 0.55 });
    const tube = 0.28;
    const post = new THREE.CylinderGeometry(tube, tube, p.halfH * 2 + tube * 2, 14);
    const bar = new THREE.CylinderGeometry(tube, tube, p.halfW * 2 + tube * 2, 14);
    for (const sx of [-1, 1]) { const m = new THREE.Mesh(post, mat); m.position.set(sx * p.halfW, 0, 0); g.add(m); }
    for (const sy of [-1, 1]) { const m = new THREE.Mesh(bar, mat); m.rotation.z = Math.PI / 2; m.position.set(0, sy * p.halfH, 0); g.add(m); }
    const knob = new THREE.SphereGeometry(tube * 2, 16, 12);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) { const k = new THREE.Mesh(knob, mat); k.position.set(sx * p.halfW, sy * p.halfH, 0); g.add(k); }
    const veil = new THREE.Mesh(new THREE.PlaneGeometry(p.halfW * 2, p.halfH * 2), new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffc46b"), transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }));
    g.add(veil);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = -p.yaw; // plane faces along the aim direction
    this.group.add(g); this.gates.push(g);
    this.label(text, "", { x: p.x, y: p.y + p.halfH + 2.4, z: p.z }, 7, "#f0a95a");
    return g;
  }

  private boardTexture(points: string): THREE.CanvasTexture {
    const c = document.createElement("canvas"); c.width = 512; c.height = 384;
    const g = c.getContext("2d")!;
    // weathered barn-wood planks
    const planks = 5;
    for (let i = 0; i < planks; i++) {
      const y = (i * c.height) / planks, hh = c.height / planks;
      const base = 60 + ((i * 37) % 22);
      g.fillStyle = "rgb(" + (base + 52) + "," + (base + 26) + "," + base * 0.55 + ")";
      g.fillRect(0, y, c.width, hh);
      for (let k = 0; k < 26; k++) { g.strokeStyle = "rgba(30,16,6," + (0.08 + ((k * 13) % 7) / 60) + ")"; g.lineWidth = 1 + (k % 3); g.beginPath(); const yy = y + ((k * 29) % hh); g.moveTo(0, yy); g.bezierCurveTo(170, yy + 4, 340, yy - 4, 512, yy + 2); g.stroke(); }
      g.fillStyle = "rgba(20,10,4,0.65)"; g.fillRect(0, y + hh - 3, c.width, 3);
    }
    // target rings: cream / dark pine / brass
    const cx = 256, cy = 176;
    const ringCols = ["#f3e6c4", "#1f3b2b", "#f3e6c4", "#b5402f", "#e8b649"];
    [140, 112, 84, 56, 28].forEach((r, i) => { g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fillStyle = ringCols[i]!; g.fill(); g.lineWidth = 3; g.strokeStyle = "rgba(60,38,10,0.5)"; g.stroke(); });
    g.fillStyle = "#2a1a0a"; g.font = "700 40px " + FONT; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(points, cx, 352);
    // brass corner plates + rivets
    g.fillStyle = "#c9a048";
    for (const [x, y] of [[18, 18], [494, 18], [18, 366], [494, 366]] as [number, number][]) { g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill(); }
    const t = this.trackTex(new THREE.CanvasTexture(c));
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }

  /** a smashable floating wooden target board with a brass frame */
  board(p: Panel, points = "+400"): number {
    const g = new THREE.Group();
    const face = this.boardTexture(points);
    const wood = new THREE.MeshStandardMaterial({ map: face, roughness: 0.82, metalness: 0.02 });
    const edge = new THREE.MeshStandardMaterial({ color: new THREE.Color("#5b3a1c"), roughness: 0.9 });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(p.halfW * 2, p.halfH * 2, 0.22), [edge, edge, edge, edge, wood, wood]);
    slab.castShadow = true;
    g.add(slab);
    const brass = new THREE.MeshStandardMaterial({ color: new THREE.Color("#c69a3e"), metalness: 0.95, roughness: 0.25, emissive: new THREE.Color("#5a3a00"), emissiveIntensity: 0.35 });
    const fw = 0.22;
    const hb = new THREE.BoxGeometry(p.halfW * 2 + fw * 2, fw, 0.32), vb = new THREE.BoxGeometry(fw, p.halfH * 2, 0.32);
    for (const sy of [-1, 1]) { const m = new THREE.Mesh(hb, brass); m.position.set(0, sy * (p.halfH + fw / 2), 0); g.add(m); }
    for (const sx of [-1, 1]) { const m = new THREE.Mesh(vb, brass); m.position.set(sx * (p.halfW + fw / 2), 0, 0); g.add(m); }
    // brass hanging chains up to a little crossbar, so it reads as a hung target, not a floating box
    const chain = new THREE.CylinderGeometry(0.05, 0.05, 3.2, 6);
    for (const sx of [-0.7, 0.7]) { const m = new THREE.Mesh(chain, brass); m.position.set(sx * p.halfW, p.halfH + 1.7, 0); g.add(m); }
    const top = new THREE.Mesh(new THREE.BoxGeometry(p.halfW * 2.2, 0.18, 0.18), brass); top.position.set(0, p.halfH + 3.3, 0); g.add(top);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = -p.yaw;
    this.group.add(g);
    const id = this.boards.length;
    this.boards.push({ id, panel: p, group: g, smashed: false, base: p.y });
    return id;
  }
  boardPanels(): { id: number; panel: Panel; smashed: boolean }[] { return this.boards.map((b) => ({ id: b.id, panel: b.panel, smashed: b.smashed })); }

  /** shatter a board: wood chunks + brass sparks, then remove and dispose it */
  smash(id: number): void {
    const b = this.boards[id];
    if (!b || b.smashed) return;
    b.smashed = true;
    const p = b.group.position;
    this.burst(p, ["#8a5a2b", "#6b4320", "#c69a3e", "#ffd27a", "#f3e6c4"], 340, 13, 1.8, 0.55);
    this.burst(p, ["#fff2c0", "#ffb347", "#ff7b2e"], 220, 20, 1.2, 0.32, true);
    this.disposeObject(b.group);
    this.group.remove(b.group);
  }

  private sparkTex(): THREE.Texture {
    if (this.spark) return this.spark;
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d")!;
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32); grd.addColorStop(0, "rgba(255,255,255,1)"); grd.addColorStop(0.35, "rgba(255,255,255,0.7)"); grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    this.spark = this.trackTex(new THREE.CanvasTexture(c));
    return this.spark;
  }

  /** particle burst (confetti on rings, sparks + splinters on boards) */
  burst(p: { x: number; y: number; z: number }, palette: string[], n = 200, speed = 9, life = 1.6, size = 0.4, additive = false, up = 0.6): void {
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), vel = new Float32Array(n * 3);
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1), s = speed * (0.35 + Math.random() * 0.75);
      vel[i * 3] = Math.sin(ph) * Math.cos(th) * s; vel[i * 3 + 1] = Math.abs(Math.cos(ph)) * s * up + s * 0.25; vel[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * s;
      c.set(palette[i % palette.length]!); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({ size, map: this.sparkTex(), vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, alphaTest: additive ? 0 : 0.05 });
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 7;
    this.group.add(pts);
    this.bursts.push({ pts, vel, life, max: life, grav: additive ? 4 : 9.8 });
  }
  /** confetti pop on a target ring */
  confetti(p: { x: number; y: number; z: number }, gold = false): void {
    this.burst({ x: p.x, y: p.y + 0.3, z: p.z }, gold ? ["#ffd760", "#fff3c4", "#e3a83b", "#ffffff"] : ["#e3b55b", "#f3e6c4", "#4f8c5d", "#c8693a"], gold ? 320 : 180, gold ? 8 : 6, 1.8, 0.28, false, 1.2);
  }

  update(dt: number): void {
    this.t += dt;
    for (const s of this.ringSets) {
      s.flash = Math.max(0, s.flash - dt * 0.8);
      const pulse = 0.85 + 0.15 * Math.sin(this.t * 3.2);
      s.mats.forEach((m, i) => { m.opacity = Math.min(1, s.baseOp[i]! * (pulse + s.flash * 1.8)); });
    }
    for (const b of this.beacons) { const m = b.material as THREE.MeshBasicMaterial; m.opacity = 0.42 + 0.14 * Math.sin(this.t * 2.1); }
    for (const b of this.boards) if (!b.smashed) { b.group.position.y = b.base + Math.sin(this.t * 1.3 + b.id) * 0.25; b.group.rotation.z = Math.sin(this.t * 0.9 + b.id) * 0.03; }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const f = this.bursts[i]!;
      f.life -= dt;
      const a = f.pts.geometry.getAttribute("position") as THREE.BufferAttribute, arr = a.array as Float32Array;
      for (let k = 0; k < arr.length; k += 3) {
        f.vel[k + 1]! -= f.grav * dt;
        f.vel[k]! *= 1 - dt * 0.9; f.vel[k + 2]! *= 1 - dt * 0.9;
        arr[k]! += f.vel[k]! * dt; arr[k + 1]! += f.vel[k + 1]! * dt; arr[k + 2]! += f.vel[k + 2]! * dt;
      }
      a.needsUpdate = true;
      (f.pts.material as THREE.PointsMaterial).opacity = Math.max(0, Math.min(1, f.life / (f.max * 0.6)));
      if (f.life <= 0) { this.disposeObject(f.pts); this.group.remove(f.pts); this.bursts.splice(i, 1); }
    }
  }

  get stats(): { objects: number; rings: number; boards: number; bursts: number; textures: number } {
    let n = 0; this.group.traverse(() => n++);
    return { objects: n - 1, rings: this.ringSets.length, boards: this.boards.filter((b) => !b.smashed).length, bursts: this.bursts.length, textures: this.textures.size };
  }

  private disposeObject(o: THREE.Object3D): void {
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mats = (Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) as THREE.Material[];
      for (const mat of mats) {
        const map = (mat as THREE.MeshBasicMaterial).map;
        if (map && map !== this.spark) { map.dispose(); this.textures.delete(map); }
        mat.dispose();
      }
    });
  }

  /** remove every target / particle (between drill shots on a new hole, or when switching drills) */
  clear(): void {
    for (const c of [...this.group.children]) { this.disposeObject(c); this.group.remove(c); }
    for (const t of this.textures) if (t !== this.spark) t.dispose();
    this.textures.clear(); if (this.spark) this.textures.add(this.spark);
    this.bursts = []; this.boards = []; this.ringSets = []; this.beacons = []; this.gates = [];
  }
  dispose(): void {
    this.clear();
    if (this.spark) { this.spark.dispose(); this.spark = null; }
    this.textures.clear();
    this.scene.remove(this.group);
  }
}
