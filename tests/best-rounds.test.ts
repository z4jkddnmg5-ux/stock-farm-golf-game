import { describe, it, expect } from "vitest";
import { BEST_KEY, BEST_PER_FORMAT, compareRounds, loadBestRounds, newRoundId, sanitizeRound, submitRound, type BestRound } from "../src/best-rounds";

class Mem { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } }
const rd = (id: string, strokes: number, o: Partial<BestRound> = {}): BestRound => ({ id, date: new Date(2026, 11, 1 + (id.charCodeAt(0) % 20)).toISOString(), golfer: "tanner", tee: "gold", holes: 18, par: 72, strokes, toPar: strokes - 72, mulligans: 0, ...o });

describe("best rounds in localStorage (sf-best-rounds)", () => {
  it("starts empty and survives corrupt storage", () => {
    const s = new Mem();
    expect(loadBestRounds(s)).toEqual([]);
    s.setItem(BEST_KEY, "{not json"); expect(loadBestRounds(s)).toEqual([]);
    s.setItem(BEST_KEY, '{"a":1}'); expect(loadBestRounds(s)).toEqual([]);
    s.setItem(BEST_KEY, JSON.stringify([null, 5, { id: "x" }, rd("good", 80), { ...rd("bad", 80), strokes: "80" }, { ...rd("nan", 80), date: "nope" }]));
    expect(loadBestRounds(s).map((r) => r.id)).toEqual(["good"]);
  });
  it("saves a round with date, golfer and score, and ranks best first", () => {
    const s = new Mem();
    const a = submitRound(rd("a", 82, { golfer: "jake" }), s);
    expect(a.rank).toBe(1); expect(a.hadPrior).toBe(false); expect(a.newBest).toBe(false); // the first round is not a "new best"
    const b = submitRound(rd("b", 78, { golfer: "gino" }), s);
    expect(b.rank).toBe(1); expect(b.newBest).toBe(true); expect(b.hadPrior).toBe(true);
    const c = submitRound(rd("c", 90, { golfer: "conor" }), s);
    expect(c.rank).toBe(3); expect(c.newBest).toBe(false);
    const stored = JSON.parse(s.getItem(BEST_KEY)!) as BestRound[];
    expect(stored.map((r) => r.id)).toEqual(["b", "a", "c"]);
    expect(stored[0]).toMatchObject({ golfer: "gino", strokes: 78, toPar: 6, tee: "gold", holes: 18 });
    expect(typeof stored[0]!.date).toBe("string");
  });
  it("keeps only the top 5 per round length, and tells a round that missed", () => {
    const s = new Mem();
    for (const [i, st] of [80, 81, 82, 83, 84].entries()) submitRound(rd("r" + i, st), s);
    const miss = submitRound(rd("zz", 95), s);
    expect(miss.rank).toBeNull(); expect(miss.list).toHaveLength(BEST_PER_FORMAT);
    const hit = submitRound(rd("yy", 79), s);
    expect(hit.rank).toBe(1); expect(hit.list.map((r) => r.strokes)).toEqual([79, 80, 81, 82, 83]);
    expect(loadBestRounds(s).filter((r) => r.holes === 18)).toHaveLength(5);
  });
  it("18-hole and 9-hole rounds are listed separately", () => {
    const s = new Mem();
    submitRound(rd("a", 80), s);
    const n = submitRound(rd("n", 40, { holes: 9, par: 36, toPar: 4 }), s);
    expect(n.list).toHaveLength(1); expect(n.rank).toBe(1); expect(n.hadPrior).toBe(false);
    expect(loadBestRounds(s)).toHaveLength(2);
  });
  it("finishing the same round again keeps one entry (the better score)", () => {
    const s = new Mem();
    submitRound(rd("a", 80), s);
    submitRound(rd("same", 76), s);
    const worse = submitRound(rd("same", 90), s);
    expect(worse.list.filter((r) => r.id === "same")).toHaveLength(1);
    expect(worse.list.find((r) => r.id === "same")!.strokes).toBe(76);
    const better = submitRound(rd("same", 70), s);
    expect(better.list.find((r) => r.id === "same")!.strokes).toBe(70); expect(better.rank).toBe(1);
    expect(loadBestRounds(s)).toHaveLength(2);
  });
  it("ties rank by strokes, then the earlier round", () => {
    const a = rd("a", 80, { date: "2026-12-01T10:00:00.000Z" }), b = rd("b", 80, { date: "2026-12-02T10:00:00.000Z" });
    expect(compareRounds(a, b)).toBeLessThan(0);
    const s = new Mem(); submitRound(b, s); const r = submitRound(a, s);
    expect(r.rank).toBe(1);
    const s2 = new Mem(); submitRound(a, s2); const r2 = submitRound(b, s2);
    expect(r2.rank).toBe(2);
  });
  it("survives storage that throws (private mode)", () => {
    const bad = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("full"); } };
    const r = submitRound(rd("a", 80), bad);
    expect(r.rank).toBe(1); expect(r.list).toHaveLength(1);
    expect(loadBestRounds(bad)).toEqual([]);
    expect(submitRound(rd("a", 80), null).rank).toBe(1);
  });
  it("rejects malformed entries and ids are unique", () => {
    expect(sanitizeRound({ ...rd("a", 80), holes: 12 })).toBeNull();
    expect(sanitizeRound({ ...rd("a", 0) })).toBeNull();
    expect(sanitizeRound({ ...rd("a", 80), mulligans: -4 })!.mulligans).toBe(0);
    expect(newRoundId(1, 0.1)).not.toBe(newRoundId(2, 0.1));
    expect(submitRound({ ...rd("a", 80), holes: 7 as never }, new Mem()).rank).toBeNull();
  });
});
