// Synthesised Web Audio sound effects: no audio files.
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;

  unlock(): void {
    if (this.ctx) { if (this.ctx.state === "suspended") void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 1.5;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.02);
  }
  private burst(opts: { type: BiquadFilterType; freq: number; q?: number; gain: number; attack?: number; decay: number; delay?: number; sweepTo?: number }): void {
    const c = this.ctx, m = this.master;
    if (!c || !m || !this.noise) return;
    const t = c.currentTime + (opts.delay ?? 0);
    const src = c.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = opts.type; f.frequency.setValueAtTime(opts.freq, t); f.Q.value = opts.q ?? 1;
    if (opts.sweepTo) f.frequency.exponentialRampToValueAtTime(opts.sweepTo, t + opts.decay);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(opts.gain, t + (opts.attack ?? 0.002));
    g.gain.exponentialRampToValueAtTime(0.0001, t + (opts.attack ?? 0.002) + opts.decay);
    src.connect(f); f.connect(g); g.connect(m);
    src.start(t, Math.random() * 0.5); src.stop(t + opts.decay + 0.1);
  }
  private tone(freq: number, dur: number, gain: number, type: OscillatorType = "sine", delay = 0, slideTo?: number): void {
    const c = this.ctx, m = this.master;
    if (!c || !m) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(m); o.start(t); o.stop(t + dur + 0.05);
  }
  /** Driver: hollow titanium crack */
  driver(power: number): void {
    this.burst({ type: "highpass", freq: 1800, gain: 0.9 * power + 0.2, decay: 0.09 });
    this.burst({ type: "bandpass", freq: 3200, q: 3, gain: 0.5, decay: 0.16 });
    this.tone(1450, 0.12, 0.18, "triangle", 0, 900);
    this.whoosh(0.0);
  }
  /** Irons: compressed forged thwack + turf */
  iron(power: number): void {
    this.burst({ type: "bandpass", freq: 2400, q: 2, gain: 0.7 * power + 0.2, decay: 0.06 });
    this.tone(820, 0.07, 0.25, "square", 0, 500);
    this.burst({ type: "lowpass", freq: 900, gain: 0.35, decay: 0.12, delay: 0.01 });
    this.whoosh(0.0);
  }
  whoosh(delay: number): void { this.burst({ type: "bandpass", freq: 600, q: 0.7, gain: 0.12, attack: 0.08, decay: 0.5, delay, sweepTo: 2200 }); }
  putt(power: number): void {
    this.tone(1250, 0.05, 0.15 + power * 0.25, "sine");
    this.burst({ type: "bandpass", freq: 3000, q: 4, gain: 0.12, decay: 0.03 });
  }
  bunker(): void {
    this.burst({ type: "lowpass", freq: 500, gain: 0.7, decay: 0.22 });
    this.burst({ type: "bandpass", freq: 1800, q: 0.8, gain: 0.25, attack: 0.01, decay: 0.35, delay: 0.02 });
  }
  land(soft: number): void { this.burst({ type: "lowpass", freq: 300 + soft * 300, gain: 0.25 * soft + 0.05, decay: 0.1 }); }
  rustle(): void {
    for (let i = 0; i < 4; i++) this.burst({ type: "bandpass", freq: 3500 + Math.random() * 2500, q: 0.8, gain: 0.25, attack: 0.02, decay: 0.18, delay: i * 0.07 });
    this.tone(260, 0.08, 0.12, "triangle", 0.01);
  }
  clack(): void { this.tone(900, 0.06, 0.3, "square", 0, 600); }
  rattle(): void {
    for (let i = 0; i < 5; i++) this.tone(1900 - i * 160, 0.05, 0.22 - i * 0.03, "triangle", i * 0.045);
    this.burst({ type: "lowpass", freq: 700, gain: 0.3, decay: 0.15, delay: 0.24 });
  }
  /** the ball dropping into the cup: a soft plop for a dying putt, a livelier rattle for a firm one */
  cupDrop(speed: number): void {
    const hard = Math.max(0, Math.min(1, (speed - 0.4) / 1.2));
    this.tone(210, 0.09, 0.22, "sine", 0, 120);
    this.burst({ type: "lowpass", freq: 600, gain: 0.22, decay: 0.1, delay: 0.02 });
    for (let i = 0; i < 1 + Math.round(hard * 4); i++) this.tone(1900 - i * 170, 0.05, (0.16 - i * 0.025) * (0.5 + 0.5 * hard), "triangle", 0.06 + i * 0.045);
  }
  splash(): void { this.burst({ type: "lowpass", freq: 1500, gain: 0.6, attack: 0.01, decay: 0.6, sweepTo: 300 }); }
  tick(): void { this.tone(1800, 0.03, 0.08, "sine"); }
  pure(): void { this.tone(1568, 0.25, 0.12, "sine"); this.tone(2093, 0.3, 0.08, "sine", 0.05); }
  chord(kind: "big" | "good" | "none"): void {
    const base = kind === "big" ? [523.25, 659.25, 783.99, 1046.5] : kind === "good" ? [392, 493.88, 587.33] : [349.23, 440];
    base.forEach((f, i) => { this.tone(f, 1.3, 0.12, "triangle", i * 0.09); this.tone(f * 2, 0.9, 0.03, "sine", i * 0.09); });
    if (kind === "big") [1318.5, 1568, 2093].forEach((f, i) => this.tone(f, 0.5, 0.06, "sine", 0.45 + i * 0.08));
  }
}
