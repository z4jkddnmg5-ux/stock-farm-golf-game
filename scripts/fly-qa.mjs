// Hole flyover QA: node scripts/fly-qa.mjs <hole> [outdir]   (run under flock /tmp/stockfarm-browser.lock; BASE = a static build)
import { chromium } from "playwright-core";
const hole = +(process.argv[2] || 1);
const out = (process.argv[3] || "/workspace/sf-fly-qa") + "/fly-h" + hole + (process.env.TAG ? "-" + process.env.TAG : "");
const base = process.env.BASE || "http://127.0.0.1:5481/stock-farm-golf-game/";
const W = +(process.env.W || 1280), H = +(process.env.H || 720);
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: W, height: H } });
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
await page.goto(base + "?fly=1&hole=" + hole, { waitUntil: "load" });
await page.waitForFunction(() => window.__golf && window.__golf.mode === "intro", null, { timeout: 240000 });
await G(() => window.__golf.world.ready);
await page.waitForTimeout(2500);
await G(() => { window.__manual = true; window.__now = performance.now() + 120000; });
const render = async () => G(() => { window.__now += 1000 / 30; const q = window.__rafq.splice(0); q.forEach((cb) => cb(window.__now)); });
const st = () => G(() => ({ mode: window.__golf.mode, phase: window.__fly.phase, t: +window.__fly.t.toFixed(2), dur: +window.__fly.dur.toFixed(2), cam: window.__golf.world.camera.position.toArray().map((v) => +v.toFixed(1)), fade: document.getElementById("fly-fade")?.style.opacity, card: document.querySelector(".fly-card")?.style.opacity }));
const snap = async (name) => { await render(); await render(); await page.screenshot({ path: out + "-" + name + ".png" }); console.log("shot", name, JSON.stringify(await st())); };
await G(() => document.getElementById("start").click());
console.log("start", JSON.stringify(await st()));
const plan = (process.env.PLAN || "0.15,1.6,3.4,5.0,hold,in,tee").split(",");
let el = 0;
for (const p of plan) {
  if (p === "hold") { for (let i = 0; i < 400 && (await G(() => window.__fly.phase)) === "fly"; i++) await G(() => window.__fly.advance(1 / 30)); await G(() => window.__fly.advance(0.2)); }
  else if (p === "in") { for (let i = 0; i < 400 && (await G(() => window.__fly.phase)) !== "in"; i++) await G(() => window.__fly.advance(1 / 30)); await G(() => window.__fly.advance(0.15)); }
  else if (p === "tee") { for (let i = 0; i < 400 && (await G(() => window.__fly.phase)) !== null; i++) await G(() => window.__fly.advance(1 / 30)); await G(() => window.__golf.advance(1)); }
  else { const t = +p; await G((d) => window.__fly.advance(d), Math.max(0, t - el)); el = t; }
  await snap(p);
}
console.log("played", JSON.stringify(await G(() => window.__fly.played)), "mode", await G(() => window.__golf.mode));
console.log("errors:", JSON.stringify(errs));
await browser.close();
