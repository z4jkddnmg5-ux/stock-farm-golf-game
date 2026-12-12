// Stock Farm Mini-Camp: pure drill rules (scoring, streak multipliers, medals, wind shifts, progression,
// personal-best persistence). No DOM / Three.js here so every rule is unit-tested in tests/minicamp.test.ts.
export type DrillId = "pin" | "range" | "sand" | "putt";
export type Medal = "gold" | "silver" | "bronze" | null;
export const DRILL_IDS: DrillId[] = ["pin", "range", "sand", "putt"];
export const FT = 0.3048;
export const YD_M = 0.9144;

export interface MedalLine { bronze: number; silver: number; gold: number }
export interface DrillDef { id: DrillId; name: string; short: string; tag: string; blurb: string; where: string; medals: MedalLine }
export const DRILLS: Record<DrillId, DrillDef> = {
  pin: { id: "pin", name: "Pin Seeker", short: "Pin Seeker", tag: "Target Rings", where: "Holes 7 · 12 · 3 · 17 · 18",
    blurb: "Five escalating approach & par-3 shots into glowing rings around the real pins. Chain Inner rings for 2× and 3×.",
    medals: { bronze: 400, silver: 1100, gold: 2200 } },
  range: { id: "range", name: "Bitterroot Target Range", short: "Target Range", tag: "Long Drive", where: "Hole 18 tee · 50 ft drop",
    blurb: "Five drives off the 18th tee vista: thread brass gates, smash the floating target boards, bomb it into the tiered rings.",
    medals: { bronze: 1000, silver: 2500, gold: 4500 } },
  sand: { id: "sand", name: "Sand & Flop Gauntlet", short: "Sand Gauntlet", tag: "Up & Down", where: "Holes 3 · 4 · 11 · 17 · 7",
    blurb: "Five greenside bunkers with high lips and Stimp 11 pins. Stick it inside 5 ft, get up & down, or hole it from the sand.",
    medals: { bronze: 600, silver: 1500, gold: 2800 } },
  putt: { id: "putt", name: "Stimp 11 Clutch Putting", short: "Clutch Putting", tag: "Shot Clock", where: "18th green · lidar contours",
    blurb: "Rapid-fire putts on the real 18th green: 10 ft to 28 ft sliders against a 15 s clock, then sudden-death clutch putts.",
    medals: { bronze: 800, silver: 2000, gold: 4000 } },
};

export function medalFor(id: DrillId, score: number): Medal {
  const m = DRILLS[id].medals;
  return score >= m.gold ? "gold" : score >= m.silver ? "silver" : score >= m.bronze ? "bronze" : null;
}
export const MEDAL_RANK: Record<Exclude<Medal, null>, number> = { bronze: 1, silver: 2, gold: 3 };
export function betterMedal(a: Medal, b: Medal): Medal {
  const ra = a ? MEDAL_RANK[a] : 0, rb = b ? MEDAL_RANK[b] : 0;
  return ra >= rb ? a : b;
}

/** Deterministic PRNG (tests + reproducible wind). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DrillWind { mph: number; deg: number; x: number; z: number }
/** Montana wind that shifts between shots and builds as the drill escalates (shot 1: 2-5 mph ... shot 5: up to ~19 mph). */
export function windCap(shotIdx: number): number { return Math.min(20, 5 + shotIdx * 3.5); }
export function drillWind(rand: () => number, shotIdx: number): DrillWind {
  const cap = windCap(shotIdx), floor = Math.min(cap - 1, 2 + shotIdx * 1.5);
  const mph = Math.round(floor + rand() * (cap - floor));
  const deg = Math.round(rand() * 360) % 360;
  const r = (deg * Math.PI) / 180, s = mph * 0.44704;
  return { mph, deg, x: Math.sin(r) * s, z: -Math.cos(r) * s };
}

/** 1× / 2× (2 in a row) / 3× (3+ in a row). */
export function streakMult(streak: number): 1 | 2 | 3 { return streak >= 3 ? 3 : streak === 2 ? 2 : 1; }

export type PopKind = "gold" | "good" | "streak" | "miss" | "smash";
export interface Popup { text: string; kind: PopKind }
export interface ShotScore { points: number; base: number; mult: number; label: string; popups: Popup[] }

