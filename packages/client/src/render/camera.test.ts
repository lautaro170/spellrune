import { WORLD } from '@spellrune/shared';
import { describe, expect, it } from 'vitest';
import { cameraWorldScale } from './camera.js';

const BASE_WIDTH = WORLD.designViewportWidth;
const BASE_HEIGHT = WORLD.designViewportHeight;

describe('cameraWorldScale', () => {
  it('keeps base gameplay unchanged at visionMultiplier 1', () => {
    expect(cameraWorldScale(BASE_WIDTH, BASE_HEIGHT, 1)).toBeCloseTo(1, 9);
  });

  it('zooms out with Hawk Eye 1.25 to a 2000x1125 world view', () => {
    // 1600 / (1600 * 1.25) = 900 / (900 * 1.25) = 0.8
    const hawkEyeScale = cameraWorldScale(BASE_WIDTH, BASE_HEIGHT, 1.25);
    expect(hawkEyeScale).toBeCloseTo(0.8, 9);
    expect(hawkEyeScale).toBeCloseTo(
      cameraWorldScale(BASE_WIDTH, BASE_HEIGHT, 1) * 0.8,
      9,
    );
  });

  it('scales a larger canvas by the same vision multiplier', () => {
    // min(3200 / 2000, 1800 / 1125) = 1.6
    expect(cameraWorldScale(3200, 1800, 1.25)).toBeCloseTo(1.6, 9);
  });

  it('respects the limiting axis on wide/short and tall/narrow windows', () => {
    // Wide/short: 900 / 900 = 1 limits the base scale.
    expect(cameraWorldScale(3200, 900, 1)).toBeCloseTo(1, 9);
    // With Hawk Eye: min(3200 / 2000 = 1.6, 900 / 1125 = 0.8) = 0.8.
    expect(cameraWorldScale(3200, 900, 1.25)).toBeCloseTo(0.8, 9);
    // Tall/narrow: 1600 / 1600 = 1 limits the base scale.
    expect(cameraWorldScale(1600, 1800, 1)).toBeCloseTo(1, 9);
    // With Hawk Eye: min(1600 / 2000 = 0.8, 1800 / 1125 = 1.6) = 0.8.
    expect(cameraWorldScale(1600, 1800, 1.25)).toBeCloseTo(0.8, 9);
  });

  it('falls back to multiplier 1 for invalid or non-positive multipliers', () => {
    const base = cameraWorldScale(BASE_WIDTH, BASE_HEIGHT, 1);
    for (const invalid of [0, -1, -1.25, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(cameraWorldScale(BASE_WIDTH, BASE_HEIGHT, invalid)).toBeCloseTo(base, 9);
    }
    const missing = cameraWorldScale as unknown as (
      screenWidth: number,
      screenHeight: number,
      visionMultiplier?: number,
    ) => number;
    expect(missing(BASE_WIDTH, BASE_HEIGHT)).toBeCloseTo(base, 9);
    expect(missing(BASE_WIDTH, BASE_HEIGHT, undefined)).toBeCloseTo(base, 9);
  });
});
