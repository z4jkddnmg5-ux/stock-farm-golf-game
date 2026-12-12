// Stock Farm Mini-Camp controller: hub / drill HUD / popups / summary UI, drill set-up on the real holes,
// target placement, scoring hand-off to the pure engine, and clean GPU teardown.
import "./minicamp.css";
import type { Course, V3 } from "../course";
import type { World } from "../scene";
import type { Sfx } from "../audio";
import { YD, simulateShot, yawTo, type ClubId, type ShotResult } from "../physics";
import {
  DRILLS, DRILL_IDS, FT, PIN_RINGS, PIN_SCENARIOS, RANGE_RINGS, RANGE_ZONES, SAND_SCENARIOS, SHOT_CLOCK_S, LAG_FT,
  crossPanel, drillWind, loadRack, medalCount, medalFor, mulberry32, newRun, rangeZoneHit, recordResult,
  type AnyRun, type DrillId, type DrillWind, type Medal, type Panel, type Popup, type ShotScore, type StoreLike,
  ClutchPuttingRun, PinSeekerRun, SandGauntletRun, TargetRangeRun,
} from "./engine";
import { MiniCampLayer } from "./layer";
import { approachPoint, bunkerSpot, pointAlong, puttSpot } from "./placement";

export interface MiniHost {
  world: World;
  sfx: Sfx;
  course(): Course;
  /** swap hole geometry without touching the stroke-play round */
  loadCourse(n: number): Promise<void>;
  /** put the ball down and hand control to the player (mode -> aim) */
  setupShot(o: { ball: V3; shotNo: number; wind: DrillWind; club?: ClubId; aim?: V3 }): void;
  mode(): string;
  shotT(): number;
  setHud(holeLine: string, roundLine: string): void;
  /** called once when Mini-Camp starts: freeze the stroke-play round so it can be restored */
  enter(): void;
  /** leave Mini-Camp and restore the saved stroke-play round */
  exit(): void;
  /** force a timed-out putt (shot clock) */
  forceMiss(): void;
  storage(): StoreLike | null;
}

const MEDAL_LABEL: Record<Exclude<Medal, null>, string> = { gold: "Gold", silver: "Silver", bronze: "Bronze" };
const ICON: Record<DrillId, string> = {
  pin: "<svg viewBox='0 0 48 48'><circle cx='24' cy='26' r='19' fill='none' stroke='currentColor' stroke-width='2.4'/><circle cx='24' cy='26' r='12' fill='none' stroke='currentColor' stroke-width='2.4'/><circle cx='24' cy='26' r='5' fill='currentColor'/><path d='M24 26V4l11 4-11 4' fill='none' stroke='currentColor' stroke-width='2.4' stroke-linejoin='round'/></svg>",
  range: "<svg viewBox='0 0 48 48'><path d='M4 40 18 18l7 9 6-7 13 20z' fill='none' stroke='currentColor' stroke-width='2.4' stroke-linejoin='round'/><rect x='29' y='5' width='14' height='10' rx='1.5' fill='none' stroke='currentColor' stroke-width='2.4'/><circle cx='36' cy='10' r='2.5' fill='currentColor'/><path d='M6 30c8-14 18-18 26-19' fill='none' stroke='currentColor' stroke-width='2' stroke-dasharray='3 3'/></svg>",
  sand: "<svg viewBox='0 0 48 48'><path d='M3 38c7-6 14-8 21-8s14 2 21 8' fill='none' stroke='currentColor' stroke-width='2.4'/><circle cx='17' cy='31' r='3' fill='currentColor'/><path d='M17 28c3-14 12-20 22-20' fill='none' stroke='currentColor' stroke-width='2' stroke-dasharray='3 3'/><path d='M36 20V6l7 3-7 3' fill='none' stroke='currentColor' stroke-width='2.2' stroke-linejoin='round'/><circle cx='9' cy='36' r='1' fill='currentColor'/><circle cx='26' cy='35' r='1' fill='currentColor'/><circle cx='31' cy='37' r='1' fill='currentColor'/></svg>",
  putt: "<svg viewBox='0 0 48 48'><circle cx='24' cy='26' r='17' fill='none' stroke='currentColor' stroke-width='2.4'/><path d='M24 26V14' stroke='currentColor' stroke-width='3' stroke-linecap='round'/><path d='M24 26l8 5' stroke='currentColor' stroke-width='2.4' stroke-linecap='round'/><path d='M19 5h10' stroke='currentColor' stroke-width='3' stroke-linecap='round'/></svg>",
};

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const el = (tag: string, cls: string, html = "") => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

