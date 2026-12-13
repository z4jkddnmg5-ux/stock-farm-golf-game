// Entrance-corridor horse farm along South Stock Farm Rd (west side, just past Tammany Trail - where the NAIP shows the
// ranch buildings, dirt riding arena and horse pastures): a sandy riding arena with white three-rail fencing and a
// gate, a weathered red board-and-batten gambrel barn with a cupola and sliding doors, a fenced paddock and grazing
// pasture horses (sculpted procedural fallback; horse.glb / ranch-barn.glb replace them via the hero loader).
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { headingVec, type EN } from "./data";
import type { HeroLoader } from "./hero-loader";

export interface ORect { c: EN; ang: number; hl: number; hw: number } // ang: rotation of the long axis CCW from east (rad)
export interface HorseFarmLayout { arena: ORect; barn: ORect; paddock: ORect; horses: { e: number; n: number; heading: number; coat: number }[]; gate: EN }

/** world placement from the entrance pose (pure; tested) */
export function horseFarmLayout(entrance: { EN: EN; heading: number }): HorseFarmLayout {
  const [fe, fn] = headingVec(entrance.heading), le = -fn, ln = fe; // forward along the road, left = west side
  const at = (f: number, l: number): EN => [entrance.EN[0] + fe * f + le * l, entrance.EN[1] + fn * f + ln * l];
  const roadAng = Math.atan2(fn, fe);
  const arena: ORect = { c: at(150, 78), ang: roadAng, hl: 32, hw: 17 };
  const barn: ORect = { c: at(78, 46), ang: roadAng + Math.PI / 2, hl: 13, hw: 8 };
  const paddock: ORect = { c: at(232, 46), ang: roadAng, hl: 44, hw: 22 };
  const horses: HorseFarmLayout["horses"] = [];
  const spots: [number, number, number][] = [[-22, -6, 40], [-6, 9, 200], [10, -10, 120], [27, 5, 300], [-30, 12, 260], [18, 12, 75]];
  spots.forEach(([a, b, h], i) => {
    const ca = Math.cos(paddock.ang), sa = Math.sin(paddock.ang);
    horses.push({ e: paddock.c[0] + a * ca - b * sa, n: paddock.c[1] + a * sa + b * ca, heading: (entrance.heading + h) % 360, coat: i % 4 });
  });
  const ga = Math.cos(arena.ang), gs = Math.sin(arena.ang);
  const gate: EN = [arena.c[0] - (-gs) * arena.hw, arena.c[1] - ga * arena.hw];
  return { arena, barn, paddock, horses, gate };
}
/** is (e, n) inside an oriented rect grown by pad (pure) */
export function inRect(r: ORect, e: number, n: number, pad = 0): boolean {
  const de = e - r.c[0], dn = n - r.c[1], c = Math.cos(r.ang), s = Math.sin(r.ang);
  return Math.abs(de * c + dn * s) <= r.hl + pad && Math.abs(-de * s + dn * c) <= r.hw + pad;
}
/** rect outline as fence segments, leaving a gate gap (m) centred on the side facing the road */
export function fenceSegments(r: ORect, gate = 0): [EN, EN][] {
  const c = Math.cos(r.ang), s = Math.sin(r.ang);
  const P = (u: number, v: number): EN => [r.c[0] + u * c - v * s, r.c[1] + u * s + v * c];
  const segs: [EN, EN][] = [[P(-r.hl, -r.hw), P(r.hl, -r.hw)], [P(r.hl, -r.hw), P(r.hl, r.hw)], [P(r.hl, r.hw), P(-r.hl, r.hw)]];
  // the -v side faces the road (right of the rect's long axis = east)
  if (gate > 0) { segs.push([P(-r.hl, r.hw), P(-r.hl, -r.hw)]); return segs.flatMap(([a, b], i) => (i === 0 ? [[a, P(-gate / 2, -r.hw)], [P(gate / 2, -r.hw), b]] as [EN, EN][] : [[a, b]])); }
  segs.push([P(-r.hl, r.hw), P(-r.hl, -r.hw)]);
  return segs;
}

const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
function boardTex(base: string, dark: string): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 256; const g = cv.getContext("2d")!;
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 32) { g.fillStyle = dark; g.fillRect(x, 0, 5, 256); g.fillStyle = "rgba(255,255,255,0.06)"; g.fillRect(x + 6, 0, 2, 256); }
  for (let i = 0; i < 1600; i++) { g.fillStyle = "rgba(" + (Math.random() < 0.5 ? "0,0,0" : "255,240,220") + "," + (Math.random() * 0.08).toFixed(3) + ")"; g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2, 4 + Math.random() * 18); }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** white three-rail fence along segments (instanced posts + rails) */
