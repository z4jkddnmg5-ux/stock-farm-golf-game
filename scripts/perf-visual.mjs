// Perf visual QA: first-load timeline, mountain view-culling pop test, far-pine card swap pop test, tier A/B screenshots.
// node scripts/perf-visual.mjs <desktop|phone> <steps: load,cull,pines,tiers> [tag]      (run under flock /tmp/stockfarm-browser.lock)
// env: BASE (dev server url), SHOTS (output dir, default /workspace/sf-pr2-qa)
import { chromium } from "playwright-core";
import fs from "node:fs";
const dev = process.argv[2] || "phone";
const steps = (process.argv[3] || "load").split(",");
const tag = process.argv[4] || "after";
const base = process.env.BASE || "http://127.0.0.1:5296/stock-farm-golf-game/";
const out = (process.env.SHOTS || "/workspace/sf-pr2-qa") + "/";
const phone = dev === "phone";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctxOpts = phone
  ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" }
  : { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 };
const result = { dev, tag, steps: {} };
const errs = [];
async function open(query = "") {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage(); page.setDefaultTimeout(300000);
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)));
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 200)); });
  await page.addInitScript(() => {
    window.__rafq = []; window.__manual = false;
    const orig = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => { if (window.__manual) { window.__rafq.push(cb); return 0; } return orig(cb); };
  });
  return { ctx, page, goto: () => page.goto(base + query, { waitUntil: "commit" }) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const G = (page, fn, arg) => page.evaluate(fn, arg);

async function stepLoad() {
  const { ctx, page, goto } = await open();
  const t0 = Date.now(); await goto();
  const tl = []; let shotMid = false, shotHide = false, shotMtn = false, tHide = null, tMtn = null, tCard = null;
  while (Date.now() - t0 < 240000) {
    const s = await G(page, () => {
      const l = document.getElementById("loading"), f = document.getElementById("ld-fill");
      const w = window.__golf && window.__golf.world;
      return { has: !!l, hidden: !l || l.classList.contains("hide"), fill: f ? f.style.transform : "", msg: (document.getElementById("ld-msg") || {}).textContent || (l && l.textContent) || "", mtn: w ? !!w.mountains.group.visible : null, fade: w ? w.mountains.fade.value : null, hero: w ? (w.heroChunks || []).length : null, mode: window.__golf ? window.__golf.mode : null };
    }).catch(() => null);
    if (!s) { await sleep(100); continue; }
    const t = Date.now() - t0; tl.push({ t, ...s });
    if (s.has && !s.hidden && tCard === null) tCard = t;
    const fillN = parseFloat((s.fill.match(/scaleX\(([\d.]+)\)/) || [0, 0])[1]);
    if (!shotMid && !s.hidden && fillN > 0.3) { shotMid = true; await page.screenshot({ path: out + "perf-" + tag + "-" + dev + "-loading-bar.png" }); }
    if (s.hidden && tHide === null && s.mode) { tHide = t; await page.waitForTimeout(250); await page.screenshot({ path: out + "perf-" + tag + "-" + dev + "-loading-hidden.png" }); }
    if (tHide !== null && s.mtn && (s.fade === null || s.fade >= 0.99) && tMtn === null) { tMtn = t; await page.screenshot({ path: out + "perf-" + tag + "-" + dev + "-loading-mountains-in.png" }); break; }
    if (tHide !== null && s.mtn === null && t - tHide > 60000) break;
    await sleep(120);
  }
  // mid-fade frame is the interesting one for the haze reveal: grab it if we saw one
  const mid = tl.find((x) => x.fade !== null && x.fade > 0.2 && x.fade < 0.8);
  result.steps.load = { tCardVisibleMs: tCard, tCardHiddenMs: tHide, tMountainsFullMs: tMtn, sawMidFade: !!mid, samples: tl.length, bar: tl.filter((x) => x.fill).map((x) => x.fill.replace("scaleX", "")).filter((v, i, a) => a.indexOf(v) === i).slice(0, 40), firstMsgs: [...new Set(tl.map((x) => x.msg))].slice(0, 12) };
  console.log("load", JSON.stringify(result.steps.load));
  await ctx.close();
}

async function ready(page, withHero = false) {
  await page.waitForFunction(() => window.__golf && (window.__golf.mode === "intro" || window.__golf.mode === "aim"), null, { timeout: 300000 });
  await G(page, () => window.__golf.world.ready);
  if (withHero) await page.waitForFunction(() => (window.__golf.world.heroChunks || []).length > 0 || window.__golf.hole !== 1, null, { timeout: 120000 }).catch(() => {});
  await G(page, () => { const g = window.__golf; if (g.mode === "intro") document.getElementById("start").click(); });
  await page.waitForFunction(() => window.__golf.mode === "aim", null, { timeout: 300000 });
  await G(page, () => window.__golf.world.ready);
  await page.waitForTimeout(1500);
  await G(page, () => { window.__manual = true; window.__golf.advance(1.5); });
}
const CAP = () => {
  const w = window.__golf.world; w.render();
  const c = w.renderer.domElement; const o = document.createElement("canvas"); o.width = c.width; o.height = c.height;
  const x = o.getContext("2d", { willReadFrequently: true }); x.drawImage(c, 0, 0);
  return x.getImageData(0, 0, o.width, o.height).data;
};
const DIFF = (a, b) => { let n = 0, mx = 0, sum = 0, minx = 1e9, maxx = -1, miny = 1e9, maxy = -1; const W = window.__golf.world.renderer.domElement.width; for (let i = 0; i < a.length; i += 4) { const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); sum += d; if (d > mx) mx = d; if (d > 6) { n++; const p = i / 4, px = p % W, py = (p / W) | 0; if (px < minx) minx = px; if (px > maxx) maxx = px; if (py < miny) miny = py; if (py > maxy) maxy = py; } } return { px: n, max: mx, mean: +(sum / (a.length / 4)).toFixed(4), bbox: n ? [minx, miny, maxx, maxy] : null }; };

