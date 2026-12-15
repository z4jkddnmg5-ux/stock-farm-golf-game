import "@fontsource/cinzel/500.css";
import "@fontsource/cinzel/700.css";
import "./style.css";
import * as THREE from "three";
import { Course, SharedTerrain, type HoleData, type SharedData, type Surface, type V3 } from "./course";
import { World } from "./scene";
import { failLoading, hideLoading, setLoading, showLoading, trackLoading } from "./loading";
import { DynamicResolution } from "./render-quality";
import { Sfx } from "./audio";
import { CLUBS, GREEN_STIMP, YD, aimDir, autoSelectClub, clearLipClub, club, recommendPower, simulateShot, yawTo, type ClubId, type CourseLike, type ShotResult } from "./physics";
import { celebrates, isPutt, newStats, scoreName, scoreToPar, settleShot, type HoleStats } from "./scoring";
import { Round, FRONT9, HOLES, NINE_NAME, nineOf, fmtToPar, type Nine } from "./round";
import { ReplayUi } from "./replay-ui";
import { ClubPicker, bagFor } from "./club-picker";
import { FlyoverUi } from "./flyover-ui";
import { FlyoverLog, FlyoverRun, buildFlyPath, flyInputFor, loadFlyoverPref } from "./flyover";
import { ECAM, EagleCamLog, EagleCamRun, crownMid, eagleCamPose, pickEagleCamClock } from "./eagle-cam";
import { EagleCamUi } from "./eagle-cam-ui";
import { ReplayClock, StateGuard, freezeRecord, isGreatShot, type ShotRecord } from "./replay";
import { Golfer, clubCategory, thirdPersonCam, straightOnDir, frameUse } from "./golfer";
import { availableGolfers, loadGolferChoice, saveGolferChoice, type GolferDef } from "./golfers";
import { newRoundId, submitRound, type Submitted } from "./best-rounds";
import { renderCard } from "./scorecard";
import { PREVIEW_LABEL, flatRollFt, loadPreviewMode, meterAtPower, meterScaleFt, nextPreviewMode, powerAtMeter, puttPreview, savePreviewMode, slopeRead, slopeText, type PreviewMode, type SlopeRead } from "./putting";
import { BAND_ORDER, PUTT_BANDS, PuttSession, RangeSession, breakFromPath, cupSpots, mulberry32, puttSpot, rangeTargets, targetFor, type PracticeKind, type PuttBand, type RangeTarget } from "./practice";

interface ManifestHole { hole: number; par: number; strokeIndex?: number; data: string; naip: string; tees: Record<string, number>; elevChangeFt: number }
interface Manifest { course: string; place: string; holes: ManifestHole[]; shared: string; practice: Record<PracticeKind, { data: string; naip: string }> }
interface RangeData { yardage: { yd: number; uv: [number, number] }[]; targets: { uv: [number, number]; ring: [number, number][] }[]; bays: [number, number][] }
type GameMode = "round" | PracticeKind;

