import "@fontsource/cinzel/500.css";
import "@fontsource/cinzel/700.css";
import "./style.css";
import * as THREE from "three";
import { Course, SharedTerrain, type HoleData, type SharedData, type Surface, type V3 } from "./course";
import { World } from "./scene";
import { Sfx } from "./audio";
import { CLUBS, YD, aimDir, autoSelectClub, club, recommendPower, simulateShot, yawTo, type ClubId, type ShotResult } from "./physics";
import { celebrates, isGir, newStats, scoreName, scoreToPar, type HoleStats } from "./scoring";
import { Round, FRONT9, HOLES, NINE_NAME, nineOf, fmtToPar, type Nine } from "./round";
import { MiniCamp } from "./minicamp/controller";
import { Tanner, clubCategory, thirdPersonCam } from "./tanner";
import { OpenWorld } from "./openworld/mode";

interface ManifestHole { hole: number; par: number; strokeIndex?: number; data: string; naip: string; tees: Record<string, number>; elevChangeFt: number }
interface Manifest { course: string; place: string; holes: ManifestHole[]; shared: string }

type Mode = "loading" | "intro" | "aim" | "swing" | "flight" | "settle" | "done";
type CamMode = "play" | "green" | "overhead";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const LIE_LABEL: Record<Surface, string> = { tee: "Tee", fairway: "Fairway", rough: "Rough", bunker: "Bunker", green: "Green", fringe: "Fringe", fescue: "Fescue", native: "Native", cart: "Cart Path", water: "Water" };

const sfx = new Sfx();
const params = new URLSearchParams(location.search);
const demo = params.get("demo");

