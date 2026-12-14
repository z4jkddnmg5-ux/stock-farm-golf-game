export function scoreName(strokes: number, par: number): string {
  if (strokes === 1) return "Hole in One";
  const d = strokes - par;
  const names: Record<number, string> = { [-3]: "Albatross", [-2]: "Eagle", [-1]: "Birdie", 0: "Par", 1: "Bogey", 2: "Double Bogey", 3: "Triple Bogey" };
  if (d < -3) return "Condor";
  return names[d] ?? "+" + d;
}
export function scoreToPar(strokes: number, par: number): string {
  const d = strokes - par;
  return d === 0 ? "E" : d > 0 ? "+" + d : String(d);
}
export function celebrates(strokes: number, par: number): "big" | "good" | "none" {
  const d = strokes - par;
  return d <= -1 ? "big" : d === 0 ? "good" : "none";
}
export interface HoleStats { strokes: number; putts: number; penalties: number; fairwayHit: boolean | null; gir: boolean; longestDriveYd: number }
export function newStats(): HoleStats { return { strokes: 0, putts: 0, penalties: 0, fairwayHit: null, gir: false, longestDriveYd: 0 }; }
/** Green in regulation: on the green with (par - 2) or fewer strokes taken. */
export function isGir(strokesWhenOnGreen: number, par: number): boolean { return strokesWhenOnGreen <= par - 2; }

/** A stroke counts as a putt when it is played from the green (any club), or with the putter from the fringe. */
export function isPutt(lie: string, club: string): boolean { return lie === "green" || (club === "P" && lie === "fringe"); }

/**
 * Fairway in regulation, judged on the first tee shot of a par 4 / 5: it must finish on the fairway (or run all the way onto the green),
 * with no water / OB penalty. Par 3s have no fairway stat (null).
 */
export function fairwayResult(par: number, surface: string, penalty: "water" | "ob" | null): boolean | null {
  if (par <= 3) return null;
  return !penalty && (surface === "fairway" || surface === "green");
}

export interface ShotOutcome {
  par: number;
  /** strokes on the hole after this shot, penalty stroke included */
  strokes: number;
  /** the stroke just played was the first of the hole (the tee shot) */
  wasTee: boolean;
  penalty: "water" | "ob" | null;
  /** where the ball finished (the lie it will be played from; for OB the spot it is replayed from) */
  surface: string;
  holed: boolean;
  club: string;
  /** how far the shot travelled, yards */
  yards: number;
  /** the ball had already reached the green earlier on this hole */
  onGreenYet: boolean;
}
/**
 * Fold one finished shot into the hole's stats (fairway, longest drive, green in regulation) and return the new "has been on the green" flag.
 * Holing out counts as reaching the green: a hole-out in (par - 2) or fewer strokes is a GIR, a chip-in for birdie from off the green is not.
 */
export function settleShot(stats: HoleStats, o: ShotOutcome): boolean {
  stats.strokes = o.strokes;
  if (o.wasTee) {
    stats.fairwayHit = fairwayResult(o.par, o.surface, o.penalty);
    if (!o.penalty && (o.club === "D" || o.club === "3W")) stats.longestDriveYd = Math.max(stats.longestDriveYd, Math.round(o.yards));
  }
  let on = o.onGreenYet;
  if (!on && (o.surface === "green" || o.holed)) { on = true; stats.gir = isGir(o.strokes, o.par); }
  if (o.holed && o.par <= 3) stats.fairwayHit = null;
  return on;
}
