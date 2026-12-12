import "./style.css";
import * as THREE from "three";
import { Course, type HoleData, type Surface, type V3 } from "./course";
import { World } from "./scene";
import { Sfx } from "./audio";
import { CLUBS, YD, aimDir, autoSelectClub, club, recommendPower, simulateShot, yawTo, type ClubId, type ShotResult } from "./physics";
import { celebrates, isGir, newStats, scoreName, scoreToPar, type HoleStats } from "./scoring";

type Mode = "loading" | "intro" | "aim" | "swing" | "flight" | "settle" | "done";
type CamMode = "play" | "green" | "overhead";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const LIE_LABEL: Record<Surface, string> = { tee: "Tee", fairway: "Fairway", rough: "Rough", bunker: "Bunker", green: "Green", fringe: "Fringe", fescue: "Fescue", native: "Native", cart: "Cart Path", water: "Water" };

const sfx = new Sfx();
const params = new URLSearchParams(location.search);
const demo = params.get("demo");

let course: Course;
let world: World;
let mode: Mode = "loading";
let camMode: CamMode = "play";
let teeId = "gold";
let ball: V3 = { x: 0, y: 0, z: 0 };
let lie: Surface = "tee";
let clubId: ClubId = "D";
let yaw = 0;
let strokes = 0;
let stats: HoleStats = newStats();
let wind = { x: 0, z: 0, mph: 0, deg: 0 };
let shot: ShotResult | null = null;
let shotStart: V3 = ball;
let shotT = 0;
let shotEvt = 0;
let landedAt = -1;
let fast = false;
let settleT = 0;
let onGreenYet = false;
let recommended = 1;
let previewDirty = true;
const meter = { phase: 0, value: 0, power: 0, acc: 0 };

function fmtDist(m: number, onGreen: boolean): string {
  const yd = m / YD;
  if (onGreen || yd < 25) return Math.round(m / 0.3048) + " ft";
  return Math.round(yd) + " yds";
}
function newWind(): void {
  const mph = Math.round(Math.pow(Math.random(), 1.3) * 15);
  const deg = Math.random() * 360; // direction the wind blows toward, in world yaw terms
  const r = (deg * Math.PI) / 180, s = mph * 0.44704;
  wind = { mph, deg, x: Math.sin(r) * s, z: -Math.cos(r) * s };
}

async function boot(): Promise<void> {
  const res = await fetch(import.meta.env.BASE_URL + "hole1-data.json");
  const data = (await res.json()) as HoleData;
  course = new Course(data);
  world = new World($("game") as unknown as HTMLCanvasElement, course);
  onResize();
  window.addEventListener("resize", onResize);
  await Promise.race([world.ready, new Promise((r) => setTimeout(r, 15000))]);
  bindInput();
  newWind();
  resetHole();
  $("loading").classList.add("hide");
  if (demo) {
    $("intro").classList.add("hide");
    if (demo === "putt") {
      // a real spot on the Hole 1 green, ~7 m short-right of the pin
      const p = course.pin;
      let best = { x: p.x, z: p.z + 7 };
      for (let a = 0; a < Math.PI * 2; a += 0.1) {
        const q = { x: p.x + Math.sin(a) * 7, z: p.z + Math.cos(a) * 7 };
        if (course.surfaceAt(q.x, q.z) === "green" && q.z > p.z) { best = q; break; }
      }
      ball = { x: best.x, y: course.heightAt(best.x, best.z), z: best.z };
      strokes = 2; onGreenYet = true;
    }
    mode = "aim"; prepareAim(true);
  } else {
    mode = "intro";
    introCamera();
  }
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    tick(dt);
    world.update(dt);
    world.render();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  (window as unknown as { __golf: unknown }).__golf = { get mode() { return mode; }, get ball() { return ball; }, get strokes() { return strokes; }, finish() { if (mode === "flight" && shot) shotT = shot.duration; }, strike(p: number, a: number) { if (mode !== "aim") return; meter.power = p; meter.acc = a; strike(); }, setYaw(y: number) { yaw = y; previewDirty = true; aimCamera(); }, get shot() { return shot && { events: shot.events.map((e) => e.type + ":" + (e.surface ?? "") + "@" + e.p.z.toFixed(0)), total: shot.total, carry: shot.carry }; }, world, course };
}

