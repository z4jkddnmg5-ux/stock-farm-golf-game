// Enterable Stock Farm clubhouse: the log entry hallway and the bar (user photos, relayed descriptions).
// Separate Three.js scene in local metres: hallway x in [-2, 2], z 0 (front door) -> -10 (log archway);
// bar room x in [-4.5, 4.5], z -10 -> -17. First-person, 1.6 m/s, no vehicles inside.
import * as THREE from "three";
import * as T from "./textures";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
export type InteriorZone = "exit" | "bar" | null;
export interface Drink { id: string; name: string; note: string; color: string }
export const DRINKS: Drink[] = [
  { id: "huck", name: "Huckleberry Lemonade", note: "Montana huckleberries, fresh lemon", color: "#7a2b5c" },
  { id: "mule", name: "Montana Mule", note: "Vodka, ginger beer, lime, in copper", color: "#d8c08a" },
  { id: "oldf", name: "Old Fashioned", note: "Rye, bitters, orange peel", color: "#a4561e" },
  { id: "palmer", name: "Arnold Palmer", note: "Iced tea & lemonade, the 19th-hole classic", color: "#b07a2a" },
  { id: "ipa", name: "Local IPA", note: "Bitterroot Valley craft draft", color: "#d79a2b" },
];
/** walkable floor (pure; tested): hallway + bar room, keeping clear of the bar counter and banquettes */
export function interiorWalkable(x: number, z: number): boolean {
  const hall = Math.abs(x) <= 1.65 && z <= -0.35 && z >= -10.2;
  const bar = Math.abs(x) <= 4.15 && z <= -10 && z >= -14.45;
  const banquette = Math.abs(x) >= 2.6 && z >= -12.2 && z <= -10.1;
  return (hall || bar) && !banquette;
}
export function interiorZone(x: number, z: number): InteriorZone {
  if (z > -1.4 && Math.abs(x) < 1.6) return "exit";
  if (z < -13.3 && Math.abs(x) < 3.6) return "bar";
  return null;
}

/** walkable floor of the Blender clubhouse interior (hall 5.5 m wide, archway, bar room minus banquettes / stools) */
export function heroInteriorWalkable(x: number, z: number): boolean {
  const hall = Math.abs(x) <= 2.2 && z <= -0.35 && z >= -8.6;
  const arch = Math.abs(x) <= 1.4 && z <= -7.6 && z >= -9.0;
  const bar = Math.abs(x) <= 4.95 && z <= -8.6 && z >= -13.45;
  const banq = Math.abs(x) >= 3.55 && z <= -8.7 && z >= -13.9;
  return (hall || arch || (bar && !banq));
}
export function heroInteriorZone(x: number, z: number): InteriorZone {
  if (z > -1.4 && Math.abs(x) < 2) return "exit";
  if (z < -12.6 && Math.abs(x) < 4) return "bar";
  return null;
}