export class MiniCamp {
  active = false;
  drill: DrillId | null = null;
  run: AnyRun | null = null;
  layer: MiniCampLayer;
  private host: MiniHost;
  private rand = mulberry32(Date.now() & 0xffffffff);
  private shotIdx = 0;
  private pending: { t: number; fire: () => void }[] = [];
  private shotGates = 0;
  private shotBoards: number[] = [];
  private target: V3 | null = null;
  private ringIdx = -1;
  private zoneCenters: { x: number; z: number; y: number }[] = [];
  private clock = 0;
  private clockRunning = false;
  private busy = false;
  private gen = 0;
  private putting = false;
  private lastOutcome = "";

  constructor(host: MiniHost) {
    this.host = host;
    this.layer = new MiniCampLayer(host.world.scene);
    this.buildDom();
  }

  // ---------------- DOM ----------------
  private buildDom(): void {
    const app = $("app") ?? document.body;
    // launchers: top HUD pill + intro / home screen card button
    const row1 = document.querySelector("#hud .row1");
    const pill = el("button", "mc-launch", "<span class='mc-ico'>" + ICON.pin + "</span><span>Mini-Camp</span>");
    pill.id = "btn-minicamp"; pill.setAttribute("aria-label", "Mini-Camp drills");
    if (row1) row1.insertBefore(pill, row1.lastElementChild); else app.appendChild(pill);
    pill.addEventListener("click", () => { this.host.sfx.unlock(); this.openHub(); });
    const introCard = document.querySelector("#intro .card");
    if (introCard) {
      const b = el("button", "mc-intro", "<span class='mc-ico'>" + ICON.range + "</span><span><b>Stock Farm Mini-Camp</b><small>4 arcade drills · medals · personal bests</small></span><i>›</i>");
      b.id = "start-minicamp";
      const anchor = introCard.querySelector(".mull-note");
      introCard.insertBefore(b, anchor);
      b.addEventListener("click", () => { this.host.sfx.unlock(); this.openHub(); });
    }
    // hub
    const hub = el("section", "overlay hide mc-overlay");
    hub.id = "mc-hub";
    hub.innerHTML = "<div class='card mc-card'><div class='mc-kicker'>Stock Farm Club</div><h1>Mini-Camp</h1><p class='sub' id='mc-hub-sub'>4 drills · Bronze · Silver · Gold</p><div id='mc-rack' class='mc-rack'></div><div id='mc-grid' class='mc-grid'></div><div class='row2 one'><button id='mc-hub-close' class='ghost'>Back to Stroke Play</button></div></div>";
    app.appendChild(hub);
    $("mc-hub-close").addEventListener("click", () => { if (this.active) this.exit(); else hub.classList.add("hide"); });
    // drill HUD
    const hud = el("div", "mc-hud hide");
    hud.id = "mc-hud";
    hud.innerHTML = "<div class='mc-hud-l'><small id='mc-hud-drill'>Pin Seeker</small><b id='mc-hud-shot'>Shot 1 / 5</b></div><div class='mc-hud-c'><small>Score</small><b id='mc-hud-score'>0</b></div><div class='mc-hud-r'><span id='mc-hud-mult' class='mc-mult'>1×</span><span id='mc-hud-clock' class='mc-clock hide'>15</span><button id='mc-hud-exit' aria-label='Exit Mini-Camp'>✕</button></div>";
    app.appendChild(hud);
    $("mc-hud-exit").addEventListener("click", () => { this.host.sfx.unlock(); this.openHub(); });
    const brief = el("div", "mc-brief hide"); brief.id = "mc-brief"; app.appendChild(brief);
    const pops = el("div", "mc-pops"); pops.id = "mc-pops"; app.appendChild(pops);
    // summary
    const sum = el("section", "overlay hide mc-overlay");
    sum.id = "mc-summary";
    sum.innerHTML = "<div class='card mc-card mc-sum'><div class='mc-kicker' id='mc-sum-drill'>Pin Seeker</div><div id='mc-medal' class='mc-medal none'><span>—</span></div><h1 id='mc-sum-title'>Drill Complete</h1><p class='mc-score' id='mc-sum-score'>0</p><p class='sub' id='mc-sum-best'>Personal best</p><div id='mc-sum-lines' class='mc-lines'></div><div id='mc-sum-thr' class='mc-thr'></div><button id='mc-retry' class='cta'>Run It Back</button><div class='row2'><button id='mc-sum-hub' class='ghost'>All Drills</button><button id='mc-sum-exit' class='ghost'>Stroke Play</button></div></div>";
    app.appendChild(sum);
    $("mc-retry").addEventListener("click", () => { this.host.sfx.unlock(); if (this.drill) void this.start(this.drill); });
    $("mc-sum-hub").addEventListener("click", () => { this.host.sfx.unlock(); this.openHub(); });
    $("mc-sum-exit").addEventListener("click", () => { this.host.sfx.unlock(); this.exit(); });
  }