function railFence(segs: [EN, EN][], ground: (e: number, n: number) => number, color = "#ecebe4", spacing = 2.6, h = 1.45): THREE.Group {
  const g = new THREE.Group(); g.name = "rail-fence";
  const posts: THREE.Matrix4[] = [], rails: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3();
  for (const [a, b] of segs) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) continue;
    const k = Math.max(1, Math.round(L / spacing)), ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    q.setFromAxisAngle(up, ang);
    for (let i = 0; i <= k; i++) { const e = a[0] + ((b[0] - a[0]) * i) / k, n = a[1] + ((b[1] - a[1]) * i) / k; posts.push(new THREE.Matrix4().compose(p.set(e, ground(e, n) + h / 2 - 0.05, -n), q, s.set(1, 1, 1))); }
    for (let i = 0; i < k; i++) {
      const e = a[0] + ((b[0] - a[0]) * (i + 0.5)) / k, n = a[1] + ((b[1] - a[1]) * (i + 0.5)) / k, y = ground(e, n);
      for (const hh of [0.42, 0.85, 1.28]) rails.push(new THREE.Matrix4().compose(p.set(e, y + hh * (h / 1.45), -n), q, s.set(L / k + 0.04, 1, 1)));
    }
  }
  const paint = std({ color, roughness: 0.62, metalness: 0 });
  const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, h, 0.14), paint, Math.max(1, posts.length));
  posts.forEach((m, i) => pm.setMatrixAt(i, m)); pm.count = posts.length;
  const rm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.13, 0.045), paint, Math.max(1, rails.length));
  rails.forEach((m, i) => rm.setMatrixAt(i, m)); rm.count = rails.length;
  for (const m of [pm, rm]) { m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere(); g.add(m); }
  return g;
}

