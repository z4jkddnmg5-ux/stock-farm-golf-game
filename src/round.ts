// 18-hole round state: per-hole scorecard (Out / In / Total), 3 mulligans per nine, restart hole / Front 9 / Back 9 / full 18.
import type { HoleStats } from "./scoring";

export const MULLIGANS_PER_NINE = 3;
/** kept for older callers: a nine's allowance */
export const MULLIGANS_PER_ROUND = MULLIGANS_PER_NINE;
export const FRONT9 = 9;
export const HOLES = 18;
export type Nine = 0 | 1; // 0 = Front 9 (Holes 1-9), 1 = Back 9 (Holes 10-18)
export const nineOf = (hole: number): Nine => (hole <= FRONT9 ? 0 : 1);
export const NINE_NAME = ["Front 9", "Back 9"] as const;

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
  /** mulligans left on each nine (3 + 3) */
  readonly mull: [number, number] = [MULLIGANS_PER_NINE, MULLIGANS_PER_NINE];
  mulligansUsed = 0;
  /** set when the round is one nine only (Start Back 9 from the menu): the card then ends after that nine. null = the full 18. */
  nineOnly: Nine | null = null;
  /** id under which this round's result sits in the best-rounds list (kept across a hole re-do, new on every fresh round) */
  resultId: string | null = null;
  private cards: (HoleStats | null)[];
  private snap: ShotSnapshot | null = null;

  constructor(pars: number[]) {
    if (pars.length !== HOLES) throw new Error("an 18-hole round needs 18 pars");
    this.pars = pars.slice();
    this.cards = new Array<HoleStats | null>(HOLES).fill(null);
  }

  /** mulligans spent on the nine(s) this round covers (a refilled nine counts from zero again) */
  mulligansInRound(): number {
    const nines: Nine[] = this.nineOnly === null ? [0, 1] : [this.nineOnly];
    return nines.reduce<number>((a, n) => a + MULLIGANS_PER_NINE - this.mull[n], 0);
  }
  /** mulligans left on the nine being played */
  get mulligans(): number { return this.mull[nineOf(this.current)]; }
  get nine(): Nine { return nineOf(this.current); }

  /** Call right before every swing / putt. */
  snapshot(s: ShotSnapshot): void { this.snap = clone(s); }
  /** A mulligan needs one left on this nine and a shot already taken on this hole (since the last restore). */
  canMulligan(): boolean { return this.mulligans > 0 && this.snap !== null; }
  /** Spend one of this nine's mulligans; returns the pre-shot state to restore, or null when none is available. */
  mulligan(): ShotSnapshot | null {
    if (!this.canMulligan()) return null;
    const s = this.snap!;
    this.snap = null;
    this.mull[this.nine]--; this.mulligansUsed++;
    return clone(s);
  }

  startHole(n: number): void {
    if (n < 1 || n > HOLES) throw new Error("hole out of range: " + n);
    this.current = n; this.snap = null;
  }
  /** Back to stroke 1 on this hole's tee; every other hole and remaining mulligans are kept. */
  restartHole(): void { this.cards[this.current - 1] = null; this.snap = null; }
  /** "Start Back 9": a nine-hole round, as long as the other nine has not been played. Anything else stays a normal 18. */
  beginNine(n: Nine): void {
    const other = this.cards.slice((1 - n) * FRONT9, (2 - n) * FRONT9);
    this.nineOnly = other.every((c) => c === null) ? n : null;
    this.resultId = null;
  }
  /** the holes this round covers */
  scope(): number[] {
    const n = this.nineOnly;
    return Array.from({ length: n === null ? HOLES : FRONT9 }, (_, i) => (n === null ? 0 : n * FRONT9) + i + 1);
  }
  /** Fresh nine: clears that nine's holes, gives it 3/3 mulligans again and returns its first hole (1 or 10). The other nine is kept. */
  restartNine(n: Nine): number {
    for (let i = n * FRONT9; i < (n + 1) * FRONT9; i++) this.cards[i] = null;
    this.mull[n] = MULLIGANS_PER_NINE;
    this.current = n * FRONT9 + 1; this.snap = null;
    if (this.nineOnly !== null && this.nineOnly !== n) this.nineOnly = null;
    if (this.nineOnly === n) this.resultId = null;
    return this.current;
  }
  /** Fresh 18 from Hole 1 with 3/3 mulligans on each nine. */
  restartRound(): void {
    this.cards.fill(null); this.current = 1; this.snap = null;
    this.mull[0] = this.mull[1] = MULLIGANS_PER_NINE; this.mulligansUsed = 0;
    this.nineOnly = null; this.resultId = null;
  }
  recordHole(stats: HoleStats): void {
    this.cards[this.current - 1] = clone(stats); this.snap = null;
    if (this.nineOnly !== null && nineOf(this.current) !== this.nineOnly) this.nineOnly = null; // a hole from the other nine makes it a full-18 round
  }
  card(n: number): HoleStats | null { return this.cards[n - 1] ?? null; }
  nextHole(): number | null {
    const last = this.nineOnly === 0 ? FRONT9 : HOLES;
    return this.current < last ? this.current + 1 : null;
  }
  /** all 18 holes are on the card */
  isComplete(): boolean { return this.cards.every((c) => c !== null); }
  /** every hole of this round (the 18, or the one nine chosen with Start Back 9) is on the card */
  isFinished(): boolean { return this.scope().every((h) => this.cards[h - 1] !== null); }
  nineComplete(n: Nine): boolean { return this.cards.slice(n * FRONT9, (n + 1) * FRONT9).every((c) => c !== null); }

  rows(): CardRow[] {
    return this.pars.map((par, i) => {
      const c = this.cards[i];
      return { hole: i + 1, par, strokes: c ? c.strokes : null, toPar: c ? c.strokes - par : null, putts: c ? c.putts : null,
        fairwayHit: c && par > 3 ? !!c.fairwayHit : null, gir: c ? c.gir : null, penalties: c ? c.penalties : null };
    });
  }
  /** Totals for the full 18, or for one nine (0 = Out / Front 9, 1 = In / Back 9). */
  totals(nine?: Nine): CardTotals {
    const rows = this.rows().filter((r) => nine === undefined || nineOf(r.hole) === nine);
    const t: CardTotals = { par: rows.reduce((a, r) => a + r.par, 0), parPlayed: 0, strokes: 0, toPar: 0, played: 0, putts: 0, fairways: 0, fairwayHoles: 0, gir: 0, penalties: 0 };
    for (const r of rows) {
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
