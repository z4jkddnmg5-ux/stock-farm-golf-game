import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { REST, BONE_NAMES, boneFrames } from "../src/tanner-body";
import { FULL_KEYS, PUTT_KEYS, STANCES, SwingAnim, TEMPO, Tanner, backswingPose, calibrate, clubCategory, solvePose, thirdPersonCam, lerpPose, type ClubCat, type FullKey } from "../src/tanner";

const CATS: ClubCat[] = ["driver", "wood", "iron", "wedge", "putter"];
const reachErr = (cat: ClubCat, key: FullKey) => { const j = solvePose(FULL_KEYS[key], cat); return Math.max(j.hL.distanceTo(j.gripL), j.hR.distanceTo(j.gripR)); };

describe("Tanner club categories & stances", () => {
  it("maps every club id to a category", () => {
    expect(clubCategory("D")).toBe("driver"); expect(clubCategory("3W")).toBe("wood"); expect(clubCategory("7i")).toBe("iron");
    expect(clubCategory("SW")).toBe("wedge"); expect(clubCategory("PW")).toBe("wedge"); expect(clubCategory("P")).toBe("putter");
  });
  it("driver stance is wider than shoulders, narrowing through irons/wedges/putter", () => {
    expect(STANCES.driver.width).toBeGreaterThan(0.37 * 1.3);
    expect(STANCES.driver.width).toBeGreaterThan(STANCES.iron.width);
    expect(STANCES.iron.width).toBeGreaterThan(STANCES.wedge.width);
    expect(STANCES.wedge.width).toBeGreaterThan(STANCES.putter.width);
  });
  it.each(CATS)("%s: clubhead soles on the ground right behind the ball at address", (cat) => {
    const j = solvePose(FULL_KEYS.address, cat);
    const cal = calibrate(cat);
    expect(Math.abs(j.clubHead.y)).toBeLessThan(0.005);
    expect(cal.ballLocal.x - j.clubHead.x).toBeGreaterThan(0.02);
    expect(cal.ballLocal.x - j.clubHead.x).toBeLessThan(0.06);
    expect(Math.abs(cal.ballLocal.z - j.clubHead.z)).toBeLessThan(0.01);
    expect(cal.ballLocal.z).toBeGreaterThan(0.3); // Tanner stands left of the ball, facing it
  });
  it("driver ball sits just inside the lead heel; wedge ball is centred", () => {
    const d = calibrate("driver").ballLocal.x, lead = STANCES.driver.width / 2;
    expect(d).toBeGreaterThan(lead - 0.12); expect(d).toBeLessThan(lead);
    expect(Math.abs(calibrate("wedge").ballLocal.x)).toBeLessThan(0.07);
  });
});