function barn(): THREE.Group {
  const g = new THREE.Group(); g.name = "ranch-barn-fallback";
  const W = 16, D = 26, eave = 4.6, mid = 7.2, ridge = 9.2;
  const red = boardTex("#7a2e22", "#4e1b14"), trimM = std({ color: "#ece6d8", roughness: 0.7 });
  const wallM = std({ map: red ?? undefined, color: red ? "#ffffff" : "#7a2e22", roughness: 0.86 });
  if (red) red.repeat.set(4, 1);
  // gambrel profile extruded along the barn length (x across, y up)
  const prof = new THREE.Shape();
  prof.moveTo(-W / 2, 0); prof.lineTo(W / 2, 0); prof.lineTo(W / 2, eave); prof.lineTo(W * 0.32, mid); prof.lineTo(0, ridge); prof.lineTo(-W * 0.32, mid); prof.lineTo(-W / 2, eave); prof.closePath();
  const body = new THREE.ExtrudeGeometry(prof, { depth: D, bevelEnabled: false }); body.translate(0, 0, -D / 2);
  const uv = body.getAttribute("uv") as THREE.BufferAttribute, ps = body.getAttribute("position") as THREE.BufferAttribute, nm = body.getAttribute("normal") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) { const along = Math.abs(nm.getX(i)) > 0.5 ? ps.getZ(i) : ps.getX(i); uv.setXY(i, along / 4, ps.getY(i) / 4.6); }
  const bm = new THREE.Mesh(body, wallM); bm.castShadow = bm.receiveShadow = true; g.add(bm);
  // standing-seam roof panels (slightly proud of the walls)
  const roofM = std({ color: "#5d6264", roughness: 0.45, metalness: 0.6 });
  const panel = (x0: number, y0: number, x1: number, y1: number) => { const L = Math.hypot(x1 - x0, y1 - y0) + 0.5; const m = new THREE.Mesh(new THREE.BoxGeometry(L, 0.12, D + 1.2), roofM); m.position.set((x0 + x1) / 2, (y0 + y1) / 2 + 0.08, 0); m.rotation.z = Math.atan2(y1 - y0, x1 - x0); m.castShadow = m.receiveShadow = true; g.add(m); };
  panel(-W / 2 - 0.4, eave - 0.2, -W * 0.32, mid); panel(-W * 0.32, mid, 0, ridge); panel(0, ridge, W * 0.32, mid); panel(W * 0.32, mid, W / 2 + 0.4, eave - 0.2);
  // big sliding doors with white X-bracing on both gable ends + hay loft door
  for (const z of [D / 2 + 0.05, -D / 2 - 0.05]) {
    const sgn = Math.sign(z);
    const door = new THREE.Mesh(new THREE.BoxGeometry(5.2, 4.0, 0.12), wallM); door.position.set(0, 2.0, z); g.add(door);
    for (const [w, h, x, y, r] of [[5.4, 0.2, 0, 4.05, 0], [5.4, 0.2, 0, 0.1, 0], [0.2, 4.1, -2.6, 2.05, 0], [0.2, 4.1, 2.6, 2.05, 0], [6.4, 0.18, 0, 2.05, 0.66], [6.4, 0.18, 0, 2.05, -0.66]] as const) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.06), trimM); t.position.set(x, y, z + sgn * 0.08); t.rotation.z = r; g.add(t);
    }
    const loft = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.8, 0.1), trimM); loft.position.set(0, 6.0, z + sgn * 0.02); g.add(loft);
    const track = new THREE.Mesh(new THREE.BoxGeometry(11, 0.14, 0.14), std({ color: "#222", metalness: 0.7, roughness: 0.4 })); track.position.set(0, 4.25, z + sgn * 0.12); g.add(track);
  }
  // corner trim + cupola with weathervane
  for (const x of [-W / 2, W / 2]) for (const z of [-D / 2, D / 2]) { const t = new THREE.Mesh(new THREE.BoxGeometry(0.22, eave, 0.22), trimM); t.position.set(x, eave / 2, z); g.add(t); }
  const cup = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.6, 1.8), wallM); cup.position.set(0, ridge + 0.75, 0); cup.castShadow = true; g.add(cup);
  const cr = new THREE.Mesh(new THREE.ConeGeometry(1.5, 1.1, 4), roofM); cr.rotation.y = Math.PI / 4; cr.position.set(0, ridge + 2.1, 0); cr.castShadow = true; g.add(cr);
  const vane = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.05), std({ color: "#2a2a2a", metalness: 0.8, roughness: 0.4 })); vane.position.set(0, ridge + 3.0, 0); g.add(vane);
  for (const z of [-D / 4, D / 4]) for (const x of [-W / 2 - 0.02, W / 2 + 0.02]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.0), std({ color: "#1b1712", roughness: 0.2, metalness: 0.2, emissive: "#3a2a14", emissiveIntensity: 0.4, side: THREE.DoubleSide })); w.position.set(x, 2.6, z); w.rotation.y = Math.PI / 2; g.add(w); }
  return g;
}

