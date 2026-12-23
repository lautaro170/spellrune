import { describe, expect, it } from 'vitest';
import { COMBAT } from '@spellrune/shared';
import {
  STOMP_DUST_PUFF_COUNT,
  STOMP_PULSE_LIFETIME_SEC,
  STOMP_PULSE_START_SCALE,
  STOMP_SHAKE_MAX_AMPLITUDE,
  STOMP_SHAKE_PROXIMITY_FACTOR,
  stompCameraShake,
  stompDustPuffs,
  stompPulseShakeAmplitude,
  stompPulseVisual,
  stompShakeOffset,
} from './stompVisuals.js';

describe('stompPulseVisual', () => {
  const startedAt = 2.0;
  const expiresAt = startedAt + STOMP_PULSE_LIFETIME_SEC;

  it('expands from 25% to full radius while fading over the pulse lifetime', () => {
    expect(STOMP_PULSE_LIFETIME_SEC).toBe(COMBAT.stompPulseVisualSec);
    expect(STOMP_PULSE_LIFETIME_SEC).toBe(0.35);

    const start = stompPulseVisual(startedAt, expiresAt, startedAt);
    const mid = stompPulseVisual(startedAt, expiresAt, 2.175);
    const late = stompPulseVisual(startedAt, expiresAt, 2.34);

    expect(start.visible).toBe(true);
    expect(start.progress).toBeCloseTo(0, 9);
    expect(start.scale).toBeCloseTo(STOMP_PULSE_START_SCALE, 9);
    expect(start.scale).toBeCloseTo(0.25, 9);
    expect(mid.progress).toBeCloseTo(0.5, 6);
    expect(start.alpha).toBeGreaterThan(mid.alpha);
    expect(mid.alpha).toBeGreaterThan(late.alpha);
    expect(start.scale).toBeLessThan(mid.scale);
    expect(mid.scale).toBeLessThan(late.scale);
    expect(late.scale).toBeLessThan(1);
    expect(late.alpha).toBeGreaterThan(0);
  });

  it('grows monotonically, never exceeds radius scale 1, and hides at expiry', () => {
    let previousScale = 0;
    let previousAlpha = Number.POSITIVE_INFINITY;
    for (let step = 0; step <= 20; step += 1) {
      const now = startedAt + ((expiresAt - startedAt) * step) / 20;
      const visual = stompPulseVisual(startedAt, expiresAt, now);
      if (!visual.visible) {
        expect(step).toBe(20);
        continue;
      }
      expect(visual.scale).toBeGreaterThanOrEqual(previousScale);
      expect(visual.scale).toBeLessThanOrEqual(1);
      expect(visual.alpha).toBeLessThanOrEqual(previousAlpha);
      previousScale = visual.scale;
      previousAlpha = visual.alpha;
    }
    expect(previousScale).toBeGreaterThan(STOMP_PULSE_START_SCALE);
    expect(stompPulseVisual(startedAt, expiresAt, expiresAt).visible).toBe(
      false,
    );
    expect(stompPulseVisual(startedAt, expiresAt, expiresAt + 0.5)).toEqual({
      visible: false,
      progress: 1,
      scale: 1,
      alpha: 0,
    });
  });

  it('guards invalid ranges and non-finite times', () => {
    expect(stompPulseVisual(1.0, 1.0, 1.2).visible).toBe(false);
    expect(stompPulseVisual(1.0, 0.5, 1.0).visible).toBe(false);
    expect(stompPulseVisual(Number.NaN, 1.5, 1.2).visible).toBe(false);
    expect(stompPulseVisual(1.0, 1.5, Number.POSITIVE_INFINITY).visible).toBe(
      false,
    );
    const early = stompPulseVisual(1.0, 1.35, 0.9);
    expect(early.visible).toBe(true);
    expect(early.progress).toBe(0);
    expect(early.scale).toBeCloseTo(STOMP_PULSE_START_SCALE, 9);
  });
});

