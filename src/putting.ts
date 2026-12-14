// Putting rules: break-read preview (dotted line), putt meter in feet, slope readout, difficulty setting. Pure functions (no DOM / Three.js).
// The preview runs the game's own roll (physics.ts) on the real lidar green, so it is exactly the path the ball takes at that pace.
import type { V3 } from "./course";
import { GREEN_STIMP, G, PUTT_MAX, SURF, simulateShot, yawTo, type CourseLike } from "./physics";

export const FT = 0.3048;

// ---------------- break-read length (difficulty setting) ----------------
export type PreviewMode = "full" | "partial" | "off";
export const PREVIEW_MODES: PreviewMode[] = ["full", "partial", "off"];
export const PREVIEW_LABEL: Record<PreviewMode, string> = { full: "Full", partial: "Partial", off: "Off" };
/** share of the roll the dotted line shows ("Partial": the first 65 % so the last part of the break is still yours to read) */
export const PREVIEW_FRACTION: Record<PreviewMode, number> = { full: 1, partial: 0.65, off: 0 };
export const PREVIEW_KEY = "sf-putt-preview";
export const PREVIEW_DEFAULT: PreviewMode = "partial";

type Store = Pick<Storage, "getItem" | "setItem">;
function store(): Store | null { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } }
export function isPreviewMode(x: unknown): x is PreviewMode { return x === "full" || x === "partial" || x === "off"; }
export function loadPreviewMode(s: Store | null = store()): PreviewMode {
  try { const v = s?.getItem(PREVIEW_KEY); return isPreviewMode(v) ? v : PREVIEW_DEFAULT; } catch { return PREVIEW_DEFAULT; }
}
export function savePreviewMode(m: PreviewMode, s: Store | null = store()): void { try { s?.setItem(PREVIEW_KEY, m); } catch { /* private mode: the choice just lasts for the session */ } }
export function nextPreviewMode(m: PreviewMode): PreviewMode { return PREVIEW_MODES[(PREVIEW_MODES.indexOf(m) + 1) % PREVIEW_MODES.length]!; }

// ---------------- pace <-> feet ----------------
const MU = SURF.green.mu;
/** flat-green roll (m) of a putt struck at this power (power is a fraction of PUTT_MAX ball speed) */
export function flatRollM(power: number): number { const v = PUTT_MAX * power; return (v * v) / (2 * MU * G); }
/** power that rolls a given distance (m) on a flat green */
export function powerForFlatM(m: number): number { return Math.sqrt(2 * MU * G * Math.max(0, m)) / PUTT_MAX; }
export const flatRollFt = (power: number): number => flatRollM(power) / FT;

/** Full-scale of the putt meter (ft of flat roll), set per putt so the pace the caddie wants sits ~60 % up the bar: short putts get a fine scale
 *  (a 5 ft putt: 10 ft, so 1 ft is 10 % of the bar; a 15 ft putt: 25 ft), long lag putts up to 100 ft. Steps of 5 ft so the same putt always gets the same bar. */
export function meterScaleFt(recommendedPower: number): number {
  const need = flatRollFt(recommendedPower) * 1.6;
  return Math.max(10, Math.min(100, Math.ceil(need / 5) * 5));
}
/** meter value 0..1 -> putter power */
export function powerAtMeter(value: number, scaleFt: number): number { return powerForFlatM(Math.max(0, Math.min(1, value)) * scaleFt * FT); }
/** putter power -> meter value 0..1 */
export function meterAtPower(power: number, scaleFt: number): number { return Math.max(0, Math.min(1, flatRollFt(power) / scaleFt)); }