let course: Course;
let world: World;
let manifest: Manifest;
let shared: SharedTerrain;
let round: Round;
const holeCache = new Map<number, Promise<HoleData>>();
const BASE = import.meta.env.BASE_URL;
async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(BASE + path);
  if (!r.ok) throw new Error(path + " " + r.status);
  return (await r.json()) as T;
}
function holeData(n: number): Promise<HoleData> {
  let p = holeCache.get(n);
  if (!p) { p = getJson<HoleData>(manifest.holes[n - 1]!.data); holeCache.set(n, p); p.catch(() => holeCache.delete(n)); }
  return p;
}
const timeout = (ms: number) => new Promise((r) => setTimeout(r, ms));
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
/** Tanner, the default 3rd-person golfer; the ball launches on his impact frame */
let tanner: Tanner;
let pendingImpact: (() => void) | null = null;
let impactDelay = 0;
const meter = { phase: 0, value: 0, power: 0, acc: 0 };
// ---------------- Mini-Camp ----------------
let mc: MiniCamp | null = null;
interface SavedRound { hole: number; ball: V3; strokes: number; stats: HoleStats; lie: Surface; onGreenYet: boolean; mode: Mode }
let savedRound: SavedRound | null = null;
// ---------------- Explore Stock Farm (open world) ----------------
let ow: OpenWorld | null = null;
let owLoading: Promise<OpenWorld> | null = null;
/** hole launched by walking / driving up to its tee in the open world (0 = none) */
let owHole = 0;
function getOpenWorld(): Promise<OpenWorld> {
  if (ow) return Promise.resolve(ow);
  if (!owLoading) {
    owLoading = OpenWorld.create({
      renderer: world.renderer, tanner, shared, base: BASE,
      playHole: (n, tee) => playHoleFromExplore(n, tee),
      exitToGolf: () => exitExplore(),
      unlockAudio: () => sfx.unlock(),
    }).then((o) => { ow = o; return o; });
    owLoading.catch(() => { owLoading = null; });
  }
  return owLoading;
}
/** the open world gets this long to load before we stop waiting and let the player back out (never an endless spinner) */
const EXPLORE_WATCHDOG_MS = 150000;
let owGaveUp = false;
function exploreFailed(why: string, spawn: string, fromHole: number): void {
  owGaveUp = true;
  const l = $("loading");
  l.innerHTML = "";
  const box = document.createElement("div");
  box.style.cssText = "text-align:center;max-width:560px;padding:0 20px;line-height:1.6";
  const t = document.createElement("div"); t.textContent = "Explore Stock Farm could not finish loading."; box.appendChild(t);
  const sm = document.createElement("div"); sm.style.cssText = "font-size:12px;opacity:.7;margin:6px 0 16px;letter-spacing:.04em"; sm.textContent = why.slice(0, 160); box.appendChild(sm);
  const mk = (label: string, fn: () => void) => { const b = document.createElement("button"); b.className = "ow-pill"; b.style.cssText = "margin:4px 6px;pointer-events:auto;cursor:pointer"; b.textContent = label; b.addEventListener("click", fn); box.appendChild(b); };
  mk("Try again", () => { owGaveUp = false; l.innerHTML = ""; void openExplore(spawn, fromHole); });
  mk("Back to the course", () => { l.classList.add("hide"); l.textContent = "Loading Stock Farm Club…"; if (mode === "intro") $("intro").classList.remove("hide"); });
  l.appendChild(box);
}
async function openExplore(spawn = "entrance", fromHole = 0): Promise<void> {
  if (mode === "flight" || mode === "swing") return;
  for (const id of ["complete", "picker", "scorecard", "restart", "intro"]) $(id).classList.add("hide");
  $("loading").textContent = "Loading Stock Farm open world…";
  $("loading").classList.remove("hide");
  owGaveUp = false;
  let wd = 0;
  try {
    const o = await Promise.race([getOpenWorld(), new Promise<never>((_, rej) => { wd = window.setTimeout(() => rej(new Error("timed out after " + EXPLORE_WATCHDOG_MS / 1000 + " s")), EXPLORE_WATCHDOG_MS); })]);
    if (fromHole) o.returnFromHole(fromHole); else o.enter(spawn);
  } catch (e) {
    console.error("[explore] failed", e);
    exploreFailed(String((e as Error)?.message ?? e), spawn, fromHole);
    return;
  } finally { clearTimeout(wd); }
  $("loading").classList.add("hide");
}
function playHoleFromExplore(n: number, tee: string): void {
  ow?.leave();
  world.scene.add(tanner);
  tanner.visible = true;
  owHole = n;
  if (tee === "copper" || tee === "gold" || tee === "silver") {
    teeId = tee;
    document.querySelectorAll<HTMLButtonElement>(".tee-chip").forEach((x) => x.classList.toggle("on", x.dataset.tee === tee));
  }
  if (course.data.hole === n) { round.startHole(n); resetHole(); mode = "aim"; prepareAim(true); }
  else void loadHole(n);
}
function exitExplore(): void {
  ow?.leave();
  world.scene.add(tanner);
  tanner.visible = true;
  tanner.anim.reset();
  if (mode === "intro" || mode === "loading") { mode = "intro"; resetHole(); $("intro").classList.remove("hide"); introCamera(); }
  else if (mode === "done") { placeTanner(); showComplete(); }
  else { placeTanner(); aimCamera(true); }
  updateHud();
}
/** swap hole geometry only (Mini-Camp): the stroke-play round, its card and mulligans are untouched */
async function loadCourse(n: number): Promise<void> {
  if (course && course.data.hole === n) return;
  mode = "loading";
  $("loading").textContent = "Loading Hole " + n + "…";
  $("loading").classList.remove("hide");
  try {
    const data = await holeData(n);
    course = new Course(data, shared);
    await Promise.race([world.loadHole(course), timeout(15000)]);
  } finally { $("loading").classList.add("hide"); }
}
function createMiniCamp(): MiniCamp {
  return new MiniCamp({
    world, sfx,
    course: () => course,
    loadCourse,
    setupShot(o) {
      for (const id of ["complete", "picker", "scorecard", "restart", "intro"]) $(id).classList.add("hide");
      ball = { ...o.ball }; strokes = o.shotNo - 1; stats = newStats(); onGreenYet = false; shot = null;
      wind = { mph: o.wind.mph, deg: o.wind.deg, x: o.wind.x, z: o.wind.z }; world.setWind(wind.x, wind.z);
      world.clearTracer(); world.setFlagPulled(false);
      mode = "aim"; prepareAim(true);
      if (o.club) clubId = o.club;
      if (o.aim) yaw = yawTo(ball, { x: o.aim.x, y: 0, z: o.aim.z });
      world.setGreenGrid(clubId === "P");
      previewDirty = true; aimCamera(true); updateHud();
    },
    mode: () => mode,
    shotT: () => shotT,
    setHud(a, b) { $("hud-hole").textContent = a; $("hud-round").textContent = b; },
    enter() {
      savedRound = { hole: course.data.hole, ball: { ...ball }, strokes, stats: JSON.parse(JSON.stringify(stats)) as HoleStats, lie, onGreenYet, mode };
    },
    exit() { void exitMiniCamp(); },
    forceMiss() { mode = "done"; meter.phase = 0; world.showPreview(null, null); updateHud(); },
    storage() { try { return window.localStorage; } catch { return null; } },
  });
}
/** leave Mini-Camp: reload the stroke-play hole and put the ball back exactly where the round left it */
async function exitMiniCamp(): Promise<void> {
  const s = savedRound; savedRound = null;
  if (!s) return;
  await loadCourse(s.hole);
  ball = { ...s.ball }; strokes = s.strokes; stats = s.stats; onGreenYet = s.onGreenYet; shot = null;
  world.clearTracer(); world.setFlagPulled(false);
  newWind(); applyHoleUi();
  if (s.mode === "intro") { mode = "intro"; resetHole(); $("intro").classList.remove("hide"); introCamera(); updateHud(); return; }
  if (s.mode === "done") { mode = "done"; world.setBall(ball); showComplete(); return; }
  mode = "aim"; prepareAim(true);
}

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
  if (typeof world !== "undefined" && world) world.setWind(wind.x, wind.z);
}

