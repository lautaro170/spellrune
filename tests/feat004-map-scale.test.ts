import { describe, expect, it } from 'vitest';
import {
  ARENA_CIRCUMRADIUS,
  ARENA_INRADIUS,
  ARENA_LINEAR_SCALE,
  BASE_STATS,
  MAP_TARGET_AREA,
  MAP_VIEWPORT_AREA,
  STARTER_MAP,
  arenaVertexAngle,
  distance,
  dot,
  fromAngle,
  isOpenFloor,
  pointInConvex,
  polygonSignedArea,
  validateMap,
  type Vec2,
} from '@spellrune/shared';

// Expected values derived from the FEAT-004 owner ruling and docs/TUNING.md §2:
// previous triangle had R = 5248 u (rounded to 82 tiles); each linear dimension
// is multiplied by 0.75, so area becomes 0.5625 of the previous build.
const PREVIOUS_R = 5248;
const PREVIOUS_SIDE = Math.sqrt(3) * PREVIOUS_R;
const PREVIOUS_AREA = (Math.sqrt(3) / 4) * PREVIOUS_SIDE ** 2;
const SCALE = 0.75;

const EXPECTED_R = PREVIOUS_R * SCALE; // 3936
const EXPECTED_SIDE = PREVIOUS_SIDE * SCALE; // ≈6817.35
const EXPECTED_INRADIUS = EXPECTED_R / 2; // 1968
const EXPECTED_ALTITUDE = EXPECTED_R * 1.5; // 5904

const TAU = Math.PI * 2;

function must<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`missing ${label}`);
  }
  return value;
}

function centroid(vertices: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const vertex of vertices) {
    x += vertex.x;
    y += vertex.y;
  }
  return { x: x / vertices.length, y: y / vertices.length };
}

function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