  openHub(): void {
    if (this.host.mode() === "flight" || this.host.mode() === "loading") return;
    this.gen++; // cancel any pending drill step
    this.clockRunning = false;
    $("mc-summary").classList.add("hide");
    const rack = loadRack(this.host.storage());
    const mc = medalCount(rack);
    $("mc-rack").innerHTML = (["gold", "silver", "bronze"] as const).map((m) => "<span class='mc-pip " + m + "'><i></i>" + mc[m] + "</span>").join("") + "<em>Medal rack</em>";
    const g = $("mc-grid"); g.innerHTML = "";
    for (const id of DRILL_IDS) {
      const d = DRILLS[id], b = rack[id];
      const card = el("button", "mc-drill" + (b?.medal ? " has-" + b.medal : ""));
      card.dataset.drill = id;
      card.innerHTML = "<span class='mc-ico big'>" + ICON[id] + "</span><span class='mc-dt'><small>" + d.tag + "</small><b>" + d.name + "</b><em>" + d.where + "</em><span class='mc-blurb'>" + d.blurb + "</span><span class='mc-thr-mini'><i class='bronze'>" + d.medals.bronze + "</i><i class='silver'>" + d.medals.silver + "</i><i class='gold'>" + d.medals.gold + "</i></span></span>" +
        "<span class='mc-best'>" + (b ? "<i class='mc-dot " + (b.medal ?? "none") + "'></i><b>" + b.score.toLocaleString() + "</b><small>Best</small>" : "<small>New</small>") + "</span>";
      card.addEventListener("click", () => { this.host.sfx.unlock(); void this.start(id); });
      g.appendChild(card);
    }
    $("mc-hub-sub").textContent = this.active ? "Pick a drill · your stroke-play round is saved" : "4 drills · Bronze · Silver · Gold · round stays saved";
    $("mc-hub-close").textContent = "Back to Stroke Play";
    for (const id of ["picker", "scorecard", "restart", "complete", "intro"]) document.getElementById(id)?.classList.add("hide");
    $("mc-hub").classList.remove("hide");
  }

  /** start (or restart) a drill */
  async start(id: DrillId): Promise<void> {
    if (!this.active) { this.host.enter(); this.active = true; document.body.classList.add("mc-on"); }
    const g = ++this.gen;
    this.drill = id;
    this.run = newRun(id);
    this.shotIdx = 0;
    this.rand = mulberry32((Date.now() ^ (Math.random() * 1e9)) >>> 0);
    this.layer.clear(); this.ringIdx = -1; this.zoneCenters = []; this.gatePanels = []; this.pending = [];
    $("mc-hub").classList.add("hide");
    $("mc-summary").classList.add("hide");
    $("mc-hud").classList.remove("hide");
    $("mc-hud-drill").textContent = DRILLS[id].short;
    this.updateHud();
    await this.next(g);
  }

