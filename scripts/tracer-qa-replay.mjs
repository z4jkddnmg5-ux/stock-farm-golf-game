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