type Mode = "loading" | "intro" | "aim" | "swing" | "flight" | "settle" | "done" | "fly" | "eagle";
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
// putting: dotted break read (difficulty setting in localStorage), the meter scale in feet and the slope read
let previewMode: PreviewMode = loadPreviewMode();
let puttScaleFt = 25;
let puttFresh = true;
let puttLiveN = 0;
let slopeInfo: SlopeRead | null = null;
let previewDirty = true;
/** the 3rd-person golfer (roster choice, Tanner by default); the ball launches on his impact frame */
let golfer: Golfer;
let golferDef: GolferDef = loadGolferChoice();
let pendingImpact: (() => void) | null = null;
let impactDelay = 0;
const meter = { phase: 0, value: 0, power: 0, acc: 0 };
// ---------------- game modes: 18-hole round, Driving Range, Putting Green ----------------
let gameMode: GameMode = "round";
interface SavedRound { hole: number; ball: V3; strokes: number; stats: HoleStats; lie: Surface; onGreenYet: boolean; mode: Mode; clubId: ClubId; yaw: number }
/** the stroke-play round, frozen while the player visits the menu / practice facilities */
let savedRound: SavedRound | null = null;
let roundBegun = false;
const practiceCache = new Map<PracticeKind, Promise<HoleData>>();
function practiceData(k: PracticeKind): Promise<HoleData> {
  let p = practiceCache.get(k);
  if (!p) { p = getJson<HoleData>(manifest.practice[k].data); practiceCache.set(k, p); p.catch(() => practiceCache.delete(k)); }
  return p;
}
const prand = mulberry32((Date.now() & 0x7fffffff) || 1);
interface RangeState { targets: RangeTarget[]; target: RangeTarget; manual: boolean; session: RangeSession; tee: V3 }
interface PuttState { cups: V3[]; cup: number; band: PuttBand; session: PuttSession; start: V3 }
let range: RangeState | null = null;
let putt: PuttState | null = null;
const hideOverlays = () => { for (const id of ["complete", "picker", "scorecard", "restart", "intro", "about", "shotcard"]) $(id).classList.add("hide"); };
/** swap the course geometry (hole or practice facility) behind the loading card */
async function swapCourse(data: Promise<HoleData>, label: string): Promise<boolean> {
  abortFlyover();
  mode = "loading";
  hideOverlays();
  showLoading("Loading " + label + "…", 0.08);
  let stop = (): void => undefined;
  try {
    const d = await data;
    course = new Course(d, shared);
    void world.loadHole(course);
    stop = trackLoading(() => world.loadProgress(), 0.15, 0.95);
    await Promise.race([world.readyCore, timeout(15000)]); // mountains / sculpted pines never hold the card
  } catch (e) {
    stop();
    failLoading("Could not load " + label + ": " + String(e));
    return false;
  }
  stop();
  hideLoading();
  return true;
}
function saveRound(): void {
  if (gameMode !== "round" || !roundBegun || mode === "loading" || mode === "intro") return;
  savedRound = { hole: course.data.hole, ball: { ...ball }, strokes, stats: JSON.parse(JSON.stringify(stats)) as HoleStats, lie, onGreenYet, mode: mode === "settle" ? "aim" : mode, clubId, yaw };
}
async function enterPractice(k: PracticeKind): Promise<void> {
  lastRec = null; autoReplayIn = -1;
  if (mode === "flight" || mode === "swing") return;
  sfx.unlock();
  if (gameMode === k && mode !== "intro" && mode !== "loading") { hideOverlays(); return; }
  saveRound();
  if (gameMode !== k) {
    const ok = await swapCourse(practiceData(k), k === "range" ? "the Driving Range" : "the Putting Green");
    if (!ok) return;
    gameMode = k;
    if (k === "range") {
      const rd = (course.data as HoleData & { range: RangeData }).range;
      const targets = rangeTargets(rd);
      range = { targets, target: targetFor(targets, club("7i").carryYd), manual: false, session: new RangeSession(), tee: course.teePos("range") };
      putt = null;
      world.setRangeFlags(targets);
      clubId = "7i";
      newWind();
    } else {
      const cups = cupSpots(course, 4, (Date.now() & 0xffff) || 7);
      putt = { cups, cup: 0, band: "mid", session: new PuttSession(), start: course.teePos("putting") };
      range = null;
      wind = { x: 0, z: 0, mph: 0, deg: 0 }; world.setWind(0, 0);
    }
  }
  hideOverlays();
  nextPracticeBall();
  mode = "aim";
  prepareAim(true);
  applyHoleUi();
}
/** re-tee on the range / put a fresh ball down on the practice green */
function nextPracticeBall(): void {
  shot = null; strokes = 0; stats = newStats(); onGreenYet = false;
  // the last ball's tracer stays until the next strike (cleared in strike()), on the range too
  world.setFlagPulled(false);
  if (gameMode === "range" && range) {
    ball = { ...range.tee };
    setPin(range.target, true);
  } else if (gameMode === "putting" && putt) {
    const cup = putt.cups[putt.cup] ?? course.pin;
    setPin(cup, false);
    ball = puttSpot(course, cup, putt.band, prand);
    onGreenYet = true;
  }
}
function setPin(p: { x: number; z: number }, hidden: boolean): void {
  course.pin.x = p.x; course.pin.z = p.z; course.pin.y = course.heightAt(p.x, p.z);
  world.syncPin(hidden);
}
/** back to stroke play: the saved round (exact ball, score and club) or a fresh tee */
async function resumeRound(): Promise<void> {
  const s = savedRound;
  const hole = s?.hole ?? round.current;
  if (gameMode !== "round" || course.data.hole !== hole) {
    const ok = await swapCourse(holeData(hole), "Hole " + hole);
    if (!ok) return;
  }
  gameMode = "round"; range = null; putt = null;
  hideOverlays();
  newWind(); applyHoleUi();
  if (!s) { resetHole(); roundBegun = true; mode = "aim"; prepareAim(true); maybeFlyover(); return; }
  savedRound = null;
  ball = { ...s.ball }; strokes = s.strokes; stats = s.stats; onGreenYet = s.onGreenYet; shot = null;
  world.clearTracer(); world.setFlagPulled(false);
  if (s.mode === "done") { mode = "done"; world.setBall(ball); placeGolfer(); showComplete(); return; }
  mode = "aim"; prepareAim(true);
  clubId = s.clubId; yaw = s.yaw; golfer.setClub(clubCategory(clubId)); previewDirty = true; aimCamera(true); updateHud();
}
/** main-menu "Choose your golfer": only golfers whose GLB ships are offered; the choice persists */
function renderGolferPicker(): void {
  const row = document.getElementById("gp-row");
  if (!row) return;
  const list = availableGolfers();
  row.replaceChildren(...list.map((g) => {
    const b = document.createElement("button");
    b.className = "gp-card" + (g.id === golferDef.id ? " on" : "");
    b.dataset.golfer = g.id;
    b.setAttribute("aria-pressed", String(g.id === golferDef.id));
    const ini = g.name.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
    const crest = document.createElement("span"); crest.className = "gp-crest"; crest.textContent = ini;
    const nm = document.createElement("b"); nm.textContent = g.name;
    const tt = document.createElement("small"); tt.textContent = g.title;
    b.append(crest, nm, tt);
    b.addEventListener("click", () => chooseGolfer(g.id));
    return b;
  }));
  row.classList.toggle("solo", list.length === 1);
}
function chooseGolfer(id: string): void {
  const def = availableGolfers().find((g) => g.id === id);
  if (!def) return;
  saveGolferChoice(def.id);
  if (def.id !== golferDef.id) {
    golferDef = def;
    const old = golfer;
    golfer = new Golfer(def);
    world.scene.add(golfer);
    golfer.setClub(clubCategory(clubId));
    placeGolfer();
    old.dispose();
  }
  renderGolferPicker();
}
function openMenu(): void {
  if (mode === "flight" || mode === "swing" || mode === "loading") return;
  abortFlyover();
  abortEagleCam();
  saveRound();
  hideOverlays();
  mode = "intro";
  world.showPreview(null, null);
  const resume = gameMode === "round" && savedRound !== null;
  const nm = NINE_NAME[nineOf(savedRound?.hole ?? round.current)];
  $("start").innerHTML = resume ? "Resume Round<small>Hole " + savedRound!.hole + " · " + nm + "</small>" : gameMode === "round" || !roundBegun ? "Play 18 Holes" : "Back to the Round<small>Hole " + (savedRound?.hole ?? round.current) + "</small>";
  $("start-range").innerHTML = gameMode === "range" ? "Driving Range<small>Back to your bay · " + (range?.session.balls ?? 0) + " balls hit</small>" : "Driving Range<small>Real north tee line · yardage markers</small>";
  $("start-putting").innerHTML = gameMode === "putting" ? "Putting Green<small>Back to the green · " + (putt ? putt.session.made + "/" + putt.session.tries + " made" : "") + "</small>" : "Putting Green<small>Practice green · Stimp 11</small>";
  $("intro").classList.remove("hide");
  updateHud();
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
  setLoading("Reading the course…", 0.08);
  manifest = await getJson<Manifest>("course-manifest.json");
  const startHole = Math.min(HOLES, Math.max(1, parseInt(params.get("hole") ?? "1", 10) || 1));
  const [sd, data] = await Promise.all([getJson<SharedData>(manifest.shared), holeData(startHole)]);
  setLoading("Surveying the terrain…", 0.22);
  shared = new SharedTerrain(sd);
  round = new Round(manifest.holes.map((h) => h.par));
  round.startHole(startHole);
  course = new Course(data, shared);
  world = new World($("game") as unknown as HTMLCanvasElement, course);
  golfer = new Golfer(golferDef);
  world.scene.add(golfer);
  window.addEventListener("pagehide", () => golfer.dispose());
  renderGolferPicker();
  // a lost GPU context (iOS Safari reclaims memory aggressively) cannot be resumed in place: reload onto the same hole
  world.renderer.domElement.addEventListener("webglcontextlost", (ev) => {
    ev.preventDefault();
    showLoading("Reloading Stock Farm Club…", 0.1);
    const u = new URL(location.href); if (gameMode === "round") u.searchParams.set("hole", String(course.data.hole));
    setTimeout(() => location.replace(u.toString()), 1500);
  });
  onResize();
  window.addEventListener("resize", onResize);
  // first-load gate: the hole itself. The Bitterroot range and the sculpted pines stream in behind the card (they fade / swap in a moment later)
  const stopTrack = trackLoading(() => world.loadProgress(), 0.3, 0.97);
  await Promise.race([world.readyCore, timeout(15000)]);
  stopTrack();
  bindInput();
  newWind();
  applyHoleUi();
  resetHole();
  hideLoading();
  prefetch(startHole + 1);
  document.querySelectorAll<HTMLButtonElement>(".tee-chip").forEach((b) => { b.querySelector("small")!.textContent = String(manifest.holes.reduce((a, h) => a + (h.tees[b.dataset.tee!] ?? 0), 0)); });
  $("start").textContent = startHole === 1 ? "Play 18 Holes" : "Start Hole " + startHole;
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
    roundBegun = true;
    mode = "aim"; prepareAim(true);
  } else {
    mode = "intro";
    introCamera();
  }
  const pmode = params.get("practice");
  if (pmode === "range" || pmode === "putting") void enterPractice(pmode);
  let last = performance.now();
  // dynamic resolution (phones / tablets / slow desktops): pixel ratio follows real frame time; ?pr=1.5 pins it for QA
  const q = world.quality, pin = parseFloat(params.get("pr") ?? "");
  if (pin > 0) world.setPixelRatio(pin);
  const pr0 = world.renderer.getPixelRatio();
  const dyn = pin > 0 ? null : new DynamicResolution(pr0, Math.min(q.prMin, pr0), Math.max(pr0, Math.min(q.prMax, window.devicePixelRatio || 1)));
  const loop = (now: number) => {
    const rawMs = now - last;
    const dt = Math.min(0.05, rawMs / 1000); last = now;
    if (dyn && !document.hidden && mode !== "loading" && dyn.sample(rawMs)) world.setPixelRatio(dyn.pr);
    tick(dt);
    world.update(dt);
    world.render();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  (window as unknown as { __golf: unknown }).__golf = { get mode() { return mode; }, get ball() { return ball; }, get strokes() { return strokes; },
    get hole() { return round.current; }, get mulligans() { return round.mulligans; }, get mull() { return [...round.mull]; }, restartNine: (n: Nine) => restartNine(n), restartRound: () => restartRound(), openScorecard: () => openScorecard(false), openPicker: () => openPicker(), get vegCounts() { return world.vegCounts; }, get gameMode() { return gameMode; }, practice: (k: PracticeKind) => enterPractice(k), menu: () => openMenu(), resume: () => resumeRound(), get range() { return range && { balls: range.session.balls, target: range.target, last: range.session.shots[range.session.shots.length - 1] ?? null }; }, get putt() { return putt && { made: putt.session.made, tries: putt.session.tries, band: putt.band, cup: putt.cup, cups: putt.cups.length }; }, setBand: (b: PuttBand) => { if (putt) { putt.band = b; nextPracticeBall(); mode = "aim"; prepareAim(true); } }, get shotT() { return shotT; }, state: qaState, startReplay: () => startReplay(false), skipReplay: () => skipReplay(), get replayActive() { return !!rp; }, get replayRec() { return !!lastRec; }, get replayButton() { return !!replayUi?.buttonShown; }, get replayPrefs() { return replayUi?.prefs; }, get replayChanged() { return replayGuard.changed(); }, get autoReplayIn() { return autoReplayIn; }, sim: (c: ClubId, power: number, y: number, seed: number) => { const r = simulateShot(course, ball, { club: c, power, accuracy: 0, yaw: y, wind: { x: wind.x, z: wind.z }, lie }, { seed }); return { holed: r.holed, endToPin: Math.hypot(course.pin.x - r.final.x, course.pin.z - r.final.z), penalty: !!r.penalty, total: r.total }; }, get strokesNow() { return strokes; }, get recommended() { return recommended; }, get yaw() { return yaw; }, get courseHole() { return course.data.hole; }, get canMulligan() { return round.canMulligan(); }, get totals() { return round.totals(); }, get rows() { return round.rows(); },
    loadHole: (n: number) => loadHole(n), mulligan: () => takeMulligan(), advance(sec: number, until?: string) { for (let t = 0; t < sec; t += 1 / 30) { tick(1 / 30); world.update(1 / 30); if (until && mode === until) break; } }, autoplay: () => autoplay(), finish() { fireImpact(); if (mode === "flight" && shot) shotT = shot.duration; }, golfer: () => golfer, get golferId() { return golferDef.id; }, chooseGolfer: (id: string) => chooseGolfer(id), placeBall(x: number, z: number) { if (gameMode !== "round") return; ball = { x, y: course.heightAt(x, z), z }; shot = null; mode = "aim"; prepareAim(true); }, findSpot(kind: Surface, minD: number, maxD: number) { const p = course.pin; for (let r = minD; r <= maxD; r += 2) for (let k = 0; k < 72; k++) { const t = (k / 72) * Math.PI * 2, x = p.x + Math.sin(t) * r, z = p.z + Math.cos(t) * r; if (course.inBounds(x, z) && course.surfaceAt(x, z) === kind) return { x, z }; } return null; }, get swingPhase() { return golfer.anim.phase; }, strike(p: number, a: number) { if (mode !== "aim") return; meter.power = p; meter.acc = a; strike(); }, setYaw(y: number) { yaw = y; previewDirty = true; aimCamera(); }, get shot() { return shot && { events: shot.events.map((e) => e.type + ":" + (e.surface ?? "") + "@" + e.p.z.toFixed(0)), total: shot.total, carry: shot.carry, apex: shot.apex, ballSpeed: shot.ballSpeed, launchDeg: shot.launchDeg, spinRpm: shot.spinRpm, holed: shot.holed }; }, world, get course() { return course; }, get clubId() { return clubId; }, setClub: (c: ClubId) => { if (mode === "aim") { clubId = c; golfer.setClub(clubCategory(c)); onClubChanged(); } } };
  // QA-only (vite build --mode qa): seed finished holes into the round and open the card. Not present in the production bundle.
  if (import.meta.env.MODE === "qa") {
    Object.assign((window as unknown as { __golf: object }).__golf, {
      qaFill(list: { hole: number; strokes: number; putts: number; fw: boolean | null; gir: boolean; pen?: number }[]) {
        const keep = round.current;
        for (const e of list) { round.startHole(e.hole); round.recordHole({ strokes: e.strokes, putts: e.putts, penalties: e.pen ?? 0, fairwayHit: e.fw, gir: e.gir, longestDriveYd: 0 }); }
        round.startHole(keep);
      },
      qaCard: (final: boolean) => openScorecard(final),
      qaRound: () => round,
    });
  }
}

function prefetch(n: number): void { if (n >= 1 && n <= HOLES) void holeData(n).catch(() => undefined); }

/** Load hole n (data fetched on demand + cached), dispose the previous hole's GPU resources, tee up. */
async function loadHole(n: number): Promise<void> {
  if (mode === "loading" && course && course.data.hole === n) return;
  abortEagleCam(); eaglePending = false;
  if (!(await swapCourse(holeData(n), "Hole " + n))) return;
  gameMode = "round"; range = null; putt = null; savedRound = null; roundBegun = true;
  round.startHole(n);
  newWind();
  applyHoleUi();
  resetHole();
  mode = "aim";
  prepareAim(true);
  maybeFlyover();
  prefetch(n + 1);
}

function applyHoleUi(): void {
  document.body.dataset.mode = gameMode;
  if (gameMode !== "round") {
    $("hud-round").textContent = "Stock Farm · Practice";
    $("hud-hole").textContent = gameMode === "range" ? "Driving Range" : "Putting Green";
    document.title = "Stock Farm Club · " + (gameMode === "range" ? "Driving Range" : "Putting Green");
    ($("btn-green").querySelector("span") as HTMLElement).textContent = gameMode === "range" ? "Target" : "Cup";
    return;
  }
  ($("btn-green").querySelector("span") as HTMLElement).textContent = "Green";
  const d = course.data, t = round.totals();
  $("hud-hole").textContent = "Hole " + d.hole + " · Par " + d.par;
  const nm = NINE_NAME[nineOf(d.hole)];
  $("hud-round").textContent = t.played ? nm + " · " + fmtToPar(t.toPar) + " thru " + t.played : "Stock Farm · " + nm;
  document.title = "Stock Farm Club · " + nm + " · Hole " + d.hole;
  $("mull-n").textContent = String(round.mulligans);
}