async function stepCull() {
  const { ctx, page, goto } = await open("?pr=1"); await goto(); await ready(page);
  const rows = await G(page, ([capS, diffS]) => {
    const CAPf = eval("(" + capS + ")"), DIFFf = eval("(" + diffS + ")");
    const w = window.__golf.world, cam = w.camera, m = w.mountains; const rows = [];
    const p0 = cam.position.clone(), q0 = cam.quaternion.clone();
    const setFull = () => { for (const r of m.rings) { r.idx.array.set(r.full); r.mesh.geometry.setDrawRange(0, r.full.length); r.idx.clearUpdateRanges(); r.idx.needsUpdate = true; } };
    const save = () => m.rings.map((r) => [r.idx.array.slice(), r.mesh.geometry.drawRange.count]);
    const restore = (sv) => m.rings.forEach((r, i) => { r.idx.array.set(sv[i][0]); r.mesh.geometry.setDrawRange(0, sv[i][1]); r.idx.clearUpdateRanges(); r.idx.needsUpdate = true; });
    for (const yawDeg of [0, 4, 8, 12, 16, 20, 26, -8, -16, -24]) for (const pitchDeg of [0, 10]) {
      cam.position.copy(p0); cam.quaternion.copy(q0); cam.rotateY(-yawDeg * Math.PI / 180); cam.rotateX(pitchDeg * Math.PI / 180); cam.updateMatrixWorld(true);
      m.invalidateView(); const A = CAPf(); const trisA = m.drawnTris;
      const keep = m.updateView; m.updateView = () => {}; setFull(); const B = CAPf(); delete m.updateView; void keep; m.invalidateView();
      rows.push({ yawDeg, pitchDeg, trisCulled: Math.round(trisA), ...DIFFf(A, B) });
    }
    // drifting like play: step the camera 40 m forward / sideways without forcing a re-cull (rebuild thresholds apply)
    cam.position.copy(p0); cam.quaternion.copy(q0); cam.updateMatrixWorld(true); m.invalidateView(); CAPf();
    for (let i = 1; i <= 14; i++) {
      cam.rotateY(-0.012); cam.position.x += 5; cam.updateMatrixWorld(true);
      const A = CAPf(); const trisA = m.drawnTris;
      const sv = save(); m.updateView = () => {}; setFull(); const B = CAPf(); delete m.updateView; restore(sv);
      // the culled index is put back for the next drift step (the real thing only rebuilds past its thresholds)
      rows.push({ drift: i, trisCulled: Math.round(trisA), ...DIFFf(A, B) });
    }
    return rows;
  }, [CAP.toString(), DIFF.toString()]);
  const worst = rows.reduce((a, r) => (r.px > a.px ? r : a), { px: -1 });
  result.steps.cull = { worst, rowsOver0: rows.filter((r) => r.px > 0).length, n: rows.length, rows };
  console.log("cull worst", JSON.stringify(worst), "rowsWithDiff", result.steps.cull.rowsOver0, "/", rows.length);
  await page.screenshot({ path: out + "perf-" + tag + "-" + dev + "-cull-view.png" });
  await ctx.close();
}

