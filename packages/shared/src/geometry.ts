import type { Vec2 } from './types.js';

const EPSILON = 1e-9;
const TAU = Math.PI * 2;

export const ZERO: Vec2 = Object.freeze({ x: 0, y: 0 });

export function vec(x: number, y: number): Vec2 {
  return { x, y };
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function subtract(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(v: Vec2, factor: number): Vec2 {
  return { x: v.x * factor, y: v.y * factor };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function lengthSquared(v: Vec2): number {
  return dot(v, v);
}

export function length(v: Vec2): number {
  return Math.sqrt(lengthSquared(v));
}

export function distance(a: Vec2, b: Vec2): number {
  return length(subtract(a, b));
}

export function normalize(v: Vec2): Vec2 {
  const len = length(v);
  if (len <= EPSILON) {
    return ZERO;
  }
  return { x: v.x / len, y: v.y / len };
}

export function angleOf(v: Vec2): number {
  return Math.atan2(v.y, v.x);
}

export function fromAngle(angle: number, magnitude = 1): Vec2 {
  return { x: Math.cos(angle) * magnitude, y: Math.sin(angle) * magnitude };
}

export function rotate(v: Vec2, angle: number): Vec2 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: v.x * cos - v.y * sin,
    y: v.x * sin + v.y * cos,
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Symmetric fan around an aim angle. One projectile points along aim;
 * two or more are evenly spread across the arc, always including the center
 * for odd counts.
 */
export function fan(
  aimAngle: number,
  count: number,
  spreadRadians: number,
): Vec2[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError('fan count must be a positive integer');
  }
  if (spreadRadians < 0) {
    throw new RangeError('fan spread must be non-negative');
  }
  if (count === 1) {
    return [fromAngle(aimAngle)];
  }
  const step = spreadRadians / (count - 1);
  const start = aimAngle - spreadRadians / 2;
  const directions: Vec2[] = [];
  for (let i = 0; i < count; i += 1) {
    directions.push(fromAngle(start + step * i));
  }
  return directions;
}

/**
 * Evenly spaced 360-degree ring starting at aimAngle. Even counts produce
 * opposite pairs; odd counts produce a symmetric set around aimAngle.
 */
export function ring(aimAngle: number, count: number): Vec2[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError('ring count must be a positive integer');
  }
  const step = TAU / count;
  const directions: Vec2[] = [];
  for (let i = 0; i < count; i += 1) {
    directions.push(fromAngle(aimAngle + step * i));
  }
  return directions;
}

export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export interface Aabb {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface SweptHit {
  readonly t: number;
  readonly point: Vec2;
}

export interface ConvexSweepHit extends SweptHit {
  /** Outward normal of the surface hit. ZERO when starting inside. */
  readonly normal: Vec2;
}

/**
 * First intersection of segment [from, to] with a circle, returned as a
 * normalized segment parameter t in [0, 1]. Starting inside the circle hits
 * at t = 0. Returns null when there is no hit in the segment.
 */
export function segmentCircleFirstHit(
  from: Vec2,
  to: Vec2,
  center: Vec2,
  radius: number,
): SweptHit | null {
  if (radius < 0) {
    throw new RangeError('circle radius must be non-negative');
  }
  const delta = subtract(to, from);
  const offset = subtract(from, center);
  const a = lengthSquared(delta);
  const c = lengthSquared(offset) - radius * radius;

  if (c <= 0) {
    return { t: 0, point: from };
  }
  if (a <= EPSILON) {
    return null;
  }

  const b = 2 * dot(offset, delta);
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) {
    return null;
  }

  const sqrtDiscriminant = Math.sqrt(discriminant);
  const t = (-b - sqrtDiscriminant) / (2 * a);
  if (t < 0 || t > 1) {
    return null;
  }
  return {
    t,
    point: {
      x: from.x + delta.x * t,
      y: from.y + delta.y * t,
    },
  };
}

// ---------------------------------------------------------------------------
// Convex polygons (CCW in coordinate algebra; y-axis direction does not matter)
// ---------------------------------------------------------------------------

export function polygonSignedArea(polygon: readonly Vec2[]): number {
  let twiceArea = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a === undefined || b === undefined) {
      continue;
    }
    twiceArea += a.x * b.y - b.x * a.y;
  }
  return twiceArea / 2;
}

