// Explore Stock Farm: GTA-style open-world controller (walking Tanner, truck / cart driving with hop-in / hop-out,
// walk-up tee launches, range / tennis / pool / clubhouse interactions, minimap + fast travel).
import * as THREE from "three";
import { bust, within } from "./net";
import "./openworld.css";
import type { SharedTerrain } from "../course";
import { FULL_KEYS, Tanner, clubCategory } from "../tanner";
import { CLUBS, type ClubId } from "../physics";
import { DEG, buildSpawns, buildZones, headingVec, headingOf, parkedVehicles, zoneAt, type Spawn, type Zone, type EN } from "./data";
import { SPECS, Vehicle, Walker, nearestVehicle, type DriveInput } from "./vehicle";
import { RANGE_CLUBS, TennisRally, hitRangeBall, type RangeShot, type RangeTarget } from "./minigames";
import { OwScene, loadOpenWorld, type OwLoaded } from "./scene3d";
import { buildCart, buildTruck, driveHeroWheels, setVehicleLights, type VehicleMesh } from "./vehicles3d";
import { OwRenderer } from "./render";
import { Soundscape } from "./soundscape";
import { DustTrail } from "./dust";
import { SUN_DIR } from "../atmosphere";
import { DRINKS, Interior } from "./interior";
import { WHEEL_NAMES, conformHero, findWheels } from "./hero-loader";

export interface OwHost {
  renderer: THREE.WebGLRenderer; tanner: Tanner; shared: SharedTerrain | null; base: string;
  playHole(n: number, tee: string): void;
  exitToGolf(): void;
  unlockAudio?(): void;
}
type Ctl = "foot" | "drive" | "range" | "tennis";
type Where = "outside" | "interior";
const $ = (id: string) => document.getElementById(id)!;
const el = (tag: string, cls = "", html = "") => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

