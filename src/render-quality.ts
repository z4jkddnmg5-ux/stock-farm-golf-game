// Per-device render budget: one place that decides the device tier, pixel-ratio range, shadow resolution / frustum,
// turf blade density, mountain mesh density, bloom, GTAO and MSAA / SMAA, so desktop keeps ultra-dense blades + 4096
// shadows + full-res GTAO + SMAA while iPads and phones (iPhone Safari first) stay smooth.
export type Tier = "desktop" | "tablet" | "phone" | "low";

export interface RenderQuality {
  tier: Tier;
  /** phone or low tier (kept for older call sites) */
  mobile: boolean;
  /** sun shadow map size (px) */
  shadowSize: number;
  /** half-extent (m) of the tight sun shadow frustum centred on the golfer / ball */
  shadowHalf: number;
  shadowRadius: number;
  /** phone / low: sculpted pines + sage cast no shadow themselves; their flat cards (a few triangles a tree) are the shadow casters instead */
  shadowProxy: boolean;
  /** with shadowProxy: only chunks closer than this (m) cast tree shadows */
  shadowReach: number;
  shadowBias: number;
  shadowNormalBias: number;
  /** static turf blade density multiplier (1 = desktop ultra) */
  turfDensity: number;
  /** dynamic ball-patch tuft capacity */
  patchCap: number;
  /** dynamic ball-patch density multiplier */
  patchDensity: number;
  /** dynamic ball-patch radius (m): how much tactile foreground turf surrounds the ball / camera */
  patchRadius: number;
  bloom: boolean;
  /** bloom buffer scale relative to the drawing buffer */
  bloomScale: number;
  /** MSAA samples on the HDR scene target */
  samples: number;
  /** GTAO contact shadows (screen-space ambient occlusion from the resolved MSAA depth) */
  ao: boolean;
  /** GTAO buffer scale relative to the drawing buffer */
  aoScale: number;
  /** GTAO / denoise sample counts */
  aoSamples: number;
  aoDenoiseSamples: number;
  /** SMAA edge pass after the grade (catches specular / alpha-to-coverage shimmer MSAA leaves behind) */
  smaa: boolean;
  /** pixel ratio range for the dynamic resolution scaler (start is clamped to the device pixel ratio) */
  prStart: number;
  prMin: number;
  prMax: number;
  /** mountain far ring decimation (azimuth, radial); 1 = full 2048 x 173 grid. Heights are max-pooled, so ridgelines are never shaved */
  mtnFarStride: [number, number];
  /** mountain near ring decimation (azimuth, radial) */
  mtnNearStride: [number, number];
  /** use the 2k far mountain photo instead of the 4k one */
  mtnFarSmallTex: boolean;
  /** max texture anisotropy */
  anisotropy: number;
  /** distance (m) where sculpted hero pines swap LOD0 -> LOD1 */
  pineLodDist: number;
  /** distance (m) beyond which hero pines (LOD1) are swapped for the flat pine cards (Infinity = never) */
  pineCardDist: number;
  /** distance (m) inside which card sage becomes sculpted sage */
  sageHeroDist: number;
  /** multiplier on the vegetation chunk draw distances */
  vegDistK: number;
}

/** what the tier detector reads from the browser (all optional except the viewport, so it can be unit tested) */
export interface DeviceEnv {
  w: number; h: number;
  ua?: string;
  maxTouchPoints?: number;
  /** matchMedia("(pointer: coarse)") */
  coarse?: boolean;
  dpr?: number;
  cores?: number;
  /** navigator.deviceMemory (GB, Chrome / Android only) */
  memGB?: number;
  /** WEBGL_debug_renderer_info unmasked renderer, when exposed */
  gpu?: string;
}

const OLD_MOBILE_GPU = /(Mali-(4|T|G5[0-9]|G3)|Adreno \(TM\) [3-5]\d\d|PowerVR|Apple A(9|10|11)\b|SwiftShader-mobile)/i;

