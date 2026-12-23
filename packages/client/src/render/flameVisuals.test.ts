import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@spellrune/shared';
import {
  FLAME_EMBER_COUNT,
  FLAME_MAX_ALPHA,
  FLAME_MAX_SCALE,
  FLAME_MAX_WOBBLE_RAD,
  FLAME_MIN_ALPHA,
  FLAME_MIN_SCALE,
  flameEmbers,
  flameFlicker,
  flamePlumeGeometry,
  projectileIdHash,
} from './flameVisuals.js';

function polygonArea(points: readonly Vec2[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    if (a === undefined || b === undefined) continue;
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

describe('flame flicker', () => {
  it('hashes projectile ids deterministically into [0, 1]', () => {
    const a = projectileIdHash('7');
    const b = projectileIdHash('7');
    const c = projectileIdHash('8');
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(1);
    expect(c).toBeGreaterThanOrEqual(0);
    expect(c).toBeLessThanOrEqual(1);
    expect(a).not.toBe(c);
  });

  it('produces deterministic bounded scale, alpha, and wobble from id + time', () => {
    const scales = new Set<number>();
    const alphas = new Set<number>();
    const wobbles = new Set<number>();
    for (let step = 0; step <= 120; step += 1) {
      const time = step / 60;
      const flicker = flameFlicker('projectile-42', time);
      expect(flicker).toEqual(flameFlicker('projectile-42', time));
      expect(flicker.scale).toBeGreaterThanOrEqual(FLAME_MIN_SCALE);
      expect(flicker.scale).toBeLessThanOrEqual(FLAME_MAX_SCALE);
      expect(flicker.alpha).toBeGreaterThanOrEqual(FLAME_MIN_ALPHA);
      expect(flicker.alpha).toBeLessThanOrEqual(FLAME_MAX_ALPHA);
      expect(flicker.wobble).toBeGreaterThanOrEqual(-FLAME_MAX_WOBBLE_RAD);
      expect(flicker.wobble).toBeLessThanOrEqual(FLAME_MAX_WOBBLE_RAD);
      expect(Number.isFinite(flicker.scale)).toBe(true);
      expect(Number.isFinite(flicker.alpha)).toBe(true);
      expect(Number.isFinite(flicker.wobble)).toBe(true);
      scales.add(flicker.scale);
      alphas.add(flicker.alpha);
      wobbles.add(flicker.wobble);
    }
    expect(scales.size).toBeGreaterThan(10);
    expect(alphas.size).toBeGreaterThan(10);
    expect(wobbles.size).toBeGreaterThan(10);
    const phaseA = flameFlicker('a', 0.25);
    const phaseB = flameFlicker('b', 0.25);
    expect(
      phaseA.scale !== phaseB.scale ||
        phaseA.alpha !== phaseB.alpha ||
        phaseA.wobble !== phaseB.wobble,
    ).toBe(true);
  });

  it('stays bounded and finite for invalid simulation time', () => {
    for (const time of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const flicker = flameFlicker('7', time);
      expect(Number.isFinite(flicker.scale)).toBe(true);
      expect(Number.isFinite(flicker.alpha)).toBe(true);
      expect(Number.isFinite(flicker.wobble)).toBe(true);
      expect(flicker.scale).toBeGreaterThanOrEqual(FLAME_MIN_SCALE);
      expect(flicker.scale).toBeLessThanOrEqual(FLAME_MAX_SCALE);
      expect(flicker.alpha).toBeGreaterThanOrEqual(FLAME_MIN_ALPHA);
      expect(flicker.alpha).toBeLessThanOrEqual(FLAME_MAX_ALPHA);
      expect(Math.abs(flicker.wobble)).toBeLessThanOrEqual(
        FLAME_MAX_WOBBLE_RAD,
      );
    }
  });
});

describe('flame plume geometry', () => {
  it('builds a finite tapering plume with an inner core and tail nozzle', () => {
    const radius = 36.4;
    const geometry = flamePlumeGeometry(radius);
    expect(geometry).toEqual(flamePlumeGeometry(radius));

    expect(geometry.outerPoints.length).toBeGreaterThan(6);
    expect(geometry.innerPoints.length).toBeGreaterThan(4);
    expect(geometry.outerPolygon).toHaveLength(geometry.outerPoints.length * 2);
    expect(geometry.innerPolygon).toHaveLength(geometry.innerPoints.length * 2);
    for (const value of [
      ...geometry.outerPolygon,
      ...geometry.innerPolygon,
      geometry.nozzleX,
      geometry.nozzleY,
      geometry.nozzleRadius,
      geometry.tailX,
      geometry.tipX,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }

    // Local +X is the flight direction: tail sits behind, tip ahead of origin.
    expect(geometry.tailX).toBeLessThan(0);
    expect(geometry.tipX).toBeGreaterThan(radius);
    expect(geometry.nozzleX).toBeLessThan(0);
    expect(geometry.nozzleRadius).toBeGreaterThan(0);
    expect(geometry.nozzleRadius).toBeLessThan(radius);

    // Outer cone tapers toward the ragged tip and is a valid simple outline.
    expect(Math.abs(polygonArea(geometry.outerPoints))).toBeGreaterThan(0);
    expect(Math.abs(polygonArea(geometry.innerPoints))).toBeGreaterThan(0);
    const outerXs = geometry.outerPoints.map((point) => point.x);
    expect(Math.min(...outerXs)).toBeGreaterThanOrEqual(-radius);
    expect(Math.max(...outerXs)).toBeLessThanOrEqual(radius * 2.1);
    // Tail base is wider than the points near the tip.
    const baseTop = geometry.outerPoints.find((point) => point.x === geometry.tailX);
    expect(baseTop).toBeDefined();
    if (baseTop !== undefined) {
      expect(Math.abs(baseTop.y)).toBeGreaterThan(radius * 0.4);
    }
    // Inner core stays inside the outer horizontal extent.
    const innerXs = geometry.innerPoints.map((point) => point.x);
    expect(Math.max(...innerXs)).toBeLessThan(geometry.tipX);
    expect(Math.min(...innerXs)).toBeGreaterThanOrEqual(-radius);
  });

  it('stays finite for invalid radii and scales linearly with radius', () => {
    const base = flamePlumeGeometry(20);
    const doubled = flamePlumeGeometry(40);
    expect(doubled.nozzleRadius).toBeCloseTo(base.nozzleRadius * 2, 6);
    expect(doubled.tipX).toBeCloseTo(base.tipX * 2, 6);
    expect(doubled.outerPoints).toHaveLength(base.outerPoints.length);

    for (const radius of [
      0,
      -5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      const geometry = flamePlumeGeometry(radius);
      for (const point of [
        ...geometry.outerPoints,
        ...geometry.innerPoints,
      ]) {
        expect(Number.isFinite(point.x)).toBe(true);
        expect(Number.isFinite(point.y)).toBe(true);
      }
      expect(Number.isFinite(geometry.nozzleRadius)).toBe(true);
      expect(geometry.nozzleRadius).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('flame embers', () => {
  it('places a fixed deterministic ember trail behind the projectile', () => {
    const embers = flameEmbers('42', 36.4);
    expect(embers).toHaveLength(FLAME_EMBER_COUNT);
    expect(flameEmbers('42', 36.4)).toEqual(embers);
    expect(flameEmbers('43', 36.4)).not.toEqual(embers);

    for (const ember of embers) {
      expect(Number.isFinite(ember.offsetX)).toBe(true);
      expect(Number.isFinite(ember.offsetY)).toBe(true);
      expect(Number.isFinite(ember.scale)).toBe(true);
      expect(Number.isFinite(ember.alpha)).toBe(true);
      expect(ember.offsetX).toBeLessThan(0);
      expect(Math.abs(ember.offsetX)).toBeLessThanOrEqual(36.4 * 3);
      expect(Math.abs(ember.offsetY)).toBeLessThanOrEqual(36.4 * 0.75);
      expect(ember.scale).toBeGreaterThan(0);
      expect(ember.scale).toBeLessThan(10);
      expect(ember.alpha).toBeGreaterThanOrEqual(0.25);
      expect(ember.alpha).toBeLessThanOrEqual(0.9);
    }
    const offsets = embers.map((ember) => ember.offsetX);
    expect(new Set(offsets).size).toBe(FLAME_EMBER_COUNT);
  });

  it('handles zero and non-finite radii without producing NaN', () => {
    for (const radius of [
      0,
      -10,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      for (const projectileId of ['7', '']) {
        const embers = flameEmbers(projectileId, radius);
        expect(embers).toHaveLength(FLAME_EMBER_COUNT);
        for (const ember of embers) {
          for (const value of [
            ember.offsetX,
            ember.offsetY,
            ember.scale,
            ember.alpha,
          ]) {
            expect(Number.isFinite(value)).toBe(true);
          }
          expect(ember.offsetX).toBeLessThanOrEqual(0);
          expect(ember.scale).toBeGreaterThan(0);
        }
      }
    }
  });
});