function introCamera(): void {
  const t = course.teePos(teeId);
  const dir = aimDir(yawTo(t, course.pin));
  world.setCamera(new THREE.Vector3(t.x - dir.x * 30 + 14, t.y + 16, t.z - dir.z * 30), new THREE.Vector3(course.pin.x, course.pin.y + 8, course.pin.z), true);
}

function resetHole(): void {
  ball = course.teePos(teeId);
  strokes = 0; stats = newStats(); onGreenYet = false; shot = null;
  lie = "tee";
  world.clearTracer();
  world.setFlagPulled(false);
  $("complete").classList.add("hide");
}

function prepareAim(snap = false): void {
  lie = course.surfaceAt(ball.x, ball.z);
  if (lie === "water") lie = "rough";
  const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  clubId = autoSelectClub(d, lie, course.pin.y - ball.y);
  yaw = yawTo(ball, course.pin);
  world.setBall(ball);
  world.focusShadow(ball);
  world.setFlagPulled(false);
  world.setGreenGrid(clubId === "P" || (lie === "fringe" && d < 30));
  meter.phase = 0; meter.value = 0;
  camMode = "play";
  previewDirty = true;
  aimCamera(snap);
  updateHud();
}

function aimCamera(snap = false): void {
  const dir = aimDir(yaw);
  const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  const by = ball.y;
  if (camMode === "green") {
    const p = course.pin;
    world.setCamera(new THREE.Vector3(p.x - dir.x * 17, p.y + 7.5, p.z - dir.z * 17), new THREE.Vector3(p.x, p.y, p.z), snap, 2.5);
    world.setGreenGrid(true);
    return;
  }
  if (camMode === "overhead") {
    const m = { x: (ball.x + course.pin.x) / 2, z: (ball.z + course.pin.z) / 2 };
    const h = Math.max(95, d * 1.05);
    world.setCamera(new THREE.Vector3(m.x - dir.x * h * 0.45, Math.max(by, course.pin.y) + h, m.z - dir.z * h * 0.45), new THREE.Vector3(m.x + dir.x * d * 0.1, (by + course.pin.y) / 2, m.z + dir.z * d * 0.1), snap, 2.5);
    return;
  }
  world.setGreenGrid(clubId === "P" || (lie === "fringe" && d < 30));
  if (clubId === "P") {
    const back = 2.3 + Math.min(d, 20) * 0.12, up = 0.85 + Math.min(d, 20) * 0.06;
    const look = Math.min(d, 7);
    const lx = ball.x + dir.x * look, lz = ball.z + dir.z * look;
    world.setCamera(new THREE.Vector3(ball.x - dir.x * back, course.heightAt(ball.x - dir.x * back, ball.z - dir.z * back) + up, ball.z - dir.z * back),
      new THREE.Vector3(lx, course.heightAt(lx, lz) + 0.1, lz), snap, 4);
  } else {
    // look out to the landing zone so the fairway below an elevated tee reads clearly
    const look = Math.min(Math.max(d, 40), club(clubId).carryYd * YD * 0.9);
    const lx = ball.x + dir.x * look, lz = ball.z + dir.z * look;
    const lh = course.inBounds(lx, lz) ? course.heightAt(lx, lz) : by;
    world.setCamera(new THREE.Vector3(ball.x - dir.x * 9.5, by + 7.6, ball.z - dir.z * 9.5), new THREE.Vector3(lx, lh, lz), snap, 4);
  }
}

