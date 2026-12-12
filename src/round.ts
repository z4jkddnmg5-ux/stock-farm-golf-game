// Front 9 round state: per-hole scorecard, 3 mulligans per round, restart hole / restart round.
import type { HoleStats } from "./scoring";

export const MULLIGANS_PER_ROUND = 3;
export const FRONT9 = 9;

/** Everything needed to put the player back exactly where they were before a shot. */
export interface ShotSnapshot {
  ball: { x: number; y: number; z: number };
  strokes: number;
  lie: string;
  stats: HoleStats;
  onGreenYet: boolean;
  yaw: number;
  clubId: string;
}

export interface CardRow { hole: number; par: number; strokes: number | null; toPar: number | null; putts: number | null; fairwayHit: boolean | null; gir: boolean | null; penalties: number | null }
export interface CardTotals { par: number; parPlayed: number; strokes: number; toPar: number; played: number; putts: number; fairways: number; fairwayHoles: number; gir: number; penalties: number }

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class Round {
  readonly pars: number[];
  current = 1;
  mulligans = MULLIGANS_PER_ROUND;
  mulligansUsed = 0;
  private cards: (HoleStats | null)[];
  private snap: ShotSnapshot | null = null;

  constructor(pars: number[]) {
    if (pars.length !== FRONT9) throw new Error("a Front 9 round needs 9 pars");
    this.pars = pars.slice();
    this.cards = new Array<HoleStats | null>(FRONT9).fill(null);
  }

  /** Call right before every swing / putt. */
  snapshot(s: ShotSnapshot): void { this.snap = clone(s); }
  /** A mulligan needs one left and a shot already taken on this hole (since the last restore). */
  canMulligan(): boolean { return this.mulligans > 0 && this.snap !== null; }
  /** Spend one mulligan; returns the pre-shot state to restore, or null when none is available. */
  mulligan(): ShotSnapshot | null {
    if (!this.canMulligan()) return null;
    const s = this.snap!;
    this.snap = null;
    this.mulligans--; this.mulligansUsed++;
    return clone(s);
  }

  startHole(n: number): void {
    if (n < 1 || n > FRONT9) throw new Error("hole out of range: " + n);
    this.current = n; this.snap = null;
  }
  /** Back to stroke 1 on this hole's tee; earlier holes and remaining mulligans are kept. */
  restartHole(): void { this.cards[this.current - 1] = null; this.snap = null; }
  /** Fresh Front 9 from Hole 1 with 3/3 mulligans. */
  restartRound(): void {
    this.cards.fill(null); this.current = 1; this.snap = null;
    this.mulligans = MULLIGANS_PER_ROUND; this.mulligansUsed = 0;
  }
  recordHole(stats: HoleStats): void { this.cards[this.current - 1] = clone(stats); this.snap = null; }
  card(n: number): HoleStats | null { return this.cards[n - 1] ?? null; }
  nextHole(): number | null { return this.current < FRONT9 ? this.current + 1 : null; }
  isComplete(): boolean { return this.cards.every((c) => c !== null); }

  rows(): CardRow[] {
    return this.pars.map((par, i) => {
      const c = this.cards[i];
      return { hole: i + 1, par, strokes: c ? c.strokes : null, toPar: c ? c.strokes - par : null, putts: c ? c.putts : null,
        fairwayHit: c && par > 3 ? !!c.fairwayHit : null, gir: c ? c.gir : null, penalties: c ? c.penalties : null };
    });
  }
  totals(): CardTotals {
    const t: CardTotals = { par: this.pars.reduce((a, b) => a + b, 0), parPlayed: 0, strokes: 0, toPar: 0, played: 0, putts: 0, fairways: 0, fairwayHoles: 0, gir: 0, penalties: 0 };
    for (const r of this.rows()) {
      if (r.strokes === null) continue;
      t.played++; t.parPlayed += r.par; t.strokes += r.strokes; t.putts += r.putts ?? 0; t.penalties += r.penalties ?? 0;
      if (r.par > 3) { t.fairwayHoles++; if (r.fairwayHit) t.fairways++; }
      if (r.gir) t.gir++;
    }
    t.toPar = t.strokes - t.parPlayed;
    return t;
  }
}

export function fmtToPar(d: number): string { return d === 0 ? "E" : d > 0 ? "+" + d : String(d); }
