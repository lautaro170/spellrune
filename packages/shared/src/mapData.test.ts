import { describe, expect, it } from 'vitest';
import { BASE_STATS } from './constants.js';
import {
  ARENA_CIRCUMRADIUS,
  ARENA_INRADIUS,
  ARENA_LINEAR_SCALE,
  MAP_TARGET_AREA,
  MAP_VIEWPORT_AREA,
  STARTER_MAP,
  arenaVertexAngle,
  findNearestOpenFloor,
  isOpenFloor,
  validateMap,
} from './mapData.js';
import {
  distance,
  fromAngle,
  polygonSignedArea,
} from './geometry.js';
import type { Vec2 } from './types.js';

const PREVIOUS_CIRCUMRADIUS = 5248;
const PREVIOUS_SIDE = Math.sqrt(3) * PREVIOUS_CIRCUMRADIUS;
const PREVIOUS_AREA = (Math.sqrt(3) / 4) * PREVIOUS_SIDE ** 2;

function centroid(vertices: readonly Vec2[]): Vec2 {
  const total = vertices.reduce(
    (sum, vertex) => ({ x: sum.x + vertex.x, y: sum.y + vertex.y }),
    { x: 0, y: 0 },
  );
  return { x: total.x / vertices.length, y: total.y / vertices.length };
}

describe('starter triangular map', () => {
  it('scales the triangle to 75% linear size and 56.25% area of the previous map', () => {
    expect(ARENA_LINEAR_SCALE).toBe(0.75);
    expect(ARENA_CIRCUMRADIUS).toBeCloseTo(PREVIOUS_CIRCUMRADIUS * 0.75, 6);
    expect(ARENA_CIRCUMRADIUS / PREVIOUS_CIRCUMRADIUS).toBeCloseTo(0.75, 10);
    expect(ARENA_INRADIUS).toBeCloseTo(ARENA_CIRCUMRADIUS / 2, 10);
    expect(ARENA_INRADIUS).toBeCloseTo(1968, 6);

    const bounds = STARTER_MAP.bounds;
    expect(bounds).toHaveLength(3);
    for (let index = 0; index < 3; index += 1) {
      const a = bounds[index];
      const b = bounds[(index + 1) % 3];
      expect(a).toBeDefined();
      expect(b).toBeDefined();
      if (a === undefined || b === undefined) continue;
      const side = distance(a, b);
      expect(side).toBeCloseTo(PREVIOUS_SIDE * 0.75, 4);
      expect(side).toBeCloseTo(6817.35, 2);
      expect(side / PREVIOUS_SIDE).toBeCloseTo(0.75, 8);
    }

    const triangleArea = Math.abs(polygonSignedArea(bounds));
    expect(triangleArea / PREVIOUS_AREA).toBeCloseTo(0.5625, 6);
    expect(MAP_TARGET_AREA).toBeCloseTo(
      MAP_VIEWPORT_AREA * 25 * 0.5625,
      6,
    );
    expect(MAP_TARGET_AREA / MAP_VIEWPORT_AREA).toBeCloseTo(14.0625, 8);
    const areaScreens = triangleArea / MAP_VIEWPORT_AREA;
    expect(areaScreens).toBeGreaterThan(13.9);
    expect(areaScreens).toBeLessThan(14.1);
  });

  it('scales sanctums, sanctum walls, and pillars proportionally with the arena', () => {
    expect(STARTER_MAP.sanctums).toHaveLength(3);
    STARTER_MAP.sanctums.forEach((sanctum, index) => {
      const radialDistance = Math.hypot(sanctum.center.x, sanctum.center.y);
      expect(radialDistance).toBeCloseTo(ARENA_CIRCUMRADIUS * 0.65, 6);
      expect(radialDistance).toBeCloseTo(2558.4, 6);
      expect(Math.atan2(sanctum.center.y, sanctum.center.x)).toBeCloseTo(
        arenaVertexAngle(index),
        6,
      );
      expect(sanctum.altar).toEqual(sanctum.center);
      expect(sanctum.radius).toBeCloseTo(195, 6);
    });

    const pillars = STARTER_MAP.colliders.filter(
      (collider) => collider.kind === 'pillar',
    );
    expect(pillars).toHaveLength(6);
    for (const pillar of pillars) {
      const center = centroid(pillar.vertices);
      expect(Math.hypot(center.x, center.y)).toBeCloseTo(315, 6);
      expect(pillar.vertices).toHaveLength(8);
      for (const vertex of pillar.vertices) {
        expect(distance(vertex, center)).toBeCloseTo(27, 6);
      }
    }

    const sanctumWalls = STARTER_MAP.colliders.filter(
      (collider) => collider.kind === 'sanctum-wall',
    );
    expect(sanctumWalls).toHaveLength(9);
    for (const wall of sanctumWalls) {
      const center = centroid(wall.vertices);
      const nearestSanctum = Math.min(
        ...STARTER_MAP.sanctums.map((sanctum) =>
          distance(center, sanctum.center),
        ),
      );
      expect(nearestSanctum).toBeCloseTo(142.5, 6);
      expect(wall.vertices).toHaveLength(4);
      const edgeLengths = wall.vertices.map((vertex, index) => {
        const next = wall.vertices[(index + 1) % wall.vertices.length];
        expect(next).toBeDefined();
        return next === undefined ? 0 : distance(vertex, next);
      });
      const longEdges = edgeLengths.filter((edge) => edge > 50);
      const shortEdges = edgeLengths.filter((edge) => edge <= 50);
      expect(longEdges).toHaveLength(2);
      expect(shortEdges).toHaveLength(2);
      for (const edge of longEdges) {
        expect(edge).toBeCloseTo(144, 6);
      }
      for (const edge of shortEdges) {
        expect(edge).toBeCloseTo(21, 6);
      }
    }
  });

  it('centers wisp camps on the triangle side-midpoint axes inside open floor', () => {
    expect(STARTER_MAP.camps).toHaveLength(3);
    STARTER_MAP.camps.forEach((camp, index) => {
      expect(camp.id).toBe(`wisp-camp-${index}`);
      const sideMidpointAngle = arenaVertexAngle(index) + Math.PI;
      const expectedCenter = fromAngle(
        sideMidpointAngle,
        ARENA_INRADIUS * 0.86,
      );
      expect(camp.center.x).toBeCloseTo(expectedCenter.x, 6);
      expect(camp.center.y).toBeCloseTo(expectedCenter.y, 6);
      expect(Math.hypot(camp.center.x, camp.center.y)).toBeCloseTo(1692.48, 6);
      expect(Math.hypot(camp.center.x, camp.center.y)).toBeLessThan(
        ARENA_INRADIUS,
      );
      expect(isOpenFloor(STARTER_MAP, camp.center, BASE_STATS.radius)).toBe(true);
      expect(camp.mobSpawns).toHaveLength(3);
      for (const spawn of camp.mobSpawns) {
        expect(distance(spawn, camp.center)).toBeCloseTo(31.5, 6);
        expect(isOpenFloor(STARTER_MAP, spawn, BASE_STATS.radius)).toBe(true);
      }
    });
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
