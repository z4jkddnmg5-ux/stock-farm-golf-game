import { describe, it, expect } from "vitest";
import { Round, FRONT9, type CardRow } from "../src/round";
import { fairwayResult, isPutt, newStats, settleShot, type HoleStats, type ShotOutcome } from "../src/scoring";
import { markOf, summarize, renderCard, fmtDate, signed, pct, esc, type CardInput } from "../src/scorecard";

const F9 = [4, 4, 4, 4, 3, 5, 3, 5, 4];
const PARS = [...F9, 4, 4, 3, 5, 4, 4, 5, 3, 4];

/** A tiny hole driver that mirrors main.ts: strike() then finishShot(), so the stats rules are tested through the same calls the game makes. */
class Hole {
  stats: HoleStats = newStats();
  strokes = 0;
  onGreen = false;
  lie = "tee";
  constructor(readonly par: number, readonly round?: Round) {}
  shot(o: { club: string; end: string; penalty?: "water" | "ob" | null; holed?: boolean; yards?: number; endLie?: string }): this {
    this.round?.snapshot({ ball: { x: 0, y: 0, z: 0 }, strokes: this.strokes, lie: this.lie, stats: this.stats, onGreenYet: this.onGreen, yaw: 0, clubId: o.club });
    this.strokes++;
    this.stats.strokes = this.strokes;
    if (isPutt(this.lie, o.club)) this.stats.putts++;
    const wasTee = this.strokes === 1;
    const penalty = o.penalty ?? null;
    if (penalty) { this.strokes++; this.stats.penalties++; this.stats.strokes = this.strokes; }
    const out: ShotOutcome = { par: this.par, strokes: this.strokes, wasTee, penalty, surface: o.end, holed: !!o.holed, club: o.club, yards: o.yards ?? 200, onGreenYet: this.onGreen };
    this.onGreen = settleShot(this.stats, out);
    this.lie = o.end;
    return this;
  }
  restore(): void {
    const s = this.round!.mulligan()!;
    this.stats = s.stats; this.strokes = s.strokes; this.onGreen = s.onGreenYet; this.lie = s.lie;
  }
}

describe("putts come from the lie the stroke was played from", () => {
  it("counts every stroke from the green, and the putter from the fringe", () => {
    expect(isPutt("green", "P")).toBe(true);
    expect(isPutt("green", "SW")).toBe(true); // a wedge played from the putting surface is still a putt
    expect(isPutt("fringe", "P")).toBe(true);
    expect(isPutt("fringe", "SW")).toBe(false); // a chip
    expect(isPutt("fairway", "P")).toBe(false);
    expect(isPutt("bunker", "SW")).toBe(false);
    expect(isPutt("tee", "D")).toBe(false);
  });
  it("two-putt par 4: 2 putts, the approach and tee shot are not putts", () => {
    const h = new Hole(4).shot({ club: "D", end: "fairway" }).shot({ club: "8i", end: "green" }).shot({ club: "P", end: "green" }).shot({ club: "P", end: "green", holed: true });
    expect(h.stats.putts).toBe(2); expect(h.stats.strokes).toBe(4); expect(h.stats.gir).toBe(true);
  });
  it("a hole-out from the fringe or off the green has zero putts", () => {
    const h = new Hole(4).shot({ club: "D", end: "rough" }).shot({ club: "7i", end: "fringe" }).shot({ club: "SW", end: "green", holed: true });
    expect(h.stats.putts).toBe(0);
    const g = new Hole(3).shot({ club: "7i", end: "green", holed: true });
    expect(g.stats.putts).toBe(0);
  });
  it("a putt that rolls off the green and a chip back still count one putt", () => {
    const h = new Hole(4).shot({ club: "D", end: "fairway" }).shot({ club: "7i", end: "green" }).shot({ club: "P", end: "fringe" }).shot({ club: "P", end: "green" }).shot({ club: "P", end: "green", holed: true });
    expect(h.stats.putts).toBe(3); // green, fringe (putter), green
  });
});

