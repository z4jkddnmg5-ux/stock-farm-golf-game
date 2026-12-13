// Soft tire dust / gravel spray: a pooled set of camera-facing particles kicked up behind the wheels on loose surfaces.
import * as THREE from "three";

function puffTexture(): THREE.Texture {
  if (typeof document === "undefined") return new THREE.Texture();
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  gr.addColorStop(0, "rgba(255,255,255,0.9)"); gr.addColorStop(0.45, "rgba(255,255,255,0.35)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class DustTrail {
  readonly points: THREE.Points;
  private pos: Float32Array; private vel: Float32Array; private life: Float32Array; private size: Float32Array; private alpha: Float32Array;
  private next = 0; private acc = 0;
  constructor(readonly cap = 360) {
    this.pos = new Float32Array(cap * 3); this.vel = new Float32Array(cap * 3); this.life = new Float32Array(cap); this.size = new Float32Array(cap); this.alpha = new Float32Array(cap);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aAlpha", new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTex: { value: puffTexture() }, uColor: { value: new THREE.Color("#c9b48f") }, uScale: { value: 600 } }]),
      vertexShader: "attribute float aSize; attribute float aAlpha; varying float vA; uniform float uScale;\n#include <fog_pars_vertex>\nvoid main(){ vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition; gl_PointSize = aSize * uScale / max(1.0, -mvPosition.z); vA = aAlpha;\n#include <fog_vertex>\n}",
      fragmentShader: "uniform sampler2D uTex; uniform vec3 uColor; varying float vA;\n#include <fog_pars_fragment>\nvoid main(){ vec4 t = texture2D(uTex, gl_PointCoord); gl_FragColor = vec4(uColor, t.a * vA);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n#include <fog_fragment>\n}",
    });
    this.points = new THREE.Points(g, mat); this.points.frustumCulled = false; this.points.name = "ow-dust"; this.points.renderOrder = 2;
  }
  /** emit around world points (three coords) at a rate (particles / s) */
  emit(dt: number, at: THREE.Vector3[], rate: number, drift: THREE.Vector3): void {
    this.acc += rate * dt;
    while (this.acc >= 1) {
      this.acc -= 1;
      const p = at[Math.floor(Math.random() * at.length)]!, i = this.next; this.next = (this.next + 1) % this.cap;
      this.pos[i * 3] = p.x + (Math.random() - 0.5) * 0.5; this.pos[i * 3 + 1] = p.y + 0.15; this.pos[i * 3 + 2] = p.z + (Math.random() - 0.5) * 0.5;
      this.vel[i * 3] = drift.x + (Math.random() - 0.5) * 1.2; this.vel[i * 3 + 1] = 0.5 + Math.random() * 0.9; this.vel[i * 3 + 2] = drift.z + (Math.random() - 0.5) * 1.2;
      this.life[i] = 1;
    }
  }
  update(dt: number): void {
    for (let i = 0; i < this.cap; i++) {
      const L = this.life, V = this.vel, P = this.pos;
      if ((L[i] ?? 0) <= 0) { this.alpha[i] = 0; continue; }
      const l = Math.max(0, (L[i] ?? 0) - dt / 2.4); L[i] = l;
      const j = i * 3;
      let vx = (V[j] ?? 0) * (1 - dt * 1.4) + 0.35 * dt; const vy = (V[j + 1] ?? 0) * (1 - dt * 0.9), vz = (V[j + 2] ?? 0) * (1 - dt * 1.4); // valley breeze on x
      V[j] = vx; V[j + 1] = vy; V[j + 2] = vz;
      P[j] = (P[j] ?? 0) + vx * dt; P[j + 1] = (P[j + 1] ?? 0) + vy * dt; P[j + 2] = (P[j + 2] ?? 0) + vz * dt; vx = 0; void vx;
      this.size[i] = 0.9 + (1 - l) * 3.6;
      this.alpha[i] = Math.sin(Math.min(1, (1 - l) * 6) * Math.PI / 2) * l * 0.42;
    }
    const g = this.points.geometry;
    (g.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute("aSize") as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute("aAlpha") as THREE.BufferAttribute).needsUpdate = true;
  }
}
