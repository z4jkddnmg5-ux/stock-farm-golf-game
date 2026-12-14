import { describe, expect, it } from "vitest";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import { CLIP_FOR, CLUB_CATS, DEFAULT_META, Golfer, SwingTimeline, TEMPO, clubCategory, clubSweetSpot, facePortrait, layerWeights, parseGolferMeta, thirdPersonCam, straightOnDir, frameUse, VIEW_YAW_MAX } from "../src/golfer";
import { ROSTER, availableGolfers, golferById, loadGolferChoice, saveGolferChoice } from "../src/golfers";

const GLB = resolve(__dirname, "../public/models/tanner.glb");
function glbJson(path: string): { json: any; bytes: number } {
  const b = readFileSync(path);
  expect(b.readUInt32LE(0)).toBe(0x46546c67); // "glTF"
  const len = b.readUInt32LE(12);
  return { json: JSON.parse(b.subarray(20, 20 + len).toString("utf8")), bytes: b.length };
}
const BONES = ["Root", "pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head", "clavicle_l", "clavicle_r", "upperarm_l", "upperarm_r", "lowerarm_l", "lowerarm_r", "hand_l", "hand_r", "thigh_l", "thigh_r", "calf_l", "calf_r", "foot_l", "foot_r", "ball_l", "ball_r",
  ...["thumb", "index", "middle", "ring", "pinky"].flatMap((f) => [1, 2, 3].flatMap((i) => [`${f}_0${i}_l`, `${f}_0${i}_r`]))];

describe("golfer GLB contract (public/models/tanner.glb)", () => {
  const { json, bytes } = glbJson(GLB);
  it("is Draco + WebP and under 6 MB", () => {
    expect(bytes).toBeLessThan(6 * 1024 * 1024);
    expect(json.extensionsUsed).toContain("KHR_draco_mesh_compression");
    expect(json.extensionsUsed).toContain("EXT_texture_webp");
  });
  it("has one skin with the full MPFB game_engine skeleton", () => {
    expect(json.skins).toHaveLength(1);
    const names = new Set(json.skins[0].joints.map((j: number) => json.nodes[j].name));
    for (const b of BONES) expect(names.has(b), b).toBe(true);
  });
  it("ships every required clip, sampled on all bones", () => {
    const anims = new Map<string, any>(json.animations.map((a: any) => [a.name, a]));
    for (const c of ["Idle", "Swing_Driver", "Swing_Wood", "Swing_Iron", "Swing_Wedge", "Putt"]) {
      expect(anims.has(c), c).toBe(true);
      expect(anims.get(c).channels.length).toBeGreaterThanOrEqual(BONES.length * 2);
    }
  });
  it("carries valid calibration extras on the rig, consistent with the built-in defaults", () => {
    const rig = json.nodes.find((n: any) => n.extras && n.extras.golfer);
    expect(rig?.name).toBe("GolferRig");
    const meta = parseGolferMeta(rig.extras.golfer)!;
    expect(meta).not.toBeNull();
    expect(meta.id).toBe("tanner");
    for (const cat of CLUB_CATS) {
      const c = meta.clubs[cat], d = DEFAULT_META.clubs[cat];
      expect(c.clip).toBe(CLIP_FOR[cat]);
      // the ball sits on the ground (radius above y = 0) in front of the golfer (+z), grip at hand height
      expect(c.ball[1]).toBeCloseTo(0.0214, 3);
      expect(c.ball[2]).toBeGreaterThan(0.4);
      expect(c.gripPos[1]).toBeGreaterThan(0.6); expect(c.gripPos[1]).toBeLessThan(0.95);
      for (let i = 0; i < 3; i++) expect(Math.abs(c.ball[i]! - d.ball[i]!)).toBeLessThan(0.01);
      const clip = meta.clips[CLIP_FOR[cat]]!;
      expect(clip.top!).toBeLessThan(clip.impact!);
      expect(Math.abs(clip.impact! - DEFAULT_META.clips[CLIP_FOR[cat]]!.impact!)).toBeLessThan(0.02);
    }
    // real club lengths: driver ~45", 7-iron ~37", putter ~34"
    expect(meta.clubs.driver.shaft).toBeGreaterThan(1.08); expect(meta.clubs.driver.shaft).toBeLessThan(1.18);
    expect(meta.clubs.iron.shaft).toBeGreaterThan(0.9); expect(meta.clubs.iron.shaft).toBeLessThan(0.99);
    expect(meta.clubs.putter.shaft).toBeGreaterThan(0.82); expect(meta.clubs.putter.shaft).toBeLessThan(0.92);
  });
  it("has no sunglasses and no leftover authoring props", () => {
    const names = json.nodes.map((n: any) => n.name as string);
    expect(names.some((n: string) => /lens|temple|wayfarer|bridge/i.test(n))).toBe(false);
    expect(json.nodes.filter((n: any) => n.extras && Object.keys(n.extras).some((k) => k !== "golfer"))).toHaveLength(0);
  });
});