const COATS = [
  { body: "#5a3420", points: "#1a120d" }, // bay
  { body: "#8a4a22", points: "#7a3e1c" }, // chestnut
  { body: "#bdb7ad", points: "#4a4642" }, // grey
  { body: "#1e1a18", points: "#0e0c0b" }, // black
];
/** sculpted procedural horse (~2.4 m long, 1.6 m at the withers), nose toward -Z; returns parts to animate */
export function proceduralHorse(coat: number): { root: THREE.Group; neck: THREE.Group; tail: THREE.Group; legs: THREE.Group[] } {
  const C = COATS[coat % COATS.length]!;
  const hide = new THREE.MeshPhysicalMaterial({ color: C.body, roughness: 0.48, metalness: 0, sheen: 0.6, sheenRoughness: 0.45, sheenColor: new THREE.Color("#fff1dc"), clearcoat: 0.12, clearcoatRoughness: 0.6 });
  const dark = std({ color: C.points, roughness: 0.7 }), hoof = std({ color: "#2b2622", roughness: 0.5 }), hair = std({ color: C.points, roughness: 0.9, side: THREE.DoubleSide });
  const root = new THREE.Group(); root.name = "horse";
  const sph = (rx: number, ry: number, rz: number, m: THREE.Material, x: number, y: number, z: number) => { const s = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), m); s.scale.set(rx, ry, rz); s.position.set(x, y, z); s.castShadow = true; s.receiveShadow = true; return s; };
  root.add(sph(0.38, 0.42, 0.95, hide, 0, 1.28, 0));          // barrel
  root.add(sph(0.4, 0.45, 0.42, hide, 0, 1.33, 0.62));         // hindquarters
  root.add(sph(0.36, 0.44, 0.38, hide, 0, 1.35, -0.62));        // chest / shoulders
  const neck = new THREE.Group(); neck.position.set(0, 1.55, -0.78); root.add(neck);
  const ng = new THREE.CylinderGeometry(0.17, 0.27, 0.95, 14); ng.translate(0, 0.45, 0);
  const nk = new THREE.Mesh(ng, hide); nk.rotation.x = -0.72; nk.castShadow = true; neck.add(nk);
  const head = new THREE.Group(); head.position.set(0, 0.72, -0.62); neck.add(head);
  const hg = new THREE.CylinderGeometry(0.075, 0.14, 0.62, 12); hg.rotateX(Math.PI / 2 - 0.1);
  const hm = new THREE.Mesh(hg, hide); hm.position.set(0, -0.08, -0.22); hm.castShadow = true; head.add(hm);
  head.add(sph(0.13, 0.15, 0.16, hide, 0, 0, 0.02));
  for (const s of [-1, 1]) { const ear = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.14, 6), hide); ear.position.set(s * 0.07, 0.15, 0.06); ear.rotation.z = -s * 0.2; head.add(ear); const eye = sph(0.022, 0.022, 0.022, std({ color: "#050403", roughness: 0.15 }), s * 0.11, 0.02, -0.08); head.add(eye); }
  // mane: a fin of dark hair cards along the neck crest
  const mg = new THREE.PlaneGeometry(0.12, 0.95, 1, 6); mg.translate(0, 0.45, 0);
  const mane = new THREE.Mesh(mg, hair); mane.rotation.set(-0.72, Math.PI / 2, 0); mane.position.set(0, 0.06, 0.12); neck.add(mane);
  const legs: THREE.Group[] = [];
  for (const [x, z] of [[-0.2, -0.6], [0.2, -0.6], [-0.2, 0.66], [0.2, 0.66]] as const) {
    const leg = new THREE.Group(); leg.position.set(x, 1.12, z); root.add(leg);
    const up = new THREE.CylinderGeometry(0.075, 0.1, 0.55, 10); up.translate(0, -0.27, 0);
    const lo = new THREE.CylinderGeometry(0.045, 0.055, 0.5, 8); lo.translate(0, -0.78, 0);
    const lm = new THREE.Mesh(mergeGeometries([up, lo])!, hide); lm.castShadow = true; leg.add(lm);
    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.14, 8), dark); sock.position.y = -0.98; leg.add(sock);
    const hf = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.1, 10), hoof); hf.position.y = -1.08; hf.castShadow = true; leg.add(hf);
    legs.push(leg);
  }
  const tail = new THREE.Group(); tail.position.set(0, 1.5, 1.0); root.add(tail);
  const tg = new THREE.ConeGeometry(0.11, 0.85, 8, 4, true); tg.translate(0, -0.42, 0);
  const tm = new THREE.Mesh(tg, hair); tm.rotation.x = 0.35; tm.castShadow = true; tail.add(tm);
  return { root, neck, tail, legs };
}