  private stale(g: number): boolean { return g !== this.gen || !this.active; }

  private brief(title: string, sub: string): void {
    const b = $("mc-brief");
    b.innerHTML = "<b>" + title + "</b><span>" + sub + "</span>";
    b.classList.remove("hide", "go"); void b.offsetWidth; b.classList.add("go");
  }

  /** set up the next shot of the current drill */
  private async next(g: number): Promise<void> {
    const run = this.run!;
    this.busy = true;
    this.pending = []; this.target = null; this.ringIdx = -1; this.putting = false;
    this.clockRunning = false;
    $("mc-hud-clock").classList.add("hide");
    const wind = drillWind(this.rand, this.shotIdx);
    if (run instanceof PinSeekerRun) {
      const s = run.scenario;
      await this.ensureHole(s.hole); if (this.stale(g)) return;
      const c = this.host.course();
      const ball = s.kind === "tee" ? c.teePos("gold") : approachPoint(c, s.yards * YD);
      this.layer.clear();
      this.target = { ...c.pin };
      this.ringIdx = this.layer.rings((x, z) => c.heightAt(x, z), c.pin, PIN_RINGS.map((r) => r.r), ["#ffd34d", "#fff1c9", "#ff9248", "#7fd6ff"], { fill: true, labels: PIN_RINGS.map((r) => String(r.pts)), width: 0.12 });
      this.layer.beacon(c.pin, "#ffd88a", 34, 0.5);
      this.layer.label(Math.round(Math.hypot(ball.x - c.pin.x, ball.z - c.pin.z) / YD) + " YDS", "PIN SEEKER", { x: c.pin.x, y: c.pin.y + 8, z: c.pin.z }, 9);
      this.brief("Shot " + (run.idx + 1) + " · " + s.title.split(" · ")[0] + " · " + Math.round(Math.hypot(ball.x - c.pin.x, ball.z - c.pin.z) / YD) + " yds", s.title.split(" · ")[1] + " · wind " + wind.mph + " mph");
      this.host.setupShot({ ball, shotNo: run.idx + 1, wind });
    } else if (run instanceof TargetRangeRun) {
      const fresh = this.host.course()?.data.hole !== 18 || this.zoneCenters.length === 0 || run.ball === 0;
      await this.ensureHole(18); if (this.stale(g)) return;
      const c = this.host.course();
      const tee = c.teePos("gold");
      if (fresh) this.buildRange(c, tee);
      this.brief("Ball " + (run.ball + 1) + " of 5 · Hole 18 tee", "Gates +150 · Boards +400 · 275+ yds 1.5× · 300+ 2× · wind " + wind.mph + " mph");
      this.host.setupShot({ ball: tee, shotNo: run.ball + 1, wind, club: "D", aim: this.zoneCenters[1] });
    } else if (run instanceof SandGauntletRun) {
      const s = run.scenario;
      await this.ensureHole(s.hole); if (this.stale(g)) return;
      const c = this.host.course();
      const ball = bunkerSpot(c, s.rank);
      this.layer.clear();
      this.target = { ...c.pin };
      this.ringIdx = this.layer.rings((x, z) => c.heightAt(x, z), c.pin, [5 * FT, 10 * FT], ["#ffd34d", "#fff1c9"], { fill: true, labels: ["400", "250"], width: 0.1 });
      this.layer.beacon(c.pin, "#ffd88a", 26, 0.45);
      this.brief("Bunker " + (run.idx + 1) + " · " + s.title.split(" · ")[0], s.title.split(" · ")[1] + " · " + Math.round(Math.hypot(ball.x - c.pin.x, ball.z - c.pin.z) / FT) + " ft · Stimp 11");
      this.host.setupShot({ ball, shotNo: run.idx + 1, wind: { ...wind, mph: Math.min(wind.mph, 8) } });
    } else if (run instanceof ClutchPuttingRun) {
      const sp = run.spec;
      if (this.host.course()?.data.hole !== 18) { await this.ensureHole(18); if (this.stale(g)) return; }
      const c = this.host.course();
      const ball = puttSpot(c, sp.ft * FT, sp.downhill, this.rand);
      if (this.ringIdx < 0 || run.idx === 0) {
        this.layer.clear();
        this.ringIdx = this.layer.rings((x, z) => c.heightAt(x, z), c.pin, [LAG_FT * FT], ["#fff1c9"], { width: 0.05 });
        this.layer.beacon(c.pin, "#ffd88a", 18, 0.25);
      }
      this.target = { ...c.pin };
      this.putting = true;
      const dh = (ball.y - c.pin.y) / FT;
      this.brief(sp.clutch ? "Sudden Death · " + sp.ft + " ft" : "Putt " + sp.n + " · " + sp.ft + " ft", (dh > 0.4 ? "Downhill slider · ↓ " + dh.toFixed(1) + " ft" : dh < -0.4 ? "Uphill · ↑ " + (-dh).toFixed(1) + " ft" : "Flat-ish read") + " · 15 s clock");
      this.host.setupShot({ ball, shotNo: sp.n, wind: { mph: 0, deg: 0, x: 0, z: 0 } });
      this.clock = SHOT_CLOCK_S; this.clockRunning = true;
      $("mc-hud-clock").classList.remove("hide");
    }
    this.host.setHud(DRILLS[this.drill!].short + " · " + this.run!.shotLabel, "Mini-Camp · " + DRILLS[this.drill!].tag);
    this.busy = false;
    this.updateHud();
  }

