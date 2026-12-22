import { describe, expect, it } from 'vitest';
import {
  projectileGeometry,
  projectileRotation,
  velocityAngle,
} from './projectileShapes.js';

describe('projectileGeometry', () => {
  it('renders Flame Wave and Star Dust as crescents and other spells as circles', () => {
    expect(projectileGeometry('flame-wave', 28).kind).toBe('wave');
    expect(projectileGeometry('star-dust', 8).kind).toBe('shard');
    for (const spellId of ['arcane-bolt', 'cinder-bomb', 'unknown-spell']) {
      const geometry = projectileGeometry(spellId, 12);
      expect(geometry.kind).toBe('circle');
      expect(geometry.radius).toBe(12);
      expect(geometry.points).toHaveLength(0);
      expect(geometry.polygon).toHaveLength(0);
    }
  });

  it('builds a forward-facing crescent with a wider Flame Wave than Star Dust shards', () => {
    const flameWave = projectileGeometry('flame-wave', 28);
    const starDust = projectileGeometry('star-dust', 8);

    for (const geometry of [flameWave, starDust]) {
      expect(geometry.points.length).toBeGreaterThan(0);
      expect(geometry.polygon).toHaveLength(geometry.points.length * 2);
      const xs = geometry.points.map((point) => point.x);
      const ys = geometry.points.map((point) => point.y);
      // Nose points along +X (all vertices in front of the center) and the
      // crescent is symmetric about the flight axis.
      expect(Math.min(...xs)).toBeGreaterThan(0);
      expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(0, 6);
    }

    const widthOf = (points: readonly { x: number; y: number }[]): number =>
      Math.max(...points.map((point) => point.x)) -
      Math.min(...points.map((point) => point.x));
    const heightOf = (points: readonly { x: number; y: number }[]): number =>
      Math.max(...points.map((point) => point.y)) -
      Math.min(...points.map((point) => point.y));

    expect(widthOf(flameWave.points)).toBeGreaterThan(widthOf(starDust.points));
    expect(heightOf(flameWave.points)).toBeGreaterThan(heightOf(starDust.points));
    // Outer arc stays on the projectile radius for Flame Wave.
    expect(Math.max(...flameWave.points.map((point) => point.x))).toBeCloseTo(28, 6);
  });

  it('scales crescent geometry with the projectile radius and guards invalid radii', () => {
    const single = projectileGeometry('flame-wave', 10);
    const doubled = projectileGeometry('flame-wave', 20);
    expect(Math.max(...doubled.points.map((point) => point.x))).toBeCloseTo(
      Math.max(...single.points.map((point) => point.x)) * 2,
      6,
    );
    expect(projectileGeometry('flame-wave', -5).radius).toBe(0);
    expect(projectileGeometry('flame-wave', Number.NaN).radius).toBe(0);
  });
});

describe('projectileRotation', () => {
  it('rotates crescents by their flight angle', () => {
    expect(projectileRotation('wave', Math.PI / 2)).toBeCloseTo(Math.PI / 2, 9);
    expect(projectileRotation('shard', -Math.PI / 4)).toBeCloseTo(-Math.PI / 4, 9);
  });

  it('keeps circles unrotated and falls back to 0 for invalid angles', () => {
    expect(projectileRotation('circle', Math.PI / 2)).toBe(0);
    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(projectileRotation('wave', invalid)).toBe(0);
      expect(projectileRotation('shard', invalid)).toBe(0);
    }
  });
});

describe('velocityAngle', () => {
  it('derives the flight angle from velocity components', () => {
    expect(velocityAngle(10, 0)).toBeCloseTo(0, 9);
    expect(velocityAngle(0, 10)).toBeCloseTo(Math.PI / 2, 9);
    expect(velocityAngle(-10, 0)).toBeCloseTo(Math.PI, 9);
    expect(velocityAngle(1, -1)).toBeCloseTo(-Math.PI / 4, 9);
  });

  it('falls back to 0 for zero or non-finite velocity vectors', () => {
    expect(velocityAngle(0, 0)).toBe(0);
    expect(velocityAngle(Number.NaN, 1)).toBe(0);
    expect(velocityAngle(1, Number.POSITIVE_INFINITY)).toBe(0);
  });
});