describe("fairways hit", () => {
  it("is judged on the tee shot of par 4s and 5s only", () => {
    expect(fairwayResult(4, "fairway", null)).toBe(true);
    expect(fairwayResult(5, "rough", null)).toBe(false);
    expect(fairwayResult(4, "bunker", null)).toBe(false);
    expect(fairwayResult(4, "fescue", null)).toBe(false);
    expect(fairwayResult(4, "green", null)).toBe(true); // drove the green
    expect(fairwayResult(4, "fringe", null)).toBe(false);
    expect(fairwayResult(3, "green", null)).toBeNull();
    expect(fairwayResult(3, "rough", null)).toBeNull();
  });
  it("an OB or water tee shot is a miss even when the drop or replay is on the fairway", () => {
    expect(fairwayResult(4, "fairway", "ob")).toBe(false);
    expect(fairwayResult(5, "fairway", "water")).toBe(false);
    const h = new Hole(4).shot({ club: "D", end: "tee", penalty: "ob" });
    expect(h.stats.fairwayHit).toBe(false); expect(h.stats.penalties).toBe(1); expect(h.strokes).toBe(2);
    h.shot({ club: "D", end: "fairway" }); // re-tee (stroke 3): not the first stroke, so it does not rewrite the fairway stat
    expect(h.stats.fairwayHit).toBe(false);
  });
  it("only the first stroke decides it, and a par 3 never records one", () => {
    const h = new Hole(4).shot({ club: "D", end: "fairway" }).shot({ club: "7i", end: "rough" });
    expect(h.stats.fairwayHit).toBe(true);
    const p3 = new Hole(3).shot({ club: "6i", end: "green", holed: true });
    expect(p3.stats.fairwayHit).toBeNull();
    const p3b = new Hole(3).shot({ club: "6i", end: "rough" });
    expect(p3b.stats.fairwayHit).toBeNull();
  });
  it("the longest drive counts only a clean driver / 3-wood from the tee", () => {
    const a = new Hole(4).shot({ club: "D", end: "fairway", yards: 281.4 });
    expect(a.stats.longestDriveYd).toBe(281);
    const b = new Hole(4).shot({ club: "D", end: "tee", penalty: "ob", yards: 300 });
    expect(b.stats.longestDriveYd).toBe(0);
    const c = new Hole(4).shot({ club: "5i", end: "fairway", yards: 190 });
    expect(c.stats.longestDriveYd).toBe(0);
  });
});

describe("greens in regulation", () => {
  it("par 4: on the green in 2 strokes yes, in 3 no", () => {
    expect(new Hole(4).shot({ club: "D", end: "fairway" }).shot({ club: "8i", end: "green" }).stats.gir).toBe(true);
    expect(new Hole(4).shot({ club: "D", end: "rough" }).shot({ club: "8i", end: "rough" }).shot({ club: "SW", end: "green" }).stats.gir).toBe(false);
  });
  it("par 3 on in 1, par 5 on in 3", () => {
    expect(new Hole(3).shot({ club: "7i", end: "green" }).stats.gir).toBe(true);
    expect(new Hole(3).shot({ club: "7i", end: "bunker" }).shot({ club: "SW", end: "green" }).stats.gir).toBe(false);
    expect(new Hole(5).shot({ club: "D", end: "fairway" }).shot({ club: "3W", end: "fairway" }).shot({ club: "9i", end: "green" }).stats.gir).toBe(true);
    expect(new Hole(5).shot({ club: "D", end: "fairway" }).shot({ club: "3W", end: "rough" }).shot({ club: "9i", end: "rough" }).shot({ club: "SW", end: "green" }).stats.gir).toBe(false);
  });
  it("a penalty stroke counts against regulation", () => {
    // par 4: OB off the tee (strokes 2), re-tee (3), on the green with the 4th stroke: no GIR
    const h = new Hole(4).shot({ club: "D", end: "tee", penalty: "ob" }).shot({ club: "D", end: "fairway" }).shot({ club: "8i", end: "green" });
    expect(h.strokes).toBe(4); expect(h.stats.gir).toBe(false);
    // par 3: water off the tee (strokes 2), the drop is on the green with stroke 3: no GIR, still a green visit
    const w = new Hole(3).shot({ club: "7i", end: "water", penalty: "water" });
    expect(w.strokes).toBe(2); expect(w.stats.gir).toBe(false); expect(w.onGreen).toBe(false);
  });
  it("holed from off the green: a hole-out in par-2 or fewer is a GIR, a chip-in for birdie is not", () => {
    const eagle = new Hole(4).shot({ club: "D", end: "fairway" }).shot({ club: "9i", end: "green", holed: true });
    expect(eagle.stats.gir).toBe(true); expect(eagle.stats.putts).toBe(0); expect(eagle.strokes).toBe(2);
    const ace = new Hole(3).shot({ club: "7i", end: "green", holed: true });
    expect(ace.stats.gir).toBe(true); expect(ace.stats.fairwayHit).toBeNull();
    const chipIn = new Hole(4).shot({ club: "D", end: "rough" }).shot({ club: "8i", end: "rough" }).shot({ club: "SW", end: "green", holed: true });
    expect(chipIn.strokes).toBe(3); expect(chipIn.stats.gir).toBe(false); expect(chipIn.stats.putts).toBe(0);
    const bunkerOut = new Hole(3).shot({ club: "7i", end: "bunker" }).shot({ club: "SW", end: "green", holed: true });
    expect(bunkerOut.stats.gir).toBe(false); // holed in 2 on a par 3 is par-1
  });
  it("once on the green it stays a GIR even if the ball is later putted off the green", () => {
    const h = new Hole(4).shot({ club: "D", end: "fairway" }).shot({ club: "8i", end: "green" }).shot({ club: "P", end: "fringe" }).shot({ club: "P", end: "green", holed: true });
    expect(h.stats.gir).toBe(true);
  });
  it("a shot that rolls across the green and off again is not a green hit", () => {
    const h = new Hole(4).shot({ club: "D", end: "fairway" }).shot({ club: "8i", end: "fringe" });
    expect(h.stats.gir).toBe(false); expect(h.onGreen).toBe(false);
  });
});