describe("every shipped roster GLB follows the contract", () => {
  for (const g of ROSTER.filter((x) => x.ready)) {
    it(g.id, () => {
      const { json, bytes } = glbJson(resolve(__dirname, "../public", g.glb));
      expect(bytes).toBeLessThan(6 * 1024 * 1024);
      expect(json.extensionsUsed).toContain("KHR_draco_mesh_compression");
      const joints = new Set(json.skins[0].joints.map((j: number) => json.nodes[j].name));
      for (const b of BONES) expect(joints.has(b), b).toBe(true);
      const anims = new Set(json.animations.map((a: any) => a.name));
      for (const c of ["Idle", "Swing_Driver", "Swing_Wood", "Swing_Iron", "Swing_Wedge", "Putt"]) expect(anims.has(c), c).toBe(true);
      const rig = json.nodes.find((n: any) => n.extras && n.extras.golfer);
      const meta = parseGolferMeta(rig.extras.golfer);
      expect(meta, g.id).not.toBeNull();
      expect(meta!.id).toBe(g.id);
    });
  }
});

describe("parseGolferMeta", () => {
  it("accepts the default and rejects broken calibrations", () => {
    expect(parseGolferMeta(JSON.stringify(DEFAULT_META))).not.toBeNull();
    expect(parseGolferMeta("{nope")).toBeNull();
    expect(parseGolferMeta({ clips: {}, clubs: {} })).toBeNull();
    const bad = structuredClone(DEFAULT_META); bad.clips.Swing_Iron!.impact = 0.1;
    expect(parseGolferMeta(bad)).toBeNull();
    const bad2 = structuredClone(DEFAULT_META) as any; delete bad2.clubs.putter;
    expect(parseGolferMeta(bad2)).toBeNull();
  });
});

