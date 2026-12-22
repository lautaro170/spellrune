import { describe, expect, it } from 'vitest';
import {
  BLAST_START_SCALE,
  CINDER_FIELD_LIFETIME_SEC,
  blastVisual,
  fieldVisual,
} from './cinderVisuals.js';

describe('fieldVisual', () => {
  it('fades over the field lifetime and hides at expiry', () => {
    const expiresAt = 2.0;
    const start = fieldVisual(expiresAt, 1.0);
    const half = fieldVisual(expiresAt, 1.5);
    const nearEnd = fieldVisual(expiresAt, 1.999);

    expect(start.visible).toBe(true);
    expect(start.progress).toBeCloseTo(0, 9);
    expect(half.visible).toBe(true);
    expect(half.progress).toBeCloseTo(0.5, 9);
    expect(start.alpha).toBeGreaterThan(half.alpha);
    expect(half.alpha).toBeGreaterThan(nearEnd.alpha);
    expect(nearEnd.alpha).toBeGreaterThan(0);
    expect(CINDER_FIELD_LIFETIME_SEC).toBe(1);

    expect(fieldVisual(expiresAt, 2.0)).toEqual({
      visible: false,
      progress: 1,
      alpha: 0,
    });
    expect(fieldVisual(expiresAt, 2.5)).toEqual({
      visible: false,
      progress: 1,
      alpha: 0,
    });
  });

  it('clamps time before spawn and guards non-finite or invalid lifetimes', () => {
    const early = fieldVisual(2.0, 0.5);
    expect(early.visible).toBe(true);
    expect(early.progress).toBe(0);
    expect(early.alpha).toBe(fieldVisual(2.0, 1.0).alpha);

    expect(fieldVisual(2.0, 1.5, 0).visible).toBe(false);
    expect(fieldVisual(2.0, 1.5, -1).visible).toBe(false);
    expect(fieldVisual(Number.NaN, 1.5).visible).toBe(false);
    expect(fieldVisual(2.0, Number.NaN).visible).toBe(false);
    expect(fieldVisual(2.0, 1.5, Number.POSITIVE_INFINITY).visible).toBe(false);
  });
});

describe('blastVisual', () => {
  const startedAt = 1.0;
  const expiresAt = 1.5;

  it('expands from 25% to near full radius while the ring and flash fade', () => {
    const start = blastVisual(startedAt, expiresAt, startedAt);
    const mid = blastVisual(startedAt, expiresAt, 1.25);
    const late = blastVisual(startedAt, expiresAt, 1.49);

    expect(start.visible).toBe(true);
    expect(start.progress).toBe(0);
    expect(start.scale).toBeCloseTo(BLAST_START_SCALE, 9);
    expect(mid.progress).toBeCloseTo(0.5, 9);

    expect(start.alpha).toBeGreaterThan(mid.alpha);
    expect(mid.alpha).toBeGreaterThan(late.alpha);
    expect(start.scale).toBeLessThan(mid.scale);
    expect(mid.scale).toBeLessThan(late.scale);
    expect(late.scale).toBeLessThan(1);
    expect(start.flashAlpha).toBeGreaterThan(mid.flashAlpha);
    expect(mid.flashAlpha).toBeLessThan(mid.alpha);
    expect(late.flashAlpha).toBeGreaterThan(0);
  });

  it('grows monotonically and never exceeds the full detonation radius', () => {
    let previousScale = 0;
    let previousAlpha = Number.POSITIVE_INFINITY;
    for (let step = 0; step <= 20; step += 1) {
      const now = startedAt + ((expiresAt - startedAt) * step) / 20;
      const visual = blastVisual(startedAt, expiresAt, now);
      if (!visual.visible) {
        // Only the exact expiry sample is hidden.
        expect(step).toBe(20);
        continue;
      }
      expect(visual.scale).toBeGreaterThanOrEqual(previousScale);
      expect(visual.scale).toBeLessThanOrEqual(1);
      expect(visual.alpha).toBeLessThanOrEqual(previousAlpha);
      previousScale = visual.scale;
      previousAlpha = visual.alpha;
    }
    expect(previousScale).toBeGreaterThan(BLAST_START_SCALE);
  });

  it('hides once elapsed and guards invalid ranges', () => {
    expect(blastVisual(startedAt, expiresAt, expiresAt).visible).toBe(false);
    expect(blastVisual(startedAt, expiresAt, 1.6)).toEqual({
      visible: false,
      progress: 1,
      scale: 1,
      alpha: 0,
      flashAlpha: 0,
    });
    expect(blastVisual(1.0, 1.0, 1.2).visible).toBe(false);
    expect(blastVisual(1.0, 0.5, 1.2).visible).toBe(false);
    expect(blastVisual(Number.NaN, 1.5, 1.2).visible).toBe(false);
    expect(blastVisual(1.0, 1.5, Number.POSITIVE_INFINITY).visible).toBe(false);
  });

  it('shows the blast at progress 0 when now precedes startedAt', () => {
    const early = blastVisual(startedAt, expiresAt, 0.9);
    expect(early.visible).toBe(true);
    expect(early.progress).toBe(0);
    expect(early.scale).toBeCloseTo(BLAST_START_SCALE, 9);
    expect(early.alpha).toBeGreaterThan(0);
  });
});