abstract class DrillRun {
  abstract readonly id: DrillId;
  total = 0;
  streak = 0;
  bestStreak = 0;
  readonly log: ShotScore[] = [];
  abstract get done(): boolean;
  abstract get shotLabel(): string;
  get medal(): Medal { return medalFor(this.id, this.total); }
  protected push(s: ShotScore, streakPopup = true): ShotScore {
    this.total += s.points; this.log.push(s);
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    if (streakPopup && s.mult > 1) s.popups.push({ text: s.mult + "× STREAK!", kind: "streak" });
    return s;
  }
}

// ---------------- 1. Pin Seeker ----------------
export interface Ring { name: string; r: number; pts: number }
/** radii in metres: Bullseye 5 ft, Inner 12 ft, Mid 20 ft, Outer 30 ft */
export const PIN_RINGS: Ring[] = [
  { name: "BULLSEYE", r: 5 * FT, pts: 500 },
  { name: "INNER", r: 12 * FT, pts: 300 },
  { name: "MID", r: 20 * FT, pts: 150 },
  { name: "OUTER", r: 30 * FT, pts: 60 },
];
export const ACE_PTS = 1000;
export const GREEN_PTS = 25;
export function pinRing(distM: number): Ring | null { return PIN_RINGS.find((r) => distM <= r.r) ?? null; }

export interface PinScenario { hole: number; kind: "tee" | "approach"; yards: number; title: string }
export const PIN_SCENARIOS: PinScenario[] = [
  { hole: 7, kind: "tee", yards: 130, title: "Hole 7 · uphill par 3" },
  { hole: 12, kind: "tee", yards: 145, title: "Hole 12 · downhill par 3, 33 ft drop" },
  { hole: 3, kind: "approach", yards: 125, title: "Hole 3 · approach on the 41 ft drop hole" },
  { hole: 17, kind: "tee", yards: 150, title: "Hole 17 · par 3 over the bunkers" },
  { hole: 18, kind: "approach", yards: 165, title: "Hole 18 · approach to the finale" },
];
export interface PinOutcome { distM: number; holed: boolean; onGreen: boolean }
export class PinSeekerRun extends DrillRun {
  readonly id = "pin" as const;
  idx = 0;
  get scenario(): PinScenario { return PIN_SCENARIOS[Math.min(this.idx, PIN_SCENARIOS.length - 1)]!; }
  get done(): boolean { return this.idx >= PIN_SCENARIOS.length; }
  get shotLabel(): string { return "Shot " + Math.min(this.idx + 1, PIN_SCENARIOS.length) + " / " + PIN_SCENARIOS.length; }
  record(o: PinOutcome): ShotScore {
    if (this.done) throw new Error("drill finished");
    this.idx++;
    const ring = o.holed ? null : pinRing(o.distM);
    let base = 0, label = "MISSED";
    const popups: Popup[] = [];
    if (o.holed) { base = ACE_PTS; label = "IN THE CUP!"; }
    else if (ring) { base = ring.pts; label = ring.name; }
    else if (o.onGreen) { base = GREEN_PTS; label = "ON THE GREEN"; }
    // the streak builds on Inner-ring (12 ft) or better
    const qualifies = o.holed || (ring !== null && ring.r <= PIN_RINGS[1]!.r);
    this.streak = qualifies ? this.streak + 1 : 0;
    const mult = qualifies ? streakMult(this.streak) : 1;
    const points = base * mult;
    popups.unshift({ text: (points ? "+" + points + " " : "") + label + (o.holed ? "" : ring ? "!" : ""), kind: o.holed || ring === PIN_RINGS[0] ? "gold" : base ? "good" : "miss" });
    return this.push({ points, base, mult, label, popups });
  }
}