export class OpenWorld {
  active = false;
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.3, 30000);
  readonly rr: OwRenderer;
  readonly audio = new Soundscape();
  private dust = new DustTrail();
  private lastDt = 1 / 60;
  private camDist = 4.6; private camFov = 55; private lookVel = new THREE.Vector3(); private impactT = 0;
  readonly world: OwScene;
  interior: Interior | null = null;
  where: Where = "outside";
  ctl: Ctl = "foot";
  player: Walker;
  vehicles: { v: Vehicle; mesh: VehicleMesh }[] = [];
  car: { v: Vehicle; mesh: VehicleMesh } | null = null;
  readonly zones: Zone[];
  readonly spawns: Spawn[];
  zone: Zone | null = null;
  camYaw = 0; camPitch = 0.2; private camDragT = 0; private camPos = new THREE.Vector3(); private camLook = new THREE.Vector3(); private snapCam = true;
  private keys = new Set<string>();
  private stick = { x: 0, y: 0 };
  private t = 0;
  private hud!: HTMLElement;
  private mini!: HTMLCanvasElement;
  private mapImg: HTMLCanvasElement | null = null;
  private toastT = 0;
  private fpRoom: "hall" | "bar" | null = null;
  lastHole = 0;
  // range
  private range: { club: ClubId; ball: THREE.Mesh; origin: EN; y: number; bearing: number; phase: number; power: number; shot: RangeShot | null; ft: number; targets: RangeTarget[]; marker: THREE.Mesh; trail: THREE.Line } | null = null;
  // tennis
  private tennis: { rally: TennisRally; c: EN; axis: EN; y: number; ball: THREE.Mesh; pro: THREE.Group; racket: THREE.Group; swingT: number } | null = null;
  // interior first-person
  private fp = { x: 0, z: -1.8, yaw: 0, pitch: -0.05 };
  constructor(private host: OwHost, L: OwLoaded) {
    this.world = new OwScene(L, host.renderer, host.shared, host.base);
    this.rr = new OwRenderer(host.renderer);
    this.rr.setupSun(this.world.sun);
    this.world.scene.add(this.dust.points);
    this.zones = buildZones(L.data);
    this.spawns = buildSpawns(L.data, L.road);
    // pool: stand on clear pavers at the spa corner looking across the lap lanes to the pavilion + bar (as in the club photo)
    const ps = this.spawns.find((s) => s.id === "pool"), pl = this.world.poolL.spawn;
    if (ps) { const [e, n] = this.world.col.findClear(pl.e, pl.n, 1.0, (a, b) => !this.world.waterAt(a, b) && this.world.inPoolClub(a, b, -1)); ps.e = e; ps.n = n; ps.heading = pl.heading; }
    const sp = this.spawns[0]!;
    this.player = new Walker(sp.e, sp.n, sp.heading, this.world.groundAt(sp.e, sp.n));
    for (const p of parkedVehicles(L.data, L.road)) {
      const v = new Vehicle(p.id, SPECS[p.kind], p.e, p.n, p.heading, this.probe);
      const mesh = p.kind === "truck" ? buildTruck() : buildCart();
      this.world.scene.add(mesh.root);
      this.vehicles.push({ v, mesh });
      this.syncVehicle(v, mesh, 0);
      // GA-39 hero vehicles drop in over the procedural fallbacks when shipped
      const ld = this.world.loader, adopt = (g: THREE.Group | null) => this.adoptHeroVehicle(mesh, g);
      if (p.kind === "truck") {
        if (mesh.skins) { void ld.swapInto(mesh.skins.ranch, "pickupTruck").then(adopt); void ld.swapInto(mesh.skins.cyber, "cybertruck").then(adopt); }
      } else void ld.swapInto(mesh.body, "golfCart").then(adopt);
    }
    this.buildHud();
    this.bindInput();
    (window as unknown as { __ow: unknown }).__ow = this;
  }
  static async create(host: OwHost): Promise<OpenWorld> {
    const L = await loadOpenWorld(host.base);
    const ow = new OpenWorld(host, L);
    // never hang the loading screen: slow / stalled layers stream in after the world is playable
    await within(ow.world.ready, 40000, undefined, "world layers");
    // compile every world program up front (parallel where KHR_parallel_shader_compile exists) so the first frame doesn't hitch
    await within(host.renderer.compileAsync(ow.world.scene, ow.camera), 15000, undefined, "shader precompile");
    return ow;
  }
  readonly probe = { height: (e: number, n: number) => this.world.groundAt(e, n), ground: (e: number, n: number) => this.world.ground.classify(e, n) };

  // ---------------- lifecycle ----------------
  enter(spawnId = "entrance"): void {
    this.active = true;
    document.body.classList.add("ow-on");
    this.hud.classList.remove("hide");
    const t = this.host.tanner;
    this.world.scene.add(t);
    t.visible = true;
    t.setClub("driver");
    this.spawn(spawnId);
  }
  leave(): void {
    this.active = false;
    document.body.classList.remove("ow-on");
    this.hud.classList.add("hide");
    for (const id of ["ow-map", "ow-drinks"]) $(id).classList.add("hide");
    if (this.car) { this.car.v.occupied = false; this.car = null; }
    this.range?.ball.removeFromParent(); this.range?.marker.removeFromParent(); this.range?.trail.removeFromParent(); this.range = null;
    this.endTennis();
    this.showClubs(true);
    this.host.tanner.visible = true;
    this.host.tanner.anim.reset();
  }
  /** spawn / fast-travel */
  spawn(id: string): void {
    const s = this.spawns.find((x) => x.id === id) ?? this.spawns[0]!;
    this.endTennis(); if (this.range) this.leaveRange();
    if (this.car) this.hopOut(true);
    if (s.mode === "interior") { this.where = "outside"; this.player.e = s.e; this.player.n = s.n; this.enterInterior(true); return; }
    this.where = "outside";
    this.player.e = s.e; this.player.n = s.n; this.player.heading = s.heading; this.player.y = this.world.groundAt(s.e, s.n); this.player.speed = 0;
    this.camYaw = s.heading; this.camPitch = 0.22; this.snapCam = true;
    if (s.mode === "truck") {
      const tr = this.vehicles.find((x) => x.v.id === "truck-entrance") ?? this.vehicles.find((x) => x.v.kind === "truck");
      if (tr) { tr.v.e = s.e; tr.v.n = s.n; tr.v.heading = s.heading; tr.v.speed = 0; tr.v.settle(this.probe, 1); this.hopIn(tr); }
    }
    this.ctl = this.car ? "drive" : "foot";
    this.toast(s.label, s.sub);
    $("ow-map").classList.add("hide");
  }
  /** after a hole launched from roam: drop at the green exit onto the nearest cart path */
  returnFromHole(n: number): void {
    const h = this.world.data.holes[n - 1];
    if (!h) { this.enter("parking"); return; }
    this.enter("tee-" + n);
    let [e, nn] = [h.pinEN[0] + h.right[0] * 18, h.pinEN[1] + h.right[1] * 18];
    let best = 60;
    for (const c of this.world.data.cartPaths) for (const p of c.pts) { const d = Math.hypot(p[0] - h.pinEN[0], p[1] - h.pinEN[1]); if (d < best && d > 10) { best = d; e = p[0]; nn = p[1]; } }
    this.player.e = e; this.player.n = nn; this.player.y = this.world.groundAt(e, nn);
    this.player.heading = headingOf(h.pinEN[0] - e, h.pinEN[1] - nn) + 180; this.camYaw = this.player.heading; this.snapCam = true;
    this.toast("Back to roaming", "Hole " + n + " green · cart path");
  }

  // ---------------- vehicles ----------------
  private hopIn(c: { v: Vehicle; mesh: VehicleMesh }): void {
    this.car = c; c.v.occupied = true; this.ctl = "drive"; this.host.tanner.visible = false;
    this.camYaw = c.v.heading; this.snapCam = false;
    this.toast(c.v.spec.name, c.v.kind === "truck" ? "W/S drive · A/D steer · Space brake · E hop out" : "Max 7 m/s on paths · E hop out");
  }
  private hopOut(silent = false): void {
    const c = this.car; if (!c) return;
    const [e, n] = c.v.exitPoint();
    c.v.occupied = false; c.v.speed = 0; this.car = null; this.ctl = "foot";
    this.player.e = e; this.player.n = n; this.player.y = this.world.groundAt(e, n); this.player.heading = c.v.heading;
    this.host.tanner.visible = true;
    if (!silent) this.toast("On foot", "Walk up to a tee, the range, courts, pool or clubhouse");
  }
  toggleSkin(): void {
    const c = this.car ?? this.vehicles.find((x) => x.v.kind === "truck" && x.v.distanceTo(this.player.e, this.player.n) < 8);
    if (!c || c.v.kind !== "truck" || !c.mesh.skins) return;
    c.v.skin = c.v.skin === "ranch" ? "cyber" : "ranch";
    c.mesh.skins.ranch.visible = c.v.skin === "ranch"; c.mesh.skins.cyber.visible = c.v.skin === "cyber";
    this.toast(c.v.skin === "cyber" ? "Cybertruck" : "Ranch Pickup", "Skin swapped");
  }
  /** wire a Blender vehicle: its wheel_fl/fr/rl/rr nodes take over rolling + steering, its lamps join the light rig */
  private adoptHeroVehicle(m: VehicleMesh, g: THREE.Group | null): void {
    if (!g) return;
    const w = findWheels(g), nodes = WHEEL_NAMES.map((k) => w[k]);
    g.updateMatrixWorld(true);
    if (nodes.every((n) => !!n)) {
      const sz = new THREE.Box3().setFromObject(nodes[0]!).getSize(new THREE.Vector3());
      (m.hero ??= []).push({ nodes: nodes as THREE.Object3D[], base: nodes.map((n) => n!.quaternion.clone()), r: Math.max(0.15, sz.y / 2), spin: 0 });
      for (const wh of m.wheels) if (wh.parent) wh.parent.visible = false;
    }
    g.traverse((o) => {
      const mm = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!(o as THREE.Mesh).isMesh || !mm || Array.isArray(mm) || !mm.emissive) return;
      const nm = (mm.name || "").toLowerCase();
      if (/headlight|front_lightbar|lens_clear/.test(nm) && !m.lights.head.includes(mm)) { if (mm.emissive.getHex() === 0) mm.emissive.set("#fff2d8"); m.lights.head.push(mm); }
      else if (/tail|rear_lightbar|brake/.test(nm) && !m.lights.brake.includes(mm)) { if (mm.emissive.getHex() === 0) mm.emissive.set("#ff1a0a"); m.lights.brake.push(mm); }
    });
  }
  private syncVehicle(v: Vehicle, m: VehicleMesh, dt: number): void {
    m.root.position.set(v.e, v.y, -v.n);
    m.root.rotation.order = "YXZ";
    m.root.rotation.set(v.pitch, -v.heading * DEG, -v.roll);
    m.body.rotation.set(v.bodyPitch, 0, v.bodyRoll);
    m.body.position.y = -Math.abs(v.bodyRoll) * 0.4 - Math.max(0, -v.bodyPitch) * 0.3;
    for (const w of m.wheels) w.rotation.x -= (v.speed * dt) / m.radius;
    for (const f of m.front) f.rotation.y = -v.steer * DEG;
    driveHeroWheels(m, v.speed * dt, -v.steer * DEG);
    setVehicleLights(m, v.braking, v.occupied);
  }

  // ---------------- per frame ----------------
  update(dt: number): void {
    this.t += dt; this.lastDt = dt;
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) $("ow-toast").classList.add("hide"); }
    if (this.where === "interior") { this.updateInterior(dt); return; }
    const k = this.keys;
    const fwd = (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0) + -this.stick.y;
    const side = (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0) + this.stick.x;
    if (this.ctl === "drive" && this.car) {
      const inp: DriveInput = { throttle: Math.max(0, fwd), brake: Math.max(0, -fwd), steer: side, handbrake: k.has(" ") };
      const v = this.car.v, pe = v.e, pn = v.n;
      v.step(inp, dt, this.probe);
      this.collideCar(this.car, pe, pn);
      const td = this.world.terrain;
      v.e = Math.max(td.eMin + 5, Math.min(td.eMax - 5, v.e)); v.n = Math.max(td.nMin + 5, Math.min(td.nMax - 5, v.n));
      this.player.e = v.e; this.player.n = v.n; this.player.y = v.y;
      if (v.bumped) this.toast("Carts off the greens", "Bumped to walking pace");
    } else if (this.ctl === "foot") {
      const pe = this.player.e, pn = this.player.n;
      this.player.step({ fwd: Math.max(-1, Math.min(1, fwd)), side: Math.max(-1, Math.min(1, side)), sprint: k.has("shift"), walk: k.has("alt"), camHeading: this.camYaw }, dt,
        (e, n) => this.world.groundAt(e, n), (e, n) => this.world.waterAt(e, n), (e, n) => this.world.blocked(e, n));
      // solid props / trunks / fences / walls, then the parked vehicles (two circles each)
      let [e, n] = this.world.collide(this.player.e, this.player.n, 0.32);
      for (const { v } of this.vehicles) for (const [ce, cn, r] of this.carCircles(v)) { const d = Math.hypot(e - ce, n - cn), m = r + 0.32; if (d < m) { const k = d > 1e-4 ? (m - d) / d : 0; e += (e - ce) * k; n += (n - cn) * k; } }
      if (this.world.blocked(e, n)) { e = pe; n = pn; }
      this.player.e = e; this.player.n = n; this.player.y = this.world.groundAt(e, n) > this.player.y + 0.6 && !this.player.swimming ? this.player.y : this.player.y;
    }
    for (const c of this.vehicles) this.syncVehicle(c.v, c.mesh, c === this.car ? dt : 0);
    this.updateDust(dt);
    this.placeTanner(dt);
    if (this.ctl === "range") this.updateRange(dt);
    if (this.ctl === "tennis") this.updateTennis(dt);
    // zones + prompts
    this.zone = this.ctl === "foot" || this.ctl === "drive" ? zoneAt(this.zones, this.player.e, this.player.n) : null;
    this.updatePrompt();
    this.updateCamera(dt);
    const pv = new THREE.Vector3(this.player.e, this.player.y, -this.player.n);
    const sunDir = new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z);
    this.rr.focus(this.world.sun, pv, sunDir, this.ctl === "drive");
    this.world.shadowFocus(pv, this.rr.shadowHalf);
    this.world.view(this.camera, pv, this.rr.shadowHalf);
    this.world.update(dt, this.t);
    this.updateHud();
    this.updateAudio(dt);
  }
  private placeTanner(dt: number): void {
    const t = this.host.tanner, p = this.player;
    if (this.ctl !== "foot") return;
    const bob = Math.abs(Math.sin(p.phase * Math.PI)) * Math.min(0.06, p.speed * 0.012);
    t.position.set(p.e, p.y + bob, -p.n);
    t.rotation.set(0, Math.PI / 2 - p.heading * DEG, 0);
    // relaxed carry pose; lean into the jog
    t.applyPose(FULL_KEYS.relaxed);
    this.showClubs(false);
    void dt;
  }
  /** Tanner strolls the property without a club in hand; clubs come back for the range and hole play */
  private clubsHidden = false;
  showClubs(on: boolean): void {
    if (this.clubsHidden === !on) return;
    this.clubsHidden = !on;
    const t = this.host.tanner;
    for (const c of t.children) if (c.name.startsWith("club-")) c.visible = on && c.name === "club-" + t.cat;
    if (on) t.setClub(t.cat);
  }
  /** two collision circles along a vehicle's long axis (e, n, r) */
  private carCircles(v: Vehicle): [number, number, number][] {
    const [fe, fn] = v.forward(), truck = v.kind === "truck", r = truck ? 1.08 : 0.7, off = truck ? 1.75 : 0.62;
    return [[v.e + fe * off, v.n + fn * off, r], [v.e - fe * off, v.n - fn * off, r]];
  }
  /** push the driven vehicle out of solids + parked vehicles; bounce + scrub speed on impact */
  private collideCar(c: { v: Vehicle; mesh: VehicleMesh }, pe: number, pn: number): void {
    const v = c.v;
    let de = 0, dn = 0;
    for (const [ce, cn, r] of this.carCircles(v)) {
      const [re, rn] = this.world.collide(ce + de, cn + dn, r, (tag) => tag === "grass");
      de += re - (ce + de); dn += rn - (cn + dn);
      for (const o of this.vehicles) {
        if (o === c) continue;
        for (const [oe, on, orr] of this.carCircles(o.v)) { const x = ce + de - oe, y = cn + dn - on, d = Math.hypot(x, y), m = r + orr; if (d < m && d > 1e-4) { de += (x / d) * (m - d); dn += (y / d) * (m - d); } }
      }
    }
    const push = Math.hypot(de, dn);
    if (push > 1e-3) {
      v.e += de; v.n += dn;
      if (this.world.blocked(v.e, v.n)) { v.e = pe; v.n = pn; }
      const [fe, fn] = v.forward(), into = -(de * fe + dn * fn) / push * Math.sign(v.speed || 1);
      if (into > 0.3 && Math.abs(v.speed) > 1.5) {
        if (this.impactT <= 0) { this.audio.impact(Math.min(1, Math.abs(v.speed) / 15)); this.impactT = 0.4; }
        v.speed = -v.speed * 0.22;
      } else v.speed *= 0.985;
    } else if (this.world.blocked(v.e, v.n)) { v.e = pe; v.n = pn; v.speed = -v.speed * 0.2; }
  }
  private updateDust(dt: number): void {
    const c = this.car;
    if (c && this.where === "outside") {
      const v = c.v;
      if (v.dust > 0.12 && Math.abs(v.speed) > 1.2) {
        const [fe, fn] = v.forward(), [re, rn] = v.right(), back = v.kind === "truck" ? 1.9 : 0.8, tw = v.kind === "truck" ? 0.85 : 0.5;
        const pts = [-1, 1].map((s) => new THREE.Vector3(v.e - fe * back + re * tw * s, v.y, -(v.n - fn * back + rn * tw * s)));
        this.dust.emit(dt, pts, v.dust * (v.kind === "truck" ? 90 : 40), new THREE.Vector3(-fe * v.speed * 0.15, 0, fn * v.speed * 0.15));
      }
    }
    this.dust.update(dt);
  }
  private updateAudio(dt: number): void {
    this.impactT -= dt;
    const c = this.car, pc = this.world.data.pool.main.c;
    this.audio.update(dt, {
      where: this.where, driving: !!c, kind: c ? c.v.kind : null,
      speed: c ? c.v.speed : 0, throttle: c ? c.v.throttleAmt : 0, dust: c ? c.v.dust : 0, slip: c ? c.v.slip : 0,
      nearWater: Math.max(0, 1 - Math.hypot(this.player.e - pc[0], this.player.n - pc[1]) / 30),
      walking: c ? 0 : Math.min(1, this.player.speed / 5),
    });
  }
  private camTarget(): { look: THREE.Vector3; dist: number; height: number; fov: number } {
    const p = this.player;
    let dist = 4.4, height = 0.55, lookH = 1.5, fov = 55;
    if (this.ctl === "drive" && this.car) {
      const truck = this.car.v.kind === "truck", sp = Math.abs(this.car.v.speed);
      dist = (truck ? 8.6 : 5.6) + Math.min(3.5, sp * 0.12); height = truck ? 1.7 : 1.2; lookH = truck ? 1.7 : 1.25;
      fov = 55 + Math.min(16, sp * 0.55);
    } else if (p.speed > 4.5) { dist = 4.9; fov = 60; }
    if (p.swimming) { lookH = 0.45; height = 0.9; }
    return { look: new THREE.Vector3(p.e, p.y + lookH, -p.n), dist, height, fov };
  }
  /** largest camera distance along the boom that keeps the lens clear of terrain, buildings, walls and props */
  private boomClear(look: THREE.Vector3, dir: THREE.Vector3, want: number): number {
    let ok = want;
    const steps = Math.ceil(want / 0.35);
    for (let i = 1; i <= steps; i++) {
      const d = (i / steps) * want, x = look.x + dir.x * d, y = look.y + dir.y * d, z = look.z + dir.z * d;
      const e = x, n = -z, g = this.world.groundAt(e, n);
      const solid = this.world.blocked(e, n) || this.world.col.hit(e, n, 0.3, (t) => t === "tree" || t === "boulder" || t === "post" || t === "rope");
      if (solid && y < this.solidTop(e, n)) { ok = Math.max(0.9, d - 0.45); break; }
      if (y < g + 0.35) { ok = Math.max(0.9, d - 0.3); break; }
    }
    return ok;
  }
  private solidTop(e: number, n: number): number { return this.world.blocked(e, n) ? this.world.terrain.heightAt(e, n) + 40 : this.world.groundAt(e, n) + 3.2; }
  private updateCamera(dt: number): void {
    if (this.ctl === "range" || this.ctl === "tennis") return; // those modes drive the camera themselves
    // GTA follow: swing behind the direction of travel unless the player has dragged recently (spring-damped orbit)
    this.camDragT -= dt;
    const driving = this.ctl === "drive" && this.car;
    const sp = driving ? Math.abs(this.car!.v.speed) : this.player.speed;
    if (this.camDragT <= 0 && sp > (driving ? 1 : 0.5)) {
      const h = driving ? (this.car!.v.speed < -0.5 ? this.car!.v.heading : this.car!.v.velHeading) : this.player.heading;
      const d = ((h - this.camYaw + 540) % 360) - 180;
      const rate = driving ? 2.2 + Math.min(2.5, sp * 0.12) : 1.5;
      this.camYaw += d * (1 - Math.exp(-dt * rate));
      this.camPitch += (0.2 - this.camPitch) * (1 - Math.exp(-dt * 1.4));
    }
    const tg = this.camTarget();
    // look point: critically damped spring (no lag jitter at speed, settles without overshoot)
    if (this.snapCam) { this.camLook.copy(tg.look); this.lookVel.set(0, 0, 0); this.camDist = tg.dist; this.camFov = tg.fov; }
    else {
      const w = driving ? 16 : 12, x = this.camLook.clone().sub(tg.look);
      const acc = x.multiplyScalar(-w * w).addScaledVector(this.lookVel, -2 * w);
      this.lookVel.addScaledVector(acc, Math.min(dt, 0.05)); this.camLook.addScaledVector(this.lookVel, Math.min(dt, 0.05));
      if (this.camLook.distanceTo(tg.look) > 6) { this.camLook.copy(tg.look); this.lookVel.set(0, 0, 0); }
    }
    const yaw = this.camYaw * DEG, pitch = this.camPitch + Math.atan2(tg.height, tg.dist);
    const dir = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).normalize();
    const clear = this.boomClear(this.camLook, dir, tg.dist);
    // pull in instantly when blocked, ease back out when clear
    this.camDist = clear < this.camDist ? clear : this.camDist + (clear - this.camDist) * (1 - Math.exp(-dt * 2.5));
    if (this.snapCam) this.camDist = clear;
    this.camFov += (tg.fov - this.camFov) * (1 - Math.exp(-dt * 3));
    if (Math.abs(this.camera.fov - this.camFov) > 0.01) { this.camera.fov = this.camFov; this.camera.updateProjectionMatrix(); }
    this.camPos.copy(this.camLook).addScaledVector(dir, this.camDist);
    const g = this.world.groundAt(this.camPos.x, -this.camPos.z);
    if (this.camPos.y < g + 0.35) this.camPos.y = g + 0.35;
    this.snapCam = false;
    this.camera.position.copy(this.camPos); this.camera.lookAt(this.camLook);
    this.world.occludeTrees(this.camPos, this.camLook);
  }
  render(): void {
    const r = this.host.renderer;
    r.setRenderTarget(null);
    r.autoClear = true;
    const inside = this.where === "interior" && this.interior;
    this.rr.render(inside ? this.interior!.scene : this.world.scene, this.camera, this.lastDt, inside ? 1.3 : 1.08);
  }

  // ---------------- interactions ----------------
  private prompt: { label: string; act: () => void } | null = null;
  private updatePrompt(): void {
    let pr: { label: string; act: () => void } | null = null;
    const z = this.zone;
    if (this.ctl === "foot") {
      const nv = nearestVehicle(this.vehicles.map((x) => x.v), this.player.e, this.player.n);
      if (z && z.kind === "tee" && z.hole) { const h = z.hole, tee = z.tee ?? "gold"; pr = { label: z.prompt, act: () => this.host.playHole(h, tee) }; }
      else if (z && z.kind === "range") pr = { label: "Hit Range Balls", act: () => this.startRange(z) };
      else if (z && z.kind === "tennis") pr = { label: "Play Tennis", act: () => this.startTennis(z) };
      else if (z && z.kind === "clubhouse") pr = { label: "Enter Clubhouse", act: () => this.enterInterior(false) };
      else if (nv) { const c = this.vehicles.find((x) => x.v === nv)!; pr = { label: "Enter " + (nv.kind === "truck" ? (nv.skin === "cyber" ? "Cybertruck" : "Pickup") : "Golf Cart"), act: () => this.hopIn(c) }; }
      else if (z && z.kind === "spa") pr = { label: "Relax in the Hot Tub", act: () => this.toast("Ahh…", "Bitterroot views from the hot tub") };
    } else if (this.ctl === "drive") {
      if (z && z.kind === "tee" && z.hole && Math.abs(this.car?.v.speed ?? 0) < 3) { const h = z.hole, tee = z.tee ?? "gold"; pr = { label: z.prompt, act: () => { this.hopOut(true); this.host.playHole(h, tee); } }; }
      else pr = { label: "Hop Out", act: () => this.hopOut() };
    } else if (this.ctl === "range") pr = { label: "Leave Range", act: () => this.leaveRange() };
    else if (this.ctl === "tennis") pr = { label: "Leave Court", act: () => this.endTennis(true) };
    this.prompt = pr;
    const b = $("ow-prompt");
    if (pr) { b.classList.remove("hide"); $("ow-prompt-label").textContent = pr.label; } else b.classList.add("hide");
    if (this.player.swimming && this.ctl === "foot") { b.classList.add("hide"); }
  }
  act(): void { this.host.unlockAudio?.(); this.audio.unlock(); if (this.where === "interior") { this.interiorAct(); return; } this.prompt?.act(); }

  // ---------------- driving range ----------------
  private startRange(z: Zone): void {
    const R = this.world.data.range, north = z.id !== "range-south";
    const bearing = north ? R.north.bearing : R.south.bearing;
    const [be, bn] = headingVec(bearing), re = bn, rn = -be;
    // nearest hitting spot on the tee line (mats every 4 m)
    const c = north ? R.north.c : R.south.c;
    const off = Math.max(-28, Math.min(28, Math.round(((this.player.e - c[0]) * re + (this.player.n - c[1]) * rn) / 4) * 4));
    const origin: EN = [c[0] + re * off + be * 0.2, c[1] + rn * off + bn * 0.2];
    const y = this.world.groundAt(origin[0], origin[1]);
    const targets: RangeTarget[] = [
      ...R.targetGreens.map((g, i) => ({ name: "Target Green " + (i + 1), kind: "green" as const, c: g.c, r: 10 })),
      ...R.targetBunkers.map((b, i) => ({ name: "Bunker " + (i + 1), kind: "bunker" as const, c: b.c, r: 6 })),
    ];
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0214 * 3, 12, 10), new THREE.MeshStandardMaterial({ color: "#fff", roughness: 0.3 }));
    ball.position.set(origin[0], y + 0.06, -origin[1]); this.world.scene.add(ball);
    const marker = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.8, 32), new THREE.MeshBasicMaterial({ color: "#f2d28a", transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
    marker.rotation.x = -Math.PI / 2; marker.visible = false; this.world.scene.add(marker);
    const trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#fff4d6", transparent: true, opacity: 0.85 }));
    trail.frustumCulled = false; this.world.scene.add(trail);
    this.range = { club: "7i", ball, origin, y, bearing, phase: 0, power: 0, shot: null, ft: 0, targets, marker, trail };
    this.ctl = "range";
    const t = this.host.tanner;
    t.visible = true; this.showClubs(true); t.setClub(clubCategory("7i"));
    t.placeAtBall({ x: origin[0], y, z: -origin[1] }, bearing * DEG, (x, zz) => this.world.groundAt(x, -zz));
    t.anim.reset();
    $("ow-swing").classList.remove("hide"); $("ow-club").classList.remove("hide");
    this.updateClubBtn();
    this.toast("Driving Range", "Tap SWING to start the backswing, tap again to strike · Club button cycles clubs");
  }
  private leaveRange(): void {
    const r = this.range; if (!r) return;
    r.ball.removeFromParent(); r.marker.removeFromParent(); r.trail.removeFromParent();
    this.range = null; this.ctl = "foot";
    $("ow-swing").classList.add("hide"); $("ow-club").classList.add("hide"); $("ow-meter").classList.add("hide");
    this.host.tanner.anim.reset();
    this.player.e = r.origin[0] - headingVec(r.bearing)[0] * 1.5; this.player.n = r.origin[1] - headingVec(r.bearing)[1] * 1.5; this.player.heading = r.bearing; this.snapCam = true;
  }
  cycleClub(): void {
    if (!this.range || this.range.phase !== 0) return;
    const i = RANGE_CLUBS.indexOf(this.range.club);
    this.range.club = RANGE_CLUBS[(i + 1) % RANGE_CLUBS.length]!;
    const t = this.host.tanner; t.setClub(clubCategory(this.range.club));
    t.placeAtBall({ x: this.range.origin[0], y: this.range.y, z: -this.range.origin[1] }, this.range.bearing * DEG, (x, zz) => this.world.groundAt(x, -zz));
    this.updateClubBtn();
  }
  private updateClubBtn(): void { if (!this.range) return; const c = CLUBS.find((k) => k.id === this.range!.club)!; $("ow-club").innerHTML = "<small>Club</small><b>" + c.name + "</b><span>" + c.carryYd + " yds</span>"; }
  swing(): void {
    this.host.unlockAudio?.();
    if (this.ctl === "tennis" && this.tennis) { this.tennis.rally.swing(); this.tennis.swingT = 0.35; return; }
    const r = this.range; if (!r) return;
    if (r.phase === 0) { r.phase = 1; r.power = 0; $("ow-meter").classList.remove("hide"); }
    else if (r.phase === 1) {
      r.phase = 2;
      this.host.tanner.anim.startDownswing(Math.min(1, r.power));
    }
  }
  private updateRange(dt: number): void {
    const r = this.range!, t = this.host.tanner;
    if (r.phase === 1) { r.power = Math.min(1.05, r.power + dt / 1.1); t.anim.setBackswing(r.power); ($("ow-meter-fill") as HTMLElement).style.width = Math.round(r.power / 1.05 * 100) + "%"; if (r.power >= 1.05) this.swing(); }
    const hit = t.update(dt);
    if (hit && r.phase === 2) {
      const acc = (r.power > 1 ? (r.power - 1) * 6 : 0) + (Math.random() - 0.5) * 0.3;
      r.shot = hitRangeBall(r.club, r.power, acc, r.origin, r.bearing, r.targets);
      r.phase = 3; r.ft = 0; $("ow-meter").classList.add("hide");
    }
    // camera: behind the golfer looking downrange, then chase the ball
    const [be, bn] = headingVec(r.bearing);
    let pos = new THREE.Vector3(r.origin[0] - be * 4.5 + bn * 0.6, r.y + 2.0, -(r.origin[1] - bn * 4.5 - be * 0.6));
    let look = new THREE.Vector3(r.origin[0] + be * 40, r.y + 2, -(r.origin[1] + bn * 40));
    if (r.phase === 3 && r.shot) {
      const s = r.shot; r.ft += dt;
      const u = Math.min(1, r.ft / s.flight);
      const e = r.origin[0] + (s.landing[0] - r.origin[0]) * u, n = r.origin[1] + (s.landing[1] - r.origin[1]) * u;
      const gy = r.y + (this.world.groundAt(s.landing[0], s.landing[1]) - r.y) * u;
      const h = 4 * s.apex * u * (1 - u);
      r.ball.position.set(e, gy + h + 0.06, -n);
      const pts = s.path.filter((p) => p.t <= r.ft).map((p) => new THREE.Vector3(p.e, r.y + (this.world.groundAt(s.landing[0], s.landing[1]) - r.y) * (p.t / s.flight) + p.h + 0.06, -p.n));
      if (pts.length > 1) r.trail.geometry.setFromPoints(pts);
      if (u > 0.25) { look = r.ball.position.clone(); pos = new THREE.Vector3(r.origin[0] - be * 6, r.y + 6 + h * 0.3, -(r.origin[1] - bn * 6)); }
      if (u >= 1 && !r.marker.visible) {
        r.marker.visible = true; r.marker.position.set(s.landing[0], this.world.groundAt(s.landing[0], s.landing[1]) + 0.08, -s.landing[1]);
        r.ball.position.set(s.rest[0], this.world.groundAt(s.rest[0], s.rest[1]) + 0.06, -s.rest[1]);
        this.toast(s.carryYd + " yds carry · " + s.totalYd + " total", s.label, !!s.target);
      }
      if (r.ft > s.flight + 2.6) {
        r.phase = 0; r.shot = null; r.marker.visible = false; r.trail.geometry.setFromPoints([]);
        r.ball.position.set(r.origin[0], r.y + 0.06, -r.origin[1]);
        t.anim.reset();
      }
    }
    if (this.snapCam || r.phase !== 3) { this.camPos.lerp(pos, this.snapCam ? 1 : Math.min(1, dt * 4)); this.camLook.lerp(look, this.snapCam ? 1 : Math.min(1, dt * 4)); this.snapCam = false; }
    else { this.camPos.lerp(pos, Math.min(1, dt * 1.5)); this.camLook.lerp(look, Math.min(1, dt * 3)); }
    this.camera.position.copy(this.camPos); this.camera.lookAt(this.camLook);
    this.player.e = r.origin[0]; this.player.n = r.origin[1]; this.player.y = r.y;
  }

  // ---------------- tennis ----------------
  private startTennis(z: Zone): void {
    const ct = this.world.data.tennis.find((t) => "tennis-" + (this.world.data.tennis.indexOf(t) + 1) === z.id) ?? this.world.data.tennis[0]!;
    const axis: EN = [Math.cos(ct.angle * DEG), Math.sin(ct.angle * DEG)];
    const y = this.world.groundAt(ct.c[0], ct.c[1]);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), new THREE.MeshStandardMaterial({ color: "#d8f03a", roughness: 0.6, emissive: "#3a4a00", emissiveIntensity: 0.4 }));
    const pro = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: "#f4f1ea", roughness: 0.7 }), skin = new THREE.MeshStandardMaterial({ color: "#c99a7a", roughness: 0.6 }), navy = new THREE.MeshStandardMaterial({ color: "#1f2a44", roughness: 0.7 });
    const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.14, 0.9, 10), navy); legs.position.y = 0.45; pro.add(legs);
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.65, 12), white); torso.position.y = 1.25; pro.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), skin); head.position.y = 1.72; pro.add(head);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.125, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: "#c9a45c" })); cap.position.y = 1.75; pro.add(cap);
    const rk = this.racket(); rk.position.set(0.35, 1.1, 0); pro.add(rk);
    this.world.scene.add(ball, pro);
    const racket = this.racket(); this.camera.add(racket); racket.position.set(0.32, -0.32, -0.7); racket.rotation.set(-0.4, 0.3, -0.6);
    if (!this.camera.parent) this.world.scene.add(this.camera);
    this.tennis = { rally: new TennisRally(), c: ct.c, axis, y, ball, pro, racket, swingT: 0 };
    this.ctl = "tennis"; this.host.tanner.visible = false;
    $("ow-swing").classList.remove("hide"); $("ow-tennis").classList.remove("hide");
    this.toast("Tennis vs the Club Pro", "SWING (or Space) to serve, then time each return · first to 3 games");
  }
  private racket(): THREE.Group {
    const g = new THREE.Group();
    const head = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.012, 6, 24), new THREE.MeshStandardMaterial({ color: "#1f3a2b", roughness: 0.4 })); head.scale.set(0.8, 1.05, 1); head.position.y = 0.42; g.add(head);
    const strings = new THREE.Mesh(new THREE.CircleGeometry(0.135, 20), new THREE.MeshStandardMaterial({ color: "#eee", transparent: true, opacity: 0.35, side: THREE.DoubleSide })); strings.scale.set(0.8, 1.05, 1); strings.position.y = 0.42; g.add(strings);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.28, 8), new THREE.MeshStandardMaterial({ color: "#c9a45c", roughness: 0.4 })); handle.position.y = 0.14; g.add(handle);
    // Blender racket (lies flat along Z): stand it up along +Y, grip at the origin
    void this.world.loader.load("tennisRacket").then((h) => {
      if (!h) return;
      for (const c of g.children) c.visible = false;
      const w = new THREE.Group(); w.add(h); h.rotation.x = -Math.PI / 2; h.position.y = 0.34; g.add(w);
    });
    return g;
  }
  private endTennis(walk = false): void {
    const t = this.tennis; if (!t) return;
    t.ball.removeFromParent(); t.pro.removeFromParent(); t.racket.removeFromParent();
    this.tennis = null; this.ctl = "foot"; this.host.tanner.visible = true;
    $("ow-swing").classList.add("hide"); $("ow-tennis").classList.add("hide");
    if (walk) { this.player.e = t.c[0] - t.axis[0] * 16; this.player.n = t.c[1] - t.axis[1] * 16; this.snapCam = true; }
  }
  private updateTennis(dt: number): void {
    const tn = this.tennis!, r = tn.rally;
    r.update(dt);
    const [ae, an] = tn.axis, pe = -an, pn = ae; // court long axis + lateral
    const half = 11.9;
    const at = (s: number, lat: number): EN => [tn.c[0] + ae * (-half + s * 2 * half) + pe * lat, tn.c[1] + an * (-half + s * 2 * half) + pn * lat];
    const pro = at(1.03, r.lateral * 0.8);
    tn.pro.position.set(pro[0], tn.y, -pro[1]); tn.pro.rotation.y = -Math.atan2(-ae, -an) + Math.PI;
    let s = r.s, h = 1.0 + Math.sin(Math.PI * s) * 1.6;
    if (r.phase === "toss") { s = 0.02; h = 1.4 + Math.sin(Math.min(1, r.t / 1.1) * Math.PI) * 1.6; }
    if (r.phase === "serve") { s = 0.02; h = 1.1; }
    const b = at(s, r.phase === "toss" || r.phase === "serve" ? 0.4 : r.lateral);
    tn.ball.position.set(b[0], tn.y + h, -b[1]);
    tn.ball.visible = r.phase !== "point";
    // first-person on the baseline
    const me = at(-0.06, 0);
    this.camera.position.set(me[0], tn.y + 1.65, -me[1]);
    const lk = at(0.9, 0);
    this.camera.lookAt(lk[0], tn.y + 0.9, -lk[1]);
    tn.swingT = Math.max(0, tn.swingT - dt);
    const k = tn.swingT > 0 ? Math.sin((1 - tn.swingT / 0.35) * Math.PI) : 0;
    tn.racket.rotation.set(-0.4 - k * 0.9, 0.3 - k * 1.4, -0.6 + k * 0.4);
    const sc = r.score;
    $("ow-tennis").innerHTML = "<small>Games</small><b>You " + sc.gamesYou + " · Pro " + sc.gamesCpu + "</b><span>" + sc.label() + "</span><em>" + r.message + "</em>";
  }

  // ---------------- clubhouse interior ----------------
  enterInterior(direct: boolean): void {
    const go = () => {
      if (!this.interior) {
        const it = new Interior(this.host.renderer); this.interior = it;
        void this.world.loader.load("clubhouseInterior").then((g) => { if (g) it.useHero(g); });
        void this.world.loader.load("bartender").then((g) => { if (g) it.useBartender(conformHero(g, { faceMinusZ: false })); });
      }
      this.where = "interior";
      const s = this.interior.spawn(); this.fp = { x: s.x, z: s.z, yaw: 0, pitch: -0.04 };
      this.host.tanner.visible = false;
      if (this.car) this.hopOut(true);
      this.ctl = "foot";
      this.toast("Stock Farm Clubhouse", "Log entry hall · the bar is through the archway");
      this.fpRoom = null;
    };
    this.fade(go, direct);
  }
  private exitInterior(): void {
    this.fade(() => {
      this.where = "outside";
      const d = this.world.data.clubhouse.door;
      this.player.e = d[0]; this.player.n = d[1] + 3.2; this.player.heading = 0; this.player.y = this.world.groundAt(d[0], d[1] + 3.2);
      this.camYaw = 180; this.snapCam = true; this.host.tanner.visible = true;
      $("ow-drinks").classList.add("hide");
      this.toast("Clubhouse front", "Parking lot ahead");
    });
  }
  private fade(fn: () => void, instant = false): void {
    if (instant) { fn(); return; }
    const f = $("ow-fade"); f.classList.add("on");
    setTimeout(() => { fn(); f.classList.remove("on"); }, 400);
  }
  private interiorAct(): void {
    const z = this.interior ? this.interior.zone(this.fp.x, this.fp.z) : null;
    if (z === "exit") this.exitInterior();
    else if (z === "bar") this.openDrinks();
  }
  openDrinks(): void {
    const box = $("ow-drinks-list"); box.innerHTML = "";
    for (const d of DRINKS) {
      const b = el("button", "ow-drink", "<i style='background:" + d.color + "'></i><b>" + d.name + "</b><small>" + d.note + "</small>");
      b.addEventListener("click", () => { $("ow-drinks").classList.add("hide"); this.interior?.pour(d); this.toast(d.name, "Coming right up · on the member tab"); setTimeout(() => this.toast("Cheers!", d.name + " on the copper bar", true), 2300); });
      box.appendChild(b);
    }
    $("ow-drinks").classList.remove("hide");
  }
  private updateInterior(dt: number): void {
    const k = this.keys, it = this.interior!;
    const fwd = (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0) - this.stick.y;
    const side = (k.has("d") ? 1 : 0) - (k.has("a") ? 1 : 0) + this.stick.x;
    if (k.has("arrowleft")) this.fp.yaw -= dt * 1.8;
    if (k.has("arrowright")) this.fp.yaw += dt * 1.8;
    const sp = 1.6 * (k.has("shift") ? 1.6 : 1);
    const ya = this.fp.yaw;
    const dx = (Math.sin(ya) * fwd + Math.cos(ya) * side) * sp * dt, dz = (-Math.cos(ya) * fwd + Math.sin(ya) * side) * sp * dt;
    if (it.walkable(this.fp.x + dx, this.fp.z)) this.fp.x += dx;
    if (it.walkable(this.fp.x, this.fp.z + dz)) this.fp.z += dz;
    const bob = Math.abs(fwd) + Math.abs(side) > 0.1 ? Math.sin(this.t * 7) * 0.025 : 0;
    this.camera.position.set(this.fp.x, 1.66 + bob, this.fp.z);
    this.camera.rotation.order = "YXZ"; this.camera.rotation.set(this.fp.pitch, -this.fp.yaw, 0);
    it.update(dt, this.t);
    const z = it.zone(this.fp.x, this.fp.z), b = $("ow-prompt");
    if (z) { b.classList.remove("hide"); $("ow-prompt-label").textContent = z === "exit" ? "Exit to the Parking Lot" : "Order a Drink"; } else b.classList.add("hide");
    const room = this.fp.z > -10 ? "hall" : "bar";
    $("ow-loc").textContent = room === "hall" ? "Clubhouse · Entry Hall" : "Clubhouse · The Bar";
    if (room !== this.fpRoom) { // announce the room you just walked into (the entry toast would otherwise linger over the bar)
      if (this.fpRoom) this.toast(room === "bar" ? "Clubhouse · The Bar" : "Clubhouse · Entry Hall", room === "bar" ? "Copper bar, river stone and the best pour in the Bitterroot" : "Log entry hall · the bar is through the archway");
      this.fpRoom = room;
    }
    $("ow-speed").textContent = "On foot";
    this.drawMini();
  }

  // ---------------- HUD ----------------
  private buildHud(): void {
    const app = document.getElementById("app") ?? document.body;
    const hud = el("div", "hide"); hud.id = "ow-hud";
    hud.innerHTML = [
      "<div class='ow-top'><div class='ow-brand'><small>Stock Farm Club · Explore</small><b id='ow-loc'>Main Entrance</b><span id='ow-speed'></span></div>",
      "<div class='ow-btns'><button id='ow-btn-map' class='ow-pill'>Map · Travel</button><button id='ow-btn-skin' class='ow-pill hide'>Cybertruck</button><button id='ow-btn-sound' class='ow-pill' aria-label='Toggle sound'>Sound · Off</button><button id='ow-btn-golf' class='ow-pill'>Golf</button></div></div>",
      "<div id='ow-speedo' class='hide'><b id='ow-speedo-v'>0</b><small>MPH</small><i id='ow-speedo-bar'></i><em id='ow-speedo-s'></em></div>",
      "<canvas id='ow-mini' width='176' height='176'></canvas>",
      "<button id='ow-prompt' class='hide'><kbd>E</kbd><span id='ow-prompt-label'></span></button>",
      "<div id='ow-stick'><i></i></div>",
      "<button id='ow-club' class='hide'></button><button id='ow-swing' class='hide'>SWING</button>",
      "<div id='ow-meter' class='hide'><div id='ow-meter-fill'></div></div>",
      "<div id='ow-tennis' class='hide'></div>",
      "<div id='ow-toast' class='hide'><b id='ow-toast-t'></b><small id='ow-toast-s'></small></div>",
      "<div id='ow-fade'></div>",
    ].join("");
    app.appendChild(hud);
    this.hud = hud;
    const map = el("section", "overlay hide"); map.id = "ow-map";
    map.innerHTML = "<div class='card ow-map-card'><div class='crest'>SF</div><h1>Explore Stock Farm</h1><p class='sub'>Fast travel · spawn anywhere on the property</p><canvas id='ow-bigmap' width='715' height='420'></canvas><div id='ow-spawns' class='ow-spawns'></div><div class='row2 one'><button id='ow-map-close' class='ghost'>Close</button></div></div>";
    app.appendChild(map);
    const dr = el("section", "overlay hide"); dr.id = "ow-drinks";
    dr.innerHTML = "<div class='card'><div class='crest'>SF</div><h1>The Bar</h1><p class='sub'>What'll it be?</p><div id='ow-drinks-list'></div><div class='row2 one'><button id='ow-drinks-close' class='ghost'>Not now</button></div></div>";
    app.appendChild(dr);
    this.mini = $("ow-mini") as HTMLCanvasElement;
    const grid = $("ow-spawns");
    const groups: [string, (s: Spawn) => boolean][] = [["Property", (s) => !s.hole], ["Tees", (s) => !!s.hole]];
    for (const [title, f] of groups) {
      grid.appendChild(el("div", "pick-head", "<span>" + title + "</span>"));
      for (const s of this.spawns.filter(f)) {
        const b = el("button", s.hole ? "ow-spawn tee" : "ow-spawn", s.hole ? "<b>" + s.hole + "</b>" : "<b>" + s.label + "</b><small>" + s.sub + "</small>");
        b.addEventListener("click", () => this.spawn(s.id));
        grid.appendChild(b);
      }
    }
    void this.buildMapImage();
  }
  private async buildMapImage(): Promise<void> {
    const d = this.world.data, W = 715, H = 420, eMin = -2560, nMax = 1340, mpp = 4;
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const g = cv.getContext("2d")!;
    g.fillStyle = "#2c3a26"; g.fillRect(0, 0, W, H);
    const load = (src: string) => new Promise<HTMLImageElement | null>((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = bust(this.host.base + src); });
    const [ci, pi] = await Promise.all([load(d.assets.corridorNaip.file), load(d.assets.propertyNaip.file)]);
    const put = (im: HTMLImageElement | null, a: { eMin: number; eMax: number; nMin: number; nMax: number }) => { if (im) g.drawImage(im, (a.eMin - eMin) / mpp, (nMax - a.nMax) / mpp, (a.eMax - a.eMin) / mpp, (a.nMax - a.nMin) / mpp); };
    put(ci, d.assets.corridorNaip); put(pi, d.assets.propertyNaip);
    const P = (e: number, n: number): [number, number] => [(e - eMin) / mpp, (nMax - n) / mpp];
    g.strokeStyle = "#e6c77f"; g.lineWidth = 2.5; g.beginPath(); d.road.centerline.forEach(([e, n], i) => { const [x, y] = P(e, n); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke();
    g.font = "700 11px Cinzel, Georgia, serif"; g.textAlign = "center"; g.textBaseline = "middle";
    for (const h of d.holes) { const [x, y] = P(h.teeEN[0], h.teeEN[1]); g.fillStyle = "rgba(16,35,26,0.85)"; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); g.fillStyle = "#e6c77f"; g.fillText(String(h.n), x, y + 0.5); }
    const [cx, cy] = P(d.clubhouse.door[0], d.clubhouse.door[1]); g.fillStyle = "#b8693d"; g.fillRect(cx - 4, cy - 4, 8, 8);
    this.mapImg = cv;
    const big = $("ow-bigmap") as HTMLCanvasElement; big.getContext("2d")!.drawImage(cv, 0, 0);
  }
  private drawMini(): void {
    const g = this.mini.getContext("2d"); if (!g) return;
    const S = 176, mpp = 4, r = S / 2;
    g.save(); g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(r, r, r - 2, 0, 7); g.clip();
    g.fillStyle = "#1d2a1d"; g.fillRect(0, 0, S, S);
    let e = this.player.e, n = this.player.n, hd = this.player.heading;
    if (this.where === "interior") { e = this.world.data.clubhouse.door[0]; n = this.world.data.clubhouse.door[1] - 15; hd = 180 + this.fp.yaw / DEG; }
    if (this.car) hd = this.car.v.heading;
    if (this.mapImg) { const x = (e + 2560) / mpp, y = (1340 - n) / mpp, z = 1.6; g.drawImage(this.mapImg, x - r / z, y - r / z, S / z, S / z, 0, 0, S, S); }
    g.translate(r, r); g.rotate(hd * DEG);
    g.fillStyle = "#e6c77f"; g.strokeStyle = "#10231a"; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 7); g.lineTo(0, 3); g.lineTo(-6, 7); g.closePath(); g.fill(); g.stroke();
    g.restore();
    g.strokeStyle = "#c9a45c"; g.lineWidth = 2; g.beginPath(); g.arc(r, r, r - 2, 0, 7); g.stroke();
    g.fillStyle = "#e6c77f"; g.font = "700 11px Cinzel, Georgia, serif"; g.textAlign = "center"; g.fillText("N", r, 13);
  }
  private updateHud(): void {
    const z = this.zone;
    let loc = "Stock Farm Club";
    const pr = this.world.road.project(this.player.e, this.player.n);
    const door = this.world.data.clubhouse.door, pc = this.world.data.pool.main.c;
    if (this.ctl === "range") loc = "Driving Range";
    else if (this.ctl === "tennis") loc = "Tennis Courts";
    else if (z && z.label) loc = z.label;
    else if (Math.hypot(pc[0] - this.player.e, pc[1] - this.player.n) < 26) loc = "Clubhouse Pool";
    else if (Math.hypot(door[0] - this.player.e, door[1] - this.player.n) < 70) loc = "Stock Farm Clubhouse";
    else if (pr.dist < 12) loc = pr.along < this.world.data.road.junction.along ? "South Stock Farm Rd" : pr.along > this.world.data.road.drivewayJunctionAlong ? "Clubhouse Drive" : "Stock Farm Rd";
    else if (this.player.swimming) loc = "Clubhouse Pool";
    else { let best = 1e9, hn = 0; for (const h of this.world.data.holes) { const d = Math.min(Math.hypot(h.teeEN[0] - this.player.e, h.teeEN[1] - this.player.n), Math.hypot(h.pinEN[0] - this.player.e, h.pinEN[1] - this.player.n)); if (d < best) { best = d; hn = h.n; } } loc = best < 160 ? "Hole " + hn : this.player.e < -1050 ? "Bitterroot Valley pastures" : "Stock Farm Club"; }
    $("ow-loc").textContent = loc;
    const sp = this.ctl === "drive" && this.car ? Math.round(this.car.v.mph) + " mph · " + (this.car.v.surface === "road" ? "paved" : this.car.v.surface) + " · " + (pr.dist < 12 ? (pr.along / 1609.344).toFixed(2) + " of " + this.world.road.lengthMi.toFixed(2) + " mi" : "off road")
      : this.player.swimming ? "Swimming" : this.ctl === "range" ? "Driving Range" : this.ctl === "tennis" ? "Tennis" : this.player.speed > 4.5 ? "Sprinting" : this.player.speed > 0.3 ? "Walking" : "On foot";
    $("ow-speed").textContent = sp;
    $("ow-btn-skin").classList.toggle("hide", !(this.car && this.car.v.kind === "truck"));
    const so = $("ow-speedo");
    if (this.car && this.ctl === "drive") {
      so.classList.remove("hide");
      $("ow-speedo-v").textContent = String(Math.round(Math.abs(this.car.v.mph)));
      ($("ow-speedo-bar") as HTMLElement).style.width = Math.round(Math.min(1, Math.abs(this.car.v.speed) / this.car.v.spec.maxSpeed.road) * 100) + "%";
      $("ow-speedo-s").textContent = this.car.v.surface === "road" ? "PAVED" : this.car.v.surface.toUpperCase();
    } else so.classList.add("hide");
    $("ow-btn-skin").textContent = this.car?.v.skin === "cyber" ? "Ranch Pickup" : "Cybertruck";
    this.drawMini();
  }
  toast(title: string, sub = "", gold = false): void {
    $("ow-toast-t").textContent = title; $("ow-toast-s").textContent = sub;
    const t = $("ow-toast"); t.classList.remove("hide"); t.classList.toggle("gold", gold);
    this.toastT = 3.2;
  }

  // ---------------- input ----------------
  private bindInput(): void {
    window.addEventListener("keydown", (e) => {
      if (!this.active) return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", " ", "shift", "alt"].includes(k)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(k);
      if (k === "e" || k === "enter") this.act();
      if (k === " " && (this.ctl === "range" || this.ctl === "tennis")) this.swing();
      if (k === "m") this.toggleMap();
      if (k === "c") this.toggleSkin();
      if (k === "q" && this.ctl === "range") this.cycleClub();
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener("blur", () => this.keys.clear());
    const cv = this.host.renderer.domElement;
    let drag: { x: number; y: number; id: number } | null = null;
    cv.addEventListener("pointerdown", (e) => { if (!this.active) return; drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
    window.addEventListener("pointermove", (e) => {
      if (!drag || !this.active || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      if (this.where === "interior") { this.fp.yaw += dx * 0.005; this.fp.pitch = Math.max(-0.9, Math.min(0.9, this.fp.pitch - dy * 0.004)); return; }
      this.camYaw = (this.camYaw + dx * 0.3 + 360) % 360; this.camPitch = Math.max(-0.1, Math.min(1.1, this.camPitch + dy * 0.004)); this.camDragT = 2.5;
    });
    window.addEventListener("pointerup", () => { drag = null; });
    // virtual stick (touch)
    const st = $("ow-stick"), knob = st.querySelector("i") as HTMLElement;
    let sid: number | null = null;
    const move = (e: PointerEvent) => { const r = st.getBoundingClientRect(); const x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2); const l = Math.max(1, Math.hypot(x, y)); this.stick = { x: x / l, y: y / l }; knob.style.transform = "translate(" + (this.stick.x * 30) + "px," + (this.stick.y * 30) + "px)"; };
    st.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); sid = e.pointerId; st.setPointerCapture(e.pointerId); move(e); });
    st.addEventListener("pointermove", (e) => { if (e.pointerId === sid) move(e); });
    const up = () => { sid = null; this.stick = { x: 0, y: 0 }; knob.style.transform = ""; };
    st.addEventListener("pointerup", up); st.addEventListener("pointercancel", up);
    $("ow-prompt").addEventListener("click", () => this.act());
    $("ow-swing").addEventListener("pointerdown", (e) => { e.preventDefault(); this.swing(); });
    $("ow-club").addEventListener("click", () => this.cycleClub());
    $("ow-btn-map").addEventListener("click", () => this.toggleMap());
    $("ow-btn-skin").addEventListener("click", () => this.toggleSkin());
    $("ow-btn-golf").addEventListener("click", () => this.host.exitToGolf());
    $("ow-btn-sound").addEventListener("click", () => { if (this.audio.unlocked) this.audio.toggle(); else this.audio.unlock(); $("ow-btn-sound").textContent = "Sound · " + (this.audio.enabled ? "On" : "Off"); });
    const first = () => { if (!this.active) return; this.audio.unlock(); $("ow-btn-sound").textContent = "Sound · " + (this.audio.enabled ? "On" : "Off"); window.removeEventListener("pointerdown", first); window.removeEventListener("keydown", first); };
    window.addEventListener("pointerdown", first); window.addEventListener("keydown", first);
    $("ow-map-close").addEventListener("click", () => $("ow-map").classList.add("hide"));
    $("ow-drinks-close").addEventListener("click", () => $("ow-drinks").classList.add("hide"));
  }
  toggleMap(): void { $("ow-map").classList.toggle("hide"); }
}
