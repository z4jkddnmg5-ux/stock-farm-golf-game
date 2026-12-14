// Perf QA: renderer.info budgets per scene and device tier (draw calls, triangles, geometries / textures, shader programs,
// estimated GPU texture + render-target memory, JS frame time for world.update + render) and an 18-hole leak check.
// node scripts/perf-qa.mjs <desktop|phone> <scenes,comma> [outjson]   scenes: tee, flight, green, range, putting, leak, shot
// Run under: flock /tmp/stockfarm-browser.lock
import { chromium } from "playwright-core";
import fs from "node:fs";
const dev = process.argv[2] || "desktop";
const scenes = (process.argv[3] || "tee").split(",");
const outJson = process.argv[4] || "";
const base = process.env.BASE || "http://127.0.0.1:5199/stock-farm-golf-game/";
const shotDir = process.env.SHOTS || "/workspace/sf-pr2-qa";
const tag = process.env.TAG || "now";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const phone = dev === "phone";
const ctx = await browser.newContext(phone
  ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" }
  : { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await ctx.newPage(); page.setDefaultTimeout(300000);
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)));
page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 200)); });
await page.addInitScript(() => {
  window.__rafq = []; window.__manual = false;
  const orig = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => { if (window.__manual) { window.__rafq.push(cb); return 0; } return orig(cb); };
});
const G = (fn, arg) => page.evaluate(fn, arg);
const waitMode = async (m, t = 300000) => {
  const end = Date.now() + t;
  while (Date.now() < end) {
    if (await G((m) => !!window.__golf && window.__golf.mode === m, m)) return;
    await G(() => { if (window.__manual && window.__golf) window.__golf.advance(0.1); });
    await page.waitForTimeout(250);
  }
  throw new Error("waitMode " + m);
};
const net = []; page.on("response", async (rs) => { try { const b = await rs.body(); net.push([rs.url().replace(base, ""), b.length, Date.now() - t0]); } catch {} });
const t0 = Date.now();
await page.goto(base + (process.env.QUERY || ""), { waitUntil: "load" });
const tLoad = Date.now() - t0;
await page.waitForFunction(() => window.__golf && (window.__golf.mode === "intro" || window.__golf.mode === "aim"), null, { timeout: 300000 });
const tPlayable = Date.now() - t0;
await G(() => window.__golf.world.ready);
const tReady = Date.now() - t0;
// from here the page's own loop is parked: the harness renders only the frames it measures (swiftshader is slow)
await G(() => { window.__manual = true; });
const res = { dev, tLoad, tPlayable, tReady, scenes: {} };
{ const assets = net.filter((n) => !/\.(ts|js|mjs|css)(\?|$)|@vite|node_modules|@fs/.test(n[0])); res.netAssetsMB = +(assets.reduce((a, n) => a + n[1], 0) / 1048576).toFixed(2); res.netTop = assets.sort((a, b) => b[1] - a[1]).slice(0, 14).map((n) => n[0] + " " + (n[1] / 1048576).toFixed(2) + "MB @" + n[2] + "ms"); console.log("net", res.netAssetsMB, "MB", JSON.stringify(res.netTop)); }
async function measure(name) {
  await G(() => window.__golf.world.ready);
  await page.waitForTimeout(1500);
  const stats = await G(() => {
    window.__manual = true;
    const g = window.__golf, w = g.world, r = w.renderer;
    // warm: let lod / instancing settle and shaders compile
    for (let i = 0; i < 2; i++) { w.update(1 / 30); w.render(); }
    const times = [];
    for (let i = 0; i < 4; i++) { const a = performance.now(); w.update(1 / 30); w.render(); times.push(performance.now() - a); }
    r.getContext().finish();
    // per-pass breakdown of one frame
    const passes = []; const ri = r.info.render;
    const oR = r.render.bind(r), oS = r.shadowMap.render.bind(r.shadowMap);
    let inShadow = 0, shC = 0, shT = 0;
    r.shadowMap.render = (...a) => { inShadow = 1; const c0 = ri.calls, t0 = ri.triangles; oS(...a); inShadow = 0; shC += ri.calls - c0; shT += ri.triangles - t0; };
    const per = {}; const oB = r.renderBufferDirect.bind(r);
    r.renderBufferDirect = (cam, sc, geo, mat, obj, grp) => { const t0 = ri.triangles, c0 = ri.calls; oB(cam, sc, geo, mat, obj, grp); let nm = obj.name || (obj.parent && obj.parent.name) || obj.type; nm = nm.replace(/-\d+$/, ""); const key = (inShadow ? "S:" : "M:") + nm; const a = per[key] || (per[key] = { c: 0, t: 0 }); a.c += ri.calls - c0; a.t += ri.triangles - t0; };
    r.render = (sc, cam) => { const c0 = ri.calls, t0 = ri.triangles, s0 = shC, st0 = shT; oR(sc, cam); passes.push({ n: (sc === w.scene ? (sc.overrideMaterial ? "scene:" + sc.overrideMaterial.type : "scene") : "fs"), c: ri.calls - c0 - (shC - s0), t: ri.triangles - t0 - (shT - st0) }); };
    w.render();
    r.render = oR; r.shadowMap.render = oS; r.renderBufferDirect = oB;
    const perTop = Object.entries(per).sort((a, b) => b[1].t - a[1].t).slice(0, 16).map(([k, v]) => k + " " + v.c + "c " + Math.round(v.t / 1000) + "k");
    const agg = {}; for (const x of passes) { const a = agg[x.n] || (agg[x.n] = { c: 0, t: 0, k: 0 }); a.c += x.c; a.t += x.t; a.k++; }
    agg.shadow = { c: shC, t: shT, k: 1 };
    // biggest draws in the main scene (visible meshes by triangle count)
    const big = []; w.scene.traverse((o) => { if (!o.isMesh || !o.visible) return; let vis = true; for (let p = o.parent; p; p = p.parent) if (!p.visible) vis = false; if (!vis) return; const gI = o.geometry; const tri = (gI.index ? gI.index.count : (gI.attributes.position ? gI.attributes.position.count : 0)) / 3 * (o.isInstancedMesh ? o.count : 1); big.push([(o.name || o.parent && o.parent.name || o.type) + (o.isInstancedMesh ? "[i" + o.count + "]" : ""), Math.round(tri), o.castShadow ? "cs" : ""]); });
    big.sort((a, b) => b[1] - a[1]);
    window.__brk = { agg, big: big.slice(0, 12), top: perTop, meshes: big.length };
    times.sort((a, b) => a - b);
    const info = r.info;
    // texture + render target memory estimate
    const seen = new Set(); let texB = 0, texN = 0; window.__texl = [];
    const bpp = (t) => (t.type === 1016 || t.type === 1015 ? (t.type === 1016 ? 8 : 16) : t.format === 1028 /*Red*/ ? 1 : 4);
    const addTex = (t) => {
      if (!t || !t.isTexture || seen.has(t)) return; seen.add(t);
      const im = t.image; let wd = 0, ht = 0, d = 1;
      if (t.isCubeTexture) { const f = (im && im[0]) || {}; wd = f.width || 0; ht = f.height || 0; d = 6; }
      else if (im) { wd = im.width || im.videoWidth || 0; ht = im.height || im.videoHeight || 0; d = im.depth || 1; }
      if (!wd) return;
      texN++; const by = wd * ht * d * bpp(t) * (t.generateMipmaps || (t.mipmaps && t.mipmaps.length > 1) ? 1.333 : 1); texB += by; (window.__texl || (window.__texl = [])).push([String((im && (im.currentSrc || im.src)) || t.name || t.type).split("/").pop().slice(0, 40) + " " + wd + "x" + ht + (d > 1 ? "x" + d : ""), +(by / 1048576).toFixed(1)]);
    };
    w.scene.traverse((o) => {
      if (!o.visible && o !== w.scene) return;
      const mm = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mm) { for (const v of Object.values(m)) addTex(v); if (m.uniforms) for (const u of Object.values(m.uniforms)) addTex(u && u.value); }
    });
    addTex(w.scene.environment);
    const q = w.quality, W = r.domElement.width, H = r.domElement.height, px = W * H;
    let rtB = px * (8 * Math.max(1, q.samples) + 4 * Math.max(1, q.samples)) /* msaa colour + depth */ + px * 8 * 2 /* resolved ping-pong */ + px * 4 /* resolved depth */;
    if (q.bloom) rtB += px * q.bloomScale * q.bloomScale * 8 * 2 * 1.4;
    if (q.ao) rtB += px * q.aoScale * q.aoScale * (4 * 3 + 8);
    if (q.smaa) rtB += px * 4 * 2 + 160 * 560 + 64 * 16 * 4;
    const sm = w.sun.shadow.mapSize.x; rtB += sm * sm * 4 * 1;
    // mountain triangles
    let mtnTris = 0; w.scene.traverse((o) => { if (o.isMesh && o.parent && o.parent.name === "mountains" && o.visible) mtnTris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
    return {
      calls: info.render.calls, tris: info.render.triangles, points: info.render.points, lines: info.render.lines,
      geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs ? info.programs.length : -1,
      texMB: +(texB / 1048576).toFixed(1), texN, rtMB: +(rtB / 1048576).toFixed(1), mtnTris,
      jsMedMs: +times[2].toFixed(1), jsMaxMs: +times[3].toFixed(1), pr: r.getPixelRatio(), buf: W + "x" + H,
      tier: q.tier || (q.mobile ? "mobile" : "desktop"), shadow: sm, mode: g.mode, brk: window.__brk, texTop: window.__texl.sort((a, b) => b[1] - a[1]).slice(0, 10),
    };
  });
  res.scenes[name] = stats;
  console.log(name, JSON.stringify(stats));
  if (!process.env.NOSHOT) await page.screenshot({ path: shotDir + "/perf-" + tag + "-" + dev + "-" + name + ".png" });
}
for (const s of scenes) {
  if (s === "tee" || s === "mid" || s === "flight" || s === "green") {
    if ((await G(() => window.__golf.mode)) === "intro") { await G(() => document.getElementById("start").click()); await waitMode("aim"); }
    if ((await G(() => window.__golf.gameMode)) !== "round") { await G(() => window.__golf.resume()); await waitMode("aim"); }
    if (s === "tee") { await G(() => window.__golf.advance(2)); await measure("tee"); }
    if (s === "mid") {
      await G(() => { const g = window.__golf; const q = g.findSpot("fairway", 140, 230); if (q) g.placeBall(q.x, q.z); g.advance(2); });
      await measure("mid");
    }
    if (s === "flight") {
      await G(() => window.__golf.strike(0.97, 0));
      await G(() => window.__golf.advance(4.5));
      await measure("flight");
      await G(() => { window.__golf.finish(); window.__golf.advance(8, "aim"); });
    }
    if (s === "green") {
      await G(() => { const g = window.__golf; const q = g.findSpot("green", 4, 9); if (q) g.placeBall(q.x, q.z); g.advance(2); });
      await measure("green");
    }
  } else if (s === "range" || s === "putting") {
    await G((k) => window.__golf.practice(k), s); await waitMode("aim"); await G(() => window.__golf.advance(2));
    await measure(s);
  } else if (s === "leak") {
    if ((await G(() => window.__golf.mode)) === "intro") { await G(() => document.getElementById("start").click()); await waitMode("aim"); }
    const rows = [];
    const H = +(process.env.HOLES || 18);
    for (let h = 1; h <= H; h++) {
      const hh = ((h - 1) % 18) + 1;
      const tt = Date.now();
      await G((n) => window.__golf.loadHole(n), hh);
      await G(() => window.__golf.world.ready);
      const m = await G(() => { const w = window.__golf.world; w.update(1 / 30); w.render(); const i = w.renderer.info; return { geo: i.memory.geometries, tex: i.memory.textures, prog: i.programs.length, heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : -1, calls: i.render.calls, tris: i.render.triangles }; });
      rows.push({ hole: hh, ms: Date.now() - tt, ...m });
      console.log("hole", hh, JSON.stringify(m), Date.now() - tt, "ms");
    }
    res.leak = rows;
  }
}
res.errors = errs;
console.log("errors", errs.length, JSON.stringify(errs.slice(0, 5)));
if (outJson) fs.writeFileSync(outJson, JSON.stringify(res, null, 1));
await browser.close();
