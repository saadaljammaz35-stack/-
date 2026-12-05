/**
 * Engine parameters. Every value here is an engineering/simulation setting, NOT a
 * medical or regulatory recommendation. They are documented in docs/ENGINEERING.md.
 */

export const RIYADH_TIMEZONE = 'Asia/Riyadh';
/** Saudi Arabia observes no daylight saving time; Asia/Riyadh is UTC+03:00 all year. */
export const RIYADH_UTC_OFFSET = '+03:00';

/** Walking-speed presets (m/s). Simulation settings only — not medical advice. */
export const WALKING_SPEEDS_MPS = { slow: 0.7, normal: 1.2, fast: 1.5 } as const;
export const MIN_WALKING_SPEED_MPS = 0.3;
export const MAX_WALKING_SPEED_MPS = 2.5;
export const REFERENCE_WALKING_SPEED_MPS = 1.2;

/** Effective speed multiplier on stairs (assumption, adjustable). */
export const STEPS_SPEED_FACTOR = 0.6;

export const SHADOW = {
  /** Upper bound on any computed shadow length. Prevents Infinity near the horizon. */
  maxShadowLengthMeters: 1500,
  /** Below this apparent altitude the sun is treated as possibly terrain-blocked: UNKNOWN. */
  lowSunUnknownBelowDegrees: 3,
  /** Height range assumed for buildings whose height is unknown in the source data. */
  unknownBuildingHeightLowerMeters: 3,
  unknownBuildingHeightUpperMeters: 60,
  /** Height range assumed for canopies whose height is unknown. */
  unknownCanopyHeightLowerMeters: 2.5,
  unknownCanopyHeightUpperMeters: 12,
  /** Plausible height of unmapped obstacles beyond the dataset coverage (real data only). */
  outsideCoverageAssumedMaxHeightMeters: 60,
} as const;

export const EXPOSURE = {
  /** Spacing of evaluation samples along a route. */
  sampleSpacingMeters: 4,
  /** Sun position is cached in buckets of this size along a trip. */
  solarCacheBucketSeconds: 10,
} as const;

export const ROUTING = {
  /** Points farther than this from the pedestrian network are rejected. */
  maxSnapDistanceMeters: 75,
  yenK: 6,
  /** Sun-penalty multipliers used to generate shade-aware candidates. */
  shadeLambdas: [0.5, 1, 2, 4, 8],
  /** Closures are applied if active at any time within this horizon after departure. */
  closureHorizonSeconds: 2 * 3600,
  /** Edge exposure cache bucket for the time-dependent search. */
  edgeExposureBucketSeconds: 30,
  maxRestCandidates: 4,
  steepSlopePercent: 8,
} as const;

/** Default score weights per mode (dimensionless multipliers on seconds). */
export const SCORE_WEIGHTS = {
  shade: { directSun: 3, longestContinuousSun: 0.5, unknownExposure: 1.5 },
  adaptive: { directSun: 1.5, longestContinuousSun: 1, unknownExposure: 0.75 },
} as const;

export const DEFAULT_MAX_TIME_INCREASE_PCT = 20;

/** Assumed storey height used to estimate building height from `building:levels`. */
export const METERS_PER_LEVEL = 3;
