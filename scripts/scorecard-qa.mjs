// End-of-round scorecard QA: node scripts/scorecard-qa.mjs <desktop|phone> [outdir]   (run under flock /tmp/stockfarm-browser.lock; needs a --mode qa build)
import { chromium } from "playwright-core";
const dev = process.argv[2] || "desktop";
const outdir = process.argv[3] || "/workspace/golf-scorecard-qa";
const base = process.env.BASE || "http://127.0.0.1:5491/stock-farm-golf-game/";
const phone = dev === "phone";
const vp = phone ? { width: 390, height: 844 } : { width: 1280, height: 720 };
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone });
const page = await ctx.newPage(); page.setDefaultTimeout(240000);
if (!process.env.ANIM) await page.emulateMedia({ reducedMotion: "reduce" }); // the swiftshader box renders ~1 fps: capture the settled card, not a mid-fade frame
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)));
page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 200)); });
await page.addInitScript(() => { window.__q = []; window.__frozen = false; const orig = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => (window.__frozen ? (window.__q.push(cb), 0) : orig(cb)); });
const freeze = () => page.evaluate(() => { window.__frozen = true; });
const thaw = () => page.evaluate(() => { window.__frozen = false; const q = window.__q.splice(0); q.forEach((cb) => requestAnimationFrame(cb)); });
await page.addInitScript(() => { try { localStorage.setItem("sf-flyover", "0"); localStorage.setItem("sf-golfer", "jake"); if (!sessionStorage.getItem("qa-init")) { localStorage.removeItem("sf-best-rounds"); sessionStorage.setItem("qa-init", "1"); } } catch {} });
const G = (fn, arg) => page.evaluate(fn, arg);
const waitMode = (m, t = 600000) => page.waitForFunction((m) => window.__golf && window.__golf.mode === m, m, { timeout: t });
const PARS = [4, 4, 4, 4, 3, 5, 3, 5, 4, 4, 4, 3, 5, 4, 4, 5, 3, 4];
const mk = (hole, d, putts, fw, pen = 0) => { const par = PARS[hole - 1]; const strokes = par + d; return { hole, strokes, putts, fw: par > 3 ? fw : null, gir: strokes - putts <= par - 2, pen }; };
const fillA = (from, to) => { const d = [0, 1, -1, 0, 0, 1, 2, -1, 0, 1, 0, -1, 1, 0, 1, 0, 0]; const pu = [2, 2, 1, 2, 2, 3, 2, 1, 2, 2, 2, 1, 2, 2, 3, 2, 2]; const f = [true, false, true, true, null, false, null, true, false, true, true, null, true, true, false, true, null]; const o = []; for (let h = from; h <= to; h++) o.push(mk(h, d[h - 1], pu[h - 1], f[h - 1] ?? false, h === 7 ? 1 : 0)); return o; };
const fillB = (from, to) => { const o = []; for (let h = from; h <= to; h++) o.push(mk(h, h % 4 === 0 ? -1 : h % 3 === 0 ? 1 : 0, h % 5 === 0 ? 1 : 2, h % 2 === 0)); return o; };
const shot = async (name) => { await freeze(); await page.waitForTimeout(1300); await page.screenshot({ path: outdir + "/" + dev + "-" + name + ".png" }); console.log("shot", name); await thaw(); };
const cardInfo = () => G(() => { const b = document.getElementById("sc-body"), c = document.querySelector(".sc-card"), a = document.querySelector(".sc-actions"); const r = c.getBoundingClientRect(); return { vis: !document.getElementById("scorecard").classList.contains("hide"), bodyScroll: b.scrollHeight, bodyClient: b.clientHeight, card: [Math.round(r.width), Math.round(r.height)], actionsBottom: Math.round(a.getBoundingClientRect().bottom), vh: innerHeight, vw: innerWidth, docScrollW: document.documentElement.scrollWidth, tableW: [...document.querySelectorAll(".rc-table")].map((t) => [t.scrollWidth, t.clientWidth]), title: document.getElementById("sc-title").textContent, again: !document.getElementById("sc-again").classList.contains("hide"), close: !document.getElementById("sc-close").classList.contains("hide"), best: JSON.parse(localStorage.getItem("sf-best-rounds") || "[]").length }; });
const finishHole18 = async (label) => {
  await G(() => window.__golf.loadHole(18)); await waitMode("aim");
  const strokes = await G(() => window.__golf.autoplay());
  console.log(label, "hole 18 autoplay strokes", strokes, JSON.stringify(await G(() => ({ mode: window.__golf.mode, st: window.__golf.state().stats, trace: window.__trace }))));
  await page.waitForFunction(() => !document.getElementById("scorecard").classList.contains("hide") || !document.getElementById("complete").classList.contains("hide"), null, { timeout: 60000 });
};
await page.goto(base, { waitUntil: "load" });
await page.waitForFunction(() => window.__golf && window.__golf.qaFill && (window.__golf.mode === "intro" || window.__golf.mode === "aim"), null, { timeout: 600000 });
await G(() => window.__golf.world.ready);
await G(() => document.getElementById("start").click()); await waitMode("aim");
// --- mid-round card from the existing UI (hole picker -> Scorecard)
await G((l) => window.__golf.qaFill(l), fillA(1, 5));
await G(() => window.__golf.loadHole(6)); await waitMode("aim");
await G(() => document.getElementById("btn-holes").click());
await G(() => document.getElementById("picker-card").click());
console.log("mid", JSON.stringify(await cardInfo()));
await shot("1-mid-round");
await G(() => document.getElementById("sc-close").click());
console.log("mid closed, mode", await G(() => window.__golf.mode));
// --- full 18: holes 1..17 seeded, hole 18 played with the real physics + stats path
await G((l) => window.__golf.qaFill(l), fillA(6, 17));
await finishHole18("round1");
await page.waitForFunction(() => !document.getElementById("scorecard").classList.contains("hide"));
console.log("final1", JSON.stringify(await cardInfo()));
await shot("2-final-18");
await G(() => { document.getElementById("sc-body").scrollTop = 9999; }); await shot("3-final-18-scrolled");
console.log("rows", JSON.stringify(await G(() => window.__golf.rows.slice(15).map((r) => [r.hole, r.par, r.strokes, r.putts, r.fairwayHit, r.gir, r.penalties]))));
// --- Play Again
await G(() => document.getElementById("sc-again").click());
await page.waitForFunction(() => window.__golf.mode === "aim" && window.__golf.courseHole === 1, null, { timeout: 600000 });
console.log("after play again", JSON.stringify(await G(() => ({ hole: window.__golf.hole, played: window.__golf.totals.played, scHidden: document.getElementById("scorecard").classList.contains("hide") }))));
// --- second round (better, different golfer) -> list of two, new personal best
await G(() => window.__golf.chooseGolfer("conor"));
await G((l) => window.__golf.qaFill(l), fillB(1, 17).map((e) => ({ ...e, strokes: e.strokes - (e.hole % 6 === 0 ? 1 : 0) })));
await finishHole18("round2");
await page.waitForFunction(() => !document.getElementById("scorecard").classList.contains("hide"));
console.log("final2", JSON.stringify(await cardInfo()));
await shot("4-final-18-second");
await G(() => { document.getElementById("sc-body").scrollTop = 9999; }); await shot("5-final-18-second-scrolled");
// --- Menu from the finished card -> a fresh round
await G(() => document.getElementById("sc-menu").click());
console.log("menu", JSON.stringify(await G(() => ({ intro: !document.getElementById("intro").classList.contains("hide"), start: document.getElementById("start").textContent, mode: window.__golf.mode, played: window.__golf.totals.played }))));
await shot("6-menu");
await G(() => document.getElementById("start").click());
await page.waitForFunction(() => window.__golf.mode === "aim" && window.__golf.courseHole === 1, null, { timeout: 600000 });
console.log("fresh after menu", JSON.stringify(await G(() => ({ hole: window.__golf.hole, played: window.__golf.totals.played }))));
// --- Start Back 9: nine-hole round
await G(() => window.__golf.menu());
await G(() => document.getElementById("start-back").click());
await page.waitForFunction(() => window.__golf.mode === "aim" && window.__golf.courseHole === 10, null, { timeout: 600000 });
await G((l) => window.__golf.qaFill(l), fillA(10, 17));
await finishHole18("back9");
await page.waitForFunction(() => !document.getElementById("scorecard").classList.contains("hide"));
console.log("final9", JSON.stringify(await cardInfo()));
await shot("7-final-back9");
await G(() => document.getElementById("sc-again").click());
await page.waitForFunction(() => window.__golf.mode === "aim" && window.__golf.courseHole === 10, null, { timeout: 600000 });
console.log("back9 play again", JSON.stringify(await G(() => ({ hole: window.__golf.hole, played: window.__golf.totals.played, nine: window.__golf.qaRound().nineOnly }))));
console.log("best stored", await G(() => localStorage.getItem("sf-best-rounds")));
console.log("errors:", JSON.stringify(errs));
await browser.close();