describe("SwingTimeline", () => {
  const run = (t: SwingTimeline, sec: number) => { let hit = 0; for (let i = 0; i < Math.round(sec * 120); i++) if (t.update(1 / 120)) hit++; return hit; };
  it("scrubs the backswing with the meter, from takeaway to the top", () => {
    const t = new SwingTimeline(); t.setClub("iron");
    const e = t.events();
    t.setBackswing(0); expect(t.time).toBeCloseTo(e.take);
    t.setBackswing(0.5); expect(t.time).toBeCloseTo((e.take + e.top) / 2);
    t.setBackswing(1); expect(t.time).toBeCloseTo(e.top);
    expect(t.phase).toBe("backswing");
  });
  it("fires impact exactly once at the promised time, at the 0.30 s tempo", () => {
    const t = new SwingTimeline(); t.setClub("driver");
    t.setBackswing(1);
    const due = t.startDownswing(1);
    expect(due).toBeCloseTo(TEMPO.down, 5);
    let at = -1, n = 0;
    for (let i = 1; i < 600; i++) if (t.update(1 / 240)) { n++; if (at < 0) at = i / 240; }
    expect(n).toBe(1);
    expect(Math.abs(at - due)).toBeLessThan(1 / 120);
    expect(t.phase === "follow" || t.phase === "hold").toBe(true);
  });
  it("plays an automatic backswing when the downswing is requested from address", () => {
    const t = new SwingTimeline(); t.setClub("wedge");
    const due = t.startDownswing(0.6);
    expect(due).toBeCloseTo(TEMPO.autoBack + t.downDur(), 5);
    expect(run(t, due + 0.05)).toBe(1);
  });
  it("finishes and holds; soft shots and short putts are smaller swings", () => {
    const t = new SwingTimeline(); t.setClub("iron"); t.setBackswing(1); t.startDownswing(1);
    run(t, 3);
    expect(t.phase).toBe("hold"); expect(t.time).toBeCloseTo(t.events().dur);
    expect(t.amp).toBe(1);
    const soft = new SwingTimeline(); soft.setClub("iron");
    expect(soft.ampFor(0.3)).toBeLessThan(soft.ampFor(0.8));
    const p = new SwingTimeline(); p.setClub("putter");
    expect(p.ampFor(0.1)).toBeLessThan(0.35); expect(p.ampFor(1)).toBe(1);
    // the putt keeps a pendulum tempo whatever its length
    expect(p.downDur()).toBeGreaterThan(0.4);
  });
  it("tempo multiplier speeds up the downswing", () => {
    const a = new SwingTimeline(); a.tempo = 1.25; a.setClub("iron");
    expect(a.downDur()).toBeCloseTo(TEMPO.down / 1.25);
  });
  it("re-addresses on a club change", () => {
    const t = new SwingTimeline(); t.setClub("iron"); t.setBackswing(0.7); t.setClub("putter");
    expect(t.phase).toBe("address"); expect(t.time).toBe(0);
  });
  it("layer weights always sum to one and cross-fade from a partial backswing", () => {
    for (const s of [{ time: 1, amp: 1, fromTime: 0, fromAmp: 1, fade: 0 }, { time: 1, amp: 0.4, fromTime: 0.8, fromAmp: 1, fade: 0.6 }, { time: 0, amp: 0, fromTime: 0, fromAmp: 0, fade: 1 }]) {
      const w = layerWeights(s);
      expect(w[0] + w[1] + w[2]).toBeCloseTo(1, 9);
      for (const x of w) expect(x).toBeGreaterThanOrEqual(0);
    }
    const t = new SwingTimeline(); t.setClub("iron"); t.setBackswing(0.4); t.startDownswing(0.4);
    expect(t.sample().fade).toBe(1);
    t.update(TEMPO.crossfade / 2); expect(t.sample().fade).toBeCloseTo(0.5, 5);
    t.update(TEMPO.crossfade); expect(t.sample().fade).toBe(0);
  });
});

