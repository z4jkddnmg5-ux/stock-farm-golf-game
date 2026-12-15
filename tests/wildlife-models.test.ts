import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const glb = (f: string) => {
  const b = readFileSync(new URL("../public/models/wildlife/" + f, import.meta.url));
  const jl = b.readUInt32LE(12);
  return { size: b.length, json: JSON.parse(b.subarray(20, 20 + jl).toString("utf8")) as { asset: { copyright?: string; extras?: { license?: string; title?: string } }; animations?: { name: string }[]; extensionsUsed?: string[] } };
};
const FILES = { "grizzly-bear.glb": "Grizzly Bear", "bull-moose.glb": "Bull Moose", "bull-elk.glb": "Bull Elk" } as const;

describe("wildlife models (vinish.dev, CC BY 4.0)", () => {
  for (const [f, title] of Object.entries(FILES)) {
    it(f + ": compressed, Idle + Walk clips, licence kept in the file", () => {
      const g = glb(f);
      expect(g.size).toBeLessThan(600_000); // phone friendly
      expect(g.json.extensionsUsed).toContain("EXT_meshopt_compression");
      const names = (g.json.animations ?? []).map((a) => a.name);
      expect(names).toContain("Idle"); expect(names).toContain("Walk");
      expect(g.json.asset.extras?.license).toBe("CC BY 4.0");
      expect(g.json.asset.extras?.title).toBe(title);
    });
  }
  it("each model is credited in About, in the licence's form", () => {
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const about = html.slice(html.indexOf('id="about"'), html.indexOf('id="complete"'));
    for (const title of Object.values(FILES)) expect(about).toContain('"' + title + '" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0');
  });
});