describe("Tanner rig kinematics", () => {
  it.each(CATS.filter((c) => c !== "putter"))("%s: both hands stay on the grip through every keyframe", (cat) => {
    for (const k of Object.keys(FULL_KEYS) as FullKey[]) expect(reachErr(cat, k), cat + " " + k).toBeLessThan(0.025);
  });
  it("putter: hands on the grip through the pendulum", () => {
    for (const p of Object.values(PUTT_KEYS)) { const j = solvePose(p, "putter"); expect(j.hL.distanceTo(j.gripL)).toBeLessThan(0.02); expect(j.hR.distanceTo(j.gripR)).toBeLessThan(0.02); }
  });
  it("lead arm is straight at the top; hands high above the trail shoulder", () => {
    const j = solvePose(FULL_KEYS.top, "driver");
    const lead = j.shL.distanceTo(j.hL);
    expect(lead).toBeGreaterThan(0.58);
    expect(j.gripL.y).toBeGreaterThan(j.shR.y);
  });
  it("top is compact: shaft just short of parallel, pointing at the target", () => {
    const j = solvePose(FULL_KEYS.top, "driver");
    const shaft = new THREE.Vector3(0, -1, 0).applyQuaternion(j.clubQ); // grip -> head
    const aboveHoriz = Math.asin(shaft.y) * 180 / Math.PI;          // + = clubhead still above horizontal (short of parallel)
    expect(aboveHoriz).toBeGreaterThan(2); expect(aboveHoriz).toBeLessThan(25);
    expect(shaft.x).toBeGreaterThan(0.5); // toward target
  });
  it("90° shoulders / 45° hips at the top", () => {
    expect(FULL_KEYS.top.sho).toBeCloseTo(Math.PI / 2, 1);
    expect(FULL_KEYS.top.hip).toBeCloseTo(Math.PI / 4, 1);
  });
  it("impact: hips open, weight forward, trail heel up, club back at the ball", () => {
    const j = solvePose(FULL_KEYS.impact, "driver"), a = solvePose(FULL_KEYS.address, "driver");
    expect(FULL_KEYS.impact.hip).toBeLessThan(-0.4);
    expect(j.pelvis.x).toBeGreaterThan(a.pelvis.x + 0.03);
    expect(j.heelR.y).toBeGreaterThan(a.heelR.y + 0.02);
    expect(j.clubHead.distanceTo(a.clubHead)).toBeLessThan(0.12);
  });
  it("finish: high hands behind the lead shoulder, up on the trail toe, balanced over the lead foot", () => {
    const j = solvePose(FULL_KEYS.finish, "driver");
    expect(j.gripL.y).toBeGreaterThan(j.shL.y);
    expect(j.gripL.z).toBeLessThan(j.shL.z + 0.1);
    expect(j.heelR.y).toBeGreaterThan(0.1);
    expect(j.pelvis.x).toBeGreaterThan(0.08);
    expect(j.clubHead.x).toBeLessThan(j.neck.x); // club wrapped behind him
    expect(j.clubHead.y).toBeLessThan(j.gripL.y);
  });
  it("head stays steady (behind the ball) from address through impact", () => {
    const a = solvePose(FULL_KEYS.address, "driver"), t = solvePose(FULL_KEYS.top, "driver"), i = solvePose(FULL_KEYS.impact, "driver");
    expect(a.head.distanceTo(t.head)).toBeLessThan(0.12);
    expect(a.head.distanceTo(i.head)).toBeLessThan(0.12);
    expect(i.head.x).toBeLessThan(calibrate("driver").ballLocal.x);
  });
  it("feet stay planted on sloped ground", () => {
    const slope = (lx: number) => lx * 0.12;
    const j = solvePose(FULL_KEYS.address, "iron", slope);
    expect(j.ankL.y - j.ankR.y).toBeGreaterThan(0.04);
    expect(Math.abs(j.ankL.y - (STANCES.iron.width / 2) * 0.12 - 0.085)).toBeLessThan(0.03);
  });
});

describe("swing phase interpolation", () => {
  it("backswing is monotonic from address to the top", () => {
    let prev = -1;
    for (let u = 0; u <= 1.0001; u += 0.1) { const p = backswingPose(u, "driver"); expect(p.arm).toBeGreaterThanOrEqual(prev); prev = p.arm; }
    expect(backswingPose(0, "driver")).toEqual(FULL_KEYS.address);
    expect(backswingPose(1, "driver").sho).toBeCloseTo(FULL_KEYS.top.sho, 5);
  });
  it("lerpPose blends every channel", () => {
    const m = lerpPose(FULL_KEYS.address, FULL_KEYS.top, 0.5);
    expect(m.sho).toBeCloseTo(FULL_KEYS.top.sho / 2, 5);
  });
  it("meter-tracked swing: impact fires exactly once at the impact frame, then holds the finish ~2 s", () => {
    const a = new SwingAnim(); a.setClub("driver");
    for (let u = 0; u <= 1; u += 0.05) a.setBackswing(u);
    const toImpact = a.startDownswing(1);
    expect(toImpact).toBeCloseTo(TEMPO.toDelivery + TEMPO.toImpact, 5);
    let t = 0, hits = 0, hitAt = -1, holdStart = -1, holdEnd = -1;
    while (t < 6) { const h = a.update(1 / 120); t += 1 / 120; if (h) { hits++; hitAt = t; } if (a.phase === "hold" && holdStart < 0) holdStart = t; if (a.phase === "relax" && holdEnd < 0) holdEnd = t; }
    expect(hits).toBe(1);
    expect(Math.abs(hitAt - toImpact)).toBeLessThan(0.02);
    expect(holdEnd - holdStart).toBeCloseTo(2, 1);
  });
  it("scripted strike plays Tanner's own tempo before impact", () => {
    const a = new SwingAnim(); a.setClub("iron");
    const toImpact = a.startDownswing(0.8);
    expect(toImpact).toBeGreaterThan(0.9);
    let t = 0, hitAt = -1; while (t < 2) { if (a.update(1 / 60)) hitAt = t; t += 1 / 60; }
    expect(Math.abs(hitAt - toImpact)).toBeLessThan(0.04);
  });
  it("address is still: only a breath, zero waggle", () => {
    const a = new SwingAnim(); a.setClub("driver");
    let maxArm = 0; for (let i = 0; i < 300; i++) { a.update(1 / 60); maxArm = Math.max(maxArm, Math.abs(a.current().arm), Math.abs(a.current().cock)); }
    expect(maxArm).toBe(0);
  });
});

