// The Stock Farm Club pool, rebuilt from the member photo: crystal turquoise water with pale-cream coping, wide
// recessed entry steps on the pavilion side with brushed-steel handrails, two lap lanes (navy floor lines + white /
// navy floating lane ropes) along the garden side, a hot tub at the near corner set behind a Montana boulder and
// river-gravel island with golden feather-reed grass, a warm sandstone-tan concrete deck, navy chaise loungers on dark
// bronze frames under tan umbrellas, bronze dining sets by the bar, the timber-frame pool pavilion (charcoal standing
// seam, exposed heavy gable trusses, stacked river-stone fireplace chimney through the roof), the open-air poolside
// bar (pewter standing-seam overhang on dark timber posts, counter, stools, server) backed by a cedar-shake lodge, a
// terraced grass / shrub / wildflower / boulder garden along the lawn edge behind a dark metal fence, and aspens.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { polyBounds, type EN, type WorldData } from "./data";
import { addCaustics, waterGeometry, waterMaterial } from "./water";
import { OW_NOISE_GLSL } from "./terrain-shader";
import type { ORect } from "./horse-farm";
import type { Collider } from "./collision";
import { extractProp, meshesByMaterial, type HeroLoader } from "./hero-loader";

export interface PoolLayout {
  c: EN; hl: number; hw: number; y: number; floor: number;
  deck: EN[]; deckY: number; spa: ORect; island: { c: EN; rx: number; rn: number };
  steps: ORect[]; stepY: number[]; lanes: number[]; ropes: number[];
  loungers: { e: number; n: number; heading: number }[]; umbrellas: EN[]; tables: EN[];
  pavilion: { c: EN; w: number; d: number; front: number }; bar: { e0: number; e1: number; n0: number; n1: number }; fenceN: number; gardenN: [number, number];
  spawn: { e: number; n: number; heading: number };
}

/** pool-club layout from the OSM / NAIP pool rectangle (pure; tested) */
export function poolLayout(d: WorldData): PoolLayout {
  const b = polyBounds(d.pool.main.poly), y = d.pool.main.y;
  const c: EN = [(b.eMin + b.eMax) / 2, (b.nMin + b.nMax) / 2], hl = (b.eMax - b.eMin) / 2, hw = (b.nMax - b.nMin) / 2;
  const sb = polyBounds(d.pool.spa.poly);
  const spa: ORect = { c: [(sb.eMin + sb.eMax) / 2, (sb.nMin + sb.nMax) / 2], ang: 0, hl: (sb.eMax - sb.eMin) / 2, hw: (sb.nMax - sb.nMin) / 2 };
  const e0 = Math.min(sb.eMin, b.eMin) - 2.2, e1 = b.eMax + 9.3, n0 = b.nMin - 8.6, n1 = b.nMax + 4.0;
  const deck: EN[] = [[e0, n0], [e1, n0], [e1, n1], [e0, n1], [e0, n0]];
  const islandE = (spa.c[0] + spa.hl + b.eMin) / 2;
  // five wide submerged entry steps on the pavilion (north) side toward the west end
  const steps: ORect[] = [], stepY: number[] = [];
  for (let k = 0; k < 5; k++) { steps.push({ c: [b.eMin + 4.2, b.nMax - 0.2 - 0.36 * k], ang: 0, hl: 3.2, hw: 0.2 + 0.18 * k }); stepY.push(y - 0.2 - 0.27 * k); }
  // order: deepest step first (wider rect) is checked last by groundAt; keep shallow-first
  const lanes = [b.nMin + 1.25, b.nMin + 3.75], ropes = [b.nMin + 2.5, b.nMin + 5.0];
  const loungers: PoolLayout["loungers"] = [], umbrellas: EN[] = [], tables: EN[] = [];
  for (let e = b.eMin + 1.0; e <= b.eMax - 1.0; e += 1.15) if (e < b.eMin + 0.6 || e > b.eMin + 7.9) loungers.push({ e, n: b.nMax + 1.55, heading: 180 });          // pavilion row, facing the pool
  for (let i = 0, e = b.eMin + 0.6; e <= b.eMax + 1.5; e += 1.15, i++) { loungers.push({ e, n: b.nMin - 6.4, heading: 0 }); if (i % 3 === 1) umbrellas.push([e + 0.58, b.nMin - 7.6]); }
  for (let n = b.nMin + 1.2; n <= b.nMax - 1.2; n += 4.4) tables.push([b.eMax + 2.6, n]);
  const pavilion = { c: [b.eMin + 5.5, b.nMax + 5.6] as EN, w: 13, d: 6, front: b.nMax + 3.0 };
  const bar = { e0: b.eMax + 4.7, e1: b.eMax + 13.2, n0: b.nMin - 4, n1: b.nMax + 1 };
  // spawn on open pavers at the south-west corner beside the boulder island, looking north-east across the pool
  const spawn = { e: b.eMin + 1.6, n: b.nMin - 2.6, heading: 62 };
  return { c, hl, hw, y, floor: y - 1.45, deck, deckY: y + 0.12, spa, island: { c: [islandE, spa.c[1] + 0.4], rx: (b.eMin - spa.c[0] - spa.hl) / 2 - 0.5, rn: 3.1 }, steps, stepY, lanes, ropes, loungers, umbrellas, tables, pavilion, bar, fenceN: n0 - 3.6, gardenN: [n0 - 3.4, n0 - 0.2], spawn };
}

const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
const W = (e: number, n: number, y: number) => new THREE.Vector3(e, y, -n);
function h2(x: number, y: number): number { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h; draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** warm sandstone-tan broom-finished concrete with saw-cut joints (world space) */
function deckMaterial(): THREE.MeshStandardMaterial {
  const m = std({ color: 0xffffff, roughness: 0.82 }); m.name = "pool-deck"; m.customProgramCacheKey = () => "pool-deck";
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vDw;").replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvDw = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vDw;\n" + OW_NOISE_GLSL)
      .replace("#include <map_fragment>", ["#include <map_fragment>",
        "vec2 q = vDw.xz; vec3 base = mix(vec3(0.43, 0.29, 0.18), vec3(0.5, 0.35, 0.22), owF(q * 0.21));",
        "base *= 0.93 + 0.1 * owN(q * vec2(9.0, 1.4)) + 0.05 * owN(q * 31.0);",
        "vec2 j = abs(fract(q / 2.4) - 0.5); float joint = smoothstep(0.488, 0.5, max(j.x, j.y));",
        "base *= 1.0 - joint * 0.45; base *= 1.0 - 0.12 * smoothstep(0.62, 0.85, owN(q * 0.6 + 3.0));",
        "diffuseColor.rgb = base;"].join("\n"))
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n{ vec2 q = vDw.xz; float a = owN(q * vec2(14.0, 2.0)), b = owN(q * vec2(14.0, 2.0) + vec2(0.07, 0.0)), c2 = owN(q * vec2(14.0, 2.0) + vec2(0.0, 0.07)); vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz); nW = normalize(nW + vec3((a - b) * 0.9, 0.0, (a - c2) * 0.25)); normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz); }");
  };
  return m;
}