export function ensureCcw(polygon: readonly Vec2[]): Vec2[] {
  return polygonSignedArea(polygon) < 0 ? [...polygon].reverse() : [...polygon];
}

export function polygonBounds(polygon: readonly Vec2[]): Aabb {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of polygon) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return { minX, minY, maxX, maxY };
}

export function aabbOverlap(a: Aabb, b: Aabb): boolean {
  return (
    a.minX <= b.maxX &&
    a.maxX >= b.minX &&
    a.minY <= b.maxY &&
    a.maxY >= b.minY
  );
}

function edgeInwardNormal(a: Vec2, b: Vec2): Vec2 {
  const edge = subtract(b, a);
  return normalize(vec(-edge.y, edge.x));
}

function edgeOutwardNormal(a: Vec2, b: Vec2): Vec2 {
  const edge = subtract(b, a);
  return normalize(vec(edge.y, -edge.x));
}

/**
 * Point-in-convex test including the boundary. Polygon must be CCW.
 */
export function pointInConvex(point: Vec2, polygon: readonly Vec2[]): boolean {
  if (polygon.length < 3) {
    return false;
  }
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a === undefined || b === undefined) {
      continue;
    }
    const edge = subtract(b, a);
    const relative = subtract(point, a);
    if (cross(edge, relative) < -EPSILON) {
      return false;
    }
  }
  return true;
}

export function closestPointOnSegment(
  point: Vec2,
  a: Vec2,
  b: Vec2,
): Vec2 {
  const edge = subtract(b, a);
  const lengthSq = lengthSquared(edge);
  if (lengthSq <= EPSILON) {
    return a;
  }
  const t = clamp(dot(subtract(point, a), edge) / lengthSq, 0, 1);
  return add(a, scale(edge, t));
}

/**
 * First intersection of segment [from, to] with a convex polygon. Uses the
 * Cyrus-Beck half-plane clipping algorithm. Starting inside returns t = 0
 * with a ZERO normal.
 */
export function segmentConvexFirstHit(
  from: Vec2,
  to: Vec2,
  polygon: readonly Vec2[],
): ConvexSweepHit | null {
  if (polygon.length < 3) {
    return null;
  }

  const delta = subtract(to, from);
  let tEnter = 0;
  let tExit = 1;
  let entryNormal: Vec2 | null = null;

  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a === undefined || b === undefined) {
      continue;
    }
    const inward = edgeInwardNormal(a, b);
    const dist0 = dot(subtract(from, a), inward);
    const denom = dot(delta, inward);

    if (Math.abs(denom) <= EPSILON) {
      if (dist0 < -EPSILON) {
        return null;
      }
      continue;
    }

    const t = -dist0 / denom;
    if (denom < 0) {
      if (t < tExit) {
        tExit = t;
      }
    } else if (t > tEnter) {
      tEnter = t;
      entryNormal = scale(inward, -1);
    }

    if (tEnter > tExit + EPSILON) {
      return null;
    }
  }

  if (tEnter > 1 + EPSILON || tExit < -EPSILON) {
    return null;
  }

  const tHit = clamp(tEnter, 0, 1);
  return {
    t: tHit,
    point: add(from, scale(delta, tHit)),
    normal: tEnter > EPSILON && entryNormal !== null ? entryNormal : ZERO,
  };
}

export function circleIntersectsConvex(
  center: Vec2,
  radius: number,
  polygon: readonly Vec2[],
): boolean {
  if (pointInConvex(center, polygon)) {
    return true;
  }
  const radiusSq = radius * radius;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a === undefined || b === undefined) {
      continue;
    }
    const closest = closestPointOnSegment(center, a, b);
    if (lengthSquared(subtract(center, closest)) <= radiusSq + EPSILON) {
      return true;
    }
  }
  return false;
}