  private async ensureHole(n: number): Promise<void> {
    if (this.host.course()?.data.hole === n) return;
    this.layer.clear(); this.ringIdx = -1; this.zoneCenters = []; this.gatePanels = [];
    await this.host.loadCourse(n);
  }

  /** Bitterroot Target Range: three tiered landing zones down the 18th fairway, two brass gates and three hung boards */
  private buildRange(c: Course, tee: V3): void {
    this.layer.clear(); this.gatePanels = [];
    const h = (x: number, z: number) => (c.inBounds(x, z) ? c.heightAt(x, z) : tee.y - 15);
    this.zoneCenters = RANGE_ZONES.map((z) => { const p = pointAlong(c, tee, z.yd * YD); return { x: p.x, z: p.z, y: h(p.x, p.z) }; });
    const cols = [["#7fd6ff", "#bfe9ff", "#e8f7ff"], ["#ff9248", "#ffc08a", "#ffe0c4"], ["#ffd34d", "#ffe58f", "#fff4cc"]];
    this.zoneCenters.forEach((zc, i) => {
      this.layer.rings(h, zc, RANGE_RINGS.map((r) => r.r), cols[i]!, { width: 0.16, fill: true, labels: RANGE_RINGS.map((r) => String(RANGE_ZONES[i]!.base * r.k)), labelW: 3.2 });
      this.layer.label(RANGE_ZONES[i]!.yd + " YD", "×" + RANGE_ZONES[i]!.base, { x: zc.x, y: zc.y + 11, z: zc.z }, 9, cols[i]![0]);
      this.layer.beacon({ x: zc.x, y: zc.y, z: zc.z }, cols[i]![0]!, 16, 0.35);
    });
    // reference flight: a pure driver at the 255 zone
    const yaw = yawTo(tee, { x: this.zoneCenters[1]!.x, y: 0, z: this.zoneCenters[1]!.z });
    const ref = simulateShot(c, tee, { club: "D", power: 1, accuracy: 0, yaw, wind: { x: 0, z: 0 }, lie: "tee" }, { stopAtLanding: true, noTrees: true, noCup: true });
    const at = (f: number) => { const land = ref.path[ref.path.length - 1]!; const D = Math.hypot(land.x - tee.x, land.z - tee.z) * f; return ref.path.find((p) => Math.hypot(p.x - tee.x, p.z - tee.z) >= D) ?? land; };
    const g1 = at(0.3), g2 = at(0.52), b1 = at(0.72), b2 = at(0.62);
    const side = (p: V3, off: number) => ({ x: p.x + Math.cos(yaw) * off, z: p.z + Math.sin(yaw) * off });
    const gate = (p: V3, off: number, hw: number, hh: number) => { const s = side(p, off); const pan: Panel = { x: s.x, y: p.y, z: s.z, yaw, halfW: hw, halfH: hh }; this.layer.gate(pan); this.gatePanels.push(pan); };
    gate(g1, 0, 7.5, 5);
    gate(g2, 9, 6, 4.5);
    const board = (p: V3, off: number, pts: string) => { const s = side(p, off); this.layer.board({ x: s.x, y: p.y, z: s.z, yaw, halfW: 3.4, halfH: 2.5 }, pts); };
    board(b1, 0, "+400");
    board(b2, -13, "+400");
    board(b2, 13, "+400");
  }

