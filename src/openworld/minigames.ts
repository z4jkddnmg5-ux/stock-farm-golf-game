// Property amenity mini-games (pure rules, unit-tested): driving-range ball flight + target scoring,
// and the tennis serve / rally game on the two hard courts.
import { CLUBS, YD, type ClubId } from "../physics";
import { DEG, headingVec, type EN } from "./data";

// ---------------- driving range ----------------
export interface RangeTarget { name: string; kind: "green" | "bunker"; c: EN; r: number }
export interface RangeShot { club: ClubId; carryYd: number; totalYd: number; offlineM: number; landing: EN; rest: EN; apex: number; flight: number; target: RangeTarget | null; targetDistM: number; label: string; path: { e: number; n: number; h: number; t: number }[] }
export const RANGE_CLUBS: ClubId[] = ["D", "3W", "5i", "7i", "9i", "PW", "SW"];
/** power 0..1, accuracy -1..1 (0 = pure); bearing = shooting direction (deg true) */
export function hitRangeBall(club: ClubId, power: number, accuracy: number, origin: EN, bearing: number, targets: RangeTarget[], wind = 0): RangeShot {
  const c = CLUBS.find((k) => k.id === club) ?? CLUBS[0]!;
  const p = Math.max(0.1, Math.min(1.05, power));
  const strike = 1 - Math.min(0.35, Math.abs(accuracy) * 0.3);
  const carryM = c.carryYd * YD * Math.pow(p, 1.1) * strike + wind;
  const spray = accuracy * (4 + c.carryYd / 30); // deg; + = right (push / slice)
  const dir = bearing + spray * 0.6;
  const [fe, fn] = headingVec(dir);
  const landing: EN = [origin[0] + fe * carryM, origin[1] + fn * carryM];
  const roll = carryM * (0.12 - c.launchDeg * 0.003) * (club === "D" || club === "3W" ? 1.3 : 0.7);
  const curl = headingVec(dir + spray * 0.4);
  const rest: EN = [landing[0] + curl[0] * Math.max(0, roll), landing[1] + curl[1] * Math.max(0, roll)];
  const apex = Math.max(8, carryM * Math.tan(c.launchDeg * DEG * 1.55) * 0.5);
  const flight = 1.2 + carryM / 45;
  const [be, bn] = headingVec(bearing);
  const offlineM = (landing[0] - origin[0]) * bn - (landing[1] - origin[1]) * be; // + = right of the line
  let target: RangeTarget | null = null, td = Infinity;
  for (const t of targets) { const d = Math.hypot(landing[0] - t.c[0], landing[1] - t.c[1]); if (d < td) { td = d; target = t; } }
  const hit = target && td <= target.r;
  const label = hit ? (target!.kind === "green" ? "On the target green" : "In the white target bunker") + " · " + target!.name
    : target && td <= target.r * 2.2 ? "Near " + target.name + " · " + Math.round(td / YD) + " yds away" : Math.abs(offlineM) > 25 ? (offlineM > 0 ? "Pushed right" : "Pulled left") : "Down the middle";
  const path: RangeShot["path"] = [];
  for (let i = 0; i <= 24; i++) {
    const u = i / 24;
    path.push({ e: origin[0] + (landing[0] - origin[0]) * u, n: origin[1] + (landing[1] - origin[1]) * u, h: 4 * apex * u * (1 - u), t: u * flight });
  }
  return { club, carryYd: Math.round(carryM / YD), totalYd: Math.round((carryM + Math.max(0, roll)) / YD), offlineM, landing, rest, apex, flight, target: hit ? target : null, targetDistM: td, label, path };
}

