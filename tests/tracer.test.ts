import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { ShotTracer, TRACER_CAPACITY, TRACER_STEP } from "../src/tracer";

function arc(t: ShotTracer, n: number, len = 280): void {
  for (let i = 0; i <= n; i++) { const u = i / n; t.add(Math.sin(u * 0.2) * 5, 4 * 40 * u * (1 - u), -u * len); }
}

describe("shot tracer", () => {
  it("is empty and invisible before a shot", () => {
    const t = new ShotTracer();
    expect(t.count).toBe(0); expect(t.mesh.visible).toBe(false); expect(t.length).toBe(0);
  });
  it("draws a trail that follows the ball and keeps its apex", () => {
    const t = new ShotTracer();
    arc(t, 600);
    expect(t.mesh.visible).toBe(true);
    expect(t.count).toBeGreaterThan(50);
    expect(t.length).toBeGreaterThan(270);
    expect(t.apex).not.toBeNull();
    expect(t.apex!.y).toBeGreaterThan(30);
    expect(t.mesh.geometry.drawRange.count).toBe((t.count - 1) * 6);
  });
  it("clears: nothing drawn, nothing left over for the next shot", () => {
    const t = new ShotTracer();
    arc(t, 600);
    t.clear();
    expect(t.count).toBe(0); expect(t.length).toBe(0); expect(t.mesh.visible).toBe(false); expect(t.apex).toBeNull();
    expect(t.mesh.geometry.drawRange.count).toBe(0);
    arc(t, 300, 120); // a new shot starts a fresh trail, not a continuation
    expect(t.length).toBeLessThan(200);
    expect(t.mesh.visible).toBe(true);
  });
  it("uses fixed buffers: no growth however many points arrive, and it never overruns the capacity", () => {
    const t = new ShotTracer();
    const g = t.mesh.geometry;
    const sizes = () => Object.values(g.attributes).map((a) => a.array.length).join(",") + "|" + g.index!.array.length;
    const before = sizes();
    for (let i = 0; i < 20000; i++) t.add(i * 0.31, Math.sin(i * 0.01) * 20 + 30, -i * 0.31); // ~6 km of trail
    expect(sizes()).toBe(before);
    expect(t.committed).toBeLessThanOrEqual(TRACER_CAPACITY);
    expect(t.count).toBeLessThanOrEqual(TRACER_CAPACITY + 1);
  });
  it("commits a point only every TRACER_STEP metres (cheap) but keeps the head exact", () => {
    const t = new ShotTracer();
    for (let i = 0; i <= 100; i++) t.add(0, 10, -i * 0.05); // 5 m in 5 cm steps
    expect(t.committed).toBeLessThanOrEqual(Math.ceil(5 / TRACER_STEP) + 2);
    expect(t.length).toBeCloseTo(5, 1);
  });
  it("uploads to the GPU only while the trail changes", () => {
    const t = new ShotTracer();
    const cam = new THREE.PerspectiveCamera(55, 16 / 9, 0.05, 1000);
    arc(t, 200);
    const pos = t.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const v0 = pos.version;
    t.update(cam, 1 / 60, true);
    expect(pos.version).toBe(v0 + 1);
    t.update(cam, 1 / 60, false); t.update(cam, 1 / 60, false);
    expect(pos.version).toBe(v0 + 1); // resting ball: no upload
  });
  it("is a screen-space ribbon: a shader material with an aspect + width uniform, normal blending, no depth writes", () => {
    const t = new ShotTracer();
    const m = t.mesh.material as THREE.ShaderMaterial;
    expect(m.isShaderMaterial).toBe(true);
    expect(m.uniforms.uHalfW!.value).toBeGreaterThan(0);
    expect(m.depthWrite).toBe(false); expect(m.transparent).toBe(true);
    expect(m.blending).toBe(THREE.NormalBlending);
  });
  it("stays tiny: well under 200 KB of buffers", () => { expect(new ShotTracer().bufferBytes).toBeLessThan(200_000); });
});