async function boot(): Promise<void> {
  manifest = await getJson<Manifest>("course-manifest.json");
  const startHole = Math.min(HOLES, Math.max(1, parseInt(params.get("hole") ?? "1", 10) || 1));
  const [sd, data] = await Promise.all([getJson<SharedData>(manifest.shared), holeData(startHole)]);
  shared = new SharedTerrain(sd);
  round = new Round(manifest.holes.map((h) => h.par));
  round.startHole(startHole);
  course = new Course(data, shared);
  world = new World($("game") as unknown as HTMLCanvasElement, course);
  tanner = new Tanner();
  world.scene.add(tanner);
  window.addEventListener("pagehide", () => tanner.dispose());
  // a lost GPU context (iOS Safari reclaims memory aggressively) cannot be resumed in place: tell the player and reload into Explore
  world.renderer.domElement.addEventListener("webglcontextlost", (ev) => {
    ev.preventDefault();
    const l = $("loading"); l.textContent = "Graphics memory was reclaimed by the browser. Reloading…"; l.classList.remove("hide");
    const u = new URL(location.href); if (ow?.active) u.searchParams.set("explore", "entrance");
    setTimeout(() => location.replace(u.toString()), 1500);
  });
  onResize();
  window.addEventListener("resize", onResize);
  await Promise.race([world.ready, timeout(15000)]);
  bindInput();
  mc = createMiniCamp();
  newWind();
  applyHoleUi();
  resetHole();
  $("loading").classList.add("hide");
  prefetch(startHole + 1);
  document.querySelectorAll<HTMLButtonElement>(".tee-chip").forEach((b) => { b.querySelector("small")!.textContent = String(manifest.holes.reduce((a, h) => a + (h.tees[b.dataset.tee!] ?? 0), 0)); });
  $("start").textContent = startHole === 1 ? "Start 18 Holes" : "Start Hole " + startHole;
  $("intro-sub").textContent = "18 Holes · Par " + manifest.holes.reduce((a, h) => a + h.par, 0) + " · Hamilton, Montana";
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
  const explore = params.get("explore");
  if (explore) void openExplore(explore);
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (ow && ow.active) { ow.update(dt); ow.render(); requestAnimationFrame(loop); return; }
    // while the open world streams in, the loading card covers the canvas: don't burn the main thread / GPU on golf frames
    if (owLoading && !ow && !owGaveUp) { requestAnimationFrame(loop); return; }
    tick(dt);
    world.update(dt);
    world.render();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  (window as unknown as { __golf: unknown }).__golf = { get mode() { return mode; }, get ball() { return ball; }, get strokes() { return strokes; },
    get hole() { return round.current; }, get mulligans() { return round.mulligans; }, get mull() { return [...round.mull]; }, restartNine: (n: Nine) => restartNine(n), restartRound: () => restartRound(), openScorecard: () => openScorecard(false), openPicker: () => openPicker(), get vegCounts() { return world.vegCounts; }, get minicamp() { return mc; }, get shotT() { return shotT; }, get recommended() { return recommended; }, get yaw() { return yaw; }, get courseHole() { return course.data.hole; }, get canMulligan() { return round.canMulligan(); }, get totals() { return round.totals(); }, get rows() { return round.rows(); },
    loadHole: (n: number) => loadHole(n), explore: (id?: string) => openExplore(id ?? "entrance"), get ow() { return ow; }, mulligan: () => takeMulligan(), autoplay: () => autoplay(), finish() { fireImpact(); if (mode === "flight" && shot) shotT = shot.duration; }, tanner: () => tanner, get swingPhase() { return tanner.anim.phase; }, strike(p: number, a: number) { if (mode !== "aim") return; meter.power = p; meter.acc = a; strike(); }, setYaw(y: number) { yaw = y; previewDirty = true; aimCamera(); }, get shot() { return shot && { events: shot.events.map((e) => e.type + ":" + (e.surface ?? "") + "@" + e.p.z.toFixed(0)), total: shot.total, carry: shot.carry }; }, world, course };
}

function prefetch(n: number): void { if (n >= 1 && n <= HOLES) void holeData(n).catch(() => undefined); }

/** Load hole n (data fetched on demand + cached), dispose the previous hole's GPU resources, tee up. */
async function loadHole(n: number): Promise<void> {
  if (mode === "loading" && course && course.data.hole === n) return;
  mode = "loading";
  for (const id of ["complete", "picker", "scorecard", "restart", "intro"]) $(id).classList.add("hide");
  $("loading").textContent = "Loading Hole " + n + "…";
  $("loading").classList.remove("hide");
  try {
    const data = await holeData(n);
    course = new Course(data, shared);
    await Promise.race([world.loadHole(course), timeout(15000)]);
  } catch (e) {
    $("loading").textContent = "Could not load Hole " + n + ": " + String(e);
    return;
  }
  round.startHole(n);
  newWind();
  applyHoleUi();
  resetHole();
  $("loading").classList.add("hide");
  mode = "aim";
  prepareAim(true);
  prefetch(n + 1);
}

