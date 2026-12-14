// Dump the VR v7.2 flyover camera path (per frame [x,y,z,pitch,yaw,agl,clr]) for holes: node scripts/vrq-flypaths.mjs 1,2,5,18 out.json
import { chromium } from "playwright-core";
import fs from "node:fs";
const holes = (process.argv[2] ?? "1").split(",").map(Number), out = process.argv[3] ?? "/workspace/sf-pr2-qa/vrq/flypaths.json";
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const res = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : {};
for (const h of holes) {
  const p = await b.newPage({ viewport: { width: 360, height: 640 } });
  await p.goto("http://localhost:4391/?hole=" + h, { timeout: 120000 });
  await p.waitForFunction(() => typeof window.__path === "function", null, { timeout: 120000 });
  res[h] = await p.evaluate(() => window.__path());
  console.log("hole", h, res[h].length);
  await p.close();
}
fs.writeFileSync(out, JSON.stringify(res));
await b.close();