async function stepPines() {
  const { ctx, page, goto } = await open(); await goto(); await ready(page, true);
  const info = await G(page, () => { const w = window.__golf.world; const c = w.camera.position; return { n: (w.heroChunks || []).length, tier: w.quality.tier, lod: w.quality.pineLodDist, card: w.quality.pineCardDist, cards: (w.heroChunks || []).filter((h) => h.card && h.card.length).length, ds: (w.heroChunks || []).map((h) => Math.round(Math.hypot(h.cx - c.x, h.cz - c.z))).sort((a, b) => a - b) }; });
  console.log("pines", JSON.stringify(info));
  result.steps.pines = { info };
  const cardDist = info.card;
  // pick a chunk near the swap distance (or ~190 m for desktop, to still compare cards vs LOD1)
  const target = Number.isFinite(cardDist) ? cardDist : 190;
  const res = await G(page, ([capS, diffS, target]) => {
    const CAPf = eval("(" + capS + ")"), DIFFf = eval("(" + diffS + ")");
    const w = window.__golf.world, c = w.camera.position; const q = w.quality;
    const chunks = (w.heroChunks || []).filter((h) => h.card && h.card.length);
    if (!chunks.length) return { err: "no card chunks" };
    chunks.sort((a, b) => Math.abs(Math.hypot(a.cx - c.x, a.cz - c.z) - target) - Math.abs(Math.hypot(b.cx - c.x, b.cz - c.z) - target));
    const ch = chunks[0], d = Math.hypot(ch.cx - c.x, ch.cz - c.z);
    const orig = q.pineCardDist;
    // A = this chunk still LOD1, B = this chunk as cards; every other chunk is identical in both frames
    q.pineCardDist = d + 3; w.update(0); const A = CAPf(); const visA = ch.card.map((m) => m.visible);
    q.pineCardDist = d - 3; w.update(0); const B = CAPf(); const visB = ch.card.map((m) => m.visible);
    const diff = DIFFf(A, B);
    q.pineCardDist = orig; w.update(0);
    const lt = ch.lo.reduce((a, m) => a + (m.geometry.index ? m.geometry.index.count / 3 : 0) * m.count, 0), ct = ch.card.reduce((a, m) => a + (m.geometry.index ? m.geometry.index.count / 3 : 0) * m.count, 0);
    return { chunkDist: Math.round(d), trees: (ch.trees || []).length, lod1Tris: Math.round(lt), cardTris: Math.round(ct), visA, visB, diff };
  }, [CAP.toString(), DIFF.toString(), target]);
  console.log("pine swap", JSON.stringify(res));
  result.steps.pines.swap = res;
  // full-frame A / B stills for the eye
  const shot = async (name, cardD) => { await G(page, (cd) => { const w = window.__golf.world; w.quality.pineCardDist = cd; w.update(0); w.render(); }, cardD); await page.screenshot({ path: out + "perf-" + tag + "-" + dev + "-pines-" + name + ".png" }); };
  await shot("lod1-only", 1e9);
  await shot("cards-beyond-tier", Number.isFinite(cardDist) ? cardDist : 190);
  await shot("cards-from-120m", 120);
  await ctx.close();
}

async function stepTiers() {
  for (const t of phone ? ["phone", "desktop", "low"] : ["desktop", "phone"]) {
    const { ctx, page, goto } = await open("?tier=" + t + "&pr=" + (phone ? 2 : 1)); await goto(); await ready(page, true);
    await G(page, () => { const w = window.__golf.world; w.update(0); w.render(); });
    await page.screenshot({ path: out + "perf-" + tag + "-" + dev + "-tier-" + t + ".png" });
    const q = await G(page, () => { const w = window.__golf.world; return { tier: w.quality.tier, ao: w.quality.ao, smaa: w.quality.smaa, samples: w.quality.samples }; });
    console.log("tier shot", t, JSON.stringify(q));
    await ctx.close();
  }
}

for (const s of steps) {
  try { if (s === "load") await stepLoad(); else if (s === "cull") await stepCull(); else if (s === "pines") await stepPines(); else if (s === "tiers") await stepTiers(); }
  catch (e) { console.log("STEP FAILED", s, String(e).slice(0, 400)); result.steps[s] = { error: String(e).slice(0, 400) }; }
}
result.errors = errs.slice(0, 8);
console.log("errors", errs.length, JSON.stringify(errs.slice(0, 4)));
fs.writeFileSync(out + "perf/visual-" + tag + "-" + dev + "-" + steps.join("+") + ".json", JSON.stringify(result, null, 1));
await browser.close();
