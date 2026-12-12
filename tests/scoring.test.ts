import { describe, it, expect } from "vitest";
import { scoreName, scoreToPar, celebrates, isGir } from "../src/scoring";
describe("Par 4 scoring", () => {
  it("labels every score", () => {
    expect(scoreName(1, 4)).toBe("Hole in One");
    expect(scoreName(2, 5)).toBe("Albatross");
    expect(scoreName(2, 4)).toBe("Eagle");
    expect(scoreName(3, 4)).toBe("Birdie");
    expect(scoreName(4, 4)).toBe("Par");
    expect(scoreName(5, 4)).toBe("Bogey");
    expect(scoreName(6, 4)).toBe("Double Bogey");
    expect(scoreName(7, 4)).toBe("Triple Bogey");
    expect(scoreName(9, 4)).toBe("+5");
  });
  it("to-par strings, celebrations and GIR", () => {
    expect(scoreToPar(4, 4)).toBe("E"); expect(scoreToPar(3, 4)).toBe("-1"); expect(scoreToPar(6, 4)).toBe("+2");
    expect(celebrates(3, 4)).toBe("big"); expect(celebrates(4, 4)).toBe("good"); expect(celebrates(5, 4)).toBe("none");
    expect(isGir(2, 4)).toBe(true); expect(isGir(3, 4)).toBe(false);
  });
});
