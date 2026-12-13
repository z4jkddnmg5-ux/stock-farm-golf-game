// AAA open-world verification shots (port 4765): node scripts/shots-aaa.mjs <base> [list]
// list: entrance,parking,hall,bar,range,pool,tennis,tee5  -> tmp-verify/aaa-<name>.png
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:4765/stock-farm-golf-game/";
const list = (process.argv[3] ?? "entrance,drive,parking,hall,bar,pool,range,tennis").split(",");
const out = new URL("../tmp-verify/", import.meta.url).pathname;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const SPAWN = { entrance: "entrance", parking: "parking", hall: "interior", bar: "interior", range: "range", pool: "pool", tennis: "tennis", tee5: "tee-5", drive: "entrance", horse: "entrance", cybertruck: "entrance", horses: "entrance", club: "parking", map: "parking" };
let bad = 0;
for (const item of list) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage(); page.setDefaultTimeout(400000);
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  await page.goto(base + "?explore=" + SPAWN[item], { waitUntil: "load" });
  await page.waitForFunction(() => window.__ow && window.__ow.active, null, { timeout: 240000 });
  await page.evaluate(() => window.__ow.world.ready);
  await page.waitForTimeout(6000); // hero .glb assets stream in after the world is playable
  await page.evaluate(([item, poolcam]) => {
    window.POOLCAM = poolcam;
    const ow = window.__ow;
    const road = ow.world.road;
    if (item === "entrance" || item === "drive" || item === "cybertruck" || item === "horses") {
      const a = item === "drive" ? 190 : item === "horses" ? 212 : item === "cybertruck" ? 120 : 3; const mov = item !== "entrance";
      if (item === "cybertruck") ow.toggleSkin();
      const p = road.pointAt(a); const v = ow.car.v; v.e = p.e; v.n = p.n; v.heading = p.heading; v.speed = mov ? 8 : 0; v.settle(ow.probe, 1); ow.camYaw = p.heading + (item === "drive" ? -40 : item === "horses" ? -58 : item === "cybertruck" ? -28 : -12); ow.camPitch = item === "entrance" ? 0.06 : 0.1; ow.camDragT = 30; ow.snapCam = true;
    }
    if (item === "parking" || item === "club") { ow.player.e = -352; ow.player.n = 1137; ow.player.heading = 236; ow.camYaw = 236; ow.camPitch = 0.12; ow.snapCam = true; }
    if (item === "bar") { ow.fp = { x: -0.6, z: -10.6, yaw: 0.12, pitch: -0.06 }; }
    if (item === "hall") { ow.fp = { x: 0, z: -0.9, yaw: 0, pitch: 0.12 }; }
    if (item === "range") { ow.act(); }
    if (item === "pool") { const pc = (window.POOLCAM || "").split(",").map(Number); if (pc.length === 4) { ow.player.e = pc[0]; ow.player.n = pc[1]; ow.player.heading = pc[2]; ow.camPitch = pc[3]; ow.camYaw = pc[2]; } else { ow.camYaw = ow.player.heading; ow.camPitch = 0.1; } ow.snapCam = true; }
    if (item === "tennis") { ow.act(); }
    if (item === "horse") { if (ow.car) ow.hopOut(true); const hs = ow.world.horseL.horses; const h = hs[1]; const ax = h.e + 7, an = h.n - 4; ow.player.e = ax; ow.player.n = an; const hd = Math.atan2(h.e - ax, h.n - an) * 180 / Math.PI; ow.player.heading = hd; ow.camYaw = hd; ow.camPitch = 0.12; ow.snapCam = true; }
    if (item === "map") ow.toggleMap();
  }, [item, process.env.POOLCAM || ""]);
  if (item === "hall" || item === "bar") await page.waitForFunction(() => window.__ow.interior && window.__ow.interior.hero, null, { timeout: 120000 }).catch(() => console.log("interior hero not loaded"));
  if (item === "range") { await page.waitForTimeout(800); await page.evaluate(() => window.__ow.swing()); await page.waitForTimeout(700); await page.evaluate(() => window.__ow.swing()); await page.waitForTimeout(3500); }
  if (item === "tennis") { await page.evaluate(() => window.__ow.swing()); await page.waitForTimeout(500); await page.evaluate(() => window.__ow.swing()); await page.waitForTimeout(700); }
  await page.waitForTimeout(3000);
  await page.screenshot({ path: out + "aaa-" + (process.env.OUTNAME || item) + ".png", timeout: 400000 });
  const m = await page.evaluate(() => ({ calls: window.__golf.world.renderer.info.render.calls, tris: window.__golf.world.renderer.info.render.triangles, stats: window.__ow.world.stats, where: window.__ow.where, ctl: window.__ow.ctl, zone: window.__ow.zone && window.__ow.zone.id }));
  const ok = !errs.length;
  if (!ok) bad++;
  console.log((ok ? "OK " : "BAD ") + item, JSON.stringify(m), errs.slice(0, 4).join(" | "));
  await ctx.close();
}
await browser.close();
console.log(bad ? "FAILURES " + bad : "all clean");
process.exit(bad ? 1 : 0);
