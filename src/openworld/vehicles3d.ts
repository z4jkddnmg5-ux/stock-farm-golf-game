// Vehicle meshes: Montana ranch pickup (with an optional stainless Cybertruck skin) and a club golf cart.
// Models face -Z (north at heading 0); origin on the ground midway between the axles.
import * as THREE from "three";

const std = (color: string | number, rough = 0.6, metal = 0, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = true; b.receiveShadow = true; return b;
}
function wheel(r: number, w: number, tire: THREE.Material, rim: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 20), tire); t.rotation.z = Math.PI / 2; t.castShadow = true; g.add(t);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.62, w + 0.02, 12), rim); hub.rotation.z = Math.PI / 2; g.add(hub);
  for (let i = 0; i < 5; i++) { const s = box(w + 0.03, r * 0.12, r * 0.5, rim); s.rotation.x = (i / 5) * Math.PI * 2; g.add(s); }
  return g;
}
export interface VehicleMesh { root: THREE.Group; body: THREE.Group; wheels: THREE.Group[]; front: THREE.Group[]; radius: number; skins?: { ranch: THREE.Group; cyber: THREE.Group } }

export function buildTruck(): VehicleMesh {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const tire = std("#1b1b1b", 0.9), rim = std("#c9ccd0", 0.3, 0.9);
  const wheels: THREE.Group[] = [], front: THREE.Group[] = [];
  const R = 0.42, wb = 3.7, tr = 1.75;
  for (const [z, f] of [[-wb / 2, true], [wb / 2, false]] as const) for (const x of [-tr / 2, tr / 2]) {
    const pivot = new THREE.Group(); pivot.position.set(x, R, z);
    const w = wheel(R, 0.32, tire, rim); pivot.add(w); root.add(pivot); wheels.push(w); if (f) front.push(pivot);
  }
  // --- ranch pickup: deep pine-green two-tone with brass pinstripe, chrome grille, wooden bed rails ---
  const ranch = new THREE.Group();
  const paint = std("#1f3a2b", 0.32, 0.5, { envMapIntensity: 1.2 }), lower = std("#cdbf9f", 0.45, 0.3), chrome = std("#e8e8e8", 0.15, 1), glass = std("#1d2a33", 0.05, 0.2, { transparent: true, opacity: 0.75 });
  const dark = std("#141414", 0.7), wood = std("#6b4423", 0.8), brass = std("#c9a45c", 0.3, 1);
  ranch.add(box(2.05, 0.62, 5.7, paint, 0, 1.02, 0));          // body tub
  ranch.add(box(2.07, 0.24, 5.74, lower, 0, 0.66, 0));         // two-tone rocker
  ranch.add(box(2.08, 0.035, 5.72, brass, 0, 1.18, 0));        // brass pinstripe
  ranch.add(box(1.95, 0.85, 2.15, paint, 0, 1.75, -0.25));     // cab
  ranch.add(box(1.97, 0.62, 2.0, glass, 0, 1.82, -0.25));      // side glass band
  const ws = box(1.85, 0.75, 0.06, glass, 0, 1.78, -1.38); ws.rotation.x = -0.45; ranch.add(ws);
  ranch.add(box(1.9, 0.5, 0.06, glass, 0, 1.85, 0.84));
  ranch.add(box(1.97, 0.05, 2.1, paint, 0, 2.19, -0.25));
  ranch.add(box(1.85, 0.55, 0.08, chrome, 0, 1.0, -2.88));     // grille
  for (let i = 0; i < 5; i++) ranch.add(box(1.7, 0.04, 0.1, dark, 0, 0.82 + i * 0.09, -2.9));
  ranch.add(box(2.1, 0.18, 0.22, chrome, 0, 0.62, -2.92));     // bumper
  ranch.add(box(2.1, 0.18, 0.22, chrome, 0, 0.62, 2.9));
  for (const x of [-0.75, 0.75]) { const hl = box(0.32, 0.22, 0.05, std("#fff7e0", 0.2, 0, { emissive: "#fff2c8", emissiveIntensity: 0.6 }), x, 1.05, -2.93); ranch.add(hl); ranch.add(box(0.22, 0.3, 0.05, std("#9b1a12", 0.3, 0, { emissive: "#600", emissiveIntensity: 0.4 }), x * 1.2, 1.05, 2.88)); }
  ranch.add(box(1.85, 0.08, 2.4, dark, 0, 1.33, 1.6));          // bed floor
  for (const x of [-0.98, 0.98]) ranch.add(box(0.08, 0.22, 2.4, wood, x, 1.62, 1.6)); // wooden stake rails
  ranch.add(box(1.96, 0.22, 0.08, wood, 0, 1.62, 2.78));
  for (const s of [-1, 1]) ranch.add(box(0.12, 0.2, 0.08, chrome, s * 1.02, 1.6, -0.9)); // mirrors
  body.add(ranch);
  // --- Cybertruck skin: brushed stainless wedge ---
  const cyber = new THREE.Group();
  const steel = std("#b9bcc0", 0.28, 1), black = std("#111", 0.6);
  const prof = new THREE.Shape(); // side profile (z forward = -x in shape coords)
  prof.moveTo(-2.95, 0.55); prof.lineTo(-2.95, 1.05); prof.lineTo(-0.35, 2.05); prof.lineTo(2.95, 1.45); prof.lineTo(2.95, 0.55); prof.lineTo(-2.95, 0.55);
  const pg = new THREE.ExtrudeGeometry(prof, { depth: 2.05, bevelEnabled: false });
  pg.translate(0, 0, -1.025); pg.rotateY(-Math.PI / 2); // shape x -> world z (nose at -z)
  const shell = new THREE.Mesh(pg, steel); shell.castShadow = true; cyber.add(shell);
  const glassC = std("#0d1218", 0.05, 0.4);
  const wsC = box(1.9, 0.04, 1.6, glassC, 0, 1.6, -1.6); wsC.rotation.x = -0.37; wsC.position.y = 1.58; cyber.add(wsC);
  cyber.add(box(1.92, 0.06, 0.05, std("#fff", 0.2, 0, { emissive: "#ffffff", emissiveIntensity: 1.2 }), 0, 1.03, -2.97)); // light bar
  cyber.add(box(1.92, 0.06, 0.05, std("#c00", 0.2, 0, { emissive: "#ff1a1a", emissiveIntensity: 1 }), 0, 1.4, 2.97));
  cyber.add(box(2.12, 0.3, 5.9, black, 0, 0.62, 0));
  cyber.visible = false;
  body.add(cyber);
  return { root, body, wheels, front, radius: R, skins: { ranch, cyber } };
}

