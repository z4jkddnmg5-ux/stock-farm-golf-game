// Best rounds, kept in localStorage under "sf-best-rounds": the top 5 per round length (18 holes / one nine), best score to par first.
export const BEST_KEY = "sf-best-rounds";
export const BEST_PER_FORMAT = 5;

export interface BestRound {
  /** one id per round, so finishing the same round twice (a hole re-done) never lists it twice */
  id: string;
  /** ISO timestamp the round was finished */
  date: string;
  /** roster id: tanner, jake, gino or conor (the sf-golfer choice) */
  golfer: string;
  tee: string;
  /** 18, or 9 for a Start Back 9 round */
  holes: 18 | 9;
  par: number;
  strokes: number;
  toPar: number;
  mulligans: number;
}

type Store = Pick<Storage, "getItem" | "setItem">;
function defaultStore(): Store | null {
  try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; }
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** accept only well-formed entries: a hand-edited or corrupt value can never break the card */
export function sanitizeRound(v: unknown): BestRound | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id || typeof o.date !== "string" || Number.isNaN(Date.parse(o.date))) return null;
  if (typeof o.golfer !== "string" || typeof o.tee !== "string") return null;
  if (o.holes !== 18 && o.holes !== 9) return null;
  if (!isNum(o.par) || !isNum(o.strokes) || !isNum(o.toPar) || o.strokes < 1) return null;
  return { id: o.id, date: o.date, golfer: o.golfer, tee: o.tee, holes: o.holes, par: o.par, strokes: o.strokes, toPar: o.toPar, mulligans: isNum(o.mulligans) ? Math.max(0, Math.round(o.mulligans)) : 0 };
}

/** lower to-par first, then fewer strokes, then the earlier round */
export function compareRounds(a: BestRound, b: BestRound): number {
  return a.toPar - b.toPar || a.strokes - b.strokes || Date.parse(a.date) - Date.parse(b.date) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** top N of each length, each best first */
function trim(list: BestRound[]): BestRound[] {
  const out: BestRound[] = [];
  for (const h of [18, 9] as const) out.push(...list.filter((r) => r.holes === h).sort(compareRounds).slice(0, BEST_PER_FORMAT));
  return out;
}

export function loadBestRounds(s: Store | null = defaultStore()): BestRound[] {
  let raw: string | null = null;
  try { raw = s?.getItem(BEST_KEY) ?? null; } catch { return []; }
  if (!raw) return [];
  try {
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const seen = new Set<string>();
    const ok: BestRound[] = [];
    for (const v of arr) { const r = sanitizeRound(v); if (r && !seen.has(r.id)) { seen.add(r.id); ok.push(r); } }
    return trim(ok);
  } catch { return []; }
}

export interface Submitted {
  /** the saved list for this round's length, best first (at most 5) */
  list: BestRound[];
  /** 1-based place of this round in that list, or null when it did not make the top 5 */
  rank: number | null;
  /** it beat every earlier round of this length */
  newBest: boolean;
  /** at least one earlier round of this length was on the books */
  hadPrior: boolean;
}

/** Add a finished round. The same id twice keeps the better of the two. Storage failures (private mode, full) leave the in-memory result intact. */
export function submitRound(entry: BestRound, s: Store | null = defaultStore()): Submitted {
  const e = sanitizeRound(entry);
  const all = loadBestRounds(s);
  if (!e) return { list: all.filter((r) => r.holes === entry.holes), rank: null, newBest: false, hadPrior: false };
  const prior = all.find((r) => r.id === e.id);
  const others = all.filter((r) => r.id !== e.id);
  const keep = prior && compareRounds(prior, e) <= 0 ? prior : e;
  const sameLen = others.filter((r) => r.holes === e.holes).sort(compareRounds);
  const hadPrior = sameLen.length > 0;
  const next = trim([...others, keep]);
  try { s?.setItem(BEST_KEY, JSON.stringify(next)); } catch { /* storage unavailable: the card still shows this round */ }
  const list = next.filter((r) => r.holes === e.holes);
  const i = list.findIndex((r) => r.id === e.id);
  return { list, rank: i < 0 ? null : i + 1, newBest: i === 0 && hadPrior && compareRounds(keep, sameLen[0]!) < 0, hadPrior };
}

export function newRoundId(now: number = Date.now(), rnd: number = Math.random()): string {
  return now.toString(36) + "-" + Math.floor(rnd * 0x7fffffff).toString(36);
}
