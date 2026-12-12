// Mini-Camp verification: hub, 4 drills, scoring, summary + personal best, GPU cleanup, round restore. Screenshots in tmp-verify/.
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:4391/stock-farm-golf-game/";
const out = process.argv[3] ?? new URL("../tmp-verify/", import.meta.url).pathname;
const only = process.argv[4] ?? "all";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log((ok ? "PASS " : "FAIL ") + name, JSON.stringify(extra ?? {})); };
const T = { timeout: 240000 };
async function session(label, viewport, mobile) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  const shot = (f) => page.screenshot({ path: out + "mc-" + label + "-" + f + ".png", timeout: 240000 });
  const dbg = () => page.evaluate(() => window.__golf.minicamp.debug);
  const mem = () => page.evaluate(() => ({ ...window.__golf.world.renderer.info.memory, hole: window.__golf.hole, mode: window.__golf.mode }));
  const waitAim = () => page.waitForFunction(() => window.__golf.mode === "aim" && !document.getElementById("loading").classList.contains("hide") === false, null, T);
  const settle = (ms = 700) => page.waitForTimeout(ms);
  const fire = async (p, a = 0) => {
    await page.evaluate(([p, a]) => { const g = window.__golf; g.strike(p ?? g.recommended, a); }, [p, a]);
    await page.waitForFunction(() => window.__golf.mode === "flight", null, T);
    await page.evaluate(() => window.__golf.finish());
    await page.waitForFunction(() => window.__golf.mode !== "flight", null, T);
  };
  const nextAim = (prevShot) => page.waitForFunction((ps) => { const g = window.__golf; return g.mode === "aim" && g.minicamp.debug.shot !== ps; }, prevShot, T);
  await page.goto(base + "?hole=5", { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__golf && window.__golf.mode === "intro", null, T);
  await settle(800);
  await shot("intro");
  // start a real stroke-play hole and take one shot so we can prove the round is restored afterwards
  await page.click("#start");
  await page.waitForFunction(() => window.__golf.mode === "aim", null, T);
  await page.evaluate(() => window.__golf.strike(0.9, 0));
  await page.waitForFunction(() => window.__golf.mode === "flight", null, T);
  await page.evaluate(() => window.__golf.finish());
  await page.waitForFunction(() => window.__golf.mode === "settle" || window.__golf.mode === "aim" || window.__golf.mode === "done", null, T);
  await page.waitForFunction(() => window.__golf.mode === "aim" || window.__golf.mode === "done", null, T);
  const before = await page.evaluate(() => ({ hole: window.__golf.hole, strokes: window.__golf.strokes, ball: window.__golf.ball, mode: window.__golf.mode }));
  const mem0 = await mem();
  check(label + ": Mini-Camp launcher is on the top HUD", await page.isVisible("#btn-minicamp"));
  await page.click("#btn-minicamp");
  await settle(500);
  const hub = await page.evaluate(() => ({ n: document.querySelectorAll("#mc-grid .mc-drill").length, vis: !document.getElementById("mc-hub").classList.contains("hide"), names: [...document.querySelectorAll(".mc-dt b")].map((e) => e.textContent) }));
  check(label + ": hub shows the 4 drills", hub.n === 4 && hub.vis, hub);
  await shot("hub");

  // ---- Pin Seeker ----
  await page.click(".mc-drill[data-drill=pin]");
  await page.waitForFunction(() => window.__golf.mode === "aim" && window.__golf.minicamp.debug.active && window.__golf.courseHole === 7, null, T);
  await settle(1500);
  await shot("pin-address");
  await page.click("#btn-green");
  await settle(5000);
  const d1 = await dbg();
  check(label + ": Pin Seeker rings + beacon + labels built on Hole 7", d1.layer.rings === 1 && d1.layer.objects >= 10, d1);
  await shot("pin-rings");
  await page.click("#btn-green");
  let last = d1.shot;
  for (let i = 0; i < 5; i++) {
    await fire(null, 0);
    await settle(i === 0 ? 450 : 50);
    if (i === 0) await shot("pin-score");
    const d = await dbg();
    if (d.done) break;
    await nextAim(last); last = (await dbg()).shot;
    await settle(300);
  }
  await page.waitForFunction(() => !document.getElementById("mc-summary").classList.contains("hide"), null, T);
  await settle(900);
  const sum = await page.evaluate(() => ({ score: document.getElementById("mc-sum-score").textContent, title: document.getElementById("mc-sum-title").textContent, lines: document.querySelectorAll("#mc-sum-lines div").length, best: localStorage.getItem("stockfarm.minicamp.v1") }));
  check(label + ": Pin Seeker runs 5 shots to a summary card and saves the personal best", sum.lines === 5 && sum.best && JSON.parse(sum.best).pin, sum);
  await shot("pin-summary");

  // ---- Bitterroot Target Range ----
  await page.click("#mc-sum-hub");
  await page.click(".mc-drill[data-drill=range]");
  await page.waitForFunction(() => window.__golf.mode === "aim" && window.__golf.minicamp.debug.drill === "range" && window.__golf.courseHole === 18, null, T);
  await settle(2000);
  const r1 = await dbg();
  check(label + ": Target Range: 3 tiered zones, 3 boards, gates on the 18th tee", r1.zones === 3 && r1.boards === 3, r1);
  await shot("range-address");
  await page.click("#btn-over");
  await settle(1800);
  await shot("range-map");
  await page.click("#btn-over");
  // pure drive at full power down the reference line: should thread a gate / smash a board
  await page.evaluate(() => window.__golf.strike(1, 0));
  await page.waitForFunction(() => window.__golf.mode === "flight", null, T);
  await page.waitForFunction(() => window.__golf.shotT > 1.1, null, T);
  await shot("range-flight");
  await page.evaluate(() => window.__golf.finish());
  await page.waitForFunction(() => window.__golf.mode !== "flight", null, T);
  await settle(350);
  await shot("range-score");
  const r2 = await dbg();
  check(label + ": a pure full drive scores on the range", r2.total > 0, r2);

  // ---- Sand ----
  await page.click("#mc-hud-exit");
  await settle(300);
  await page.click(".mc-drill[data-drill=sand]");
  await page.waitForFunction(() => window.__golf.mode === "aim" && window.__golf.minicamp.debug.drill === "sand" && window.__golf.courseHole === 3, null, T);
  await settle(1500);
  const lieS = await page.evaluate(() => document.getElementById("hud-lie").textContent);
  check(label + ": Sand Gauntlet starts in a real Hole 3 bunker", lieS === "Bunker", { lieS });
  await shot("sand");
  await fire(null, 0);
  await settle(400);
  const s2 = await dbg();
  check(label + ": bunker shot scored", typeof s2.total === "number", s2);

  // ---- Putting ----
  await page.click("#mc-hud-exit");
  await settle(300);
  await page.click(".mc-drill[data-drill=putt]");
  await page.waitForFunction(() => window.__golf.mode === "aim" && window.__golf.minicamp.debug.drill === "putt" && window.__golf.courseHole === 18, null, T);
  await settle(1500);
  await shot("putt");
  const p1 = await dbg();
  check(label + ": clutch putting shot clock is running", p1.clock < 15 && p1.clock > 0, p1);
  await page.waitForFunction(() => window.__golf.minicamp.debug.shot !== "Putt 1 / 5 · 10 ft" || window.__golf.minicamp.debug.last === "SHOT CLOCK!", null, { timeout: 60000 });
  const p2 = await dbg();
  check(label + ": shot clock expiry counts as a miss and re-racks", p2.last === "SHOT CLOCK!", p2);

  // ---- exit + cleanup + restore ----
  await page.waitForFunction(() => window.__golf.mode === "aim", null, T);
  await page.click("#mc-hud-exit");
  await settle(300);
  await page.click("#mc-hub-close");
  await page.waitForFunction((h) => window.__golf.hole === h && (window.__golf.mode === "aim" || window.__golf.mode === "done"), before.hole, T);
  await settle(800);
  const after = await page.evaluate(() => ({ hole: window.__golf.hole, strokes: window.__golf.strokes, ball: window.__golf.ball, mode: window.__golf.mode, hud: document.getElementById("hud-hole").textContent, mcOn: document.body.classList.contains("mc-on"), objs: window.__golf.minicamp.debug.layer.objects }));
  const mem1 = await mem();
  check(label + ": back to stroke play with the round exactly restored", after.hole === before.hole && after.strokes === before.strokes && Math.abs(after.ball.x - before.ball.x) < 1e-6 && Math.abs(after.ball.z - before.ball.z) < 1e-6 && !after.mcOn, { before, after });
  check(label + ": all Mini-Camp meshes / textures disposed (GPU back to the stroke-play budget)", after.objs === 0 && Math.abs(mem1.geometries - mem0.geometries) <= 3 && Math.abs(mem1.textures - mem0.textures) <= 1, { mem0, mem1 });
  await shot("restored");
  check(label + ": no console errors", errs.length === 0, { errs: errs.slice(0, 6) });
  await ctx.close();
}
if (only === "all" || only === "mobile") await session("m", { width: 390, height: 844 }, true);
if (only === "all" || only === "desktop") await session("d", { width: 1280, height: 800 }, false);
await browser.close();
console.log(bad ? bad + " FAILED" : "ALL PASS");
process.exit(bad ? 1 : 0);