describe("putting vs full swing", () => {
  it("putter uses a short pendulum: no shoulder turn, no wrist hinge, no heel lift", () => {
    const a = new SwingAnim(); a.setClub("putter");
    a.setBackswing(1);
    const top = a.current();
    expect(Math.abs(top.arm)).toBeLessThan(0.4); expect(top.cock).toBe(0); expect(Math.abs(top.sho)).toBeLessThan(0.1);
    a.startDownswing(1);
    for (let i = 0; i < 120; i++) { a.update(1 / 60); const p = a.current(); expect(p.heelR).toBe(0); expect(Math.abs(p.hip)).toBeLessThan(0.01); }
  });
  it("putter clubhead stays low through the stroke while the driver swings high", () => {
    const pb = solvePose(PUTT_KEYS.back, "putter"), dt = solvePose(FULL_KEYS.top, "driver");
    expect(pb.clubHead.y).toBeLessThan(0.15);
    expect(dt.clubHead.y).toBeGreaterThan(1.4);
  });
  it("putting posture is narrower and more bent over than the driver", () => {
    expect(STANCES.putter.tilt).toBeGreaterThan(STANCES.driver.tilt);
    expect(STANCES.putter.width).toBeLessThan(STANCES.driver.width);
  });
});

describe("rig + camera", () => {
  it("places Tanner left of the ball for a right-hander and grounds him on the lie", () => {
    const t = new Tanner();
    const ball = { x: 10, y: 50, z: -20 };
    t.placeAtBall(ball, 0, () => 50);
    t.update(0.016);
    const head = t.clubHeadWorld();
    expect(Math.hypot(head.x - ball.x, head.z - ball.z)).toBeLessThan(0.06);
    expect(t.position.x).toBeLessThan(ball.x); // aim straight up -z: Tanner on the left (-x)
    t.dispose();
  });
  it("switches the club mesh with the category", () => {
    const t = new Tanner();
    t.setClub("putter");
    const vis = t.children.filter((c) => c.name.startsWith("club-") && c.visible).map((c) => c.name);
    expect(vis).toEqual(["club-putter"]);
    t.dispose();
  });
  it("disposes every geometry and material", () => {
    const t = new Tanner(); const s = new THREE.Scene(); s.add(t);
    const geos = new Set<THREE.BufferGeometry>(); t.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) geos.add(m.geometry); });
    let disposed = 0; geos.forEach((g) => g.addEventListener("dispose", () => disposed++));
    t.dispose();
    expect(disposed).toBe(geos.size);
    expect(t.parent).toBeNull();
  });
  it("3rd-person camera sits behind the ball with Tanner framed left of centre", () => {
    const ball = { x: 0, y: 10, z: 0 }, dir = { x: 0, z: -1 };
    const c = thirdPersonCam(ball, dir, "driver", () => 10, 200);
    expect(c.pos.z).toBeGreaterThan(3); expect(c.pos.y).toBeGreaterThan(11);
    expect(c.look.z).toBeLessThan(-20);
    const t = new Tanner(); t.placeAtBall(ball, 0, () => 10); t.update(0);
    const cam = new THREE.PerspectiveCamera(55, 390 / 844, 0.05, 1000); cam.position.copy(c.pos); cam.lookAt(c.look); cam.updateMatrixWorld(true);
    const head = t.joints.head.clone().applyMatrix4(t.matrixWorld).project(cam);
    const b = new THREE.Vector3(ball.x, ball.y, ball.z).project(cam);
    expect(head.x).toBeLessThan(b.x);       // Tanner left of the ball
    expect(head.x).toBeGreaterThan(-0.95);  // still on screen
    expect(Math.abs(b.x)).toBeLessThan(0.45); expect(b.y).toBeGreaterThan(-0.95); expect(b.y).toBeLessThan(0);
    t.dispose();
  });
});

