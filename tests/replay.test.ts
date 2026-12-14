import { describe, it, expect } from "vitest";
import { DEFAULT_PREFS, KEY_AUTO, KEY_SLOWMO, ReplayClock, StateGuard, THREE_FT, freezeRecord, isGreatShot, loadReplayPrefs, saveReplayPrefs, slowmoScale, type ShotRecord } from "../src/replay";
import { flatCourse, simulateShot } from "../src/physics";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

describe("replay preferences (localStorage)", () => {
  it("default: auto replay on, slow-mo off", () => { expect(loadReplayPrefs(mem())).toEqual({ auto: true, slowmo: false }); expect(DEFAULT_PREFS.auto).toBe(true); });
  it("persist both toggles", () => {
    const st = mem();
    saveReplayPrefs({ auto: false, slowmo: true }, st);
    expect(st.m.get(KEY_AUTO)).toBe("0"); expect(st.m.get(KEY_SLOWMO)).toBe("1");
    expect(loadReplayPrefs(st)).toEqual({ auto: false, slowmo: true });
  });
  it("survive a missing or throwing storage", () => {
    expect(loadReplayPrefs(null)).toEqual(DEFAULT_PREFS);
    const bad = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
    expect(loadReplayPrefs(bad)).toEqual(DEFAULT_PREFS);
    expect(() => saveReplayPrefs({ auto: false, slowmo: false }, bad)).not.toThrow();
  });
});

describe("great shots", () => {
  const base = { club: "7i", holed: false, inRound: true, penalty: false, startToPinM: 150, endToPinM: 20 };
  it("holed full shots always replay (eagles, albatross, aces)", () => { expect(isGreatShot({ ...base, holed: true })).toBe(true); expect(isGreatShot({ ...base, holed: true, startToPinM: 5, endToPinM: 0 })).toBe(true); });
  it("an approach inside 3 ft from more than 100 yds replays", () => {
    expect(isGreatShot({ ...base, endToPinM: THREE_FT - 0.01 })).toBe(true);
    expect(isGreatShot({ ...base, startToPinM: 101 * 0.9144, endToPinM: 0.8 })).toBe(true);
  });
  it("not from 100 yds or closer, not beyond 3 ft, not putts, not penalties, not on the range", () => {
    expect(isGreatShot({ ...base, startToPinM: 100 * 0.9144, endToPinM: 0.5 })).toBe(false);
    expect(isGreatShot({ ...base, endToPinM: THREE_FT + 0.05 })).toBe(false);
    expect(isGreatShot({ ...base, club: "P", holed: true })).toBe(false);
    expect(isGreatShot({ ...base, penalty: true, endToPin: 0.2 } as never)).toBe(false);
    expect(isGreatShot({ ...base, inRound: false, endToPinM: 0.3 })).toBe(false);
  });
});

describe("slow motion", () => {
  it("is exactly 1x when off", () => { for (const t of [-2, -0.3, 0, 0.4, 3]) expect(slowmoScale(t, false)).toBe(1); });
  it("dips to 0.2x through the strike and recovers to 1x", () => {
    expect(slowmoScale(-1, true)).toBe(1); expect(slowmoScale(0, true)).toBeCloseTo(0.2, 5); expect(slowmoScale(0.3, true)).toBeCloseTo(0.2, 5); expect(slowmoScale(1.5, true)).toBe(1);
    let prev = 1; for (let t = -0.55; t <= -0.2; t += 0.01) { const k = slowmoScale(t, true); expect(k).toBeLessThanOrEqual(prev + 1e-9); prev = k; }
  });
  it("the clock adds less sim time than real time, and reaches impact", () => {
    const on = new ReplayClock(1.5, true), off = new ReplayClock(1.5, false);
    let real = 0; while (on.g < 1.6) { on.step(1 / 60); real += 1 / 60; }
    while (off.g < 1.6) off.step(1 / 60);
    expect(real).toBeGreaterThan(off.g + 0.3); expect(real).toBeLessThan(off.g + 4);
  });
});

