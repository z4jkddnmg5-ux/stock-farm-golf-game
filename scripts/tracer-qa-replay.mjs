// replay part of the tracer QA (imported by tracer-qa.mjs when REPLAY=1)
import fs from "node:fs";
export async function run({ G, adv, render, snap, page, out }) {
  const st = () => G(() => JSON.stringify(window.__golf.state()));
  const info = () => G(() => { const g = window.__golf; return { mode: g.mode, active: g.replayActive, btn: g.replayButton, rec: g.replayRec, tr: g.world.tracerInfo, t: g.shotT, ph: g.swingPhase }; });
  console.log("-- replay; state before:", (await st()).slice(0, 160));
  await adv(30);
  console.log("button:", JSON.stringify(await info()));
  await snap("5-replay-button");
  // replay 1: slow-mo on, played to the end
  await G(() => { localStorage.setItem("sf-replay-slowmo", "1"); });
  await G(() => document.getElementById("rp-slow")?.click());
  const before = await st();
  await page.click("#btn-replay");
  console.log("after click:", JSON.stringify(await info()));
  await page.waitForTimeout(900); // let the 0.2 s fade-from-black finish before capturing
  await snap("6-replay-start");
  let shots = { imp: 0, fl: 0, mid: 0, land: 0 }, n = 0, real = 0;
  for (; n < 900; n++) {
    await adv(1);
    const s = await info();
    if (!s.active) break;
    if (!shots.imp && s.ph === "follow") { shots.imp = 1; await snap("7-replay-impact"); }
    if (!shots.fl && s.mode === "flight" && s.t > 1.2) { shots.fl = 1; await snap("8-replay-flight"); }
    if (!shots.mid && s.t > 3.2) { shots.mid = 1; await snap("9-replay-late"); }
  }
  console.log("replay 1 ended after", n, "frames; ", JSON.stringify(await info()));
  await adv(20); await snap("10-after-replay");
  const after = await st();
  console.log("state unchanged after full replay:", before === after, "guard.changed:", JSON.stringify(await G(() => window.__golf.replayChanged)));
  if (before !== after) console.log("BEFORE", before, "\nAFTER ", after);
  // replay 2: skip with a tap in the middle of the flight
  await page.click("#btn-replay");
  for (let i = 0; i < 80; i++) await adv(1);
  await snap("11-replay-before-skip");
  await page.mouse.click(300, 300);
  await adv(25);
  console.log("after tap-skip:", JSON.stringify(await info()));
  await snap("12-after-skip");
  const after2 = await st();
  console.log("state unchanged after skip:", before === after2);
  if (before !== after2) console.log("AFTER2", after2);
  // replay 3: skip with Space; then a normal swing still works afterwards
  await page.click("#btn-replay"); await adv(10);
  await page.keyboard.press("Space"); await adv(25);
  console.log("after Space-skip:", JSON.stringify(await info()), "unchanged:", before === (await st()));
  fs.writeFileSync(out + "replay-log.json", JSON.stringify({ before, after, after2 }));
}

/** A great shot (inside 3 ft from >100 yds) replays by itself, the Settings toggle controls it, and the score does not change. */
export async function runAuto({ G, adv, render, snap, page, out }) {
  const info = () => G(() => { const g = window.__golf; return { mode: g.mode, active: g.replayActive, rec: g.replayRec, auto: g.autoReplayIn, strokes: g.strokesNow }; });
  const sp = await G(() => { const g = window.__golf; const q = g.findSpot("fairway", 100, 135); if (q) g.placeBall(q.x, q.z); return q; });
  console.log("auto: spot", JSON.stringify(sp));
  await adv(60);
  const sol = await G(() => {
    const g = window.__golf; const base = g.yaw; let best = null;
    for (const c of ["PW", "GW", "9i", "8i", "SW", "7i"]) {
      g.setClub(c); const rp = g.recommended;
      for (let dy = -0.03; dy <= 0.03 && !best; dy += 0.0004) for (let p = Math.max(0.3, rp - 0.1); p <= Math.min(1, rp + 0.1) && !best; p += 0.004) {
        const r = g.sim(c, p, base + dy, 500000000); if (!r.penalty && r.endToPin <= 0.75) best = { c, p, y: base + dy, d: r.endToPin, holed: r.holed };
      }
      if (best) break;
    }
    return best;
  });
  console.log("auto: solution", JSON.stringify(sol));
  if (!sol) return;
  await G((s) => { const g = window.__golf; g.setClub(s.c); g.setYaw(s.y); Math.random = () => 0.5; }, sol);
  await adv(30);
  const before = await info();
  await G((s) => window.__golf.strike(s.p, 0), sol);
  let sawAuto = false, sawActive = false, f = 0;
  for (; f < 1500; f++) {
    await adv(1); const s = await info();
    if (s.auto >= 0) sawAuto = true;
    if (s.active && !sawActive) { sawActive = true; console.log("auto replay began", f, "frames after strike; mode", s.mode); await adv(20); await page.waitForTimeout(900); // let the 0.2 s fade-from-black finish before capturing
    await snap("13-auto-replay-start"); }
    if (sawActive && !s.active) { console.log("auto replay ended after", f, "frames"); break; }
  }
  await adv(30); await page.waitForTimeout(600);
  console.log("auto-after button:", JSON.stringify(await G(() => { const b = document.getElementById("btn-replay"), g = window.__golf; const cs = getComputedStyle(b); const rc = b.getBoundingClientRect(); return { btn: g.replayButton, rec: g.replayRec, cls: b.className, disp: cs.display, op: cs.opacity, rect: [rc.x, rc.y, rc.width, rc.height], bottom: b.style.bottom, mode: g.mode, club: g.clubId, overlays: [...document.querySelectorAll("#app > .overlay:not(.hide)")].map((e) => e.id) }; })));
  await snap("14-auto-after");
  const after = await info();
  console.log("auto: strokes before/after:", before.strokes, after.strokes, "sawAuto", sawAuto, "sawActive", sawActive, "mode", after.mode);
  // Settings sheet
  await G(() => { const b = document.getElementById("btn-home"); b.click(); });
  await adv(5);
  await G(() => document.getElementById("open-settings").click());
  await adv(3); await snap("15-settings");
  const flip = await G(() => { const g = window.__golf; const a = g.replayPrefs.auto; document.getElementById("sw-auto").click(); return { was: a, now: g.replayPrefs.auto, ls: localStorage.getItem("sf-replay-auto") }; });
  console.log("settings toggle auto:", JSON.stringify(flip));
  await adv(3); await snap("16-settings-off");
}
