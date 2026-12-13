/**
 * The roster: every golfer is one GLB that follows /workspace/stockfarm-golfers/CONTRACT.md (MPFB game_engine skeleton,
 * the same baked clip set, club calibration in the rig's extras). Entries stay hidden in the picker until `ready`.
 */
export interface GolferDef {
  id: string;
  name: string;
  /** short line under the name in the picker */
  title: string;
  /** path under the site base */
  glb: string;
  /** standing height, metres (informational; the GLB is authored at true scale) */
  height: number;
  handed: "right";
  /** downswing tempo multiplier (1 = the default ~0.30 s top-to-impact) */
  tempo?: number;
  /** true once the GLB ships in public/ */
  ready: boolean;
}

export const ROSTER: readonly GolferDef[] = [
  { id: "tanner", name: "Tanner Marlatt", title: "Director of Golf", glb: "models/tanner.glb", height: 1.86, handed: "right", tempo: 1, ready: true },
  { id: "jake", name: "Jake", title: "Member", glb: "models/golfers/jake.glb", height: 1.8, handed: "right", tempo: 1, ready: false },
  { id: "gino", name: "Gino", title: "Member", glb: "models/golfers/gino.glb", height: 1.76, handed: "right", tempo: 0.92, ready: false },
  { id: "conor", name: "Conor", title: "Member", glb: "models/golfers/conor.glb", height: 1.86, handed: "right", tempo: 1.06, ready: false },
];

export const DEFAULT_GOLFER = "tanner";
const KEY = "sf-golfer";

export function availableGolfers(roster: readonly GolferDef[] = ROSTER): GolferDef[] {
  return roster.filter((g) => g.ready);
}
export function golferById(id: string | null | undefined, roster: readonly GolferDef[] = ROSTER): GolferDef {
  const avail = availableGolfers(roster);
  return avail.find((g) => g.id === id) ?? avail.find((g) => g.id === DEFAULT_GOLFER) ?? avail[0] ?? roster[0]!;
}
type Store = Pick<Storage, "getItem" | "setItem">;
function store(): Store | null {
  try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; }
}
export function loadGolferChoice(s: Store | null = store(), roster: readonly GolferDef[] = ROSTER): GolferDef {
  let id: string | null = null;
  try { id = s?.getItem(KEY) ?? null; } catch { id = null; }
  return golferById(id, roster);
}
export function saveGolferChoice(id: string, s: Store | null = store()): void {
  try { s?.setItem(KEY, id); } catch { /* private mode: keep the in-memory choice */ }
}
