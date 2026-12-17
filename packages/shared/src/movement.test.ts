import { describe, expect, it } from 'vitest';
import { vec, type Vec2 } from './geometry.js';
import {
  STARTER_MAP,
  isInsidePlayable,
  isOpenFloor,
  type ConvexCollider,
} from './mapData.js';
import { moveCircle } from './movement.js';
import { BASE_STATS } from './constants.js';

function wallCollider(
  id: string,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): ConvexCollider {
  const vertices: Vec2[] = [
    vec(minX, minY),
    vec(maxX, minY),
    vec(maxX, maxY),
    vec(minX, maxY),
  ];
  return {
    id,
    kind: 'pillar',
    vertices,
    bounds: { minX, minY, maxX, maxY },
  };
}

describe('moveCircle', () => {
  const radius = BASE_STATS.radius;
  const wall = wallCollider('test-wall', 500, 524, -100, 100);
  const map = { bounds: STARTER_MAP.bounds, colliders: [wall] };
  it('does not tunnel through a thin wall during a large dash delta', () => {
    const result = moveCircle(map, vec(0, 0), vec(1000, 0), radius);
    expect(result.hitWall).toBe(true);
    expect(result.position.x).toBeLessThanOrEqual(500 - radius + 1e-3);
    expect(isOpenFloor(STARTER_MAP, result.position, radius)).toBe(true);
    expect(
      isOpenFloor(STARTER_MAP, result.position, radius, [wall]),
    ).toBe(true);
  });

  it('slides along a wall instead of losing tangential movement', () => {
    const result = moveCircle(map, vec(480, 0), vec(60, 80), radius);
    expect(result.hitWall).toBe(true);
    expect(result.position.x).toBeLessThanOrEqual(500 - radius + 1e-3);
    expect(result.position.y).toBeGreaterThan(60);
  });

  it('respects dynamic colliders passed at call time', () => {
    const dynamicWall = wallCollider('runic-wall', 200, 224, -100, 100);
    const noDynamic = moveCircle(map, vec(0, 0), vec(300, 0), radius);
    expect(noDynamic.position.x).toBeGreaterThan(250);
    expect(noDynamic.hitWall).toBe(false);

    const withDynamic = moveCircle(map, vec(0, 0), vec(300, 0), radius, [
      dynamicWall,
    ]);
    expect(withDynamic.hitWall).toBe(true);
    expect(withDynamic.position.x).toBeLessThanOrEqual(200 - radius + 1e-3);
  });

  it('keeps a player inside the triangular arena boundary', () => {
    const insideStart = vec(0, 0);
    const result = moveCircle(
      { bounds: STARTER_MAP.bounds, colliders: [] },
      insideStart,
      vec(0, -20_000),
      radius,
    );
    expect(result.hitWall).toBe(true);
    expect(isInsidePlayable(STARTER_MAP, result.position, radius)).toBe(true);
  });
});
