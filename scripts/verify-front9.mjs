// Headless Chromium check of the Front 9: per-hole tee views, tee shots, mulligan, restart, hole switching and the 9-hole scorecard.
// Zero console/page errors and zero scrolling everywhere; screenshots in tmp-verify/.
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:4317/stock-farm-golf-game/";
const tag = process.argv[3] ?? "";
const out = new URL("../tmp-verify/", import.meta.url).pathname;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let bad = 0;
const MOB = { vp: { width: 390, height: 844 }, mobile: true }, DESK = { vp: { width: 1280, height: 800 }, mobile: false };
async function open(dev, q) {
  const ctx = await browser.newContext({ viewport: dev.vp, deviceScaleFactor: dev.mobile ? 2 : 1, isMobile: dev.mobile, hasTouch: dev.mobile });
  const page = await ctx.newPage();
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  await page.goto(base + q, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__golf && window.__golf.mode === "aim", null, { timeout: 120000 });
  return { ctx, page, errs };
}
async function check(name, page, errs, extra = {}) {
  const m = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth, bsh: document.body.scrollHeight, hole: window.__golf.hole, mode: window.__golf.mode, strokes: window.__golf.strokes, mull: window.__golf.mulligans }));
  const ok = errs.length === 0 && m.sh <= m.ih && m.sw <= m.iw && m.bsh <= m.ih && extra.ok !== false;
  if (!ok) bad++;
  console.log((ok ? "PASS " : "FAIL ") + name, JSON.stringify({ ...m, ...extra }), "errors:", errs.length ? errs.slice(0, 5) : "none");
}
const shot = (page, file) => page.screenshot({ path: out + file + tag + ".png" });
const waitAim = (page, n) => page.waitForFunction((h) => window.__golf.mode === "aim" && (h == null || window.__golf.hole === h), n ?? null, { timeout: 180000 });

