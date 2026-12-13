// Procedural open-world soundscape (WebAudio, no samples): engine (truck V8 rumble / cart electric whine), tire crunch
// on gravel, mountain breeze, meadowlark / chickadee calls, pool lapping, clubhouse room tone, collision thumps.
// Silent until the first user gesture (autoplay policy) and toggleable; every node is created lazily on unlock.

export interface SoundState {
  where: "outside" | "interior";
  driving: boolean; kind: "truck" | "cart" | null;
  speed: number; throttle: number; dust: number; slip: number;
  nearWater: number; // 0..1 proximity to the pool / ponds
  walking: number;   // 0..1 footstep rate
}

/** engine pitch for a speed + throttle (pure, tested) */
export function engineHz(kind: "truck" | "cart", speed: number, throttle: number): number {
  if (kind === "cart") return 180 + Math.abs(speed) * 38 + throttle * 25;
  // fake 4-speed box: rpm climbs per gear then drops on the shift
  const v = Math.abs(speed), gears = [0, 7, 14, 22, 40], i = Math.max(1, gears.findIndex((g) => v < g));
  const lo = gears[i - 1]!, hi = gears[Math.min(gears.length - 1, i)]!, u = hi > lo ? (v - lo) / (hi - lo) : 0;
  return 38 + u * 46 + (i - 1) * 4 + throttle * 9;
}

export class Soundscape {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private eng: { o1: OscillatorNode; o2: OscillatorNode; f: BiquadFilterNode; g: GainNode } | null = null;
  private crunch: { f: BiquadFilterNode; g: GainNode } | null = null;
  private wind: { f: BiquadFilterNode; g: GainNode } | null = null;
  private water: { f: BiquadFilterNode; g: GainNode } | null = null;
  private room: { g: GainNode } | null = null;
  private birdT = 2;
  private stepT = 0;
  enabled = true;
  get unlocked(): boolean { return !!this.ctx; }
  /** call from a user gesture */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === "suspended") void this.ctx.resume(); return; }
    const AC = (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC(); this.ctx = ctx;
    const master = ctx.createGain(); master.gain.value = this.enabled ? 0.55 : 0; master.connect(ctx.destination); this.master = master;
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = noise.getChannelData(0);
    let b = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b = 0.97 * b + 0.03 * w; d[i] = w * 0.6 + b * 2.2; }
    const loopNoise = () => { const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; s.start(0, Math.random() * 1.9); return s; };
    const chain = (src: AudioNode, type: BiquadFilterType, f0: number, q: number) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = f0; f.Q.value = q; const g = ctx.createGain(); g.gain.value = 0; src.connect(f); f.connect(g); g.connect(master); return { f, g }; };
    // engine: two detuned saws through a resonant low-pass
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(); o1.type = "sawtooth"; o2.type = "square"; o1.frequency.value = 40; o2.frequency.value = 20.3;
    const mix = ctx.createGain(); o1.connect(mix); const g2 = ctx.createGain(); g2.gain.value = 0.45; o2.connect(g2); g2.connect(mix);
    const ef = chain(mix, "lowpass", 300, 4); o1.start(); o2.start();
    this.eng = { o1, o2, f: ef.f, g: ef.g };
    this.crunch = chain(loopNoise(), "bandpass", 1800, 0.7);
    this.wind = chain(loopNoise(), "lowpass", 420, 0.6);
    this.water = chain(loopNoise(), "bandpass", 700, 1.2);
    const rn = chain(loopNoise(), "lowpass", 260, 0.5); this.room = { g: rn.g };
  }
  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.08);
  }
  toggle(): boolean { this.unlock(); this.setEnabled(!this.enabled); return this.enabled; }
  private chirp(f0: number, f1: number, dur: number, vol: number, at = 0): void {
    const ctx = this.ctx!, t = ctx.currentTime + at;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = "sine";
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master!); o.start(t); o.stop(t + dur + 0.05);
  }
  /** one-shot impact thump (strength 0..1) */
  impact(k: number): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(32, t + 0.25);
    g.gain.setValueAtTime(Math.min(1, 0.25 + k), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.4);
  }
  splash(): void { if (!this.ctx) return; for (let i = 0; i < 6; i++) this.chirp(900 + Math.random() * 1400, 200, 0.18, 0.05, i * 0.03); }
  update(dt: number, s: SoundState): void {
    const ctx = this.ctx; if (!ctx || !this.eng) return;
    const t = ctx.currentTime, k = 0.12, out = s.where === "outside";
    const on = s.driving && s.kind && out;
    this.eng.g.gain.setTargetAtTime(on ? (s.kind === "truck" ? 0.16 + s.throttle * 0.1 : 0.05 + s.throttle * 0.03) : 0, t, k);
    if (on && s.kind) {
      const hz = engineHz(s.kind, s.speed, s.throttle);
      this.eng.o1.frequency.setTargetAtTime(hz, t, 0.08); this.eng.o2.frequency.setTargetAtTime(hz * 0.5 + 0.4, t, 0.08);
      this.eng.o1.type = s.kind === "cart" ? "triangle" : "sawtooth";
      this.eng.f.frequency.setTargetAtTime(s.kind === "cart" ? 900 : 220 + s.throttle * 520 + Math.abs(s.speed) * 9, t, 0.1);
    }
    this.crunch!.g.gain.setTargetAtTime(on ? Math.min(0.35, s.dust * 0.4 + Math.abs(s.slip) / 90) : 0, t, k);
    this.crunch!.f.frequency.setTargetAtTime(1200 + Math.abs(s.speed) * 60, t, k);
    this.wind!.g.gain.setTargetAtTime(out ? 0.05 + Math.min(0.12, Math.abs(s.speed) * 0.004) : 0, t, 0.4);
    this.wind!.f.frequency.setTargetAtTime(380 + Math.sin(t * 0.21) * 120 + Math.abs(s.speed) * 18, t, 0.5);
    this.water!.g.gain.setTargetAtTime(out ? s.nearWater * 0.06 : 0, t, 0.3);
    this.room!.g.gain.setTargetAtTime(out ? 0 : 0.035, t, 0.4);
    // birdsong outdoors when it's quiet-ish
    this.birdT -= dt;
    if (out && this.birdT <= 0) {
      this.birdT = 2.5 + Math.random() * 6;
      if (Math.random() < 0.5) { // western meadowlark: descending flute phrase
        let at = 0; for (const [a, b2, d2] of [[2600, 2300, 0.18], [2000, 1800, 0.12], [3100, 2500, 0.16], [2300, 1500, 0.3]] as const) { this.chirp(a, b2, d2, 0.035, at); at += d2 * 0.85; }
      } else { this.chirp(3900, 3300, 0.22, 0.03); this.chirp(3200, 2900, 0.28, 0.03, 0.3); } // chickadee "fee-bee"
    }
    // footsteps
    if (!s.driving && s.walking > 0.05) { this.stepT -= dt * (1.4 + s.walking * 1.6); if (this.stepT <= 0) { this.stepT = 1; this.chirp(out ? 140 : 220, 70, 0.07, out ? 0.05 : 0.07); } }
  }
}