/** phone / tablet / desktop from UA + touch hardware, then a low tier for old or memory-starved phones */
export function detectTier(e: DeviceEnv): Tier {
  const ua = e.ua ?? "";
  const touch = (e.maxTouchPoints ?? 0) > 1;
  const minSide = Math.min(e.w, e.h);
  const iPhone = /iPhone|iPod/.test(ua);
  const iPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && touch); // iPadOS 13+ reports a Mac UA
  const androidPhone = /Android/.test(ua) && /Mobile/.test(ua);
  const androidTab = /Android/.test(ua) && !/Mobile/.test(ua);
  let tier: Tier;
  if (iPhone || androidPhone || /Mobi|Windows Phone/.test(ua)) tier = "phone";
  else if (iPad || androidTab || (touch && e.coarse && minSide >= 600)) tier = "tablet";
  else if (minSide < 600 && (touch || e.coarse || !ua)) tier = "phone"; // small touch screens, or a bare viewport (tests, old behaviour)
  else tier = "desktop";
  if (tier === "phone" || tier === "tablet") {
    const weak = (e.memGB !== undefined && e.memGB <= 3) || (e.cores !== undefined && e.cores > 0 && e.cores <= 4 && !iPhone && !iPad) || (e.gpu !== undefined && OLD_MOBILE_GPU.test(e.gpu));
    if (weak) tier = "low";
  }
  return tier;
}

