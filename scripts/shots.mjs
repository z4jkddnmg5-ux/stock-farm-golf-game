// Quick visual pass harness: node scripts/shots.mjs <base> <prefix> [list]
// list items: m-tee-N (mobile tee), d-tee-N (desktop tee), d-flight-N (desktop mid-flight), m-putt-N / d-putt-N (green putt view)
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:4317/stock-farm-golf-game/";
const prefix = process.argv[3] ?? "gfx";
const list = (process.argv[4] ?? "m-tee-1,m-tee-5,m-tee-9,d-tee-2,d-flight-5,m-putt-1").split(",");
const out = new URL("../tmp-verify/", import.meta.url).pathname;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let bad = 0;
for (const item of list) {
  const [dev, kind, n] = item.split("-");
  const mob = dev === "m";
  const ctx = await browser.newContext({ viewport: mob ? { width: 390, height: 844 } : { width: 1280, height: 800 }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
  const page = await ctx.newPage();
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  await page.goto(base + "?demo=" + (kind === "putt" ? "putt" : "tee") + "&hole=" + n, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__golf && window.__golf.mode === "aim", null, { timeout: 120000 });
  await page.waitForTimeout(kind === "putt" ? 4500 : 3500);
  if (kind === "land") {
    await page.evaluate(() => window.__golf.strike(0.95, 0));
    await page.waitForFunction(() => { const s = window.__golf.shot; return s && s.events.some((e) => e.startsWith("land")); }, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(45000);
  }
  if (kind === "flight") {
    await page.evaluate(() => window.__golf.strike(0.95, 0));
    await page.waitForTimeout(16000);
  }
  const fps = await page.evaluate(() => new Promise((res) => { let f = 0; const t0 = performance.now(); const go = () => { f++; if (performance.now() - t0 < 2000) requestAnimationFrame(go); else res(Math.round(f / ((performance.now() - t0) / 1000))); }; requestAnimationFrame(go); }));
  await page.screenshot({ path: out + prefix + "-" + item + ".png" });
  const m = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth, frame: window.__frame, calls: window.__golf.world.renderer.info.render.calls, tris: window.__golf.world.renderer.info.render.triangles }));
  const ok = !errs.length && m.sh <= m.ih && m.sw <= m.iw;
  if (!ok) bad++;
  console.log((ok ? "OK " : "BAD ") + item, JSON.stringify({ ...m, swiftshaderFps: fps }), errs.slice(0, 3).join(" | "));
  await ctx.close();
}
await browser.close();
console.log(bad ? "FAILURES " + bad : "all clean");
process.exit(bad ? 1 : 0);