function applyHoleUi(): void {
  const d = course.data, t = round.totals();
  $("hud-hole").textContent = "Hole " + d.hole + " · Par " + d.par;
  const nm = NINE_NAME[nineOf(d.hole)];
  $("hud-round").textContent = t.played ? nm + " · " + fmtToPar(t.toPar) + " thru " + t.played : "Stock Farm · " + nm;
  document.title = "Stock Farm Club · " + nm + " · Hole " + d.hole;
  $("mull-n").textContent = String(round.mulligans);
}

function openPicker(): void {
  if (mode === "flight" || mode === "loading" || mc?.active) return;
  const g = $("picker-grid");
  g.innerHTML = "";
  for (const h of manifest.holes) {
    if (h.hole === 1 || h.hole === FRONT9 + 1) {
      const nn = nineOf(h.hole), tt = round.totals(nn);
      const hd = document.createElement("div"); hd.className = "pick-head";
      hd.innerHTML = "<span>" + NINE_NAME[nn] + "</span><small>Par " + tt.par + (tt.played ? " · " + fmtToPar(tt.toPar) + " thru " + tt.played : "") + " · Mulligans " + round.mull[nn] + "/3</small>";
      g.appendChild(hd);
    }
    const c = round.card(h.hole);
    const b = document.createElement("button");
    b.className = "pick" + (h.hole === round.current ? " on" : "") + (c ? " done" : "");
    b.innerHTML = "<b>" + h.hole + "</b><small>Par " + h.par + " · " + (h.tees[teeId] ?? h.tees.gold) + "</small><i>" + (c ? c.strokes + " (" + fmtToPar(c.strokes - h.par) + ")" : "&nbsp;") + "</i>";
    b.addEventListener("click", () => { sfx.unlock(); void loadHole(h.hole); });
    g.appendChild(b);
  }
  $("picker-sub").textContent = "Tap any hole to play it now · " + (teeId[0]!.toUpperCase() + teeId.slice(1)) + " tees";
  $("picker").classList.remove("hide");
}

function openScorecard(final = false): void {
  const rows = round.rows(), t = round.totals();
  const cell = (r: (typeof rows)[number]) => {
    if (r.strokes === null) return "<td class='sc'>–</td>";
    const k = r.toPar! <= -2 ? "eagle" : r.toPar === -1 ? "birdie" : r.toPar === 0 ? "par" : r.toPar === 1 ? "bogey" : "dbl";
    return "<td class='sc'><span class='" + k + "'>" + r.strokes + "</span></td>";
  };
  let html = "<thead><tr><th>Hole</th><th>Par</th><th>Yds</th><th>Score</th><th>±</th><th>Putts</th><th>FW</th><th>GIR</th></tr></thead><tbody>";
  const sub = (label: string, tt: ReturnType<Round["totals"]>, yds: number, cls: string) =>
    "<tr class='" + cls + "'><td>" + label + "</td><td>" + tt.par + "</td><td>" + yds + "</td><td class='sc'>" + (tt.played ? tt.strokes : "–") + "</td><td>" + (tt.played ? fmtToPar(tt.toPar) : "") + "</td><td>" + (tt.played ? tt.putts : "") + "</td><td>" + (tt.played ? tt.fairways + "/" + tt.fairwayHoles : "") + "</td><td>" + (tt.played ? tt.gir + "/" + tt.played : "") + "</td></tr>";
  const ydsOf = (n?: Nine) => manifest.holes.filter((h) => n === undefined || nineOf(h.hole) === n).reduce((a, h) => a + (h.tees[teeId] ?? 0), 0);
  for (const r of rows) {
    const yd = manifest.holes[r.hole - 1]!.tees[teeId] ?? "";
    html += "<tr" + (r.hole === round.current && !final ? " class='cur'" : "") + "><td>" + r.hole + "</td><td>" + r.par + "</td><td>" + yd + "</td>" + cell(r) +
      "<td>" + (r.toPar === null ? "" : fmtToPar(r.toPar)) + "</td><td>" + (r.putts ?? "") + "</td><td>" + (r.fairwayHit === null ? (r.par === 3 && r.strokes !== null ? "—" : "") : r.fairwayHit ? "✓" : "✗") +
      "</td><td>" + (r.gir === null ? "" : r.gir ? "✓" : "✗") + "</td></tr>";
    if (r.hole === FRONT9) html += sub("Out", round.totals(0), ydsOf(0), "sub");
    if (r.hole === HOLES) html += sub("In", round.totals(1), ydsOf(1), "sub");
  }
  html += "</tbody><tfoot>" + sub("Tot", t, ydsOf(), "tot").replace("<tr class='tot'>", "<tr>") + "</tfoot>";
  $("sc-table").innerHTML = html;
  $("sc-title").textContent = final ? (t.toPar < 0 ? "18 Holes · " + fmtToPar(t.toPar) + "!" : "Round Complete") : "Scorecard · 18 Holes";
  $("sc-sub").textContent = (manifest.course + " · " + (teeId[0]!.toUpperCase() + teeId.slice(1)) + " tees · ") + (t.played === HOLES ? t.strokes + " strokes" : "thru " + t.played) + " · Mulligans F " + round.mull[0] + "/3 · B " + round.mull[1] + "/3";
  // keep the current hole in view inside the scrolling card
  requestAnimationFrame(() => { const cur = document.querySelector("#sc-table tr.cur") as HTMLElement | null; if (cur) cur.scrollIntoView({ block: "center" }); });
  $("sc-close").classList.toggle("hide", final);
  $("scorecard").classList.remove("hide");
}