// ---------------- 2. Bitterroot Target Range ----------------
export interface RangeZoneDef { yd: number; base: number; label: string }
export const RANGE_ZONES: RangeZoneDef[] = [
  { yd: 215, base: 100, label: "215" },
  { yd: 255, base: 200, label: "255" },
  { yd: 295, base: 350, label: "295" },
];
/** ring radius (m) and multiplier inside each zone */
export const RANGE_RINGS = [{ r: 6, k: 3, name: "BULLSEYE" }, { r: 12, k: 2, name: "INNER" }, { r: 20, k: 1, name: "ZONE" }];
export const GATE_PTS = 150;
export const BOARD_PTS = 400;
export const RANGE_BALLS = 5;
export function longDriveMult(carryYd: number): 1 | 1.5 | 2 { return carryYd >= 300 ? 2 : carryYd >= 275 ? 1.5 : 1; }
export interface XZ { x: number; z: number }
export interface V3l { x: number; y: number; z: number }
/** Best (highest-value) zone ring containing the landing point. */
export function rangeZoneHit(landing: XZ, centers: XZ[]): { zone: number; ring: number } | null {
  let best: { zone: number; ring: number; v: number } | null = null;
  centers.forEach((c, zi) => {
    const d = Math.hypot(landing.x - c.x, landing.z - c.z);
    const ri = RANGE_RINGS.findIndex((r) => d <= r.r);
    if (ri < 0) return;
    const v = RANGE_ZONES[zi]!.base * RANGE_RINGS[ri]!.k;
    if (!best || v > best.v) best = { zone: zi, ring: ri, v };
  });
  if (!best) return null;
  const b = best as { zone: number; ring: number };
  return { zone: b.zone, ring: b.ring };
}
/** A vertical rectangle (gate opening or target board) facing along yaw (same convention as physics aimDir). */
export interface Panel { x: number; y: number; z: number; yaw: number; halfW: number; halfH: number }
/** Time the flight path passes through the panel's rectangle, or -1. Path points carry t (seconds). */
export function crossPanel(path: (V3l & { t: number })[], p: Panel): number {
  const nx = Math.sin(p.yaw), nz = -Math.cos(p.yaw); // panel normal = aim direction
  const side = (q: V3l) => (q.x - p.x) * nx + (q.z - p.z) * nz;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    const sa = side(a), sb = side(b);
    if (sa > 0 || sb < 0 || sa === sb) continue; // must cross from behind (toward the tee) to in front
    const k = sa / (sa - sb);
    const x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k, z = a.z + (b.z - a.z) * k;
    const lat = (x - p.x) * -nz + (z - p.z) * nx; // offset along the panel's width
    if (Math.abs(lat) <= p.halfW && Math.abs(y - p.y) <= p.halfH) return a.t + (b.t - a.t) * k;
  }
  return -1;
}
export interface RangeOutcome { zoneHit: { zone: number; ring: number } | null; gates: number; boards: number; carryYd: number; penalty: boolean }
export class TargetRangeRun extends DrillRun {
  readonly id = "range" as const;
  ball = 0;
  longest = 0;
  boardsSmashed = 0;
  get done(): boolean { return this.ball >= RANGE_BALLS; }
  get shotLabel(): string { return "Ball " + Math.min(this.ball + 1, RANGE_BALLS) + " / " + RANGE_BALLS; }
  record(o: RangeOutcome): ShotScore {
    if (this.done) throw new Error("drill finished");
    this.ball++;
    const popups: Popup[] = [];
    if (o.penalty) { this.streak = 0; popups.push({ text: "OUT OF PLAY", kind: "miss" }); return this.push({ points: 0, base: 0, mult: 1, label: "OUT OF PLAY", popups }); }
    this.longest = Math.max(this.longest, o.carryYd);
    this.boardsSmashed += o.boards;
    let base = 0, label = "NO TARGET";
    if (o.zoneHit) {
      const z = RANGE_ZONES[o.zoneHit.zone]!, r = RANGE_RINGS[o.zoneHit.ring]!;
      base += z.base * r.k; label = z.label + " " + r.name;
      popups.push({ text: "+" + z.base * r.k + " " + z.label + " YD " + r.name, kind: r.k === 3 ? "gold" : "good" });
    }
    if (o.gates) { base += o.gates * GATE_PTS; popups.push({ text: "+" + o.gates * GATE_PTS + " GATE" + (o.gates > 1 ? "S" : ""), kind: "good" }); }
    if (o.boards) { base += o.boards * BOARD_PTS; popups.push({ text: "+" + o.boards * BOARD_PTS + " SMASH!", kind: "smash" }); }
    const ld = base > 0 ? longDriveMult(o.carryYd) : 1;
    if (ld > 1) popups.push({ text: ld + "× LONG DRIVE · " + Math.round(o.carryYd) + " YDS", kind: "streak" });
    this.streak = base > 0 ? this.streak + 1 : 0;
    if (!base) popups.push({ text: Math.round(o.carryYd) + " YDS · NO TARGET", kind: "miss" });
    return this.push({ points: Math.round(base * ld), base, mult: ld, label, popups }, false);
  }
}