export interface HorseFarm { group: THREE.Group; layout: HorseFarmLayout; walls: [EN, EN][]; solids: ORect[]; update(dt: number, t: number): void }
export function buildHorseFarm(L: HorseFarmLayout, ground: (e: number, n: number) => number, loader?: HeroLoader): HorseFarm {
  const group = new THREE.Group(); group.name = "horse-farm";
  const arenaSegs = fenceSegments(L.arena, 4.5), padSegs = fenceSegments(L.paddock, 5);
  group.add(railFence(arenaSegs, ground));
  group.add(railFence(padSegs, ground, "#e6e2d6"));
  // barn on a levelled pad at the highest corner
  const bw = new THREE.Group(); bw.name = "ranch-barn";
  const by = Math.max(...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => ground(L.barn.c[0] + Math.cos(L.barn.ang) * a! * L.barn.hl - Math.sin(L.barn.ang) * b! * L.barn.hw, L.barn.c[1] + Math.sin(L.barn.ang) * a! * L.barn.hl + Math.cos(L.barn.ang) * b! * L.barn.hw)));
  bw.position.set(L.barn.c[0], by - 0.05, -L.barn.c[1]); bw.rotation.y = L.barn.ang + Math.PI / 2;
  const fb = barn(); bw.add(fb);
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(17, 1.4, 27), std({ color: "#8f8a80", roughness: 0.95 })); plinth.position.y = -0.68; plinth.receiveShadow = true; bw.add(plinth);
  group.add(bw);
  void loader?.swapInto(bw, "ranchBarn", { length: 23 }).then((g) => { if (g) plinth.visible = true; });
  // hay bales + water trough + mounting block by the arena gate
  const hay = std({ color: "#c9a95e", roughness: 0.95 });
  for (let i = 0; i < 5; i++) {
    const e = L.barn.c[0] + Math.cos(L.barn.ang) * (L.barn.hl + 3) + i * 1.3 * Math.sin(L.barn.ang), n = L.barn.c[1] + Math.sin(L.barn.ang) * (L.barn.hl + 3) - i * 1.3 * Math.cos(L.barn.ang);
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.2, 18), hay); b.rotation.z = Math.PI / 2; b.rotation.y = L.barn.ang; b.position.set(e, ground(e, n) + 0.75, -n); b.castShadow = b.receiveShadow = true; group.add(b);
  }
  const tr = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.6, 0.8), std({ color: "#8b9196", metalness: 0.7, roughness: 0.35 }));
  const te = L.paddock.c[0] - Math.cos(L.paddock.ang) * (L.paddock.hl - 3), tn = L.paddock.c[1] - Math.sin(L.paddock.ang) * (L.paddock.hl - 3);
  tr.position.set(te, ground(te, tn) + 0.3, -tn); tr.rotation.y = L.paddock.ang; tr.castShadow = true; group.add(tr);
  // horses: graze, lift heads, swish tails, wander slowly inside the paddock
  const horses = L.horses.map((h, i) => {
    const hb = proceduralHorse(h.coat);
    const g = new THREE.Group(); g.add(hb.root); group.add(g);
    void loader?.swapInto(g, "horse", { length: 2.4 });
    return { ...h, g, parts: hb, phase: i * 1.7, target: [h.e, h.n] as EN, speed: 0 };
  });
  const update = (dt: number, t: number) => {
    for (const h of horses) {
      const graze = Math.sin(t * 0.35 + h.phase) > -0.2;
      h.parts.neck.rotation.x += ((graze ? 0.95 : -0.15) - h.parts.neck.rotation.x) * Math.min(1, dt * 1.5);
      h.parts.tail.rotation.z = Math.sin(t * 2.3 + h.phase) * 0.35; h.parts.tail.rotation.x = 0.1 + Math.sin(t * 1.1 + h.phase) * 0.08;
      // slow amble to a new grazing spot now and then
      if (Math.hypot(h.target[0] - h.e, h.target[1] - h.n) < 0.4 && Math.sin(t * 0.13 + h.phase * 3) > 0.97) {
        const c = Math.cos(L.paddock.ang), s = Math.sin(L.paddock.ang), a = (Math.sin(t * 7.1 + h.phase) * 0.8) * L.paddock.hl, b = (Math.cos(t * 5.3 + h.phase) * 0.7) * L.paddock.hw;
        h.target = [L.paddock.c[0] + a * c - b * s, L.paddock.c[1] + a * s + b * c];
      }
      const de = h.target[0] - h.e, dn = h.target[1] - h.n, d = Math.hypot(de, dn);
      h.speed += ((d > 0.4 ? 0.9 : 0) - h.speed) * Math.min(1, dt * 1.2);
      if (d > 0.05) { const want = (Math.atan2(de, dn) * 180) / Math.PI; let dh = ((want - h.heading + 540) % 360) - 180; h.heading += Math.max(-40 * dt, Math.min(40 * dt, dh)); const hr = (h.heading * Math.PI) / 180; h.e += Math.sin(hr) * h.speed * dt; h.n += Math.cos(hr) * h.speed * dt; }
      h.parts.legs.forEach((l, k) => { l.rotation.x = Math.sin(t * 5.2 * Math.min(1, h.speed + 0.01) + (k % 2 === 0 ? 0 : Math.PI) + (k > 1 ? Math.PI / 2 : 0)) * 0.35 * Math.min(1, h.speed * 1.5); });
      h.g.position.set(h.e, ground(h.e, h.n), -h.n); h.g.rotation.y = -h.heading * Math.PI / 180;
    }
  };
  update(0, 0);
  const walls = [...arenaSegs, ...padSegs];
  return { group, layout: L, walls, solids: [{ ...L.barn, hl: L.barn.hl + 0.3, hw: L.barn.hw + 0.3 }], update };
}