describe("mulligans and restarts keep the stats honest", () => {
  it("a mulligan undoes the shot's putts, penalty, fairway and green", () => {
    const r = new Round(PARS);
    const h = new Hole(4, r);
    h.shot({ club: "D", end: "tee", penalty: "ob" });
    expect(h.stats.penalties).toBe(1);
    h.restore();
    expect(h.stats).toMatchObject({ strokes: 0, penalties: 0, fairwayHit: null, putts: 0, gir: false });
    expect(h.strokes).toBe(0);
    h.shot({ club: "D", end: "fairway" }).shot({ club: "8i", end: "green" });
    expect(h.stats.gir).toBe(true);
    h.shot({ club: "P", end: "green" });
    expect(h.stats.putts).toBe(1);
    h.restore(); // take the putt back
    expect(h.stats.putts).toBe(0); expect(h.strokes).toBe(2); expect(h.onGreen).toBe(true); expect(h.stats.gir).toBe(true);
    h.shot({ club: "P", end: "green", holed: true });
    expect(h.stats).toMatchObject({ strokes: 3, putts: 1, penalties: 0, fairwayHit: true, gir: true });
    r.recordHole(h.stats);
    expect(r.card(1)).toMatchObject({ strokes: 3, putts: 1 });
    expect(r.mulligansInRound()).toBe(2);
  });
  it("a mulligan on the green shot that found the green takes the GIR back", () => {
    const r = new Round(PARS);
    const h = new Hole(4, r).shot({ club: "D", end: "fairway" }).shot({ club: "8i", end: "green" });
    expect(h.stats.gir).toBe(true);
    h.restore();
    expect(h.stats.gir).toBe(false); expect(h.onGreen).toBe(false);
    h.shot({ club: "8i", end: "rough" });
    expect(h.stats.gir).toBe(false);
  });
  it("a restarted hole replaces the card, never adds to it", () => {
    const r = new Round(PARS);
    const a = new Hole(4, r).shot({ club: "D", end: "rough" }).shot({ club: "8i", end: "green" }).shot({ club: "P", end: "green" }).shot({ club: "P", end: "green" }).shot({ club: "P", end: "green", holed: true });
    r.recordHole(a.stats);
    expect(r.totals().strokes).toBe(5); expect(r.totals().putts).toBe(3);
    r.restartHole();
    expect(r.card(1)).toBeNull(); expect(r.totals().played).toBe(0); expect(r.totals().strokes).toBe(0);
    const b = new Hole(4, r).shot({ club: "D", end: "fairway" }).shot({ club: "8i", end: "green" }).shot({ club: "P", end: "green", holed: true });
    r.recordHole(b.stats);
    expect(r.totals()).toMatchObject({ played: 1, strokes: 3, putts: 1, gir: 1, fairways: 1, fairwayHoles: 1, penalties: 0 });
  });
  it("re-recording a hole (a hole replayed from the picker) replaces its card", () => {
    const r = new Round(PARS);
    r.recordHole({ ...newStats(), strokes: 7, putts: 3 });
    r.recordHole({ ...newStats(), strokes: 4, putts: 2 });
    expect(r.totals()).toMatchObject({ played: 1, strokes: 4, putts: 2 });
  });
});

