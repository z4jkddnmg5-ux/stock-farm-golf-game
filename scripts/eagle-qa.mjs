// Hole 8 eagles QA: node scripts/eagle-qa.mjs <plan> [outdir]  (run under flock /tmp/stockfarm-browser.lock; BASE = a static build)
// plan items: photo | close | perch | phone (W/H env) | fly:<t> | cam:<t>
import { chromium } from "playwright-core";
const out = (process.argv[3] || "/workspace/sf-eagle-qa") + "/";
const base = process.env.BASE || "http://127.0.0.1:5511/stock-farm-golf-game/";
const W = +(process.env.W || 1280), H = +(process.env.H || 720);
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: +(process.env.DPR || 1), isMobile: !!process.env.MOBILE, hasTouch: !!process.env.MOBILE });
const page = await ctx.newPage(); page.setDefaultTimeout(240000);
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 300)));
page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 200)); });
await page.addInitScript(() => {
  window.__rafq = []; window.__manual = false;
  const orig = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => { if (window.__manual) { window.__rafq.push(cb); return 0; } return orig(cb); };
});
const G = (fn, arg) => page.evaluate(fn, arg);
await page.goto(base + "?fly=" + (process.env.FLY || "0") + "&hole=8" + (process.env.Q || ""), { waitUntil: "load" });
await page.waitForFunction(() => window.__golf && window.__golf.mode === "intro", null, { timeout: 240000 });
await G(() => window.__golf.world.ready);
await page.waitForTimeout(2000);
await G(() => document.getElementById("start").click());
await page.waitForTimeout(500);
await G(() => { window.__manual = true; window.__now = performance.now() + 120000; });
const warm = async (n) => { for (let i = 0; i < n; i++) await G(() => { window.__now += 1000 / 30; const q = window.__rafq.splice(0); q.forEach((cb) => cb(window.__now)); }); };
const render = async (n = 2) => { for (let i = 0; i < n; i++) await G(() => { window.__now += 1000 / 30; const q = window.__rafq.splice(0); q.forEach((cb) => cb(window.__now)); }); };
const snap = async (name) => { await render(3); await page.screenshot({ path: out + name + ".png" }); console.log("shot", name, JSON.stringify(await G(() => ({ mode: window.__golf.mode, cam: window.__golf.world.camera.position.toArray().map((v) => +v.toFixed(1)), eagle: window.__eagle ? window.__eagle.info : null })))); };
let camN = 0;
const plan = (process.argv[2] || "photo").split(",");
await warm(+(process.env.WARM || 70)); // mountains surface out of the haze over ~1.4 s of frames
for (const p of plan) {
  if (p === "photo" || p === "perch") {
    await G((perch) => {
      const w = window.__golf.world, e = w.eagles; w.eaglesRun = false; window.__qaFov = w.camera.fov;
      if (e) e.pair.clock = 5; // perched (the photo: two small dark shapes at the top of the tree)
      // the user's spot: the green-side bank of the pond (last dry ground on the line green -> tree), phone-camera eye height and lens
      const c = window.__golf.course, x = -3.3, z = -415.0, y = c.heightAt(x, z) + 1.6;
      const V = w.camera.position.constructor;
      w.camera.fov = 62; w.camera.updateProjectionMatrix();
      w.showPreview(null, null);
      w.setCamera(new V(x, y, z), new V(-10.9, c.heightAt(-10.9, -328.3) + 6.5, -328.3), true);
      for (const id of ["hud", "controls", "side"]) document.getElementById(id)?.style.setProperty("visibility", "hidden");
    }, p === "photo");
    await snap(p === "photo" ? "photo-view" : "photo-view-perched");
    await G(() => { const w = window.__golf.world; w.eaglesRun = true; w.camera.fov = window.__qaFov || 50; w.camera.updateProjectionMatrix(); for (const id of ["hud", "controls", "side"]) document.getElementById(id)?.style.removeProperty("visibility"); }); // back to the game state
  } else if (p === "close") {
    await G(() => {
      const w = window.__golf.world, e = w.eagles; w.eaglesRun = false;
      e.pair.clock = e.pair.birds[0].tSoar + 6;
      const s = e.pair.state(0), V = w.camera.position.constructor;
      const fx = Math.cos(s.yaw), fz = Math.sin(s.yaw);
      w.setCamera(new V(s.pos.x - fz * 4.5 + fx * 2, s.pos.y + 0.8, s.pos.z + fx * 4.5 + fz * 2), new V(s.pos.x, s.pos.y, s.pos.z), true);
    });
    await snap("eagle-closeup");
  } else if (p === "dbg") {
    console.log("dbg", JSON.stringify(await G(() => { const w = window.__golf.world, e = w.eagles, cam = w.camera; cam.updateMatrixWorld();
      return e.models.map((m) => { const v = m.root.position.clone(); const n = v.clone().project(cam); const wp = new v.constructor(); m.root.getWorldPosition(wp); let meshes = 0, vis = 0; m.root.traverse((o) => { if (o.isMesh) { meshes++; let ok = true; let q = o; while (q) { if (!q.visible) ok = false; q = q.parent; } if (ok) vis++; } });
        return { wp: wp.toArray().map((x) => +x.toFixed(1)), meshes, vis, near: cam.near, far: cam.far, layers: m.root.children[0].layers.mask, camLayers: cam.layers.mask, scale: m.root.scale.toArray(), p: v.toArray().map((x) => +x.toFixed(1)), visRoot: m.root.visible, parentVis: m.root.parent && m.root.parent.visible, ndc: n.toArray().map((x) => +x.toFixed(2)), inScene: !!m.root.parent }; }).concat([{ cam: cam.position.toArray().map((x) => +x.toFixed(1)), c: e.pair.centroid() }]); })));
  } else if (p === "leafdbg") {
    console.log("leafdbg", JSON.stringify(await G(() => { const out = []; window.__golf.world.scene.traverse((o) => { if (o.name === "deciduous") o.children.forEach((ch) => { const m = new ch.matrix.constructor(); let s = null; if (ch.isInstancedMesh) { ch.getMatrixAt(0, m); s = m.elements.slice(0, 3).map((x) => +x.toFixed(2)); } out.push({ type: ch.type, count: ch.count, vis: ch.visible, s, col: ch.instanceColor ? Array.from(ch.instanceColor.array.slice(0, 3)).map((x) => +x.toFixed(2)) : null, bs: ch.boundingSphere ? [ch.boundingSphere.radius] : null, layers: ch.layers.mask }); }); });
      const btn = [...document.querySelectorAll("button")].find((b) => /MULLIGAN/i.test(b.textContent || "")); let ids = []; for (let e = btn; e; e = e.parentElement) ids.push(e.id || e.className);
      return { out, ids }; })));
  } else if (p === "skipfly") {
    await G(() => { window.__fly.skip(); window.__fly.advance(1.2); });
    console.log("after skip", JSON.stringify(await G(() => ({ mode: window.__golf.mode, fly: window.__fly.phase }))));
  } else if (p.startsWith("fly:")) {
    const t = +p.slice(4);
    await G((t) => { if (!window.__fly.phase) { window.__fly.replay(); window.__flyT = 0; } window.__fly.advance(Math.max(0, t - (window.__flyT || 0))); window.__flyT = t; }, t);
    await snap("flyover-" + t);
  } else if (p.startsWith("cam:")) {
    const t = +p.slice(4);
    await G((t) => window.__eagle.qaPlay(t), t);
    await snap("eaglecam-" + (process.env.TAG || "") + (++camN));
  }
}
console.log("errors:", JSON.stringify(errs));
await browser.close();
