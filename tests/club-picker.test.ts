import { describe, it, expect } from "vitest";
import { ClubPickerState, bagFor, numberKeyIndex } from "../src/club-picker";
import { CLUBS } from "../src/physics";

const aim = (gameMode: "round" | "range" | "putting" = "round") => ({ mode: "aim", gameMode, overlay: false });

describe("club picker bag", () => {
  it("18 holes from the tee: whole bag including driver and putter", () => {
    expect(bagFor(CLUBS, "round", "tee").map((c) => c.id)).toEqual(CLUBS.map((c) => c.id));
  });
  it("18 holes off the tee: no driver", () => {
    const b = bagFor(CLUBS, "round", "fairway").map((c) => c.id);
    expect(b).not.toContain("D"); expect(b).toContain("P"); expect(b[0]).toBe("3W");
  });
  it("range: no putter", () => {
    const b = bagFor(CLUBS, "range", "tee").map((c) => c.id);
    expect(b).toContain("D"); expect(b).not.toContain("P");
  });
  it("putting green: nothing to pick", () => {
    expect(bagFor(CLUBS, "putting", "green")).toEqual([]);
  });
  it("carries come from the club model", () => {
    expect(bagFor(CLUBS, "round", "tee").find((c) => c.id === "7i")!.carryYd).toBe(CLUBS.find((c) => c.id === "7i")!.carryYd);
  });
});

describe("club picker state", () => {
  it("starts closed and opens at address", () => {
    const s = new ClubPickerState();
    expect(s.open).toBe(false);
    expect(s.tryOpen(aim())).toBe(true);
    expect(s.open).toBe(true);
    expect(s.tryOpen(aim())).toBe(false);
  });
  it("does not open on the putting green, outside aim, or under an overlay", () => {
    const s = new ClubPickerState();
    expect(s.tryOpen(aim("putting"))).toBe(false);
    for (const mode of ["swing", "flight", "settle", "intro", "fly", "done", "loading"]) expect(s.tryOpen({ mode, gameMode: "round", overlay: false })).toBe(false);
    expect(s.tryOpen({ mode: "aim", gameMode: "round", overlay: true })).toBe(false);
    expect(s.open).toBe(false);
    expect(s.tryOpen(aim("range"))).toBe(true);
  });
  it("close reports whether it was open", () => {
    const s = new ClubPickerState();
    expect(s.close()).toBe(false);
    s.tryOpen(aim());
    expect(s.close()).toBe(true);
    expect(s.open).toBe(false);
  });
  it("select picks a bag club and closes; ignores clubs not in the bag or when closed", () => {
    const s = new ClubPickerState();
    const bag = bagFor(CLUBS, "round", "fairway");
    expect(s.select("7i", bag)).toBeNull();
    s.tryOpen(aim());
    expect(s.select("D", bag)).toBeNull();
    expect(s.open).toBe(true);
    expect(s.select("7i", bag)).toBe("7i");
    expect(s.open).toBe(false);
  });
  it("no swing while open", () => {
    const s = new ClubPickerState();
    expect(s.swingAllowed()).toBe(true);
    s.tryOpen(aim());
    expect(s.swingAllowed()).toBe(false);
    s.select("PW", bagFor(CLUBS, "round", "tee"));
    expect(s.swingAllowed()).toBe(true);
    s.tryOpen(aim()); s.close();
    expect(s.swingAllowed()).toBe(true);
  });
  it("number keys map 1-9 to the first nine clubs and 0 to the tenth", () => {
    expect(numberKeyIndex("Digit1")).toBe(0);
    expect(numberKeyIndex("Digit9")).toBe(8);
    expect(numberKeyIndex("Digit0")).toBe(9);
    expect(numberKeyIndex("Numpad3")).toBe(2);
    expect(numberKeyIndex("KeyC")).toBe(-1);
    expect(numberKeyIndex("Space")).toBe(-1);
  });
});
