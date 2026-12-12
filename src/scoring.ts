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
