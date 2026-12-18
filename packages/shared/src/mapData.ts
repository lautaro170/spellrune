import { BASE_STATS, WORLD } from './constants.js';
import {
  add,
  circleIntersectsConvex,
  ensureCcw,
  fromAngle,
  makeObbVertices,
  makeRegularPolygon,
  pointInConvex,
  polygonBounds,
  resolveCircleInsideConvex,
  rotatePointAround,
  scale,
  closestPointOnSegment,
  type Aabb,
} from './geometry.js';
import { STONE_IDS, type StoneId, type Vec2 } from './types.js';

const TAU = Math.PI * 2;
const THIRD_TURN = TAU / 3;

/**
 * Linear scale applied to the baseline 5×5-screen triangle (each side is 25%
 * shorter, area is 56.25% of the baseline). Structure dimensions below inherit
 * the same linear scale so the layout stays proportional.
 */
export const ARENA_LINEAR_SCALE = 0.75;

const SANCTUM_RADIUS = 260 * ARENA_LINEAR_SCALE;
const SANCTUM_WALL_RADIUS = 190 * ARENA_LINEAR_SCALE;
const SANCTUM_WALL_HALF_WIDTH = 96 * ARENA_LINEAR_SCALE;
const SANCTUM_WALL_HALF_THICKNESS = 14 * ARENA_LINEAR_SCALE;
const CENTRAL_PILLAR_RING_RADIUS = 420 * ARENA_LINEAR_SCALE;
const PILLAR_RADIUS = 36 * ARENA_LINEAR_SCALE;
const WISP_CAMP_INRADIUS_FACTOR = 0.86;
const WISP_SPAWN_SPREAD = 42 * ARENA_LINEAR_SCALE;

export const MAP_VIEWPORT_AREA =
  WORLD.designViewportWidth * WORLD.designViewportHeight;
/** 5×5-screen area guide for the baseline (unscaled) triangle. */
export const BASE_MAP_TARGET_AREA =
  MAP_VIEWPORT_AREA * WORLD.designMapScreens ** 2;
export const MAP_TARGET_AREA =
  BASE_MAP_TARGET_AREA * ARENA_LINEAR_SCALE ** 2;

/**
 * Equilateral triangle arena sizing. The baseline circumradius is rounded to
 * the nearest tile (82 tiles = 5248 u) so authored geometry has clean
 * dimensions, then scaled linearly by ARENA_LINEAR_SCALE (3936 u, side
 * ≈6817.35 u).
 */
export const ARENA_CIRCUMRADIUS =
  Math.round(
    Math.sqrt((4 * BASE_MAP_TARGET_AREA) / (3 * Math.sqrt(3))) /
      WORLD.tileSize,
  ) *
  WORLD.tileSize *
  ARENA_LINEAR_SCALE;
export const ARENA_INRADIUS = ARENA_CIRCUMRADIUS / 2;

export type ColliderKind = 'pillar' | 'sanctum-wall' | 'runic-wall';

export interface ConvexCollider {
  readonly id: string;
  readonly kind: ColliderKind;
  readonly vertices: readonly Vec2[];
  readonly bounds: Aabb;
}

export interface SanctumAnchor {
  readonly id: StoneId;
  readonly center: Vec2;
  readonly altar: Vec2;
  readonly radius: number;
  readonly entrances: number;
}

export interface WispCampAnchor {
  readonly id: string;
  readonly center: Vec2;
  readonly mobSpawns: readonly Vec2[];
}

export interface RespawnAnchor {
  readonly id: string;
  readonly position: Vec2;
}

export interface MapData {
  readonly bounds: readonly Vec2[];
  readonly colliders: readonly ConvexCollider[];
  readonly sanctums: readonly SanctumAnchor[];
  readonly camps: readonly WispCampAnchor[];
  readonly spawnPoints: readonly RespawnAnchor[];
}

export function arenaVertexAngle(index: number): number {
  return -Math.PI / 2 + index * THIRD_TURN;
}

export function createCollider(
  id: string,
  kind: ColliderKind,
  vertices: readonly Vec2[],
): ConvexCollider {
  const ccw = ensureCcw(vertices);
  return {
    id,
    kind,
    vertices: ccw,
    bounds: polygonBounds(ccw),
  };
}

function createArenaBounds(): Vec2[] {
  return [0, 1, 2].map((index) =>
    fromAngle(arenaVertexAngle(index), ARENA_CIRCUMRADIUS),
  );
}

function createSanctums(): SanctumAnchor[] {
  return STONE_IDS.map((id, index) => {
    const center = fromAngle(
      arenaVertexAngle(index),
      ARENA_CIRCUMRADIUS * WORLD.sanctumRadiusFactor,
    );
    return {
      id,
      center,
      altar: center,
      radius: SANCTUM_RADIUS,
      entrances: 3,
    };
  });
}

