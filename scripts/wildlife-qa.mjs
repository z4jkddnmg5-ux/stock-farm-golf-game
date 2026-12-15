// Wildlife QA: node scripts/wildlife-qa.mjs <plan> [outdir]  (run under flock /tmp/stockfarm-browser.lock; BASE = a static build)
// plan items: h15tee | h15fw | h17tee | h11putt | close15 | close17 | close11
import { chromium } from "playwright-core";
const out = (process.argv[3] || "/workspace/sf-wildlife-qa") + "/";
const base = process.env.BASE || "http://127.0.0.1:5521/stock-farm-golf-game/";
const W = +(process.env.W || 1280), H = +(process.env.H || 720), TAG = process.env.TAG || (W < H ? "phone" : "desk");
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: +(process.env.DPR || 1), isMobile: !!process.env.MOBILE, hasTouch: !!process.env.MOBILE });
const page = await ctx.newPage(); page.setDefaultTimeout(240000);
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)));
page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 200)); });
await page.addInitScript(() => {
  window.__rafq = []; window.__manual = false;
  const orig = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => { if (window.__manual) { window.__rafq.push(cb); return 0; } return orig(cb); };
});
const G = (fn, arg) => page.evaluate(fn, arg);
const hole = +(process.env.HOLE || 15);
await page.goto(base + "?fly=0&wild=1&hole=" + hole + (process.env.Q || ""), { waitUntil: "load" });
await page.waitForFunction(() => window.__golf && window.__golf.mode === "intro", null, { timeout: 240000 });
await G(() => window.__golf.world.ready);
await page.waitForTimeout(1500);
await G(() => document.getElementById("start").click());
await page.waitForTimeout(500);
// the GLB animals load asynchronously: wait (real time) until every actor on the hole has its model
await page.waitForFunction(() => { const i = window.__wildlife && window.__wildlife.info; return !i || i.every((a) => a.ready); }, null, { timeout: 60000, polling: 200 }).catch(() => console.log("models not ready"));
await G(() => { window.__manual = true; window.__now = performance.now() + 120000; });
const render = async (n = 2) => { const t = Date.now(); for (let i = 0; i < n; i++) { await page.waitForFunction(() => window.__rafq.length > 0, null, { timeout: 240000, polling: 50 }); await G(() => { window.__now += 1000 / 30; const q = window.__rafq.splice(0); q.forEach((cb) => cb(window.__now)); }); } if (n > 5) console.log("render", n, ((Date.now() - t) / n).toFixed(0) + "ms/frame"); };
const snap = async (name) => { await render(3); await page.screenshot({ path: out + name + "-" + TAG + ".png" }); console.log("shot", name, JSON.stringify(await G(() => ({ mode: window.__golf.mode, hole: window.__golf.courseHole, cam: window.__golf.world.camera.position.toArray().map((v) => +v.toFixed(1)), wild: window.__wildlife.info })))); };
const T0 = Date.now(); const lap = (m) => console.log("t+" + ((Date.now() - T0) / 1000).toFixed(0) + "s", m);
lap("loaded");
await render(+(process.env.WARM || 60)); lap("warm");
for (const p of (process.argv[2] || "h15tee").split(",")) {
  if (p === "plain") { await snap("plain"); lap("plain"); }
  else if (p === "h15tee") { await G((s) => window.__wildlife.set(s, false), +(process.env.S || 20)); await render(40); await snap("h15-tee"); }
  else if (p === "h15fw") {
    await G(() => window.__golf.placeBall(-28, -212)); await render(10);
    await G((s) => window.__wildlife.set(s, false), +(process.env.S || 14)); await render(+(process.env.N || 45)); await snap("h15-fairway");
  } else if (p === "h17tee") { await render(30); await snap("h17-tee"); }
  else if (p === "h11putt") {
    const sp = await G(() => window.__golf.findSpot("green", 5, 9)); await G((q) => window.__golf.placeBall(q.x, q.z), sp); await render(+(process.env.N || 40)); await snap("h11-putt");
  } else if (p.startsWith("close")) {
    await G(() => { const w = window.__golf.world, a = w.wildlife.actors[0], r = a.model.root.position, V = r.constructor, yaw = -a.model.root.rotation.y;
      const side = +(window.__closeSide || 1), d = a.species === "grizzly" ? 5 : 7;
      const cx = r.x + Math.cos(yaw + side * 1.25) * d, cz = r.z + Math.sin(yaw + side * 1.25) * d;
      w.setCamera(new V(cx, r.y + 1.4, cz), new V(r.x, r.y + (a.species === "grizzly" ? 0.6 : 1.2), r.z), true);
      for (const id of ["hud", "controls", "side"]) document.getElementById(id)?.style.setProperty("visibility", "hidden"); });
    await render(4); await snap("close" + hole);
  }
}
console.log("errors", JSON.stringify(errs.slice(0, 5)));
await browser.close();
