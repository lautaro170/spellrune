import { describe, expect, it } from 'vitest';
import {
  add,
  angleOf,
  dot,
  fan,
  fromAngle,
  length,
  ring,
  segmentCircleFirstHit,
  vec,
  ZERO,
} from './geometry.js';

const EPSILON = 1e-9;

function expectClose(actual: number, expected: number, tolerance = 1e-9): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

describe('fan', () => {
  it('points a single projectile straight along aim', () => {
    const directions = fan(0.75, 1, 1.2);
    expect(directions).toHaveLength(1);
    const first = directions[0];
    expect(first).toBeDefined();
    if (first !== undefined) {
      expectClose(first.x, Math.cos(0.75));
      expectClose(first.y, Math.sin(0.75));
    }
  });

  it('is symmetric around aim for odd and even counts', () => {
    const aim = -0.4;
    for (const count of [2, 3, 4, 5]) {
      const directions = fan(aim, count, 1.1);
      expect(directions).toHaveLength(count);

      const sum = directions.reduce((acc, direction) => add(acc, direction), ZERO);
      const alongAim = dot(sum, fromAngle(aim));
      const perpendicular = dot(sum, fromAngle(aim + Math.PI / 2));
      expectClose(perpendicular, 0, 1e-9);
      expect(alongAim).toBeGreaterThan(0);

      if (count % 2 === 1) {
        const middle = directions[(count - 1) / 2];
        expect(middle).toBeDefined();
        if (middle !== undefined) {
          expectClose(angleOf(middle), aim, 1e-9);
        }
      }
    }
  });

  it('rejects invalid counts and negative spread', () => {
    expect(() => fan(0, 0, 1)).toThrow(RangeError);
    expect(() => fan(0, 2.5, 1)).toThrow(RangeError);
    expect(() => fan(0, 2, -0.1)).toThrow(RangeError);
  });
});

describe('ring', () => {
  it('creates evenly spaced unit vectors summing to zero', () => {
    for (const count of [3, 6, 7]) {
      const directions = ring(0.3, count);
      expect(directions).toHaveLength(count);
      const sum = directions.reduce((acc, direction) => add(acc, direction), ZERO);
      expect(length(sum)).toBeLessThan(EPSILON);
      for (const direction of directions) {
        expectClose(length(direction), 1);
        const expectedStep = (Math.PI * 2) / count;
        const index = directions.indexOf(direction);
        if (index > 0) {
          const previous = directions[index - 1];
          expect(previous).toBeDefined();
          if (previous !== undefined) {
            expectClose(dot(previous, direction), Math.cos(expectedStep), 1e-9);
          }
        }
      }
    }
  });

  it('places the first direction at aimAngle', () => {
    const directions = ring(1.2, 6);
    const first = directions[0];
    expect(first).toBeDefined();
    if (first !== undefined) {
      expectClose(angleOf(first), 1.2);
    }
  });
});

describe('segmentCircleFirstHit', () => {
  it('finds the entry point even for a long, fast sweep', () => {
    const hit = segmentCircleFirstHit(vec(0, 0), vec(1000, 0), vec(900, 0), 10);
    expect(hit).not.toBeNull();
    if (hit !== null) {
      expectClose(hit.t, 0.89);
      expectClose(hit.point.x, 890);
      expectClose(hit.point.y, 0);
    }
  });

  it('returns t = 0 when the segment starts inside the circle', () => {
    const hit = segmentCircleFirstHit(vec(5, 0), vec(50, 0), vec(0, 0), 10);
    expect(hit).not.toBeNull();
    if (hit !== null) {
      expect(hit.t).toBe(0);
      expect(hit.point).toEqual(vec(5, 0));
    }
  });

  it('returns null for a miss or a circle beyond the segment end', () => {
    expect(segmentCircleFirstHit(vec(0, 0), vec(100, 0), vec(50, 30), 10)).toBeNull();
    expect(segmentCircleFirstHit(vec(0, 0), vec(100, 0), vec(200, 0), 10)).toBeNull();
    expect(segmentCircleFirstHit(vec(0, 0), vec(0, 0), vec(0, 0), 10)).not.toBeNull();
  });
});
