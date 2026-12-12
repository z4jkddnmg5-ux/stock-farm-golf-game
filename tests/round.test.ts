import { describe, it, expect } from "vitest";
import { Round, MULLIGANS_PER_ROUND, fmtToPar, nineOf, type ShotSnapshot } from "../src/round";
import { newStats } from "../src/scoring";

const F9 = [4, 4, 4, 4, 3, 5, 3, 5, 4];
const PARS = [...F9, 4, 4, 3, 5, 4, 4, 5, 3, 4];
const snap = (o: Partial<ShotSnapshot> = {}): ShotSnapshot => ({ ball: { x: 0, y: 0, z: 0 }, strokes: 0, lie: "tee", stats: newStats(), onGreenYet: false, yaw: 0.1, clubId: "D", ...o });
const stats = (strokes: number, putts: number, fw: boolean | null, gir: boolean, pen = 0) => ({ ...newStats(), strokes, putts, fairwayHit: fw, gir, penalties: pen });

describe("mulligans", () => {
  it("start at 3 and are unavailable before the first shot of a hole", () => {
    const r = new Round(PARS);
    expect(r.mulligans).toBe(MULLIGANS_PER_ROUND);
    expect(r.canMulligan()).toBe(false);
    expect(r.mulligan()).toBeNull();
    expect(r.mulligans).toBe(3);
  });
  it("restore the exact pre-shot state (deep copy) and spend one", () => {
    const r = new Round(PARS);
    const pre = snap({ ball: { x: 1.5, y: -3.2, z: -180 }, strokes: 1, lie: "fairway", stats: stats(1, 0, true, false), yaw: -0.07, clubId: "7i" });
    r.snapshot(pre);
    pre.ball.x = 999; pre.stats.putts = 9; // later mutation of live state must not leak into the snapshot
    expect(r.canMulligan()).toBe(true);
    const s = r.mulligan()!;
    expect(s.ball).toEqual({ x: 1.5, y: -3.2, z: -180 });
    expect(s.strokes).toBe(1); expect(s.lie).toBe("fairway"); expect(s.clubId).toBe("7i"); expect(s.yaw).toBe(-0.07);
    expect(s.stats.fairwayHit).toBe(true); expect(s.stats.putts).toBe(0);
    expect(r.mulligans).toBe(2); expect(r.mulligansUsed).toBe(1);
    expect(r.canMulligan()).toBe(false); // needs a new shot before the next one
  });
  it("undo a water / OB penalty back to the pre-shot stroke count", () => {
    const r = new Round(PARS);
    r.snapshot(snap({ ball: { x: 0, y: 0, z: 0 }, strokes: 0, stats: stats(0, 0, null, false, 0) }));
    // shot goes OB: stroke + penalty stroke
    const live = { strokes: 2, penalties: 1 };
    expect(live.strokes).toBe(2);
    const s = r.mulligan()!;
    expect(s.strokes).toBe(0); expect(s.stats.penalties).toBe(0); expect(s.ball).toEqual({ x: 0, y: 0, z: 0 });
  });
  it("run out after 3 and stay at 0", () => {
    const r = new Round(PARS);
    for (let i = 0; i < 3; i++) { r.snapshot(snap({ strokes: i })); expect(r.mulligan()).not.toBeNull(); }
    expect(r.mulligans).toBe(0);
    r.snapshot(snap());
    expect(r.canMulligan()).toBe(false);
    expect(r.mulligan()).toBeNull();
    expect(r.mulligans).toBe(0);
  });
  it("are not carried from one hole to the next shot of another hole", () => {
    const r = new Round(PARS);
    r.snapshot(snap());
    r.startHole(2);
    expect(r.canMulligan()).toBe(false);
  });
});