// ---------------- 3. Sand & Flop Gauntlet ----------------
export interface SandScenario { hole: number; rank: number; title: string }
/** real greenside bunkers, escalating: nearest first, then longer / higher-lip / faster-green escapes */
export const SAND_SCENARIOS: SandScenario[] = [
  { hole: 3, rank: 0, title: "Hole 3 · greenside trap" },
  { hole: 4, rank: 1, title: "Hole 4 · short-side bunker" },
  { hole: 11, rank: 2, title: "Hole 11 · high-lip flop" },
  { hole: 17, rank: 3, title: "Hole 17 · long bunker shot" },
  { hole: 7, rank: 4, title: "Hole 7 · downhill to a Stimp 11 slider" },
];
export const SAND_PTS = { holeOut: 1000, inside5: 400, inside10: 250, green: 100, upDown: 250 };
export interface SandShot { holed: boolean; distM: number; onGreen: boolean }
export interface SandPutt { holed: boolean }
export class SandGauntletRun extends DrillRun {
  readonly id = "sand" as const;
  idx = 0;
  /** waiting for the up-and-down putt of the current scenario */
  awaitingPutt = false;
  saves = 0;
  get scenario(): SandScenario { return SAND_SCENARIOS[Math.min(this.idx, SAND_SCENARIOS.length - 1)]!; }
  get done(): boolean { return this.idx >= SAND_SCENARIOS.length; }
  get shotLabel(): string { return "Bunker " + Math.min(this.idx + 1, SAND_SCENARIOS.length) + " / " + SAND_SCENARIOS.length + (this.awaitingPutt ? " · putt" : ""); }
  /** The bunker shot. Returns the score; awaitingPutt says whether an up-and-down putt follows. */
  recordSand(o: SandShot): ShotScore {
    if (this.done || this.awaitingPutt) throw new Error("not expecting a sand shot");
    const popups: Popup[] = [];
    let base = 0, label = "STILL IN THE SAND";
    const save = o.holed || o.distM <= 10 * FT;
    if (o.holed) { base = SAND_PTS.holeOut; label = "HOLED FROM THE SAND!"; }
    else if (o.distM <= 5 * FT) { base = SAND_PTS.inside5; label = "STUCK IT · INSIDE 5 FT"; }
    else if (o.distM <= 10 * FT) { base = SAND_PTS.inside10; label = "INSIDE 10 FT"; }
    else if (o.onGreen) { base = SAND_PTS.green; label = "ON THE GREEN"; }
    this.streak = save ? this.streak + 1 : o.onGreen ? this.streak : 0;
    const mult = save ? streakMult(this.streak) : 1;
    const points = base * mult;
    popups.push({ text: (points ? "+" + points + " " : "") + label, kind: o.holed || o.distM <= 5 * FT ? "gold" : base ? "good" : "miss" });
    if (o.holed) { this.saves++; this.idx++; }
    else if (o.onGreen || o.distM <= 10 * FT) this.awaitingPutt = true;
    else this.idx++;
    return this.push({ points, base, mult, label, popups });
  }
  recordPutt(o: SandPutt): ShotScore {
    if (!this.awaitingPutt) throw new Error("no putt pending");
    this.awaitingPutt = false; this.idx++;
    if (!o.holed) { this.streak = 0; return this.push({ points: 0, base: 0, mult: 1, label: "MISSED THE SAVE", popups: [{ text: "MISSED THE SAVE", kind: "miss" }] }); }
    this.saves++;
    this.streak = Math.max(1, this.streak);
    const mult = streakMult(this.streak);
    const points = SAND_PTS.upDown * mult;
    return this.push({ points, base: SAND_PTS.upDown, mult, label: "UP & DOWN!", popups: [{ text: "+" + points + " UP & DOWN!", kind: "gold" }] });
  }
}