export interface CircleCollisionResult {
  readonly position: Vec2;
  readonly collided: boolean;
}

/**
 * Pushes a circle out of a solid convex polygon by the shortest path.
 */
export function resolveCircleConvex(
  center: Vec2,
  radius: number,
  polygon: readonly Vec2[],
): CircleCollisionResult {
  if (polygon.length < 3) {
    return { position: center, collided: false };
  }

  const inside = pointInConvex(center, polygon);
  let closest = center;
  let minDistanceSq = Infinity;
  let closestOutward = ZERO;

  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a === undefined || b === undefined) {
      continue;
    }
    const candidate = closestPointOnSegment(center, a, b);
    const distanceSq = lengthSquared(subtract(center, candidate));
    if (distanceSq < minDistanceSq) {
      minDistanceSq = distanceSq;
      closest = candidate;
      closestOutward = edgeOutwardNormal(a, b);
    }
  }

  if (inside) {
    return {
      position: add(closest, scale(closestOutward, radius + 1e-6)),
      collided: true,
    };
  }

  if (minDistanceSq >= radius * radius - 1e-9) {
    return { position: center, collided: false };
  }

  const fromClosest = subtract(center, closest);
  const normal =
    lengthSquared(fromClosest) > EPSILON * EPSILON
      ? normalize(fromClosest)
      : closestOutward;
  return {
    position: add(closest, scale(normal, radius + 1e-6)),
    collided: true,
  };
}

/**
 * Keeps a circle inside a convex boundary, offset inward by the circle radius.
 */
export function resolveCircleInsideConvex(
  center: Vec2,
  radius: number,
  boundary: readonly Vec2[],
): CircleCollisionResult {
  let position = center;
  let collided = false;
  for (let pass = 0; pass < 64; pass += 1) {
    let changed = false;
    for (let i = 0; i < boundary.length; i += 1) {
      const a = boundary[i];
      const b = boundary[(i + 1) % boundary.length];
      if (a === undefined || b === undefined) {
        continue;
      }
      const inward = edgeInwardNormal(a, b);
      const signedDistance = dot(subtract(position, a), inward);
      if (signedDistance < radius - EPSILON) {
        position = add(
          position,
          scale(inward, radius - signedDistance + 1e-7),
        );
        changed = true;
        collided = true;
      }
    }
    if (!changed) {
      break;
    }
  }
  return { position, collided };
}

function projectionRange(polygon: readonly Vec2[], axis: Vec2): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const point of polygon) {
    const value = dot(point, axis);
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return [min, max];
}

/**
 * Minimum width of a convex polygon across all edge normals. Used to classify
 * thin walls for Phase Stride.
 */
export function convexPolygonMinThickness(polygon: readonly Vec2[]): number {
  let minimum = Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a === undefined || b === undefined) continue;
    const edge = subtract(b, a);
    const axis = normalize(vec(-edge.y, edge.x));
    if (lengthSquared(axis) <= EPSILON * EPSILON) continue;
    const [min, max] = projectionRange(polygon, axis);
    const width = max - min;
    if (width < minimum) minimum = width;
  }
  return minimum;
}

/**
 * Separating-axis test for two convex polygons (touching counts as overlap).
 */
export function convexPolygonsIntersect(
  a: readonly Vec2[],
  b: readonly Vec2[],
): boolean {
  if (a.length < 3 || b.length < 3) {
    return false;
  }
  for (const polygon of [a, b]) {
    for (let i = 0; i < polygon.length; i += 1) {
      const p1 = polygon[i];
      const p2 = polygon[(i + 1) % polygon.length];
      if (p1 === undefined || p2 === undefined) continue;
      const edge = subtract(p2, p1);
      const axis = normalize(vec(-edge.y, edge.x));
      if (lengthSquared(axis) <= EPSILON * EPSILON) continue;
      const [minA, maxA] = projectionRange(a, axis);
      const [minB, maxB] = projectionRange(b, axis);
      if (maxA < minB - EPSILON || maxB < minA - EPSILON) {
        return false;
      }
    }
  }
  return true;
}