// 1. tee views (mobile) for holes 2, 3, 5, 9 + a tee shot on each
for (const n of [2, 3, 5, 9]) {
  const { ctx, page, errs } = await open(MOB, "?demo=tee&hole=" + n);
  await page.waitForTimeout(3500);
  await shot(page, "f9-hole" + n + "-tee");
  await page.evaluate(() => window.__golf.strike(0.95, 0));
  await page.evaluate(() => window.__golf.finish());
  await waitAim(page);
  const s = await page.evaluate(() => window.__golf.shot);
  await check("mobile hole " + n + " tee + tee shot", page, errs, { shot: s && s.events.slice(-1)[0], total: s && Math.round(s.total) });
  await ctx.close();
}
// 2. desktop holes 1 + 7: tee shot, mulligan (penalty-proof restore), restart this hole
for (const n of [1, 7]) {
  const { ctx, page, errs } = await open(DESK, "?demo=tee&hole=" + n);
  await page.waitForTimeout(2500);
  const tee = await page.evaluate(() => ({ ...window.__golf.ball }));
  await page.evaluate(() => window.__golf.strike(0.9, 0.7)); // a sliced tee shot
  await page.evaluate(() => window.__golf.finish());
  await waitAim(page);
  await page.waitForTimeout(1500);
  if (n === 7) await shot(page, "f9-hole7-after-tee-desktop");
  const after = await page.evaluate(() => ({ b: window.__golf.ball, s: window.__golf.strokes, can: window.__golf.canMulligan, shot: window.__golf.shot }));
  await page.click("#btn-mull");
  await page.waitForTimeout(800);
  const back = await page.evaluate(() => ({ b: window.__golf.ball, s: window.__golf.strokes, m: window.__golf.mulligans, can: window.__golf.canMulligan }));
  const restored = Math.hypot(back.b.x - tee.x, back.b.z - tee.z) < 0.01 && back.s === 0 && back.m === 2 && !back.can && after.can && after.s >= 1;
  // restart this hole after another shot
  await page.evaluate(() => window.__golf.strike(0.8, 0)); await page.evaluate(() => window.__golf.finish()); await waitAim(page);
  await page.click("#btn-restart"); await page.waitForTimeout(300);
  if (n === 1) await shot(page, "f9-restart-menu-desktop");
  await page.click("#rs-hole"); await page.waitForTimeout(600);
  const rs = await page.evaluate(() => ({ b: window.__golf.ball, s: window.__golf.strokes, m: window.__golf.mulligans }));
  const restartOk = Math.hypot(rs.b.x - tee.x, rs.b.z - tee.z) < 0.01 && rs.s === 0 && rs.m === 2;
  await check("desktop hole " + n + " slice -> mulligan -> restart hole", page, errs, { ok: restored && restartOk, afterShot: after.shot && after.shot.events.slice(-1)[0], strokesAfter: after.s, restored, restartOk });
  await ctx.close();
}
// 3. full Front 9 on desktop: autoplay each hole with real physics, Next Hole through 9, scorecard
{
  const { ctx, page, errs } = await open(DESK, "?demo=tee&hole=1");
  const log = [];
  for (let n = 1; n <= 9; n++) {
    await waitAim(page, n);
    const strokes = await page.evaluate(() => window.__golf.autoplay());
    log.push(n + ":" + strokes);
    if (n < 9) {
      await page.waitForSelector("#complete:not(.hide)", { timeout: 20000 });
      if (n === 4) await shot(page, "f9-hole-complete-desktop");
      await page.click("#next");
    }
  }
  await page.waitForSelector("#scorecard:not(.hide)", { timeout: 20000 });
  await page.waitForTimeout(500);
  await shot(page, "f9-scorecard");
  const t = await page.evaluate(() => window.__golf.totals);
  const m = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight }));
  await check("desktop full Front 9 round", page, errs, { ok: t.played === 9, holes: log.join(" "), total: t.strokes, toPar: t.toPar, putts: t.putts, fw: t.fairways + "/" + t.fairwayHoles, gir: t.gir });
  // Play Front 9 Again -> back on hole 1 with 3 mulligans
  await page.click("#sc-again");
  await waitAim(page, 1);
  const again = await page.evaluate(() => ({ h: window.__golf.hole, m: window.__golf.mulligans, played: window.__golf.totals.played }));
  await check("desktop Play Front 9 Again", page, errs, { ok: again.h === 1 && again.m === 3 && again.played === 0, ...again });
  await ctx.close();
}
// 4. mobile: hole picker, jump to hole 5, play it, scorecard layout on a phone
{
  const { ctx, page, errs } = await open(MOB, "?demo=tee&hole=1");
  await page.evaluate(() => window.__golf.autoplay());
  await page.waitForSelector("#complete:not(.hide)", { timeout: 20000 });
  await page.click("#res-card"); await page.waitForTimeout(400);
  await page.click("#sc-close");
  await page.click("#next");
  await waitAim(page, 2);
  await page.click("#btn-holes"); await page.waitForTimeout(400);
  await shot(page, "f9-picker-mobile");
  await page.click("#picker-grid .pick:nth-child(5)");
  await waitAim(page, 5);
  await page.waitForTimeout(2500);
  await shot(page, "f9-hole5-mobile-after-jump");
  await page.evaluate(() => window.__golf.autoplay());
  await page.waitForSelector("#complete:not(.hide)", { timeout: 20000 });
  await page.click("#res-card"); await page.waitForTimeout(400);
  await shot(page, "f9-scorecard-mobile");
  const rows = await page.evaluate(() => window.__golf.rows.filter((r) => r.strokes !== null).map((r) => r.hole + ":" + r.strokes));
  await check("mobile picker -> hole 5 -> scorecard", page, errs, { ok: rows.length === 2, rows: rows.join(" ") });
  await ctx.close();
}
await browser.close();
console.log(bad ? bad + " check(s) failed" : "all checks passed");
process.exit(bad ? 1 : 0);