function createSanctumWallColliders(
  sanctums: readonly SanctumAnchor[],
): ConvexCollider[] {
  const colliders: ConvexCollider[] = [];
  sanctums.forEach((sanctum, sanctumIndex) => {
    const baseAngle = arenaVertexAngle(sanctumIndex);
    for (let part = 0; part < 3; part += 1) {
      const radialAngle = baseAngle + part * THIRD_TURN;
      const center = add(
        sanctum.center,
        fromAngle(radialAngle, SANCTUM_WALL_RADIUS),
      );
      colliders.push(
        createCollider(
          `sanctum-wall-${sanctum.id}-${part}`,
          'sanctum-wall',
          makeObbVertices(
            center,
            SANCTUM_WALL_HALF_WIDTH,
            SANCTUM_WALL_HALF_THICKNESS,
            radialAngle + Math.PI / 2,
          ),
        ),
      );
    }
  });
  return colliders;
}

function createPillarColliders(): ConvexCollider[] {
  const colliders: ConvexCollider[] = [];
  for (let index = 0; index < 6; index += 1) {
    const angle = (Math.PI / 6) + (index * TAU) / 6;
    const center = fromAngle(angle, CENTRAL_PILLAR_RING_RADIUS);
    colliders.push(
      createCollider(
        `central-pillar-${index}`,
        'pillar',
        makeRegularPolygon(center, PILLAR_RADIUS, 8, angle),
      ),
    );
  }
  return colliders;
}

function createCamps(): WispCampAnchor[] {
  const camps: WispCampAnchor[] = [];
  for (let campIndex = 0; campIndex < 3; campIndex += 1) {
    // Camps sit inward from the centre of each triangle side, on the axis
    // opposite the matching vertex.
    const baseAngle = arenaVertexAngle(campIndex) + Math.PI;
    const center = fromAngle(
      baseAngle,
      ARENA_INRADIUS * WISP_CAMP_INRADIUS_FACTOR,
    );
    const mobSpawns = [0, 1, 2].map((mobIndex) =>
      add(
        center,
        fromAngle(baseAngle + (mobIndex * TAU) / 3, WISP_SPAWN_SPREAD),
      ),
    );
    camps.push({
      id: `wisp-camp-${campIndex}`,
      center,
      mobSpawns,
    });
  }
  return camps;
}

function createSpawnPoints(): RespawnAnchor[] {
  const spawnPoints: RespawnAnchor[] = [];
  for (let index = 0; index < 3; index += 1) {
    spawnPoints.push({
      id: `spawn-corner-${index}`,
      position: fromAngle(
        arenaVertexAngle(index),
        ARENA_CIRCUMRADIUS * 0.78,
      ),
    });
  }

  const vertices = [0, 1, 2].map((index) =>
    fromAngle(arenaVertexAngle(index), ARENA_CIRCUMRADIUS),
  );
  for (let edgeIndex = 0; edgeIndex < 3; edgeIndex += 1) {
    const a = vertices[edgeIndex];
    const b = vertices[(edgeIndex + 1) % 3];
    if (a === undefined || b === undefined) {
      continue;
    }
    for (const [fractionIndex, fraction] of [0.22, 0.78].entries()) {
      const onEdge = add(scale(a, 1 - fraction), scale(b, fraction));
      // Move inward toward the centroid to leave a safe perimeter lane.
      const position = scale(onEdge, 0.88);
      spawnPoints.push({
        id: `spawn-edge-${edgeIndex}-${fractionIndex}`,
        position,
      });
    }
  }
  return spawnPoints;
}

export function createStarterMap(): MapData {
  const bounds = createArenaBounds();
  const sanctums = createSanctums();
  const colliders: ConvexCollider[] = [
    ...createPillarColliders(),
    ...createSanctumWallColliders(sanctums),
  ];
  return {
    bounds,
    colliders,
    sanctums,
    camps: createCamps(),
    spawnPoints: createSpawnPoints(),
  };
}

export const STARTER_MAP: MapData = createStarterMap();

export function isInsidePlayable(
  map: Pick<MapData, 'bounds'>,
  point: Vec2,
  margin = 0,
): boolean {
  return !resolveCircleInsideConvex(point, margin, map.bounds).collided;
}

export function isOpenFloor(
  map: MapData,
  point: Vec2,
  radius: number,
  extraColliders: readonly ConvexCollider[] = [],
): boolean {
  if (!isInsidePlayable(map, point, radius)) {
    return false;
  }
  for (const collider of map.colliders) {
    if (circleIntersectsConvex(point, radius, collider.vertices)) {
      return false;
    }
  }
  for (const collider of extraColliders) {
    if (circleIntersectsConvex(point, radius, collider.vertices)) {
      return false;
    }
  }
  return true;
}

