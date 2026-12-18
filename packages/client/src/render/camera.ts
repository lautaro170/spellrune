import { WORLD } from '@spellrune/shared';

/**
 * World-to-screen scale for the local camera. Hawk Eye's visionMultiplier
 * widens the visible world rectangle, so the scale shrinks by the same factor.
 * Invalid or non-positive multipliers fall back to the base view (1).
 */
export function cameraWorldScale(
  screenWidth: number,
  screenHeight: number,
  visionMultiplier = 1,
): number {
  const multiplier =
    Number.isFinite(visionMultiplier) && visionMultiplier > 0
      ? visionMultiplier
      : 1;
  return Math.min(
    screenWidth / (WORLD.designViewportWidth * multiplier),
    screenHeight / (WORLD.designViewportHeight * multiplier),
  );
}