describe("Golfer (no WebGL)", () => {
  it("places the ball at the calibrated club sweet spot for every club and aim", () => {
    const g = new Golfer({ id: "tanner", glb: "models/tanner.glb" }, { load: false });
    for (const cat of CLUB_CATS) {
      g.setClub(cat);
      for (const yaw of [0, 0.7, -2.1]) {
        const ball = { x: 12, y: 3, z: -40 };
        g.placeAtBall(ball, yaw);
        const b = DEFAULT_META.clubs[cat].ball;
        const w = new THREE.Vector3(b[0], 0, b[2]).applyMatrix4(g.matrixWorld);
        expect(w.x).toBeCloseTo(ball.x, 6); expect(w.z).toBeCloseTo(ball.z, 6);
        // target (+x local) points down the aim line (sin yaw, -cos yaw)
        const f = new THREE.Vector3(1, 0, 0).transformDirection(g.matrixWorld);
        expect(f.x).toBeCloseTo(Math.sin(yaw), 6); expect(f.z).toBeCloseTo(-Math.cos(yaw), 6);
      }
    }
    g.dispose();
  });
  it("stands on the ground under the feet but stays near the ball's level", () => {
    const g = new Golfer({ id: "tanner", glb: "x" }, { load: false });
    g.setClub("iron");
    g.placeAtBall({ x: 0, y: 10, z: 0 }, 0, () => 10.5);
    expect(g.position.y).toBeGreaterThan(10); expect(g.position.y).toBeLessThanOrEqual(10.08 + 1e-9);
  });
  it("club geometry: sweet spot sits toward the toe, ~gripToHead from the grip", () => {
    for (const cat of CLUB_CATS) {
      const m = DEFAULT_META.clubs[cat], p = clubSweetSpot(m, cat);
      expect(p.length()).toBeGreaterThan(m.gripToHead - 0.02); expect(p.length()).toBeLessThan(m.gripToHead + 0.06);
      expect(p.z).toBeGreaterThan(0);
    }
  });
  it("clubCategory + camera", () => {
    expect(clubCategory("D")).toBe("driver"); expect(clubCategory("5W")).toBe("wood"); expect(clubCategory("7i")).toBe("iron");
    expect(clubCategory("SW")).toBe("wedge"); expect(clubCategory("P")).toBe("putter");
    const c = thirdPersonCam({ x: 0, y: 0, z: 0 }, { x: 0, z: -1 }, "driver", () => 0, 200);
    expect(c.pos.z).toBeGreaterThan(4); expect(c.look.z).toBeLessThan(-20);
  });
  it("address camera is exactly on the target line behind the ball for every club and aim, never to either side", () => {
    for (const cat of CLUB_CATS) for (const yaw of [0, 0.6, -1.3, 2.4, Math.PI]) {
      const dir = { x: Math.sin(yaw), z: -Math.cos(yaw) }, ball = { x: 12, y: 3, z: -7 };
      const c = thirdPersonCam(ball, dir, cat, () => 3, 150);
      const dx = c.pos.x - ball.x, dz = c.pos.z - ball.z;
      expect(Math.abs(dx * -dir.z + dz * dir.x)).toBeLessThan(1e-9); // lateral offset from the aim line
      expect(dx * dir.x + dz * dir.z).toBeLessThan(-3.5);              // behind the ball
      const lx = c.look.x - ball.x, lz = c.look.z - ball.z;
      expect(Math.abs(lx * -dir.z + lz * dir.x)).toBeLessThan(1e-9); // looks straight down the line
    }
  });
  it("frames a face from the front and below the brim, not from behind the head", () => {
    const head = new THREE.Vector3(2, 1.45, -4);
    const front = new THREE.Vector3(0, 0, 1);
    const cam = facePortrait(head, front);
    const toCam = cam.pos.clone().sub(head);
    expect(toCam.dot(front)).toBeGreaterThan(0.4);
    expect(cam.pos.y).toBeLessThan(head.y - 0.4);
    expect(cam.look.distanceTo(head)).toBeLessThan(0.2);
    expect(toCam.length()).toBeGreaterThan(0.7);
    expect(toCam.length()).toBeLessThan(1.2);
  });
});

describe("roster", () => {
  it("Tanner is the default; golfers are offered only once their GLB ships", () => {
    expect(ROSTER[0]!.id).toBe("tanner");
    const avail = availableGolfers();
    expect(avail.map((g) => g.id)).toContain("tanner");
    for (const g of ROSTER) {
      if (!g.ready) expect(avail).not.toContain(g);
      else expect(() => statSync(resolve(__dirname, "../public", g.glb))).not.toThrow();
      expect(g.handed).toBe("right");
    }
    expect(golferById("nobody").id).toBe("tanner");
    expect(golferById("jake").id).toBe(ROSTER.find((g) => g.id === "jake")!.ready ? "jake" : "tanner");
  });
  it("remembers the choice in storage and ignores unknown or unavailable ids", () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadGolferChoice(s).id).toBe("tanner");
    saveGolferChoice("tanner", s); expect(m.get("sf-golfer")).toBe("tanner");
    m.set("sf-golfer", "ghost"); expect(loadGolferChoice(s).id).toBe("tanner");
    const roster = [{ ...ROSTER[0]! }, { ...ROSTER[1]!, ready: true }];
    m.set("sf-golfer", roster[1]!.id); expect(loadGolferChoice(s, roster).id).toBe(roster[1]!.id);
    const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(loadGolferChoice(throwing).id).toBe("tanner");
    expect(() => saveGolferChoice("tanner", throwing)).not.toThrow();
  });
});