export class Interior {
  readonly scene = new THREE.Scene();
  private bartender = new THREE.Group();
  private arm = new THREE.Group();
  private glass: THREE.Mesh | null = null;
  private pourT = -1;
  private flames: THREE.Mesh[] = [];
  constructor(renderer?: THREE.WebGLRenderer) {
    const s = this.scene;
    if (renderer) {
      // warm room reflections for the hammered copper, brass and glass
      const pm = new THREE.PMREMGenerator(renderer);
      s.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; s.environmentIntensity = 0.3;
      pm.dispose();
    }
    s.background = new THREE.Color("#1b130c");
    s.fog = new THREE.Fog("#1b130c", 18, 40);
    s.add(new THREE.HemisphereLight("#ffe2b8", "#3a2614", 0.75));
    s.add(new THREE.AmbientLight("#ffd9a8", 0.25));
    this.buildHall();
    this.buildBar();
  }
  spawn(): { x: number; z: number; yaw: number } { return { x: 0, z: -1.8, yaw: 0 }; }
  /** true once the Blender clubhouse interior replaced the procedural rooms */
  hero = false;
  private cupY = 1.26;
  walkable(x: number, z: number): boolean { return this.hero ? heroInteriorWalkable(x, z) : interiorWalkable(x, z); }
  zone(x: number, z: number): InteriorZone { return this.hero ? heroInteriorZone(x, z) : interiorZone(x, z); }
  /**
   * Swap in clubhouse-interior.glb (Blender: entry doors at y = 8, log archway at y = 0, bar room y -10..0, copper bar at
   * y = -6.6). Rotated 180 deg and shifted 8.3 m so the doors sit at z = -0.3 and the bar counter lands on z = -14.9,
   * exactly where the procedural bar and the pour animation already are.
   */
  useHero(g: THREE.Object3D): void {
    if (this.hero) return;
    this.hero = true;
    for (const c of [...this.scene.children]) if (!(c as THREE.Light).isLight && c !== this.bartender) c.visible = false;
    const w = new THREE.Group(); w.add(g); w.rotation.y = Math.PI; w.position.z = -8.3; w.name = "hero-interior";
    this.scene.add(w);
    // warm practical lights where the Blender scene has its pendants / chandelier, cool fill from the back windows
    const warm = new THREE.Color(1, 0.74, 0.46);
    for (const [x, y, z, i] of [[0, 2.9, -4.3, 9], [0, 2.75, -11.5, 12], [0, 2.9, -16.4, 10], [-2.4, 2.1, -6.3, 2.5], [2.4, 2.1, -2.3, 2.5]] as const) {
      const l = new THREE.PointLight(warm, i, 14, 1.6); l.position.set(x, y, z); this.scene.add(l);
    }
    const win = new THREE.PointLight(new THREE.Color(0.85, 0.92, 1), 6, 10, 1.6); win.position.set(0, 2.2, -17.6); this.scene.add(win);
    this.cupY = 1.2;
  }
  useBartender(g: THREE.Object3D): void {
    for (const c of this.bartender.children) c.visible = false;
    this.bartender.add(g); this.bartender.position.set(0, 0, -15.65);
  }
  private logs(len: number, h: number, r = 0.17): THREE.Group {
    const g = new THREE.Group();
    const skin = T.logSkinTex(); skin.repeat.set(1, Math.max(1, len / 3));
    const logM = std({ map: skin, color: "#cdb294", roughness: 0.8 });
    const chink = std({ color: "#ece6d6", roughness: 0.95 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(len, h), chink); back.position.set(0, h / 2, -r * 0.6); g.add(back);
    for (let y = r; y < h; y += r * 2.05) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.03, len, 14, 1), logM); c.rotation.z = Math.PI / 2; c.position.set(0, y, 0);
      c.scale.set(1, 1, 0.85); g.add(c);
    }
    return g;
  }
  private buildHall(): void {
    const s = this.scene;
    const floorT = T.plankTex().clone(); floorT.needsUpdate = true; floorT.repeat.set(1.2, 3.5); floorT.rotation = Math.PI / 2;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 10), std({ map: floorT, roughness: 0.55 })); floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, -5); s.add(floor);
    // massive horizontal hand-hewn logs with white chinking
    for (const sx of [-1, 1]) { const w = this.logs(10, 4.2, 0.19); w.rotation.y = sx * -Math.PI / 2; w.position.set(sx * 2, 0, -5); s.add(w); }
    const front = this.logs(4, 4.2, 0.19); front.position.set(0, 0, 0.02); front.rotation.y = Math.PI; s.add(front);
    const doorM = std({ color: "#3e2614", roughness: 0.6 });
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.6, 0.12), doorM); door.position.set(0, 1.3, -0.15); s.add(door);
    for (let i = 0; i < 3; i++) { const strap = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 0.04), std({ color: "#151515", metalness: 0.8, roughness: 0.4 })); strap.position.set(0, 0.5 + i * 0.85, -0.23); s.add(strap); }
    // vaulted vertical-timber ceiling + log trusses
    const ceilT = T.timberCeilingTex().clone(); ceilT.needsUpdate = true; ceilT.repeat.set(6, 1);
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.75), std({ map: ceilT, roughness: 0.7, side: THREE.DoubleSide }));
      p.rotation.order = "YXZ"; p.rotation.y = Math.PI / 2; p.rotation.x = -sx * 0.81; p.position.set(sx * 1.0, 5.1, -5); s.add(p);
    }
    const logM = std({ map: T.logWallTex(), color: "#b78250", roughness: 0.8 });
    for (let z = -1.5; z >= -9; z -= 2.5) {
      const tie = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 4, 10), logM); tie.rotation.z = Math.PI / 2; tie.position.set(0, 4.25, z); s.add(tie);
      for (const sx of [-1, 1]) { const raf = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 2.8, 10), logM); raf.position.set(sx * 1.0, 5.15, z); raf.rotation.z = sx * 0.81; s.add(raf); }
      const king = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.7, 8), logM); king.position.set(0, 5.1, z); s.add(king);
    }
    const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 10, 10), logM); ridge.rotation.x = Math.PI / 2; ridge.position.set(0, 5.95, -5); s.add(ridge);
    // log archway into the bar, with the bull elk mount above it
    for (const sx of [-1, 1]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 3.4, 14), logM); post.position.set(sx * 1.35, 1.7, -10); s.add(post); }
    const arc = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.26, 10, 24, Math.PI), logM); arc.position.set(0, 3.3, -10); s.add(arc);
    const lintel = this.logs(4, 2.4, 0.19); lintel.position.set(0, 4.2 - 0.1, -10.15); lintel.scale.y = 0.75; s.add(lintel);
    // walls either side of the arch
    for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 4.2), std({ map: T.logWallTex(), roughness: 0.85 })); w.position.set(sx * 1.75, 2.1, -10.05); s.add(w); }
    s.add(this.elk(new THREE.Vector3(0, 5.0, -9.85)));
    // antler chandelier
    s.add(this.antlerChandelier(new THREE.Vector3(0, 3.9, -5)));
    const cl = new THREE.PointLight("#ffb866", 26, 14, 1.6); cl.position.set(0, 3.6, -5); s.add(cl);
    // warm iron wall lanterns
    for (const z of [-2.8, -7.2]) for (const sx of [-1, 1]) s.add(this.lantern(new THREE.Vector3(sx * 1.75, 2.3, z), sx));
    const ll = new THREE.PointLight("#ffa850", 8, 7, 1.8); ll.position.set(0, 2.4, -2.5); s.add(ll);
  }
  private lantern(p: THREE.Vector3, side: number): THREE.Group {
    const g = new THREE.Group(); g.position.copy(p);
    const iron = std({ color: "#161412", metalness: 0.7, roughness: 0.5 });
    const glass = std({ color: "#3a2408", emissive: "#ffae48", emissiveIntensity: 2.2, roughness: 0.3 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 0.22), glass); box.position.x = -side * 0.22; g.add(box); this.flames.push(box);
    for (const dx of [-0.11, 0.11]) for (const dz of [-0.11, 0.11]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.4, 0.025), iron); b.position.set(-side * 0.22 + dx, 0, dz); g.add(b); }
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.16, 4), iron); cap.rotation.y = Math.PI / 4; cap.position.set(-side * 0.22, 0.26, 0); g.add(cap);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.03, 0.03), iron); arm.position.set(-side * 0.08, 0.25, 0); g.add(arm);
    return g;
  }
  private antler(len: number, tines: number, mat: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    let p = new THREE.Vector3(), dir = new THREE.Vector3(0, 1, 0.25).normalize();
    const seg = len / 6;
    for (let i = 0; i < 6; i++) {
      const r = 0.045 * (1 - i / 8);
      const c = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r, seg, 7), mat);
      const mid = p.clone().addScaledVector(dir, seg / 2);
      c.position.copy(mid); c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); g.add(c);
      p = p.clone().addScaledVector(dir, seg);
      if (i >= 1 && i - 1 < tines) {
        const td = new THREE.Vector3(0.15, 1, -0.5 + (i % 2) * 0.25).normalize(), tl = seg * 1.4;
        const t = new THREE.Mesh(new THREE.CylinderGeometry(0.012, r * 0.8, tl, 6), mat);
        t.position.copy(p.clone().addScaledVector(td, tl / 2)); t.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), td); g.add(t);
      }
      dir = dir.applyAxisAngle(new THREE.Vector3(1, 0, 0), 0.16).normalize();
    }
    return g;
  }
  private elk(p: THREE.Vector3): THREE.Group {
    const g = new THREE.Group(); g.position.copy(p);
    const plaque = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.08, 8), std({ color: "#3b2414", roughness: 0.6 })); plaque.rotation.x = Math.PI / 2; plaque.scale.set(0.8, 1, 1.15); g.add(plaque);
    const hide = std({ color: "#6e4a2c", roughness: 0.9 }), mane = std({ color: "#3a2616", roughness: 1 }), muzzle = std({ color: "#2b1e14", roughness: 0.7 });
    const neck = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 12), mane); neck.scale.set(1, 1.15, 0.9); neck.position.set(0, -0.15, 0.25); g.add(neck);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), hide); head.scale.set(0.85, 0.9, 1.7); head.position.set(0, 0.05, 0.75); head.rotation.x = 0.35; g.add(head);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), muzzle); nose.position.set(0, -0.2, 1.15); g.add(nose);
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), std({ color: "#050505", roughness: 0.1 })); eye.position.set(sx * 0.2, 0.15, 0.82); g.add(eye);
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.3, 8), hide); ear.position.set(sx * 0.28, 0.35, 0.45); ear.rotation.z = -sx * 1.0; g.add(ear);
      const ant = this.antler(1.6, 6, std({ color: "#d9c7a3", roughness: 0.6 })); ant.position.set(sx * 0.15, 0.3, 0.45); ant.rotation.z = -sx * 0.5; ant.rotation.y = sx * 0.25; g.add(ant);
    }
    return g;
  }
  private antlerChandelier(p: THREE.Vector3): THREE.Group {
    const g = new THREE.Group(); g.position.copy(p);
    const bone = std({ color: "#dccbaa", roughness: 0.6 }), iron = std({ color: "#161412", metalness: 0.7, roughness: 0.5 });
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.8, 6), iron); chain.position.y = 0.9; g.add(chain);
    const hub = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.06, 8, 24), bone); hub.rotation.x = Math.PI / 2; g.add(hub);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const an = this.antler(0.9, 3, bone); an.position.set(Math.cos(a) * 0.45, 0, Math.sin(a) * 0.45); an.rotation.y = -a + Math.PI / 2; an.rotation.x = -0.9; g.add(an);
      const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.14, 8), std({ color: "#f8f0d8", emissive: "#ffe0a0", emissiveIntensity: 0.4 })); candle.position.set(Math.cos(a) * 0.7, 0.12, Math.sin(a) * 0.7); g.add(candle);
      const fl = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), std({ color: "#ffcc66", emissive: "#ffb347", emissiveIntensity: 3 })); fl.position.set(Math.cos(a) * 0.7, 0.23, Math.sin(a) * 0.7); g.add(fl); this.flames.push(fl);
    }
    return g;
  }
  private buildBar(): void {
    const s = this.scene;
    const floorT = T.plankTex().clone(); floorT.needsUpdate = true; floorT.repeat.set(2.4, 1.8);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(9, 7), std({ map: floorT, roughness: 0.55 })); floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, -13.5); s.add(floor);
    const wallT = T.logWallTex().clone(); wallT.needsUpdate = true; wallT.repeat.set(2.2, 1.3);
    const wallM = std({ map: wallT, roughness: 0.85 });
    for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(7, 4.6), wallM); w.position.set(sx * 4.5, 2.3, -13.5); w.rotation.y = -sx * Math.PI / 2; s.add(w); }
    for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 4.6), wallM); w.position.set(sx * 3.25, 2.3, -10.02); w.rotation.y = Math.PI; s.add(w); }
    const over = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 1.4), wallM); over.position.set(0, 3.9, -10.04); over.rotation.y = Math.PI; s.add(over);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.6), wallM); back.position.set(0, 2.3, -17); s.add(back);
    const ceilT = T.timberCeilingTex().clone(); ceilT.needsUpdate = true; ceilT.repeat.set(4, 2);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(9, 7), std({ map: ceilT, roughness: 0.75 })); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, 4.6, -13.5); s.add(ceil);
    const logM = std({ map: T.logWallTex(), color: "#b78250", roughness: 0.8 });
    for (const z of [-11.5, -15.5]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 9, 10), logM); b.rotation.z = Math.PI / 2; b.position.set(0, 4.4, z); s.add(b); }
    // sunlit multi-pane back-bar windows + sun shafts
    const winM = std({ map: T.windowTex(), emissive: "#ffffff", emissiveMap: T.windowTex(), emissiveIntensity: 1.25, roughness: 0.2 });
    for (const x of [-2.6, 0, 2.6]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.7), winM); w.position.set(x, 3.0, -16.97); s.add(w);
      const fr = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.9, 0.08), std({ color: "#2a1a0e", roughness: 0.6 })); fr.position.set(x, 3.0, -17.02); s.add(fr);
      const shaft = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 4.5), new THREE.MeshBasicMaterial({ color: "#ffe6b0", transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      shaft.position.set(x + 0.3, 2.2, -15.6); shaft.rotation.x = -0.75; shaft.rotation.y = 0.2; s.add(shaft);
    }
    const sunL = new THREE.SpotLight("#fff0cf", 40, 12, 0.7, 0.6, 1.2); sunL.position.set(0.5, 3.3, -16.8); sunL.target.position.set(0, 0.8, -14.5); s.add(sunL, sunL.target);
    // back-bar shelves + bottles
    const shelfM = std({ color: "#3b2414", roughness: 0.6 });
    for (const y of [1.3, 1.75]) { const sh = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.05, 0.35), shelfM); sh.position.set(0, y, -16.8); s.add(sh); }
    const cab = new THREE.Mesh(new THREE.BoxGeometry(7.6, 1.0, 0.6), std({ map: T.stoneTex(), roughness: 0.9 })); cab.position.set(0, 0.5, -16.7); s.add(cab);
    const bottleCols = ["#3c1d0a", "#6a3610", "#2c4a2a", "#c79a3a", "#e8e4d8", "#5a1a1a", "#1d2f3a"];
    const bot = new THREE.CylinderGeometry(0.04, 0.045, 0.3, 10);
    for (const y of [1.3, 1.75]) for (let i = 0; i < 26; i++) {
      const m = new THREE.Mesh(bot, std({ color: bottleCols[i % bottleCols.length]!, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.85 }));
      m.position.set(-3.6 + i * 0.28, y + 0.18, -16.78 + (i % 2) * 0.06); s.add(m);
    }
    // the bar: stacked-stone front, hammered-copper top, black & white basketweave tile, brass foot rail
    const stoneT = T.stoneTex().clone(); stoneT.needsUpdate = true; stoneT.repeat.set(3.5, 0.5);
    const front = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.05, 0.7), std({ map: stoneT, roughness: 0.95 })); front.position.set(0, 0.6, -15.05); s.add(front);
    const bwT = T.basketweaveTex().clone(); bwT.needsUpdate = true; bwT.repeat.set(28, 0.6);
    const tile = new THREE.Mesh(new THREE.BoxGeometry(7.25, 0.16, 0.72), std({ map: bwT, roughness: 0.4 })); tile.position.set(0, 0.08, -15.04); s.add(tile);
    const cu = T.hammeredCopperTex(); const cuMap = cu.map.clone(); cuMap.needsUpdate = true; cuMap.repeat.set(8, 1); const cuBump = cu.bump.clone(); cuBump.needsUpdate = true; cuBump.repeat.set(8, 1);
    const top = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.07, 0.95), std({ color: "#c77a4c", map: cuMap, bumpMap: cuBump, bumpScale: 2.5, metalness: 0.9, roughness: 0.32, envMapIntensity: 1.6 })); top.position.set(0, 1.16, -15.0); s.add(top);
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 7.0, 8), std({ color: "#c9a45c", metalness: 1, roughness: 0.3 })); rail.rotation.z = Math.PI / 2; rail.position.set(0, 0.22, -14.6); s.add(rail);
    // mustard / saddle-tan leather barstools
    const leather = std({ map: T.leatherTex("#c28c2c"), roughness: 0.55 }), iron = std({ color: "#1a1816", metalness: 0.7, roughness: 0.45 });
    for (let i = 0; i < 6; i++) {
      const x = -3.0 + i * 1.2, g = new THREE.Group(); g.position.set(x, 0, -14.2);
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.1, 18), leather); seat.position.y = 0.78; g.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.28, 0.06), leather); back.position.set(0, 1.0, 0.2); back.rotation.x = 0.15; g.add(back);
      for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + 0.78; const l = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.8, 6), iron); l.position.set(Math.cos(a) * 0.15, 0.38, Math.sin(a) * 0.15); l.rotation.set(Math.sin(a) * 0.1, 0, -Math.cos(a) * 0.1); g.add(l); }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.012, 6, 18), iron); ring.rotation.x = Math.PI / 2; ring.position.y = 0.3; g.add(ring);
      s.add(g);
    }
    // tufted leather banquettes + plank tables
    const tufted = std({ map: T.tuftedTex(), roughness: 0.55 }), saddle = std({ map: T.leatherTex("#9a6a36"), roughness: 0.6 }), wood = std({ map: T.plankTex(), color: "#a07850", roughness: 0.6 });
    for (const sx of [-1, 1]) {
      const g = new THREE.Group(); g.position.set(sx * 3.6, 0, -11.15);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 1.9), saddle); seat.position.set(sx * 0.15, 0.23, 0); g.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.85, 1.9), tufted); back.position.set(sx * 0.78, 0.85, 0); g.add(back);
      const table = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 1.5), wood); table.position.set(-sx * 0.95, 0.76, 0); g.add(table);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.12, 0.74, 8), iron); leg.position.set(-sx * 0.95, 0.37, 0); g.add(leg);
      s.add(g);
    }
    // wrought-iron wagon-wheel chandeliers with amber lanterns
    for (const z of [-12.0, -14.3]) {
      const g = new THREE.Group(); g.position.set(0, 3.6, z);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.05, 8, 32), iron); rim.rotation.x = Math.PI / 2; g.add(rim);
      for (let k = 0; k < 10; k++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.03, 0.03), iron); sp.rotation.y = (k / 10) * Math.PI; g.add(sp); }
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.15, 10), iron); g.add(hub);
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + 0.4;
        const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.35, 4), iron); ch.position.set(Math.cos(a) * 0.9, -0.18, Math.sin(a) * 0.9); g.add(ch);
        const lan = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.28, 6), std({ color: "#6a3a0a", emissive: "#ff9a2e", emissiveIntensity: 2, roughness: 0.3, transparent: true, opacity: 0.95 })); lan.position.set(Math.cos(a) * 0.9, -0.48, Math.sin(a) * 0.9); g.add(lan); this.flames.push(lan);
      }
      for (const sx of [-1, 1]) { const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 1.0, 4), iron); chain.position.set(sx * 0.45, 0.5, 0); chain.rotation.z = sx * 0.4; g.add(chain); }
      s.add(g);
      const L = new THREE.PointLight("#ffa040", 16, 10, 1.6); L.position.set(0, 3.0, z); s.add(L);
    }
    // Edison pendant bulbs over the bar
    for (let i = 0; i < 6; i++) {
      const x = -3.0 + i * 1.2;
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1.6, 4), iron); cord.position.set(x, 3.8, -15.0); s.add(cord);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), std({ color: "#ffc46b", emissive: "#ff9a2e", emissiveIntensity: 3.2, roughness: 0.1 })); bulb.scale.set(1, 1.4, 1); bulb.position.set(x, 2.93, -15.0); s.add(bulb); this.flames.push(bulb);
      const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.08, 8), std({ color: "#b8693d", metalness: 1, roughness: 0.3 })); sock.position.set(x, 3.04, -15.0); s.add(sock);
    }
    const barL = new THREE.PointLight("#ffb060", 14, 8, 1.6); barL.position.set(0, 2.7, -15.0); s.add(barL);
    // mounted pheasants on the log wall
    for (const z of [-12.2, -14.6]) s.add(this.pheasant(new THREE.Vector3(-4.42, 2.75, z)));
    // bartender behind the bar
    s.add(this.buildBartender());
  }
  private pheasant(p: THREE.Vector3): THREE.Group {
    const g = new THREE.Group(); g.position.copy(p); g.rotation.y = Math.PI / 2;
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.4, 0.05), std({ color: "#3b2414", roughness: 0.6 })); g.add(plaque);
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), std({ color: "#a4521e", roughness: 0.7 })); body.scale.set(1.5, 0.9, 0.9); body.position.set(0, 0.02, 0.16); g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), std({ color: "#1f3d2a", roughness: 0.4, metalness: 0.3 })); head.position.set(0.28, 0.18, 0.18); g.add(head);
    const wattle = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), std({ color: "#b3201a", roughness: 0.6 })); wattle.position.set(0.31, 0.2, 0.22); g.add(wattle);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.015, 6, 12), std({ color: "#f2f2ee" })); ring.position.set(0.24, 0.12, 0.18); ring.rotation.y = Math.PI / 2; g.add(ring);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.7, 6), std({ color: "#8a6a3a", roughness: 0.7 })); tail.rotation.z = -Math.PI / 2 - 0.25; tail.position.set(-0.5, -0.05, 0.15); g.add(tail);
    const wing = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), std({ color: "#6b4a2a", roughness: 0.8 })); wing.scale.set(1.3, 0.5, 0.4); wing.position.set(-0.05, 0.1, 0.27); g.add(wing);
    return g;
  }
  private buildBartender(): THREE.Group {
    const g = this.bartender; g.position.set(0.4, 0, -16.0);
    const skin = std({ color: "#c99a7a", roughness: 0.6 }), shirt = std({ color: "#f2efe8", roughness: 0.7 }), vest = std({ color: "#161616", roughness: 0.6 }), pants = std({ color: "#25221f", roughness: 0.8 }), apron = std({ color: "#5a3a22", roughness: 0.8 });
    for (const sx of [-1, 1]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.075, 0.9, 10), pants); leg.position.set(sx * 0.1, 0.45, 0); g.add(leg); }
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.65, 14), shirt); torso.position.y = 1.25; g.add(torso);
    const v = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.175, 0.55, 14, 1, true, -1.0, 2.0), vest); v.position.y = 1.23; v.rotation.y = Math.PI; g.add(v);
    const ap = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.6), apron); ap.position.set(0, 0.75, 0.2); g.add(ap);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 8), skin); neck.position.y = 1.62; g.add(neck);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), skin); head.scale.set(1, 1.15, 1); head.position.y = 1.78; g.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), std({ color: "#3a2a1c", roughness: 0.9 })); hair.position.y = 1.8; g.add(hair);
    const beard = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.45), std({ color: "#4a3422", roughness: 1 })); beard.position.set(0, 1.76, 0.03); g.add(beard);
    const la = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.6, 8), shirt); la.position.set(-0.25, 1.22, 0.05); la.rotation.z = 0.15; g.add(la);
    // polishing arm (pivot at the shoulder) with a glass and towel
    this.arm.position.set(0.25, 1.48, 0.0); g.add(this.arm);
    const ua = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.55, 8), shirt); ua.position.set(0, -0.25, 0.12); ua.rotation.x = -0.9; this.arm.add(ua);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), skin); hand.position.set(0, -0.38, 0.42); this.arm.add(hand);
    const gl = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.12, 12), std({ color: "#dfefff", transparent: true, opacity: 0.45, roughness: 0.05 })); gl.position.set(-0.03, -0.33, 0.45); this.arm.add(gl);
    const towel = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 0.18), std({ color: "#f4f1ea" })); towel.position.set(0.04, -0.28, 0.45); this.arm.add(towel);
    return g;
  }
  /** "Order a Drink": the bartender turns, pours, and sets the drink on the copper bar */
  pour(d: Drink): void {
    if (this.glass) { this.glass.parent?.remove(this.glass); this.glass = null; }
    this.pourT = 0;
    const isMule = d.id === "mule";
    const cup = new THREE.Group();
    const vessel = new THREE.Mesh(isMule ? new THREE.CylinderGeometry(0.05, 0.045, 0.11, 16) : new THREE.CylinderGeometry(0.045, 0.038, 0.14, 16), isMule ? std({ color: "#c77a4c", metalness: 1, roughness: 0.3 }) : std({ color: "#e8f4ff", transparent: true, opacity: 0.4, roughness: 0.05 }));
    cup.add(vessel);
    if (!isMule) { const liq = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.034, 0.1, 16), std({ color: d.color, roughness: 0.1, transparent: true, opacity: 0.85 })); liq.position.y = -0.015; cup.add(liq); }
    cup.position.set(0.4, this.cupY, -14.8); cup.visible = false;
    this.scene.add(cup);
    this.glass = cup as unknown as THREE.Mesh;
  }
  get pouring(): boolean { return this.pourT >= 0 && this.pourT < 2.2; }
  update(dt: number, t: number): void {
    for (let i = 0; i < this.flames.length; i++) { const f = this.flames[i]!; const m = f.material as THREE.MeshStandardMaterial; m.emissiveIntensity = (m.userData.base ??= m.emissiveIntensity) * (0.9 + Math.sin(t * 9 + i * 1.7) * 0.05 + Math.sin(t * 23 + i) * 0.04); }
    if (this.pourT >= 0) {
      this.pourT += dt;
      const k = Math.min(1, this.pourT / 0.6);
      this.bartender.rotation.y = Math.sin(Math.min(1, this.pourT / 2.0) * Math.PI) * 0.6;
      this.arm.rotation.x = -0.6 * Math.sin(k * Math.PI);
      this.arm.rotation.z = Math.sin(this.pourT * 6) * 0.3 * (this.pourT < 1.6 ? 1 : 0);
      if (this.glass && this.pourT > 1.6) this.glass.visible = true;
      if (this.pourT > 2.2) this.pourT = -1;
    } else {
      // idle: polishing a glass
      this.arm.rotation.z = Math.sin(t * 3.2) * 0.25; this.arm.rotation.x = Math.sin(t * 1.6) * 0.08;
      this.bartender.rotation.y = Math.sin(t * 0.3) * 0.12;
    }
  }
}