  /** called by the host right after the shot is simulated (before the flight animates) */
  onStrike(shot: ShotResult): void {
    if (!this.active || !this.run) return;
    this.clockRunning = false;
    this.pending = []; this.shotGates = 0; this.shotBoards = [];
    if (this.run instanceof TargetRangeRun) {
      const landIdx = shot.events.find((e) => e.type === "land" || e.type === "tree" || e.type === "trunk")?.t ?? shot.duration;
      const flight = shot.path.filter((p) => p.t <= landIdx + 0.02);
      for (const g of this.layerGates()) { const t = crossPanel(flight, g); if (t >= 0) { this.shotGates++; this.pending.push({ t, fire: () => { this.layer.confetti({ x: g.x, y: g.y, z: g.z }, false); this.pop({ text: "GATE +150", kind: "good" }); this.host.sfx.tick(); } }); } }
      for (const b of this.layer.boardPanels()) {
        if (b.smashed) continue;
        const t = crossPanel(flight, b.panel);
        if (t >= 0) { this.shotBoards.push(b.id); this.pending.push({ t, fire: () => { this.layer.smash(b.id); this.pop({ text: "SMASH! +400", kind: "smash" }); this.host.sfx.clack(); this.host.sfx.rattle(); } }); }
      }
      this.pending.sort((a, b) => a.t - b.t);
    }
  }
  private gatePanels: Panel[] = [];
  private layerGates(): Panel[] { return this.gatePanels; }

  /** called by the host when the ball comes to rest; the host has already placed the ball at r.final */
  onShotFinished(r: ShotResult): void {
    if (!this.active || !this.run) return;
    for (const p of this.pending) p.fire();
    this.pending = [];
    const c = this.host.course();
    const pin = c.pin;
    const dist = Math.hypot(r.final.x - pin.x, r.final.z - pin.z);
    let s: ShotScore;
    const run = this.run;
    if (run instanceof PinSeekerRun) {
      s = run.record({ distM: r.penalty ? 999 : dist, holed: r.holed, onGreen: !r.penalty && r.finalSurface === "green" });
      if (s.base >= PIN_RINGS[1]!.pts) { this.layer.flashRings(this.ringIdx); this.layer.confetti(r.final, s.base >= PIN_RINGS[0]!.pts); }
    } else if (run instanceof TargetRangeRun) {
      const land = r.events.find((e) => e.type === "land")?.p ?? r.final;
      const carry = Math.hypot(land.x - r.path[0]!.x, land.z - r.path[0]!.z) / YD;
      const hit = r.penalty ? null : rangeZoneHit(land, this.zoneCenters);
      s = run.record({ zoneHit: hit, gates: this.shotGates, boards: this.shotBoards.length, carryYd: carry, penalty: !!r.penalty });
      if (hit) this.layer.confetti({ x: land.x, y: land.y, z: land.z }, hit.ring === 0);
    } else if (run instanceof SandGauntletRun) {
      if (run.awaitingPutt) s = run.recordPutt({ holed: r.holed });
      else {
        s = run.recordSand({ holed: r.holed, distM: r.penalty ? 999 : dist, onGreen: !r.penalty && (r.finalSurface === "green" || r.finalSurface === "fringe") });
        if (r.holed || dist <= 10 * FT) { this.layer.flashRings(this.ringIdx); this.layer.confetti(r.holed ? pin : r.final, r.holed || dist <= 5 * FT); }
      }
    } else {
      const pr = run as ClutchPuttingRun;
      s = pr.record({ holed: r.holed, leaveM: dist, timeLeft: this.clock });
      if (r.holed) this.layer.confetti(pin, pr.spec.clutch || s.base >= 300);
    }
    this.lastOutcome = s.label;
    s.popups.forEach((p, i) => setTimeout(() => this.pop(p), i * 420));
    const big = s.popups.some((p) => p.kind === "gold" || p.kind === "smash");
    setTimeout(() => this.host.sfx.chord(big ? "big" : s.points > 0 ? "good" : "none"), 200);
    this.updateHud();
    this.advance(r);
  }