/**
 * Finds an open floor point near a target by checking expanding rings.
 * Returns null when nothing is open within maxDistance.
 */
export function findNearestOpenFloor(
  map: MapData,
  target: Vec2,
  radius: number,
  extraColliders: readonly ConvexCollider[] = [],
  options: { step?: number; maxDistance?: number } = {},
): Vec2 | null {
  const step = options.step ?? Math.max(8, radius / 2);
  const maxDistance = options.maxDistance ?? 2048;
  if (isOpenFloor(map, target, radius, extraColliders)) {
    return target;
  }
  for (let ring = step; ring <= maxDistance; ring += step) {
    const samples = Math.max(8, Math.ceil((TAU * ring) / step));
    for (let sample = 0; sample < samples; sample += 1) {
      const candidate = add(target, fromAngle((sample * TAU) / samples, ring));
      if (isOpenFloor(map, candidate, radius, extraColliders)) {
        return candidate;
      }
    }
  }
  return null;
}

function pointSetsMatch(
  actual: readonly Vec2[],
  expected: readonly Vec2[],
  tolerance = 1e-4,
): boolean {
  if (actual.length !== expected.length) {
    return false;
  }
  return expected.every((point) =>
    actual.some(
      (candidate) =>
        Math.abs(candidate.x - point.x) <= tolerance &&
        Math.abs(candidate.y - point.y) <= tolerance,
    ),
  );
}

function rotatePoint(point: Vec2): Vec2 {
  return rotatePointAround(point, { x: 0, y: 0 }, THIRD_TURN);
}

function colliderVerticesMatch(
  a: readonly Vec2[],
  b: readonly Vec2[],
  tolerance = 1e-3,
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((point) =>
    b.some(
      (candidate) =>
        Math.abs(candidate.x - point.x) <= tolerance &&
        Math.abs(candidate.y - point.y) <= tolerance,
    ),
  );
}

/**
 * Validates map invariants that later milestones depend on. Returns a list of
 * human-readable errors; an empty list means the map passed.
 */
export function validateMap(
  map: MapData,
  playerRadius: number = BASE_STATS.radius,
): string[] {
  const errors: string[] = [];

  if (map.bounds.length !== 3) {
    errors.push('arena boundary must be a triangle');
  }
  if (map.sanctums.length !== 3) {
    errors.push('map must contain exactly three sanctums');
  }
  if (map.spawnPoints.length < 3) {
    errors.push('map must contain perimeter respawn anchors');
  }

  const anchors: Array<{ label: string; point: Vec2 }> = [
    ...map.sanctums.map((sanctum) => ({
      label: `sanctum ${sanctum.id}`,
      point: sanctum.altar,
    })),
    ...map.camps.flatMap((camp) => [
      { label: `camp ${camp.id}`, point: camp.center },
      ...camp.mobSpawns.map((point, index) => ({
        label: `camp ${camp.id} mob ${index}`,
        point,
      })),
    ]),
    ...map.spawnPoints.map((spawn) => ({
      label: spawn.id,
      point: spawn.position,
    })),
  ];

  for (const anchor of anchors) {
    if (!isOpenFloor(map, anchor.point, playerRadius)) {
      errors.push(`${anchor.label} is not on open floor`);
    }
  }

  const sanctumCenters = map.sanctums.map((sanctum) => sanctum.center);
  if (
    !pointSetsMatch(
      sanctumCenters.map(rotatePoint),
      sanctumCenters,
    )
  ) {
    errors.push('sanctums lack 3-fold rotational symmetry');
  }

  const campCenters = map.camps.map((camp) => camp.center);
  if (!pointSetsMatch(campCenters.map(rotatePoint), campCenters)) {
    errors.push('wisp camps lack 3-fold rotational symmetry');
  }
  const mobSpawns = map.camps.flatMap((camp) => [...camp.mobSpawns]);
  if (!pointSetsMatch(mobSpawns.map(rotatePoint), mobSpawns)) {
    errors.push('wisp mob spawns lack 3-fold rotational symmetry');
  }

  const spawnPositions = map.spawnPoints.map((spawn) => spawn.position);
  if (!pointSetsMatch(spawnPositions.map(rotatePoint), spawnPositions)) {
    errors.push('respawn points lack 3-fold rotational symmetry');
  }

  for (const collider of map.colliders) {
    const rotated = collider.vertices.map(rotatePoint);
    const match = map.colliders.some((other) =>
      collider.kind === other.kind &&
      colliderVerticesMatch(rotated, other.vertices),
    );
    if (!match) {
      errors.push(`collider ${collider.id} has no rotated counterpart`);
    }
  }

  for (const collider of map.colliders) {
    if (collider.vertices.length < 3) {
      errors.push(`collider ${collider.id} has fewer than 3 vertices`);
    }
    if (
      collider.vertices.some(
        (vertex) => !isInsidePlayable(map, vertex, playerRadius),
      )
    ) {
      errors.push(`collider ${collider.id} extends outside the arena margin`);
    }
  }

  const unreachable = findUnreachableAnchors(map, playerRadius);
  for (const label of unreachable) {
    errors.push(`${label} is unreachable from spawn`);
  }

  return errors;
}