function takeMulligan(): void {
  if (!(mode === "aim" || mode === "settle") || mc?.active) return;
  const s = round.mulligan();
  if (!s) return;
  ball = { ...s.ball }; strokes = s.strokes; stats = s.stats; onGreenYet = s.onGreenYet;
  shot = null;
  world.clearTracer();
  mode = "aim";
  prepareAim(true);
  clubId = s.clubId as ClubId; yaw = s.yaw;
  lie = s.lie as Surface;
  world.setGreenGrid(clubId === "P");
  previewDirty = true;
  aimCamera(true);
  applyHoleUi();
  updateHud();
  toast("Mulligan", round.mulligans + " left · replay the shot");
}

function restartHole(): void {
  round.restartHole();
  newWind(); resetHole(); applyHoleUi();
  for (const id of ["complete", "restart", "scorecard", "picker"]) $(id).classList.add("hide");
  mode = "aim"; prepareAim(true);
}
function restartRound(): void {
  round.restartRound();
  if (course.data.hole === 1) { restartHole(); return; }
  void loadHole(1);
}
/** Restart the Front 9 (Hole 1) or Back 9 (Hole 10): that nine's holes are cleared and its 3 mulligans refilled; the other nine is kept. */
function restartNine(n: Nine): void {
  const first = round.restartNine(n);
  if (course.data.hole === first) { restartHole(); applyHoleUi(); return; }
  void loadHole(first);
}

/** Debug / verification: plays the current hole with real physics (pure contact, recommended power) without animation. */
function autoplay(): number {
  let guard = 0;
  const trace: string[] = [];
  (window as unknown as { __trace: string[] }).__trace = trace;
  while (mode !== "done" && guard++ < 14) {
    if (mode === "settle") { mode = "aim"; prepareAim(true); }
    if (mode !== "aim") break;
    refreshPreview();
    if (clubId === "P") {
      const base = yawTo(ball, course.pin);
      for (let k = 0; k <= 40; k++) {
        const dy = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.006;
        const r = simulateShot(course, ball, { club: "P", power: recommended, accuracy: 0, yaw: base + dy, wind: { x: 0, z: 0 }, lie }, { seed: 7 });
        if (r.holed) { yaw = base + dy; break; }
      }
    }
    meter.power = recommended; meter.acc = 0;
    strike();
    const r = shot!;
    trace.push(clubId + "@" + lie + "->" + (r.holed ? "HOLED" : r.finalSurface) + (r.penalty ? "(" + r.penalty + ")" : "") + " " + Math.round(Math.hypot(course.pin.x - r.final.x, course.pin.z - r.final.z)) + "m");
    finishShot(r);
  }
  return strokes;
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
  clubId = "D"; yaw = yawTo(ball, course.pin);
  placeTanner();
}

function prepareAim(snap = false): void {
  lie = course.surfaceAt(ball.x, ball.z);
  if (lie === "water") lie = "rough";
  const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  clubId = autoSelectClub(d, lie, course.pin.y - ball.y);
  yaw = defaultYaw(d);
  world.setBall(ball);
  world.focusShadow(ball);
  world.setPuttLine(ball, course.pin);
  world.setFlagPulled(false);
  world.setGreenGrid(clubId === "P" || (lie === "fringe" && d < 30));
  meter.phase = 0; meter.value = 0;
  pendingImpact = null;
  tanner.setClub(clubCategory(clubId));
  camMode = "play";
  previewDirty = true;
  aimCamera(snap);
  updateHud();
}

/** Aim at the pin when it's reachable; otherwise at the point on the mapped centerline (doglegs) about one club-length out. */
function defaultYaw(d: number): number {
  const reach = club(clubId).carryYd * YD;
  const cl = course.data.centerline;
  if (clubId === "P" || d <= reach * 1.1) return yawTo(ball, course.pin);
  if (cl.length < 3) return smartYaw(yawTo(ball, course.pin));
  const pts = cl.map(([u, v]) => ({ x: u, y: 0, z: -v }));
  pts[pts.length - 1] = { ...course.pin };
  // walk the polyline from the far end back toward the ball; first sample within reach wins
  let target = course.pin as V3;
  outer: for (let i = pts.length - 1; i > 0; i--) {
    const a = pts[i]!, b = pts[i - 1]!;
    for (let k = 0; k <= 40; k++) {
      const t = k / 40, p = { x: a.x + (b.x - a.x) * t, y: 0, z: a.z + (b.z - a.z) * t };
      if (Math.hypot(p.x - ball.x, p.z - ball.z) <= reach * 0.97 && -p.z > -ball.z + 20) { target = p; break outer; }
    }
  }
  return smartYaw(yawTo(ball, target));
}

