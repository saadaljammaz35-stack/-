/**
 * Continuous Exposure Analyzer.
 *
 * Computes the longest uninterrupted run of direct sun from the ORDERED sequence
 * of route pieces (never from the total). UNKNOWN pieces are never treated as a
 * confirmed shaded break: the conservative value counts them as sun; the lower
 * bound counts them as shade. Night pieces break a run.
 */
import type { ExposureState } from '@/types/domain';

export interface TimedPiece {
  state: ExposureState;
  durationSeconds: number;
}

export interface ContinuousExposure {
  /** Unknown counted as sun (reported value). */
  longestSeconds: number;
  /** Only confirmed direct sun. */
  longestLowerBoundSeconds: number;
  /** Index of the piece where the conservative longest run starts (or -1). */
  longestStartIndex: number;
}

export function analyzeContinuousExposure(pieces: readonly TimedPiece[]): ContinuousExposure {
  let upper = 0;
  let lower = 0;
  let bestUpper = 0;
  let bestLower = 0;
  let start = -1;
  let runStart = -1;
  pieces.forEach((p, i) => {
    if (p.state === 'DIRECT_SUN' || p.state === 'UNKNOWN') {
      if (upper === 0) runStart = i;
      upper += p.durationSeconds;
      if (upper > bestUpper) {
        bestUpper = upper;
        start = runStart;
      }
    } else upper = 0;
    if (p.state === 'DIRECT_SUN') {
      lower += p.durationSeconds;
      if (lower > bestLower) bestLower = lower;
    } else lower = 0;
  });
  return { longestSeconds: bestUpper, longestLowerBoundSeconds: bestLower, longestStartIndex: start };
}
