// The club card: pure model + markup for the end-of-round scorecard (and the same card mid-round). No DOM access, so it is unit-tested.
import { fmtToPar, type CardRow } from "./round";
import type { BestRound, Submitted } from "./best-rounds";

export type Mark = "ace" | "eagle" | "birdie" | "par" | "bogey" | "dbl";
/** the score's mark: hole-in-one and eagle or better share the gold double ring, double bogey or worse the double square */
export function markOf(strokes: number, par: number): Mark {
  const d = strokes - par;
  return strokes === 1 && par > 2 ? "ace" : d <= -2 ? "eagle" : d === -1 ? "birdie" : d === 0 ? "par" : d === 1 ? "bogey" : "dbl";
}

export interface CardSummary {
  /** holes in the round (9 or 18) */
  holes: number;
  played: number;
  par: number;
  parPlayed: number;
  strokes: number;
  toPar: number;
  putts: number;
  penalties: number;
  fairways: number;
  fairwayHoles: number;
  gir: number;
  mix: Record<"eagle" | "birdie" | "par" | "bogey" | "dbl", number>;
}
/** Totals over the given rows. Fairways count only par 4s and 5s played; GIR is out of the holes played. Unplayed holes add nothing. */
export function summarize(rows: readonly CardRow[]): CardSummary {
  const s: CardSummary = { holes: rows.length, played: 0, par: 0, parPlayed: 0, strokes: 0, toPar: 0, putts: 0, penalties: 0, fairways: 0, fairwayHoles: 0, gir: 0,
    mix: { eagle: 0, birdie: 0, par: 0, bogey: 0, dbl: 0 } };
  for (const r of rows) {
    s.par += r.par;
    if (r.strokes === null) continue;
    s.played++; s.parPlayed += r.par; s.strokes += r.strokes; s.putts += r.putts ?? 0; s.penalties += r.penalties ?? 0;
    if (r.par > 3) { s.fairwayHoles++; if (r.fairwayHit) s.fairways++; }
    if (r.gir) s.gir++;
    const m = markOf(r.strokes, r.par);
    s.mix[m === "ace" ? "eagle" : m]++;
  }
  s.toPar = s.strokes - s.parPlayed;
  return s;
}

export const pct = (n: number, d: number): string => (d > 0 ? Math.round((n / d) * 100) + "%" : "–");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function fmtDate(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return Number.isNaN(d.getTime()) ? "" : MONTHS[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear();
}
/** to-par with a typographic minus */
export const signed = (d: number): string => fmtToPar(d).replace("-", "\u2212");
export const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;"));
}

export interface CardInput {
  /** all 18 rows from Round.rows() */
  rows: readonly CardRow[];
  /** yardage per hole (index 0 = hole 1) for the tee chosen; null when unknown */
  yards: readonly (number | null)[];
  /** the holes this round covers (1..18 or one nine) */
  scope: readonly number[];
  /** the round is over (the full card with Play Again) or still going (the same card mid-round) */
  final: boolean;
  /** hole being played now (highlighted on a mid-round card) */
  current: number | null;
  golfer: string;
  tee: string;
  course: string;
  date: string | Date;
  mulligans?: number;
  /** saved best rounds for this round's length and how this round placed (final card only) */
  best?: Submitted | null;
  roundId?: string | null;
}

const MARK_LABEL: Record<Mark, string> = { ace: "Hole in one", eagle: "Eagle or better", birdie: "Birdie", par: "Par", bogey: "Bogey", dbl: "Double bogey or worse" };

function scoreCell(r: CardRow): string {
  if (r.strokes === null) return "<td class='rc-sc'><span class='rc-none'>\u00b7</span></td>";
  const m = markOf(r.strokes, r.par);
  return "<td class='rc-sc'><span class='rc-m " + m + "' aria-label='Hole " + r.hole + ": " + r.strokes + ", " + MARK_LABEL[m] + "'>" + r.strokes + "</span></td>";
}
const dot = (v: boolean | null, played: boolean): string =>
  v === null ? (played ? "<td class='rc-pip na'>\u2013</td>" : "<td class='rc-pip na'>\u00b7</td>") : v ? "<td class='rc-pip hit' aria-label='hit'>\u25cf</td>" : "<td class='rc-pip miss' aria-label='missed'>\u25cb</td>";