describe("ball position by club (stance shifted, swing untouched)", () => {
  it("driver ball is forward (target side) and moves back progressively through the bag to the wedge", () => {
    const x = (c: keyof typeof DEFAULT_META.clubs) => DEFAULT_META.clubs[c].ball[0];
    expect(x("driver")).toBeGreaterThan(x("wood"));
    expect(x("wood")).toBeGreaterThan(x("iron"));
    expect(x("iron")).toBeGreaterThan(x("wedge"));
    // driver off the lead heel (~19 cm ahead of stance centre) vs the wedge in the middle of the stance
    expect(x("driver") - x("wedge")).toBeGreaterThan(0.12);
  });
});

describe("straight-on shot camera", () => {
  const deg = (r: number) => (r * 180) / Math.PI;
  it("clamps the view yaw to +-8 degrees of the target line, however far off line the ball is", () => {
    expect(deg(VIEW_YAW_MAX)).toBeCloseTo(8, 6);
    for (const lineYaw of [0, 0.7, -2.1, 3.0]) {
      const line = { x: Math.sin(lineYaw), z: -Math.cos(lineYaw) };
      const rx = -line.z, rz = line.x;
      for (const lat of [-80, -30, -12, -4, -1, 0, 1, 4, 12, 30, 80]) {
        const cam = { x: 0, y: 10, z: 0 };
        const ball = { x: line.x * 40 + rx * lat, y: 20, z: line.z * 40 + rz * lat };
        const f = straightOnDir(cam, ball, line);
        let d = Math.atan2(f.x, -f.z) - lineYaw;
        while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        expect(Math.abs(deg(d))).toBeLessThanOrEqual(8);
        if (lat > 20) expect(d).toBeGreaterThan(0);
        if (lat < -20) expect(d).toBeLessThan(0);
        if (lat === 0) expect(Math.abs(d)).toBeLessThan(1e-9);
      }
    }
  });
  it("eases the yaw in smoothly and pitches to follow the ball", () => {
    const line = { x: 0, z: -1 }, cam = { x: 0, y: 10, z: 0 };
    const yaws = [0, 1, 2, 4, 8, 16].map((lat) => Math.atan2(straightOnDir(cam, { x: lat, y: 10, z: -40 }, line).x, -straightOnDir(cam, { x: lat, y: 10, z: -40 }, line).z));
    for (let i = 1; i < yaws.length; i++) { expect(yaws[i]!).toBeGreaterThanOrEqual(yaws[i - 1]!); expect(yaws[i]! - yaws[i - 1]!).toBeLessThan(THREE_DEG(4)); }
    const hi = straightOnDir(cam, { x: 0, y: 40, z: -40 }, line), lo = straightOnDir(cam, { x: 0, y: 0, z: -40 }, line);
    expect(hi.y).toBeGreaterThan(0.2); expect(lo.y).toBeLessThan(-0.1);
  });
  it("reports when the ball leaves the frame so the camera can pull back", () => {
    const cam = new THREE.Vector3(0, 5, 0);
    const fwd = straightOnDir(cam, { x: 0, y: 5, z: -40 }, { x: 0, z: -1 });
    expect(frameUse(cam, { x: 0, y: 5, z: -40 }, fwd, 0.7, 0.44)).toBeLessThan(0.1);
    expect(frameUse(cam, { x: 40, y: 5, z: -40 }, fwd, 0.7, 0.44)).toBeGreaterThan(1);
  });
});
function THREE_DEG(d: number) { return (d * Math.PI) / 180; }
