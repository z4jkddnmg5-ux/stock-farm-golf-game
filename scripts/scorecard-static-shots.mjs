// Static club-card layout shots (no WebGL): node scripts/scorecard-static-shots.mjs <outdir>   (flock /tmp/stockfarm-browser.lock)
import { chromium } from "playwright-core";
const out = process.argv[2] || "/workspace/golf-scorecard-qa";
const base = process.env.BASE || "http://127.0.0.1:5491/stock-farm-golf-game/";
const names = (process.env.NAMES || "final18,final18bad,finalFirst,mid,back9").split(",");
const sizes = { phone: { width: 390, height: 844, dsf: 2, mobile: true }, desktop: { width: 1280, height: 720, dsf: 1, mobile: false }, small: { width: 360, height: 640, dsf: 2, mobile: true } };
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
for (const [dev, s] of Object.entries(sizes)) {
  if (process.env.DEV && process.env.DEV !== dev) continue;
  const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: s.dsf, isMobile: s.mobile, hasTouch: s.mobile });
  const page = await ctx.newPage();
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const n of names) {
    await page.goto(base + "card-" + n + ".html", { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => { const b = document.getElementById("sc-body"); const a = document.querySelector(".sc-actions").getBoundingClientRect(); const c = document.querySelector(".sc-card").getBoundingClientRect(); return { scroll: b.scrollHeight, client: b.clientHeight, card: [Math.round(c.width), Math.round(c.height)], actionsBottom: Math.round(a.bottom), vh: innerHeight, hOverflow: document.documentElement.scrollWidth > innerWidth, tables: [...document.querySelectorAll(".rc-table")].map((t) => t.scrollWidth - t.clientWidth) }; });
    console.log(dev, n, JSON.stringify(m));
    await page.screenshot({ path: out + "/static-" + dev + "-" + n + ".png" });
    if (m.scroll > m.client + 2) { await page.evaluate(() => { document.getElementById("sc-body").scrollTop = 9999; }); await page.screenshot({ path: out + "/static-" + dev + "-" + n + "-bottom.png" }); }
  }
  await ctx.close();
}
await browser.close();