function standingSeam(color: string, rough: number, metal: number): THREE.MeshStandardMaterial {
  const t = canvasTex(64, 64, (g) => { g.fillStyle = "#808080"; g.fillRect(0, 0, 64, 64); g.fillStyle = "#b8b8b8"; g.fillRect(0, 0, 3, 64); g.fillStyle = "#4a4a4a"; g.fillRect(3, 0, 2, 64); }, false);
  if (t) t.repeat.set(1, 1);
  return std({ color, roughness: rough, metalness: metal, bumpMap: t ?? undefined, bumpScale: 1.2 });
}
/** gable roof between eave height and ridge over a w x d footprint (ridge along local z), with seam UVs every 0.45 m */
function gableRoof(w: number, d: number, rise: number, mat: THREE.Material, over = 0.6): THREE.Mesh {
  const hw = w / 2 + over, hd = d / 2 + over;
  const v = [[-hw, 0, -hd], [0, rise, -hd], [0, rise, hd], [-hw, 0, hd], [hw, 0, -hd], [hw, 0, hd]];
  const tri = [[0, 2, 1], [0, 3, 2], [4, 2, 5], [4, 1, 2]];
  const pos: number[] = [], uv: number[] = [];
  for (const t of tri) for (const k of t) { const p = v[k]!; pos.push(p[0]!, p[1]!, p[2]!); uv.push(Math.abs(p[0]!) / 0.45 * 0, p[2]! / 0.45); }
  // seams run down the slope: u across the ridge direction
  for (let i = 0; i < uv.length; i += 2) { uv[i] = pos[(i / 2) * 3 + 2]! / 0.45; uv[i + 1] = pos[(i / 2) * 3]!; }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true;
  // thickness edge fascia
  return m;
}

function stoneMat(): THREE.MeshStandardMaterial {
  const t = canvasTex(256, 256, (g) => {
    g.fillStyle = "#5d574e"; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 160; i++) { const x = Math.random() * 256, y = Math.random() * 256, r = 9 + Math.random() * 20; const c = 95 + Math.random() * 80; g.fillStyle = "rgb(" + (c + 14) + "," + (c + 6) + "," + (c - 6) + ")"; g.beginPath(); g.ellipse(x, y, r * 1.35, r * 0.8, Math.random() * 0.4, 0, 7); g.fill(); g.strokeStyle = "rgba(30,25,20,0.55)"; g.lineWidth = 2; g.stroke(); }
  });
  return std({ map: t ?? undefined, color: t ? "#ffffff" : "#8a8070", roughness: 0.92 });
}
function boardMat(base: string, dark: string, vertical = true): THREE.MeshStandardMaterial {
  const t = canvasTex(256, 256, (g) => { g.fillStyle = base; g.fillRect(0, 0, 256, 256); for (let x = 0; x < 256; x += 21) { g.fillStyle = dark; if (vertical) g.fillRect(x, 0, 2, 256); else g.fillRect(0, x, 256, 2); } for (let i = 0; i < 900; i++) { g.fillStyle = "rgba(0,0,0," + (Math.random() * 0.1).toFixed(3) + ")"; g.fillRect(Math.random() * 256, Math.random() * 256, vertical ? 1 : 12, vertical ? 12 : 1); } });
  return std({ map: t ?? undefined, color: t ? "#ffffff" : base, roughness: 0.85 });
}
function shakeMat(): THREE.MeshStandardMaterial {
  const t = canvasTex(256, 256, (g) => { g.fillStyle = "#5a3d28"; g.fillRect(0, 0, 256, 256); for (let y = 0; y < 256; y += 16) for (let x = -(y % 32) / 2; x < 256; x += 10 + Math.random() * 10) { const c = 70 + Math.random() * 50; g.fillStyle = "rgb(" + (c + 30) + "," + (c + 6) + "," + (c - 14) + ")"; g.fillRect(x, y, 9 + Math.random() * 8, 15); g.fillStyle = "rgba(0,0,0,0.45)"; g.fillRect(x, y + 13, 18, 3); } });
  return std({ map: t ?? undefined, color: t ? "#ffffff" : "#6a4a30", roughness: 0.95 });
}

/** navy cushioned chaise on a dark bronze frame (local: head toward +Z) */
function lounger(frame: THREE.Material, cushion: THREE.Material): THREE.BufferGeometry[] {
  const fr: THREE.BufferGeometry[] = [], cu: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); g.translate(x, y, z); return g; };
  for (const s of [-0.33, 0.33]) { fr.push(box(0.05, 0.05, 1.5, s, 0.3, -0.2)); fr.push(box(0.05, 0.05, 0.75, s, 0.55, 0.78, -0.75)); fr.push(box(0.05, 0.3, 0.05, s, 0.15, -0.88)); fr.push(box(0.05, 0.3, 0.05, s, 0.15, 0.48)); }
  fr.push(box(0.7, 0.04, 0.05, 0, 0.3, -0.92)); fr.push(box(0.7, 0.04, 0.05, 0, 0.3, 0.52));
  cu.push(box(0.64, 0.1, 1.42, 0, 0.38, -0.22)); cu.push(box(0.64, 0.1, 0.74, 0, 0.62, 0.78, -0.75));
  const pill = new THREE.CylinderGeometry(0.09, 0.09, 0.55, 12); pill.rotateZ(Math.PI / 2); pill.translate(0, 0.92, 1.0); cu.push(pill);
  void frame; void cushion;
  return [mergeGeometries(fr)!, mergeGeometries(cu)!];
}

export interface PoolClub { group: THREE.Group; layout: PoolLayout; platforms: { poly?: EN[]; rect?: ORect; y: number }[]; update(dt: number, t: number): void }