function nineTable(inp: CardInput, nine: 0 | 1, name: string): string {
  const rows = inp.rows.slice(nine * 9, nine * 9 + 9);
  const sum = summarize(rows);
  const done = sum.played === 9;
  const yds = rows.map((r) => inp.yards[r.hole - 1] ?? null);
  const ydSum = yds.every((y) => y !== null) ? yds.reduce((a: number, y) => a + (y ?? 0), 0) : null;
  const cur = (r: CardRow): string => (!inp.final && inp.current === r.hole ? " cur" : "");
  const sub = name === "Out" ? "Out" : "In";
  let h = "<table class='rc-table' aria-label='" + (nine === 0 ? "Front nine" : "Back nine") + "'><thead><tr><th scope='row'>Hole</th>";
  for (const r of rows) h += "<th scope='col' class='" + cur(r).trim() + "'>" + r.hole + "</th>";
  h += "<th scope='col' class='rc-tot'>" + sub + "</th></tr></thead><tbody>";
  h += "<tr class='rc-yds'><th scope='row'>Yds</th>" + rows.map((r, i) => "<td class='" + cur(r).trim() + "'>" + (yds[i] ?? "") + "</td>").join("") + "<td class='rc-tot'>" + (ydSum ?? "") + "</td></tr>";
  h += "<tr><th scope='row'>Par</th>" + rows.map((r) => "<td class='" + cur(r).trim() + "'>" + r.par + "</td>").join("") + "<td class='rc-tot'>" + sum.par + "</td></tr>";
  h += "<tr class='rc-score'><th scope='row'>Score</th>" + rows.map((r) => scoreCell(r).replace("<td class='rc-sc'", "<td class='rc-sc" + cur(r) + "'")).join("") + "<td class='rc-tot rc-strong'>" + (done ? sum.strokes : sum.played ? "<small>" + sum.strokes + "*</small>" : "\u2013") + "</td></tr>";
  h += "<tr><th scope='row'>Putts</th>" + rows.map((r) => "<td class='" + cur(r).trim() + "'>" + (r.putts ?? "") + "</td>").join("") + "<td class='rc-tot'>" + (sum.played ? sum.putts : "") + "</td></tr>";
  h += "<tr class='rc-pips'><th scope='row'>FIR</th>" + rows.map((r) => dot(r.strokes === null ? null : r.par > 3 ? !!r.fairwayHit : null, r.strokes !== null)).join("") + "<td class='rc-tot'>" + (sum.fairwayHoles ? sum.fairways + "/" + sum.fairwayHoles : "") + "</td></tr>";
  h += "<tr class='rc-pips'><th scope='row'>GIR</th>" + rows.map((r) => dot(r.strokes === null ? null : r.gir, r.strokes !== null)).join("") + "<td class='rc-tot'>" + (sum.played ? sum.gir + "/" + sum.played : "") + "</td></tr>";
  return h + "</tbody></table>";
}

function bestList(inp: CardInput, sum: CardSummary): string {
  const b = inp.best;
  if (!b) return "";
  const len = inp.scope.length === 18 ? "18 Holes" : "9 Holes";
  let h = "<section class='rc-best'><h2>Best Rounds <small>" + len + "</small></h2><ol>";
  for (const [i, r] of b.list.entries()) h += bestRow(r, i + 1, r.id === inp.roundId);
  h += "</ol>";
  if (b.rank === null) h += "<p class='rc-note'>This round: " + sum.strokes + " (" + signed(sum.toPar) + ")</p>";
  return h + "</section>";
}
function bestRow(r: BestRound, rank: number, me: boolean): string {
  return "<li" + (me ? " class='me' aria-current='true'" : "") + "><span class='rk'>" + rank + "</span><span class='who'>" + esc(cap(r.golfer)) + "<small>" + esc(cap(r.tee)) + " tees</small></span><span class='dt'>" + esc(fmtDate(r.date)) + "</span><b>" + r.strokes + "</b><i class='" + (r.toPar < 0 ? "under" : r.toPar > 0 ? "over" : "even") + "'>" + signed(r.toPar) + "</i></li>";
}