function findUnreachableAnchors(map: MapData, playerRadius: number): string[] {
  const cellSize = 32;
  const bounds = polygonBounds(map.bounds);
  const columns = Math.ceil((bounds.maxX - bounds.minX) / cellSize);
  const rows = Math.ceil((bounds.maxY - bounds.minY) / cellSize);
  const passable = new Uint8Array(columns * rows);
  const visited = new Uint8Array(columns * rows);

  const cellIndex = (column: number, row: number): number => row * columns + column;
  const cellCenter = (column: number, row: number): Vec2 => ({
    x: bounds.minX + (column + 0.5) * cellSize,
    y: bounds.minY + (row + 0.5) * cellSize,
  });

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const center = cellCenter(column, row);
      if (
        pointInConvex(center, map.bounds) &&
        isOpenFloor(map, center, playerRadius)
      ) {
        passable[cellIndex(column, row)] = 1;
      }
    }
  }

  const nearestPassableCell = (point: Vec2): number | null => {
    const baseColumn = Math.floor((point.x - bounds.minX) / cellSize);
    const baseRow = Math.floor((point.y - bounds.minY) / cellSize);
    let best: number | null = null;
    let bestDistance = Infinity;
    for (let rowOffset = -2; rowOffset <= 2; rowOffset += 1) {
      for (let columnOffset = -2; columnOffset <= 2; columnOffset += 1) {
        const column = baseColumn + columnOffset;
        const row = baseRow + rowOffset;
        if (column < 0 || row < 0 || column >= columns || row >= rows) {
          continue;
        }
        const index = cellIndex(column, row);
        if (passable[index] !== 1) {
          continue;
        }
        const center = cellCenter(column, row);
        const dx = center.x - point.x;
        const dy = center.y - point.y;
        const distanceSq = dx * dx + dy * dy;
        if (distanceSq < bestDistance) {
          bestDistance = distanceSq;
          best = index;
        }
      }
    }
    return best;
  };

  const startAnchor = map.spawnPoints[0];
  if (startAnchor === undefined) {
    return [];
  }
  const start = nearestPassableCell(startAnchor.position);
  if (start === null) {
    return ['spawn start cell'];
  }

  const queue: number[] = [start];
  visited[start] = 1;
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    if (current === undefined) continue;
    const column = current % columns;
    const row = Math.floor(current / columns);
    const neighbours: Array<[number, number]> = [
      [column + 1, row],
      [column - 1, row],
      [column, row + 1],
      [column, row - 1],
    ];
    for (const [nextColumn, nextRow] of neighbours) {
      if (
        nextColumn < 0 ||
        nextRow < 0 ||
        nextColumn >= columns ||
        nextRow >= rows
      ) {
        continue;
      }
      const next = cellIndex(nextColumn, nextRow);
      if (visited[next] !== 1 && passable[next] === 1) {
        visited[next] = 1;
        queue.push(next);
      }
    }
  }

  const anchors: Array<{ label: string; point: Vec2 }> = [
    ...map.sanctums.map((sanctum) => ({
      label: `sanctum ${sanctum.id}`,
      point: sanctum.altar,
    })),
    ...map.camps.map((camp) => ({
      label: `camp ${camp.id}`,
      point: camp.center,
    })),
    ...map.spawnPoints.map((spawn) => ({
      label: spawn.id,
      point: spawn.position,
    })),
  ];

  const unreachable: string[] = [];
  for (const anchor of anchors) {
    // A cell may not be passable at its center while the anchor itself is
    // open; check the closest passable cell within one cell radius.
    const baseColumn = Math.floor((anchor.point.x - bounds.minX) / cellSize);
    const baseRow = Math.floor((anchor.point.y - bounds.minY) / cellSize);
    let reached = false;
    for (let rowOffset = -1; rowOffset <= 1 && !reached; rowOffset += 1) {
      for (let columnOffset = -1; columnOffset <= 1 && !reached; columnOffset += 1) {
        const column = baseColumn + columnOffset;
        const row = baseRow + rowOffset;
        if (column < 0 || row < 0 || column >= columns || row >= rows) {
          continue;
        }
        if (visited[cellIndex(column, row)] === 1) {
          reached = true;
        }
      }
    }
    if (!reached) {
      unreachable.push(anchor.label);
    }
  }
  return unreachable;
}

// Re-exported for callers that only need distance-to-wall checks.
export { closestPointOnSegment };
