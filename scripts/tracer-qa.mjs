// Tracer + replay QA: node scripts/tracer-qa.mjs <h1d|par3|range> [outdir]   (run under flock /tmp/stockfarm-browser.lock)
import { chromium } from "playwright-core";
const sc = process.argv[2] || "h1d";
const out = (process.argv[3] || "/workspace/sf-pr2-qa") + "/tracer-" + sc + "-" + (process.env.TAG || "");
const base = process.env.BASE || "http://127.0.0.1:5199/stock-farm-golf-game/";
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
page.on("framenavigated", (fr) => { if (fr === page.mainFrame()) console.log("NAV", fr.url()); });
process.on("uncaughtException", (e) => { console.log("FATAL", String(e).slice(0, 300), "errs:", JSON.stringify(errs)); process.exit(1); });
const G = (fn, arg) => page.evaluate(fn, arg);
const waitMode = (m, t = 240000) => page.waitForFunction((m) => window.__golf && window.__golf.mode === m, m, { timeout: t });
await page.goto(base, { waitUntil: "load" });
await page.waitForFunction(() => window.__golf && (window.__golf.mode === "intro" || window.__golf.mode === "aim"), null, { timeout: 240000 });
await G(() => window.__golf.world.ready);
if (sc === "range") { await G(() => window.__golf.practice("range")); await waitMode("aim"); }
else {
  await G(() => document.getElementById("start").click()); await waitMode("aim", 600000);
  const hole = { h1d: 1, par3: +(process.env.HOLE || 7) }[sc];
  if (hole !== 1) { await G((h) => window.__golf.loadHole(h), hole); await waitMode("aim", 600000).catch(() => {}); }
  if (sc === "par3") await G(() => window.__golf.setClub("7i"));
}
await G(() => window.__golf.world.ready);
await page.waitForTimeout(3000);
await G(() => { window.__manual = true; window.__now = performance.now() + 120000; });
const render = async () => G(() => { window.__now += 1000 / 30; const q = window.__rafq.splice(0); q.forEach((cb) => cb(window.__now)); });
const adv = async (n = 1) => G((n) => { for (let i = 0; i < n; i++) window.__golf.advance(1 / 30); }, n);
const snap = async (name) => { await render(); await page.screenshot({ path: out + name + ".png" }); console.log("  shot", name, JSON.stringify(await G(() => ({ mode: window.__golf.mode, tr: window.__golf.world.tracerInfo })))); };
await adv(60);
await snap("1-address");
const power = await G(() => { const g = window.__golf; return g.clubId === "D" ? 0.97 : g.recommended; });
await G((p) => window.__golf.strike(p, 0), power);
let n = 0, got = {};
const marks = [0.9, 1.8, 3.0, 4.5];
for (let i = 0; i < 900; i++) {
  await adv(1);
  const s = await G(() => ({ mode: window.__golf.mode, t: window.__golf.shotT }));
  if (s.mode === "flight") for (const m of marks) if (!got[m] && s.t > m) { got[m] = 1; await snap("2-flight-" + m); }
  if (s.mode !== "flight") break;
}
await adv(10); await snap("3-rest");
for (let i = 0; i < 80 && (await G(() => window.__golf.mode)) === "settle"; i++) await adv(1);
await adv(40); await snap("4-next-address");
if (process.env.REPLAY) await import("./tracer-qa-replay.mjs").then(async (m) => { const a = { G, adv, render, snap, page, out }; if (process.env.REPLAY !== "auto") await m.run(a); if (process.env.REPLAY === "auto" || process.env.AUTO) await m.runAuto(a); });
console.log("errors:", JSON.stringify(errs));
await browser.close();
