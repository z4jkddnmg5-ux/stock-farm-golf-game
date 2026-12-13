import { describe, it, expect, vi } from "vitest";
import { bust, within } from "../src/openworld/net";

describe("open-world loading guards", () => {
  it("bust() appends a build id to unhashed asset urls", () => {
    expect(bust("/x/world.json")).toMatch(/^\/x\/world\.json\?v=.+/);
    expect(bust("/x/a.glb?z=1")).toMatch(/\?z=1&v=.+/);
  });
  it("within() resolves the fallback instead of hanging on a stalled promise", async () => {
    vi.useFakeTimers();
    const p = within(new Promise<number>(() => {}), 1000, -1);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await p).toBe(-1);
    vi.useRealTimers();
  });
  it("within() resolves the fallback when the promise rejects, and the value when it resolves", async () => {
    expect(await within(Promise.reject(new Error("boom")), 1000, "fb")).toBe("fb");
    expect(await within(Promise.resolve("ok"), 1000, "fb")).toBe("ok");
  });
});