describe("what ends a round", () => {
  const fill = (r: Round, holes: number[], strokes = 4) => holes.forEach((h) => { r.startHole(h); r.recordHole({ ...newStats(), strokes, putts: 2 }); });
  it("an 18-hole round is finished only with all 18 on the card", () => {
    const r = new Round(PARS);
    fill(r, Array.from({ length: 17 }, (_, i) => i + 1));
    expect(r.isFinished()).toBe(false);
    fill(r, [18]);
    expect(r.isFinished()).toBe(true); expect(r.isComplete()).toBe(true);
    expect(r.scope()).toHaveLength(18);
  });
  it("Start Back 9 makes a nine-hole round that ends after hole 18", () => {
    const r = new Round(PARS);
    r.beginNine(1);
    expect(r.nineOnly).toBe(1); expect(r.scope()).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
    fill(r, [10, 11, 12, 13, 14, 15, 16, 17]);
    expect(r.isFinished()).toBe(false);
    fill(r, [18]);
    expect(r.isFinished()).toBe(true); expect(r.isComplete()).toBe(false);
    expect(r.totals(1).played).toBe(9);
    r.startHole(18); expect(r.nextHole()).toBeNull();
  });
  it("playing a front-nine hole turns the back-9 round into a full 18", () => {
    const r = new Round(PARS);
    r.beginNine(1);
    fill(r, [10, 3]);
    expect(r.nineOnly).toBeNull(); expect(r.scope()).toHaveLength(18);
    fill(r, [11, 12, 13, 14, 15, 16, 17, 18]);
    expect(r.isFinished()).toBe(false);
  });
  it("Start Back 9 after the front nine was played stays a normal 18", () => {
    const r = new Round(PARS);
    fill(r, [1, 2]);
    r.beginNine(1);
    expect(r.nineOnly).toBeNull();
  });
  it("Play Again for a back-9 round clears that nine only and keeps it a nine-hole round; a full round restarts as 18", () => {
    const r = new Round(PARS);
    r.beginNine(1); fill(r, [10, 11, 12, 13, 14, 15, 16, 17, 18]);
    r.resultId = "abc"; r.mull[1] = 1;
    expect(r.mulligansInRound()).toBe(2);
    expect(r.restartNine(1)).toBe(10);
    expect(r.nineOnly).toBe(1); expect(r.resultId).toBeNull(); expect(r.isFinished()).toBe(false); expect(r.mulligansInRound()).toBe(0);
    r.restartRound();
    expect(r.nineOnly).toBeNull(); expect(r.current).toBe(1);
  });
  it("a front-nine restart from a back-9 round makes it an 18 again", () => {
    const r = new Round(PARS);
    r.beginNine(1); fill(r, [10]);
    r.restartNine(0);
    expect(r.nineOnly).toBeNull();
  });
  it("the hole after nine is 10 and after 18 there is none", () => {
    const r = new Round(PARS);
    r.startHole(FRONT9); expect(r.nextHole()).toBe(10);
    r.startHole(18); expect(r.nextHole()).toBeNull();
  });
});