describe("a replay leaves the game exactly as it found it", () => {
  // a fake game with the same kind of state main.ts keeps; the "replay" below rewrites all of it, the way the borrowed flight machinery does
  const game = { mode: "aim", ball: { x: 10, y: 1, z: -250 }, yaw: 0.02, club: "7i", lie: "fairway", strokes: 3, stats: { strokes: 3, putts: 0, gir: false }, shotT: 0, shot: { id: "next" } as object | null, camMode: "play", settleT: 0.7 };
  const guard = new StateGuard({
    mode: { get: () => game.mode, set: (v) => { game.mode = v as string; } }, ball: { get: () => game.ball, set: (v) => { game.ball = v as typeof game.ball; } },
    yaw: { get: () => game.yaw, set: (v) => { game.yaw = v as number; } }, club: { get: () => game.club, set: (v) => { game.club = v as string; } },
    lie: { get: () => game.lie, set: (v) => { game.lie = v as string; } }, strokes: { get: () => game.strokes, set: (v) => { game.strokes = v as number; } },
    stats: { get: () => game.stats, set: (v) => { game.stats = v as typeof game.stats; } }, shotT: { get: () => game.shotT, set: (v) => { game.shotT = v as number; } },
    shot: { get: () => game.shot, set: (v) => { game.shot = v as object | null; }, byRef: true }, camMode: { get: () => game.camMode, set: (v) => { game.camMode = v as string; } },
    settleT: { get: () => game.settleT, set: (v) => { game.settleT = v as number; } },
  });
  it("restores every borrowed field, even when the replay is skipped half way", () => {
    const before = JSON.stringify(game), shotRef = game.shot;
    guard.capture();
    game.mode = "flight"; game.ball = { x: 0, y: 0, z: 0 }; game.yaw = -0.4; game.club = "D"; game.lie = "tee"; game.strokes += 1; game.stats.putts = 9; game.stats.strokes = 99;
    game.shotT = 2.2; game.shot = { id: "replayed" }; game.camMode = "overhead"; game.settleT = -1;
    expect(guard.changed().sort()).toEqual(["ball", "camMode", "club", "lie", "mode", "settleT", "shot", "shotT", "stats", "strokes", "yaw"]);
    guard.restore();
    expect(JSON.stringify(game)).toBe(before);
    expect(game.shot).toBe(shotRef);
    expect(guard.changed()).toEqual([]);
  });
  it("restoring does not alias the saved copy (a second replay still restores the original)", () => {
    guard.capture(); game.stats.putts = 5; game.ball.x = 77; guard.restore();
    game.stats.putts = 6; game.ball.x = 78; guard.restore(); // restoring twice must give the same original back
    expect(game.stats.putts).toBe(0); expect(game.ball.x).toBe(10);
  });
  it("the recorded shot is frozen: playing it back cannot alter it", () => {
    const r = simulateShot(flatCourse, { x: 0, y: 0, z: 0 }, { club: "7i", power: 0.9, accuracy: 0, yaw: 0, wind: { x: 0, z: 0 }, lie: "fairway" }, { seed: 1 });
    const rec: ShotRecord = { hole: 1, gameMode: "round", club: "7i", power: 0.9, yaw: 0, lie: "fairway", start: { x: 0, y: 0, z: 0 }, pin: { x: 0, y: 0, z: -150 }, result: r, holed: r.holed };
    const frozen = freezeRecord(rec);
    expect(() => { (frozen as { yaw: number }).yaw = 1; }).toThrow();
    expect(() => { (frozen.start as { x: number }).x = 5; }).toThrow();
    const snap = JSON.stringify(frozen);
    for (let t = 0; t < r.duration; t += 0.05) { const i = r.path.findIndex((p) => p.t >= t); void r.path[Math.max(0, i)]; } // sampling is read-only
    expect(JSON.stringify(frozen)).toBe(snap);
  });
});
