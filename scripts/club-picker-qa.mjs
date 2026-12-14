// Club picker QA: node scripts/club-picker-qa.mjs   (run under flock /tmp/stockfarm-browser.lock)
import { chromium } from "playwright-core";
const out = "/workspace/sf-clubpicker-qa";
const base = process.env.BASE || "http://127.0.0.1:5501/stock-farm-golf-game/";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const log = (...a) => console.log(...a);
async function run(tag, W, H, mobile) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: mobile, isMobile: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const page = await ctx.newPage(); page.setDefaultTimeout(180000);
  const errs = []; page.on("pageerror", (e) => errs.push(String(e).slice(0, 200)));
  const tap = async (sel) => { if (mobile) await page.tap(sel); else await page.click(sel); };
  const info = () => page.evaluate(() => ({ mode: window.__golf.mode, club: window.__golf.clubId, open: !document.getElementById("club-picker").classList.contains("hide"), hud: document.getElementById("club-name").textContent + " / " + document.getElementById("club-dist").textContent, rows: [...document.querySelectorAll(".cp-club")].map((b) => b.dataset.club + (b.classList.contains("cur") ? "*" : "") + (b.classList.contains("rec") ? "(rec)" : "")).join(" ") }));
  const shot = async (n) => { await page.waitForTimeout(400); await page.screenshot({ path: out + "/" + tag + "-" + n + ".png" }); log(tag, n, JSON.stringify(await info())); };
  const load = async (q) => { await page.goto(base + q, { waitUntil: "load" }); await page.waitForFunction(() => window.__golf && window.__golf.mode === "intro", null, { timeout: 180000 }); await page.evaluate(() => window.__golf.world.ready); await page.waitForTimeout(2000); };
  // range
  await load("?practice=range");
  await tap("#start"); await page.waitForFunction(() => window.__golf.mode === "aim"); await page.waitForTimeout(800);
  await tap("#club"); await shot("range-open");
  await tap(".cp-club[data-club='PW']"); await shot("range-after-pick");
  // outside tap closes
  await tap("#club"); await page.waitForTimeout(300);
  if (mobile) await page.touchscreen.tap(W / 2, H * 0.3); else await page.mouse.click(W / 2, H * 0.3);
  await page.waitForTimeout(300); log(tag, "outside-close", JSON.stringify(await info()));
  // swing while open
  await tap("#club"); await page.waitForTimeout(300);
  await page.keyboard.press("Space"); await page.waitForTimeout(200); log(tag, "space-while-open", JSON.stringify(await info()));
  const sb = await page.locator("#swing").boundingBox();
  if (mobile) await page.touchscreen.tap(sb.x + sb.width / 2, sb.y + sb.height / 2); else await page.mouse.click(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.waitForTimeout(300); log(tag, "swingbtn-while-open", JSON.stringify(await info()));
  if ((await info()).open) { await page.keyboard.press("Escape"); await page.waitForTimeout(200); }
  log(tag, "esc-close", JSON.stringify(await info()));
  // number key + cycling
  await page.keyboard.press("Digit5"); await page.waitForTimeout(300); log(tag, "digit5", JSON.stringify(await info()));
  await page.keyboard.press("KeyC"); await page.waitForTimeout(300); log(tag, "keyC", JSON.stringify(await info()));
  // 18 holes tee
  await load("?hole=1&fly=0");
  await tap("#start"); await page.waitForFunction(() => window.__golf.mode === "aim", null, { timeout: 60000 }); await page.waitForTimeout(800);
  await tap("#club"); await shot("tee-open");
  const before = (await info()).club;
  await tap(".cp-club[data-club='3W']"); await shot("tee-after-pick");
  // putting green
  await load("?practice=putting");
  await tap("#start"); await page.waitForFunction(() => window.__golf.mode === "aim", null, { timeout: 60000 }); await page.waitForTimeout(800);
  await tap("#club"); await page.waitForTimeout(300); log(tag, "putting-club-tap", JSON.stringify(await info()));
  await page.screenshot({ path: out + "/" + tag + "-putting.png" });
  log(tag, "errors", JSON.stringify(errs));
  await ctx.close();
}
import { mkdirSync } from "fs"; mkdirSync(out, { recursive: true });
const which = process.env.ONLY || "both";
if (which !== "phone") await run("desktop", 1280, 720, false);
if (which !== "desktop") await run("phone", 390, 844, true);
await browser.close();