export function buildCart(): VehicleMesh {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const tire = std("#1b1b1b", 0.9), rim = std("#ddd", 0.35, 0.7);
  const wheels: THREE.Group[] = [], front: THREE.Group[] = [];
  const R = 0.24, wb = 1.65, tr = 1.0;
  for (const [z, f] of [[-wb / 2, true], [wb / 2, false]] as const) for (const x of [-tr / 2, tr / 2]) {
    const pivot = new THREE.Group(); pivot.position.set(x, R, z);
    const w = wheel(R, 0.2, tire, rim); pivot.add(w); root.add(pivot); wheels.push(w); if (f) front.push(pivot);
  }
  const cream = std("#efe6d0", 0.35, 0.1), pine = std("#173326", 0.5), seat = std("#8a5a2b", 0.55), brass = std("#c9a45c", 0.3, 1), frame = std("#2a2a2a", 0.4, 0.6);
  body.add(box(1.15, 0.35, 2.3, cream, 0, 0.52, 0));
  body.add(box(1.12, 0.45, 0.55, cream, 0, 0.8, -0.95)); // nose cowl
  body.add(box(1.05, 0.12, 0.6, seat, 0, 0.82, 0.15));
  body.add(box(1.05, 0.5, 0.12, seat, 0, 1.1, 0.48));
  body.add(box(1.25, 0.06, 2.0, pine, 0, 2.0, 0.05)); // canopy roof
  body.add(box(1.27, 0.03, 2.02, brass, 0, 1.97, 0.05));
  for (const [x, z] of [[-0.55, -0.75], [0.55, -0.75], [-0.55, 0.85], [0.55, 0.85]] as const) body.add(box(0.05, 1.2, 0.05, frame, x, 1.4, z));
  const ws = box(1.08, 0.9, 0.02, std("#bcd", 0.05, 0, { transparent: true, opacity: 0.35 }), 0, 1.5, -0.78); ws.rotation.x = 0.1; body.add(ws);
  const sw = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.025, 8, 20), frame); sw.position.set(-0.25, 1.15, -0.45); sw.rotation.x = -1.0; body.add(sw);
  // bag well with a leather tour bag
  body.add(box(1.0, 0.1, 0.6, frame, 0, 0.75, 0.95));
  const bag = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.14, 0.9, 12), std("#6b3a1c", 0.5)); bag.position.set(-0.22, 1.2, 1.05); bag.rotation.x = 0.35; bag.castShadow = true; body.add(bag);
  for (let i = 0; i < 4; i++) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.25, 8), std(["#c9a45c", "#222", "#b8693d", "#eee"][i]!, 0.4)); c.position.set(-0.27 + (i % 2) * 0.09, 1.72, 0.95 + Math.floor(i / 2) * 0.08); body.add(c); }
  body.add(box(0.9, 0.12, 0.04, std("#10231a", 0.5), 0, 0.62, -1.17)); // "SF" badge plate
  return { root, body, wheels, front, radius: R };
}