describe('stompDustPuffs', () => {
  it('produces a fixed deterministic radial set of finite puffs', () => {
    const radius = 300;
    const puffs = stompDustPuffs(radius);
    expect(puffs).toHaveLength(STOMP_DUST_PUFF_COUNT);
    expect(stompDustPuffs(radius)).toEqual(puffs);

    for (const puff of puffs) {
      expect(Number.isFinite(puff.angle)).toBe(true);
      expect(Number.isFinite(puff.distance)).toBe(true);
      expect(Number.isFinite(puff.scale)).toBe(true);
      expect(Number.isFinite(puff.alpha)).toBe(true);
      expect(puff.distance).toBeGreaterThanOrEqual(0);
      expect(puff.distance).toBeLessThanOrEqual(radius);
      expect(puff.scale).toBeGreaterThan(0);
      expect(puff.alpha).toBeGreaterThan(0);
      expect(puff.alpha).toBeLessThanOrEqual(1);
    }
    const angles = puffs.map((puff) => puff.angle);
    expect(new Set(angles).size).toBe(STOMP_DUST_PUFF_COUNT);
  });

  it('scales dust distances with radius and guards invalid radii', () => {
    const base = stompDustPuffs(200);
    const doubled = stompDustPuffs(400);
    for (let index = 0; index < base.length; index += 1) {
      const a = base[index];
      const b = doubled[index];
      expect(a).toBeDefined();
      expect(b).toBeDefined();
      if (a === undefined || b === undefined) continue;
      expect(b.distance).toBeCloseTo(a.distance * 2, 6);
      expect(b.scale).toBeCloseTo(a.scale * 2, 6);
    }
    for (const radius of [
      0,
      -5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      const puffs = stompDustPuffs(radius);
      expect(puffs).toHaveLength(STOMP_DUST_PUFF_COUNT);
      for (const puff of puffs) {
        for (const value of [
          puff.angle,
          puff.distance,
          puff.scale,
          puff.alpha,
        ]) {
          expect(Number.isFinite(value)).toBe(true);
        }
        expect(puff.scale).toBeGreaterThan(0);
      }
    }
  });
});

describe('stomp camera shake', () => {
  const pulse = {
    x: 0,
    y: 0,
    radius: 300,
    startedAt: 1.0,
    expiresAt: 1.35,
  };

  it('decays amplitude over the pulse lifetime and only shakes near the camera', () => {
    const start = stompPulseShakeAmplitude(pulse, 0, 0, 1.0);
    const mid = stompPulseShakeAmplitude(pulse, 0, 0, 1.175);
    const late = stompPulseShakeAmplitude(pulse, 0, 0, 1.3);
    expect(start).toBeCloseTo(STOMP_SHAKE_MAX_AMPLITUDE, 9);
    expect(start).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(late);
    expect(late).toBeGreaterThan(0);
    expect(stompPulseShakeAmplitude(pulse, 0, 0, 1.35)).toBe(0);
    expect(stompPulseShakeAmplitude(pulse, 0, 0, 2.0)).toBe(0);

    const threshold = pulse.radius * STOMP_SHAKE_PROXIMITY_FACTOR;
    expect(
      stompPulseShakeAmplitude(pulse, threshold, 0, 1.0),
    ).toBeGreaterThan(0);
    expect(stompPulseShakeAmplitude(pulse, threshold + 1, 0, 1.0)).toBe(0);
  });

  it('returns zero for no pulses or non-finite input', () => {
    const camera = { x: 0, y: 0 };
    expect(stompCameraShake([], camera, 1.1)).toEqual({
      amplitude: 0,
      x: 0,
      y: 0,
    });
    expect(stompCameraShake([pulse], { x: Number.NaN, y: 0 }, 1.1)).toEqual({
      amplitude: 0,
      x: 0,
      y: 0,
    });
    expect(stompCameraShake([pulse], camera, Number.POSITIVE_INFINITY)).toEqual(
      { amplitude: 0, x: 0, y: 0 },
    );
    expect(
      stompPulseShakeAmplitude({ ...pulse, radius: 0 }, 0, 0, 1.0),
    ).toBe(0);
    expect(
      stompPulseShakeAmplitude({ ...pulse, x: Number.NaN }, 0, 0, 1.0),
    ).toBe(0);
    expect(stompShakeOffset(Number.NaN, 1.0)).toEqual({ x: 0, y: 0 });
    expect(stompShakeOffset(5, Number.NaN)).toEqual({ x: 0, y: 0 });
    expect(stompShakeOffset(0, 1.0)).toEqual({ x: 0, y: 0 });
  });

  it('produces deterministic finite bounded offsets without mutating the camera', () => {
    const camera = { x: 10, y: -20 };
    const snapshot = { ...camera };
    const first = stompCameraShake([pulse], camera, 1.05);
    const second = stompCameraShake([pulse], camera, 1.05);
    expect(second).toEqual(first);
    expect(camera).toEqual(snapshot);
    expect(first.amplitude).toBeGreaterThan(0);
    expect(Number.isFinite(first.x)).toBe(true);
    expect(Number.isFinite(first.y)).toBe(true);
    expect(Math.abs(first.x)).toBeLessThanOrEqual(first.amplitude);
    expect(Math.abs(first.y)).toBeLessThanOrEqual(first.amplitude);
    expect(first.amplitude).toBeLessThanOrEqual(STOMP_SHAKE_MAX_AMPLITUDE);

    const huge = stompShakeOffset(1_000_000, 1.05);
    expect(Number.isFinite(huge.x)).toBe(true);
    expect(Number.isFinite(huge.y)).toBe(true);
    expect(Math.abs(huge.x)).toBeLessThanOrEqual(STOMP_SHAKE_MAX_AMPLITUDE);
    expect(Math.abs(huge.y)).toBeLessThanOrEqual(STOMP_SHAKE_MAX_AMPLITUDE);
  });

  it('uses the strongest near pulse so stacked casts stay bounded', () => {
    const farPulse = { ...pulse, x: 5000, y: 5000 };
    const nearPulse = { ...pulse, x: 40, y: 0 };
    const shake = stompCameraShake([farPulse, nearPulse], { x: 0, y: 0 }, 1.0);
    const alone = stompCameraShake([nearPulse], { x: 0, y: 0 }, 1.0);
    expect(shake).toEqual(alone);
    expect(shake.amplitude).toBeLessThanOrEqual(STOMP_SHAKE_MAX_AMPLITUDE);
  });
});