  /** shot clock ran out on a putt */
  private timeout(): void {
    const run = this.run;
    if (!(run instanceof ClutchPuttingRun)) return;
    this.clockRunning = false;
    const s = run.record({ holed: false, leaveM: 99, timeLeft: 0, timedOut: true });
    this.host.forceMiss();
    s.popups.forEach((p) => this.pop(p));
    this.host.sfx.chord("none");
    this.updateHud();
    this.advance(null);
  }

  private advance(r: ShotResult | null): void {
    const g = this.gen;
    const run = this.run!;
    this.shotIdx++;
    const wait = run instanceof ClutchPuttingRun ? 900 : 1700;
    setTimeout(() => {
      if (this.stale(g)) return;
      if (run.done) { this.showSummary(); return; }
      if (run instanceof SandGauntletRun && run.awaitingPutt && r) {
        // up-and-down putt from where the bunker shot finished
        this.host.setHud(DRILLS.sand.short + " · " + run.shotLabel, "Mini-Camp · Up & Down");
        this.brief("Up & down", "Hole this putt for +" + 250);
        this.host.setupShot({ ball: { ...r.final }, shotNo: run.idx + 1, wind: { mph: 0, deg: 0, x: 0, z: 0 }, club: "P" });
        this.updateHud();
        return;
      }
      void this.next(g);
    }, wait);
  }

  private showSummary(): void {
    const run = this.run!, id = this.drill!;
    this.clockRunning = false;
    $("mc-hud-clock").classList.add("hide");
    const res = recordResult(this.host.storage(), id, run.total);
    const d = DRILLS[id];
    $("mc-sum-drill").textContent = d.name;
    const m = res.medal;
    $("mc-medal").className = "mc-medal " + (m ?? "none");
    $("mc-medal").innerHTML = "<span>" + (m ? MEDAL_LABEL[m] : "No medal") + "</span>";
    $("mc-sum-title").textContent = m === "gold" ? "Gold Medal!" : m === "silver" ? "Silver Medal" : m === "bronze" ? "Bronze Medal" : "Drill Complete";
    $("mc-sum-score").textContent = run.total.toLocaleString();
    $("mc-sum-best").innerHTML = res.isNewBest ? "<span class='mc-new'>New personal best</span>" + (res.prevBest !== null ? " · was " + res.prevBest.toLocaleString() : "") : "Personal best " + res.best.score.toLocaleString();
    const lines: string[] = [];
    run.log.forEach((s, i) => lines.push("<div><span>" + (i + 1) + "</span><em>" + s.label + "</em><b>" + (s.points ? "+" + s.points.toLocaleString() : "0") + (s.mult > 1 ? " <i>" + s.mult + "×</i>" : "") + "</b></div>"));
    $("mc-sum-lines").innerHTML = lines.join("");
    const nextM = m === "gold" ? null : m === "silver" ? "gold" : m === "bronze" ? "silver" : "bronze";
    $("mc-sum-thr").innerHTML = (["bronze", "silver", "gold"] as const).map((k) => "<span class='" + k + (m && medalFor(id, run.total) && ["bronze", "silver", "gold"].indexOf(k) <= ["bronze", "silver", "gold"].indexOf(m) ? " got" : "") + "'><i></i>" + d.medals[k].toLocaleString() + "</span>").join("") +
      (nextM ? "<p>" + (d.medals[nextM] - run.total).toLocaleString() + " to " + MEDAL_LABEL[nextM] + "</p>" : "<p>Top of the rack · best streak " + run.bestStreak + "</p>");
    $("mc-summary").classList.remove("hide");
    if (m === "gold") { this.host.sfx.chord("big"); const p = this.host.course().pin; this.layer.confetti(p, true); }
  }