describe("card summary", () => {
  const mk = (scores: (number | null)[], putts = 2): CardRow[] => scores.map((s, i) => ({ hole: i + 1, par: PARS[i]!, strokes: s, toPar: s === null ? null : s - PARS[i]!, putts: s === null ? null : putts, fairwayHit: s === null || PARS[i] === 3 ? null : i % 2 === 0, gir: s === null ? null : s <= PARS[i]!, penalties: s === null ? null : 0 }));
  it("matches Round.totals for the same card", () => {
    const r = new Round(PARS);
    const scores = [4, 5, 3, 4, 3, 6, 2, 5, 4, 5, 4, 2, 5, 4, 3, 6, 3, 5];
    scores.forEach((s, i) => { r.startHole(i + 1); r.recordHole({ ...newStats(), strokes: s, putts: 2, fairwayHit: i % 2 === 0, gir: s <= PARS[i]!, penalties: i === 3 ? 1 : 0 }); });
    const a = summarize(r.rows()), b = r.totals();
    expect(a).toMatchObject({ par: b.par, parPlayed: b.parPlayed, strokes: b.strokes, toPar: b.toPar, played: b.played, putts: b.putts, fairways: b.fairways, fairwayHoles: b.fairwayHoles, gir: b.gir, penalties: b.penalties });
  });
  it("counts the score mix and ignores unplayed holes", () => {
    const rows = mk([4, 3, 2, 6, 3, null, null, null, null]);
    const s = summarize(rows.slice(0, 9));
    expect(s.played).toBe(5); expect(s.strokes).toBe(18); expect(s.parPlayed).toBe(19); expect(s.toPar).toBe(-1);
    expect(s.mix).toEqual({ eagle: 1, birdie: 1, par: 2, bogey: 0, dbl: 1 });
    expect(s.par).toBe(36); expect(s.putts).toBe(10);
  });
  it("marks: ace and eagle share the gold ring, double bogey or worse the double square", () => {
    expect(markOf(1, 3)).toBe("ace"); expect(markOf(2, 4)).toBe("eagle"); expect(markOf(3, 5)).toBe("eagle"); expect(markOf(3, 4)).toBe("birdie");
    expect(markOf(4, 4)).toBe("par"); expect(markOf(5, 4)).toBe("bogey"); expect(markOf(6, 4)).toBe("dbl"); expect(markOf(9, 3)).toBe("dbl");
  });
  it("helpers", () => {
    expect(signed(-3)).toBe("\u22123"); expect(signed(0)).toBe("E"); expect(signed(5)).toBe("+5");
    expect(pct(9, 14)).toBe("64%"); expect(pct(0, 0)).toBe("–");
    expect(fmtDate(new Date(2026, 11, 14))).toBe("Dec 14, 2026"); expect(fmtDate("garbage")).toBe("");
    expect(esc("<b>&\"'")).toBe("&lt;b&gt;&amp;&quot;&#39;");
  });
});

