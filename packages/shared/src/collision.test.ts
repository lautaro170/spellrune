import { describe, expect, it } from 'vitest';
import {
  circleIntersectsConvex,
  makeObbVertices,
  makeRegularPolygon,
  offsetConvexOutward,
  pointInConvex,
  polygonSignedArea,
  resolveCircleConvex,
  resolveCircleInsideConvex,
  segmentConvexFirstHit,
  segmentExitConvex,
  vec,
  ZERO,
  type Vec2,
} from './geometry.js';

const WALL: readonly Vec2[] = [
  vec(500, -60),
  vec(520, -60),
  vec(520, 60),
  vec(500, 60),
];

function expectPointClose(actual: Vec2, expected: Vec2, tolerance = 1e-6): void {
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(tolerance);
}

describe('convex polygon helpers', () => {
  it('builds CCW OBBs and regular polygons', () => {
    expect(polygonSignedArea(makeObbVertices(vec(0, 0), 10, 5, 0))).toBeCloseTo(200);
    expect(polygonSignedArea(makeRegularPolygon(vec(0, 0), 10, 6))).toBeGreaterThan(0);
  });

  it('tests point containment including the boundary', () => {
    const square = makeObbVertices(vec(0, 0), 50, 50, 0);
    expect(pointInConvex(vec(0, 0), square)).toBe(true);
    expect(pointInConvex(vec(50, 20), square)).toBe(true);
    expect(pointInConvex(vec(51, 0), square)).toBe(false);
  });
});

describe('swept segment vs convex polygon', () => {
  it('reports entry point and outward normal for a fast segment', () => {
    const hit = segmentConvexFirstHit(vec(0, 0), vec(1000, 0), WALL);
    expect(hit).not.toBeNull();
    if (hit !== null) {
      expect(hit.t).toBeCloseTo(0.5);
      expectPointClose(hit.point, vec(500, 0));
      expectPointClose(hit.normal, vec(-1, 0));
    }
  });

  it('reports the opposite face when travelling backwards', () => {
    const hit = segmentConvexFirstHit(vec(1000, 0), vec(0, 0), WALL);
    expect(hit).not.toBeNull();
    if (hit !== null) {
      expect(hit.t).toBeCloseTo(0.48);
      expectPointClose(hit.point, vec(520, 0));
      expectPointClose(hit.normal, vec(1, 0));
    }
  });

  it('misses when the segment passes outside the polygon', () => {
    expect(segmentConvexFirstHit(vec(0, 100), vec(1000, 100), WALL)).toBeNull();
    expect(segmentConvexFirstHit(vec(0, 0), vec(499, 0), WALL)).toBeNull();
  });

  it('handles a segment starting inside without dividing by zero', () => {
    const hit = segmentConvexFirstHit(vec(510, 0), vec(600, 0), WALL);
    expect(hit).not.toBeNull();
    if (hit !== null) {
      expect(hit.t).toBe(0);
      expect(hit.normal).toEqual(ZERO);
    }
  });

  it('is orientation independent because helpers ensure CCW', () => {
    const clockwise = [...WALL].reverse();
    expect(segmentConvexFirstHit(vec(0, 0), vec(1000, 0), clockwise)).toBeNull();
    expect(
      segmentConvexFirstHit(vec(0, 0), vec(1000, 0), [...clockwise].reverse()),
    ).not.toBeNull();
  });
});

describe('circle vs convex polygon', () => {
  it('detects intersections and ignores separated circles', () => {
    expect(circleIntersectsConvex(vec(490, 0), 10, WALL)).toBe(true);
    expect(circleIntersectsConvex(vec(480, 0), 10, WALL)).toBe(false);
  });

  it('pushes an outside circle clear of the closest face', () => {
    const result = resolveCircleConvex(vec(495, 0), 10, WALL);
    expect(result.collided).toBe(true);
    expect(result.position.x).toBeLessThanOrEqual(490 + 1e-3);
    expect(circleIntersectsConvex(result.position, 10, WALL)).toBe(false);
  });

  it('pushes a circle whose center is inside out by the shortest path', () => {
    const center = vec(505, 0);
    const result = resolveCircleConvex(center, 6, WALL);
    expect(result.collided).toBe(true);
    expect(circleIntersectsConvex(result.position, 6, WALL)).toBe(false);
  });

  it('inflates convex polygons outward for circle-swept wall queries', () => {
    const square = makeObbVertices(vec(0, 0), 12, 100, 0);
    const inflated = offsetConvexOutward(square, 10);
    expect(Math.min(...inflated.map((point) => point.x))).toBeCloseTo(-22);
    expect(Math.max(...inflated.map((point) => point.x))).toBeCloseTo(22);
    expect(Math.min(...inflated.map((point) => point.y))).toBeCloseTo(-110);
    expect(Math.max(...inflated.map((point) => point.y))).toBeCloseTo(110);
    expect(segmentConvexFirstHit(vec(-100, 0), vec(100, 0), inflated)?.point.x).toBeCloseTo(-22);
  });

  it('finds boundary exit with a radius margin from inside the triangle', () => {
    const triangle = [vec(0, -500), vec(433, 250), vec(-433, 250)];
    const hit = segmentExitConvex(vec(0, 0), vec(0, 1000), triangle, 20);
    expect(hit).not.toBeNull();
    if (hit !== null) {
      expect(hit.point.y).toBeCloseTo(250 - 20, 4);
      expect(hit.normal.y).toBeCloseTo(1, 4);
    }
    expect(segmentExitConvex(vec(0, 0), vec(0, -100), triangle, 20)).toBeNull();
  });

  it('keeps circles inside a triangular boundary with the radius margin', () => {
    const triangle = [vec(0, -500), vec(433, 250), vec(-433, 250)];
    const resolved = resolveCircleInsideConvex(vec(0, 0), 20, triangle);
    expect(resolved.collided).toBe(false);

    const outside = resolveCircleInsideConvex(vec(0, -495), 20, triangle);
    expect(outside.collided).toBe(true);
    const recheck = resolveCircleInsideConvex(outside.position, 20, triangle);
    expect(recheck.collided).toBe(false);
  });
});