function openPicker(): void {
  if (mode === "flight" || mode === "loading") return;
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

/** the card on screen is the finished round (its buttons are Play Again / Menu) */
let cardFinal = false;
let resultDate: Date | null = null;
/** The club card: the same overlay mid-round (from the hole picker / hole result) and, final, at the end of the 18 (or the back 9). A finished round is saved to the best-rounds list once. */
function openScorecard(final = false): void {
  const scope = round.scope();
  const t = round.totals(round.nineOnly ?? undefined);
  let best: Submitted | null = null;
  if (final) {
    if (!round.resultId) { round.resultId = newRoundId(); resultDate = new Date(); }
    resultDate ??= new Date();
    best = submitRound({ id: round.resultId, date: resultDate.toISOString(), golfer: golferDef.id, tee: teeId, holes: scope.length === HOLES ? 18 : 9,
      par: t.par, strokes: t.strokes, toPar: t.toPar, mulligans: round.mulligansInRound() });
  }
  $("sc-body").innerHTML = renderCard({
    rows: round.rows(), yards: manifest.holes.map((h) => h.tees[teeId] ?? null), scope, final, current: round.current,
    golfer: golferDef.id, tee: teeId, course: manifest.course + " · " + manifest.place, date: resultDate && final ? resultDate : new Date(),
    mulligans: round.mulligansInRound(), best, roundId: round.resultId,
  });
  $("sc-body").scrollTop = 0;
  cardFinal = final;
  $("sc-again").classList.toggle("hide", !final);
  $("sc-close").classList.toggle("hide", final);
  $("scorecard").dataset.final = String(final);
  $("scorecard").classList.remove("hide");
}
/** Play Again: a fresh 18, or the same nine again after a Start Back 9 round */
function playAgain(): void {
  $("scorecard").classList.add("hide");
  cardFinal = false; resultDate = null;
  if (round.nineOnly !== null) restartNine(round.nineOnly); else restartRound();
}
/** Menu from the card. A finished round is already on the best-rounds list, so the menu starts the next round fresh. */
function cardToMenu(): void {
  const wasFinal = cardFinal;
  $("scorecard").classList.add("hide");
  if (wasFinal) { round.restartRound(); savedRound = null; roundBegun = false; cardFinal = false; resultDate = null; applyHoleUi(); }
  openMenu();
}

function takeMulligan(): void {
  if (!(mode === "aim" || mode === "settle") || gameMode !== "round") return;
  const s = round.mulligan();
  if (!s) return;
  lastRec = null; autoReplayIn = -1;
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
  round.restartRound(); flyLog.reset(); eagleLog.reset(); // a new round: each hole flies in again (and the eagles show once more)
  if (course.data.hole === 1) { restartHole(); maybeFlyover(); return; }
  void loadHole(1);
}
/** Restart the Front 9 (Hole 1) or Back 9 (Hole 10): that nine's holes are cleared and its 3 mulligans refilled; the other nine is kept. */
function restartNine(n: Nine): void {
  const first = round.restartNine(n);
  flyLog.forget(Array.from({ length: FRONT9 }, (_, i) => first + i));
  if (course.data.hole === first) { restartHole(); applyHoleUi(); maybeFlyover(); return; }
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
  lastRec = null; autoReplayIn = -1;
  ball = course.teePos(teeId);
  strokes = 0; stats = newStats(); onGreenYet = false; shot = null;
  lie = "tee";
  world.clearTracer();
  world.setFlagPulled(false);
  $("complete").classList.add("hide");
  clubId = "D"; yaw = yawTo(ball, course.pin);
  placeGolfer();
}

function prepareAim(snap = false): void {
  lie = course.surfaceAt(ball.x, ball.z);
  if (lie === "water") lie = "rough";
  const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  if (gameMode === "range" && range) {
    lie = "tee";
    if (!range.manual) { range.target = targetFor(range.targets, club(clubId).carryYd); setPin(range.target, true); }
    yaw = yawTo(ball, course.pin);
  } else if (gameMode === "putting") {
    lie = "green"; clubId = "P"; yaw = yawTo(ball, course.pin);
  } else {
    clubId = autoSelectClub(d, lie, course.pin.y - ball.y);
    yaw = defaultYaw(d);
    clubId = clearLipClub(course, ball, clubId, yaw, lie); // from sand: a club that actually clears the lip
  }
  world.inFlight = false;
  // the last shot's tracer stays until the next strike (the shader fades it out near the lens, so it never streaks through the foreground)
  world.setBall(ball);
  world.focusShadow(ball);
  world.setPuttLine(ball, course.pin);
  puttFresh = true; slopeInfo = null;
  world.setFlagPulled(false);
  world.setGreenGrid(clubId === "P" || (lie === "fringe" && d < 30));
  meter.phase = 0; meter.value = 0;
  pendingImpact = null;
  golfer.setClub(clubCategory(clubId));
  camMode = "play";
  previewDirty = true;
  world.wildlifeAim(ball, aimDir(yaw), clubId === "P", 3.9); // holes 15 / 17 / 11: the animals keep clear of the golfer; the elk grazes in the putting view (checked against the outgoing view)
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
function placeGolfer(): void {
  const cat = clubCategory(clubId);
  if (golfer.cat !== cat) golfer.setClub(cat);
  golfer.placeAtBall(ball, yaw, (x, z) => (course.inBounds(x, z) ? course.heightAt(x, z) : ball.y));
}
function groundAt(x: number, z: number): number { return course.inBounds(x, z) ? course.heightAt(x, z) : ball.y; }
function aimCamera(snap = false): void {
  const dir = aimDir(yaw);
  if (mode === "aim" || mode === "swing" || mode === "intro" || mode === "settle") placeGolfer();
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
  const cf0 = thirdPersonCam(ball, dir, clubCategory(clubId), groundAt, look);
  void by;
  const cf = clubId === "P" ? cf0 : clearAddressCam(cf0, dir, look);
  world.setCamera(cf.pos, cf.look, snap, 4);
}

/** PGA-2K-style address view: the camera stands about 4 m behind the golfer, ~1.9 m up, golfer in the left third. Foliage must never fill the
 *  frame, so a handful of nearby camera spots are tried and the least occluded wins: no camera inside a canopy, and a clear sight line to the golfer
 *  and along the first ~60% of the aim line (where the arc rises). The default spot wins unless it is really blocked, so the view stays steady. */
function clearAddressCam(cf0: { pos: THREE.Vector3; look: THREE.Vector3 }, dir: { x: number; z: number }, lookDist: number): { pos: THREE.Vector3; look: THREE.Vector3 } {
  const rx = -dir.z, rz = dir.x;
  const L = Math.min(Math.max(lookDist, 25), 110);
  const trees = [...course.trees, ...course.farTrees].filter((t) => Math.hypot(t.x - ball.x, t.z - ball.z) < L * 0.7 + 14);
  // the camera always stands exactly on the target line (ball -> aim): no side slide for short shots, no lateral nudge. Only distance and
  // height vary, and only when real pines would otherwise fill the lens.
  const cands = [
    { b: 5.0, u: 2.3, s: 0, pen: 0 }, { b: 4.0, u: 2.1, s: 0, pen: 0.03 }, { b: 5.0, u: 3.0, s: 0, pen: 0.06 },
    { b: 3.6, u: 2.9, s: 0, pen: 0.14 }, { b: 5.2, u: 3.3, s: 0, pen: 0.2 }, { b: 6.5, u: 3.6, s: 0, pen: 0.26 },
  ];
  const inCrown = (x: number, y: number, z: number, grow: number): boolean => {
    for (const tr of trees) {
      if (Math.abs(tr.x - x) > tr.r * 2 + 3 || Math.abs(tr.z - z) > tr.r * 2 + 3) continue;
      if (y < tr.y0 - 0.5 || y > tr.y0 + tr.h + 1) continue;
      const taper = y < tr.y0 + tr.h * 0.18 ? 0.35 : 1 - Math.max(0, (y - tr.y0) / tr.h) * 0.45; // bare trunk low down, crown tapering up
      if (Math.hypot(tr.x - x, tr.z - z) < tr.r * taper * grow + 0.4) return true;
    }
    return false;
  };
  const targets: { x: number; y: number; z: number }[] = [{ x: ball.x - rx * 0.9, y: ball.y + 1.2, z: ball.z - rz * 0.9 }];
  for (let k = 1; k <= 6; k++) { const f = (k / 6) * 0.6; targets.push({ x: ball.x + dir.x * L * f, y: ball.y + 1.2 + 16 * f, z: ball.z + dir.z * L * f }); }
  const score = (c: (typeof cands)[number]): { s: number; pos: THREE.Vector3 } => {
    const cx = ball.x - dir.x * c.b + rx * c.s, cz = ball.z - dir.z * c.b + rz * c.s;
    const cy = Math.max(ball.y + c.u, groundAt(cx, cz) + 1.2);
    let sc = c.pen;
    if (inCrown(cx, cy, cz, 1.35)) sc += 8;
    let blocked = 0, n = 0;
    for (const t of targets) for (let k = 1; k <= 18; k++) {
      const f = k / 19, x = cx + (t.x - cx) * f, y = cy + (t.y - cy) * f, z = cz + (t.z - cz) * f;
      n++;
      if (inCrown(x, y, z, 1)) blocked++;
    }
    return { s: sc + (blocked / n) * 3, pos: new THREE.Vector3(cx, cy, cz) };
  };
  let best = score(cands[0]!);
  const base = best.s;
  if (base > 0.15) for (const c of cands.slice(1)) { const r = score(c); if (r.s < best.s) best = r; }
  (window as unknown as { __addrCam: unknown }).__addrCam = { base: +base.toFixed(2), best: +best.s.toFixed(2), n: trees.length };
  // aim a little lower so the golfer and ball sit above the swing bar instead of under the HUD
  return { pos: best.pos, look: cf0.look.clone().setY(cf0.look.y - Math.hypot(cf0.look.x - best.pos.x, cf0.look.z - best.pos.z) * 0.075) };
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

/** Aim-arc course. A real bunker lip rises in front of a ball sitting in the recess, so the preview
 *  dies in the sand and the landing ring draws on top of the golfer. For the arc only, keep the
 *  floor under the ball and let the shot fly out the way a fairway lie does. The struck ball still
 *  uses the real course. */
function previewCourse(): CourseLike {
  if (lie !== "bunker") return course;
  const y0 = ball.y, x0 = ball.x, z0 = ball.z;
  const near = (x: number, z: number) => Math.hypot(x - x0, z - z0) < 22 && course.bunkerWeight(x, z) > 0.015;
  return {
    heightAt(x, z) {
      const h = course.heightAt(x, z);
      return near(x, z) ? Math.min(h, y0 + 0.015) : h;
    },
    normalAt: (x, z) => course.normalAt(x, z),
    surfaceAt(x, z) {
      const s = course.surfaceAt(x, z);
      return near(x, z) && s === "bunker" ? "fairway" : s;
    },
    inBounds: (x, z) => course.inBounds(x, z),
    treesNear: () => [],
    pin: course.pin,
  };
}

/** Carry (yds) of the shot the preview arc shows: what the club box reads, so it agrees with the arc and the distance to the pin. */
let plannedCarryYd: number | null = null;
function refreshPreview(): void {
  previewDirty = false;
  const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  recommended = recommendPower(course, ball, clubId, yaw, lie);
  if (clubId === "P") {
    // putt preview: dotted break read = the real roll on the lidar green at the caddie's pace along the current aim line (first part of it per the setting)
    world.showPreview(null, null, 3); // hides the old solid ribbon
    puttScaleFt = meterScaleFt(recommended);
    world.showPuttDots(puttPreview(course, ball, yaw, recommended, previewMode).dots, puttFresh);
    puttFresh = false;
    const key = ball.x.toFixed(2) + "," + ball.z.toFixed(2) + "," + course.pin.x.toFixed(2) + "," + course.pin.z.toFixed(2);
    if (key !== breakKey) {
      breakKey = key;
      const straight = yawTo(ball, course.pin);
      const pw = recommendPower(course, ball, "P", straight, lie);
      const sr = simulateShot(course, ball, { club: "P", power: pw, accuracy: 0, yaw: straight, wind: { x: 0, z: 0 }, lie }, { noCup: true, noTrees: true, maxTime: 14 });
      breakRead = breakFromPath(ball, course.pin, sr.path);
      slopeInfo = slopeRead(course, ball, course.pin);
    }
  } else {
    // the arc is the shot the meter's gold tick asks for (carry to the pin), not the full club distance
    world.showPuttDots(null);
    const r = simulateShot(previewCourse(), ball, { club: clubId, power: recommended, accuracy: 0, yaw, wind: { x: 0, z: 0 }, lie }, { stopAtLanding: true, noTrees: true, noCup: true });
    const land = r.path[r.path.length - 1]!;
    const carryYd = Math.hypot(land.x - ball.x, land.z - ball.z) / YD;
    plannedCarryYd = Math.round(carryYd);
    // a ball jammed against a lip lands at once: no arc and ring to draw for that
    if (carryYd < 0.8) world.showPreview(null, null, 3);
    else world.showPreview(r.path, land, Math.max(1.3, 1.6 + carryYd * 0.012));
  }
  updateHud();
}

let breakKey = "";
let breakRead: { sideCm: number; dir: "left" | "right" | "straight"; elevCm: number } | null = null;
const inches = (cm: number) => Math.round(cm / 2.54);
// ---------------- HUD ----------------
function updateHud(): void {
  const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  const onG = lie === "green";
  const sLabel = $("hud-stroke").previousElementSibling as HTMLElement;
  const dLabel = $("hud-dist").previousElementSibling as HTMLElement;
  if (gameMode === "range" && range) {
    sLabel.textContent = "Balls"; $("hud-stroke").textContent = String(range.session.balls);
    dLabel.textContent = range.target.green ? "Target green" : "Target"; $("hud-dist").textContent = Math.round(d / YD) + " yds";
  } else if (gameMode === "putting" && putt) {
    sLabel.textContent = "Made"; $("hud-stroke").textContent = putt.session.made + "/" + putt.session.tries;
    dLabel.textContent = "To cup"; $("hud-dist").textContent = fmtDist(d, true);
  } else {
    sLabel.textContent = "Stroke"; dLabel.textContent = "To pin";
    $("hud-stroke").textContent = String(Math.max(1, strokes + (mode === "aim" || mode === "swing" ? 1 : 0)));
    $("hud-dist").textContent = fmtDist(d, onG);
  }
  const elev = (course.pin.y - ball.y) / 0.3048;
  $("hud-elev").textContent = (Math.abs(elev) < 1 ? "± 0" : (elev < 0 ? "↓ " : "↑ ") + Math.round(Math.abs(elev))) + " ft";
  const lb = $("hud-lie");
  lb.textContent = LIE_LABEL[lie];
  lb.dataset.lie = lie;
  const wl = $("hud-wind-mph").parentElement!.previousElementSibling as HTMLElement;
  const arrow = $("hud-wind-arrow") as HTMLElement;
  if (clubId === "P" && breakRead) {
    // on the green the wind chip becomes the read: total break and which way, from the lidar contours
    wl.textContent = "Break";
    const br = breakRead;
    $("hud-wind-mph").textContent = br.dir === "straight" ? "Straight" : inches(br.sideCm) + " in";
    arrow.textContent = br.dir === "left" ? "↰" : br.dir === "right" ? "↱" : "↑";
    arrow.style.transform = "none";
    $("hud-elev").textContent = Math.abs(br.elevCm) < 3 ? "Flat" : (br.elevCm > 0 ? "↑ " : "↓ ") + inches(Math.abs(br.elevCm)) + " in";
  } else {
    wl.textContent = "Wind"; arrow.textContent = "↑";
    $("hud-wind-mph").textContent = wind.mph ? wind.mph + " mph" : "Calm";
    const rel = (wind.deg * Math.PI) / 180 - yaw;
    arrow.style.transform = "rotate(" + rel + "rad)";
  }
  const c = club(clubId);
  $("club-name").textContent = c.name;
  $("club-dist").textContent = c.id === "P" ? fmtDist(d, true) : (plannedCarryYd ?? c.carryYd) + " yds";
  const isPutt = clubId === "P";
  document.body.dataset.club = isPutt ? "P" : "";
  ($("tick") as HTMLElement).style.left = (16 + (isPutt ? meterAtPower(recommended, puttScaleFt) : recommended) * 84) + "%";
  $("tick").classList.toggle("hide", mode !== "aim" && mode !== "swing");
  updatePuttHud(d);
  $("btn-green").classList.toggle("on", camMode === "green");
  $("btn-over").classList.toggle("on", camMode === "overhead");
  $("swing").classList.toggle("disabled", !(mode === "aim" || mode === "swing"));
  $("btn-mull").classList.toggle("disabled", !(gameMode === "round" && round.canMulligan() && (mode === "aim" || mode === "settle")));
  if (putt) $("band-name").textContent = PUTT_BANDS[putt.band].label;
  $("mull-n").textContent = String(round.mulligans);
  $("swing-label").textContent = mode === "swing" ? (meter.phase === 1 ? (clubId === "P" ? "STRIKE" : "POWER") : "SNAP") : clubId === "P" ? "PUTT" : "SWING";
}
/** putting HUD: Stimp + slope strip, the meter's feet scale and the pace readout */
function updatePuttHud(d: number): void {
  const isPutt = clubId === "P";
  const strip = $("putt-strip");
  strip.classList.toggle("hide", !(isPutt && (mode === "aim" || mode === "swing")));
  if (isPutt) {
    if (!slopeInfo) slopeInfo = slopeRead(course, ball, course.pin);
    const t = slopeText(slopeInfo);
    $("ps-stimp").textContent = "Stimp " + GREEN_STIMP;
    $("ps-along").textContent = t.along;
    $("ps-cross").textContent = t.cross;
    const planned = Math.round(flatRollFt(recommended));
    $("meter-l").textContent = "0 ft"; $("meter-l").style.marginLeft = "calc(16% - 10px)";
    $("meter-r").textContent = puttScaleFt + " ft";
    $("meter-c").textContent = mode === "swing" && meter.phase === 1 ? "Flat pace " + Math.round(flatRollFt(powerAtMeter(meter.value, puttScaleFt))) + " ft" : "Flat pace " + planned + " ft";
    $("tick-ft").textContent = planned + " ft";
    const plays = Math.round(flatRollFt(recommended)); // same number as the meter's "Flat pace"
    $("club-dist").textContent = fmtDist(d, true) + (Math.abs(plays - Math.round(d / 0.3048)) >= 1 ? " · flat pace " + Math.max(1, plays) + " ft" : "");
  } else {
    $("meter-l").textContent = "Snap"; $("meter-l").style.marginLeft = ""; $("meter-c").textContent = "Power"; $("meter-r").textContent = "100%"; $("tick-ft").textContent = "";
  }
  $("btn-read").dataset.mode = previewMode;
  $("read-name").textContent = "Read: " + PREVIEW_LABEL[previewMode];
}
function drawMeter(): void {
  // track: 0..16 % = accuracy zone (value -0.16..0), 16..100 % = power 0..1
  const toPct = (v: number) => 16 + v * 84;
  const fillV = meter.phase === 1 ? meter.value : clubId === "P" ? meterAtPower(meter.power, puttScaleFt) : meter.power;
  ($("meter-fill") as HTMLElement).style.width = (meter.phase >= 1 ? Math.max(0, fillV) * 84 : 0) + "%";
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
  if (clubPicker?.isOpen) return; // the club picker is open: no swing until it closes
  sfx.unlock();
  $("shotcard").classList.add("hide");
  if (mode === "aim") {
    if (camMode !== "play") { camMode = "play"; aimCamera(); }
    mode = "swing"; meter.phase = 1; meter.value = 0; sfx.tick(); updateHud(); return;
  }
  if (mode !== "swing") return;
  if (meter.phase === 1) {
    meter.power = clubId === "P" ? powerAtMeter(meter.value, puttScaleFt) : Math.min(1, meter.value);
    if (clubId === "P") { meter.acc = 0; strike(); return; }
    meter.phase = 2; sfx.tick(); updateHud(); return;
  }
  if (meter.phase === 2) {
    meter.acc = Math.max(-1, Math.min(1, meter.value / 0.16));
    strike();
  }
}
function strike(): void {
  lastRec = null; autoReplayIn = -1; replayUi?.showButton(false);
  if (gameMode === "round") round.snapshot({ ball: { ...ball }, strokes, lie, stats, onGreenYet, yaw, clubId });
  const pure = Math.abs(meter.acc) < 0.13;
  meter.phase = 3;
  shotStart = { ...ball };
  shot = simulateShot(course, ball, { club: clubId, power: meter.power, accuracy: pure ? 0 : meter.acc, yaw, wind: { x: wind.x, z: wind.z }, lie }, { seed: (Math.random() * 1e9) | 0 });
  strokes++; stats.strokes = strokes;
  if (isPutt(lie, clubId)) stats.putts++;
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
  impactDelay = golfer.anim.startDownswing(power);
  mode = "flight"; shotT = 0; shotEvt = 0; landedAt = -1; fast = false; flightCam = null; chaseExtra = 0;
  camMode = "play";
  world.clearTracer();
  world.showPreview(null, null);
  world.showPuttDots(null);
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
  if (rp) { const real = dt; dt = rp.clock.step(dt); replayStep(real); } else replayIdle(dt);
  if (fly) flyTick(dt);
  // Tanner: backswing tracks the power meter; the downswing reaches the ball on its own tempo
  if (mode === "swing" && meter.phase === 1) golfer.anim.setBackswing(clubId === "P" ? powerAtMeter(meter.value, puttScaleFt) : meter.value);
  if (golfer.update(dt)) fireImpact();
  if (pendingImpact) { impactDelay -= dt; if (impactDelay < -0.25) fireImpact(); }
  if (mode === "swing") {
    if (meter.phase === 1) {
      meter.value += dt / (clubId === "P" ? 1.9 : 1.05);
      if (meter.value >= 1) { meter.value = 1; meter.power = clubId === "P" ? powerAtMeter(1, puttScaleFt) : 1; if (clubId === "P") { meter.acc = 0; strike(); } else { meter.phase = 2; updateHud(); } }
      else if (clubId === "P") {
        // the dotted read follows the meter: what it shows when you let go is the roll the ball takes
        if (puttLiveN++ % 2 === 0) world.showPuttDots(puttPreview(course, ball, yaw, powerAtMeter(meter.value, puttScaleFt), previewMode).dots);
        $("meter-c").textContent = "Pace " + Math.round(flatRollFt(powerAtMeter(meter.value, puttScaleFt))) + " ft";
      }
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
    if (settleT <= 0) { if (gameMode !== "round") nextPracticeBall(); mode = "aim"; prepareAim(); }
  }
  if (mode === "intro") {
    // slow scenic drift toward the green
  }
  if (eaglePending && !eagle && EagleCamLog.canStart({ mode, replay: !!rp || autoReplayIn >= 0, flyover: !!fly, overlay: !!replayUi?.overlayOpen() })) startEagleCam();
  if (eagle) eagleTick(dt);
}

interface FlightCam { side: number; back: number; up: number } // side is always 0: the camera never leaves the target line
let flightCam: FlightCam | null = null;
/** Camera for a full shot in the air: directly behind the ball on the target line (no lateral offset), raised, looking down the line. */
let chaseExtra = 0; // extra pull-back (m) so an off-line ball stays in frame without turning the view
function halfFovs(): [number, number] {
  const c = world.camera, v = THREE.MathUtils.degToRad(c.fov) / 2;
  return [Math.atan(Math.tan(v) * c.aspect), v];
}
/** Ground height under a camera spot (never let the lens dip into the turf). */
function camGround(cx: number, cz: number, fallback: number): number { return course.inBounds(cx, cz) ? course.heightAt(cx, cz) : fallback; }
/** Camera for a full shot in the air: directly behind the ball on the target line (no lateral offset), raised, looking down the line. */
function flightCamAt(p: V3, o: V3, fc: FlightCam): THREE.Vector3 {
  const dl = aimDir(yaw);
  const carry = shot ? shot.carry : 100;
  const ad = (p.x - o.x) * dl.x + (p.z - o.z) * dl.z;
  const back = Math.min(52, Math.max(22, 16 + carry * 0.14)) * fc.back + chaseExtra;
  const cx = o.x + dl.x * (ad - back), cz = o.z + dl.z * (ad - back);
  const cy = Math.max(o.y + (5 + back * 0.18) * fc.up, camGround(cx, cz, o.y) + 2.5);
  return new THREE.Vector3(cx, cy, cz);
}
/** Landing / roll / rest view: camera behind the ball on the ball-to-pin line, facing the pin (the next-shot view, straight on). */
function pinLineCam(b: V3, back: number, up: number): { pos: THREE.Vector3; look: THREE.Vector3 } {
  const pin = course.pin;
  let dx = pin.x - b.x, dz = pin.z - b.z; const l = Math.hypot(dx, dz);
  if (l < 0.6) { const a = aimDir(yaw); dx = a.x; dz = a.z; } else { dx /= l; dz /= l; }
  const cx = b.x - dx * (back + chaseExtra * 0.4), cz = b.z - dz * (back + chaseExtra * 0.4);
  const cy = Math.max(b.y + up + chaseExtra * 0.12, camGround(cx, cz, b.y) + 1.6);
  const ld = Math.max(Math.min(l, 60), 12);
  const lx = b.x + dx * ld, lz = b.z + dz * ld;
  const ly = clubId === "P" ? camGround(lx, lz, b.y) + 0.3 : Math.min(camGround(lx, lz, b.y) + 1.5, cy - ld * 0.08);
  return { pos: new THREE.Vector3(cx, cy, cz), look: new THREE.Vector3(lx, ly, lz) };
}
/** Real pines stand on the tee boxes: choose, once per shot, the distance / height (never a lateral offset) whose camera is not inside a tree and
 *  whose sight line to the ball stays clear. */
function pickFlightCam(r: ShotResult, o: V3): FlightCam {
  const cands: (FlightCam & { pen: number })[] = [
    { side: 0, back: 1, up: 1, pen: 0 }, { side: 0, back: 1, up: 1.7, pen: 0.1 },
    { side: 0, back: 0.7, up: 1, pen: 0.2 }, { side: 0, back: 0.7, up: 1.7, pen: 0.3 },
    { side: 0, back: 1.3, up: 2.2, pen: 0.4 },
  ];
  const land = r.events.find((e) => e.type === "land");
  const tl = land ? land.t : r.duration;
  const pts = [0.12, 0.3, 0.5, 0.7, 0.9].map((k) => samplePath(r, tl * k));
  let best = cands[0]!, bestS = Infinity;
  const trees = course.trees;
  for (const c of cands) {
    let s = c.pen;
    for (const p of pts) {
      const cp = flightCamAt(p, o, c);
      let blocked = 0;
      for (const tr of trees) {
        if (Math.abs(tr.x - cp.x) < 18 && Math.abs(tr.z - cp.z) < 18) {
          if (cp.y > tr.y0 - 1 && cp.y < tr.y0 + tr.h + 3 && Math.hypot(tr.x - cp.x, tr.z - cp.z) < tr.r * 1.7 + 3) { s += 4; break; }
        }
      }
      for (let k = 1; k <= 12; k++) {
        const f = k / 13, x = cp.x + (p.x - cp.x) * f, y = cp.y + (p.y - cp.y) * f, z = cp.z + (p.z - cp.z) * f;
        for (const tr of trees) {
          if (Math.abs(tr.x - x) > 7 || Math.abs(tr.z - z) > 7) continue;
          if (y > tr.y0 + tr.h || y < tr.y0 + tr.h * 0.2) continue;
          if (Math.hypot(tr.x - x, tr.z - z) < tr.r * (1 - (y - tr.y0) / tr.h * 0.5) + 0.5) { blocked++; break; }
        }
      }
      s += blocked / 12;
    }
    if (s < bestS) { bestS = s; best = c; }
  }
  (window as unknown as { __flightCam: unknown }).__flightCam = { ...best, score: +bestS.toFixed(2) };
  return best;
}

/** Putt after it drops into the cup / stops: behind the ball on the ball-to-pin line (straight on). */
function puttRollCam(p: V3): void {
  const f = pinLineCam(p, 4.6, 1.9);
  world.setCamera(f.pos, lookAhead(frameDir(f)), false, 2.5);
}
/** After the shot: the rest view is behind the ball on the ball-to-pin line, facing the pin. */
function restCam(at: V3 = ball): void {
  const f = pinLineCam(at, clubId === "P" ? 4.6 : 15, clubId === "P" ? 1.9 : 6.5);
  world.setCamera(f.pos, lookAhead(frameDir(f)), false, 2.5);
}

/** Look target for a view direction: always 60 m ahead of where the camera is right now, so the look-at point never ends up behind the
 *  lens while the camera position eases (which flipped the view ~180 deg when the landing camera moved past its old look point). */
function lookAhead(dir: THREE.Vector3): THREE.Vector3 { return world.camera.position.clone().addScaledVector(dir.clone().normalize(), 60); }
function frameDir(f: { pos: THREE.Vector3; look: THREE.Vector3 }): THREE.Vector3 { return f.look.clone().sub(f.pos); }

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
    else if (e.type === "lipout") { sfx.clack(); world.cupPulse("lip"); toast("Lip out!", "So close"); }
    else if (e.type === "cup") { sfx.cupDrop(e.v ?? 1); world.cupPulse("drop"); }
    else if (e.type === "water") { sfx.splash(); world.puff(e.p, "splash"); }
  }
  world.setBall(p);
  world.focusShadow(p);
  world.inFlight = landedAt < 0 && clubId !== "P";
  if (landedAt < 0 && clubId !== "P") world.addTracerPoint(p); // full shots only: putts roll on the green and get no tracer
  // camera: launch view for a beat, then chase. The view stays straight on: pitch follows the ball, yaw is clamped to +-8 deg of the line.
  const [halfH, halfV] = halfFovs();
  if (clubId === "P") {
    if (landedAt < 0) {
      const dir = aimDir(yaw);
      const cx = p.x - dir.x * 2.8, cz = p.z - dir.z * 2.8;
      world.setCamera(new THREE.Vector3(cx, course.heightAt(cx, cz) + 1.05, cz), new THREE.Vector3(p.x + dir.x * 2, p.y, p.z + dir.z * 2), false, 3);
    } else puttRollCam(p);
  } else if (shotT > 0.42) { // hold the address view through impact, then stay with the ball
    const o = samplePath(r, 0);
    if (!flightCam) flightCam = pickFlightCam(r, o);
    if (landedAt < 0) {
      const cp = flightCamAt(p, o, flightCam);
      const fwd = straightOnDir(cp, p, aimDir(yaw));
      world.setCamera(cp, lookAhead(fwd), false, 8);
      const use = frameUse(cp, p, fwd, halfH, halfV);
      chaseExtra = use > 0.8 ? Math.min(70, chaseExtra + (use - 0.8) * 40 * dt) : Math.max(0, chaseExtra - 6 * dt);
    } else {
      const f = pinLineCam(p, 15, 6.5);
      world.setCamera(f.pos, lookAhead(frameDir(f)), false, 3);
      const use = frameUse(f.pos, p, f.look.clone().sub(f.pos), halfH, halfV);
      chaseExtra = use > 0.8 ? Math.min(70, chaseExtra + (use - 0.8) * 40 * dt) : chaseExtra;
    }
  }
  if (shotT >= r.duration) { if (rp) replayArrived(); else finishShot(r); }
}

function finishShot(r: ShotResult): void {
  world.inFlight = false;
  fireImpact();
  recordShot(r);
  if (gameMode !== "round") { finishPractice(r); return; }
  const wasTee = strokes === 1;
  if (r.penalty) {
    strokes++; stats.penalties++; stats.strokes = strokes;
    toast(r.penalty === "water" ? "Water hazard" : "Out of bounds", r.penalty === "water" ? "+1 penalty · drop" : "+1 penalty · replay from the last spot");
    ball = { ...r.final };
  } else ball = { ...r.final };
  world.setBall(ball);
  const surf = r.penalty === "ob" ? course.surfaceAt(ball.x, ball.z) : r.finalSurface;
  onGreenYet = settleShot(stats, { par: course.data.par, strokes, wasTee, penalty: r.penalty, surface: surf, holed: r.holed, club: clubId, yards: r.total / YD, onGreenYet });
  if (r.holed) {
    mode = "done";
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
  if (!r.holed) restCam();
  lie = surf;
  // hole 8: the first time the ball comes to rest on / near the green, the eagle cam plays (from the next aim state, never mid-shot)
  if (eagleLog.shouldQueue({ hole: course.data.hole, round: gameMode === "round" && flyAllowed(), enabled: replayUi?.flyover ?? loadFlyoverPref(), toPin: Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z), holed: r.holed, penalty: !!r.penalty }) && world.eagles) eaglePending = true;
  updateHud();
}

/** Range: launch-monitor card + session averages, then re-tee. Putting green: make / miss, then a fresh putt. */
function finishPractice(r: ShotResult): void {
  const at = r.penalty === "ob" ? { ...r.path[r.path.length - 1]! } : { ...r.final };
  world.setBall(at);
  if (gameMode === "range" && range) {
    const yd = (m: number) => m / YD;
    const n = { club: clubId, ballMph: r.ballSpeed * 2.23694, launchDeg: r.launchDeg, spinRpm: r.spinRpm, apexFt: r.apex / 0.3048, carryYd: yd(r.carry), totalYd: yd(r.total), offlineYd: yd(r.offline), descentDeg: r.descentDeg };
    range.session.add(n);
    const avg = range.session.clubAvg(clubId)!;
    const off = Math.round(n.offlineYd);
    const card = $("shotcard");
    card.innerHTML = "<header><b>" + club(clubId).name + "</b><span>Ball " + range.session.balls + "</span></header>" +
      "<div class='sc-grid'><div><small>Carry</small><b>" + Math.round(n.carryYd) + "<i>yds</i></b></div><div><small>Total</small><b>" + Math.round(n.totalYd) + "<i>yds</i></b></div>" +
      "<div><small>Ball speed</small><b>" + Math.round(n.ballMph) + "<i>mph</i></b></div><div><small>Launch</small><b>" + n.launchDeg.toFixed(1) + "<i>°</i></b></div>" +
      "<div><small>Spin</small><b>" + Math.round(n.spinRpm / 10) * 10 + "<i>rpm</i></b></div><div><small>Apex</small><b>" + Math.round(n.apexFt) + "<i>ft</i></b></div>" +
      "<div><small>Descent</small><b>" + Math.round(n.descentDeg) + "<i>°</i></b></div><div><small>Offline</small><b>" + (off === 0 ? "0" : Math.abs(off) + (off > 0 ? " R" : " L")) + "<i>yds</i></b></div></div>" +
      "<footer>" + club(clubId).name + " avg · " + avg.carry + " carry · " + avg.total + " total · " + avg.n + (avg.n === 1 ? " ball" : " balls") + "</footer>";
    card.classList.remove("hide");
    mode = "settle"; settleT = 3.2;
    if (!r.holed) restCam(at);
  } else if (gameMode === "putting" && putt) {
    const startD = Math.hypot(course.pin.x - shotStart.x, course.pin.z - shotStart.z) / 0.3048;
    putt.session.record(putt.band, r.holed);
    if (r.holed) {
      world.setFlagPulled(true);
      setTimeout(() => sfx.chord(putt && putt.session.streak >= 3 ? "big" : "good"), 300);
      toast(putt.session.streak >= 3 ? putt.session.streak + " in a row!" : "Holed it", Math.round(startD) + " ft · " + putt.session.made + "/" + putt.session.tries + " made", true);
    } else {
      const left = Math.hypot(course.pin.x - at.x, course.pin.z - at.z) / 0.3048;
      const along = (at.x - shotStart.x) * (course.pin.x - shotStart.x) + (at.z - shotStart.z) * (course.pin.z - shotStart.z);
      const long = along > (course.pin.x - shotStart.x) ** 2 + (course.pin.z - shotStart.z) ** 2;
      toast(left < 1 ? "Lipped by an inch" : Math.round(left) + " ft " + (long ? "past" : "short"), Math.round(startD) + " ft putt · " + putt.session.pct + "% made");
    }
    mode = "settle"; settleT = r.holed ? 2.2 : 1.9;
    if (!r.holed) restCam(at);
  }
  updateHud();
}

// ---------------- instant replay ----------------
// A replay borrows the real flight machinery (golfer swing -> ball launch -> chase camera -> landing view) on the recorded trajectory. The pieces of game
// state it borrows are saved by the StateGuard and put back when it ends, so strokes, score, lie, ball and golfer position cannot change.
let lastRec: Readonly<ShotRecord> | null = null;
let rp: { clock: ReplayClock; guard: StateGuard; rec: Readonly<ShotRecord>; hold: number; ending: number; auto: boolean } | null = null;
let replayUi: ReplayUi | undefined;
let autoReplayIn = -1;
let completeDeferred = false;
let replayBtnT = 0;
const replayGuard = new StateGuard({
  mode: { get: () => mode, set: (v) => { mode = v as Mode; } }, ball: { get: () => ball, set: (v) => { ball = v as V3; } },
  yaw: { get: () => yaw, set: (v) => { yaw = v as number; } }, clubId: { get: () => clubId, set: (v) => { clubId = v as ClubId; } },
  lie: { get: () => lie, set: (v) => { lie = v as Surface; } }, shot: { get: () => shot, set: (v) => { shot = v as ShotResult | null; }, byRef: true },
  shotStart: { get: () => shotStart, set: (v) => { shotStart = v as V3; } }, shotT: { get: () => shotT, set: (v) => { shotT = v as number; } },
  shotEvt: { get: () => shotEvt, set: (v) => { shotEvt = v as number; } }, landedAt: { get: () => landedAt, set: (v) => { landedAt = v as number; } },
  fast: { get: () => fast, set: (v) => { fast = v as boolean; } }, flightCam: { get: () => flightCam, set: (v) => { flightCam = v as FlightCam | null; } },
  chaseExtra: { get: () => chaseExtra, set: (v) => { chaseExtra = v as number; } }, camMode: { get: () => camMode, set: (v) => { camMode = v as CamMode; } },
  pendingImpact: { get: () => null, set: () => { pendingImpact = null; } }, impactDelay: { get: () => impactDelay, set: (v) => { impactDelay = v as number; } },
  settleT: { get: () => settleT, set: (v) => { settleT = v as number; } }, strokes: { get: () => strokes, set: (v) => { strokes = v as number; } },
  stats: { get: () => stats, set: (v) => { stats = v as HoleStats; } }, onGreenYet: { get: () => onGreenYet, set: (v) => { onGreenYet = v as boolean; } },
  recommended: { get: () => recommended, set: (v) => { recommended = v as number; } },
  meter: { get: () => meter, set: (v) => { Object.assign(meter, v as typeof meter); } },
});
/** the full shot that just came to rest becomes the replayable one (putts never do) */
function recordShot(r: ShotResult): void {
  autoReplayIn = -1;
  if (clubId === "P") { lastRec = null; return; }
  lastRec = freezeRecord({ hole: course.data.hole, gameMode, club: clubId, power: meter.power, yaw, lie, start: { ...shotStart }, pin: { x: course.pin.x, y: course.pin.y, z: course.pin.z }, result: r, holed: r.holed });
  const great = isGreatShot({ club: clubId, holed: r.holed, inRound: gameMode === "round", penalty: !!r.penalty,
    startToPinM: Math.hypot(course.pin.x - shotStart.x, course.pin.z - shotStart.z), endToPinM: Math.hypot(course.pin.x - r.final.x, course.pin.z - r.final.z) });
  if (great && replayUi?.prefs.auto) autoReplayIn = 1.0;
}
function startReplay(auto = false): void {
  const rec = lastRec;
  if (!rec || rp || !replayUi || !(mode === "settle" || mode === "aim" || mode === "done") || rec.hole !== course.data.hole || rec.gameMode !== gameMode) return;
  replayGuard.capture();
  autoReplayIn = -1;
  const at = { ...rec.start }, c = rec.club as ClubId, l = rec.lie as Surface, power = rec.power;
  ball = at; yaw = rec.yaw; clubId = c; lie = l; shot = rec.result; shotStart = { ...at };
  shotT = 0; shotEvt = 0; landedAt = -1; fast = false; flightCam = null; chaseExtra = 0; camMode = "play";
  golfer.setClub(clubCategory(c)); placeGolfer();
  world.clearTracer(); world.showPreview(null, null); world.setBall(at); world.focusShadow(at); world.inFlight = false;
  if (rec.holed) world.setFlagPulled(false);
  pendingImpact = () => {
    if (c === "D" || c === "3W") sfx.driver(power); else if (l === "bunker") sfx.bunker(); else sfx.iron(power);
    if (l === "bunker") world.puff(at, "sand"); else world.puff(at, "grass");
  };
  impactDelay = golfer.anim.startDownswing(power);
  rp = { clock: new ReplayClock(impactDelay, replayUi.prefs.slowmo), guard: replayGuard, rec, hold: -1, ending: -1, auto };
  mode = "flight"; // the game loop runs the swing + flight + chase camera exactly as it did for the real shot
  aimCamera(true);
  replayUi.setActive(true); replayUi.cut(); replayUi.flash(false);
}
/** the recorded ball has come to rest: hold the landing view for a beat, then leave */
function replayArrived(): void { if (rp && rp.hold < 0) rp.hold = 1.2; }
function skipReplay(): void { if (rp && rp.ending < 0) { rp.ending = 0.24; replayUi?.flash(true); } }
function replayStep(real: number): void {
  const r = rp!;
  if (r.ending >= 0) { r.ending -= real; if (r.ending <= 0) finishReplay(); return; }
  if (r.hold >= 0) { r.hold -= real; if (r.hold <= 0) skipReplay(); }
}
function finishReplay(): void {
  const r = rp; if (!r) return;
  rp = null;
  r.guard.restore();
  world.inFlight = false;
  world.clearTracer();
  for (const q of r.rec.result.path) { if (q.t > r.rec.result.duration) break; if (r.rec.result.events.some((e) => e.type === "land" && e.t < q.t)) break; world.addTracerPoint(q); }
  world.setBall(ball); world.focusShadow(ball);
  if (r.rec.holed) world.setFlagPulled(mode === "done");
  if (mode === "aim") { golfer.setClub(clubCategory(clubId)); aimCamera(true); previewDirty = true; }
  else { golfer.preview("finish"); const f = pinLineCam(ball, clubId === "P" ? 4.6 : 15, clubId === "P" ? 1.9 : 6.5); world.setCamera(f.pos, f.look, true, 3); }
  replayUi?.setActive(false);
  replayUi?.flash(false);
  replayBtnT = 0;
  updateHud();
  if (completeDeferred) { completeDeferred = false; showComplete(); }
}
/** per tick while no replay runs: the auto-replay countdown and the Replay button's visibility */
function replayIdle(dt: number): void {
  if (!replayUi) return;
  if (autoReplayIn >= 0) {
    if (mode === "swing" || mode === "flight" || mode === "intro" || mode === "loading" || replayUi.overlayOpen()) autoReplayIn = -1;
    else { autoReplayIn -= dt; if (autoReplayIn < 0) { autoReplayIn = -1; startReplay(true); } }
  }
  replayBtnT -= dt;
  if (replayBtnT > 0) return;
  replayBtnT = 0.15;
  const rec = lastRec;
  const card = $("shotcard"); replayUi.setAboveCard(!card.classList.contains("hide"), card.offsetHeight);
  replayUi.showButton(!!rec && !rp && (mode === "settle" || mode === "aim" || mode === "done") && camMode === "play" && rec.hole === course.data.hole && rec.gameMode === gameMode && !replayUi.overlayOpen());
}
// ---------------- hole flyover ----------------
// Before the tee shot of each hole in 18-hole play (Play 18, Pick a Hole, Start Back 9): a ~6-9 s fly-in over the real hole (traced centreline +
// fairway, lidar terrain, real pines), then a short dip to dark onto the normal tee camera. Once per hole per round, never on a restart / mulligan /
// resume, never on the range or the putting green; Settings > Hole flyovers turns it off. It only moves the camera: no game state changes.
let flyUi: FlyoverUi | undefined;
let clubPicker: ClubPicker | undefined;
let fly: { run: FlyoverRun; hole: number } | null = null;
const flyLog = new FlyoverLog();
/** ?fly=0 turns flyovers off for a session; automated browsers (QA capture scripts) skip them unless ?fly=1 */
const flyAllowed = (): boolean => !demo && params.get("fly") !== "0" && (params.get("fly") === "1" || !navigator.webdriver);
const flyV = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z);
function maybeFlyover(): void {
  if (fly || !flyUi || mode !== "aim" || gameMode !== "round" || strokes !== 0 || !flyAllowed()) return;
  const hole = course.data.hole;
  if (!flyLog.shouldPlay(hole, { enabled: replayUi?.flyover ?? loadFlyoverPref(), round: true })) return;
  flyLog.mark(hole);
  let run: FlyoverRun;
  try {
    const tc = world.cameraTarget(); // the address view prepareAim just set up: the hand-off lands exactly here
    run = new FlyoverRun(buildFlyPath(flyInputFor(course, teeId)), { pos: { x: tc.pos.x, y: tc.pos.y, z: tc.pos.z }, look: { x: tc.look.x, y: tc.look.y, z: tc.look.z } });
  } catch { return; }
  fly = { run, hole };
  mode = "fly";
  if (run.path.beat && world.eagles) world.eagles.pair.clock = run.path.beat.clock0; // hole 8: the pair is gliding by their tree as the camera passes
  world.showPreview(null, null, 3); world.showPuttDots(null); // no aim arc / ring from the air (and the bushes it hides stay put)
  const t = course.data.tees.find((tt) => tt.id === teeId) ?? course.data.tees.find((tt) => tt.default)!;
  const yards = manifest.holes[hole - 1]?.tees[teeId] ?? t.cardYards;
  flyUi.show(hole, course.data.par, yards, t.name || teeId[0]!.toUpperCase() + teeId.slice(1));
  flyTick(0);
}
function flyTick(dt: number): void {
  if (!fly) return;
  const f = fly.run.step(dt);
  if (mode === "fly") {
    if (f.phase === "fly" || f.phase === "hold" || f.phase === "out") world.setCamera(flyV(f.pose.pos), flyV(f.pose.look), true);
    else endFlyover(); // cut (while fully dark) to the tee camera
  }
  flyUi?.frame(f.fade, f.card);
  if (f.phase === "done") { flyUi?.hide(); fly = null; }
}
/** hand-off: back to the exact tee-shot state (address camera, aim arc, HUD) */
function endFlyover(): void {
  mode = "aim";
  flyUi?.handOff();
  camMode = "play";
  previewDirty = true;
  aimCamera(true);
  updateHud();
}
function skipFlyover(): void { fly?.run.skip(); }
// ---------------- hole 8 eagle cam ----------------
// Once per round on hole 8 (18-hole play, Settings > Hole flyovers on): when the ball first comes to rest on / near the green, a ~4.6 s cutaway to the
// resident bald eagle pair gliding by their cottonwood. It starts only from the aim state and only moves the camera; skip with a tap / Space / Esc;
// it always cuts back (under the dark layer) to exactly the camera it left. Never during address, a swing or a ball in flight.
let eagleUi: EagleCamUi | undefined;
let eagle: { run: EagleCamRun; saved: ReturnType<World["cameraState"]>; moved: boolean; clock: number } | null = null;
let eaglePending = false;
const eagleLog = new EagleCamLog();
function startEagleCam(): void {
  const e = world.eagles;
  eaglePending = false;
  if (!e || !eagleUi || course.data.hole !== 8) return;
  eagleLog.played = true;
  const site = e.pair.site, top = site.tree.y0 + site.tree.h;
  const tree = { x: site.tree.x, z: site.tree.z, top };
  void tree;
  const ground = (x: number, z: number) => course.inBounds(x, z) ? course.heightAt(x, z) : course.midAt(x, z);
  const portrait = world.camera.aspect < 0.8; // phones held upright: frame the lead bird, its partner soft behind
  const home = crownMid(site.tree);
  const run = new EagleCamRun((t) => eagleCamPose(e.pair.state(0).pos, e.pair.state(1).pos, e.pair.yaw(), site.center, ground, t, portrait, home));
  const clock = pickEagleCamClock(e.pair, site.tree, site.center, ground, portrait);
  eagle = { run, saved: world.cameraState(), moved: false, clock };
  mode = "eagle";
  eagleUi.show();
  eagleTick(0);
}
function eagleTick(dt: number): void {
  if (!eagle) return;
  const e = world.eagles;
  const f = eagle.run.step(dt);
  if (f.cutIn && e) {
    // under the dark layer: the pair is put on its lazy circle just off the tree (they are always somewhere on it), then the lens joins them
    const s = e.pair.site;
    e.pair.clock = eagle.clock; void s;
    world.camera.fov = world.camera.aspect < 0.8 ? ECAM.fovP : ECAM.fov; world.camera.updateProjectionMatrix(); // restored with the saved camera
    world.showPreview(null, null, 3); world.showPuttDots(null);
    eagle.moved = true;
  }
  if (f.pose) world.setCamera(flyV(f.pose.pos), flyV(f.pose.look), true);
  if (f.cutBack) endEagleCam();
  eagleUi?.frame(f.fade, f.caption, f.phase === "out0" || f.phase === "track" || f.phase === "out");
  if (f.phase === "in" && mode === "eagle") endEagleCam();
  if (f.phase === "done") { eagleUi?.hide(); eagle = null; }
}
/** back to exactly the camera the cutaway left (and the aim state with its HUD) */
function endEagleCam(): void {
  if (!eagle) return;
  if (eagle.moved) world.restoreCamera(eagle.saved);
  eagle.moved = false;
  if (mode === "eagle") mode = "aim";
  eagleUi?.handOff();
  previewDirty = true;
  updateHud();
}
function skipEagleCam(): void { eagle?.run.skip(); }
function abortEagleCam(): void {
  if (!eagle) return;
  endEagleCam();
  eagle.run.abort(); eagle = null; eagleUi?.hide();
}
// QA hooks for the hole 15 / 17 / 11 wildlife (ambient only: they never move the camera or touch the ball)
(window as unknown as { __wildlife: unknown }).__wildlife = {
  get info() { const w = world.wildlife; return w ? w.actors.map((a) => { const p = a.model.root.position; return { species: a.species, s: a.walker ? +a.walker.s.toFixed(1) : null, activity: a.walker ? a.walker.activity : "watch", pos: [p.x, p.y, p.z].map((v) => +v.toFixed(1)), visible: a.model.root.visible, ready: a.model.ready }; }) : null; },
  /** QA: put a walker at route distance s (and optionally freeze it) */
  set(s: number, freeze = false) { const w = world.wildlife; if (!w) return; for (const a of w.actors) if (a.walker) { a.walker.s = s; } w.run = !freeze; },
  run(on: boolean) { if (world.wildlife) world.wildlife.run = on; },
};
(window as unknown as { __eagle: unknown }).__eagle = {
  get info() { const e = world.eagles; return e ? { clock: +e.pair.clock.toFixed(2), modes: [0, 1].map((i) => e.pair.state(i as 0 | 1).mode), cam: eagle ? eagle.run.phase : null, played: eagleLog.played, pending: eaglePending } : null; },
  get phase() { return eagle ? eagle.run.phase : null; },
  skip: () => skipEagleCam(),
  /** QA: play the eagle cam now (from the aim state) and advance it sec seconds */
  qaPlay(sec: number) { if (!eagle && mode === "aim") { eagleLog.played = false; eaglePending = true; tick(0); } for (let t = 0; t < sec - 1e-9; t += 1 / 30) { tick(1 / 30); world.update(1 / 30); } return eagle ? eagle.run.phase : null; },
  dur: ECAM.fadeOut0 + ECAM.track + ECAM.fadeOut + ECAM.fadeIn,
};
/** menu / hole change while a flyover runs: end it on the spot */
function abortFlyover(): void {
  if (!fly) return;
  fly.run.abort(); fly = null;
  if (mode === "fly") endFlyover();
  flyUi?.hide();
}
(window as unknown as { __fly: unknown }).__fly = {
  get phase() { return fly ? fly.run.phase : null; }, get t() { return fly ? fly.run.t : 0; }, get dur() { return fly ? fly.run.path.total : 0; },
  get played() { return Array.from({ length: HOLES }, (_, i) => i + 1).filter((h) => flyLog.has(h)); },
  skip: () => skipFlyover(),
  /** QA: play this hole's flyover again (from the tee, before the first stroke) */
  replay: () => { if (gameMode === "round" && course) { flyLog.forget([course.data.hole]); maybeFlyover(); return !!fly; } return false; },
  /** QA: advance the flyover by sec seconds in fixed steps */
  advance(sec: number) { for (let t = 0; t < sec - 1e-9; t += 1 / 30) { tick(1 / 30); world.update(1 / 30); } },
};

function qaState(): unknown {
  const g = golfer.position;
  return { mode, ball: { ...ball }, yaw, clubId, lie, strokes, stats: JSON.parse(JSON.stringify(stats)) as HoleStats, onGreenYet, camMode, recommended, settleT, meter: { ...meter }, hole: course.data.hole, par: course.data.par,
    golfer: [g.x, g.y, g.z, golfer.rotation.y, golfer.cat], ballMesh: world.ball.position.toArray(), pinFlag: course.pin.x + "," + course.pin.z, mull: round.mulligans };
}

function showComplete(): void {
  if (rp) { completeDeferred = true; return; } // an auto replay of the holing shot is playing: the card waits for it
  if (mode !== "done") return;
  const par = course.data.par;
  if (round.isFinished() || course.data.hole === HOLES) { openScorecard(round.isFinished()); return; }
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
  $("complete").classList.remove("hide");
}

// ---------------- input ----------------
function nudge(rad: number): void {
  if (mode !== "aim") return;
  yaw += rad; previewDirty = true;
  if (camMode === "play") aimCamera();
  updateHud();
}
function cycleClub(dir = 1): void {
  if (mode !== "aim" || gameMode === "putting") return;
  const list = CLUBS.filter((c) => (c.id !== "D" || lie === "tee") && (c.id !== "P" || gameMode === "round"));
  const i = list.findIndex((c) => c.id === clubId);
  clubId = list[(i + dir + list.length) % list.length]!.id;
  sfx.tick();
  onClubChanged();
}
function onClubChanged(): void {
  world.setFlagPulled(false);
  if (gameMode === "range" && range && !range.manual) { range.target = targetFor(range.targets, club(clubId).carryYd); setPin(range.target, true); yaw = yawTo(ball, course.pin); }
  golfer.setClub(clubCategory(clubId));
  previewDirty = true;
  aimCamera();
  updateHud();
}
/** practice: the Green button picks the next range target / practice cup */
function nextTarget(): void {
  if (mode !== "aim") return;
  if (gameMode === "range" && range) {
    const i = range.targets.indexOf(range.target);
    range.target = range.targets[(i + 1) % range.targets.length]!; range.manual = true;
    setPin(range.target, true); yaw = yawTo(ball, course.pin);
    toast(range.target.label, range.target.yd + " yds");
  } else if (gameMode === "putting" && putt && putt.cups.length) {
    putt.cup = (putt.cup + 1) % putt.cups.length;
    nextPracticeBall();
    toast("Cup " + (putt.cup + 1) + " of " + putt.cups.length, PUTT_BANDS[putt.band].label);
    prepareAim(true); return;
  }
  previewDirty = true; aimCamera(); updateHud();
}
function setCam(m: CamMode): void {
  if (mode !== "aim" && mode !== "intro") return;
  if (m === "green" && gameMode !== "round") { nextTarget(); return; }
  camMode = camMode === m ? "play" : m;
  aimCamera();
  updateHud();
}
function bindInput(): void {
  const canvas = $("game");
  replayUi = new ReplayUi({ onReplay: () => { sfx.unlock(); startReplay(false); }, onSkip: skipReplay });
  flyUi = new FlyoverUi(() => { sfx.unlock(); skipFlyover(); });
  eagleUi = new EagleCamUi(() => { sfx.unlock(); skipEagleCam(); });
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
  $("swing").addEventListener("pointerdown", (e) => { e.preventDefault(); if (clubPicker?.isOpen) return; swingTap(); });
  clubPicker = new ClubPicker({
    context: () => ({ mode, gameMode, overlay: !!document.querySelector(".overlay:not(.hide)") }),
    bag: () => bagFor(CLUBS, gameMode, lie),
    current: () => clubId,
    recommended: () => {
      if (gameMode !== "round") return null;
      const d = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
      return clearLipClub(course, ball, autoSelectClub(d, lie, course.pin.y - ball.y), yaw, lie);
    },
    apply: (c) => { if (mode !== "aim") return; clubId = c as ClubId; onClubChanged(); },
    tick: () => sfx.tick(),
    unlock: () => sfx.unlock(),
  });
  $("btn-green").addEventListener("click", () => setCam("green"));
  $("btn-over").addEventListener("click", () => setCam("overhead"));
  $("btn-mute").addEventListener("click", () => { sfx.unlock(); sfx.setMuted(!sfx.muted); $("btn-mute").classList.toggle("on", sfx.muted); $("btn-mute").textContent = sfx.muted ? "🔇" : "🔊"; });
  document.querySelectorAll<HTMLButtonElement>(".tee-chip").forEach((b) => b.addEventListener("click", () => {
    teeId = b.dataset.tee!;
    document.querySelectorAll(".tee-chip").forEach((x) => x.classList.toggle("on", x === b));
    resetHole(); introCamera();
  }));
  $("start").addEventListener("click", () => {
    sfx.unlock(); $("intro").classList.add("hide");
    if (gameMode !== "round" || savedRound) { void resumeRound(); return; }
    if (course.data.hole !== round.current) { void loadHole(round.current); return; } // a finished round was cleared from the menu: back to its first hole
    roundBegun = true; resetHole(); mode = "aim"; prepareAim(); maybeFlyover();
  });
  $("start-back").addEventListener("click", () => { sfx.unlock(); $("intro").classList.add("hide"); round.beginNine(1); if (gameMode === "round" && course.data.hole === FRONT9 + 1 && !savedRound) { roundBegun = true; resetHole(); mode = "aim"; prepareAim(); maybeFlyover(); } else void loadHole(FRONT9 + 1); });
  $("start-range").addEventListener("click", () => void enterPractice("range"));
  $("start-putting").addEventListener("click", () => void enterPractice("putting"));
  $("btn-home").addEventListener("click", () => { sfx.unlock(); openMenu(); });
  $("btn-read").addEventListener("click", () => {
    if (mode !== "aim") return;
    sfx.unlock(); sfx.tick();
    previewMode = nextPreviewMode(previewMode); savePreviewMode(previewMode);
    previewDirty = true; puttFresh = true; updateHud();
    toast("Break read: " + PREVIEW_LABEL[previewMode], previewMode === "full" ? "Dots show the whole roll" : previewMode === "partial" ? "Dots show the first part of the roll" : "Read the greens yourself");
  });
  $("btn-band").addEventListener("click", () => {
    if (!putt || mode !== "aim") return;
    sfx.unlock();
    putt.band = BAND_ORDER[(BAND_ORDER.indexOf(putt.band) + 1) % BAND_ORDER.length]!;
    nextPracticeBall(); mode = "aim"; prepareAim(true);
    toast(PUTT_BANDS[putt.band].label, "Putt distance");
  });
  $("open-about").addEventListener("click", () => $("about").classList.remove("hide"));
  $("about-close").addEventListener("click", () => $("about").classList.add("hide"));
  $("next").addEventListener("click", () => { sfx.unlock(); const nx = round.nextHole(); if (nx) void loadHole(nx); else { $("complete").classList.add("hide"); openScorecard(round.isFinished()); } });
  $("replay").addEventListener("click", () => { sfx.unlock(); restartHole(); });
  $("res-card").addEventListener("click", () => { sfx.unlock(); openScorecard(false); });
  $("btn-holes").addEventListener("click", () => { sfx.unlock(); if (gameMode === "round") openPicker(); else openMenu(); });
  $("btn-holes2").addEventListener("click", () => { sfx.unlock(); openPicker(); });
  $("start-pick").addEventListener("click", () => { sfx.unlock(); openPicker(); });
  $("picker-close").addEventListener("click", () => $("picker").classList.add("hide"));
  $("picker-card").addEventListener("click", () => { $("picker").classList.add("hide"); openScorecard(false); });
  $("sc-close").addEventListener("click", () => $("scorecard").classList.add("hide"));
  $("sc-again").addEventListener("click", () => { sfx.unlock(); playAgain(); });
  $("sc-menu").addEventListener("click", () => { sfx.unlock(); cardToMenu(); });
  $("btn-mull").addEventListener("click", () => { sfx.unlock(); takeMulligan(); });
  $("btn-restart").addEventListener("click", () => {
    if (mode === "flight" || mode === "loading" || gameMode !== "round") return;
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
    else if (e.code === "Escape") { if (mode === "intro") $("start").click(); else openMenu(); }
    else if (e.code === "ArrowLeft") nudge(clubId === "P" ? -0.004 : -0.009);
    else if (e.code === "ArrowRight") nudge(clubId === "P" ? 0.004 : 0.009);
    else if (e.code === "KeyC" || e.code === "ArrowUp") cycleClub(1);
    else if (e.code === "ArrowDown") cycleClub(-1);
    else if (e.code === "KeyG") setCam("green");
    else if (e.code === "KeyO") setCam("overhead");
    else if (e.code === "KeyM") takeMulligan();
  });
}
function onResize(): void {
  const c = $("game") as unknown as HTMLCanvasElement;
  world.resize(c.clientWidth, c.clientHeight);
}

boot().catch((e) => { failLoading("Could not load the course: " + String(e)); });
