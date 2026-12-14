// Camera QA: frame sequences (address, top, impact, early flight, apex, landing, rest) + per-frame camera/line numbers.
// node scripts/cam-qa.mjs <scenario> [outdir]   scenarios: h1d, par3, wedge, range, putt   (run under flock /tmp/stockfarm-browser.lock)
import { chromium } from "playwright-core";
import fs from "node:fs";
const sc = process.argv[2] || "h1d";
const out = (process.argv[3] || "/workspace/sf-pr2-qa") + "/";
const base = process.env.BASE || "http://127.0.0.1:5199/stock-farm-golf-game/";
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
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
const waitMode = (m, t = 240000) => page.waitForFunction((m) => window.__golf && window.__golf.mode === m, m, { timeout: t });
await page.goto(base, { waitUntil: "load" });
await page.waitForFunction(() => window.__golf && (window.__golf.mode === "intro" || window.__golf.mode === "aim"), null, { timeout: 240000 });
await G(() => window.__golf.world.ready);
if (sc === "range") { await G(() => window.__golf.practice("range")); await waitMode("aim"); }
else if (sc === "putt") { await G(() => window.__golf.practice("putting")); await waitMode("aim"); }
else {
  await G(() => document.getElementById("start").click()); await waitMode("aim", 600000);
  const hole = { h1d: 1, par3: +(process.env.HOLE || 7), wedge: 1 }[sc];
  if (hole !== 1 || sc !== "h1d") { await G((h) => window.__golf.loadHole(h), hole); await waitMode("aim", 600000).catch(() => {}); }
  if (sc === "wedge") {
    const p = await G(() => { const g = window.__golf; const q = g.findSpot("fairway", 52, 58); if (q) g.placeBall(q.x, q.z); return q; });
    console.log("wedge spot", JSON.stringify(p));
    await G(() => window.__golf.setClub("LW"));
  }
  if (sc === "par3") await G(() => window.__golf.setClub("7i"));
}
await G(() => window.__golf.world.ready);
await page.waitForTimeout(3500);
// from here on the page loop only runs when we say so
await G(() => {
  window.__manual = true; window.__now = performance.now() + 120000; window.__anom = []; /* stay ahead of the real rAF clock: loop dt never negative */
  const w = window.__golf.world, u = w.update.bind(w), sc = w.setCamera.bind(w);
  w.update = (dt) => { if (!(dt >= 0 && dt < 0.2)) window.__anom.push("update dt=" + dt); u(dt); const c = w.camera.position; if (!(Math.abs(c.x) < 1e5 && Math.abs(c.y) < 1e4 && Math.abs(c.z) < 1e5)) window.__anom.push("cam pos " + [c.x, c.y, c.z].join(",") + " dt=" + dt + " mode=" + window.__golf.mode); };
  w.setCamera = (p, l, snap, sp) => { if (![p.x, p.y, p.z, l.x, l.y, l.z].every((v) => Math.abs(v) < 1e5)) window.__anom.push("setCamera bad " + [p.x, p.y, p.z, l.x, l.y, l.z].join(",")); sc(p, l, snap, sp); };
});
await page.waitForTimeout(300);
const render = async () => G(() => { window.__now += 1000 / 30; const q = window.__rafq.splice(0); q.forEach((cb) => cb(window.__now)); });
const adv = async () => G(() => window.__golf.advance(1 / 30));
const info = () => G(() => {
  const g = window.__golf, w = g.world, c = w.camera, b = w.ball.position;
  const f = c.getWorldDirection(new c.position.constructor());
  return { cx: c.position.x, cy: c.position.y, cz: c.position.z, fx: f.x, fy: f.y, fz: f.z, bx: b.x, by: b.y, bz: b.z, mode: g.mode, phase: g.swingPhase, px: g.course.pin.x, pz: g.course.pin.z, shotT: g.shotT, yaw: g.yaw, club: g.clubId };
});
const rec = []; let o = null;
const snap = async (name) => { await render(); await page.screenshot({ path: out + "cam-" + sc + "-" + name + ".png" }); console.log("  shot", name); };
const lat = (s) => { const dx = s.cx - o.bx, dz = s.cz - o.bz, ax = Math.sin(o.yaw), az = -Math.cos(o.yaw); return dx * -az + dz * ax; /* + = right of the line */ };
const along = (s) => { const dx = s.cx - o.bx, dz = s.cz - o.bz; return dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw) * -1; };
const viewErr = (s) => { let e = Math.atan2(s.fx, -s.fz) - o.yaw; while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI; return e * 180 / Math.PI; };
for (let i = 0; i < 60; i++) await adv();
o = await info();
await snap("1-address");
// top of the swing (backswing held while still aiming; putts have a short backswing too)
await G(() => window.__golf.golfer().anim.setBackswing(1));
for (let i = 0; i < 40; i++) { await adv(); const s = await info(); rec.push({ ev: "swing", ...s }); }
await snap("2-top");
const power = await G(() => { const g = window.__golf; return sessionStorage.__p = (g.clubId === "P" ? g.recommended : (g.clubId === "D" ? 0.97 : g.recommended)); });
await G((p) => window.__golf.strike(p, 0), power);
let ev = { impact: false, early: false, apex: false, land: false, rest: false }, peak = -1e9, prevBy = null, up = false;
for (let i = 0; i < 1500; i++) {
  await adv(); const s = await info(); rec.push({ ev: "fl", ...s });
  if (!ev.impact && s.phase === "follow") { ev.impact = true; await snap("3-impact"); }
  if (s.mode === "flight") {
    if (prevBy != null) { if (s.by > prevBy + 1e-4) up = true; }
    if (!ev.early && s.shotT > (sc === "putt" ? 0.8 : 0.9)) { ev.early = true; await snap("4-early"); }
    if (up && !ev.apex && prevBy != null && s.by < prevBy - 0.02 && sc !== "putt") { ev.apex = true; await snap("5-apex"); }
    const gh = await G(([x, z]) => window.__golf.course.heightAt(x, z), [s.bx, s.bz]);
    if (ev.early && !ev.land && s.by - gh < 0.3 && (up ? ev.apex : s.shotT > 2.5)) { ev.land = true; await snap(sc === "putt" ? "5-mid" : "6-landing"); }
    prevBy = s.by;
  }
  if (s.mode !== "flight" && ev.impact && ev.early) { if (!ev.land) { ev.land = true; } for (let k = 0; k < 27 && (await info()).mode === "settle"; k++) { await adv(); rec.push({ ev: "settle", ...(await info()) }); } await snap("7-rest"); ev.rest = true; break; }
}
// let the settle beat play and snapshot the "after" view too
const res = rec.map((s) => ({ ...s, lat: lat(s), along: along(s), viewErr: viewErr(s) }));
let maxStep = 0, maxTurn = 0, maxLat = 0, maxViewErr = 0;
for (let i = 0; i < res.length; i++) {
  maxLat = Math.max(maxLat, Math.abs(res[i].lat)); maxViewErr = Math.max(maxViewErr, Math.abs(res[i].viewErr));
  if (i) { const a = res[i - 1], b = res[i]; maxStep = Math.max(maxStep, Math.hypot(b.cx - a.cx, b.cy - a.cy, b.cz - a.cz)); maxTurn = Math.max(maxTurn, Math.acos(Math.min(1, a.fx * b.fx + a.fy * b.fy + a.fz * b.fz)) * 180 / Math.PI); }
}
const addr = await info();
const inFlight = res.filter((s) => s.mode === "flight");
const maxFlightYaw = Math.max(0, ...inFlight.map((s) => Math.abs(s.viewErr)));
const last = res[res.length - 1];
const pinYaw = (() => { const want = Math.atan2(last.px - last.bx, -(last.pz - last.bz)), got = Math.atan2(last.fx, -last.fz); let e = got - want; while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI; return e * 180 / Math.PI; })();
const summary = { maxFlightYawDeg: +maxFlightYaw.toFixed(2), restViewVsPinDeg: +pinYaw.toFixed(2), sc, frames: res.length, events: ev, addressLat: +lat(o).toFixed(3), addressBack: +(-along(o)).toFixed(2), addressUp: +(o.cy - o.by).toFixed(2), maxCamLat: +maxLat.toFixed(3), maxViewErrDeg: +maxViewErr.toFixed(2), maxCamStep: +maxStep.toFixed(2), maxTurnDeg: +maxTurn.toFixed(2), errors: errs.length, restMode: addr.mode };
console.log(JSON.stringify(summary)); console.log("anomalies", JSON.stringify((await G(() => window.__anom)).slice(0, 8)), "near", await G(() => window.__golf.world.camera.near));
fs.writeFileSync(out + "cam-" + sc + ".json", JSON.stringify({ summary, frames: res.filter((_, i) => i % 3 === 0).map((r) => ({ t: +(r.shotT ?? 0).toFixed(2), lat: +r.lat.toFixed(2), back: +(-r.along).toFixed(1), up: +(r.cy - o.by).toFixed(1), viewErr: +r.viewErr.toFixed(1), by: +r.by.toFixed(1), mode: r.mode })) }));
await browser.close();