// ---------------- slope readout ----------------
export interface SlopeRead {
  /** % rise along the ball -> cup line (+ uphill) */
  alongPct: number;
  /** % side slope across the line (+ the ball falls to the right of the line, - to the left) */
  crossPct: number;
  along: "uphill" | "downhill" | "flat";
  cross: "left" | "right" | "none";
}
type SlopeCourse = Pick<CourseLike, "heightAt" | "normalAt">;
export function slopeRead(c: SlopeCourse, ball: V3, cup: V3): SlopeRead {
  const dx = cup.x - ball.x, dz = cup.z - ball.z, L = Math.hypot(dx, dz) || 1;
  const fx = dx / L, fz = dz / L, rx = -fz, rz = fx; // right of the line of play (looking from the ball to the cup)
  const alongPct = ((c.heightAt(cup.x, cup.z) - c.heightAt(ball.x, ball.z)) / L) * 100;
  let cross = 0; const N = 12;
  for (let i = 0; i <= N; i++) {
    const x = ball.x + dx * (i / N), z = ball.z + dz * (i / N), n = c.normalAt(x, z);
    cross += (n.x * rx + n.z * rz) / Math.max(0.3, n.y); // the surface normal leans toward the downhill side: + = the ground falls to the right
  }
  const crossPct = (cross / (N + 1)) * 100;
  return {
    alongPct, crossPct,
    along: Math.abs(alongPct) < 0.4 ? "flat" : alongPct > 0 ? "uphill" : "downhill",
    cross: Math.abs(crossPct) < 0.4 ? "none" : crossPct > 0 ? "right" : "left",
  };
}
/** "2.1% ↗ uphill" / "1.4% ← falls left" */
export function slopeText(s: SlopeRead): { along: string; cross: string } {
  const a = s.along === "flat" ? "Flat" : Math.abs(s.alongPct).toFixed(1) + "% " + (s.along === "uphill" ? "↗ uphill" : "↘ downhill");
  const c = s.cross === "none" ? "no side slope" : Math.abs(s.crossPct).toFixed(1) + "% " + (s.cross === "left" ? "← falls left" : "→ falls right");
  return { along: a, cross: c };
}

// ---------------- the dotted break read ----------------
export interface PuttPreview {
  /** dot positions on the green surface, ball -> as far as the setting shows */
  dots: V3[];
  /** length of the roll (m, along the ground) and of the part shown */
  rollM: number; shownM: number;
  holed: boolean;
  /** the roll itself (for tests / the HUD) */
  path: { t: number; x: number; y: number; z: number }[];
}
export const DOT_SPACING = 0.3;
export const DOT_START = 0.3; // first dot clears the ball and the putter head
const calm = { x: 0, z: 0 };
export function puttPreview(c: CourseLike, ball: V3, yaw: number, power: number, mode: PreviewMode): PuttPreview {
  const r = simulateShot(c, ball, { club: "P", power, accuracy: 0, yaw, wind: calm, lie: "green" }, { noTrees: true, maxTime: 20 });
  const cupT = r.events.find((e) => e.type === "cup")?.t ?? Infinity;
  const pts = r.path.filter((q) => q.t <= cupT);
  // arc length along the ground
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z));
  const rollM = cum[cum.length - 1] ?? 0;
  const shownM = rollM * PREVIEW_FRACTION[mode];
  const dots: V3[] = [];
  if (mode !== "off") {
    let j = 1;
    for (let s = DOT_START; s <= shownM + 1e-6 && dots.length < 150; s += DOT_SPACING) {
      while (j < pts.length - 1 && cum[j]! < s) j++;
      const a = pts[j - 1]!, b = pts[j]!, k = (s - cum[j - 1]!) / Math.max(1e-6, cum[j]! - cum[j - 1]!);
      const x = a.x + (b.x - a.x) * k, z = a.z + (b.z - a.z) * k;
      dots.push({ x, y: c.heightAt(x, z), z });
    }
  }
  return { dots, rollM, shownM, holed: r.holed, path: r.path };
}

/** Stimpmeter test (USGA): ball released at 1.83 m/s, rolled both ways over the same spot and averaged so the slope cancels. Returns feet. */
export function stimpAt(c: CourseLike, x: number, z: number, yaw = 0): number {
  const roll = (y: number) => {
    const start = { x, y: c.heightAt(x, z), z };
    const r = simulateShot(c, start, { club: "P", power: 1.83 / PUTT_MAX, accuracy: 0, yaw: y, wind: calm, lie: "green" }, { noCup: true, noTrees: true });
    return r.total / FT;
  };
  return (roll(yaw) + roll(yaw + Math.PI)) / 2;
}
export { yawTo, GREEN_STIMP };