/** The card's inner markup (header, score, nines, stats, best rounds). The buttons live outside it. */
export function renderCard(inp: CardInput): string {
  const scoped = inp.rows.filter((r) => inp.scope.includes(r.hole));
  const sum = summarize(scoped);
  const full = inp.scope.length === 18;
  const backOnly = !full && inp.scope[0] === 10;
  const finished = inp.final;
  const under = sum.played > 0 && sum.toPar < 0, over = sum.toPar > 0;
  const nines: [0 | 1, string][] = full ? [[0, "Out"], [1, "In"]] : [[backOnly ? 1 : 0, backOnly ? "In" : "Out"]];
  const title = finished ? (full ? "Round Complete" : (backOnly ? "Back 9 Complete" : "Front 9 Complete")) : "Scorecard";
  const meta = [cap(inp.golfer), cap(inp.tee) + " Tees", fmtDate(inp.date)].filter(Boolean).map(esc).join(" \u00b7 ");
  const head = "<header class='rc-head'><div class='crest'>SF</div><p class='rc-kicker'>" + esc(inp.course) + "</p><h1 id='sc-title'>" + title + "</h1><p class='rc-meta'>" + meta + "</p></header>";
  const flag = finished && inp.best && inp.best.newBest ? "<div class='rc-ribbon'>New Personal Best</div>" : finished && inp.best && inp.best.rank !== null && inp.best.hadPrior ? "<div class='rc-ribbon quiet'>No. " + inp.best.rank + " on your best rounds</div>" : "";
  const mull = inp.mulligans ? " \u00b7 " + inp.mulligans + (inp.mulligans === 1 ? " mulligan" : " mulligans") : "";
  const hero = "<section class='rc-hero " + (under ? "under" : over ? "over" : "even") + "'><div class='rc-big' aria-label='Score to par'>" + (sum.played ? signed(sum.toPar) : "E") + "</div><p class='rc-line'>" +
    (finished ? "<b>" + sum.strokes + "</b> strokes \u00b7 par " + sum.par : sum.played ? "<b>" + sum.strokes + "</b> strokes \u00b7 thru " + sum.played + " of " + sum.holes : "Round not started") + "</p>" +
    (mull && sum.played ? "<p class='rc-mull'>" + mull.slice(3) + "</p>" : "") + flag + "</section>";
  let left = "<div class='rc-l'><div class='rc-nines'>" + nines.map(([n, nm]) => nineTable(inp, n, nm)).join("") + "</div>";
  if (full) {
    const o = summarize(inp.rows.slice(0, 9)), i = summarize(inp.rows.slice(9));
    const part = (v: CardSummary) => (v.played === 9 ? String(v.strokes) : "\u2013");
    left += "<div class='rc-strip'><span>Out<b>" + part(o) + "</b></span><span>In<b>" + part(i) + "</b></span><span class='tot'>Total<b>" + (sum.played === 18 ? sum.strokes : "\u2013") + "</b></span><span>Par<b>" + sum.par + "</b></span></div>";
  }
  left += "<ul class='rc-legend' aria-hidden='true'><li><span class='rc-m eagle'>2</span>Eagle</li><li><span class='rc-m birdie'>3</span>Birdie</li><li><span class='rc-m par'>4</span>Par</li><li><span class='rc-m bogey'>5</span>Bogey</li><li><span class='rc-m dbl'>6</span>Double+</li></ul>";
  if (!finished && sum.played && sum.played < sum.holes) left += "<p class='rc-note'>* nine in progress</p>";
  left += "</div>";
  const avg = sum.played ? (sum.putts / sum.played).toFixed(2).replace(/0$/, "") : "";
  const tiles = "<div class='rc-tiles'>" +
    "<div><small>Fairways</small><b>" + sum.fairways + "<i>/" + sum.fairwayHoles + "</i></b><span>" + pct(sum.fairways, sum.fairwayHoles) + "</span></div>" +
    "<div><small>Greens</small><b>" + sum.gir + "<i>/" + sum.played + "</i></b><span>" + pct(sum.gir, sum.played) + "</span></div>" +
    "<div><small>Putts</small><b>" + sum.putts + "</b><span>" + (avg ? avg + " per hole" : "\u2013") + "</span></div>" +
    "<div><small>Penalties</small><b>" + sum.penalties + "</b><span>" + (sum.penalties ? "OB / water" : "none") + "</span></div></div>";
  const mix = "<ul class='rc-mix'><li class='eagle'><b>" + sum.mix.eagle + "</b>Eagles</li><li class='birdie'><b>" + sum.mix.birdie + "</b>Birdies</li><li class='par'><b>" + sum.mix.par + "</b>Pars</li><li class='bogey'><b>" + sum.mix.bogey + "</b>Bogeys</li><li class='dbl'><b>" + sum.mix.dbl + "</b>Doubles+</li></ul>";
  // phone: one column in reading order (hero, nines, stats, best); desktop: nines left, score + stats + best right (CSS grid on .rc-cols)
  return head + "<div class='rc-cols'><div class='rc-r'>" + hero + "</div>" + left + "<div class='rc-r'>" + tiles + mix + bestList(inp, sum) + "</div></div>";
}
