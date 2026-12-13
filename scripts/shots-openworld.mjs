// Open-world verification shots: node scripts/shots-openworld.mjs <base> [list]
// list: entrance,parking,hall,bar,range,pool,tennis,tee5  -> tmp-verify/openworld-<name>.png
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:4761/stock-farm-golf-game/";
const list = (process.argv[3] ?? "entrance,parking,hall,bar,range,pool").split(",");
const out = new URL("../tmp-verify/", import.meta.url).pathname;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const SPAWN = { entrance: "entrance", parking: "parking", hall: "interior", bar: "interior", range: "range", pool: "pool", tennis: "tennis", tee5: "tee-5", drive: "entrance", club: "parking", map: "parking" };
let bad = 0;
for (const item of list) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  await page.goto(base + "?explore=" + SPAWN[item], { waitUntil: "load" });
  await page.waitForFunction(() => window.__ow && window.__ow.active, null, { timeout: 240000 });
  await page.evaluate(() => window.__ow.world.ready);
  await page.waitForTimeout(2500);
  await page.evaluate((item) => {
    const ow = window.__ow;
    const road = ow.world.road;
    if (item === "entrance" || item === "drive") {
      const a = item === "drive" ? 1900 : 380;
      const p = road.pointAt(a); const v = ow.car.v; v.e = p.e; v.n = p.n; v.heading = p.heading; v.speed = 12; v.settle(ow.probe, 1); ow.camYaw = p.heading; ow.snapCam = true;
    }
    if (item === "parking" || item === "club") { ow.player.e = -384; ow.player.n = 1136; ow.player.heading = 206; ow.camYaw = 206; ow.camPitch = 0.14; ow.snapCam = true; }
    if (item === "bar") { ow.fp = { x: -0.6, z: -10.6, yaw: 0.12, pitch: -0.06 }; }
    if (item === "hall") { ow.fp = { x: 0, z: -0.9, yaw: 0, pitch: 0.12 }; }
    if (item === "range") { ow.act(); }
    if (item === "pool") { ow.camYaw = ow.player.heading; ow.camPitch = 0.3; ow.snapCam = true; }
    if (item === "tennis") { ow.act(); }
    if (item === "map") ow.toggleMap();
  }, item);
  if (item === "range") { await page.waitForTimeout(800); await page.evaluate(() => window.__ow.swing()); await page.waitForTimeout(700); await page.evaluate(() => window.__ow.swing()); await page.waitForTimeout(3500); }
  if (item === "tennis") { await page.evaluate(() => window.__ow.swing()); await page.waitForTimeout(500); await page.evaluate(() => window.__ow.swing()); await page.waitForTimeout(700); }
  await page.waitForTimeout(3000);
  await page.screenshot({ path: out + "openworld-" + item + ".png" });
  const m = await page.evaluate(() => ({ calls: window.__golf.world.renderer.info.render.calls, tris: window.__golf.world.renderer.info.render.triangles, stats: window.__ow.world.stats, where: window.__ow.where, ctl: window.__ow.ctl, zone: window.__ow.zone && window.__ow.zone.id }));
  const ok = !errs.length;
  if (!ok) bad++;
  console.log((ok ? "OK " : "BAD ") + item, JSON.stringify(m), errs.slice(0, 4).join(" | "));
  await ctx.close();
}
await browser.close();
console.log(bad ? "FAILURES " + bad : "all clean");
process.exit(bad ? 1 : 0);