export function buildPoolClub(L: PoolLayout, d: WorldData, ground: (e: number, n: number) => number, col: Collider, loader?: HeroLoader): PoolClub {
  const group = new THREE.Group(); group.name = "pool-club";
  const time = { value: 0 };
  const y = L.y, dy = L.deckY;
  const [ce, cn] = L.c;
  const e0 = ce - L.hl, e1 = ce + L.hl, n0 = cn - L.hw, n1 = cn + L.hw;
  const platforms: PoolClub["platforms"] = [];
  // ---------- deck slab (holes for the pool, spa, island bed) ----------
  const sh = new THREE.Shape(); L.deck.forEach(([e, n], i) => (i ? sh.lineTo(e, n) : sh.moveTo(e, n)));
  const rectPath = (a: number, b: number, c: number, dd: number) => new THREE.Path([new THREE.Vector2(a, c), new THREE.Vector2(b, c), new THREE.Vector2(b, dd), new THREE.Vector2(a, dd)]);
  sh.holes.push(rectPath(e0, e1, n0, n1));
  const S = L.spa; sh.holes.push(rectPath(S.c[0] - S.hl, S.c[0] + S.hl, S.c[1] - S.hw, S.c[1] + S.hw));
  const isl = L.island; const ip = new THREE.Path(); for (let k = 0; k <= 32; k++) { const a = (k / 32) * Math.PI * 2; const p = new THREE.Vector2(isl.c[0] + Math.cos(a) * isl.rx, isl.c[1] + Math.sin(a) * isl.rn); if (k) ip.lineTo(p.x, p.y); else ip.moveTo(p.x, p.y); } sh.holes.push(ip);
  const dg = new THREE.ExtrudeGeometry(sh, { depth: 3.0, bevelEnabled: false }); dg.rotateX(-Math.PI / 2); dg.translate(0, dy - 3.0, 0);
  const deck = new THREE.Mesh(dg, deckMaterial()); deck.receiveShadow = true; deck.name = "pool-deck"; group.add(deck);
  platforms.push({ poly: L.deck, y: dy });
  // ---------- pool shell: pale plaster floor + walls with a navy waterline tile band, caustics ----------
  const plaster = std({ color: "#dcefee", roughness: 0.55 }); addCaustics(plaster, time, y, 1.6);
  const tileBand = std({ color: "#1d3d66", roughness: 0.25, metalness: 0.1 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(L.hl * 2, L.hw * 2), plaster); floor.rotation.x = -Math.PI / 2; floor.position.copy(W(ce, cn, L.floor)); floor.receiveShadow = true; group.add(floor);
  const wall = (len: number, h: number, x: number, z: number, ry: number, yy: number, m: THREE.Material) => { const w = new THREE.Mesh(new THREE.PlaneGeometry(len, h), m); w.position.set(x, yy, z); w.rotation.y = ry; w.receiveShadow = true; group.add(w); };
  const wh = dy - L.floor;
  wall(L.hl * 2, wh, ce, -n1, Math.PI, L.floor + wh / 2, plaster); wall(L.hl * 2, wh, ce, -n0, 0, L.floor + wh / 2, plaster);
  wall(L.hw * 2, wh, e0, -cn, Math.PI / 2, L.floor + wh / 2, plaster); wall(L.hw * 2, wh, e1, -cn, -Math.PI / 2, L.floor + wh / 2, plaster);
  wall(L.hl * 2, 0.16, ce, -n1 + 0.005, Math.PI, y + 0.02, tileBand); wall(L.hl * 2, 0.16, ce, -n0 - 0.005, 0, y + 0.02, tileBand);
  wall(L.hw * 2, 0.16, e0 + 0.005, -cn, Math.PI / 2, y + 0.02, tileBand); wall(L.hw * 2, 0.16, e1 - 0.005, -cn, -Math.PI / 2, y + 0.02, tileBand);
  platforms.push({ poly: [[e0, n0], [e1, n0], [e1, n1], [e0, n1], [e0, n0]], y: L.floor });
  // lap lanes: navy floor lines with T ends
  const navy = std({ color: "#14284f", roughness: 0.5 }); addCaustics(navy, time, y, 0.8);
  for (const ln of L.lanes) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(L.hl * 2 - 4, 0.25), navy); s.rotation.x = -Math.PI / 2; s.position.copy(W(ce, ln, L.floor + 0.01)); group.add(s);
    for (const sx of [-1, 1]) { const t = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.9), navy); t.rotation.x = -Math.PI / 2; t.position.copy(W(ce + sx * (L.hl - 2), ln, L.floor + 0.012)); group.add(t); }
  }
  // entry steps: cream-nosed submerged treads
  const tread = std({ color: "#e9efea", roughness: 0.6 }); addCaustics(tread, time, y, 1.2);
  const nose = std({ color: "#25456e", roughness: 0.4 });
  L.steps.forEach((r, k) => {
    const top = L.stepY[k]!, h = top - L.floor;
    const m = new THREE.Mesh(new THREE.BoxGeometry(r.hl * 2, h, r.hw * 2), tread); m.position.copy(W(r.c[0], r.c[1], L.floor + h / 2)); m.receiveShadow = true; group.add(m);
    const ns = new THREE.Mesh(new THREE.BoxGeometry(r.hl * 2, 0.012, 0.06), nose); ns.position.copy(W(r.c[0], r.c[1] - r.hw + 0.03, top + 0.006)); group.add(ns);
  });
  for (let k = L.steps.length - 1; k >= 0; k--) platforms.unshift({ rect: L.steps[k]!, y: L.stepY[k]! });
  // brushed stainless handrails curving from the deck down into the steps
  const steel = std({ color: "#d6d9dc", roughness: 0.22, metalness: 1 });
  for (const off of [-1.6, 1.6]) {
    const ex = L.steps[0]!.c[0] + off, top = n1 + 0.9;
    const curve = new THREE.CatmullRomCurve3([W(ex, top, dy), W(ex, top, dy + 0.85), W(ex, n1 - 0.1, dy + 0.9), W(ex, n1 - 1.0, y + 0.2), W(ex, n1 - 1.5, L.stepY[3]!)]);
    const tm = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.024, 10), steel); tm.castShadow = true; group.add(tm);
  }
  // lane ropes: white / navy buoy discs (centre white run, navy ends)
  const buoy = new THREE.CylinderGeometry(0.075, 0.075, 0.11, 14); buoy.rotateZ(Math.PI / 2);
  const ropeM = std({ color: 0xffffff, roughness: 0.35 });
  const per = Math.floor((L.hl * 2 - 0.2) / 0.12);
  const ropes = new THREE.InstancedMesh(buoy, ropeM, per * L.ropes.length);
  const m4 = new THREE.Matrix4(), cWhite = new THREE.Color("#f1f3f5"), cNavy = new THREE.Color("#1a2c57"), cRed = new THREE.Color("#a3262a");
  L.ropes.forEach((rn, ri) => { for (let i = 0; i < per; i++) { const e = e0 + 0.1 + i * 0.12; m4.makeTranslation(e, y + 0.035, -rn); ropes.setMatrixAt(ri * per + i, m4); const end = i < per * 0.12 || i > per * 0.88; ropes.setColorAt(ri * per + i, end ? cRed : Math.floor(i / 4) % 2 ? cNavy : cWhite); } });
  ropes.castShadow = true; group.add(ropes);
  // ---------- water: main pool + spa ----------
  const wm = waterMaterial("pool", time);
  const wgeo = waterGeometry([[e0, n0], [e1, n0], [e1, n1], [e0, n1], [e0, n0]], y, (e, n) => { for (let k = 0; k < L.steps.length; k++) { const r = L.steps[k]!; if (Math.abs(e - r.c[0]) <= r.hl && Math.abs(n - r.c[1]) <= r.hw) return L.stepY[k]!; } return L.floor; }, 0.5, 0);
  const water = new THREE.Mesh(wgeo, wm); water.name = "pool-water"; water.renderOrder = 2; group.add(water);
  // spa: raised cream-coping tub, steps, warm bubbling water
  const spaFloor = y - 0.85;
  const spaShell = new THREE.Mesh(new THREE.BoxGeometry(S.hl * 2, dy - spaFloor, S.hw * 2), std({ color: "#cfe6e6", roughness: 0.5, side: THREE.BackSide })); spaShell.position.copy(W(S.c[0], S.c[1], (dy + spaFloor) / 2)); group.add(spaShell);
  const spaBench = new THREE.Mesh(new THREE.BoxGeometry(S.hl * 2 - 0.2, 0.42, 0.45), plaster); spaBench.position.copy(W(S.c[0], S.c[1] + S.hw - 0.25, spaFloor + 0.21)); group.add(spaBench);
  const swm = waterMaterial("spa", time);
  const sgeo = waterGeometry([[S.c[0] - S.hl, S.c[1] - S.hw], [S.c[0] + S.hl, S.c[1] - S.hw], [S.c[0] + S.hl, S.c[1] + S.hw], [S.c[0] - S.hl, S.c[1] + S.hw], [S.c[0] - S.hl, S.c[1] - S.hw]], y + 0.05, () => spaFloor, 0.3, 0);
  const spaW = new THREE.Mesh(sgeo, swm); spaW.name = "spa-water"; spaW.renderOrder = 2; group.add(spaW);
  platforms.unshift({ rect: S, y: spaFloor });
  // ---------- pale-cream bullnose coping ----------
  const cop = std({ color: "#e8dcc4", roughness: 0.7 });
  const coping = (a: number, b: number, c: number, dd: number, w: number, h: number) => {
    for (const [x, z, lx, lz] of [[(a + b) / 2, c - w / 2, b - a + 2 * w, w], [(a + b) / 2, dd + w / 2, b - a + 2 * w, w], [a - w / 2, (c + dd) / 2, w, dd - c], [b + w / 2, (c + dd) / 2, w, dd - c]] as const) {
      const g = new THREE.BoxGeometry(lx, h, lz); const m = new THREE.Mesh(g, cop); m.position.copy(W(x, z, dy + h / 2 - 0.02)); m.castShadow = m.receiveShadow = true; group.add(m);
    }
  };
  coping(e0, e1, n0, n1, 0.42, 0.06);
  coping(S.c[0] - S.hl, S.c[0] + S.hl, S.c[1] - S.hw, S.c[1] + S.hw, 0.38, 0.32);
  for (const [a, b] of [[[S.c[0] - S.hl - 0.4, S.c[1] - S.hw - 0.4], [S.c[0] + S.hl + 0.4, S.c[1] - S.hw - 0.4]], [[S.c[0] - S.hl - 0.4, S.c[1] + S.hw + 0.4], [S.c[0] + S.hl + 0.4, S.c[1] + S.hw + 0.4]], [[S.c[0] - S.hl - 0.4, S.c[1] - S.hw - 0.4], [S.c[0] - S.hl - 0.4, S.c[1] + S.hw + 0.4]], [[S.c[0] + S.hl + 0.4, S.c[1] - S.hw - 0.4], [S.c[0] + S.hl + 0.4, S.c[1] + S.hw + 0.4]]] as [EN, EN][]) col.addWall(a, b, 0.2, "spa-coping");
  // ---------- boulder + river-gravel island with feather-reed grass ----------
  const gravelM = std({ color: 0xffffff, roughness: 0.92 });
  gravelM.onBeforeCompile = (s2) => {
    s2.vertexShader = s2.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vGw;").replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvGw = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    s2.fragmentShader = s2.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vGw;\n" + OW_NOISE_GLSL)
      .replace("#include <map_fragment>", "#include <map_fragment>\n{ vec2 p = vGw.xz * 9.0; vec2 i = floor(p), f = fract(p); float m = 9.0; float id = 0.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 o = vec2(owH(i + g), owH(i + g + 9.1)); float dd = length(g + o - f); if (dd < m) { m = dd; id = owH(i + g + 2.3); } } float peb = smoothstep(0.62, 0.3, m); vec3 stone = mix(vec3(0.19, 0.19, 0.18), vec3(0.42, 0.4, 0.37), id); diffuseColor.rgb = mix(vec3(0.07, 0.065, 0.06), stone * (0.75 + 0.35 * (1.0 - m)), peb); }");
  };
  const ig = new THREE.CircleGeometry(1, 40); ig.rotateX(-Math.PI / 2); ig.scale(isl.rx, 1, isl.rn);
  const iMesh = new THREE.Mesh(ig, gravelM); iMesh.position.copy(W(isl.c[0], isl.c[1], dy + 0.03)); iMesh.receiveShadow = true; group.add(iMesh);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 48), cop); rim.rotation.x = Math.PI / 2; rim.scale.set(isl.rx, isl.rn, 1); rim.position.copy(W(isl.c[0], isl.c[1], dy + 0.02)); group.add(rim);
  const granite = std({ color: "#b4a58a", roughness: 0.88 });
  const bgeo = (seed: number) => { const g = new THREE.IcosahedronGeometry(1, 3); const p = g.getAttribute("position") as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { const x = p.getX(i), yy = p.getY(i), z = p.getZ(i); const k = 1 + (h2(x * 3 + seed, z * 3) - 0.5) * 0.18 + Math.sin(x * 2.1 + seed) * 0.06; p.setXYZ(i, x * k, Math.max(-0.2, yy) * k * 0.62, z * k); } g.computeVertexNormals(); return g; };
  const boulders: [number, number, number][] = [[-0.55, 0.2, 1.05], [0.35, -0.35, 0.9], [0.1, 0.55, 0.75], [-0.1, -0.7, 0.6], [0.65, 0.4, 0.55], [-0.75, -0.45, 0.62], [0.8, -0.6, 0.45]];
  boulders.forEach(([u, v, s], i) => {
    const e = isl.c[0] + u * isl.rx, n = isl.c[1] + v * isl.rn;
    const b = new THREE.Mesh(bgeo(i * 1.7), granite); b.scale.set(s * 1.1, s, s * 0.95); b.rotation.y = h2(i, 2) * 6.28; b.position.copy(W(e, n, dy - 0.05)); b.castShadow = b.receiveShadow = true; group.add(b);
    col.addCircle(e, n, s * 0.9, "boulder");
  });
  const gardenBoulder = (e: number, n: number, s: number, i: number, yy: number) => { const b = new THREE.Mesh(bgeo(i * 3.3 + 11), granite); b.scale.set(s * 1.15, s, s); b.rotation.y = h2(i, 7) * 6.28; b.position.copy(W(e, n, yy - 0.08)); b.castShadow = b.receiveShadow = true; group.add(b); };
  // ---------- feather-reed grass clumps (instanced): island, garden terraces, pavilion planters ----------
  const reedSpots: { e: number; n: number; y: number; s: number }[] = [];
  for (let k = 0; k < 9; k++) { const a = h2(k, 4.4) * 6.28, r = 0.4 + h2(k, 5.5) * 0.5; reedSpots.push({ e: isl.c[0] + Math.cos(a) * r * isl.rx, n: isl.c[1] + Math.sin(a) * r * isl.rn, y: dy, s: 0.9 + h2(k, 6.6) * 0.4 }); }
  const [g0, g1] = L.gardenN, ge0 = L.deck[0]![0], ge1 = L.deck[1]![0];
  const gY = (e: number, n: number) => Math.min(dy - 0.1, ground(e, n));
  const shrubs: { e: number; n: number; y: number; s: number }[] = [], flowers: { e: number; n: number; y: number }[] = [];
  for (let e = ge0 + 0.6; e < ge1 - 0.4; e += 0.95) {
    const r = h2(e, 1.1);
    const terrace = r < 0.5 ? g1 - 0.7 : g0 + 0.9;
    if (r < 0.62) reedSpots.push({ e: e + (h2(e, 3) - 0.5) * 0.4, n: g1 - 0.6 + (h2(e, 9) - 0.5) * 0.3, y: dy - 0.12, s: 1.0 + h2(e, 4) * 0.35 });
    if (h2(e, 2.2) < 0.55) shrubs.push({ e: e + 0.4, n: terrace - 0.2 + (h2(e, 8) - 0.5) * 0.8, y: gY(e, terrace) , s: 0.45 + h2(e, 5) * 0.35 });
    for (let k = 0; k < 4; k++) flowers.push({ e: e + h2(e, k) * 0.9, n: g0 + 0.3 + h2(k, e) * (g1 - g0 - 0.8), y: 0 });
    if (h2(e, 6.1) < 0.12) gardenBoulder(e, g0 + 1.2 + h2(e, 2) * 1.2, 0.45 + h2(e, 3) * 0.4, Math.floor(e), gY(e, g0 + 1.5));
  }
  for (const f of flowers) f.y = gY(f.e, f.n);
  const reed = (() => {
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 26; i++) { const a = h2(i, 1) * 6.28, r = h2(i, 2) * 0.16, h = 0.9 + h2(i, 3) * 0.55; const b = new THREE.PlaneGeometry(0.018, h, 1, 3); b.translate(0, h / 2, 0); const p = b.getAttribute("position") as THREE.BufferAttribute; for (let k = 0; k < p.count; k++) { const t = p.getY(k) / h; p.setX(k, p.getX(k) + Math.cos(a) * (r + t * t * 0.12)); p.setZ(k, p.getZ(k) + Math.sin(a) * (r + t * t * 0.12)); } b.rotateY(a); parts.push(b); }
    for (let i = 0; i < 9; i++) { const a = h2(i, 7) * 6.28, r = h2(i, 8) * 0.1, h = 1.35 + h2(i, 9) * 0.3; const pl = new THREE.PlaneGeometry(0.06, 0.34); pl.translate(Math.cos(a) * r, h, Math.sin(a) * r); pl.rotateY(a); parts.push(pl); }
    return mergeGeometries(parts)!;
  })();
  const reedM = std({ color: "#c4a160", roughness: 0.75, side: THREE.DoubleSide });
  const reeds = new THREE.InstancedMesh(reed, reedM, reedSpots.length);
  const q = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  reedSpots.forEach((r, i) => { q.setFromAxisAngle(up, h2(i, 3) * 6.28); reeds.setMatrixAt(i, m4.compose(W(r.e, r.n, r.y), q, sc.setScalar(r.s))); });
  reeds.castShadow = true; reeds.receiveShadow = true; group.add(reeds);
  const leafTex = canvasTex(128, 128, (g) => { g.clearRect(0, 0, 128, 128); for (let i = 0; i < 260; i++) { const x = Math.random() * 128, yy = Math.random() * 128; if (Math.hypot(x - 64, yy - 64) > 60) continue; const c = 60 + Math.random() * 70; g.fillStyle = "rgb(" + (c * 0.5) + "," + c + "," + (c * 0.35) + ")"; g.beginPath(); g.ellipse(x, yy, 4, 2.2, Math.random() * 3, 0, 7); g.fill(); } }, true);
  if (leafTex) { leafTex.wrapS = leafTex.wrapT = THREE.ClampToEdgeWrapping; }
  const shrubG = (() => { const parts: THREE.BufferGeometry[] = []; for (let k = 0; k < 3; k++) { const p = new THREE.PlaneGeometry(1.1, 0.9); p.translate(0, 0.42, 0); p.rotateY((k * Math.PI) / 3); parts.push(p); } const top = new THREE.PlaneGeometry(1.0, 1.0); top.rotateX(-Math.PI / 2); top.translate(0, 0.62, 0); parts.push(top); return mergeGeometries(parts)!; })();
  const shrubM = std({ map: leafTex ?? undefined, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.8, color: "#9fc27a" });
  const sh2 = new THREE.InstancedMesh(shrubG, shrubM, Math.max(1, shrubs.length));
  shrubs.forEach((s, i) => { q.setFromAxisAngle(up, h2(i, 5) * 6.28); sh2.setMatrixAt(i, m4.compose(W(s.e, s.n, s.y), q, sc.set(s.s * 1.3, s.s, s.s * 1.3))); }); sh2.count = shrubs.length;
  sh2.castShadow = true; group.add(sh2);
  const flG = new THREE.IcosahedronGeometry(0.05, 0); flG.translate(0, 0.32, 0);
  const fl = new THREE.InstancedMesh(flG, std({ color: "#e8c22c", roughness: 0.6, emissive: "#3a2a00", emissiveIntensity: 0.2 }), flowers.length);
  flowers.forEach((f, i) => fl.setMatrixAt(i, m4.makeTranslation(f.e, f.y + h2(i, 1) * 0.15, -f.n))); group.add(fl);
  // terraced garden: two low dry-stack stone retaining walls stepping down to the lawn
  const stone = stoneMat();
  for (const [nn, hh] of [[g1 - 0.05, 0.45], [g0 + 1.6, 0.4]] as const) {
    const wl = new THREE.Mesh(new THREE.BoxGeometry(ge1 - ge0, hh + 1.2, 0.45), stone); wl.position.copy(W((ge0 + ge1) / 2, nn, dy - 0.1 - (nn < g1 - 1 ? 0.45 : 0) - 0.6 + hh / 2)); wl.castShadow = wl.receiveShadow = true; group.add(wl);
  }
  // dark metal perimeter fence along the lawn edge
  const fenceM = std({ color: "#1d1f1f", roughness: 0.45, metalness: 0.7 });
  const pick = new THREE.BoxGeometry(0.025, 1.15, 0.025);
  const nP = Math.floor((ge1 - ge0) / 0.13);
  const pk = new THREE.InstancedMesh(pick, fenceM, nP);
  for (let i = 0; i < nP; i++) { const e = ge0 + i * 0.13; pk.setMatrixAt(i, m4.makeTranslation(e, ground(e, L.fenceN) + 0.6, -L.fenceN)); }
  pk.castShadow = true; group.add(pk);
  for (const hh of [0.12, 1.12]) { const r = new THREE.Mesh(new THREE.BoxGeometry(ge1 - ge0, 0.04, 0.04), fenceM); r.position.copy(W((ge0 + ge1) / 2, L.fenceN, ground((ge0 + ge1) / 2, L.fenceN) + hh)); group.add(r); }
  col.addWall([ge0, L.fenceN], [ge1, L.fenceN], 0.06, "fence");
  // ---------- loungers, umbrellas, dining sets ----------
  const bronze = std({ color: "#3b2d22", roughness: 0.42, metalness: 0.75 }), cushion = std({ color: "#1d2c5a", roughness: 0.82 }), canvasM = std({ color: "#c7ae82", roughness: 0.85, side: THREE.DoubleSide });
  const [lf, lc] = lounger(bronze, cushion);
  const lfm = new THREE.InstancedMesh(lf, bronze, L.loungers.length), lcm = new THREE.InstancedMesh(lc, cushion, L.loungers.length);
  L.loungers.forEach((l, i) => {
    q.setFromAxisAngle(up, l.heading * Math.PI / 180);
    m4.compose(W(l.e, l.n, dy), q, sc.set(1, 1, 1)); lfm.setMatrixAt(i, m4); lcm.setMatrixAt(i, m4);
    col.addRect({ c: [l.e, l.n], ang: Math.PI / 2, hl: 1.0, hw: 0.36 }, "lounger");
  });
  for (const m of [lfm, lcm]) { m.castShadow = true; m.receiveShadow = true; group.add(m); }
  const umbrellaGroups: THREE.Group[] = [];
  const umbrella = (e: number, n: number, yy: number, tilt = 0) => {
    const u = new THREE.Group(); u.position.copy(W(e, n, yy));
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.62), bronze); base.position.y = 0.06; u.add(base);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.55, 10), bronze); pole.position.y = 1.3; u.add(pole);
    const cg = new THREE.ConeGeometry(1.45, 0.42, 8, 2, true); const p = cg.getAttribute("position") as THREE.BufferAttribute; for (let k = 0; k < p.count; k++) { const r = Math.hypot(p.getX(k), p.getZ(k)); if (r > 1.2) p.setY(k, p.getY(k) - 0.06); } cg.computeVertexNormals();
    const top = new THREE.Mesh(cg, canvasM); top.position.y = 2.55; top.rotation.z = tilt; top.castShadow = true; u.add(top);
    const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.15, 8), bronze); fin.position.y = 2.82; u.add(fin);
    group.add(u); col.addCircle(e, n, 0.34, "umbrella"); umbrellaGroups.push(u);
  };
  for (const [e, n] of L.umbrellas) umbrella(e, n, dy);
  const tableTop = new THREE.CylinderGeometry(0.5, 0.5, 0.04, 24), tableLeg = new THREE.CylinderGeometry(0.04, 0.22, 0.72, 10);
  for (const [e, n] of L.tables) {
    const t = new THREE.Group(); t.position.copy(W(e, n, dy));
    const top = new THREE.Mesh(tableTop, bronze); top.position.y = 0.74; t.add(top); const leg = new THREE.Mesh(tableLeg, bronze); leg.position.y = 0.36; t.add(leg);
    for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + 0.4; const ch = new THREE.Group(); ch.position.set(Math.cos(a) * 0.82, 0, Math.sin(a) * 0.82); ch.rotation.y = -a - Math.PI / 2;
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.44), cushion); seat.position.y = 0.46; ch.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.04), bronze); back.position.set(0, 0.72, 0.21); ch.add(back);
      for (const [lx, lz] of [[-0.2, -0.19], [0.2, -0.19], [-0.2, 0.19], [0.2, 0.19]] as const) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.46, 0.03), bronze); l.position.set(lx, 0.23, lz); ch.add(l); }
      t.add(ch); }
    t.traverse((o) => { o.castShadow = true; }); group.add(t);
    umbrella(e, n, dy); col.addCircle(e, n, 1.15, "dining");
  }
  // ---------- pool pavilion: charcoal standing-seam gable, heavy timber trusses, river-stone chimney ----------
  const P = L.pavilion, timber = std({ color: "#4a3324", roughness: 0.78 }), charcoal = standingSeam("#33373a", 0.42, 0.65);
  const pv = new THREE.Group(); pv.position.copy(W(P.c[0], P.c[1], dy)); group.add(pv);
  const eave = 3.4, rise = 2.9, pd = P.d + 2.5;
  const fz = (P.c[1] - P.front); // local +z toward the pool (south)
  const roof = gableRoof(P.w, pd, rise, charcoal, 0.7); roof.position.set(0, eave, fz - pd / 2); pv.add(roof);
  for (const x of [-P.w / 2 + 0.3, -P.w / 6, P.w / 6, P.w / 2 - 0.3]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.42, eave, 0.42), timber); post.position.set(x, eave / 2, fz); post.castShadow = true; pv.add(post); col.addCircle(P.c[0] + x, P.front, 0.3, "post"); const base = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.62), stone); base.position.set(x, 0.25, fz); pv.add(base); }
  // gable truss facing the pool: tie beam, rafters, king post, struts
  const beam = (len: number, x: number, yy: number, rz: number, w = 0.34) => { const b = new THREE.Mesh(new THREE.BoxGeometry(len, w, 0.36), timber); b.position.set(x, yy, fz + 0.05); b.rotation.z = rz; b.castShadow = true; pv.add(b); };
  const half = P.w / 2 + 0.7, ra = Math.atan2(rise, half), rl = Math.hypot(half, rise);
  beam(P.w + 1.2, 0, eave + 0.1, 0, 0.42); beam(rl, -half / 2, eave + rise / 2, ra); beam(rl, half / 2, eave + rise / 2, -ra);
  beam(rise, 0, eave + rise / 2, Math.PI / 2, 0.3); beam(Math.hypot(half * 0.5, rise * 0.55), -half * 0.25, eave + rise * 0.33, -Math.atan2(rise * 0.55, half * 0.5), 0.24); beam(Math.hypot(half * 0.5, rise * 0.55), half * 0.25, eave + rise * 0.33, Math.atan2(rise * 0.55, half * 0.5), 0.24);
  const gableFill = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-half + 0.4, 0), new THREE.Vector2(half - 0.4, 0), new THREE.Vector2(0, rise - 0.3)])), std({ color: "#1d1712", roughness: 0.6, emissive: "#3a2410", emissiveIntensity: 0.35, side: THREE.DoubleSide }));
  gableFill.position.set(0, eave + 0.15, fz - 0.4); pv.add(gableFill);
  // dark wood-clad back wall + warm lights
  const wallM = boardMat("#3a2a1e", "#20160f");
  const bw = new THREE.Mesh(new THREE.BoxGeometry(P.w, eave, 0.3), wallM); bw.position.set(0, eave / 2, fz - pd + 1.2); bw.receiveShadow = true; pv.add(bw);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(P.w, pd), boardMat("#7a5838", "#5a3e26", false)); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, eave - 0.02, fz - pd / 2); pv.add(ceil);
  // stacked river-stone fireplace + chimney rising through the roof
  const chStone = (stone as THREE.MeshStandardMaterial).clone(); (chStone as THREE.MeshStandardMaterial).color.multiplyScalar(0.62);
  const chH = eave + rise + 3.4;
  const ch = new THREE.Mesh(new THREE.BoxGeometry(2.7, chH, 1.8), chStone); ch.position.set(-P.w / 2 + 2.6, chH / 2, fz - pd + 2.1); ch.castShadow = true; ch.receiveShadow = true; pv.add(ch);
  const flue = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.6, 1.3), chStone); flue.position.set(ch.position.x, chH + 0.8, ch.position.z); flue.castShadow = true; pv.add(flue);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.2, 1.7), std({ color: "#3a3b3c", roughness: 0.5, metalness: 0.5 })); cap.position.set(ch.position.x, chH + 1.7, ch.position.z); cap.castShadow = true; pv.add(cap);
  const hearth = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.8), std({ color: "#120a05", emissive: "#ff7a2a", emissiveIntensity: 1.6 })); hearth.position.set(ch.position.x, 0.75, ch.position.z + 0.92); pv.add(hearth);
  col.addRect({ c: [P.c[0] + ch.position.x, P.c[1] - ch.position.z], ang: 0, hl: 1.35, hw: 0.9 }, "fireplace");
  // long charcoal shed roofs along the rest of the clubhouse south wall
  for (const [a, b] of [[L.deck[0]![0], P.c[0] - P.w / 2 - 0.6], [P.c[0] + P.w / 2 + 0.6, L.bar.e0]] as const) {
    if (b - a < 1) continue;
    const s = new THREE.Mesh(new THREE.BoxGeometry(b - a, 0.14, 3.2), charcoal); s.position.copy(W((a + b) / 2, P.front + 1.2, dy + 3.1)); s.rotation.x = -0.22; s.castShadow = true; group.add(s);
    for (let e = a + 0.4; e <= b; e += 3.6) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.9, 0.28), timber); p.position.copy(W(e, P.front - 0.1, dy + 1.45)); p.castShadow = true; group.add(p); col.addCircle(e, P.front - 0.1, 0.22, "post"); }
  }
  // ---------- open-air poolside bar (pewter standing seam on timber posts) + cedar-shake lodge ----------
  const B = L.bar, pewter = standingSeam("#a9adb0", 0.3, 0.85), bm = (B.e0 + B.e1) / 2, bn = (B.n0 + B.n1) / 2, bh = 3.6;
  const barG = new THREE.Group(); barG.position.copy(W(B.e0, bn, dy)); group.add(barG);
  const ovW = 4.6, ovD = B.n1 - B.n0;
  const ov = new THREE.Mesh(new THREE.BoxGeometry(ovW + 0.8, 0.16, ovD + 0.8), pewter); ov.position.set(ovW / 2, bh + 0.25, 0); ov.rotation.z = 0.12; ov.castShadow = true; barG.add(ov);
  for (let k = 0; k <= 3; k++) { const z = -ovD / 2 + 0.3 + k * (ovD - 0.6) / 3; const p = new THREE.Mesh(new THREE.BoxGeometry(0.34, bh, 0.34), timber); p.position.set(0.25, bh / 2, z); p.castShadow = true; barG.add(p); col.addCircle(B.e0 + 0.25, bn - z, 0.25, "post"); }
  const counterTop = std({ color: "#5b3a22", roughness: 0.35, metalness: 0.05 }), counterFront = stoneMat();
  const counter = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.1, ovD - 3.2), counterFront); counter.position.set(2.1, 0.55, 0); counter.castShadow = counter.receiveShadow = true; barG.add(counter);
  const ctop = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.07, ovD - 3.0), counterTop); ctop.position.set(2.05, 1.14, 0); barG.add(ctop);
  col.addRect({ c: [B.e0 + 2.1, bn], ang: Math.PI / 2, hl: (ovD - 3.2) / 2, hw: 0.4 }, "bar-counter");
  for (let z = -ovD / 2 + 2.2; z <= ovD / 2 - 2.2; z += 0.85) { const st = new THREE.Group(); st.position.set(1.25, 0, z); const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.08, 16), std({ color: "#6b4226", roughness: 0.5 })); seat.position.y = 0.78; st.add(seat); const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.78, 8), bronze); leg.position.y = 0.39; st.add(leg); const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.012, 6, 16), bronze); ring.rotation.x = Math.PI / 2; ring.position.y = 0.3; st.add(ring); st.traverse((o) => { o.castShadow = true; }); barG.add(st); }
  // back bar: shelves of warm-lit bottles + a server
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.0, ovD - 3), boardMat("#3a2a1e", "#20160f")); shelf.position.set(3.9, 1.3, 0); barG.add(shelf);
  const bottleG = new THREE.CylinderGeometry(0.035, 0.04, 0.3, 8);
  const bottles = new THREE.InstancedMesh(bottleG, std({ color: 0xffffff, roughness: 0.15, metalness: 0.1, emissive: "#3a1e05", emissiveIntensity: 0.6 }), 60);
  const bc = [new THREE.Color("#7a3a12"), new THREE.Color("#2f5a2a"), new THREE.Color("#c9a44a"), new THREE.Color("#5a1a1a"), new THREE.Color("#d8d4c8")];
  for (let i = 0; i < 60; i++) { bottles.setMatrixAt(i, m4.makeTranslation(3.65, 0.9 + Math.floor(i / 30) * 0.6, -ovD / 2 + 1.7 + (i % 30) * ((ovD - 3.4) / 30))); bottles.setColorAt(i, bc[i % 5]!); }
  barG.add(bottles);
  const server = new THREE.Group(); server.position.set(3.0, 0, -0.8); server.rotation.y = -Math.PI / 2;
  const skin = std({ color: "#c58f6b", roughness: 0.6 }), shirt = std({ color: "#f2f0ea", roughness: 0.8 }), apron = std({ color: "#1d1b1a", roughness: 0.8 });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.55, 6, 12), shirt); torso.position.y = 1.32; server.add(torso);
  const ap = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.24, 0.62, 14, 1, true, -1.2, 2.4), apron); ap.position.y = 1.05; server.add(ap);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 18, 14), skin); head.scale.set(1, 1.15, 1.05); head.position.y = 1.86; server.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 10, 0, Math.PI * 2, 0, 1.4), std({ color: "#2a1c12", roughness: 0.9 })); hair.position.y = 1.9; server.add(hair);
  for (const s of [-1, 1]) { const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.45, 4, 8), shirt); arm.position.set(s * 0.27, 1.3, 0.08); arm.rotation.x = -0.5; server.add(arm); }
  const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.14, 0.85, 12), apron); legs.position.y = 0.45; server.add(legs);
  server.traverse((o) => { o.castShadow = true; }); barG.add(server);
  void loader?.swapInto(server, "bartender", { faceMinusZ: false });
  // cedar-shake lodge behind the bar
  const lodgeE0 = B.e0 + ovW, lodgeW = B.e1 - lodgeE0 + 6;
  const lodge = new THREE.Group(); lodge.position.copy(W(lodgeE0 + lodgeW / 2, bn, dy)); group.add(lodge);
  const lw = new THREE.Mesh(new THREE.BoxGeometry(lodgeW, 4.2, ovD + 4), boardMat("#4a3324", "#2a1c12")); lw.position.y = 2.1; lw.castShadow = lw.receiveShadow = true; lodge.add(lw);
  const lroof = gableRoof(ovD + 4, lodgeW, 3.4, shakeMat(), 0.9); lroof.rotation.y = Math.PI / 2; lroof.position.y = 4.2; lodge.add(lroof);
  for (let z = -ovD / 2; z <= ovD / 2; z += 2.6) { const w = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.6), std({ color: "#1b140d", emissive: "#ffcf8a", emissiveIntensity: 0.55, roughness: 0.2 })); w.position.set(-lodgeW / 2 - 0.05, 2.0, z); (w.material as THREE.MeshStandardMaterial).polygonOffset = true; (w.material as THREE.MeshStandardMaterial).polygonOffsetFactor = -2; w.rotation.y = -Math.PI / 2; lodge.add(w); }
  col.addRect({ c: [lodgeE0 + lodgeW / 2, bn], ang: 0, hl: lodgeW / 2, hw: (ovD + 4) / 2 }, "lodge");
  // ---------- aspens framing the near corner + garden ----------
  const barkT = canvasTex(64, 256, (g) => { g.fillStyle = "#e8e6df"; g.fillRect(0, 0, 64, 256); for (let i = 0; i < 40; i++) { g.fillStyle = "rgba(30,28,25," + (0.4 + Math.random() * 0.5).toFixed(2) + ")"; g.fillRect(Math.random() * 64, Math.random() * 256, 6 + Math.random() * 14, 1 + Math.random() * 3); } });
  const barkM = std({ map: barkT ?? undefined, color: barkT ? "#ffffff" : "#e6e3da", roughness: 0.7 });
  const aspenLeafT = canvasTex(128, 128, (g) => { g.clearRect(0, 0, 128, 128); for (let i = 0; i < 520; i++) { const x = Math.random() * 128, yy = Math.random() * 128; if (Math.hypot(x - 64, yy - 64) > 62) continue; const c = 0.6 + Math.random() * 0.5; g.fillStyle = "rgb(" + Math.round(150 * c) + "," + Math.round(175 * c) + "," + Math.round(70 * c) + ")"; g.beginPath(); g.arc(x, yy, 2.4 + Math.random() * 1.5, 0, 7); g.fill(); } });
  if (aspenLeafT) aspenLeafT.wrapS = aspenLeafT.wrapT = THREE.ClampToEdgeWrapping;
  const leafM = std({ map: aspenLeafT ?? undefined, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.65, color: "#ffffff" });
  const aspens: EN[] = [[L.deck[0]![0] - 2.2, L.deck[0]![1] + 2.0], [L.deck[0]![0] - 3.8, L.deck[0]![1] + 5.5], [L.deck[0]![0] - 1.6, L.deck[0]![1] - 2.6], [L.deck[0]![0] + 6, L.fenceN - 2.2], [L.deck[0]![0] + 15, L.fenceN - 2.8], [L.deck[1]![0] - 4, L.fenceN - 2.4]];
  aspens.forEach(([e, n], i) => {
    const t = new THREE.Group(); const yy = ground(e, n); t.position.copy(W(e, n, yy - 0.1));
    const H = 9 + h2(i, 2) * 4;
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, H, 10), barkM); tr.position.y = H / 2; tr.rotation.z = (h2(i, 3) - 0.5) * 0.08; tr.castShadow = true; t.add(tr);
    for (let k = 0; k < 9; k++) { const a = h2(i * 10 + k, 1) * 6.28, hh = H * (0.45 + h2(k, i) * 0.5), r = 0.6 + h2(i, k) * 1.3; const pl = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2), leafM); pl.position.set(Math.cos(a) * r * 0.6, hh, Math.sin(a) * r * 0.6); pl.rotation.set(h2(k, 3) * 1.2 - 0.6, a, h2(k, 5) - 0.5); pl.castShadow = true; t.add(pl); }
    group.add(t); col.addCircle(e, n, 0.25, "aspen");
  });
  // Blender navy chaise + khaki umbrella (one file): split by material, instance the chaise on every lounger slot
  void loader?.load("loungeChair").then((src) => {
    if (!src) return;
    const umb = (nm: string) => nm.includes("umbrella");
    const lm = meshesByMaterial(src, (nm) => !umb(nm) && !nm.includes("teak")), um = meshesByMaterial(src, umb);
    if (lm.length) {
      const lp = extractProp(lm);
      const geos = (lp.group.children as THREE.Mesh[]).map((c) => c.geometry);
      if (lp.size.x > lp.size.z) for (const g of geos) g.rotateY(Math.PI / 2);
      // head (raised back) toward +Z like the procedural chaise
      let hiP = -1e9, hiN = -1e9;
      for (const g of geos) { const p = g.getAttribute("position") as THREE.BufferAttribute; for (let k = 0; k < p.count; k++) { const yy = p.getY(k); if (p.getZ(k) > 0) hiP = Math.max(hiP, yy); else hiN = Math.max(hiN, yy); } }
      if (hiN > hiP) for (const g of geos) g.rotateY(Math.PI);
      const len = Math.max(lp.size.x, lp.size.z), s = 2.0 / len;
      for (const g of geos) { g.scale(s, s, s); g.computeBoundingSphere(); }
      (lp.group.children as THREE.Mesh[]).forEach((c) => {
        const im = new THREE.InstancedMesh(c.geometry, c.material, L.loungers.length);
        L.loungers.forEach((l, i) => { q.setFromAxisAngle(up, l.heading * Math.PI / 180); im.setMatrixAt(i, m4.compose(W(l.e, l.n, dy), q, sc.set(1, 1, 1))); });
        im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); im.name = "hero-lounger"; group.add(im);
      });
      lfm.visible = false; lcm.visible = false;
    }
    if (um.length) {
      const up2 = extractProp(um);
      for (const u of umbrellaGroups) { const h = up2.group.clone(); h.position.copy(u.position); group.add(h); u.visible = false; }
    }
  });
  const update = (_dt: number, t: number) => { time.value = t; };
  return { group, layout: L, platforms, update };
}