describe("rendered card", () => {
  const rows = (): CardRow[] => PARS.map((par, i) => ({ hole: i + 1, par, strokes: par + (i % 3 === 0 ? -1 : i % 3 === 1 ? 0 : 1), toPar: i % 3 === 0 ? -1 : i % 3 === 1 ? 0 : 1, putts: 2, fairwayHit: par > 3 ? i % 2 === 0 : null, gir: i % 3 !== 2, penalties: 0 }));
  const yards = PARS.map((p, i) => 100 * p + i);
  const base = (o: Partial<CardInput> = {}): CardInput => ({ rows: rows(), yards, scope: Array.from({ length: 18 }, (_, i) => i + 1), final: true, current: null, golfer: "tanner", tee: "gold", course: "Stock Farm Club · Hamilton, Montana", date: new Date(2026, 11, 14), ...o });
  it("final 18: both nines, Out/In/Total, the real par and yardage, every stat tile", () => {
    const html = renderCard(base());
    expect(html.match(/<table/g)).toHaveLength(2);
    expect(html).toContain("Round Complete"); expect(html).toContain("Tanner \u00b7 Gold Tees \u00b7 Dec 14, 2026");
    expect(html).toContain("Stock Farm Club \u00b7 Hamilton, Montana");
    expect(html).toContain(">Out<"); expect(html).toContain(">In<"); expect(html).toContain("Total");
    expect(html).toContain("<td class=''>400</td>"); // hole 1 yardage (par 4 -> 400)
    const s = summarize(rows());
    expect(html).toContain("<b>" + s.strokes + "</b> strokes \u00b7 par 72");
    expect(html).toContain("class='rc-m birdie'"); expect(html).toContain("class='rc-m bogey'"); expect(html).toContain("class='rc-m par'");
    expect(html).toContain("Fairways"); expect(html).toContain("Greens"); expect(html).toContain("Putts"); expect(html).toContain("36");
    expect(html).not.toContain("class='cur'");
  });
  it("reads hero first, then the nines, then stats and best rounds, and notes mulligans and penalty strokes", () => {
    const html = renderCard(base({ mulligans: 2 }));
    const at = (k: string) => html.indexOf(k);
    expect(at("rc-hero")).toBeGreaterThan(-1);
    expect(at("rc-hero")).toBeLessThan(at("rc-table")); expect(at("rc-table")).toBeLessThan(at("rc-tiles")); expect(at("rc-tiles")).toBeLessThan(at("rc-mix"));
    expect(html).toContain("2 mulligans");
    expect(renderCard(base({ mulligans: 1 }))).toContain("1 mulligan<");
    expect(renderCard(base({ mulligans: 0 }))).not.toContain("mulligan");
    const pen = rows().map((r, i) => (i === 3 ? { ...r, penalties: 2 } : r));
    expect(renderCard(base({ rows: pen }))).toContain("OB / water");
    expect(renderCard(base())).toContain("<span>none</span>");
  });
  it("a back-9 round shows only the In table and its own par", () => {
    const html = renderCard(base({ scope: [10, 11, 12, 13, 14, 15, 16, 17, 18] }));
    expect(html.match(/<table/g)).toHaveLength(1);
    expect(html).toContain("Back 9 Complete"); expect(html).toContain("Back nine"); expect(html).not.toContain("Front nine");
    expect(html).toContain("par 36");
  });
  it("mid-round: titled Scorecard, current hole highlighted, unplayed holes blank, the nine total waits", () => {
    const r = rows().map((x) => (x.hole > 4 ? { ...x, strokes: null, toPar: null, putts: null, fairwayHit: null, gir: null, penalties: null } : x));
    const html = renderCard(base({ rows: r, final: false, current: 5 }));
    expect(html).toContain(">Scorecard<"); expect(html).toContain("thru 4 of 18");
    expect(html).toContain("class='cur'"); expect(html).toContain("rc-sc cur");
    expect(html).toContain("rc-none"); expect(html).toContain("nine in progress");
    expect(html).not.toContain("rc-best"); expect(html).not.toContain("rc-ribbon");
  });
  it("lists the best rounds, marks this one, and flags a new personal best", () => {
    const mine = { id: "m", date: new Date(2026, 11, 14).toISOString(), golfer: "jake", tee: "gold", holes: 18 as const, par: 72, strokes: 70, toPar: -2, mulligans: 0 };
    const old = { ...mine, id: "o", golfer: "tanner", strokes: 75, toPar: 3, date: new Date(2026, 10, 2).toISOString() };
    const html = renderCard(base({ best: { list: [mine, old], rank: 1, newBest: true, hadPrior: true }, roundId: "m" }));
    expect(html).toContain("New Personal Best"); expect(html).toContain("Best Rounds"); expect(html).toContain("<li class='me'");
    expect(html).toContain("Jake"); expect(html).toContain("Nov 2, 2026");
    const none = renderCard(base({ best: { list: [old, old, old, old, old], rank: null, newBest: false, hadPrior: true }, roundId: "m" }));
    expect(none).not.toContain("New Personal Best"); expect(none).toContain("This round:");
  });
  it("escapes anything that came from storage", () => {
    const evil = { id: "e", date: new Date(2026, 11, 14).toISOString(), golfer: "<img src=x onerror=1>", tee: "<b>", holes: 18 as const, par: 72, strokes: 80, toPar: 8, mulligans: 0 };
    const html = renderCard(base({ best: { list: [evil], rank: 1, newBest: false, hadPrior: false }, roundId: "x" }));
    expect(html).not.toContain("<img"); expect(html).toContain("&lt;img");
  });
});