export function makeRegularPolygon(
  center: Vec2,
  radius: number,
  sides: number,
  rotation = 0,
): Vec2[] {
  if (!Number.isInteger(sides) || sides < 3) {
    throw new RangeError('polygon needs at least 3 sides');
  }
  const vertices: Vec2[] = [];
  for (let i = 0; i < sides; i += 1) {
    vertices.push(
      add(center, fromAngle(rotation + (TAU * i) / sides, radius)),
    );
  }
  return ensureCcw(vertices);
}

/**
 * Offsets a CCW convex polygon outward by margin using shifted edge lines.
 * Corners stay sharp (an edge-accurate approximation of Minkowski inflation).
 */
export function offsetConvexOutward(
  polygon: readonly Vec2[],
  margin: number,
): Vec2[] {
  if (margin === 0) {
    return [...polygon];
  }
  const count = polygon.length;
  if (count < 3) {
    return [...polygon];
  }
  const shifted: Vec2[] = [];
  for (let i = 0; i < count; i += 1) {
    const prev = polygon[(i - 1 + count) % count];
    const current = polygon[i];
    const next = polygon[(i + 1) % count];
    if (prev === undefined || current === undefined || next === undefined) {
      continue;
    }
    const prevShift = add(
      prev,
      scale(edgeOutwardNormal(prev, current), margin),
    );
    const currentShift = add(
      current,
      scale(edgeOutwardNormal(prev, current), margin),
    );
    const nextShift = add(
      current,
      scale(edgeOutwardNormal(current, next), margin),
    );
    const prevDirection = subtract(current, prev);
    const nextDirection = subtract(next, current);
    const denominator = cross(prevDirection, nextDirection);
    if (Math.abs(denominator) <= EPSILON) {
      shifted.push(currentShift);
      continue;
    }
    const t =
      cross(subtract(nextShift, prevShift), nextDirection) / denominator;
    shifted.push(add(prevShift, scale(prevDirection, t)));
  }
  return shifted;
}

/**
 * First time a segment starting inside a convex polygon reaches the boundary
 * offset inward by margin. Used for projectile radius vs the arena boundary.
 */
export function segmentExitConvex(
  from: Vec2,
  to: Vec2,
  polygon: readonly Vec2[],
  margin = 0,
): ConvexSweepHit | null {
  if (polygon.length < 3 || !pointInConvex(from, polygon)) {
    return null;
  }
  const delta = subtract(to, from);
  let bestT = Infinity;
  let bestNormal: Vec2 | null = null;

  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a === undefined || b === undefined) {
      continue;
    }
    const inward = edgeInwardNormal(a, b);
    const denom = dot(delta, inward);
    if (denom >= -EPSILON) {
      continue;
    }
    const dist0 = dot(subtract(from, a), inward);
    const rawT = (dist0 - margin) / -denom;
    const t = Math.max(0, rawT);
    if (t <= 1 + EPSILON && t < bestT) {
      bestT = t;
      bestNormal = scale(inward, -1);
    }
  }

  if (bestNormal === null || bestT > 1 + EPSILON) {
    return null;
  }
  const clampedT = clamp(bestT, 0, 1);
  return {
    t: clampedT,
    point: add(from, scale(delta, clampedT)),
    normal: bestNormal,
  };
}

export function makeObbVertices(
  center: Vec2,
  halfWidth: number,
  halfHeight: number,
  rotation = 0,
): Vec2[] {
  const local: readonly Vec2[] = [
    vec(-halfWidth, -halfHeight),
    vec(halfWidth, -halfHeight),
    vec(halfWidth, halfHeight),
    vec(-halfWidth, halfHeight),
  ];
  return ensureCcw(
    local.map((corner) => add(center, rotate(corner, rotation))),
  );
}

export function rotatePointAround(
  point: Vec2,
  pivot: Vec2,
  angle: number,
): Vec2 {
  return add(pivot, rotate(subtract(point, pivot), angle));
}
