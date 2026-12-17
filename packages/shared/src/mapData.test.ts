import { describe, expect, it } from 'vitest';
import { BASE_STATS } from './constants.js';
import {
  ARENA_CIRCUMRADIUS,
  ARENA_INRADIUS,
  MAP_TARGET_AREA,
  MAP_VIEWPORT_AREA,
  STARTER_MAP,
  findNearestOpenFloor,
  isOpenFloor,
  validateMap,
} from './mapData.js';
import { polygonSignedArea } from './geometry.js';

describe('starter triangular map', () => {
  it('sizes the triangle from the 5x5 viewport area guide', () => {
    const triangleArea = Math.abs(polygonSignedArea(STARTER_MAP.bounds));
    const areaScreens = triangleArea / MAP_VIEWPORT_AREA;
    expect(MAP_TARGET_AREA).toBe(25 * MAP_VIEWPORT_AREA);
    expect(areaScreens).toBeGreaterThan(24);
    expect(areaScreens).toBeLessThan(26);
    expect(ARENA_INRADIUS).toBe(ARENA_CIRCUMRADIUS / 2);
  });

  it('contains three sanctums, three wisp camps, and nine spawn anchors', () => {
    expect(STARTER_MAP.bounds).toHaveLength(3);
    expect(STARTER_MAP.sanctums.map((sanctum) => sanctum.id)).toEqual([
      'sulfur',
      'mercury',
      'salt',
    ]);
    expect(STARTER_MAP.camps).toHaveLength(3);
    expect(STARTER_MAP.camps.every((camp) => camp.mobSpawns.length === 3)).toBe(true);
    expect(STARTER_MAP.spawnPoints).toHaveLength(9);
  });

  it('passes symmetry, placement, and reachability validation', () => {
    expect(validateMap(STARTER_MAP)).toEqual([]);
  }, 15_000);

  it('never returns a blocked point from findNearestOpenFloor', () => {
    const pillar = STARTER_MAP.colliders.find((collider) => collider.kind === 'pillar');
    expect(pillar).toBeDefined();
    if (pillar === undefined) return;

    const blockedTarget = {
      x: (pillar.bounds.minX + pillar.bounds.maxX) / 2,
      y: (pillar.bounds.minY + pillar.bounds.maxY) / 2,
    };
    expect(isOpenFloor(STARTER_MAP, blockedTarget, BASE_STATS.radius)).toBe(false);

    const open = findNearestOpenFloor(STARTER_MAP, blockedTarget, BASE_STATS.radius);
    expect(open).not.toBeNull();
    if (open !== null) {
      expect(isOpenFloor(STARTER_MAP, open, BASE_STATS.radius)).toBe(true);
    }
  });

  it('returns null when no open floor exists within the search distance', () => {
    const farOutside = { x: 100_000, y: 100_000 };
    expect(
      findNearestOpenFloor(STARTER_MAP, farOutside, BASE_STATS.radius, [], {
        maxDistance: 256,
        step: 32,
      }),
    ).toBeNull();
  });
});
