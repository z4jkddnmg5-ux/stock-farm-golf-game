import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";
import { Tanner, FULL_KEYS } from "../src/tanner";

describe("sculpted Tanner model asset", () => {
  it("ships a Draco-compressed .glb under 3 MB with a local decoder", () => {
    expect(existsSync("public/models/tanner.glb")).toBe(true);
    expect(statSync("public/models/tanner.glb").size).toBeLessThan(3 * 1024 * 1024);
    expect(readFileSync("public/models/tanner.glb").subarray(0, 4).toString()).toBe("glTF");
    expect(existsSync("public/models/draco/draco_decoder.wasm")).toBe(true);
    expect(existsSync("public/models/draco/draco_wasm_wrapper.js")).toBe(true);
  });
  it("new Tanner() stays synchronous and keeps the procedural stand-in in node", async () => {
    const t = new Tanner();
    expect(t.glb).toBeNull();
    expect(await t.modelReady).toBe(false);
    t.applyPose(FULL_KEYS.top);
    t.dispose();
  });
});