/** read the live browser into a DeviceEnv (safe outside a browser) */
export function browserEnv(gl?: WebGLRenderingContext | WebGL2RenderingContext | null): DeviceEnv {
  const g = globalThis as unknown as { innerWidth?: number; innerHeight?: number; devicePixelRatio?: number; navigator?: Navigator & { deviceMemory?: number }; matchMedia?: (q: string) => { matches: boolean } };
  const nav = g.navigator;
  let gpu: string | undefined;
  try {
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    if (gl && ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  } catch { /* masked */ }
  return {
    w: g.innerWidth ?? 1280, h: g.innerHeight ?? 800,
    ua: nav?.userAgent ?? "", maxTouchPoints: nav?.maxTouchPoints ?? 0,
    coarse: g.matchMedia ? g.matchMedia("(pointer: coarse)").matches : false,
    dpr: g.devicePixelRatio ?? 1, cores: nav?.hardwareConcurrency, memGB: nav?.deviceMemory, gpu,
  };
}

const DESKTOP: Omit<RenderQuality, "tier" | "mobile"> = {
  shadowSize: 4096, shadowHalf: 26, shadowRadius: 2.5, shadowProxy: false, shadowReach: 0, shadowBias: -0.00025, shadowNormalBias: 0.018,
  turfDensity: 1, patchCap: 24000, patchDensity: 1, patchRadius: 8,
  bloom: true, bloomScale: 0.5, samples: 4, ao: true, aoScale: 1, aoSamples: 16, aoDenoiseSamples: 16, smaa: true,
  prStart: 2, prMin: 1, prMax: 2, mtnFarStride: [1, 1], mtnNearStride: [1, 1], mtnFarSmallTex: false, anisotropy: 16,
  pineLodDist: 150, pineCardDist: Infinity, sageHeroDist: 140, vegDistK: 1,
};
const TABLET: Omit<RenderQuality, "tier" | "mobile"> = {
  ...DESKTOP, shadowSize: 2048, shadowHalf: 24, shadowRadius: 2,
  turfDensity: 0.8, patchCap: 16000, patchDensity: 0.85, patchRadius: 7,
  bloomScale: 0.35, aoScale: 0.5, aoSamples: 12, aoDenoiseSamples: 8, smaa: false,
  prStart: 1.5, prMin: 1, prMax: 2, mtnFarStride: [2, 1], mtnNearStride: [1, 1], mtnFarSmallTex: true, anisotropy: 8,
  pineLodDist: 120, pineCardDist: 300, sageHeroDist: 110, vegDistK: 0.9,
};
const PHONE: Omit<RenderQuality, "tier" | "mobile"> = {
  ...DESKTOP, shadowSize: 1024, shadowHalf: 17, shadowRadius: 2, shadowProxy: true, shadowReach: 80,
  turfDensity: 0.6, patchCap: 10000, patchDensity: 0.7, patchRadius: 6,
  bloomScale: 0.25, aoScale: 0.5, aoSamples: 8, aoDenoiseSamples: 8, smaa: false,
  prStart: 1.75, prMin: 1, prMax: 2, mtnFarStride: [2, 2], mtnNearStride: [1, 1], mtnFarSmallTex: true, anisotropy: 4,
  pineLodDist: 70, pineCardDist: 230, sageHeroDist: 70, vegDistK: 0.75,
};
const LOW: Omit<RenderQuality, "tier" | "mobile"> = {
  ...PHONE, shadowSize: 768, shadowHalf: 14, shadowReach: 60, turfDensity: 0.45, patchCap: 6000, patchDensity: 0.55, patchRadius: 5,
  bloomScale: 0.25, samples: 2, ao: false, prStart: 1.25, prMin: 0.85, prMax: 1.5, mtnFarStride: [4, 2], mtnNearStride: [2, 1],
  pineLodDist: 45, pineCardDist: 170, sageHeroDist: 45, vegDistK: 0.6,
};

/** render budget for a tier (or, given only a viewport, the old size heuristic: a short side under 600 px is a phone) */
export function renderQuality(w: number, h: number, tier?: Tier): RenderQuality {
  const t: Tier = tier ?? detectTier({ w, h });
  const base = t === "desktop" ? DESKTOP : t === "tablet" ? TABLET : t === "phone" ? PHONE : LOW;
  return { ...base, mtnFarStride: [...base.mtnFarStride], mtnNearStride: [...base.mtnNearStride], tier: t, mobile: t === "phone" || t === "low" };
}

/** starting pixel ratio: the tier start clamped to the device ratio (a DPR 1 screen never renders above 1) */
export function startPixelRatio(q: RenderQuality, dpr: number): number {
  const d = Math.max(0.5, dpr || 1);
  return Math.min(d, q.prStart, q.prMax);
}

/**
 * Dynamic resolution: watches real frame intervals (rAF deltas, which include GPU back-pressure) and steps the pixel
 * ratio down quickly when frames run over budget, and back up slowly (with exponential back-off after every
 * overshoot) when there is steady headroom. Pure logic: feed it frame times, apply the pixel ratio it returns.
 */
export class DynamicResolution {
  pr: number;
  private acc = 0; private n = 0; private winT = 0;
  private goodWins = 0; private sinceDown = 1e9; private upWait: number;
  private lastChange: "up" | "down" | null = null;
  readonly min: number; readonly max: number;
  constructor(start: number, min: number, max: number, private opts = { overMs: 21, okMs: 17.6, windowMs: 1000, step: 0.15, upStep: 0.125, upWaitMs: 6000, maxUpWaitMs: 60000 }) {
    this.min = Math.min(min, max); this.max = Math.max(min, max);
    this.pr = Math.max(this.min, Math.min(this.max, start));
    this.upWait = opts.upWaitMs;
  }
  /** one frame interval (ms). Returns true when the pixel ratio changed. */
  sample(dtMs: number): boolean {
    if (!(dtMs > 0) || dtMs > 250) return false; // tab switches, debugger pauses, first frame
    this.acc += dtMs; this.n++; this.winT += dtMs; this.sinceDown += dtMs;
    if (this.winT < this.opts.windowMs) return false;
    const mean = this.acc / this.n;
    this.acc = 0; this.n = 0; this.winT = 0;
    if (mean > this.opts.overMs) {
      this.goodWins = 0;
      if (this.pr <= this.min + 1e-6) return false;
      // proportional step: pixels scale with pr^2, so a frame 1.4x over wants ~1/sqrt(1.4) of the ratio
      const want = this.pr * Math.sqrt(this.opts.okMs / mean);
      const next = Math.max(this.min, Math.min(this.pr - this.opts.step, want));
      if (this.lastChange === "up") this.upWait = Math.min(this.opts.maxUpWaitMs, this.upWait * 2);
      this.pr = +next.toFixed(3); this.sinceDown = 0; this.lastChange = "down";
      return true;
    }
    if (mean < this.opts.okMs) {
      this.goodWins++;
      if (this.pr < this.max - 1e-6 && this.sinceDown >= this.upWait && this.goodWins * this.opts.windowMs >= Math.min(this.upWait, 4000)) {
        this.pr = +Math.min(this.max, this.pr + this.opts.upStep).toFixed(3); this.goodWins = 0; this.lastChange = "up";
        return true;
      }
    } else this.goodWins = 0;
    return false;
  }
}