function refreshPreview(): void {
  previewDirty = false;
  const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  recommended = recommendPower(course, ball, clubId, yaw, lie);
  if (clubId === "P") {
    const dir = aimDir(yaw);
    const pts: V3[] = [];
    for (let s = 0; s <= d; s += 0.1) { const x = ball.x + dir.x * s, z = ball.z + dir.z * s; pts.push({ x, y: course.heightAt(x, z) + 0.01, z }); }
    world.showPreview(pts, null, 0.25);
  } else {
    const r = simulateShot(course, ball, { club: clubId, power: 1, accuracy: 0, yaw, wind: { x: 0, z: 0 }, lie }, { stopAtLanding: true, noTrees: true, noCup: true });
    const land = r.path[r.path.length - 1]!;
    world.showPreview(r.path, land, 2 + club(clubId).carryYd * 0.012);
  }
  updateHud();
}

// ---------------- HUD ----------------
function updateHud(): void {
  const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  const onG = lie === "green";
  $("hud-stroke").textContent = String(Math.max(1, strokes + (mode === "aim" || mode === "swing" ? 1 : 0)));
  $("hud-dist").textContent = fmtDist(d, onG);
  const elev = (course.pin.y - ball.y) / 0.3048;
  $("hud-elev").textContent = (Math.abs(elev) < 1 ? "± 0" : (elev < 0 ? "↓ " : "↑ ") + Math.round(Math.abs(elev))) + " ft";
  const lb = $("hud-lie");
  lb.textContent = LIE_LABEL[lie];
  lb.dataset.lie = lie;
  $("hud-wind-mph").textContent = wind.mph + " mph";
  const camYaw = yaw;
  const rel = (wind.deg * Math.PI) / 180 - camYaw;
  ($("hud-wind-arrow") as HTMLElement).style.transform = "rotate(" + rel + "rad)";
  const c = club(clubId);
  $("club-name").textContent = c.name;
  $("club-dist").textContent = c.id === "P" ? fmtDist(d, true) : c.carryYd + " yds";
  ($("tick") as HTMLElement).style.left = (16 + recommended * 84) + "%";
  $("tick").classList.toggle("hide", mode !== "aim" && mode !== "swing");
  $("btn-green").classList.toggle("on", camMode === "green");
  $("btn-over").classList.toggle("on", camMode === "overhead");
  $("swing").classList.toggle("disabled", !(mode === "aim" || mode === "swing"));
  $("swing-label").textContent = mode === "swing" ? (meter.phase === 1 ? (clubId === "P" ? "STRIKE" : "POWER") : "SNAP") : clubId === "P" ? "PUTT" : "SWING";
}
function drawMeter(): void {
  // track: 0..16 % = accuracy zone (value -0.16..0), 16..100 % = power 0..1
  const toPct = (v: number) => 16 + v * 84;
  ($("meter-fill") as HTMLElement).style.width = (meter.phase >= 1 ? Math.max(0, (meter.phase === 1 ? meter.value : meter.power)) * 84 : 0) + "%";
  ($("meter-mark") as HTMLElement).style.left = toPct(Math.max(-0.16, meter.value)) + "%";
  $("meter-mark").classList.toggle("hide", meter.phase === 0);
}
let toastTimer = 0;
function toast(title: string, sub = "", gold = false): void {
  const t = $("toast");
  t.innerHTML = "<b>" + title + "</b>" + (sub ? "<span>" + sub + "</span>" : "");
  t.classList.toggle("gold", gold);
  t.classList.remove("hide");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.add("hide"), 2200);
}

