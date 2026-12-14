// Course-look QA against the VR v7.2 flyovers: renders the game from the exact flyover camera (same hole frame, fov 52, 720x1280)
//   node scripts/vrq-shots.mjs <tag> <holes,comma> [base] [fractions]   -> /workspace/sf-pr2-qa/vrq-<tag>-h<N>-<f>.png
// Camera paths come from scripts/vrq-flypaths.mjs (/workspace/sf-pr2-qa/vrq/flypaths.json: [x,y,z,pitch,yaw,agl,clr] per frame).
import { chromium } from "playwright-core";
import fs from "node:fs";
const tag = process.argv[2] ?? "before", holes = (process.argv[3] ?? "1").split(",").map(Number);
const base = process.argv[4] ?? "http://127.0.0.1:5199/stock-farm-golf-game/";
const fr = (process.argv[5] ?? "0.04,0.5,0.9").split(",");
const paths = JSON.parse(fs.readFileSync("/workspace/sf-pr2-qa/vrq/flypaths.json", "utf8"));
const W = Number(process.env.VRQ_W ?? 720), H = Number(process.env.VRQ_H ?? 1280);
const launch = () => chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
for (const h of holes) for (let attempt = 0; attempt < 2; attempt++) { const b = await launch(); try {
  const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage(); const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.goto(base + "?demo=tee&hole=" + h + (process.env.VRQ_Q ? "&" + process.env.VRQ_Q : ""), { waitUntil: "networkidle", timeout: 240000 });
  await page.waitForFunction(() => window.__golf && window.__golf.world && window.__golf.course && window.__golf.mode === "aim", null, { timeout: 240000 });
  // mountains + hero pines stream in behind the loading card (world.ready covers them): never shoot the pre-reveal haze silhouette
  await page.evaluate(() => Promise.race([window.__golf.world.ready, new Promise((r) => setTimeout(r, 180000))]));
  // the 1.4 s reveal fade advances by the (clamped) frame dt: at swiftshader frame rates it takes ~30 s, so finish it here
  await page.evaluate(() => { const m = window.__golf.world.mountains; if (m && m.fade) m.fade.value = 1; });
  await page.waitForTimeout(2500);
  await page.evaluate(() => { for (const id of ["hud", "controls", "side"]) { const e = document.getElementById(id); if (e) e.style.display = "none"; } document.querySelectorAll(".toast,.banner,.card,.overlay,.modal,.panel,header,nav").forEach((e) => { e.style.display = "none"; }); });
  const P = paths[h];
  // the first take on a fresh page can lose to the intro camera: run it twice and keep only the second
  for (const [fi, f] of [fr[0], ...fr].entries()) {
    const k = Math.max(0, Math.min(P.length - 1, Math.round(Number(f) * P.length)));
    const [x, y, z, pitch, yaw] = P[k];
    await page.evaluate(({ x, y, z, pitch, yaw }) => {
      const w = window.__golf.world; const pr = pitch * Math.PI / 180, yr = yaw * Math.PI / 180;
      const t = { x: x + Math.sin(yr) * Math.cos(pr) * 100, y: y + Math.sin(pr) * 100, z: z - Math.cos(yr) * Math.cos(pr) * 100 };
      w.camera.up.set(0, 1, 0); w.camera.fov = 52; w.camera.far = 90000; w.camera.updateProjectionMatrix();
      // the aim-mode controller re-frames the camera every tick: take setCamera over so the flyover viewpoint holds
      const sc = (w.__vrqSet ??= w.setCamera.bind(w));
      w.setCamera = () => {};
      sc({ x, y, z }, t, true);
      window.__vrqCam = { p: { x, y, z }, t };
    }, { x, y, z, pitch, yaw });
    await page.waitForTimeout(3500);
    await page.evaluate(() => { const w = window.__golf.world, c = window.__vrqCam; w.camera.fov = 52; w.camera.updateProjectionMatrix(); w.__vrqSet(c.p, c.t, true); });
    await page.waitForTimeout(1200);
    if (fi === 0) continue;
    const out = "/workspace/sf-pr2-qa/vrq-" + tag + "-h" + h + "-" + f + ".png";
    await page.screenshot({ path: out, timeout: 240000 });
    console.log(out);
  }
  if (errs.length) console.log("errors h" + h + ":", errs.slice(0, 5).join(" | "));
  await ctx.close(); await b.close(); break;
} catch (e) { console.log("hole " + h + " attempt " + attempt + " failed: " + String(e).split("\n")[0]); await b.close().catch(() => {}); } }
