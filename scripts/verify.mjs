// Headless Chromium check: renders, zero console/page errors, no scroll; saves screenshots to tmp-verify/
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://127.0.0.1:4317/stock-farm-golf-game/";
const out = new URL("../tmp-verify/", import.meta.url).pathname;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const shots = [
  { name: "mobile-tee", url: "?demo=tee", vp: { width: 390, height: 844 }, mobile: true },
  { name: "mobile-putting", url: "?demo=putt", vp: { width: 390, height: 844 }, mobile: true },
  { name: "desktop-tee", url: "?demo=tee", vp: { width: 1280, height: 800 }, mobile: false },
  { name: "mobile-intro", url: "", vp: { width: 390, height: 844 }, mobile: true },
];
let bad = 0;
for (const s of shots) {
  const ctx = await browser.newContext({ viewport: s.vp, deviceScaleFactor: s.mobile ? 2 : 1, isMobile: s.mobile, hasTouch: s.mobile });
  const page = await ctx.newPage();
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); }); page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.goto(base + s.url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__golf && window.__golf.mode !== "loading", null, { timeout: 60000 });
  await page.waitForTimeout(3500);
  const m = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight, sw: document.documentElement.scrollWidth, iw: innerWidth, mode: window.__golf.mode }));
  await page.screenshot({ path: out + s.name + ".png" });
  const ok = errs.length === 0 && m.sh <= m.ih && m.sw <= m.iw;
  if (!ok) bad++;
  console.log(s.name, JSON.stringify(m), "errors:", errs.length ? errs.slice(0, 5) : "none");
  await ctx.close();
}
// play a full swing on desktop to exercise flight
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const errs = []; page.on("pageerror", (e) => errs.push(String(e))); page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); }); page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
await page.goto(base + "?demo=tee", { waitUntil: "networkidle" });
await page.waitForFunction(() => window.__golf && window.__golf.mode === "aim", null, { timeout: 60000 });
await page.waitForTimeout(800);
await page.keyboard.press("Space"); await page.waitForTimeout(300);
await page.keyboard.press("Space"); await page.waitForTimeout(300);
await page.keyboard.press("Space"); await page.waitForTimeout(300);
await page.waitForFunction(() => window.__golf.mode === "aim", null, { timeout: 60000 });
await page.waitForTimeout(800);
await page.evaluate(() => window.__golf.strike(0.97, 0.05));
await page.waitForTimeout(2600);
await page.screenshot({ path: out + "desktop-flight.png" });
await page.waitForFunction(() => window.__golf.mode === "aim", null, { timeout: 60000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: out + "desktop-second-shot.png" });
await page.evaluate(() => document.getElementById("btn-green").click()); await page.waitForTimeout(2500);
await page.screenshot({ path: out + "desktop-peek-green.png" });
await page.evaluate(() => document.getElementById("btn-over").click()); await page.waitForTimeout(2500);
await page.screenshot({ path: out + "desktop-overhead.png" });
console.log("swing ok", JSON.stringify(await page.evaluate(() => ({ b: window.__golf.ball, s: window.__golf.strokes, shot: window.__golf.shot }))), "errors:", errs.length ? errs.slice(0, 5) : "none");
if (errs.length) bad++;
await browser.close();
process.exit(bad ? 1 : 0);
