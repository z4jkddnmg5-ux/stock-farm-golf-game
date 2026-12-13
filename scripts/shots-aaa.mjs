// AAA graphics QA (adds bunker-N, teeclose-N, collar-N to shots18 items): node scripts/shots18.mjs <base> <prefix> [list]
// items: tee-N, appr-N (after a pure drive), sage-N / fescue-N / scrub-N (player-height close-ups of the nearest plant),
//        green-N (low view across the green to the pin), putt-N (putting view). Prefix m: (mobile 390x844) or d: (desktop 1280x800).
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:4751/stock-farm-golf-game/";
const prefix = process.argv[3] ?? "b9";
const list = (process.argv[4] ?? "m:tee-10,m:tee-18,m:sage-18,m:putt-18").split(",");
const out = new URL("../tmp-verify/", import.meta.url).pathname;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let bad = 0;
for (const item of list) {
  const [dev, rest] = item.split(":");
  const [kind, n] = rest.split("-");
  const mob = dev === "m";
  const ctx = await browser.newContext({ viewport: mob ? { width: 390, height: 844 } : { width: 1280, height: 800 }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
  const page = await ctx.newPage();
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  await page.goto(base + "?demo=" + (kind === "putt" || kind === "collar" || kind === "bunker" ? "putt" : "tee") + "&hole=" + n, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__golf && window.__golf.mode === "aim", null, { timeout: 180000 });
  await page.waitForTimeout(2500);
  let info = {};
  if (kind === "appr") {
    await page.evaluate(() => window.__golf.strike(0.97, 0));
    // the swing plays before the flight starts: keep fast-forwarding until the ball has settled and we're aiming again
    await page.waitForFunction(() => { window.__golf.finish(); return window.__golf.mode === "aim"; }, null, { timeout: 240000, polling: 400 });
    await page.waitForTimeout(4000);
  }
  if (kind === "sage" || kind === "fescue" || kind === "scrub") {
    const want = kind === "sage" ? [0, 1] : kind === "scrub" ? [2] : [3];
    info = await page.evaluate((want) => {
      const w = window.__golf.world, c = window.__golf.course;
      const m4 = new (w.camera.matrix.constructor)();
      let best = null;
      const target = { x: 0, z: -60 }; // near the Gold tee, toward the hole
      for (const ch of w.vegChunks) {
        if (!want.includes(ch.kind)) continue;
        const im = ch.mesh;
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, m4); const e = m4.elements;
          const x = e[12], z = e[14], sy = Math.hypot(e[4], e[5], e[6]);
          const d = Math.hypot(x - target.x, z - target.z);
          if (sy > (want[0] === 3 ? 0.6 : 1.1) && (!best || d < best.d)) best = { x, y: e[13], z, d, sy };
        }
      }
      if (!best) return null;
      // stand ~3.5 m away on the downhill / open side at eye height, look at the crown
      let cam = null, bestScore = -1e9;
      for (let a = 0; a < 6.28; a += 0.4) {
        const cx = best.x + Math.cos(a) * 3.6, cz = best.z + Math.sin(a) * 3.6;
        const h = c.heightAt(cx, cz); const s = (best.y - h) + Math.sin(a + 0.6) * 0.3;
        if (s > bestScore) { bestScore = s; cam = { x: cx, y: h + 1.45, z: cz }; }
      }
      w.setCamera(cam, { x: best.x, y: best.y + best.sy * 0.32, z: best.z }, true);
      document.getElementById("hud").style.display = "none"; document.getElementById("controls").style.display = "none"; document.getElementById("side").style.display = "none";
      return { plant: best, cam };
    }, want);
    await page.waitForTimeout(3500);
  }

  if (kind === "bunker" || kind === "teeclose" || kind === "collar") {
    info = await page.evaluate((kind) => {
      const w = window.__golf.world, c = window.__golf.course, s = c.data.surface, p = c.pin, b = window.__golf.ball;
      let best = null;
      if (kind === "bunker") {
        for (let j = 0; j < s.nv; j++) for (let i = 0; i < s.nu; i++) {
          if (c.classes[j * s.nu + i] !== 6) continue;
          const x = s.u0 + (i + 0.5) * s.step, z = -(s.v0 + (j + 0.5) * s.step);
          const d = Math.hypot(x - p.x, z - p.z);
          if (!best || d < best.d) best = { x, z, d };
        }
        if (!best) return null;
        // stand on the far (fairway) side of the bunker, ~5 m out from its nearest edge, looking across the sand at the lip
        const dx = best.x - p.x, dz = best.z - p.z, l = Math.hypot(dx, dz) || 1;
        let cx = best.x + dx / l * 3, cz = best.z + dz / l * 3;
        for (let k = 0; k < 40 && c.surfaceAt(cx, cz) === "bunker"; k++) { cx += dx / l * 0.5; cz += dz / l * 0.5; }
        cx += dx / l * 2.5; cz += dz / l * 2.5;
        w.setCamera({ x: cx, y: c.heightAt(cx, cz) + 1.5, z: cz }, { x: best.x, y: c.heightAt(best.x, best.z) - 0.1, z: best.z }, true);
      } else if (kind === "collar") {
        const dx = b.x - p.x, dz = b.z - p.z, l = Math.hypot(dx, dz) || 1;
        // walk out from the pin until we leave the green, then look back along the collar
        let ex = p.x, ez = p.z;
        for (let k = 0; k < 200 && c.surfaceAt(ex, ez) === "green"; k++) { ex += dx / l * 0.25; ez += dz / l * 0.25; }
        const cx = ex + dx / l * 2.2, cz = ez + dz / l * 2.2;
        w.setCamera({ x: cx, y: c.heightAt(cx, cz) + 0.9, z: cz }, { x: ex - dx / l * 1.5, y: c.heightAt(ex, ez), z: ez - dz / l * 1.5 }, true);
        best = { ex, ez };
      } else {
        const dx = p.x - b.x, dz = p.z - b.z, l = Math.hypot(dx, dz) || 1;
        const cx = b.x - dx / l * 2.6 + dz / l * 1.2, cz = b.z - dz / l * 2.6 - dx / l * 1.2;
        w.setCamera({ x: cx, y: c.heightAt(cx, cz) + 1.1, z: cz }, { x: b.x + dx / l * 1.0, y: b.y + 0.2, z: b.z + dz / l * 1.0 }, true);
        best = { b };
      }
      for (const id of ["hud", "controls", "side"]) { const e = document.getElementById(id); if (e) e.style.display = "none"; }
      w.setGreenGrid(false);
      return best;
    }, kind);
    await page.waitForTimeout(3500);
  }

  if (kind === "fair" || kind === "fairlow" || kind === "fairmid" || kind === "fedge") {
    info = await page.evaluate((kind) => {
      const w = window.__golf.world, c = window.__golf.course, p = c.pin;
      const pts = c.data.centerline.map(([u, v]) => ({ x: u, z: -v }));
      // walk the real centerline from the tee; take the fairway point closest to ~135 m from the pin
      let best = null;
      for (let i = 1; i < pts.length; i++) for (let k = 0; k < 20; k++) {
        const t = k / 20, x = pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, z = pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t;
        if (c.surfaceAt(x, z) !== "fairway") continue;
        const d = Math.abs(Math.hypot(x - p.x, z - p.z) - 135);
        if (!best || d < best.d) best = { x, z, d };
      }
      if (!best) return null;
      const dx = p.x - best.x, dz = p.z - best.z, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l;
      const y = c.heightAt(best.x, best.z);
      w.focusShadow({ x: best.x, y, z: best.z });
      if (kind === "fedge") {
        // walk right from the fairway point to the real fairway edge, stand 3 m inside it, look along the edge + first cut
        const rx = -uz, rz = ux; let ex = best.x, ez = best.z;
        for (let k = 0; k < 200 && c.surfaceAt(ex, ez) === "fairway"; k++) { ex += rx * 0.25; ez += rz * 0.25; }
        const cx = ex - rx * 3 - ux * 3, cz = ez - rz * 3 - uz * 3;
        w.setCamera({ x: cx, y: c.heightAt(cx, cz) + 1.5, z: cz }, { x: ex + ux * 14 + rx * 0.5, y: c.heightAt(ex + ux * 14, ez + uz * 14), z: ez + uz * 14 + rz * 0.5 }, true);
        w.focusShadow({ x: cx, y: c.heightAt(cx, cz), z: cz });
      } else if (kind === "fairmid") {
        // mid-fairway on the ground looking ~120 m down the rest of the hole (mid-to-far fairway read)
        const cx = best.x - ux * 2, cz = best.z - uz * 2;
        w.setCamera({ x: cx, y: c.heightAt(cx, cz) + 1.75, z: cz }, { x: best.x + ux * 120, y: c.heightAt(best.x + ux * 120, best.z + uz * 120) + 1.2, z: best.z + uz * 120 }, true);
      } else if (kind === "fair") {
        const cx = best.x - ux * 4, cz = best.z - uz * 4;
        w.setCamera({ x: cx, y: c.heightAt(cx, cz) + 1.7, z: cz }, { x: best.x + ux * 40, y: c.heightAt(best.x + ux * 40, best.z + uz * 40) + 0.5, z: best.z + uz * 40 }, true);
      } else {
        const cx = best.x - ux * 1.5 + uz * 0.6, cz = best.z - uz * 1.5 - ux * 0.6;
        w.setCamera({ x: cx, y: c.heightAt(cx, cz) + 0.75, z: cz }, { x: best.x + ux * 4, y: c.heightAt(best.x + ux * 4, best.z + uz * 4), z: best.z + uz * 4 }, true);
      }
      for (const id of ["hud", "controls", "side"]) { const e = document.getElementById(id); if (e) e.style.display = "none"; }
      const t = window.__golf.tanner(); if (t) t.visible = false;
      w.ball.visible = false;
      w.showPreview(null, null);
      return best;
    }, kind);
    await page.waitForTimeout(4000);
  }
  if (kind === "teefw") {
    // standing on the Gold tee at eye height, looking straight down the real fairway (first centerline leg), no HUD
    info = await page.evaluate(() => {
      const w = window.__golf.world, c = window.__golf.course, t = c.teePos("gold");
      const cl = c.data.centerline.map(([u, v]) => ({ x: u, z: -v }));
      const a = cl[0], b = cl[1], l = Math.hypot(b.x - a.x, b.z - a.z) || 1, ux = (b.x - a.x) / l, uz = (b.z - a.z) / l;
      const along = Math.min(l, 230), lx = a.x + ux * along, lz = a.z + uz * along;
      const dx = lx - t.x, dz = lz - t.z, dl = Math.hypot(dx, dz) || 1;
      const cx = t.x - dx / dl * 3, cz = t.z - dz / dl * 3;
      w.focusShadow({ x: t.x, y: t.y, z: t.z });
      w.setCamera({ x: cx, y: c.heightAt(cx, cz) + 1.75, z: cz }, { x: lx, y: c.heightAt(lx, lz) + 1.0, z: lz }, true);
      for (const id of ["hud", "controls", "side"]) { const e = document.getElementById(id); if (e) e.style.display = "none"; }
      const tn = window.__golf.tanner(); if (tn) tn.visible = false;
      w.showPreview(null, null);
      return { lx, lz };
    });
    await page.waitForTimeout(4000);
  }
  if (kind === "green") {
    await page.evaluate(() => {
      const w = window.__golf.world, c = window.__golf.course, p = c.pin;
      const dx = -p.x, dz = -p.z, l = Math.hypot(dx, dz); // from the fairway side
      const cam = { x: p.x + dx / l * 16, z: p.z + dz / l * 16 };
      w.setCamera({ x: cam.x, y: c.heightAt(cam.x, cam.z) + 1.6, z: cam.z }, { x: p.x, y: p.y + 0.6, z: p.z }, true);
      document.getElementById("hud").style.display = "none"; document.getElementById("controls").style.display = "none"; document.getElementById("side").style.display = "none";
    });
    await page.waitForTimeout(3500);
  }
  const m = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ih: innerHeight, calls: window.__golf.world.renderer.info.render.calls, tris: window.__golf.world.renderer.info.render.triangles, veg: window.__golf.vegCounts, geos: window.__golf.world.renderer.info.memory.geometries, texs: window.__golf.world.renderer.info.memory.textures, turf: window.__golf.world.turfCounts, patch: window.__golf.world.turf && window.__golf.world.turf.patchCount() }));
  await page.screenshot({ timeout: 240000, path: out + prefix + "-" + rest + (mob ? "-m" : "-d") + ".png" });
  const ok = !errs.length && m.sh <= m.ih;
  if (!ok) bad++;
  console.log((ok ? "OK " : "BAD ") + item, JSON.stringify({ ...m, info }), errs.slice(0, 3).join(" | "));
  await ctx.close();
}
await browser.close();
console.log(bad ? "FAILURES " + bad : "all clean");
process.exit(bad ? 1 : 0);