// ---------------- 4. Stimp 11 Clutch Putting ----------------
export const PUTT_LADDER_FT = [10, 14, 18, 22, 28];
export const CLUTCH_FT = [12, 16, 20, 24, 30];
export const SHOT_CLOCK_S = 15;
export const LAG_FT = 3;
export interface PuttSpec { ft: number; clutch: boolean; downhill: boolean; n: number }
export interface PuttOutcome { holed: boolean; leaveM: number; timeLeft: number; timedOut?: boolean }
export class ClutchPuttingRun extends DrillRun {
  readonly id = "putt" as const;
  idx = 0;
  made = 0;
  over = false;
  get inClutch(): boolean { return this.idx >= PUTT_LADDER_FT.length; }
  get done(): boolean { return this.over || this.idx >= PUTT_LADDER_FT.length + CLUTCH_FT.length; }
  get spec(): PuttSpec {
    const i = Math.min(this.idx, PUTT_LADDER_FT.length + CLUTCH_FT.length - 1);
    const clutch = i >= PUTT_LADDER_FT.length;
    const ft = clutch ? CLUTCH_FT[i - PUTT_LADDER_FT.length]! : PUTT_LADDER_FT[i]!;
    return { ft, clutch, downhill: ft >= 22 || (clutch && i % 2 === 0), n: i + 1 };
  }
  get shotLabel(): string { const s = this.spec; return s.clutch ? "Sudden Death · " + s.ft + " ft" : "Putt " + s.n + " / " + PUTT_LADDER_FT.length + " · " + s.ft + " ft"; }
  record(o: PuttOutcome): ShotScore {
    if (this.done) throw new Error("drill finished");
    const s = this.spec;
    this.idx++;
    if (o.holed && !o.timedOut) {
      this.made++;
      this.streak++;
      const mult = streakMult(this.streak);
      const base = (s.clutch ? 250 : 100) + 10 * s.ft;
      const time = Math.max(0, Math.round(o.timeLeft)) * 5;
      const points = base * mult + time;
      const popups: Popup[] = [{ text: "+" + points + (s.clutch ? " CLUTCH!" : " DRAINED IT!"), kind: s.clutch || s.ft >= 22 ? "gold" : "good" }];
      if (time) popups.push({ text: "+" + time + " SHOT CLOCK", kind: "good" });
      return this.push({ points, base, mult, label: s.clutch ? "CLUTCH" : "MADE", popups });
    }
    this.streak = 0;
    if (s.clutch) this.over = true;
    const lag = !o.timedOut && o.leaveM <= LAG_FT * FT;
    const label = o.timedOut ? "SHOT CLOCK!" : s.clutch ? "SUDDEN DEATH · MISSED" : lag ? "GOOD LAG" : "MISSED";
    const points = lag ? 25 : 0;
    return this.push({ points, base: points, mult: 1, label, popups: [{ text: (points ? "+" + points + " " : "") + label, kind: "miss" }] });
  }
}

export type AnyRun = PinSeekerRun | TargetRangeRun | SandGauntletRun | ClutchPuttingRun;
export function newRun(id: DrillId): AnyRun {
  return id === "pin" ? new PinSeekerRun() : id === "range" ? new TargetRangeRun() : id === "sand" ? new SandGauntletRun() : new ClutchPuttingRun();
}

// ---------------- personal bests & medal rack ----------------
export const STORE_KEY = "stockfarm.minicamp.v1";
export interface StoreLike { getItem(k: string): string | null; setItem(k: string, v: string): void }
export interface Best { score: number; medal: Medal; plays: number; at: string }
export type Rack = Partial<Record<DrillId, Best>>;
export function loadRack(s: StoreLike | null | undefined): Rack {
  if (!s) return {};
  try {
    const raw = s.getItem(STORE_KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as Rack;
    const out: Rack = {};
    for (const id of DRILL_IDS) {
      const b = v?.[id];
      if (b && typeof b.score === "number" && isFinite(b.score)) out[id] = { score: b.score, medal: medalFor(id, b.score), plays: Math.max(1, b.plays | 0), at: String(b.at ?? "") };
    }
    return out;
  } catch { return {}; }
}
export interface RecordResult { best: Best; isNewBest: boolean; medal: Medal; prevBest: number | null; rack: Rack }
export function recordResult(s: StoreLike | null | undefined, id: DrillId, score: number, now = new Date()): RecordResult {
  const rack = loadRack(s);
  const prev = rack[id];
  const medal = medalFor(id, score);
  const isNewBest = !prev || score > prev.score;
  const best: Best = isNewBest ? { score, medal, plays: (prev?.plays ?? 0) + 1, at: now.toISOString() } : { ...prev!, plays: prev!.plays + 1 };
  rack[id] = best;
  try { s?.setItem(STORE_KEY, JSON.stringify(rack)); } catch { /* storage full / private mode: keep playing */ }
  return { best, isNewBest, medal, prevBest: prev ? prev.score : null, rack };
}
export function medalCount(rack: Rack): { gold: number; silver: number; bronze: number } {
  const c = { gold: 0, silver: 0, bronze: 0 };
  for (const id of DRILL_IDS) { const m = rack[id]?.medal; if (m) c[m]++; }
  return c;
}