describe("realistic skinned body", () => {
  const skinnedAt = (t: Tanner, m: THREE.SkinnedMesh, i: number) => { const v = new THREE.Vector3().fromBufferAttribute(m.geometry.attributes.position as THREE.BufferAttribute, i); m.applyBoneTransform(i, v); return v; };
  it("is one skeleton of SkinnedMeshes with valid, normalised multi-bone weights", () => {
    const t = new Tanner();
    expect(t.bones.length).toBe(BONE_NAMES.length);
    expect(t.skinned.length).toBeGreaterThanOrEqual(8);
    let multi = 0;
    for (const m of t.skinned) {
      expect(m.isSkinnedMesh).toBe(true); expect(m.castShadow).toBe(true); expect(m.skeleton).toBe(t.skeleton);
      const si = m.geometry.attributes.skinIndex!, sw = m.geometry.attributes.skinWeight!;
      for (let i = 0; i < sw.count; i++) {
        const s = sw.getX(i) + sw.getY(i) + sw.getZ(i) + sw.getW(i);
        expect(Math.abs(s - 1)).toBeLessThan(1e-4);
        for (const k of [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)]) expect(k).toBeLessThan(BONE_NAMES.length);
        if (sw.getY(i) > 0.05) multi++;
      }
    }
    expect(multi).toBeGreaterThan(500); // smooth blends at spine, shoulders, elbows, hips and knees
    t.dispose();
  });
  it("no segmented primitive limbs remain", () => {
    const t = new Tanner();
    const names: string[] = []; t.traverse((o) => names.push(o.name));
    for (const old of ["thighL", "shinL", "kneeL", "upperL", "elbowL", "foreL", "polo", "pants"]) expect(names).not.toContain(old);
    for (const m of ["torso", "legL", "legR", "armL", "armR", "sleeveL", "sleeveR", "belt", "collar", "skull", "cap", "brim", "sunglasses", "glove"]) expect(names).toContain(m);
    t.dispose();
  });
  it("bind pose is exact: rest bones reproduce the modelled mesh", () => {
    const t = new Tanner();
    t.applyPose(FULL_KEYS.address);
    const frames = (t as unknown as { bones: THREE.Bone[] }).bones;
    // put bones back to rest
    
    boneFrames(REST).forEach((f, i) => { frames[i]!.position.copy(f.p); frames[i]!.quaternion.copy(f.q); });
    t.updateMatrixWorld(true);
    const m = t.skinned[0]!;
    for (let i = 0; i < m.geometry.attributes.position!.count; i += 97) {
      const v0 = new THREE.Vector3().fromBufferAttribute(m.geometry.attributes.position as THREE.BufferAttribute, i);
      expect(skinnedAt(t, m, i).distanceTo(v0)).toBeLessThan(1e-4);
    }
    t.dispose();
  });
  it.each(["address", "top", "impact", "finish"] as FullKey[])("%s: skin follows the joints (hems at the ankles, wrists into the hands, no flyaway vertices)", (k) => {
    const t = new Tanner(); t.applyPose(FULL_KEYS[k]); t.updateMatrixWorld(true);
    const j = t.joints;
    const byName = (n: string) => t.skinned.find((m) => m.name === n)!;
    for (const [leg, ank] of [["legL", j.ankL], ["legR", j.ankR]] as const) {
      const m = byName(leg), n = m.geometry.attributes.position!.count;
      const c = new THREE.Vector3(); for (let i = n - 74; i < n - 37; i++) c.add(skinnedAt(t, m, i)); c.multiplyScalar(1 / 37);
      expect(c.distanceTo(ank)).toBeLessThan(0.06);
    }
    for (const [arm, hand] of [["armL", j.hL], ["armR", j.hR]] as const) {
      const m = byName(arm), n = m.geometry.attributes.position!.count;
      const c = new THREE.Vector3(); for (let i = n - 29; i < n; i++) c.add(skinnedAt(t, m, i)); c.multiplyScalar(1 / 29);
      expect(c.distanceTo(hand)).toBeLessThan(0.03);
    }
    for (const m of t.skinned) for (let i = 0; i < m.geometry.attributes.position!.count; i += 13) expect(skinnedAt(t, m, i).distanceTo(j.pelvis)).toBeLessThan(1.25);
    t.dispose();
  });
  it("shoes sit on the turf (no floating feet) at address", () => {
    const t = new Tanner(); t.applyPose(FULL_KEYS.address); t.updateMatrixWorld(true);
    const box = new THREE.Box3();
    t.traverse((o) => { if (o.name === "soleL" || o.name === "soleR") box.expandByObject(o); });
    expect(Math.abs(box.min.y)).toBeLessThan(0.01);
    t.dispose();
  });
});
