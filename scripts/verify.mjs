// Headless Chromium check: renders, zero console/page errors, no scroll; saves screenshots to tmp-verify/
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:4317/stock-farm-golf-game/";
const tag = process.argv[3] ?? "-v2";
const out = new URL("../tmp-verify/", import.meta.url).pathname;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let bad = 0;
async function open(vp, mobile, q) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  await page.goto(base + q, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__golf && window.__golf.mode !== "loading", null, { timeout: 90000 });
  return { ctx, page, errs };
}
async function report(name, page, errs) {
  const m = await page.evaluate(async () => {
    let n = 0; const t0 = performance.now();
    await new Promise((res) => { const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    return { sh: document.documentElement.scrollHeight, ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth, mode: window.__golf.mode, fpsSwiftshader: Math.round(n / 2) };
  });
  const ok = errs.length === 0 && m.sh <= m.ih && m.sw <= m.iw;
  if (!ok) bad++;
  console.log(name, JSON.stringify(m), "errors:", errs.length ? errs.slice(0, 5) : "none");
}
for (const s of [
  { name: "mobile-tee", q: "?demo=tee", vp: { width: 390, height: 844 }, mobile: true },
  { name: "mobile-putting", q: "?demo=putt", vp: { width: 390, height: 844 }, mobile: true },
  { name: "desktop-tee", q: "?demo=tee", vp: { width: 1280, height: 800 }, mobile: false },
]) {
  const { ctx, page, errs } = await open(s.vp, s.mobile, s.q);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: out + s.name + tag + ".png" });
  await report(s.name, page, errs);
  await ctx.close();
}
// play the tee shot, then the approach view
{
  const { ctx, page, errs } = await open({ width: 1280, height: 800 }, false, "?demo=tee");
  await page.waitForFunction(() => window.__golf.mode === "aim", null, { timeout: 60000 });
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.__golf.strike(0.96, 0));
  await page.waitForTimeout(2500);
  await page.screenshot({ path: out + "desktop-flight" + tag + ".png" });
  await page.evaluate(() => window.__golf.finish());
  await page.waitForFunction(() => window.__golf.mode === "aim", null, { timeout: 120000 });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: out + "desktop-approach" + tag + ".png" });
  console.log("tee shot", JSON.stringify(await page.evaluate(() => ({ b: window.__golf.ball, s: window.__golf.strokes, shot: window.__golf.shot }))));
  await report("desktop-approach", page, errs);
  await ctx.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
