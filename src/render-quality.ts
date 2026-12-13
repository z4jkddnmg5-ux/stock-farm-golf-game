// Per-device render budget: one place that decides shadow resolution / frustum, turf blade density, bloom and MSAA,
// so desktop gets ultra-dense blades + 4096 shadows + full-res GTAO + SMAA and phones stay smooth.
export interface RenderQuality {
  mobile: boolean;
  /** sun shadow map size (px) */
  shadowSize: number;
  /** half-extent (m) of the tight sun shadow frustum centred on the golfer / ball */
  shadowHalf: number;
  shadowRadius: number;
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
  /** SMAA edge pass after the grade (catches specular / alpha-to-coverage shimmer MSAA leaves behind) */
  smaa: boolean;
}
export function renderQuality(w: number, h: number): RenderQuality {
  const mobile = Math.min(w, h) < 600;
  return mobile
    ? { mobile, shadowSize: 1536, shadowHalf: 22, shadowRadius: 2, shadowBias: -0.00025, shadowNormalBias: 0.018, turfDensity: 0.6, patchCap: 10000, patchDensity: 0.7, patchRadius: 6, bloom: true, bloomScale: 0.25, samples: 4, ao: true, aoScale: 0.5, smaa: false }
    : { mobile, shadowSize: 4096, shadowHalf: 26, shadowRadius: 2.5, shadowBias: -0.00025, shadowNormalBias: 0.018, turfDensity: 1, patchCap: 24000, patchDensity: 1, patchRadius: 8, bloom: true, bloomScale: 0.5, samples: 4, ao: true, aoScale: 1, smaa: true };
}
