// Tanner 3rd-person showcase: node scripts/shots-tanner.mjs <base> [items]
// items: tee-N (address on hole N tee), top-N (backswing at the top, meter charging), finish-N (holding the high finish), putt-N (putting address), stroke-N (putt follow-through)
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:4318/stock-farm-golf-game/";
const list = (process.argv[3] ?? "tee-18,top-18,finish-18,putt-18,stroke-18").split(",");
const out = new URL("../tmp-verify/", import.meta.url).pathname;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let bad = 0;
for (const item of list) {
  const [kind, n] = item.split("-");
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  const putt = kind === "putt" || kind === "stroke";
  await page.goto(base + "?demo=" + (putt ? "putt" : "tee") + "&hole=" + n, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__golf && window.__golf.mode === "aim", null, { timeout: 180000 });
  await page.waitForTimeout(3000);
  if (kind === "top") {
    await page.keyboard.press("Space");
    await page.waitForFunction(() => window.__golf.tanner().anim.backU > 0.93, null, { timeout: 900000 });
  } else if (kind === "finish" || kind === "stroke") {
    await page.keyboard.press("Space");
    await page.waitForFunction((p) => window.__golf.tanner().anim.backU > p, putt ? 0.5 : 0.9, { timeout: 900000 });
    await page.keyboard.press("Space");
    if (!putt) { await page.waitForTimeout(120); await page.keyboard.press("Space"); }
    await page.waitForFunction(() => window.__golf.swingPhase === "hold", null, { timeout: 900000 });
    await page.waitForTimeout(150);
  }
  const info = await page.evaluate(() => { const t = window.__golf.tanner(); const h = t.clubHeadWorld(); const b = window.__golf.ball; return { phase: t.anim.phase, cat: t.cat, mode: window.__golf.mode, headToBall: Math.hypot(h.x - b.x, h.z - b.z).toFixed(3), pos: [t.position.x.toFixed(1), t.position.y.toFixed(1), t.position.z.toFixed(1)] }; });
  await page.screenshot({ path: out + "tanner-" + item + ".png", timeout: 240000 });
  console.log(item, JSON.stringify(info), errs.length ? "ERRORS " + errs.slice(0, 3).join(" | ") : "");
  if (errs.length) bad++;
  await ctx.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