// ---------------- tennis ----------------
export const TENNIS_POINTS = ["0", "15", "30", "40"];
export class TennisScore {
  you = 0; cpu = 0; gamesYou = 0; gamesCpu = 0; setOver = false;
  constructor(readonly gamesToWin = 3) {}
  point(youWon: boolean): void {
    if (this.setOver) return;
    if (youWon) this.you++; else this.cpu++;
    const a = this.you, b = this.cpu;
    if ((a >= 4 || b >= 4) && Math.abs(a - b) >= 2) {
      if (a > b) this.gamesYou++; else this.gamesCpu++;
      this.you = 0; this.cpu = 0;
      if (this.gamesYou >= this.gamesToWin || this.gamesCpu >= this.gamesToWin) this.setOver = true;
    }
  }
  label(): string {
    const a = this.you, b = this.cpu;
    if (a >= 3 && b >= 3) return a === b ? "Deuce" : a > b ? "Advantage You" : "Advantage the Pro";
    return TENNIS_POINTS[a] + " – " + TENNIS_POINTS[b];
  }
}
export type TennisPhase = "serve" | "toss" | "incoming" | "outgoing" | "point";
export type SwingGrade = "perfect" | "good" | "late" | "early" | "miss";
/** one rally: the ball shuttles between the player's baseline (s = 0) and the pro's (s = 1); hit as it arrives */
export class TennisRally {
  phase: TennisPhase = "serve";
  t = 0; dur = 1.25; s = 0; lateral = 0; targetLateral = 0; shots = 0;
  lastGrade: SwingGrade | null = null; message = "Tap SWING to toss · tap again at the top to serve";
  readonly score: TennisScore;
  private pointT = 0;
  constructor(private rand: () => number = Math.random, gamesToWin = 3) { this.score = new TennisScore(gamesToWin); }
  /** player input */
  swing(): SwingGrade | null {
    if (this.phase === "serve") { this.phase = "toss"; this.t = 0; this.message = "Swing at the top of the toss"; return null; }
    if (this.phase === "toss") {
      const off = Math.abs(this.t - 0.55); // apex of the toss
      const g: SwingGrade = off < 0.08 ? "perfect" : off < 0.2 ? "good" : "miss";
      this.lastGrade = g;
      if (g === "miss") return this.fault(g);
      if (g === "perfect" && this.rand() < 0.3) return this.endPoint(true, "Ace!", g);
      this.send(g); return g;
    }
    if (this.phase === "incoming") {
      const left = this.dur - this.t; // seconds until the ball reaches the player
      const g: SwingGrade = Math.abs(left) < 0.07 ? "perfect" : Math.abs(left) < 0.2 ? "good" : left > 0 ? "early" : "late";
      this.lastGrade = g;
      if (g === "early" && left > 0.35) return g; // swung too soon: still time to swing again
      if (g === "early" || g === "late") { if (this.rand() < 0.5) return this.endPoint(false, g === "late" ? "Late · into the net" : "Early · long", g); }
      this.send(g); return g;
    }
    return null;
  }
  private faults = 0;
  private fault(g: SwingGrade): SwingGrade {
    this.faults++;
    if (this.faults >= 2) { this.faults = 0; this.endPoint(false, "Double fault", g); return g; }
    this.phase = "serve"; this.message = "Fault · second serve"; return g;
  }
  private send(g: SwingGrade): void {
    this.faults = 0; this.shots++;
    this.phase = "outgoing"; this.t = 0; this.s = 0;
    this.dur = Math.max(0.75, 1.3 - this.shots * 0.035) * (g === "perfect" ? 0.82 : 1);
    this.targetLateral = (this.rand() - 0.5) * 7;
    this.message = g === "perfect" ? "Pure! Winner pressure" : "Good hit";
    this.quality = g === "perfect" ? 0.45 : g === "good" ? 0.2 : 0.08;
  }
  private quality = 0;
  private endPoint(youWon: boolean, msg: string, g: SwingGrade): SwingGrade {
    this.score.point(youWon);
    this.phase = "point"; this.pointT = 1.6; this.message = msg + " · " + (this.score.setOver ? (this.score.gamesYou > this.score.gamesCpu ? "Set to you!" : "Set to the Pro") : this.score.label());
    return g;
  }
  update(dt: number): void {
    this.t += dt;
    if (this.phase === "toss" && this.t > 1.0) { this.fault("miss"); return; }
    if (this.phase === "outgoing") {
      this.s = Math.min(1, this.t / this.dur);
      this.lateral += (this.targetLateral - this.lateral) * Math.min(1, dt * 3);
      if (this.t >= this.dur) {
        // the pro (AI) returns: harder the better the player's shot and the longer the rally
        const miss = this.quality + this.shots * 0.025;
        if (this.rand() < miss) { this.endPoint(true, this.quality > 0.3 ? "Winner!" : "The pro nets it", this.lastGrade ?? "good"); return; }
        this.phase = "incoming"; this.t = 0; this.dur = Math.max(0.8, 1.35 - this.shots * 0.04); this.targetLateral = (this.rand() - 0.5) * 6;
        this.message = "Swing as it reaches you";
      }
    } else if (this.phase === "incoming") {
      this.s = 1 - Math.min(1, this.t / this.dur);
      this.lateral += (this.targetLateral - this.lateral) * Math.min(1, dt * 3);
      if (this.t > this.dur + 0.3) this.endPoint(false, "Missed it", "miss");
    } else if (this.phase === "point") {
      this.pointT -= dt;
      if (this.pointT <= 0 && !this.score.setOver) { this.phase = "serve"; this.s = 0; this.lateral = 0; this.shots = 0; this.message = "Tap SWING to toss · " + this.score.label(); }
    }
  }
}