// ---------------- swing ----------------
function swingTap(): void {
  sfx.unlock();
  if (mode === "aim") {
    if (camMode !== "play") { camMode = "play"; aimCamera(); }
    mode = "swing"; meter.phase = 1; meter.value = 0; sfx.tick(); updateHud(); return;
  }
  if (mode !== "swing") return;
  if (meter.phase === 1) {
    meter.power = Math.min(1, meter.value);
    if (clubId === "P") { meter.acc = 0; strike(); return; }
    meter.phase = 2; sfx.tick(); updateHud(); return;
  }
  if (meter.phase === 2) {
    meter.acc = Math.max(-1, Math.min(1, meter.value / 0.16));
    strike();
  }
}
function strike(): void {
  const pure = Math.abs(meter.acc) < 0.13;
  if (pure && clubId !== "P") { sfx.pure(); flash(); }
  meter.phase = 3;
  shotStart = { ...ball };
  shot = simulateShot(course, ball, { club: clubId, power: meter.power, accuracy: pure ? 0 : meter.acc, yaw, wind: { x: wind.x, z: wind.z }, lie }, { seed: (Math.random() * 1e9) | 0 });
  strokes++; stats.strokes = strokes;
  if (clubId === "P") { sfx.putt(meter.power); if (lie === "green") stats.putts++; world.setFlagPulled(true); }
  else if (clubId === "D" || clubId === "3W") sfx.driver(meter.power);
  else if (lie === "bunker") { sfx.bunker(); world.puff(ball, "sand"); }
  else sfx.iron(meter.power);
  if (clubId !== "P" && lie !== "bunker") world.puff(ball, "grass");
  const accTxt = clubId === "P" ? "" : pure ? "PURE" : meter.acc > 0.6 ? "Slice" : meter.acc > 0 ? "Fade" : meter.acc < -0.6 ? "Hook" : "Draw";
  if (accTxt) toast(accTxt, Math.round(meter.power * 100) + "% power", pure);
  mode = "flight"; shotT = 0; shotEvt = 0; landedAt = -1; fast = false;
  camMode = "play";
  world.clearTracer();
  world.showPreview(null, null);
  updateHud();
}
function flash(): void { const f = $("flash"); f.classList.remove("go"); void f.offsetWidth; f.classList.add("go"); }

function samplePath(r: ShotResult, t: number): V3 {
  const p = r.path;
  if (t >= p[p.length - 1]!.t) return p[p.length - 1]!;
  let lo = 0, hi = p.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p[m]!.t <= t) lo = m; else hi = m; }
  const a = p[lo]!, b = p[hi]!, k = (t - a.t) / Math.max(1e-6, b.t - a.t);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
}

function tick(dt: number): void {
  if (mode === "swing") {
    if (meter.phase === 1) {
      meter.value += dt / (clubId === "P" ? 1.35 : 1.05);
      if (meter.value >= 1) { meter.value = 1; meter.power = 1; if (clubId === "P") { meter.acc = 0; strike(); } else { meter.phase = 2; updateHud(); } }
    } else if (meter.phase === 2) {
      meter.value -= dt * 1.35;
      if (meter.value <= -0.16) { meter.value = -0.16; meter.acc = -1; strike(); }
    }
    drawMeter();
  } else if (mode === "aim") {
    if (previewDirty) refreshPreview();
    drawMeter();
  }
  if (mode === "flight" && shot) flightTick(dt);
  if (mode === "settle") {
    settleT -= dt;
    if (settleT <= 0) { mode = "aim"; prepareAim(); }
  }
  if (mode === "intro") {
    // slow scenic drift toward the green
  }
}