  exit(): void {
    this.gen++;
    this.active = false; this.run = null; this.drill = null;
    this.clockRunning = false; this.pending = []; this.zoneCenters = []; this.ringIdx = -1; this.gatePanels = [];
    this.layer.clear();
    document.body.classList.remove("mc-on");
    for (const id of ["mc-hub", "mc-summary", "mc-hud", "mc-brief"]) $(id).classList.add("hide");
    $("mc-pops").innerHTML = "";
    this.host.exit();
  }

  update(dt: number): void {
    this.layer.update(dt);
    if (!this.active) return;
    if (this.pending.length && this.host.mode() === "flight") {
      const t = this.host.shotT();
      while (this.pending.length && this.pending[0]!.t <= t) this.pending.shift()!.fire();
    }
    if (this.clockRunning && !this.busy) {
      const m = this.host.mode();
      if (m === "aim" || m === "swing") {
        const before = Math.ceil(this.clock);
        this.clock -= dt;
        const now = Math.max(0, Math.ceil(this.clock));
        if (now !== before) { const ck = $("mc-hud-clock"); ck.textContent = String(now); ck.classList.toggle("low", now <= 5); if (now <= 5 && now > 0) this.host.sfx.tick(); }
        if (this.clock <= 0 && m === "aim") this.timeout();
      }
    }
  }

  private updateHud(): void {
    const run = this.run;
    if (!run) return;
    $("mc-hud-shot").textContent = run.done ? "Final" : run.shotLabel;
    $("mc-hud-score").textContent = run.total.toLocaleString();
    const mult = run instanceof TargetRangeRun ? 1 : run.streak >= 3 ? 3 : run.streak === 2 ? 2 : 1;
    const mm = $("mc-hud-mult");
    mm.textContent = (run instanceof TargetRangeRun ? "Boards " + (3 - run.boardsSmashed) : mult + "×");
    mm.classList.toggle("hot", mult > 1);
    $("mc-hud-clock").textContent = String(Math.ceil(this.clock));
  }

  pop(p: Popup): void {
    const box = $("mc-pops");
    const e = el("div", "mc-pop " + p.kind, p.text);
    box.appendChild(e);
    setTimeout(() => e.remove(), 1900);
    while (box.children.length > 4) box.firstElementChild?.remove();
  }

  /** testing / verification hooks */
  get debug(): Record<string, unknown> {
    return { active: this.active, drill: this.drill, total: this.run?.total ?? 0, done: this.run?.done ?? false, shot: this.run?.shotLabel, clock: +this.clock.toFixed(1), layer: this.layer.stats, last: this.lastOutcome, zones: this.zoneCenters.length, boards: this.layer.boardPanels().filter((b) => !b.smashed).length };
  }
  /** aim helper for automated verification: yaw from the ball to a world point */
  get target3(): V3 | null { return this.target; }
  rangeTargets(): { zones: { x: number; z: number; y: number }[]; boards: Panel[]; gates: Panel[] } {
    return { zones: this.zoneCenters, boards: this.layer.boardPanels().filter((b) => !b.smashed).map((b) => b.panel), gates: this.gatePanels };
  }
}

