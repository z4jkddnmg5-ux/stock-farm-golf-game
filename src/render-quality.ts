// Per-device render budget: one place that decides shadow resolution / frustum, turf blade density, bloom and MSAA,
// so desktop gets ultra-dense blades + 2048 shadows and phones stay smooth.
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
  bloom: boolean;
  /** bloom buffer scale relative to the drawing buffer */
  bloomScale: number;
  /** MSAA samples on the HDR scene target */
  samples: number;
}
export function renderQuality(w: number, h: number): RenderQuality {
  const mobile = Math.min(w, h) < 600;
  return mobile
    ? { mobile, shadowSize: 1536, shadowHalf: 22, shadowRadius: 2, shadowBias: -0.00025, shadowNormalBias: 0.018, turfDensity: 0.6, patchCap: 9000, patchDensity: 0.7, bloom: true, bloomScale: 0.25, samples: 4 }
    : { mobile, shadowSize: 2048, shadowHalf: 26, shadowRadius: 2.5, shadowBias: -0.00025, shadowNormalBias: 0.018, turfDensity: 1, patchCap: 20000, patchDensity: 1, bloom: true, bloomScale: 0.5, samples: 4 };
}