function flightTick(dt: number): void {
  const r = shot!;
  const rolling = landedAt >= 0;
  shotT += dt * (fast ? 3.2 : rolling ? (clubId === "P" ? 1 : 1.6) : 1.15);
  const p = samplePath(r, shotT);
  while (shotEvt < r.events.length && r.events[shotEvt]!.t <= shotT) {
    const e = r.events[shotEvt++]!;
    if (e.type === "land") {
      landedAt = e.t;
      if (e.surface === "bunker") { sfx.bunker(); world.puff(e.p, "sand"); }
      else if (e.surface !== "water") { sfx.land(e.surface === "green" ? 0.4 : 0.8); }
    } else if (e.type === "bounce" && e.surface === "bunker") { sfx.bunker(); world.puff(e.p, "sand"); }
    else if (e.type === "bounce" && e.surface === "cart") sfx.clack();
    else if (e.type === "tree") { sfx.rustle(); world.puff(e.p, "leaves"); }
    else if (e.type === "trunk") { sfx.clack(); world.puff(e.p, "leaves"); }
    else if (e.type === "lipout") { sfx.clack(); toast("Lip out!", "So close"); }
    else if (e.type === "cup") sfx.rattle();
    else if (e.type === "water") { sfx.splash(); world.puff(e.p, "splash"); }
  }
  world.setBall(p);
  world.focusShadow(p);
  if (landedAt < 0) world.addTracerPoint(p);
  // camera: launch view for a beat, then chase
  if (clubId === "P") {
    const dir = aimDir(yaw);
    world.setCamera(new THREE.Vector3(p.x - dir.x * 2.8, course.heightAt(p.x - dir.x * 2.8, p.z - dir.z * 2.8) + 1.05, p.z - dir.z * 2.8), new THREE.Vector3(p.x + dir.x * 2, p.y, p.z + dir.z * 2), false, 3);
  } else if (shotT > 0.45) {
    const v = samplePath(r, Math.max(0, shotT - 0.25));
    let hx = p.x - v.x, hz = p.z - v.z; const hl = Math.hypot(hx, hz);
    if (hl < 0.05) { const d = aimDir(yaw); hx = d.x; hz = d.z; } else { hx /= hl; hz /= hl; }
    const back = landedAt >= 0 ? 10 : 15;
    world.setCamera(new THREE.Vector3(p.x - hx * back, p.y + (landedAt >= 0 ? 4 : 5.5), p.z - hz * back), new THREE.Vector3(p.x + hx * 4, p.y, p.z + hz * 4), false, landedAt >= 0 ? 2.2 : 1.6);
  }
  if (shotT >= r.duration) finishShot(r);
}

function finishShot(r: ShotResult): void {
  const wasTee = strokes === 1;
  if (r.penalty) {
    strokes++; stats.penalties++; stats.strokes = strokes;
    toast(r.penalty === "water" ? "Water hazard" : "Out of bounds", r.penalty === "water" ? "+1 penalty · drop" : "+1 penalty · replay from the last spot");
    ball = { ...r.final };
  } else ball = { ...r.final };
  world.setBall(ball);
  const surf = r.penalty === "ob" ? course.surfaceAt(ball.x, ball.z) : r.finalSurface;
  if (wasTee) {
    stats.fairwayHit = !r.penalty && surf === "fairway";
    if (!r.penalty && (clubId === "D" || clubId === "3W")) stats.longestDriveYd = Math.max(stats.longestDriveYd, Math.round(r.total / YD));
  }
  if (!onGreenYet && (surf === "green" || r.holed)) { onGreenYet = true; stats.gir = isGir(strokes, course.data.par); }
  if (r.holed) {
    mode = "done";
    stats.strokes = strokes;
    const cel = celebrates(strokes, course.data.par);
    setTimeout(() => sfx.chord(cel), 350);
    world.setFlagPulled(true);
    setTimeout(showComplete, 1500);
    toast(scoreName(strokes, course.data.par) + "!", "", true);
    return;
  }
  if (!r.penalty) {
    const moved = Math.round(r.total / YD);
    const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
    const head = LIE_LABEL[surf];
    toast(clubId === "P" ? fmtDist(d, true) + " left" : head + " · " + moved + " yds", clubId === "P" ? head : fmtDist(d, surf === "green") + " to the pin");
  }
  mode = "settle"; settleT = r.penalty ? 1.8 : 1.15;
  lie = surf;
  updateHud();
}

function showComplete(): void {
  const par = course.data.par;
  $("res-name").textContent = scoreName(strokes, par);
  $("res-strokes").textContent = strokes + (strokes === 1 ? " stroke" : " strokes") + " · " + scoreToPar(strokes, par);
  $("st-fw").textContent = stats.fairwayHit ? "✓" : "✗";
  $("st-gir").textContent = stats.gir ? "✓" : "✗";
  $("st-putts").textContent = String(stats.putts);
  $("st-drive").textContent = stats.longestDriveYd ? stats.longestDriveYd + " yds" : "—";
  $("complete").dataset.cel = celebrates(strokes, par);
  $("complete").classList.remove("hide");
}