/** Caddie line: scan around the suggested line with a calm, pure shot through the real trees and keep the best leave. */
function smartYaw(base: number): number {
  const cost = (y: number) => {
    const r = simulateShot(course, ball, { club: clubId, power: 1, accuracy: 0, yaw: y, wind: { x: 0, z: 0 }, lie }, { seed: 3, noCup: true });
    const s = r.finalSurface;
    return Math.hypot(course.pin.x - r.final.x, course.pin.z - r.final.z) + (r.penalty ? 400 : 0) +
      (s === "fairway" || s === "green" ? 0 : s === "fringe" ? 3 : s === "rough" ? 14 : s === "bunker" ? 20 : 35) + Math.abs(y - base) * 30;
  };
  let best = base, bestC = cost(base);
  for (let k = 1; k <= 12; k++) for (const sg of [-1, 1]) {
    const y = base + sg * k * 0.02, c = cost(y);
    if (c < bestC) { bestC = c; best = y; }
  }
  return best;
}

/** Stand Tanner at address to the ball (current club, aim line, real terrain under each foot). */
function placeTanner(): void {
  const cat = clubCategory(clubId);
  if (tanner.cat !== cat) tanner.setClub(cat);
  tanner.placeAtBall(ball, yaw, (x, z) => (course.inBounds(x, z) ? course.heightAt(x, z) : ball.y));
}
function groundAt(x: number, z: number): number { return course.inBounds(x, z) ? course.heightAt(x, z) : ball.y; }
function aimCamera(snap = false): void {
  const dir = aimDir(yaw);
  if (mode === "aim" || mode === "swing" || mode === "intro" || mode === "settle") placeTanner();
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
  // classic 3rd-person view behind Tanner: on the target line, Tanner just left of centre, ball + line + landing area open
  const look = clubId === "P" ? Math.min(d, 6) : Math.min(Math.max(d, 40), club(clubId).carryYd * YD * 0.9);
  const cf = thirdPersonCam(ball, dir, clubCategory(clubId), groundAt, look);
  void by;
  world.setCamera(cf.pos, cf.look, snap, 4);
}

/** Address-camera framing: try a few real-world camera spots behind the ball and keep the one where the real
 *  lidar pines crowd the frame least (trees stay where they are; only the camera moves). */
