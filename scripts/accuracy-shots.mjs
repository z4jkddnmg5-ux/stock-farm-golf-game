// Course accuracy renders: node scripts/accuracy-shots.mjs <base> <holes,comma>
// Per hole: tmp-verify/accuracy/shots/hole-N-top.png (straight-down render of the playing corridor, tee at the bottom, same frame as
// scripts/accuracy-compare.py) and hole-N-appr.png (low approach view toward the green, like the end of the club's drone tour).
import { chromium } from "playwright-core";
import fs from "node:fs";
const base = process.argv[2] ?? "http://127.0.0.1:5199/stock-farm-golf-game/";
const holes = (process.argv[3] ?? "3").split(",").map(Number);
const out = new URL("../tmp-verify/accuracy/shots/", import.meta.url).pathname; fs.mkdirSync(out, { recursive: true });
const launch = () => chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let bad = 0;
for (const n0 of holes) for (let attempt = 0; attempt < 3; attempt++) { const n = n0; let ctx = null; let okHole = false; const browser = await launch(); try {
  const d = JSON.parse(fs.readFileSync(new URL("../public/holes/hole-" + n + ".json", import.meta.url)));
  const s = d.surface; const uspan = s.nu * s.step, vspan = s.nv * s.step;
  const W = 640, H = Math.round(W * vspan / uspan);
  ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage(); const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  await page.goto(base + "?demo=tee&hole=" + n, { waitUntil: "networkidle", timeout: 240000 });
  await page.waitForFunction(() => window.__golf && window.__golf.world && window.__golf.course && window.__golf.mode === "aim", null, { timeout: 240000 });
  await page.waitForTimeout(3000);
  await page.evaluate(() => { for (const id of ["hud", "controls", "side"]) { const e = document.getElementById(id); if (e) e.style.display = "none"; } document.querySelectorAll(".toast,.banner,.card,.overlay,.modal").forEach((e) => { e.style.display = "none"; }); });
  await page.evaluate(({ s }) => {
    const w = window.__golf.world, c = window.__golf.course;
    const cx = s.u0 + s.nu * s.step / 2, cz = -(s.v0 + s.nv * s.step / 2);
    const g = c.inBounds(cx, cz) ? c.heightAt(cx, cz) : 0;
    const fov = 24; const D = (s.nv * s.step / 2) / Math.tan(fov * Math.PI / 360);
    w.camera.up.set(0, 0, -1); w.camera.fov = fov; w.camera.far = 90000; w.camera.updateProjectionMatrix();
    w.setCamera({ x: cx, y: g + D, z: cz }, { x: cx, y: g, z: cz + 0.001 }, true);
  }, { s });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: out + "hole-" + n + "-top.png", timeout: 240000 });
  await page.evaluate(({ cl }) => {
    const w = window.__golf.world, c = window.__golf.course, p = c.pin;
    const prev = cl[cl.length - 2]; let dx = prev[0] - p.x, dz = -prev[1] - p.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const back = 62, cx = p.x + dx * back, cz = p.z + dz * back;
    const g = c.inBounds(cx, cz) ? c.heightAt(cx, cz) : p.y;
    w.camera.up.set(0, 1, 0); w.camera.fov = 52; w.camera.updateProjectionMatrix();
    w.setCamera({ x: cx, y: Math.max(g, p.y) + 11, z: cz }, { x: p.x - dx * 8, y: p.y, z: p.z - dz * 8 }, true);
  }, { cl: d.centerline });
  await page.setViewportSize({ width: 960, height: 540 });
  await page.evaluate(() => { const w = window.__golf.world; w.camera.fov = 52; w.camera.updateProjectionMatrix(); });
  await page.waitForTimeout(4000);
  await page.evaluate(() => { const w = window.__golf.world; w.camera.fov = 52; w.camera.updateProjectionMatrix(); });
  await page.waitForTimeout(800);
  await page.screenshot({ path: out + "hole-" + n + "-appr.png", timeout: 240000 });
  // cart path close-up: middle of the longest traced path inside the corridor, seen from 9 m off to the side
  if (d.cartPaths && d.cartPaths.lines.length) {
    const inS = (q) => q[0] > s.u0 + 20 && q[0] < s.u0 + s.nu - 20 && q[1] > s.v0 + 20 && q[1] < s.v0 + s.nv - 20;
    let best = null, bl = 0;
    for (const ln of d.cartPaths.lines) { const q = ln.filter(inS); if (q.length > bl) { bl = q.length; best = q; } }
    if (best && best.length > 12) {
      const k = Math.floor(best.length / 2), a = best[k - 5], b = best[k + 5], m = best[k];
      await page.evaluate(({ a, b, m }) => {
        const w = window.__golf.world, c = window.__golf.course;
        let tx = b[0] - a[0], tv = b[1] - a[1]; const l = Math.hypot(tx, tv) || 1; tx /= l; tv /= l;
        const cx = m[0] + tv * 9 - tx * 6, cv = m[1] - tx * 9 - tv * 6;
        const g = c.heightAt(m[0], -m[1]);
        w.camera.up.set(0, 1, 0); w.camera.fov = 50; w.camera.updateProjectionMatrix();
        w.setCamera({ x: cx, y: Math.max(c.heightAt(cx, -cv), g) + 5, z: -cv }, { x: m[0] + tx * 4, y: g, z: -(m[1] + tv * 4) }, true);
      }, { a, b, m });
      await page.waitForTimeout(3500);
      await page.screenshot({ path: out + "hole-" + n + "-path.png", timeout: 240000 });
    }
  }
  console.log((errs.length ? "BAD " : "OK ") + "hole " + n, errs.slice(0, 3).join(" | "));
  if (errs.length) bad++;
  await ctx.close(); okHole = true;
} catch (e) { console.log("FAIL hole " + n, String(e).split("\n")[0]); if (attempt) bad++; if (ctx) await ctx.close().catch(() => {}); } await browser.close().catch(() => {}); if (okHole) break; }
process.exit(bad ? 1 : 0);