// ---------------- input ----------------
function nudge(rad: number): void {
  if (mode !== "aim") return;
  yaw += rad; previewDirty = true;
  if (camMode === "play") aimCamera();
  updateHud();
}
function cycleClub(): void {
  if (mode !== "aim") return;
  const list = CLUBS.filter((c) => c.id !== "D" || lie === "tee");
  const i = list.findIndex((c) => c.id === clubId);
  clubId = list[(i + 1) % list.length]!.id;
  const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  world.setFlagPulled(false);
  previewDirty = true;
  aimCamera();
  updateHud();
}
function setCam(m: CamMode): void {
  if (mode !== "aim" && mode !== "intro") return;
  camMode = camMode === m ? "play" : m;
  aimCamera();
  updateHud();
}
function bindInput(): void {
  const canvas = $("game");
  let dragX: number | null = null;
  canvas.addEventListener("pointerdown", (e) => { sfx.unlock(); dragX = e.clientX; if (mode === "flight") fast = true; });
  window.addEventListener("pointermove", (e) => {
    if (dragX === null || mode !== "aim") return;
    const dx = e.clientX - dragX; dragX = e.clientX;
    nudge(dx * (clubId === "P" ? 0.0012 : 0.0026));
  });
  window.addEventListener("pointerup", () => { dragX = null; });
  const hold = (id: string, dir: number) => {
    const el = $(id); let timer = 0;
    const step = () => nudge(dir * (clubId === "P" ? 0.004 : 0.009));
    el.addEventListener("pointerdown", (e) => { e.preventDefault(); sfx.unlock(); step(); timer = window.setInterval(step, 60); });
    const stop = () => clearInterval(timer);
    el.addEventListener("pointerup", stop); el.addEventListener("pointerleave", stop); el.addEventListener("pointercancel", stop);
  };
  hold("aim-l", -1); hold("aim-r", 1);
  $("swing").addEventListener("pointerdown", (e) => { e.preventDefault(); swingTap(); });
  $("club").addEventListener("click", () => { sfx.unlock(); cycleClub(); });
  $("btn-green").addEventListener("click", () => setCam("green"));
  $("btn-over").addEventListener("click", () => setCam("overhead"));
  $("btn-mute").addEventListener("click", () => { sfx.unlock(); sfx.setMuted(!sfx.muted); $("btn-mute").classList.toggle("on", sfx.muted); $("btn-mute").textContent = sfx.muted ? "🔇" : "🔊"; });
  document.querySelectorAll<HTMLButtonElement>(".tee-chip").forEach((b) => b.addEventListener("click", () => {
    teeId = b.dataset.tee!;
    document.querySelectorAll(".tee-chip").forEach((x) => x.classList.toggle("on", x === b));
    resetHole(); introCamera();
  }));
  $("start").addEventListener("click", () => { sfx.unlock(); $("intro").classList.add("hide"); resetHole(); mode = "aim"; prepareAim(); });
  $("again").addEventListener("click", () => { sfx.unlock(); newWind(); resetHole(); mode = "aim"; prepareAim(); });
  window.addEventListener("keydown", (e) => {
    if (e.code === "Space") { e.preventDefault(); if (mode === "intro") $("start").click(); else if (mode === "done") $("again").click(); else swingTap(); }
    else if (e.code === "ArrowLeft") nudge(clubId === "P" ? -0.004 : -0.009);
    else if (e.code === "ArrowRight") nudge(clubId === "P" ? 0.004 : 0.009);
    else if (e.code === "KeyC" || e.code === "ArrowUp" || e.code === "ArrowDown") cycleClub();
    else if (e.code === "KeyG") setCam("green");
    else if (e.code === "KeyO") setCam("overhead");
  });
}
function onResize(): void {
  const c = $("game") as unknown as HTMLCanvasElement;
  world.resize(c.clientWidth, c.clientHeight);
}

boot().catch((e) => { $("loading").textContent = "Could not load Hole 1: " + String(e); });