function frameAddress(dir: { x: number; z: number }, lx: number, lz: number): { back: number; up: number; side: number } {
  const cands: { back: number; up: number; side: number }[] = [];
  for (const back of [9.5, 7.5, 11]) for (const up of [7.6, 10.5]) for (const side of [0, -2.5, 2.5]) cands.push({ back, up, side });
  const near = course.trees.filter((t) => Math.hypot(t.x - ball.x, t.z - ball.z) < Math.hypot(lx - ball.x, lz - ball.z) + 20);
  // sight lines to the landing zone (centre, both edges) and the near fairway
  const lh = course.inBounds(lx, lz) ? course.heightAt(lx, lz) : ball.y;
  const tgts: { x: number; y: number; z: number }[] = [];
  for (const [f, lat] of [[1, 0], [1, -14], [1, 14], [0.55, 0], [0.55, -9], [0.55, 9]] as [number, number][]) {
    const x = ball.x + (lx - ball.x) * f + dir.z * lat, z = ball.z + (lz - ball.z) * f - dir.x * lat;
    tgts.push({ x, y: (course.inBounds(x, z) ? course.heightAt(x, z) : lh) + 1, z });
  }
  let best = cands[0]!, bestS = Infinity, base = Infinity;
  for (const c of cands) {
    const cx = ball.x - dir.x * c.back + dir.z * c.side, cz = ball.z - dir.z * c.back - dir.x * c.side, cy = ball.y + c.up;
    let blocked = 0, n = 0;
    for (const t of tgts) for (let k = 1; k <= 36; k++) {
      const f = k / 37, x = cx + (t.x - cx) * f, y = cy + (t.y - cy) * f, z = cz + (t.z - cz) * f;
      n++;
      for (const tr of near) {
        if (Math.abs(tr.x - x) > 8 || Math.abs(tr.z - z) > 8) continue;
        if (y > tr.y0 + tr.h || y < tr.y0 + tr.h * 0.25) continue;
        if (Math.hypot(tr.x - x, tr.z - z) < tr.r * (1 - (y - tr.y0) / tr.h * 0.5) + 0.4) { blocked++; break; }
      }
    }
    const score = blocked / n + Math.abs(c.side) * 0.012 + Math.abs(c.back - 9.5) * 0.004 + (c.up - 7.6) * 0.006;
    if (c === cands[0]) base = score;
    if (score < bestS) { bestS = score; best = c; }
  }
  // the classic straight-behind view wins unless real trees clearly block the line to the landing zone
  if (base < 0.22 || base - bestS < 0.12) { best = cands[0]!; bestS = base; }
  (window as unknown as { __frame: unknown }).__frame = { ...best, score: +bestS.toFixed(3) };
  return best;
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
  $("btn-mull").classList.toggle("disabled", !(round.canMulligan() && (mode === "aim" || mode === "settle")));
  $("mull-n").textContent = String(round.mulligans);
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
  if (!mc?.active) round.snapshot({ ball: { ...ball }, strokes, lie, stats, onGreenYet, yaw, clubId });
  const pure = Math.abs(meter.acc) < 0.13;
  meter.phase = 3;
  shotStart = { ...ball };
  shot = simulateShot(course, ball, { club: clubId, power: meter.power, accuracy: pure ? 0 : meter.acc, yaw, wind: { x: wind.x, z: wind.z }, lie }, { seed: (Math.random() * 1e9) | 0 });
  if (mc?.active) mc.onStrike(shot);
  strokes++; stats.strokes = strokes;
  if (clubId === "P" && lie === "green") stats.putts++;
  // Tanner swings down from wherever the meter left his backswing; ball, sound, divot and tracer start on his impact frame
  const c = clubId, l = lie, power = meter.power, acc = meter.acc, at = { ...ball };
  pendingImpact = () => {
    if (pure && c !== "P") { sfx.pure(); flash(); }
    if (c === "P") { sfx.putt(power); world.setFlagPulled(true); }
    else if (c === "D" || c === "3W") sfx.driver(power);
    else if (l === "bunker") { sfx.bunker(); world.puff(at, "sand"); }
    else sfx.iron(power);
    if (c !== "P" && l !== "bunker") world.puff(at, "grass");
    const accTxt = c === "P" ? "" : pure ? "PURE" : acc > 0.6 ? "Slice" : acc > 0 ? "Fade" : acc < -0.6 ? "Hook" : "Draw";
    if (accTxt) toast(accTxt, Math.round(power * 100) + "% power", pure);
  };
  impactDelay = tanner.anim.startDownswing(power);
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

function fireImpact(): void {
  if (!pendingImpact) return;
  const f = pendingImpact; pendingImpact = null; impactDelay = 0; f();
}
function tick(dt: number): void {
  mc?.update(dt);
  // Tanner: backswing tracks the power meter; the downswing reaches the ball on its own tempo
  if (mode === "swing" && meter.phase === 1) tanner.anim.setBackswing(meter.value);
  if (tanner.update(dt)) fireImpact();
  if (pendingImpact) { impactDelay -= dt; if (impactDelay < -0.25) fireImpact(); }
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
  if (pendingImpact) return; // ball sits until the club gets there
  const rolling = landedAt >= 0;
  shotT += dt * (fast ? 3.2 : rolling ? (clubId === "P" ? 1 : 1.6) : 1.15);
  const p = samplePath(r, shotT);
  while (shotEvt < r.events.length && r.events[shotEvt]!.t <= shotT) {
    const e = r.events[shotEvt++]!;
    if (e.type === "land") {
      landedAt = e.t;
      if (clubId !== "P") world.markLanding(e.p);
      if (e.surface === "bunker") { sfx.bunker(); world.puff(e.p, "sand"); }
      else if (e.surface !== "water") { sfx.land(e.surface === "green" ? 0.4 : 0.8); if (clubId !== "P" && e.surface !== "green" && e.surface !== "cart") world.puff(e.p, "land"); }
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
  } else if (shotT > 0.75) { // hold the 3rd-person view a beat: Tanner's high finish as the ball climbs away
    const v = samplePath(r, Math.max(0, shotT - 0.25));
    let hx = p.x - v.x, hz = p.z - v.z; const hl = Math.hypot(hx, hz);
    if (hl < 0.05) { const d = aimDir(yaw); hx = d.x; hz = d.z; } else { hx /= hl; hz /= hl; }
    const back = landedAt >= 0 ? 10 : 15;
    world.setCamera(new THREE.Vector3(p.x - hx * back, p.y + (landedAt >= 0 ? 4 : 5.5), p.z - hz * back), new THREE.Vector3(p.x + hx * 4, p.y, p.z + hz * 4), false, landedAt >= 0 ? 2.2 : 1.6);
  }
  if (shotT >= r.duration) finishShot(r);
}

function finishShot(r: ShotResult): void {
  if (mc?.active) {
    ball = { ...r.final };
    world.setBall(ball);
    lie = r.penalty === "ob" ? course.surfaceAt(ball.x, ball.z) : r.finalSurface;
    if (r.holed) world.setFlagPulled(true);
    mode = "done";
    updateHud();
    mc.onShotFinished(r);
    return;
  }
  fireImpact();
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
    if (course.data.par === 3) stats.fairwayHit = null;
    round.recordHole(stats);
    applyHoleUi();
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
  if (mode !== "done") return;
  const par = course.data.par;
  if (course.data.hole === HOLES || round.isComplete()) { openScorecard(round.isComplete()); return; }
  $("res-sub").textContent = "Hole " + course.data.hole + " · Par " + par;
  const nx = round.nextHole();
  $("next").textContent = nx ? (nx === FRONT9 + 1 ? "Make the Turn · Hole 10" : "Next · Hole " + nx) : "Scorecard";
  $("res-name").textContent = scoreName(strokes, par);
  $("res-strokes").textContent = strokes + (strokes === 1 ? " stroke" : " strokes") + " · " + scoreToPar(strokes, par);
  $("st-fw").textContent = stats.fairwayHit === null ? "—" : stats.fairwayHit ? "✓" : "✗";
  $("st-gir").textContent = stats.gir ? "✓" : "✗";
  $("st-putts").textContent = String(stats.putts);
  $("st-drive").textContent = stats.longestDriveYd ? stats.longestDriveYd + " yds" : "—";
  $("complete").dataset.cel = celebrates(strokes, par);
  $("res-explore-row").classList.toggle("hide", !owHole);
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
  $("start-back").addEventListener("click", () => { sfx.unlock(); $("intro").classList.add("hide"); if (course.data.hole === FRONT9 + 1) { resetHole(); mode = "aim"; prepareAim(); } else void loadHole(FRONT9 + 1); });
  $("next").addEventListener("click", () => { sfx.unlock(); const nx = round.nextHole(); if (nx) void loadHole(nx); else { $("complete").classList.add("hide"); openScorecard(round.isComplete()); } });
  $("replay").addEventListener("click", () => { sfx.unlock(); restartHole(); });
  $("res-card").addEventListener("click", () => { sfx.unlock(); openScorecard(false); });
  $("btn-holes").addEventListener("click", () => { sfx.unlock(); openPicker(); });
  $("start-explore").addEventListener("click", () => { sfx.unlock(); void openExplore("entrance"); });
  $("btn-explore").addEventListener("click", () => { sfx.unlock(); void openExplore("entrance", owHole && course.data.hole === owHole ? owHole : 0); });
  $("res-explore").addEventListener("click", () => { sfx.unlock(); void openExplore("entrance", owHole || course.data.hole); });
  $("btn-holes2").addEventListener("click", () => { sfx.unlock(); openPicker(); });
  $("start-pick").addEventListener("click", () => { sfx.unlock(); openPicker(); });
  $("picker-close").addEventListener("click", () => $("picker").classList.add("hide"));
  $("picker-card").addEventListener("click", () => { $("picker").classList.add("hide"); openScorecard(false); });
  $("sc-close").addEventListener("click", () => $("scorecard").classList.add("hide"));
  $("sc-again").addEventListener("click", () => { sfx.unlock(); $("scorecard").classList.add("hide"); restartRound(); });
  $("btn-mull").addEventListener("click", () => { sfx.unlock(); takeMulligan(); });
  $("btn-restart").addEventListener("click", () => {
    if (mode === "flight" || mode === "loading" || mc?.active) return;
    sfx.unlock();
    $("rs-hole").textContent = "Restart Hole " + round.current;
    $("rs-mull").textContent = NINE_NAME[round.nine] + ": " + round.mulligans + "/3 mulligans left · 3 per nine";
    $("restart").classList.remove("hide");
  });
  $("rs-hole").addEventListener("click", () => { sfx.unlock(); restartHole(); });
  $("rs-round").addEventListener("click", () => { sfx.unlock(); $("restart").classList.add("hide"); restartRound(); });
  $("rs-front").addEventListener("click", () => { sfx.unlock(); $("restart").classList.add("hide"); restartNine(0); });
  $("rs-back").addEventListener("click", () => { sfx.unlock(); $("restart").classList.add("hide"); restartNine(1); });
  $("rs-cancel").addEventListener("click", () => $("restart").classList.add("hide"));
  window.addEventListener("keydown", (e) => {
    if (e.code === "Space") { e.preventDefault(); if (mode === "intro") $("start").click(); else if (mode === "done" && !$("complete").classList.contains("hide")) $("next").click(); else swingTap(); }
    else if (e.code === "ArrowLeft") nudge(clubId === "P" ? -0.004 : -0.009);
    else if (e.code === "ArrowRight") nudge(clubId === "P" ? 0.004 : 0.009);
    else if (e.code === "KeyC" || e.code === "ArrowUp" || e.code === "ArrowDown") cycleClub();
    else if (e.code === "KeyG") setCam("green");
    else if (e.code === "KeyO") setCam("overhead");
    else if (e.code === "KeyM") takeMulligan();
  });
}
function onResize(): void {
  const c = $("game") as unknown as HTMLCanvasElement;
  world.resize(c.clientWidth, c.clientHeight);
}

boot().catch((e) => { $("loading").textContent = "Could not load the course: " + String(e); });