function subtract(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

function length(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

function normalizeAngle(angle: number): number {
  let result = angle % TAU;
  if (result <= -Math.PI) result += TAU;
  if (result > Math.PI) result -= TAU;
  return result;
}

/** Perpendicular distance from the origin to the line through side a→b. */
function distanceOriginToLine(a: Vec2, b: Vec2): number {
  return Math.abs(cross(a, b)) / distance(a, b);
}

describe('FEAT-004 map scale (independent verification)', () => {
  it('binds the triangle to 0.75 linear scale and 0.5625 area of the previous map', () => {
    expect(ARENA_LINEAR_SCALE).toBeCloseTo(SCALE, 12);
    expect(ARENA_CIRCUMRADIUS).toBeCloseTo(EXPECTED_R, 6);
    expect(ARENA_CIRCUMRADIUS / PREVIOUS_R).toBeCloseTo(SCALE, 10);
    expect(ARENA_INRADIUS).toBeCloseTo(EXPECTED_INRADIUS, 6);

    const bounds = STARTER_MAP.bounds;
    expect(bounds).toHaveLength(3);

    const sides: number[] = [];
    const vertices: Vec2[] = [];
    for (let index = 0; index < 3; index += 1) {
      const a = must(bounds[index], `bound vertex ${index}`);
      const b = must(bounds[(index + 1) % 3], `bound vertex ${(index + 1) % 3}`);
      vertices.push(a);
      sides.push(distance(a, b));
      // Actual circumradius from the shared centroid (equilateral triangle
      // vertices are equidistant from the centroid at the origin).
      expect(length(a)).toBeCloseTo(EXPECTED_R, 6);
    }

    for (const side of sides) {
      expect(side).toBeCloseTo(EXPECTED_SIDE, 4);
      expect(side / PREVIOUS_SIDE).toBeCloseTo(SCALE, 8);
      expect(side).toBeCloseTo(6817.35, 2);
    }

    // Altitude = side * √3 / 2 = 1.5 R.
    const altitude = must(sides[0], 'side 0') * (Math.sqrt(3) / 2);
    expect(altitude).toBeCloseTo(EXPECTED_ALTITUDE, 4);
    expect(altitude).toBeCloseTo(5904, 4);

    // Inradius = distance from centroid (origin) to each side line = R / 2.
    for (let index = 0; index < 3; index += 1) {
      const a = must(vertices[index], `vertex ${index}`);
      const b = must(vertices[(index + 1) % 3], `vertex ${(index + 1) % 3}`);
      expect(distanceOriginToLine(a, b)).toBeCloseTo(EXPECTED_INRADIUS, 4);
    }

    const triangleArea = Math.abs(polygonSignedArea(bounds));
    expect(triangleArea / PREVIOUS_AREA).toBeCloseTo(SCALE ** 2, 8);
    expect(triangleArea / PREVIOUS_AREA).toBeCloseTo(0.5625, 8);
    expect(MAP_TARGET_AREA).toBeCloseTo(25 * MAP_VIEWPORT_AREA * 0.5625, 6);
    expect(MAP_TARGET_AREA).toBeCloseTo(20_250_000, 6);
    expect(MAP_TARGET_AREA / MAP_VIEWPORT_AREA).toBeCloseTo(14.0625, 8);
  });

  it('scales sanctums and sanctum wall colliders proportionally around the origin', () => {
    const expectedSanctumRadial = 0.65 * EXPECTED_R; // 2558.40
    const expectedSanctumRadius = 260 * SCALE; // 195
    const expectedWallRadius = 190 * SCALE; // 142.5
    const expectedHalfWidth = 96 * SCALE; // 72
    const expectedHalfThickness = 14 * SCALE; // 10.5

    expect(STARTER_MAP.sanctums).toHaveLength(3);
    STARTER_MAP.sanctums.forEach((sanctum, index) => {
      const expectedCenter = fromAngle(
        arenaVertexAngle(index),
        expectedSanctumRadial,
      );
      expect(sanctum.center.x).toBeCloseTo(expectedCenter.x, 6);
      expect(sanctum.center.y).toBeCloseTo(expectedCenter.y, 6);
      expect(length(sanctum.center)).toBeCloseTo(expectedSanctumRadial, 6);
      expect(length(sanctum.center)).toBeCloseTo(2558.4, 6);
      expect(
        normalizeAngle(
          Math.atan2(sanctum.center.y, sanctum.center.x) - arenaVertexAngle(index),
        ),
      ).toBeCloseTo(0, 6);
      expect(sanctum.altar).toEqual(sanctum.center);
      expect(sanctum.radius).toBeCloseTo(expectedSanctumRadius, 6);
      expect(sanctum.radius).toBeCloseTo(195, 6);
      expect(sanctum.entrances).toBe(3);
    });

    const sanctumWalls = STARTER_MAP.colliders.filter(
      (collider) => collider.kind === 'sanctum-wall',
    );
    expect(sanctumWalls).toHaveLength(9);

    STARTER_MAP.sanctums.forEach((sanctum, sanctumIndex) => {
      const wallsForSanctum = sanctumWalls.filter((wall) => {
        const center = centroid(wall.vertices);
        return distance(center, sanctum.center) < 300;
      });
      expect(wallsForSanctum).toHaveLength(3);

      const baseAngle = arenaVertexAngle(sanctumIndex);
      const radialAngles: number[] = [];
      for (const wall of wallsForSanctum) {
        expect(wall.vertices).toHaveLength(4);
        const center = centroid(wall.vertices);
        const offset = subtract(center, sanctum.center);
        expect(length(offset)).toBeCloseTo(expectedWallRadius, 6);
        expect(length(offset)).toBeCloseTo(142.5, 6);
        radialAngles.push(Math.atan2(offset.y, offset.x));

        const edgeLengths = wall.vertices.map((vertex, index) => {
          const next = must(
            wall.vertices[(index + 1) % wall.vertices.length],
            `wall vertex ${(index + 1) % wall.vertices.length}`,
          );
          return distance(vertex, next);
        });
        const longEdges = edgeLengths.filter((edge) => edge > 40);
        const shortEdges = edgeLengths.filter((edge) => edge <= 40);
        expect(longEdges).toHaveLength(2);
        expect(shortEdges).toHaveLength(2);
        for (const longEdge of longEdges) {
          expect(longEdge).toBeCloseTo(expectedHalfWidth * 2, 6);
          expect(longEdge).toBeCloseTo(144, 6);
        }
        for (const shortEdge of shortEdges) {
          expect(shortEdge).toBeCloseTo(expectedHalfThickness * 2, 6);
          expect(shortEdge).toBeCloseTo(21, 6);
        }

        // The thick (short) axis must point radially; the long axis is
        // tangential to the sanctum.
        const radial = {
          x: offset.x / length(offset),
          y: offset.y / length(offset),
        };
        const edgeVectors = wall.vertices.map((vertex, index) => {
          const next = must(
            wall.vertices[(index + 1) % wall.vertices.length],
            `wall vertex ${(index + 1) % wall.vertices.length}`,
          );
          return subtract(next, vertex);
        });
        const radialEdge = edgeVectors.find(
          (edge) => Math.abs(distance({ x: 0, y: 0 }, edge) - expectedHalfThickness * 2) < 1e-4,
        );
        expect(radialEdge).toBeDefined();
        if (radialEdge !== undefined) {
          const unit = {
            x: radialEdge.x / length(radialEdge),
            y: radialEdge.y / length(radialEdge),
          };
          expect(Math.abs(dot(unit, radial))).toBeCloseTo(1, 6);
        }
      }

      // Three wall segments sit 120° apart around the sanctum, preserving the
      // baseline placement scaled by 0.75.
      expect(radialAngles).toHaveLength(3);
      for (let part = 0; part < 3; part += 1) {
        const expectedAngle = baseAngle + (part * TAU) / 3;
        const match = radialAngles.some(
          (angle) =>
            Math.abs(normalizeAngle(angle - expectedAngle)) < 1e-6,
        );
        expect(match, `wall at angle ${expectedAngle}`).toBe(true);
      }
    });
  });

  it('scales the six central pillars to the 315 ring with radius 27', () => {
    const expectedRing = 420 * SCALE; // 315
    const expectedRadius = 36 * SCALE; // 27

    const pillars = STARTER_MAP.colliders.filter(
      (collider) => collider.kind === 'pillar',
    );
    expect(pillars).toHaveLength(6);

    const pillarCenters = pillars.map((pillar) => centroid(pillar.vertices));
    for (const center of pillarCenters) {
      expect(length(center)).toBeCloseTo(expectedRing, 6);
      expect(length(center)).toBeCloseTo(315, 6);
    }

    // Expected ring angles from the baseline: π/6 + k·2π/6 (30° step 60°).
    for (let index = 0; index < 6; index += 1) {
      const angle = Math.PI / 6 + (index * TAU) / 6;
      const expectedCenter = fromAngle(angle, expectedRing);
      const match = pillarCenters.find(
        (center) => distance(center, expectedCenter) < 1e-4,
      );
      expect(match, `pillar at angle ${angle}`).toBeDefined();
    }

    for (const pillar of pillars) {
      expect(pillar.vertices).toHaveLength(8);
      const center = centroid(pillar.vertices);
      for (const vertex of pillar.vertices) {
        expect(distance(vertex, center)).toBeCloseTo(expectedRadius, 6);
        expect(distance(vertex, center)).toBeCloseTo(27, 6);
      }
      // Distance across opposite vertices is the full diameter (54 u).
      const across = distance(
        must(pillar.vertices[0], 'pillar vertex 0'),
        must(pillar.vertices[4], 'pillar vertex 4'),
      );
      expect(across).toBeCloseTo(expectedRadius * 2, 6);
    }
  });

  it('preserves spawn-anchor formulas on the scaled bounds and keeps them open', () => {
    const bounds = STARTER_MAP.bounds;
    const expectedCornerRadial = 0.78 * EXPECTED_R; // 3070.08
    const expectedPositions: Vec2[] = [];

    for (let index = 0; index < 3; index += 1) {
      expectedPositions.push(
        fromAngle(arenaVertexAngle(index), expectedCornerRadial),
      );
    }

    for (let edgeIndex = 0; edgeIndex < 3; edgeIndex += 1) {
      const a = must(bounds[edgeIndex], `edge vertex ${edgeIndex}`);
      const b = must(bounds[(edgeIndex + 1) % 3], `edge vertex ${(edgeIndex + 1) % 3}`);
      for (const fraction of [0.22, 0.78]) {
        const onEdge = {
          x: a.x * (1 - fraction) + b.x * fraction,
          y: a.y * (1 - fraction) + b.y * fraction,
        };
        // Edge anchors sit 0.88 of the way from the origin to the edge point.
        expectedPositions.push({ x: onEdge.x * 0.88, y: onEdge.y * 0.88 });
      }
    }

    expect(STARTER_MAP.spawnPoints).toHaveLength(9);
    for (const expected of expectedPositions) {
      const match = STARTER_MAP.spawnPoints.find(
        (spawn) => distance(spawn.position, expected) < 1e-4,
      );
      expect(match).toBeDefined();
    }

    const spawnIds = new Set<string>();
    STARTER_MAP.spawnPoints.forEach((spawn) => {
      spawnIds.add(spawn.id);
      if (spawn.id.startsWith('spawn-corner-')) {
        const cornerIndex = Number(spawn.id.split('-').at(-1));
        const expected = fromAngle(
          arenaVertexAngle(cornerIndex),
          expectedCornerRadial,
        );
        expect(distance(spawn.position, expected)).toBeCloseTo(0, 4);
      }
      expect(isOpenFloor(STARTER_MAP, spawn.position, BASE_STATS.radius)).toBe(
        true,
      );
    });
    expect(spawnIds.size).toBe(9);
  });

  it('places wisp camps on the three side-midpoint axes at 0.86 × inradius', () => {
    const bounds = STARTER_MAP.bounds;
    const expectedCampRadial = EXPECTED_INRADIUS * 0.86; // 1692.48
    const expectedSpread = 42 * SCALE; // 31.5

    expect(STARTER_MAP.camps).toHaveLength(3);

    for (let campIndex = 0; campIndex < 3; campIndex += 1) {
      const camp = must(STARTER_MAP.camps[campIndex], `camp ${campIndex}`);
      expect(camp.id).toBe(`wisp-camp-${campIndex}`);

      // Side opposite vertex campIndex connects the other two vertices.
      const sideA = must(bounds[(campIndex + 1) % 3], 'side vertex a');
      const sideB = must(bounds[(campIndex + 2) % 3], 'side vertex b');
      const sideMidpoint = {
        x: (sideA.x + sideB.x) / 2,
        y: (sideA.y + sideB.y) / 2,
      };
      const sideMidpointAngle = arenaVertexAngle(campIndex) + Math.PI;
      expect(
        normalizeAngle(
          Math.atan2(sideMidpoint.y, sideMidpoint.x) - sideMidpointAngle,
        ),
      ).toBeCloseTo(0, 6);
      expect(length(sideMidpoint)).toBeCloseTo(EXPECTED_INRADIUS, 4);

      const expectedCenter = fromAngle(sideMidpointAngle, expectedCampRadial);
      expect(camp.center.x).toBeCloseTo(expectedCenter.x, 6);
      expect(camp.center.y).toBeCloseTo(expectedCenter.y, 6);
      expect(length(camp.center)).toBeCloseTo(expectedCampRadial, 6);
      expect(length(camp.center)).toBeCloseTo(1692.48, 6);
      expect(length(camp.center)).toBeLessThan(EXPECTED_INRADIUS);

      // Center is inward from the side midpoint along the radial axis.
      const inward = subtract(camp.center, sideMidpoint);
      expect(length(inward)).toBeCloseTo(EXPECTED_INRADIUS - expectedCampRadial, 4);
      expect(length(inward)).toBeCloseTo(275.52, 4);
      expect(dot(camp.center, sideMidpoint)).toBeGreaterThan(0);
      // Perpendicular offset from the side-midpoint axis is zero.
      expect(Math.abs(cross(camp.center, sideMidpoint))).toBeCloseTo(0, 3);

      // Camp axes are the side-midpoint axes, not the vertex axes.
      const campAngle = Math.atan2(camp.center.y, camp.center.x);
      expect(
        Math.abs(normalizeAngle(campAngle - arenaVertexAngle(campIndex))),
      ).toBeCloseTo(Math.PI, 6);

      expect(pointInConvex(camp.center, bounds)).toBe(true);
      expect(isOpenFloor(STARTER_MAP, camp.center, BASE_STATS.radius)).toBe(true);

      expect(camp.mobSpawns).toHaveLength(3);
      const spawnAngles: number[] = [];
      for (const spawn of camp.mobSpawns) {
        const offset = subtract(spawn, camp.center);
        expect(length(offset)).toBeCloseTo(expectedSpread, 6);
        expect(length(offset)).toBeCloseTo(31.5, 6);
        spawnAngles.push(normalizeAngle(Math.atan2(offset.y, offset.x)));
        expect(pointInConvex(spawn, bounds)).toBe(true);
        expect(isOpenFloor(STARTER_MAP, spawn, BASE_STATS.radius)).toBe(true);
      }

      // Three mob spawns evenly distributed around the camp center.
      expect(spawnAngles).toHaveLength(3);
      for (let i = 0; i < 3; i += 1) {
        const a = must(spawnAngles[i], `spawn angle ${i}`);
        const b = must(spawnAngles[(i + 1) % 3], `spawn angle ${(i + 1) % 3}`);
        const delta = Math.abs(normalizeAngle(a - b));
        expect(delta).toBeCloseTo(TAU / 3, 6);
      }
    }

    // Camp centers are 120° apart around the arena (3-fold symmetry).
    for (let i = 0; i < 3; i += 1) {
      for (let j = i + 1; j < 3; j += 1) {
        const a = must(STARTER_MAP.camps[i], `camp ${i}`);
        const b = must(STARTER_MAP.camps[j], `camp ${j}`);
        const angleBetween =
          Math.acos(dot(a.center, b.center) / (length(a.center) * length(b.center)));
        expect(angleBetween).toBeCloseTo(TAU / 3, 6);
      }
    }
  });

  it('passes validateMap(STARTER_MAP) with no errors', () => {
    expect(validateMap(STARTER_MAP)).toEqual([]);
  }, 15_000);
});
