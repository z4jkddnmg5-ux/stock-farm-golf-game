// Instant replay: the rules and bookkeeping that do not need WebGL (so they are unit-tested): preferences, what counts as a great shot, the slow-mo
// clock, the recorded shot, and the guard that proves a replay leaves the game exactly as it found it.
import type { ShotResult } from "./physics";

export interface ReplayPrefs { auto: boolean; slowmo: boolean }
export const KEY_AUTO = "sf-replay-auto";
export const KEY_SLOWMO = "sf-replay-slowmo";
export const DEFAULT_PREFS: ReplayPrefs = { auto: true, slowmo: false };

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void }
function defaultStorage(): StorageLike | null { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } }
const asBool = (v: string | null, d: boolean) => (v === "1" || v === "true" ? true : v === "0" || v === "false" ? false : d);
export function loadReplayPrefs(st: StorageLike | null = defaultStorage()): ReplayPrefs {
  if (!st) return { ...DEFAULT_PREFS };
  try { return { auto: asBool(st.getItem(KEY_AUTO), DEFAULT_PREFS.auto), slowmo: asBool(st.getItem(KEY_SLOWMO), DEFAULT_PREFS.slowmo) }; } catch { return { ...DEFAULT_PREFS }; }
}
export function saveReplayPrefs(p: ReplayPrefs, st: StorageLike | null = defaultStorage()): void {
  if (!st) return;
  try { st.setItem(KEY_AUTO, p.auto ? "1" : "0"); st.setItem(KEY_SLOWMO, p.slowmo ? "1" : "0"); } catch { /* private mode: the toggle still works for the session */ }
}

export const THREE_FT = 0.9144;
export const HUNDRED_YD = 91.44;
export interface GreatShotInput {
  club: string;          // putts never replay
  holed: boolean;
  inRound: boolean;      // the 3 ft rule is about the real pin, so only on the course
  penalty: boolean;
  startToPinM: number;   // distance from where the shot was hit to the pin
  endToPinM: number;     // distance from where it came to rest to the pin
}
/** Holed full shots (which covers every eagle, albatross and hole in one) and approaches that finish within 3 ft from more than 100 yds. */
export function isGreatShot(i: GreatShotInput): boolean {
  if (i.club === "P" || i.penalty) return false;
  if (i.holed) return true;
  return i.inRound && i.startToPinM > HUNDRED_YD && i.endToPinM <= THREE_FT;
}

/** Slow-motion factor around impact, as a function of seconds relative to impact (sim time): 1 -> 0.2 just before the club arrives, held through
 *  the strike and the first moments of flight, then eased back to 1. */
export function slowmoScale(tRel: number, on: boolean): number {
  if (!on) return 1;
  const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const k = sm(-0.55, -0.2, tRel) * (1 - sm(0.5, 1.2, tRel));
  return 1 - 0.8 * k;
}
export class ReplayClock {
  g = 0; // sim seconds since the replay began
  constructor(public impactAt: number, public slowmo: boolean) {}
  /** real dt in, scaled dt out */
  step(dt: number): number { const d = dt * slowmoScale(this.g - this.impactAt, this.slowmo); this.g += d; return d; }
}

export interface V3 { x: number; y: number; z: number }
/** Everything needed to replay one full shot; captured when the ball comes to rest, never mutated afterwards. */
export interface ShotRecord {
  hole: number; gameMode: string; club: string; power: number; yaw: number; lie: string;
  start: V3; pin: V3; result: ShotResult; holed: boolean;
}
export function freezeRecord(r: ShotRecord): Readonly<ShotRecord> { return Object.freeze({ ...r, start: Object.freeze({ ...r.start }), pin: Object.freeze({ ...r.pin }) }); }

/** Snapshot / restore of named pieces of game state. The replay borrows the real flight machinery, so it saves what it borrows and puts it back;
 *  changed() reports anything that did not come back identical (used by the QA hooks and the tests). */
export interface Accessor { get(): unknown; set(v: unknown): void; byRef?: boolean }
export class StateGuard {
  private saved = new Map<string, unknown>();
  constructor(private acc: Record<string, Accessor>) {}
  capture(): void { this.saved.clear(); for (const [k, a] of Object.entries(this.acc)) this.saved.set(k, a.byRef ? a.get() : structuredClone(a.get())); }
  restore(): void { for (const [k, a] of Object.entries(this.acc)) if (this.saved.has(k)) a.set(a.byRef ? this.saved.get(k) : structuredClone(this.saved.get(k))); }
  changed(): string[] {
    const out: string[] = [];
    for (const [k, a] of Object.entries(this.acc)) if (this.saved.has(k) && JSON.stringify(a.get()) !== JSON.stringify(this.saved.get(k))) out.push(k);
    return out;
  }
  get holding(): boolean { return this.saved.size > 0; }
  release(): void { this.saved.clear(); }
}
