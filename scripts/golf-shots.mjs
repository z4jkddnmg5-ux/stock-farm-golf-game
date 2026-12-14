// Headless verification shots for the golf game: node scripts/golf-shots.mjs <base> <profiles> <tag> <shots>
// profiles: desktop,mobile   shots: comma list of menu,range,rangecard,putting,puttpreview,tee,top,impact,finish,putt,close,flight,fairway,green,bunker,play
import { chromium, devices } from "playwright-core";
const base = process.argv[2] || "http://127.0.0.1:5199/stock-farm-golf-game/";
const profs = (process.argv[3] || "desktop").split(",");
const tag = process.argv[4] || "dev";
const shots = (process.argv[5] || "menu,range,rangecard,putting").split(",");
const out = new URL("../tmp-verify/", import.meta.url).pathname;
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
for (const prof of profs) {
  const opt = prof === "mobile" ? { ...devices["iPhone 13"], viewport: { width: +(process.env.MW || 390), height: +(process.env.MH || 664) }, deviceScaleFactor: +(process.env.DSF || 3) } : { viewport: { width: 1280, height: 760 } };
  delete opt.defaultBrowserType;
  const ctx = await browser.newContext(opt); const page = await ctx.newPage(); page.setDefaultTimeout(300000);
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errs.push(m.type() + ": " + m.text().slice(0, 240)); });
  page.on("pageerror", (e) => errs.push("PAGEERROR " + String(e).slice(0, 300)));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(r.status() + " " + r.url()); });
  const G = (fn, arg) => page.evaluate(fn, arg);
  const settle = async (ms = 2500) => { await page.waitForTimeout(ms); };
  const waitMode = async (m, t = 240000) => page.waitForFunction((m) => window.__golf && window.__golf.mode === m, m, { timeout: t });
  const snap = async (name) => { await page.screenshot({ path: out + "golf-" + tag + "-" + name + "-" + prof + ".png" }); console.log("  shot", name); };
  await page.goto(base + (process.env.Q || ""), { waitUntil: "load" });
  await page.waitForFunction(() => window.__golf && (window.__golf.mode === "intro" || window.__golf.mode === "aim"), null, { timeout: 240000 });
  await G(() => window.__golf.world.ready);
  await settle(3000);
  const swingTo = async (u, label) => { // hold the meter at backswing u, snapshot the pose
    await G((u) => { const t = window.__golf.golfer(); t.anim.setBackswing(u); }, u); await settle(600); if (label) await snap(label);
  };
  for (const s of shots) {
    try {
      if (s === "menu") await snap("menu");
      else if (s.startsWith("pick:")) { const id = s.slice(5); await G((id) => document.querySelector('.gp-card[data-golfer="' + id + '"]').click(), id); await G(() => window.__golf.golfer().modelReady); await settle(2500); console.log("  picked", await G(() => window.__golf.golferId)); await snap("menu-" + id); }
      else if (s === "range") { await G(() => window.__golf.practice("range")); await waitMode("aim"); await G(() => window.__golf.world.ready); await settle(4000); await snap("range"); }
      else if (s === "rangecard") { await G(() => { window.__golf.strike(0.97, 0); window.__golf.advance(30, "settle"); }); await settle(300); await snap("rangecard"); const r = await G(() => window.__golf.range); console.log("  range", JSON.stringify(r)); }
      else if (s === "putting") { await G(() => window.__golf.practice("putting")); await waitMode("aim"); await G(() => window.__golf.world.ready); await settle(4000); await snap("putting"); }
      else if (s === "puttresult") { await G(() => { window.__golf.strike(window.__golf.recommended, 0); window.__golf.advance(30, "settle"); }); await settle(200); await snap("puttresult"); console.log("  putt", JSON.stringify(await G(() => window.__golf.putt))); }
      else if (s.startsWith("spot:")) { const [, kind, lo, hi] = s.split(":"); const p = await G(([k, a, b]) => { const g = window.__golf; const q = g.findSpot(k, +a, +b); if (q) g.placeBall(q.x, q.z); return q && { ...q, lie: g.lie ?? null, club: g.clubId }; }, [kind, lo, hi]); await G(() => window.__golf.world.ready); await settle(4000); console.log("  spot", kind, JSON.stringify(p)); await snap("spot-" + kind); }
      else if (s === "begin") { await G(() => document.getElementById("start").click()); await waitMode("aim", 600000); await settle(2000); }
      else if (s.startsWith("golfer:")) { const id = s.slice(7); await G((id) => window.__golf.chooseGolfer(id), id); await G(() => window.__golf.golfer().modelReady); await settle(2500); console.log("  golfer", await G(() => window.__golf.golferId)); }
      else if (s === "round") { await G(() => window.__golf.resume()); await waitMode("aim"); await settle(3000); await snap("round"); }
      else if (s === "menu2") { await G(() => window.__golf.menu()); await settle(800); await snap("menu2"); }
      else if (s === "address") { await settle(800); await snap("address"); }
      else if (s === "top") await swingTo(1, "top");
      else if (s === "flight") { await G(() => { const g = window.__golf; g.strike(1, 0); for (let i = 0; i < 400 && !(g.mode === "flight" && g.shotT > 1.6); i++) g.advance(1 / 30); }); await settle(300); await snap("flight"); await G(() => window.__golf.advance(40, "settle")); }
      else if (s.startsWith("pose:")) { // pose:<moment>[:<cam>]  e.g. pose:top:face  pose:finish:dtl  pose:address:close
        const [, at, cam] = s.split(":");
        await G(() => window.__golf.golfer().modelReady);
        const r = await G(([at, cam]) => {
          const g = window.__golf, p = g.golfer();
          p.preview(isNaN(+at) ? at : +at);
          const C = { face: null, dtl: [[-4.6, 1.25, 0.35], [0, 0.9, 0.35]], close: null, hands: [[0.5, 1.05, 1.6], [0, 0.75, 0.35]], back: [[2.6, 1.6, -2.6], [0, 1.0, 0.3]], portrait: null, portrait34: [[0.95, 1.02, 1.15], [0, 1.5, 0.3]] }[cam || "face"];
          if (C === null || cam === "portrait" || cam === "face" || cam === "close" || !cam) {
            const fr = p.faceCamera(); g.world.setCamera(fr.pos, fr.look, true);
          } else if (C) { const T = p.matrixWorld; const V = (a) => new (p.position.constructor)(a[0], a[1], a[2]).applyMatrix4(T); g.world.setCamera(V(C[0]), V(C[1]), true); }
          const h = p.clubHeadWorld(); return { phase: p.anim.phase, t: p.anim.time, head: [h.x, h.y, h.z], ball: g.ball, miss: p.impactMiss, imp: p.meta.clips };
        }, [at, cam]);
        await settle(1500); await snap("pose-" + at + "-" + (cam || "face") + "-" + (await G(() => window.__golf.clubId)) + "-" + (await G(() => window.__golf.golferId))); console.log("  pose", at, JSON.stringify(r));
      }
      else if (s === "impact") { await G(() => { const g = window.__golf; g.strike(1, 0); for (let i = 0; i < 300 && g.golfer().anim.phase !== "follow"; i++) g.advance(1 / 30); }); await settle(300); await snap("impact"); }
      else if (s === "finish") { await G(() => { const g = window.__golf; for (let i = 0; i < 300 && g.golfer().anim.phase !== "hold"; i++) g.advance(1 / 30); }); await settle(300); await snap("finish"); }
      else if (s.startsWith("club:")) { const c = s.slice(5); await G((c) => window.__golf.setClub(c), c); await settle(800); console.log("  club", c); }
      else if (s.startsWith("wait")) await settle(parseInt(s.slice(4)) || 2000);
      else console.log("  unknown", s);
    } catch (e) { console.log("  FAIL", s, String(e).slice(0, 200)); }
  }
  console.log(prof, "errors:", errs.length, errs.slice(0, 10).join(" || "));
  await ctx.close();
}
await browser.close();