describe("restart", () => {
  it("Restart This Hole clears only the current hole and keeps remaining mulligans", () => {
    const r = new Round(PARS);
    r.recordHole(stats(5, 2, true, false));
    r.startHole(2);
    r.snapshot(snap()); r.mulligan();
    r.snapshot(snap({ strokes: 1 }));
    r.restartHole();
    expect(r.mulligans).toBe(2);
    expect(r.canMulligan()).toBe(false);
    expect(r.card(1)!.strokes).toBe(5);
    expect(r.card(2)).toBeNull();
    expect(r.current).toBe(2);
  });
  it("Restart Full 18 resets the card, Hole 1 and 3/3 mulligans on both nines", () => {
    const r = new Round(PARS);
    r.snapshot(snap()); r.mulligan(); r.snapshot(snap()); r.mulligan();
    r.recordHole(stats(4, 2, true, true));
    r.startHole(12); r.snapshot(snap()); r.mulligan();
    r.recordHole(stats(3, 2, null, true));
    r.restartRound();
    expect(r.mull).toEqual([3, 3]); expect(r.mulligansUsed).toBe(0);
    expect(r.current).toBe(1);
    expect(r.rows().every((x) => x.strokes === null)).toBe(true);
    expect(r.totals().played).toBe(0);
  });
  it("Restart Front 9 / Back 9 clears only that nine and refills only its 3 mulligans", () => {
    const r = new Round(PARS);
    r.recordHole(stats(5, 2, true, false));
    r.snapshot(snap()); r.mulligan();
    r.startHole(10); r.snapshot(snap()); r.mulligan(); r.snapshot(snap()); r.mulligan();
    r.recordHole(stats(4, 2, true, true));
    expect(r.mull).toEqual([2, 1]);
    expect(r.restartNine(1)).toBe(10);
    expect(r.current).toBe(10); expect(r.card(10)).toBeNull(); expect(r.card(1)!.strokes).toBe(5);
    expect(r.mull).toEqual([2, 3]);
    r.startHole(14); r.recordHole(stats(6, 3, false, false));
    expect(r.restartNine(0)).toBe(1);
    expect(r.card(1)).toBeNull(); expect(r.card(14)!.strokes).toBe(6);
    expect(r.mull).toEqual([3, 3]);
  });
  it("mulligans are 3 per nine: the Back 9 has its own 3", () => {
    const r = new Round(PARS);
    for (let i = 0; i < 3; i++) { r.snapshot(snap()); r.mulligan(); }
    expect(r.mulligans).toBe(0);
    r.startHole(10);
    expect(r.mulligans).toBe(3);
    r.snapshot(snap()); expect(r.canMulligan()).toBe(true);
    expect(nineOf(9)).toBe(0); expect(nineOf(10)).toBe(1); expect(nineOf(18)).toBe(1);
  });
});

describe("18-hole scorecard", () => {
  it("adds up Out, In and Total: strokes, to-par, putts, fairways (par 4/5 only) and GIR", () => {
    const r = new Round(PARS);
    const scores = [4, 5, 3, 4, 3, 6, 2, 5, 4, 5, 4, 2, 5, 4, 3, 6, 3, 5];
    scores.forEach((s, i) => { r.startHole(i + 1); r.recordHole(stats(s, 2, i % 2 === 0, s <= PARS[i]!)); });
    const out = r.totals(0), inn = r.totals(1), t = r.totals();
    expect(out.par).toBe(36); expect(out.strokes).toBe(36); expect(fmtToPar(out.toPar)).toBe("E");
    expect(inn.par).toBe(36); expect(inn.strokes).toBe(37); expect(fmtToPar(inn.toPar)).toBe("+1");
    expect(t.par).toBe(72); expect(t.strokes).toBe(73); expect(t.toPar).toBe(1);
    expect(t.played).toBe(18); expect(t.putts).toBe(36);
    expect(out.fairwayHoles + inn.fairwayHoles).toBe(t.fairwayHoles); expect(t.fairwayHoles).toBe(14);
    expect(out.fairways + inn.fairways).toBe(t.fairways);
    expect(t.gir).toBe(scores.filter((s, i) => s <= PARS[i]!).length);
    expect(r.isComplete()).toBe(true); expect(r.nineComplete(0)).toBe(true); expect(r.nineComplete(1)).toBe(true);
    expect(r.nextHole()).toBeNull();
    const rows = r.rows();
    expect(rows.length).toBe(18);
    expect(rows[11]!.fairwayHit).toBeNull(); expect(rows[11]!.toPar).toBe(-1); // birdie 2 on the par-3 12th
    expect(rows[15]!.toPar).toBe(1); // bogey 6 on the par-5 16th
  });
  it("reports to-par only over holes played and walks 9 -> 10 -> 18", () => {
    const r = new Round(PARS);
    r.recordHole(stats(6, 3, false, false));
    r.startHole(2); r.recordHole(stats(3, 1, true, true));
    expect(r.totals().toPar).toBe(1); expect(fmtToPar(-2)).toBe("-2");
    expect(r.nextHole()).toBe(3); expect(r.isComplete()).toBe(false);
    r.startHole(9); expect(r.nextHole()).toBe(10);
    r.startHole(18); expect(r.nextHole()).toBeNull();
    expect(r.nineComplete(0)).toBe(false);
  });
  it("needs 18 pars", () => { expect(() => new Round(F9)).toThrow(); });
});
